#!/usr/bin/env bash
# Compact OpenClaw health report: unit, gateway, channel, sandbox, skills.
#
#   ./scripts/openclaw-status.sh
set -euo pipefail

oc="${OPENCLAW_BIN:-$HOME/.nix-profile/bin/openclaw}"
log=/tmp/openclaw/openclaw-gateway.log

echo "==> Units"
systemctl --user --no-pager status openclaw-gateway.service openclaw-sandbox-image.service 2>&1 | grep -E '^●|Active:|Main PID:' || true

echo
echo "==> Gateway status"
"$oc" status --deep 2>/dev/null | sed -n '1,60p' || true

echo
echo "==> Sandbox runtimes"
"$oc" sandbox list 2>/dev/null | tail -20 || true

echo
echo "==> Skills"
"$oc" skills list 2>/dev/null | sed -n '1,45p' || true

echo
echo "==> Group JID"
if [ -s "${XDG_CONFIG_HOME:-$HOME/.config}/openclaw/whatsapp-group" ]; then
  cat "${XDG_CONFIG_HOME:-$HOME/.config}/openclaw/whatsapp-group"
else
  echo "not saved yet — send a message in the Openclaw group, then run ./scripts/openclaw-group.sh"
fi

echo
echo "==> Recent gateway log"
tail -n 15 "$log" 2>/dev/null || true
