#!/usr/bin/env bash
set -euo pipefail

# Headless home-server setup for a Mac (mini). Idempotent: safe to re-run.
#
#   bash ~/dotfiles/scripts/setup-mac-server.sh            # apply everything
#   bash ~/dotfiles/scripts/setup-mac-server.sh --status   # report only, changes nothing
#   bash ~/dotfiles/scripts/setup-mac-server.sh --no-tailscale
#   bash ~/dotfiles/scripts/setup-mac-server.sh --auto-power-on      # power on by itself after an outage
#   bash ~/dotfiles/scripts/setup-mac-server.sh --ip=192.168.88.200  # pin this address instead
#   bash ~/dotfiles/scripts/setup-mac-server.sh --no-pin-ip          # leave the address to DHCP
#   bash ~/dotfiles/scripts/setup-mac-server.sh --unpin-ip           # revert to plain DHCP, then exit
#
# Applies:
#   1. Power: stay OFF after a power failure (press the button to start; use
#      --auto-power-on to boot by itself), never sleep, wake on network
#   2. Fixed LAN address ("Using DHCP with manual address"): keeps the address
#      the router gave this Mac (or --ip), so the FileVault unlock target never
#      moves; no router admin access needed
#   3. Remote Login (SSH)  - also used to unlock FileVault after a (re)boot
#   4. Screen Sharing (VNC) OFF, with its legacy VNC password cleared: access
#      is SSH-only (third-party VNC viewers get a blank screen on macOS anyway)
#   5. Tailscale as a launchd system daemon (runs before login) via setup-tailscale.sh
# Then prints the steps that can't be scripted (admin console, Pi, iPad SSH app).

DOTFILES="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="apply"
WITH_TAILSCALE=1
PIN_IP=1
AUTORESTART=0
PIN_ADDR=""

for arg in "$@"; do
    case "$arg" in
        --status) MODE="status" ;;
        --no-tailscale) WITH_TAILSCALE=0 ;;
        --no-pin-ip) PIN_IP=0 ;;
        --auto-power-on) AUTORESTART=1 ;;
        --ip=*) PIN_ADDR="${arg#--ip=}" ;;
        --unpin-ip) MODE="unpin" ;;
        -h|--help) sed -n '4,25p' "$0"; exit 0 ;;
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
RM_PREFS="/Library/Preferences/com.apple.RemoteManagement"
VNC_PW_FILE="/Library/Preferences/com.apple.VNCSettings.txt"
TS_PLIST="/Library/LaunchDaemons/com.tailscale.tailscaled.plist"

ok()   { printf '  \033[32m✔\033[0m %s\n' "$*"; }
bad()  { printf '  \033[31m✘\033[0m %s\n' "$*"; }
info() { printf '  - %s\n' "$*"; }

pmset_value() { pmset -g | awk -v k="$1" '$1 == k { print $2; exit }'; }
listening()   { nc -z -G 2 127.0.0.1 "$1" >/dev/null 2>&1; }

# Network service name (e.g. "Wi-Fi") for a device (e.g. en1).
service_for() {
    networksetup -listnetworkserviceorder | awk -v d="$1" '
        /^\(([0-9]+|\*)\) / { name = $0; sub(/^\(([0-9]+|\*)\) /, "", name) }
        index($0, "Device: " d ")") { print name; exit }'
}
# 0 if the service uses "Using DHCP with manual address" (manual IP + DHCP router).
is_pinned() { ! networksetup -getinfo "$1" | head -n1 | grep -q '^DHCP Configuration'; }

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
    v="$(pmset_value autorestart)"
    case "$v" in
        0) ok "autorestart 0 (stays off after a power failure)" ;;
        1) ok "autorestart 1 (powers on by itself after a power failure)" ;;
        *) bad "autorestart ${v:-?}" ;;
    esac
    v="$(pmset_value sleep)";       [ "$v" = 0 ] && ok "sleep 0" || bad "sleep ${v:-?} (should be 0)"
    v="$(pmset_value disksleep)";   [ "$v" = 0 ] && ok "disksleep 0" || bad "disksleep ${v:-?} (should be 0)"
    v="$(pmset_value womp)";        [ "$v" = 1 ] && ok "womp 1 (wake on network)" || bad "womp ${v:-?} (should be 1)"

    echo "==> Remote access"
    listening 22   && ok "Remote Login (SSH) listening on 22" || bad "Remote Login (SSH) off"
    listening 5900 && bad "Screen Sharing on (SSH-only setup expects it off)" || ok "Screen Sharing off"
    if [ "$(defaults read "$RM_PREFS" VNCLegacyConnectionsEnabled 2>/dev/null)" = 1 ]; then
        bad "legacy VNC password enabled"
    fi

    echo "==> Tailscale"
    if [ -d /Applications/Tailscale.app ]; then bad "Tailscale.app installed (conflicts with the system daemon)"; fi
    if [ -f "$TS_PLIST" ]; then ok "system daemon installed ($TS_PLIST)"; else bad "system daemon not installed"; fi
    if command -v tailscale >/dev/null 2>&1 && tailscale status >/dev/null 2>&1; then
        ok "connected as $(tailscale status --json 2>/dev/null | awk -F'"' '/"DNSName"/ { print $4; exit }')"
    else
        bad "not connected"
    fi

    echo "==> Disk / network"
    lan_info
    if [ -n "${IFACE:-}" ]; then
        local svc; svc="$(service_for "$IFACE")"
        if [ -n "$svc" ] && is_pinned "$svc"; then
            ok "LAN address fixed on \"$svc\" ($LAN_IP)"
        else
            bad "LAN address from DHCP on \"${svc:-$IFACE}\" (may change; run: make -C ~/dotfiles mac-server)"
        fi
    fi
    if networksetup -listnetworkserviceorder 2>/dev/null | grep -q "io.tailscale.ipn"; then
        bad "leftover Tailscale app VPN entry: remove it in System Settings -> VPN"
    fi
    if fdesetup isactive >/dev/null 2>&1; then
        info "FileVault ON: after each boot, unlock via SSH from the LAN (or the Pi subnet route)"
    else
        info "FileVault off: boots fully unattended"
    fi
    if [ -n "$LAN_IP" ]; then
        info "LAN: $LAN_IP on $IFACE ($LAN_CIDR, gateway $GATEWAY)"
    else
        bad "no default route / LAN address"
    fi
}

