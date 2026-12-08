#!/usr/bin/env bash
# Installs Crish Crash as a hardened systemd service.
#
# Usage: sudo scripts/install.sh [path/to/crishcrash-binary]
#        sudo scripts/install.sh --uninstall
#
# What it does:
#   * copies the binary to /usr/local/bin/crishcrash (root:root 0755)
#   * creates /etc/crishcrash/config.json from configs/crishcrash.json (if absent)
#     with dataDir=/var/lib/crishcrash
#   * installs deploy/systemd/crishcrash.service (+ certificate reload path unit)
#   * loads the SELinux module (if SELinux is enabled and the tools exist) or the
#     AppArmor profile (if AppArmor is enabled)
#   * enables and starts the service
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo)" >&2; exit 1; }

if [ "${1:-}" = "--uninstall" ]; then
  systemctl disable --now crishcrash.service crishcrash-certs-reload.path 2>/dev/null || true
  rm -f /etc/systemd/system/crishcrash.service /etc/systemd/system/crishcrash-certs-reload.{path,service}
  systemctl daemon-reload
  rm -f /usr/local/bin/crishcrash
  command -v semodule >/dev/null && semodule -r crishcrash 2>/dev/null || true
  if [ -f /etc/apparmor.d/usr.local.bin.crishcrash ]; then
    apparmor_parser -R /etc/apparmor.d/usr.local.bin.crishcrash 2>/dev/null || true
    rm -f /etc/apparmor.d/usr.local.bin.crishcrash
  fi
  echo "Uninstalled. Configuration (/etc/crishcrash) and data (/var/lib/crishcrash) were kept."
  exit 0
fi

bin=${1:-$root/bin/crishcrash}
[ -x "$bin" ] || { echo "binary $bin not found; run 'make build' first" >&2; exit 1; }

if ! id crishcrash >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home --home-dir /var/lib/crishcrash \
    --shell "$(command -v nologin || echo /bin/false)" --comment "Crish Crash game server" crishcrash
  echo "created system user crishcrash"
fi
install -o root -g root -m 0755 "$bin" /usr/local/bin/crishcrash
install -d -o root -g root -m 0755 /etc/crishcrash
install -d -o root -g crishcrash -m 0750 /etc/crishcrash/tls
install -d -o crishcrash -g crishcrash -m 0700 /var/lib/crishcrash
for f in /etc/crishcrash/tls/*.pem; do [ -e "$f" ] && chown root:crishcrash "$f" && chmod 0640 "$f"; done
if [ ! -f /etc/crishcrash/config.json ]; then
  sed -e 's#"dataDir": "./data"#"dataDir": "/var/lib/crishcrash"#' "$root/configs/crishcrash.json" > /etc/crishcrash/config.json
  chmod 0644 /etc/crishcrash/config.json
  echo "created /etc/crishcrash/config.json"
fi
/usr/local/bin/crishcrash -config /etc/crishcrash/config.json -check-config

install -m 0644 "$root/deploy/systemd/crishcrash.service" /etc/systemd/system/crishcrash.service
install -m 0644 "$root/deploy/systemd/crishcrash-certs-reload.path" /etc/systemd/system/
install -m 0644 "$root/deploy/systemd/crishcrash-certs-reload.service" /etc/systemd/system/

if command -v selinuxenabled >/dev/null && selinuxenabled; then
  if [ -f /usr/share/selinux/devel/Makefile ]; then
    port=$(sed -n 's/^ *"port": *\([0-9]*\).*/\1/p' /etc/crishcrash/config.json | head -1)
    "$root/deploy/selinux/build.sh" "${port:-8080}"
  else
    echo "SELinux is enabled but selinux-policy-devel is missing; the service runs unconfined by SELinux." >&2
  fi
elif [ -d /sys/kernel/security/apparmor ] && command -v apparmor_parser >/dev/null; then
  install -m 0644 "$root/deploy/apparmor/usr.local.bin.crishcrash" /etc/apparmor.d/usr.local.bin.crishcrash
  apparmor_parser -r /etc/apparmor.d/usr.local.bin.crishcrash
  echo "AppArmor profile loaded"
fi

systemctl daemon-reload
systemctl enable --now crishcrash.service
[ -f /etc/crishcrash/tls/fullchain.pem ] && systemctl enable --now crishcrash-certs-reload.path || true
systemctl --no-pager status crishcrash.service | head -5 || true
echo
echo "Installed. Security exposure report: systemd-analyze security crishcrash.service"
