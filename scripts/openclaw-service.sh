#!/usr/bin/env bash
# Start/stop/restart/inspect the OpenClaw gateway user unit.
#
#   ./scripts/openclaw-service.sh [start|stop|restart|status|logs]
set -euo pipefail

oc="${OPENCLAW_BIN:-$HOME/.nix-profile/bin/openclaw}"
action="${1:-status}"

wait_healthy() {
  for _ in $(seq 1 90); do
    if "$oc" health --json 2>/dev/null | grep -q '"ok": true'; then
      echo "gateway healthy"
      return 0
    fi
    sleep 2
  done
  echo "gateway did not become healthy in time" >&2
  return 1
}

case "$action" in
  start)
    systemctl --user start openclaw-gateway.service
    wait_healthy
    ;;
  stop)
    systemctl --user stop openclaw-gateway.service
    echo "stopped"
    ;;
  restart)
    systemctl --user restart openclaw-gateway.service
    wait_healthy
    ;;
  status)
    systemctl --user --no-pager status openclaw-gateway.service openclaw-sandbox-image.service | sed -n '1,40p'
    "$oc" channels status --probe 2>/dev/null | tail -6 || true
    ;;
  logs)
    exec tail -n 200 -f $HOME/.openclaw/logs/gateway.log
    ;;
  *)
    echo "usage: $0 [start|stop|restart|status|logs]" >&2
    exit 64
    ;;
esac
