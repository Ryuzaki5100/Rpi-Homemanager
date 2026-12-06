#!/usr/bin/env bash
# Re-link WhatsApp (e.g. after changing the phone / "Linked devices").
#
#   ./scripts/openclaw-relink.sh
#
# Stops the gateway, logs out the current WhatsApp session, runs the QR login
# in this terminal, then starts the gateway and the channel again.
set -euo pipefail

oc="${OPENCLAW_BIN:-$HOME/.nix-profile/bin/openclaw}"
[ -x "$oc" ] || { echo "openclaw not found at $oc" >&2; exit 1; }

echo "==> Stopping the gateway"
systemctl --user stop openclaw-gateway.service || true

echo "==> Logging out the current WhatsApp session"
"$oc" channels logout --channel whatsapp 2>/dev/null || true

echo "==> Starting WhatsApp login (scan the QR with the phone that should be linked)"
"$oc" channels login --channel whatsapp

echo "==> Starting the gateway"
systemctl --user start openclaw-gateway.service

echo "==> Waiting for health"
for _ in $(seq 1 90); do
  if "$oc" health --json 2>/dev/null | grep -q '"ok": true'; then
    break
  fi
  sleep 2
done

# The crash-loop breaker can suppress autostart after repeated restarts.
"$oc" gateway call channels.start --params '{"channel":"whatsapp"}' 2>/dev/null || true

echo "==> Channels"
"$oc" channels list | tail -5
echo "==> Status"
"$oc" status --deep | grep -A4 '^Channels' || true
