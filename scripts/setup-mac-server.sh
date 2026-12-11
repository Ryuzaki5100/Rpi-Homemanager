#!/usr/bin/env bash
set -euo pipefail

# Headless home-server setup for a Mac (mini). Idempotent: safe to re-run.
#
#   bash ~/dotfiles/scripts/setup-mac-server.sh            # apply everything
#   bash ~/dotfiles/scripts/setup-mac-server.sh --status   # report only, changes nothing
#   bash ~/dotfiles/scripts/setup-mac-server.sh --no-tailscale
#
# Applies:
#   1. Power: start up after a power failure, never sleep, wake on network
#   2. Remote Login (SSH)  - also used to unlock FileVault after a power cut
#   3. Screen Sharing (VNC) - for remote screen from an iPad/another Mac
#   4. Tailscale as a launchd system daemon (runs before login) via setup-tailscale.sh
# Then prints the manual steps that can't be scripted (router, admin console,
# Pi subnet router, iPad apps).

DOTFILES="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="apply"
WITH_TAILSCALE=1

for arg in "$@"; do
    case "$arg" in
        --status) MODE="status" ;;
        --no-tailscale) WITH_TAILSCALE=0 ;;
        -h|--help) sed -n '4,17p' "$0"; exit 0 ;;
        *) echo "Unknown option: $arg" >&2; exit 1 ;;
    esac
done

if [ "$(uname -s)" != "Darwin" ]; then
    echo "This script is macOS-only. On the Pi use:" >&2
    echo "  bash ~/dotfiles/scripts/setup-tailscale.sh --subnet-router" >&2
    exit 1
fi
if [ "$EUID" -eq 0 ]; then
    echo "Do not run as root. This script uses sudo when needed." >&2
    exit 1
fi

SSH_LABEL="com.openssh.sshd"
SSH_PLIST="/System/Library/LaunchDaemons/ssh.plist"
VNC_LABEL="com.apple.screensharing"
VNC_PLIST="/System/Library/LaunchDaemons/com.apple.screensharing.plist"
TS_PLIST="/Library/LaunchDaemons/com.tailscale.tailscaled.plist"

ok()   { printf '  \033[32m✔\033[0m %s\n' "$*"; }
bad()  { printf '  \033[31m✘\033[0m %s\n' "$*"; }
info() { printf '  - %s\n' "$*"; }

pmset_value() { pmset -g | awk -v k="$1" '$1 == k { print $2; exit }'; }
listening()   { nc -z -G 2 127.0.0.1 "$1" >/dev/null 2>&1; }

# Default-route interface, its IPv4, and the LAN in CIDR form (e.g. 192.168.88.0/24).
lan_info() {
    IFACE="$(route -n get default 2>/dev/null | awk '/interface:/ { print $2 }')"
    LAN_IP=""; LAN_CIDR=""; GATEWAY=""
    [ -n "$IFACE" ] || return 0
    LAN_IP="$(ipconfig getifaddr "$IFACE" 2>/dev/null || true)"
    GATEWAY="$(route -n get default 2>/dev/null | awk '/gateway:/ { print $2 }')"
    local mask; mask="$(ipconfig getoption "$IFACE" subnet_mask 2>/dev/null || true)"
    [ -n "$LAN_IP" ] && [ -n "$mask" ] || return 0
    local IFS=. i prefix=0 net=()
    local -a ip=($LAN_IP) m=($mask)
    for i in 0 1 2 3; do
        net[i]=$(( ip[i] & m[i] ))
        local b=${m[i]}
        while [ "$b" -gt 0 ]; do prefix=$(( prefix + (b & 1) )); b=$(( b >> 1 )); done
    done
    LAN_CIDR="${net[0]}.${net[1]}.${net[2]}.${net[3]}/$prefix"
}

