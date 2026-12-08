#!/usr/bin/env bash
# Obtains and renews a Let's Encrypt certificate for the Arcade with certbot
# (or acme.sh when certbot is missing), installs it into /etc/arcade/tls and
# reloads the arcade (SIGHUP re-reads the files without dropping players).
#
# Usage:
#   sudo scripts/arcade-letsencrypt.sh -d arcade.example.com -m admin@example.com [options]
# Options:
#   -d DOMAIN   the arcade's host name (repeatable; the first names the certificate)
#   -g          subdomain routing: also request <game>.DOMAIN for every game of
#               the configuration (http-01, one name per game)
#   -W          subdomain routing with a wildcard *.DOMAIN instead of -g. Needs
#               the dns-01 challenge: pass the certbot DNS plugin with -p
#               (e.g. -p dns-cloudflare -P /root/.secrets/cloudflare.ini) or,
#               for acme.sh, -p dns_cf with the plugin's environment variables set.
#   -p PLUGIN   dns-01 plugin (certbot: dns-<provider>; acme.sh: dns_<provider>)
#   -P FILE     certbot DNS plugin credentials file
#   -m EMAIL    account e-mail for expiry notices
#   -w DIR      webroot for http-01 challenges. Configure the arcade with
#               "tls": {"redirectHttpPort": 80, "acmeWebroot": DIR} so the
#               running launcher answers the challenges (no downtime).
#               Without -w, certbot's standalone mode is used (port 80 must be free).
#   -c FILE     arcade configuration       (default /etc/arcade/config.json)
#   -b FILE     arcade binary              (default /usr/local/bin/arcade)
#   -t DIR      target directory           (default /etc/arcade/tls)
#   -s          Let's Encrypt staging environment (for testing)
#   -r          only install the renewal deploy hook, do not request
#
# Port routing (the default) needs only -d: certificates are not bound to
# ports, so https://DOMAIN:8081 ... use the same certificate.
set -euo pipefail

domains=() email="" webroot="" staging=0 hook_only=0 games=0 wildcard=0 plugin="" creds=""
config=/etc/arcade/config.json bin=/usr/local/bin/arcade target=/etc/arcade/tls
while getopts "d:gWp:P:m:w:c:b:t:srh" o; do
  case "$o" in
    d) domains+=("$OPTARG") ;;
    g) games=1 ;;
    W) wildcard=1 ;;
    p) plugin=$OPTARG ;;
    P) creds=$OPTARG ;;
    m) email=$OPTARG ;;
    w) webroot=$OPTARG ;;
    c) config=$OPTARG ;;
    b) bin=$OPTARG ;;
    t) target=$OPTARG ;;
    s) staging=1 ;;
    r) hook_only=1 ;;
    *) sed -n '2,32p' "$0"; exit 1 ;;
  esac
