#!/usr/bin/env bash
# Compact OpenClaw health report: unit, gateway, channel, sandbox, skills.
#
#   ./scripts/openclaw-status.sh
set -euo pipefail

oc="${OPENCLAW_BIN:-$HOME/.nix-profile/bin/openclaw}"
log=$HOME/.openclaw/logs/gateway.log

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
echo "==> Telegram"
"$oc" channels status --probe 2>/dev/null | sed -n '1,20p' || true

echo
echo "==> Automations"
"$oc" cron list --all 2>/dev/null | sed -n '1,30p' || true

echo
echo "==> Recent gateway log"
tail -n 15 "$log" 2>/dev/null || true