status() {
    echo "==> Power"
    local v
    v="$(pmset_value autorestart)"; [ "$v" = 1 ] && ok "autorestart 1 (starts after power failure)" || bad "autorestart ${v:-?} (should be 1)"
    v="$(pmset_value sleep)";       [ "$v" = 0 ] && ok "sleep 0" || bad "sleep ${v:-?} (should be 0)"
    v="$(pmset_value disksleep)";   [ "$v" = 0 ] && ok "disksleep 0" || bad "disksleep ${v:-?} (should be 0)"
    v="$(pmset_value womp)";        [ "$v" = 1 ] && ok "womp 1 (wake on network)" || bad "womp ${v:-?} (should be 1)"

    echo "==> Remote access"
    listening 22   && ok "Remote Login (SSH) listening on 22" || bad "Remote Login (SSH) off"
    listening 5900 && ok "Screen Sharing listening on 5900" || bad "Screen Sharing off"

    echo "==> Tailscale"
    if [ -d /Applications/Tailscale.app ]; then bad "Tailscale.app installed (conflicts with the system daemon)"; fi
    if [ -f "$TS_PLIST" ]; then ok "system daemon installed ($TS_PLIST)"; else bad "system daemon not installed"; fi
    if command -v tailscale >/dev/null 2>&1 && tailscale status >/dev/null 2>&1; then
        ok "connected as $(tailscale status --json 2>/dev/null | awk -F'"' '/"DNSName"/ { print $4; exit }')"
    else
        bad "not connected"
    fi

    echo "==> Disk / network"
    if fdesetup isactive >/dev/null 2>&1; then
        info "FileVault ON: after a power cut, unlock via SSH from the LAN (or the Pi subnet route)"
    else
        info "FileVault off: boots fully unattended"
    fi
    lan_info
    if [ -n "$LAN_IP" ]; then
        info "LAN: $LAN_IP on $IFACE ($LAN_CIDR, gateway $GATEWAY)"
    else
        bad "no default route / LAN address"
    fi
}

enable_daemon() { # label plist name port
    local label="$1" plist="$2" name="$3" port="$4"
    if listening "$port"; then
        ok "$name already on"
        return
    fi
    echo "==> Enabling $name..."
    sudo launchctl enable "system/$label"
    sudo launchctl bootstrap system "$plist" 2>/dev/null || sudo launchctl kickstart -k "system/$label" 2>/dev/null || true
    sleep 2
    if listening "$port"; then
        ok "$name on"
    else
        bad "$name did not start. Turn it on in System Settings -> General -> Sharing."
    fi
}

apply() {
    echo "==> Power: start after power failure, no sleep, wake on network"
    sudo pmset -a autorestart 1 sleep 0 disksleep 0 womp 1
    ok "pmset applied"

    enable_daemon "$SSH_LABEL" "$SSH_PLIST" "Remote Login (SSH)" 22
    enable_daemon "$VNC_LABEL" "$VNC_PLIST" "Screen Sharing" 5900

    if [ "$WITH_TAILSCALE" = 1 ]; then
        echo "==> Tailscale system daemon"
        bash "$DOTFILES/scripts/setup-tailscale.sh"
    fi

    echo ""
    status

    lan_info
    cat <<EOF

==> Manual steps (once per machine)
  1. System Settings -> General -> Sharing: limit Remote Login and Screen Sharing
     to your user ("Allow access for: Only these users").
  2. Router: reserve ${LAN_IP:-this Mac's IP} for this Mac (DHCP reservation). Ethernet beats Wi-Fi.
  3. Tailscale admin console: disable key expiry for this Mac (and remove stale nodes).
  4. Pi subnet router, so a FileVault unlock works away from home. On the Pi:
       bash ~/dotfiles/scripts/setup-tailscale.sh --subnet-router
     (it detects the Pi's own LAN; should match this Mac's ${LAN_CIDR:-LAN})
     then approve the route in the admin console (Pi -> Edit route settings).
  5. iPad: Tailscale + a VNC app (vnc://<mac-tailscale-name>) + an SSH app.
  6. Headless? An HDMI dummy plug gives Screen Sharing a sane resolution.
  7. Test: pull the power cable, plug back in, then from the iPad on mobile data:
       ssh $(whoami)@${LAN_IP:-<mac-lan-ip>}   # unlock FileVault
     then connect VNC to the Mac's Tailscale name.
  Planned reboots: sudo fdesetup authrestart (skips the FileVault unlock once).
EOF
}

if [ "$MODE" = "status" ]; then
    status
else
    apply
fi
