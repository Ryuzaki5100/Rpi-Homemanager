# OpenClaw workflows

One `.nix` file here = one ability of the Telegram bot. Every `*.nix` file is
imported automatically by `../../openclaw.nix`; delete a file to remove the
ability (its `nix:*` automations are removed on the next rebuild).

Each file is a function `{ home, pkgs, lib }: { ... }` returning:

| key | what it does |
| --- | --- |
| `name` | required, unique |
| `topic` | key into `../telegram-ids.nix` `topics`; the forum topic this workflow owns and delivers to |
| `systemPrompt` | extra instructions for messages in that topic |
| `skills` | skill allowlist for that topic (names under `skills/`) |
| `command` | `{ command; description; }` added to the bot's `/` menu |
| `binds` | extra sandbox bind mounts (`host:container:ro|rw`) |
| `sandboxPackages` | Nix packages added to the sandbox image |
| `secrets` | `{ ENV_NAME = "/host/file"; }` copied in and exported as env vars |
| `automations` | list of `{ name; cron; tz?; message; timeoutSeconds?; model?; session?; }` |

To add a new ability:

1. Write the skill (if any) under `skills/<name>/SKILL.md`. All repo skills
   are already visible to the bot.
2. Copy `ops.nix` to `<name>.nix` and edit it.
3. Create a topic in the Telegram group, post in it, run
   `./scripts/openclaw-telegram.sh --ids`, and add the thread id to
   `../telegram-ids.nix` under the same key as `topic`.
4. `home-manager switch --impure --flake ~/dotfiles#ryuzaki`.
