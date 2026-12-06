#!/usr/bin/env bash
# Telegram helpers for the OpenClaw bot.
#
#   ./scripts/openclaw-telegram.sh --ids                 # user/chat/topic ids seen in the gateway log
#   ./scripts/openclaw-telegram.sh --send "text" [topic] # post to the Openclaw group (topic = key in telegram-ids.nix or a thread id)
#   ./scripts/openclaw-telegram.sh --pairing             # list pending DM pairing requests
#   ./scripts/openclaw-telegram.sh --approve <CODE>      # approve one
#
# Ids go into modules/linux/openclaw/telegram-ids.nix; rebuild afterwards.
set -euo pipefail

oc="${OPENCLAW_BIN:-$HOME/.nix-profile/bin/openclaw}"
log="$HOME/.openclaw/logs/gateway.log"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ids_nix="$repo/modules/linux/openclaw/telegram-ids.nix"

nix_attr() { nix eval --impure --raw --expr "let i = import $ids_nix; in toString ($1)" 2>/dev/null || true; }

case "${1:-}" in
  --ids)
    echo "user ids (senderUserId / from.id):"
    grep -aoE '"?(senderUserId|fromId|userId)"?[:=] ?"?[0-9]{5,}' "$log" 2>/dev/null | grep -oE '[0-9]{5,}' | sort -u | sed 's/^/  /' || true
    echo "group chat ids:"
    grep -aoE -- '-100[0-9]{6,}' "$log" 2>/dev/null | sort -u | sed 's/^/  /' || true
    echo "forum topic ids (thread):"
    grep -aoE -- '-100[0-9]{6,}:topic:[0-9]+|"?(messageThreadId|message_thread_id|threadId)"?[:=] ?[0-9]+' "$log" 2>/dev/null | sort -u | sed 's/^/  /' || true
    echo "(none? send a message to the bot / in each topic, then re-run)"
    ;;
  --send)
    shift
    text="${1:?message text required}"
    topic="${2:-}"
    group="$(nix_attr 'i.groupId')"
    [ -n "$group" ] || { echo "groupId not set in $ids_nix" >&2; exit 1; }
    target="$group"
    if [ -n "$topic" ]; then
      case "$topic" in
        *[!0-9]*) tid="$(nix_attr "i.topics.$topic or \"\"")" ;;
        *) tid="$topic" ;;
      esac
      [ -n "$tid" ] && [ "$tid" != 1 ] && target="$group:topic:$tid"
    fi
    exec "$oc" message send --channel telegram --target "$target" --message "$text"
    ;;
  --pairing)
    exec "$oc" pairing list telegram
    ;;
  --approve)
    exec "$oc" pairing approve telegram "${2:?pairing code required}"
    ;;
  *)
    sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
    exit 64
    ;;
esac
