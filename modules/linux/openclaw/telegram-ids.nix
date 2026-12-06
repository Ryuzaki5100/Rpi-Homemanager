# Telegram identifiers for the OpenClaw bot. Not secrets (the bot token lives
# in ~/.config/openclaw/telegram-token, outside the store), just routing.
#
# Fill these in once, then rebuild:
#   ownerId  - your numeric Telegram user id. Leave null on first start: the
#              bot runs with dmPolicy = "pairing", you DM it, approve with
#              `openclaw pairing approve telegram <CODE>`, and read the id from
#              `./scripts/openclaw-telegram.sh --ids`.
#   groupId  - the "Openclaw" forum supergroup's chat id (starts with -100).
#              Send a message in the group, then `openclaw-telegram.sh --ids`.
#   topics   - forum topic thread ids, keyed by the `topic` a workflow names
#              (see workflows/*.nix). General is always topic 1 and needs no
#              entry. A workflow whose topic is missing here falls back to
#              General for delivery and gets no topic-specific prompt.
{
  ownerId = null; # e.g. "123456789"
  groupId = null; # e.g. "-1001234567890"
  topics = {
    # jobs = 3;
    # ops = 4;
  };
}