pin_ip() {
    lan_info
    if [ -z "${IFACE:-}" ] || [ -z "$LAN_IP" ]; then
        bad "no LAN address found; skipping the fixed address"
        return
    fi
    local svc target
    svc="$(service_for "$IFACE")"
    target="${PIN_ADDR:-$LAN_IP}"
    if [ -z "$svc" ]; then
        bad "no network service for $IFACE; skipping the fixed address"
        return
    fi
    if is_pinned "$svc" && [ "$target" = "$LAN_IP" ]; then
        ok "LAN address already fixed: $LAN_IP on \"$svc\""
        return
    fi
    if [ "$target" != "$LAN_IP" ] && ping -c1 -t1 "$target" >/dev/null 2>&1; then
        bad "$target answers ping, so another device has it; not changing the address"
        return
    fi
    echo "==> Fixing the LAN address: $target on \"$svc\" (router and DNS stay automatic)..."
    if [ "$target" != "$LAN_IP" ]; then
        echo "    The address changes from $LAN_IP; SSH sessions to the old address will drop."
    fi
    sudo networksetup -setmanualwithdhcprouter "$svc" "$target"
    sleep 3
    ok "LAN address fixed: $target (undo: --unpin-ip)"
}

unpin_ip() {
    lan_info
    local svc; svc="$(service_for "${IFACE:-}")"
    if [ -z "$svc" ]; then
        echo "No network service found for the default route." >&2
        exit 1
    fi
    echo "==> Returning \"$svc\" to plain DHCP..."
    sudo networksetup -setdhcp "$svc"
    ok "\"$svc\" uses DHCP again"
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

disable_screen_sharing() {
    if listening 5900; then
        echo "==> Turning Screen Sharing off..."
        sudo launchctl bootout "system/$VNC_LABEL" 2>/dev/null || true
    fi
    sudo launchctl disable "system/$VNC_LABEL"
    # Clear the "VNC viewers may control screen with password" toggle and its password.
    sudo defaults write "$RM_PREFS" VNCLegacyConnectionsEnabled -bool false
    sudo rm -f "$VNC_PW_FILE"
    sleep 1
    if listening 5900; then
        bad "Screen Sharing still on. Turn it off in System Settings -> General -> Sharing."
    else
        ok "Screen Sharing off, legacy VNC password cleared"
    fi
}

apply() {
    if [ "$AUTORESTART" = 1 ]; then
        echo "==> Power: power on by itself after a power failure, no sleep, wake on network"
    else
        echo "==> Power: stay off after a power failure, no sleep, wake on network"
    fi
    sudo pmset -a autorestart "$AUTORESTART" sleep 0 disksleep 0 womp 1
    ok "pmset applied"

    if [ "$PIN_IP" = 1 ]; then pin_ip; fi

    enable_daemon "$SSH_LABEL" "$SSH_PLIST" "Remote Login (SSH)" 22
    disable_screen_sharing

    if [ "$WITH_TAILSCALE" = 1 ]; then
        echo "==> Tailscale system daemon"
        bash "$DOTFILES/scripts/setup-tailscale.sh"
    fi

    echo ""
    status

    lan_info
    # Resolve fallbacks here: an apostrophe inside ${var:-...} within an
    # unquoted heredoc is a "bad substitution" in bash.
    local ip_txt="${LAN_IP:-the Mac LAN IP}" cidr_txt="${LAN_CIDR:-LAN}" me
    me="$(whoami)@${LAN_IP:-<mac-lan-ip>}"
    cat <<EOF

==> Manual steps (once per machine)
  1. System Settings -> General -> Sharing -> Remote Login (i): limit it to your
     user ("Allow access for: Only these users").
  2. The LAN address is fixed on this Mac ($ip_txt). Optional: also reserve it in the
     router so DHCP never hands it to another device. Ethernet beats Wi-Fi.
  3. Tailscale admin console: disable key expiry for this Mac (and remove stale nodes).
  4. Pi subnet router, so a FileVault unlock works away from home. On the Pi:
       bash ~/dotfiles/scripts/setup-tailscale.sh --subnet-router
     (it detects the Pi's own LAN; should match this Mac: $cidr_txt)
     then approve the route in the admin console (Pi -> Edit route settings).
  5. iPad: Tailscale + an SSH app (Termius, Blink).
  6. Test: restart (or power on after an outage), then from the iPad on mobile data:
       ssh $me   # unlock FileVault (via the Pi route)
     then, once macOS is up: ssh $(whoami)@<mac-tailscale-name>
  Planned reboots: sudo fdesetup authrestart (skips the FileVault unlock once).
EOF
}

if [ "$MODE" = "status" ]; then
    status
elif [ "$MODE" = "unpin" ]; then
    unpin_ip
else
    apply
fi
