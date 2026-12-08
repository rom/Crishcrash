#!/usr/bin/env bash
# Obtains and renews a Let's Encrypt certificate for Crish Crash with certbot
# (or acme.sh if certbot is not installed) and installs it into
# /etc/crishcrash/tls, then reloads the server (SIGHUP re-reads the files).
#
# Usage:
#   sudo scripts/letsencrypt.sh -d game.example.com [-d www.example.com] -m admin@example.com [options]
# Options:
#   -d DOMAIN   domain name (repeatable, first one is the certificate name)
#   -m EMAIL    account e-mail for expiry notices
#   -w DIR      webroot mode: use DIR for http-01 challenges. Configure the
#               game with  "tls": {"redirectHttpPort": 80, "acmeWebroot": DIR}
#               so the running server answers the challenges itself (no downtime).
#               Without -w, certbot's standalone mode is used (port 80 must be free).
#   -s          use the Let's Encrypt staging environment (for testing)
#   -t DIR      target directory (default /etc/crishcrash/tls)
#   -r          only install the renewal deploy hook / timer, do not request
set -euo pipefail

domains=() email="" webroot="" staging=0 target=/etc/crishcrash/tls hook_only=0
while getopts "d:m:w:st:rh" o; do
  case "$o" in
    d) domains+=("$OPTARG") ;;
    m) email=$OPTARG ;;
    w) webroot=$OPTARG ;;
    s) staging=1 ;;
    t) target=$OPTARG ;;
    r) hook_only=1 ;;
    *) sed -n '2,22p' "$0"; exit 1 ;;
  esac
done
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
[ ${#domains[@]} -gt 0 ] || { echo "at least one -d DOMAIN is required" >&2; exit 1; }
name=${domains[0]}

install -d -m 0750 "$target"
getent group crishcrash >/dev/null 2>&1 && chgrp crishcrash "$target"

# deploy hook: copies the renewed certificate atomically and reloads the server
hook=/etc/letsencrypt/renewal-hooks/deploy/crishcrash.sh
install -d /etc/letsencrypt/renewal-hooks/deploy
cat > "$hook" <<HOOK
#!/bin/sh
# Installed by crishcrash scripts/letsencrypt.sh
set -e
live=/etc/letsencrypt/live/$name
[ -n "\${RENEWED_LINEAGE:-}" ] && [ "\$RENEWED_LINEAGE" != "\$live" ] && exit 0
umask 077
install -m 0644 "\$live/fullchain.pem" "$target/fullchain.pem.new"
grp=root; getent group crishcrash >/dev/null 2>&1 && grp=crishcrash
install -m 0640 -g "\$grp" "\$live/privkey.pem" "$target/privkey.pem.new"
mv -f "$target/fullchain.pem.new" "$target/fullchain.pem"
mv -f "$target/privkey.pem.new" "$target/privkey.pem"
command -v restorecon >/dev/null 2>&1 && restorecon -R "$target" || true
systemctl reload crishcrash.service 2>/dev/null || pkill -HUP -x crishcrash || true
HOOK
chmod 0755 "$hook"
echo "deploy hook installed: $hook"
[ "$hook_only" -eq 1 ] && exit 0

dargs=()
for d in "${domains[@]}"; do dargs+=(-d "$d"); done

if command -v certbot >/dev/null; then
  args=(certonly --non-interactive --agree-tos --keep-until-expiring --cert-name "$name" "${dargs[@]}")
  if [ -n "$email" ]; then args+=(-m "$email"); else args+=(--register-unsafely-without-email); fi
  [ "$staging" -eq 1 ] && args+=(--staging)
  if [ -n "$webroot" ]; then
    install -d "$webroot/.well-known/acme-challenge"
    args+=(--webroot -w "$webroot")
  else
    args+=(--standalone --preferred-challenges http)
  fi
  certbot "${args[@]}"
  RENEWED_LINEAGE=/etc/letsencrypt/live/$name "$hook"
  echo "Renewal is handled by certbot's systemd timer / cron job; the deploy hook reloads the game."
elif command -v acme.sh >/dev/null || [ -x "$HOME/.acme.sh/acme.sh" ]; then
  acme=$(command -v acme.sh || echo "$HOME/.acme.sh/acme.sh")
  args=(--issue "${dargs[@]}" --keylength ec-256)
  [ "$staging" -eq 1 ] && args+=(--staging)
  if [ -n "$webroot" ]; then args+=(-w "$webroot"); else args+=(--standalone); fi
  [ -n "$email" ] && "$acme" --register-account -m "$email" || true
  "$acme" "${args[@]}" || [ $? -eq 2 ]   # 2 = not due for renewal
  "$acme" --install-cert -d "$name" --ecc \
    --fullchain-file "$target/fullchain.pem" --key-file "$target/privkey.pem" \
    --reloadcmd "chgrp crishcrash $target/privkey.pem 2>/dev/null; chmod 0640 $target/privkey.pem; systemctl reload crishcrash.service || pkill -HUP -x crishcrash"
else
  echo "neither certbot nor acme.sh found; install one of them (e.g. apt install certbot)" >&2
  exit 1
fi

cat <<MSG

Certificate installed in $target. Configure /etc/crishcrash/config.json:
  "port": 443,
  "tls": { "enabled": true, "certFile": "$target/fullchain.pem", "keyFile": "$target/privkey.pem",
           "redirectHttpPort": 80${webroot:+, "acmeWebroot": "$webroot"} }
MSG
