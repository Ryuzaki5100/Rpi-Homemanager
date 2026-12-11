#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   bash ~/dotfiles/scripts/setup-tailscale.sh                  # install/connect
#   bash ~/dotfiles/scripts/setup-tailscale.sh --subnet-router  # Linux: also advertise this LAN
#   TS_ADVERTISE_ROUTES=10.0.0.0/24,192.168.1.0/24 bash ...     # Linux: explicit routes
# --subnet-router (or TS_ADVERTISE_ROUTES=auto) detects the LAN of the
# default-route interface at run time, so nothing is hardcoded.

for arg in "$@"; do
    case "$arg" in
        --subnet-router) TS_ADVERTISE_ROUTES="${TS_ADVERTISE_ROUTES:-auto}" ;;
        -h|--help) sed -n '4,9p' "$0"; exit 0 ;;
        *) echo "Unknown option: $arg" >&2; exit 1 ;;
    esac
done

if [ "$EUID" -eq 0 ]; then
    echo "Do not run as root. This script uses sudo when needed."
    exit 1
fi

# macOS: run the Nix-provided open-source tailscaled as a launchd system daemon,
# so the Mac joins the tailnet at boot, before anyone logs in (needed for a
# headless server). The GUI apps (standalone / App Store) only run after login
# and must not be installed alongside it.
if [ "$(uname -s)" = "Darwin" ]; then
    echo "==> macOS detected."

    if [ -d "/Applications/Tailscale.app" ]; then
        echo "Tailscale.app is installed; it conflicts with the tailscaled system daemon." >&2
        echo "Remove it first, then run this script again:" >&2
        echo "  1. In the menu bar app: Log out, then Quit Tailscale" >&2
        echo "  2. Delete the app: brew uninstall --cask tailscale-app if brew installed it," >&2
        echo "     otherwise move /Applications/Tailscale.app to the Trash (.pkg/.dmg/App Store installs)" >&2
        echo "  3. Remove any leftover Tailscale entry in System Settings -> VPN" >&2
        echo "     (and Network -> VPN & Filters)" >&2
        echo "  4. Empty the Trash and reboot" >&2
        exit 1
    fi

    TAILSCALE="$(command -v tailscale || true)"
    if [ -z "$TAILSCALE" ]; then
        echo "tailscale not found in PATH. Run 'home-manager switch' first." >&2
        exit 1
    fi
    TAILSCALED="$(dirname "$TAILSCALE")/tailscaled"
    if [ ! -x "$TAILSCALED" ]; then
        echo "tailscaled not found next to $TAILSCALE." >&2
        exit 1
    fi

    # The Nix build of tailscaled has no `install-system-daemon` subcommand, so
    # install the daemon by hand. The binary is copied out of /nix because the
    # Nix store volume may not be mounted yet when launchd starts daemons at
    # boot, and a store path changes on every update. The copy does not follow
    # Nix updates, so reinstall whenever the versions differ.
    INSTALLED="/usr/local/bin/tailscaled"
    LABEL="com.tailscale.tailscaled"
    PLIST="/Library/LaunchDaemons/$LABEL.plist"
    STATEDIR="/Library/Tailscale"
    want="$("$TAILSCALED" --version | head -n1)"
    have="$([ -x "$INSTALLED" ] && "$INSTALLED" --version 2>/dev/null | head -n1 || true)"
    if [ "$want" != "$have" ] || [ ! -f "$PLIST" ]; then
        echo "==> Installing tailscaled $want as a system daemon (was: ${have:-not installed})..."
        sudo launchctl bootout "system/$LABEL" 2>/dev/null || true
        sudo mkdir -p /usr/local/bin "$STATEDIR"
        sudo cp -L "$TAILSCALED" "$INSTALLED"
        sudo chown root:wheel "$INSTALLED"
        sudo chmod 0755 "$INSTALLED"
        sudo tee "$PLIST" >/dev/null <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$INSTALLED</string>
    <string>--statedir=$STATEDIR</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
</dict>
</plist>
EOF
        sudo chown root:wheel "$PLIST"
        sudo chmod 0644 "$PLIST"
        sudo launchctl bootstrap system "$PLIST"
        sleep 3
    else
        echo "==> tailscaled $want system daemon already installed."
    fi

    if sudo "$TAILSCALE" status --json 2>/dev/null | grep -q '"BackendState"[[:space:]]*:[[:space:]]*"Running"'; then
        echo "==> Already connected to the tailnet."
    else
        echo "==> Starting Tailscale login (open the printed URL)..."
        sudo "$TAILSCALE" up
    fi

    echo ""
    echo "==> Tailscale status:"
    "$TAILSCALE" status
    echo ""
    echo "Done! tailscaled starts at boot, before login."
    echo "Tip: disable key expiry for this machine in the Tailscale admin console."
    echo "After a Tailscale update in Nix, run this script again to refresh the daemon."
    exit 0