done
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
[ ${#domains[@]} -gt 0 ] || { echo "at least one -d DOMAIN is required" >&2; exit 1; }
[ "$games" -eq 1 ] && [ "$wildcard" -eq 1 ] && { echo "-g and -W are mutually exclusive" >&2; exit 1; }
[ "$wildcard" -eq 1 ] && [ -z "$plugin" ] && { echo "-W needs a dns-01 plugin (-p)" >&2; exit 1; }
name_re='^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$'
for d in "${domains[@]}"; do [[ "$d" =~ $name_re ]] || { echo "invalid domain: $d" >&2; exit 1; }; done
name=${domains[0]}

all=("${domains[@]}")
if [ "$games" -eq 1 ]; then
  [ -x "$bin" ] || { echo "$bin not found (needed to read the game list; use -b)" >&2; exit 1; }
  while IFS=$'\t' read -r id _; do
    [[ "$id" =~ ^[a-z][a-z0-9-]{0,30}$ ]] && all+=("$id.$name")
  done < <("$bin" -config "$config" -list-build)
fi
[ "$wildcard" -eq 1 ] && all+=("*.$name")

install -d -m 0750 "$target"
getent group arcade >/dev/null 2>&1 && chgrp arcade "$target"

# deploy hook: copies the renewed certificate atomically and reloads the arcade
hook=/etc/letsencrypt/renewal-hooks/deploy/arcade.sh
install -d /etc/letsencrypt/renewal-hooks/deploy
cat > "$hook" <<HOOK
#!/bin/sh
# Installed by scripts/arcade-letsencrypt.sh
set -e
live=/etc/letsencrypt/live/$name
[ -n "\${RENEWED_LINEAGE:-}" ] && [ "\$RENEWED_LINEAGE" != "\$live" ] && exit 0
umask 077
grp=root; getent group arcade >/dev/null 2>&1 && grp=arcade
install -m 0644 "\$live/fullchain.pem" "$target/fullchain.pem.new"
install -m 0640 -g "\$grp" "\$live/privkey.pem" "$target/privkey.pem.new"
mv -f "$target/privkey.pem.new" "$target/privkey.pem"
mv -f "$target/fullchain.pem.new" "$target/fullchain.pem"
command -v restorecon >/dev/null 2>&1 && restorecon -R "$target" || true
systemctl reload arcade.service 2>/dev/null || pkill -HUP -x arcade || true
HOOK
chmod 0755 "$hook"
echo "deploy hook installed: $hook"
[ "$hook_only" -eq 1 ] && exit 0

dargs=()
for d in "${all[@]}"; do dargs+=(-d "$d"); done
echo "requesting a certificate for: ${all[*]}"

if command -v certbot >/dev/null; then
  args=(certonly --non-interactive --agree-tos --keep-until-expiring --expand --cert-name "$name"
        --key-type ecdsa "${dargs[@]}")
  if [ -n "$email" ]; then args+=(-m "$email"); else args+=(--register-unsafely-without-email); fi
  [ "$staging" -eq 1 ] && args+=(--staging)
  if [ -n "$plugin" ]; then
    args+=("--$plugin")
    [ -n "$creds" ] && args+=("--$plugin-credentials" "$creds")
  elif [ -n "$webroot" ]; then
    install -d "$webroot/.well-known/acme-challenge"
    args+=(--webroot -w "$webroot")
  else
    args+=(--standalone --preferred-challenges http)
  fi
  certbot "${args[@]}"
  RENEWED_LINEAGE=/etc/letsencrypt/live/$name "$hook"
  echo "Renewal runs from certbot's systemd timer or cron job; the deploy hook reloads the arcade."
elif command -v acme.sh >/dev/null || [ -x "$HOME/.acme.sh/acme.sh" ]; then
  acme=$(command -v acme.sh || echo "$HOME/.acme.sh/acme.sh")
  args=(--issue "${dargs[@]}" --keylength ec-256 --server letsencrypt)
  [ "$staging" -eq 1 ] && args+=(--staging)
  if [ -n "$plugin" ]; then args+=(--dns "$plugin")
  elif [ -n "$webroot" ]; then args+=(-w "$webroot")
  else args+=(--standalone); fi
  if [ -n "$email" ]; then "$acme" --register-account -m "$email" --server letsencrypt || true; fi
  "$acme" "${args[@]}" || [ $? -eq 2 ]   # 2 = not due for renewal
  "$acme" --install-cert -d "$name" --ecc \
    --fullchain-file "$target/fullchain.pem" --key-file "$target/privkey.pem" \
    --reloadcmd "chgrp arcade $target/privkey.pem 2>/dev/null; chmod 0640 $target/privkey.pem; systemctl reload arcade.service || pkill -HUP -x arcade"
else
  echo "neither certbot nor acme.sh found; install one of them (e.g. apt install certbot)" >&2
  exit 1
fi

cat <<MSG

Certificate installed in $target. In $config set:
  "port": 443, "publicHost": "$name",
  "tls": { "enabled": true, "certFile": "$target/fullchain.pem", "keyFile": "$target/privkey.pem",
           "redirectHttpPort": 80${webroot:+, "acmeWebroot": "$webroot"} }
and allow CAP_NET_BIND_SERVICE in arcade.service (see docs/USAGE.md), or put
the arcade behind a reverse proxy.
MSG
