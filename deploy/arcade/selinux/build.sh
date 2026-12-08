#!/usr/bin/env bash
# Builds and installs the Arcade SELinux policy module, labels the ports and
# the installed files. Requires selinux-policy-devel (Fedora/RHEL) or
# selinux-policy-dev (Debian).
#
# Usage: sudo deploy/arcade/selinux/build.sh [PUBLIC_PORTS] [GAME_PORTS]
#   PUBLIC_PORTS  launcher + public game ports  (default 8080-8099)
#   GAME_PORTS    loopback ports of the games   (default 19100-19199)
# Ports 80/443 are already http_port_t, which the module allows as well.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v make >/dev/null || [ ! -f /usr/share/selinux/devel/Makefile ]; then
  echo "error: SELinux policy development files not found (install selinux-policy-devel)" >&2
  exit 1
fi
public=${1:-8080-8099}
games=${2:-19100-19199}

make -f /usr/share/selinux/devel/Makefile arcade.pp
semodule -i arcade.pp

label() { # type range
  semanage port -a -t "$1" -p tcp "$2" 2>/dev/null || semanage port -m -t "$1" -p tcp "$2"
}
label arcade_port_t "$public"
label arcade_game_port_t "$games"

[ -d /usr/local/lib/arcade/games ] && restorecon -RF /usr/local/lib/arcade/games
for path in /usr/local/bin/arcade /etc/arcade /var/lib/arcade /var/lib/private/arcade; do
  [ -e "$path" ] && restorecon -RF "$path"
done
echo "SELinux module installed. Check with:"
echo "  semodule -l | grep arcade"
echo "  ps -eZ | grep arcade_          (launcher: arcade_t, games: arcade_game_t)"
