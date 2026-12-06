#!/usr/bin/env bash
# Discover/save the WhatsApp group JID for the "Openclaw" group and send to it.
#
#   ./scripts/openclaw-group.sh                 # discover from the gateway log, save
#   ./scripts/openclaw-group.sh --set <jid>     # save an explicit ...@g.us JID
#   ./scripts/openclaw-group.sh --send "text"   # send to the saved group
#   ./scripts/openclaw-group.sh --bot           # print the linked bot number
set -euo pipefail

oc="${OPENCLAW_BIN:-$HOME/.nix-profile/bin/openclaw}"
log=/tmp/openclaw/openclaw-gateway.log
state="${XDG_CONFIG_HOME:-$HOME/.config}/openclaw/whatsapp-group"
creds="$HOME/.openclaw/credentials/whatsapp/default/creds.json"

bot_number() {
  if [ -r "$creds" ]; then
    jq -r '.me.id // empty' "$creds" | cut -d: -f1
  fi
}

case "${1:-}" in
  --bot)
    bot_number
    ;;
  --set)
    shift
    jid="${1:-}"
    case "$jid" in
      *@g.us) ;;
      *) echo "expected a WhatsApp group JID ending in @g.us" >&2; exit 64 ;;
    esac
    mkdir -p "$(dirname "$state")"
    printf '%s\n' "$jid" > "$state"
    echo "saved group JID: $jid"
    ;;
  --send)
    shift
    [ -s "$state" ] || { echo "no saved group JID; run $0 first or use --set" >&2; exit 1; }
    exec "$oc" message send --channel whatsapp --target "$(cat "$state")" --message "$*"
    ;;
  *)
    jid="$(grep -aoE '[0-9-]+@g\.us' "$log" 2>/dev/null | tail -1 || true)"
    if [ -z "$jid" ]; then
      cat >&2 <<EOF
No group message seen in the gateway log yet.

  1. In WhatsApp, create a group named "Openclaw" and add the bot number:
       $(bot_number)
  2. Send a message in that group.
  3. Re-run this script to save the group JID.

EOF
      exit 1
    fi
    mkdir -p "$(dirname "$state")"
    printf '%s\n' "$jid" > "$state"
    echo "$jid"
    ;;
esac
