#!/usr/bin/env bash
# enable-linger: let a user's systemd services start at boot without a login.
#
#   enable-linger              # enable for the current user
#   enable-linger <user>       # enable for another user
#   enable-linger --status [user]
#   enable-linger --disable [user]
#
# Why: Home Manager services (OpenClaw gateway, immich, ...) are systemd *user*
# units. Without lingering they only start once that user logs in. Lingering is
# a root-owned flag (/var/lib/systemd/linger/<user>), so Home Manager cannot set
# it; this needs sudo once per machine and then persists across reboots.
# Safe to re-run: it does nothing when lingering is already on.
set -euo pipefail

action=enable
case "${1:-}" in
  --status) action=status; shift ;;
  --disable) action=disable; shift ;;
  -h|--help)
    cat <<'USAGE'
usage: enable-linger [user]            enable (default: current user)
       enable-linger --status [user]   show the current setting
       enable-linger --disable [user]  turn it off again
USAGE
    exit 0 ;;
esac
user="${1:-$(id -un)}"

command -v loginctl >/dev/null || { echo "loginctl not found (systemd required)" >&2; exit 1; }
id "$user" >/dev/null 2>&1 || { echo "no such user: $user" >&2; exit 1; }

linger() { loginctl show-user "$user" -p Linger --value 2>/dev/null || echo no; }

case "$action" in
  status)
    echo "Linger for $user: $(linger)"
    ;;
  enable)
    if [ "$(linger)" = yes ] || [ -e "/var/lib/systemd/linger/$user" ]; then
      echo "Lingering already enabled for $user"
      exit 0
    fi
    echo "Enabling lingering for $user (asks for your sudo password once)"
    sudo loginctl enable-linger "$user"
    echo "Linger for $user: $(linger)"
    echo "User services now start at boot, no login needed."
    ;;
  disable)
    sudo loginctl disable-linger "$user"
    echo "Linger for $user: $(linger)"
    ;;
esac
