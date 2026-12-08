#!/usr/bin/env bash
# Installs the Arcade launcher and its games as a hardened systemd service.
#
# Usage: sudo scripts/arcade-install.sh [-b BINARY] [-g GAMES_DIR]
#        sudo scripts/arcade-install.sh --uninstall
#   -b BINARY     launcher binary            (default: ./bin/arcade, see 'make arcade')
#   -g GAMES_DIR  built games                (default: ./games, see 'make games')
#
# What it does:
#   * creates the system user "arcade"
#   * installs the launcher to /usr/local/bin/arcade and the games to
#     /usr/local/lib/arcade/games (root owned, read only for the service)
#   * creates /etc/arcade/config.json (if absent) with dataDir=/var/lib/arcade,
#     and a random admin token in /etc/arcade/admin.token (root:arcade 0640)
#   * installs deploy/arcade/systemd/* (service + certificate reload path unit)
#   * loads the SELinux module (SELinux enforcing/permissive and devel files
#     present) or the AppArmor profiles (AppArmor enabled)
#   * enables and starts arcade.service
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
units=(arcade.service arcade-certs-reload.path arcade-certs-reload.service)

if [ "${1:-}" = "--uninstall" ]; then
  systemctl disable --now arcade.service arcade-certs-reload.path 2>/dev/null || true
  for u in "${units[@]}"; do rm -f "/etc/systemd/system/$u"; done
  systemctl daemon-reload
  rm -rf /usr/local/bin/arcade /usr/local/lib/arcade /usr/local/share/doc/arcade
  command -v semodule >/dev/null && semodule -r arcade 2>/dev/null || true
  if [ -f /etc/apparmor.d/usr.local.bin.arcade ]; then
    apparmor_parser -R /etc/apparmor.d/usr.local.bin.arcade 2>/dev/null || true
    rm -f /etc/apparmor.d/usr.local.bin.arcade
  fi
  echo "Uninstalled. Configuration (/etc/arcade) and data (/var/lib/arcade) were kept."
  exit 0
fi

bin=$root/bin/arcade games=$root/games
while getopts "b:g:h" o; do
  case "$o" in
    b) bin=$OPTARG ;;
    g) games=$OPTARG ;;
    *) sed -n '2,19p' "$0"; exit 1 ;;
  esac
done
[ -x "$bin" ] || { echo "launcher $bin not found; run 'make arcade' first" >&2; exit 1; }
[ -d "$games" ] || { echo "games directory $games not found; run 'make games' first" >&2; exit 1; }

if ! id arcade >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home --home-dir /var/lib/arcade \
    --shell "$(command -v nologin || echo /bin/false)" --comment "Arcade launcher" arcade
  echo "created system user arcade"
fi

install -o root -g root -m 0755 "$bin" /usr/local/bin/arcade
# games: copied to a fresh directory and swapped in, so a running arcade never
# sees a half copied game; nothing in there is writable by the service
lib=/usr/local/lib/arcade
install -d -o root -g root -m 0755 "$lib"
rm -rf "$lib/games.new"
cp -a "$games" "$lib/games.new"
chown -R root:root "$lib/games.new"
chmod -R u+rwX,go+rX,go-w "$lib/games.new"
[ -d "$lib/games" ] && mv "$lib/games" "$lib/games.old"
mv "$lib/games.new" "$lib/games"
rm -rf "$lib/games.old"

install -d -o root -g root -m 0755 /usr/local/share/doc/arcade
install -m 0644 "$root"/docs/USAGE.md "$root"/docs/DESIGN.md "$root"/docs/SECURITY.md /usr/local/share/doc/arcade/

install -d -o root -g arcade -m 0750 /etc/arcade
install -d -o root -g arcade -m 0750 /etc/arcade/tls
install -d -o arcade -g arcade -m 0700 /var/lib/arcade
for f in /etc/arcade/tls/*.pem; do [ -e "$f" ] && chown root:arcade "$f" && chmod 0640 "$f"; done
if [ ! -s /etc/arcade/admin.token ]; then
  (umask 027; head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > /etc/arcade/admin.token)
  chown root:arcade /etc/arcade/admin.token
  chmod 0640 /etc/arcade/admin.token
  echo "created /etc/arcade/admin.token (moderation API)"
fi
if [ ! -f /etc/arcade/config.json ]; then
  sed -e 's#"dataDir": "data/arcade",#"dataDir": "/var/lib/arcade",#' \
      -e 's#"gamesDir": "games",#"gamesDir": "/usr/local/lib/arcade/games",\n  "access": { "adminTokenFile": "/etc/arcade/admin.token" },#' \
      "$root/configs/arcade.json" > /etc/arcade/config.json
  chown root:arcade /etc/arcade/config.json
  chmod 0640 /etc/arcade/config.json
  echo "created /etc/arcade/config.json"
fi
setpriv=()
command -v setpriv >/dev/null && setpriv=(setpriv --reuid=arcade --regid=arcade --init-groups --)
"${setpriv[@]}" /usr/local/bin/arcade -config /etc/arcade/config.json -check-config

for u in "${units[@]}"; do install -m 0644 "$root/deploy/arcade/systemd/$u" "/etc/systemd/system/$u"; done

if command -v selinuxenabled >/dev/null && selinuxenabled; then
  if [ -f /usr/share/selinux/devel/Makefile ]; then
    "$root/deploy/arcade/selinux/build.sh"
  else
    echo "SELinux is enabled but selinux-policy-devel is missing; the arcade runs unconfined by SELinux." >&2
  fi
elif [ -d /sys/kernel/security/apparmor ] && command -v apparmor_parser >/dev/null; then
  install -m 0644 "$root/deploy/arcade/apparmor/usr.local.bin.arcade" /etc/apparmor.d/usr.local.bin.arcade
  apparmor_parser -r /etc/apparmor.d/usr.local.bin.arcade
  echo "AppArmor profiles loaded (arcade, arcade//game)"
fi

systemctl daemon-reload
systemctl enable arcade.service
systemctl restart arcade.service
[ -f /etc/arcade/tls/fullchain.pem ] && systemctl enable --now arcade-certs-reload.path || true
systemctl --no-pager status arcade.service | head -5 || true
cat <<MSG

Installed. Next steps:
  * edit /etc/arcade/config.json (address, publicHost, TLS) and: systemctl restart arcade
  * security exposure report: systemd-analyze security arcade.service
  * logs: journalctl -u arcade -f
MSG
