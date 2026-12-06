#!/usr/bin/env bash
# One-shot OpenClaw setup / repair for ryuzakipi.
#
#   ./scripts/openclaw-setup.sh
#
# Assumes the Nix dependencies live in this flake (podman, sandbox image,
# openclaw). The only privileged steps are the setuid user-namespace helpers
# and lingering, both sourced from Nix / systemd.
set -euo pipefail

repo="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
user="$(id -un)"
oc="${OPENCLAW_BIN:-$HOME/.nix-profile/bin/openclaw}"
sandbox_image="localhost/openclaw-sandbox:nix"

log() { printf '\n==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

command -v home-manager >/dev/null || die "home-manager is not on PATH"
[ -d "$repo" ] || die "repo not found: $repo"

log "Switching Home Manager ($repo#$user)"
home-manager switch --impure --flake "$repo#$user"

[ -x "$oc" ] || die "openclaw not found at $oc (did the switch succeed?)"

log "Rootless user-namespace helpers"
if [ ! -x /usr/local/bin/newuidmap ] || [ ! -x /usr/local/bin/newgidmap ]; then
  "$repo/scripts/setup-openclaw-userns.sh" "$repo"
else
  echo "already installed: $(ls -l /usr/local/bin/newuidmap | awk '{print $1, $3, $4}')"
fi

log "Lingering (gateway runs without an active login)"
if loginctl show-user "$user" -p Linger 2>/dev/null | grep -q 'Linger=yes'; then
  echo "already enabled"
else
  sudo loginctl enable-linger "$user"
fi

log "Loading the Nix-built sandbox image"
systemctl --user start openclaw-sandbox-image.service
podman image exists "$sandbox_image" || die "sandbox image missing after load"

log "Starting the gateway"
systemctl --user restart openclaw-gateway.service

log "Waiting for gateway health"
for _ in $(seq 1 90); do
  if "$oc" health --json 2>/dev/null | grep -q '"ok": true'; then
    break
  fi
  sleep 2
done

"$oc" status --deep | sed -n '1,45p'

log "Sandbox smoke test"
podman run --rm --network=pasta "$sandbox_image" sh -lc \
  'id && printf "net=" && curl -fsSI https://github.com | head -1' | tail -3

log "Job-search repo"
if [ ! -d "$HOME/repos/job-search/my_resumes/.git" ]; then
  mkdir -p "$HOME/repos/job-search"
  git clone git@github.com:Ryuzaki5100/my_resumes.git "$HOME/repos/job-search/my_resumes"
else
  echo "already cloned"
fi

log "Telegram"
token="${XDG_CONFIG_HOME:-$HOME/.config}/openclaw/telegram-token"
if [ ! -s "$token" ] || [ -L "$token" ]; then
  cat <<'EOF'
No bot token yet. In Telegram:
  1. @BotFather -> /newbot, then /setprivacy -> Disable for the new bot.
  2. Save the token as a regular 0600 file (not a symlink):
       install -m 600 /dev/stdin ~/.config/openclaw/telegram-token   # paste, then Ctrl-D
  3. ./scripts/openclaw-service.sh restart
EOF
else
  "$oc" channels status --probe 2>/dev/null | tail -6 || true
fi
cat <<'EOF'
Then: DM the bot, ./scripts/openclaw-telegram.sh --pairing / --approve <CODE>,
create the forum group "Openclaw" (Topics on), add the bot as admin, post in
each topic, run ./scripts/openclaw-telegram.sh --ids, fill
modules/linux/openclaw/telegram-ids.nix and rebuild.
EOF

cat <<EOF

Done. Useful commands:
  ./scripts/openclaw-status.sh     # service + channel + sandbox + skills
  ./scripts/openclaw-service.sh    # start|stop|restart|status|logs
  ./scripts/openclaw-telegram.sh   # ids, pairing, send to a topic
EOF