fi

TAILSCALE="$(command -v tailscale)"

if [ -z "$TAILSCALE" ]; then
    echo "tailscale not found in PATH. Run 'home-manager switch' first."
    exit 1
fi

TAILSCALED="$(dirname "$TAILSCALE")/tailscaled"

echo "==> Starting tailscaled daemon..."
if ! pgrep -x tailscaled &>/dev/null; then
    sudo env "PATH=$PATH" "$TAILSCALED" &>/dev/null &
    sleep 2
fi

# Skip `up` when already connected: a bare `tailscale up` errors once
# non-default prefs (e.g. advertised routes) are set, which breaks re-runs.
if "$TAILSCALE" status --json 2>/dev/null | grep -q '"BackendState"[[:space:]]*:[[:space:]]*"Running"'; then
    echo "==> Already connected to the tailnet."
else
    echo "==> Starting Tailscale login..."
    sudo env "PATH=$PATH" "$TAILSCALE" up
fi

# Optional subnet router: lets tailnet devices reach this LAN, e.g. to SSH-unlock
# a FileVault Mac at its LAN IP before its own Tailscale is up.
if [ "${TS_ADVERTISE_ROUTES:-}" = "auto" ]; then
    # LAN = the kernel's link route on the default-route interface (e.g. wlan0).
    iface="$(ip -4 route show default | awk '{ for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit } }')"
    TS_ADVERTISE_ROUTES="$([ -n "$iface" ] && ip -4 route show dev "$iface" scope link proto kernel | awk '{ print $1; exit }')"
    if [ -z "$TS_ADVERTISE_ROUTES" ]; then
        echo "Could not detect the LAN subnet; set TS_ADVERTISE_ROUTES=<cidr> explicitly." >&2
        exit 1
    fi
    echo "==> Detected LAN $TS_ADVERTISE_ROUTES on $iface"
fi
if [ -n "${TS_ADVERTISE_ROUTES:-}" ]; then
    echo ""
    echo "==> Enabling IP forwarding for subnet routing..."
    printf 'net.ipv4.ip_forward = 1\nnet.ipv6.conf.all.forwarding = 1\n' \
        | sudo tee /etc/sysctl.d/99-tailscale.conf >/dev/null
    sudo sysctl -p /etc/sysctl.d/99-tailscale.conf
    echo "==> Advertising routes: $TS_ADVERTISE_ROUTES"
    sudo env "PATH=$PATH" "$TAILSCALE" set --advertise-routes="$TS_ADVERTISE_ROUTES"
    echo "    Approve the route in the admin console (machine -> Edit route settings)"
    echo "    and disable key expiry for this machine."
fi

echo ""
echo "==> Tailscale status:"
"$TAILSCALE" status

if "$TAILSCALE" status --json | grep -q '"BackendState"[[:space:]]*:[[:space:]]*"Running"'; then
    echo ""
    echo "==> Tailscale is active. Enabling systemd service for auto-start on boot..."
    if systemctl list-unit-files tailscaled.service &>/dev/null; then
        sudo systemctl enable tailscaled
    else
        echo "    systemd unit not found — creating one..."
        sudo tee /etc/systemd/system/tailscaled.service >/dev/null <<EOF
[Unit]
Description=Tailscale node agent
After=network-pre.target network-online.target
Wants=network-online.target

[Service]
User=root
ExecStart=$TAILSCALED
ExecStopPost=/bin/sh -c '/bin/kill \$MAINPID 2>/dev/null; while pgrep -x tailscaled >/dev/null; do sleep 0.1; done'
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
        sudo systemctl daemon-reload
        sudo systemctl enable --now tailscaled
    fi
    echo ""
    echo "Done! Tailscale will start automatically on boot."
else
    echo ""
    echo "Tailscale is not yet connected. Run the script again after authenticating."
    exit 1
fi

echo "Defaults secure_path=\"/home/$(whoami)/.nix-profile/bin:/nix/var/nix/profiles/default/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\"" | sudo tee /etc/sudoers.d/nix-path
