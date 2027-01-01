#!/usr/bin/env bash
# Lets Nix on this machine download PaperDesk instead of compiling it. Needs
# sudo, because only root may tell the Nix daemon which caches to trust.
set -euo pipefail

URL="https://ryuzaki5100.github.io/PaperDesk"
KEY="paperdesk-1:bXZqAhwYLoBNwX8YVoUgozvGBmewopa362NtiVvesJI="
CONF=/etc/nix/nix.conf

if nix config show 2>/dev/null | grep '^substituters ' | grep -qF "$URL" &&
  nix config show 2>/dev/null | grep '^trusted-public-keys ' | grep -qF "$KEY"; then
  echo "Nix already uses the PaperDesk cache."
  exit 0
fi

# extra-*: what is there already stays
if ! grep -qF "$URL" "$CONF" 2>/dev/null; then
  printf '\n# PaperDesk (dotfiles/scripts/setup-paperdesk-cache.sh)\nextra-substituters = %s\nextra-trusted-public-keys = %s\n' \
    "$URL" "$KEY" | sudo tee -a "$CONF" >/dev/null
fi

if [ "$(uname -s)" = Darwin ]; then
  sudo launchctl kickstart -k system/org.nixos.nix-daemon
else
  sudo systemctl restart nix-daemon
fi
echo "Done: Nix now downloads PaperDesk."
