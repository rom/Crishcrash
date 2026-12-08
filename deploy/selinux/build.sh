#!/usr/bin/env bash
# Builds and installs the Crish Crash SELinux policy module.
# Requires: selinux-policy-devel (Fedora/RHEL) or selinux-policy-dev (Debian).
# Usage: sudo deploy/selinux/build.sh [port ...]     (default port 8080)
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v make >/dev/null || [ ! -f /usr/share/selinux/devel/Makefile ]; then
  echo "error: SELinux policy development files not found (install selinux-policy-devel)" >&2
  exit 1
fi

make -f /usr/share/selinux/devel/Makefile crishcrash.pp
semodule -i crishcrash.pp

ports=("$@")
[ ${#ports[@]} -eq 0 ] && ports=(8080)
for p in "${ports[@]}"; do
  semanage port -a -t crishcrash_port_t -p tcp "$p" 2>/dev/null \
    || semanage port -m -t crishcrash_port_t -p tcp "$p"
done

for path in /usr/local/bin/crishcrash /etc/crishcrash /var/lib/crishcrash /var/lib/private/crishcrash; do
  [ -e "$path" ] && restorecon -RFv "$path"
done
echo "SELinux module installed. Check with: semodule -l | grep crishcrash; ps -eZ | grep crishcrash"
