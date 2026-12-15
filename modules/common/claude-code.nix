# Claude Code (TUI, plus the desktop app through `prodev gui on`).
#
# Three layers, deliberately:
#
#   ~/.claude/settings.json          real file (installed at activation), always
#                                    loaded: theme, model, effort, shared skills,
#                                    statusline, account-skill sync off
#   ~/.claude/prodev/settings.json   loaded by `ccp` (via `prodev claude`), or
#                                    merged into one repo by `prodev gui on`:
#                                    agent, effort, PRODEV_MODE, hooks
#   ~/.claude/prodev/worker*.json    headless workers launched by `prodev dispatch`
#
# Outside those two opt-ins, sessions never see the pro layer, so nothing
# pro-dev starts, runs or costs tokens.
#
# settings.json is installed as a *real* file rather than a Nix symlink: Claude
# persists `/effort`, `/model` and `/config` by writing an atomic temp file next
# to it, which fails with EACCES inside the read-only /nix/store.
{ config, lib, pkgs, ... }:

let
  prodev = "${config.home.profileDirectory}/bin/prodev";
  jsonFormat = pkgs.formats.json { };

  # Status line: prodev's vault line plus the work-ledger segment when the current
  # repository has a ledger attached (node tools/work/work.mjs status-line).
  statusLineScript = pkgs.writeShellScript "claude-work-status-line" ''
    set -u
    out=""
    prodev_out=$(${prodev} status --line 2>/dev/null || true)
    [ -n "$prodev_out" ] && out="$prodev_out"
    work_out=""
    if command -v node >/dev/null 2>&1 && command -v git >/dev/null 2>&1; then
      root=$(git rev-parse --show-toplevel 2>/dev/null || true)
      cli=""
      [ -n "$root" ] && cli="$root/tools/work/work.mjs"
      if [ ! -f "$cli" ]; then
        common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)
        [ -n "$common" ] && cli="$(dirname "$common")/tools/work/work.mjs"
      fi
      if [ -f "$cli" ]; then
        work_out=$(node "$cli" status-line 2>/dev/null || true)
      fi
    fi
    if [ -n "$work_out" ]; then
      if [ -n "$out" ]; then out="$out · $work_out"; else out="$work_out"; fi
    fi
    printf '%s' "$out"
  '';

  baseSettings = {
    "$schema" = "https://json.schemastore.org/claude-code-settings.json";
    theme = "auto";
    model = "opus";

    # Settings-level effort is what the main thread honours; an agent's
    # `effort` frontmatter only governs the subagents it spawns.
    effortLevel = "high";

    # The only personal skills are the ones Home Manager deploys; don't pull
    # a second set from the account.
    syncClaudeAiSkills = false;

    statusLine = {
      type = "command";
      command = "${statusLineScript}";
    };

    # Settings permissions are session-wide: they cannot express "workers may
    # push, the orchestrator may not". Role policy therefore lives in
    # `prodev hook guard-bash`, which sees `agent_type`. Only rules that are
    # right for every role stay here.
    permissions = {
      allow = [
        "Read"
        "Grep"
        "Glob"
      ];
      deny = [
        "Bash(rm -rf:*)"
      ];
    };
  };

  settingsFile = jsonFormat.generate "claude-code-settings.json" baseSettings;

  # Role policy for git and destructive commands, shared by the orchestrator
  # overlay and the worker overlays. No `if` filter: it must also see `rm`.
  guardBashHook = {
    matcher = "Bash";
    hooks = [
      {
        type = "command";
        command = "${prodev} hook guard-bash";
        timeout = 10;
      }
    ];
  };

  # Pro-dev orchestrator session: loaded by `ccp`, and merged into a repo's
  # .claude/settings.local.json by `prodev gui on` for the desktop app.
  proSettings = {
    agent = "pro-dev";
    # Fixed at medium: hard work escalates to pro-worker-deep and pro-architect
    # instead of raising the whole session.
    effortLevel = "medium";
    env = {
      PRODEV_MODE = "1";
    };
    permissions = {
      allow = [
        "Bash(prodev:*)"
        "Bash(gh:*)"
        # All git commands are pre-approved for the session so a background
        # worker never stalls on an approval prompt. The hook still denies the
        # orchestrator's commit/push and everyone's force-push/destructive
        # commands, which is the only layer that knows the agent type.
        "Bash(git:*)"
        "Bash(rg:*)"
        "Bash(ls:*)"
        "Bash(find:*)"
      ];
      # No deny list here: these settings apply to the whole session, workers
      # included. Commit/push/destructive rules are enforced by
      # `prodev hook guard-bash`, which can tell the orchestrator from a worker.
    };
    hooks = {
      # Re-inject the vault after every start, resume, clear and compaction.
      SessionStart = [
        {
          matcher = "startup|resume|clear|compact";
          hooks = [
            {
              type = "command";
              command = "${prodev} hook session-start";
              timeout = 20;
            }
          ];
        }
      ];
      PostCompact = [
        {
          hooks = [
            {
              type = "command";
              command = "${prodev} hook post-compact";
              timeout = 10;
            }
          ];
        }
      ];
      PreToolUse = [
        {
          matcher = "Agent";
          hooks = [
            {
              type = "command";
              command = "${prodev} hook guard-spawn";
              timeout = 10;
            }
          ];
        }
        guardBashHook
      ];
    };
  };

  # Headless worker sessions launched by `prodev dispatch`. Edits are
  # auto-approved; push/reset stay governed by the hook. One overlay per class
  # so the effort level is explicit: Sonnet defaults to medium, the deep tier is
  # the escalation, Haiku never leaves medium.
  workerSettings =
    role: effort:
    {
      agent = role;
      effortLevel = effort;
      env = {
        PRODEV_MODE = "1";
        PRODEV_WORKER = "1";
      };
      permissions = {
        defaultMode = "acceptEdits";
        allow = [
          "Bash" "Read" "Write" "Edit" "Grep" "Glob" "TodoWrite"
          # Studio and web research for workers (pro-worker tools list them;
          # headless sessions deny any MCP tool that is not allowed here).
          "mcp__roblox" "mcp__plugin_hm_roblox"
          "mcp__firecrawl" "mcp__plugin_hm_firecrawl"
          "mcp__blender" "mcp__plugin_hm_blender"
        ];
        # No deny list: `prodev hook guard-bash` blocks force-push and the
        # destructive commands for workers too, and it has the agent type.
      };
      hooks.PreToolUse = [ guardBashHook ];
    };
in
{
  programs.claude-code = {
    enable = true;

    # Leave the module's settings writer off: that file is a store symlink,
    # which breaks in-session writes. The activation hook below installs the
    # generated settings as a normal writable file instead.
    settings = { };

    # Same skills as OpenCode, deployed from the shared skills/ tree.
    skills = ../../skills;

    context = ./claude/CLAUDE.md;
  };

  home.file = {
    ".claude/prodev/settings.json".source =
      jsonFormat.generate "claude-prodev-settings.json" proSettings;
    ".claude/prodev/worker.settings.json".source =
      jsonFormat.generate "claude-prodev-worker.settings.json" (workerSettings "pro-worker" "medium");
    ".claude/prodev/worker-deep.settings.json".source =
      jsonFormat.generate "claude-prodev-worker-deep.settings.json" (workerSettings "pro-worker-deep" "high");
    ".claude/prodev/worker-lite.settings.json".source =
      jsonFormat.generate "claude-prodev-worker-lite.settings.json" (workerSettings "pro-worker-lite" "medium");
  };

  # Install settings.json as a real file so `/effort`, `/model` and `/config`
  # can persist. Runs after linking so a stale symlink from an older generation
  # is gone first; only rewrites when the content actually changed, so a switch
  # does not churn the mtime needlessly.
  home.activation.claudeSettings = lib.hm.dag.entryAfter [ "linkGeneration" ] ''
    target="$HOME/.claude/settings.json"
    $DRY_RUN_CMD mkdir -p "$HOME/.claude"
    if [ -L "$target" ]; then
      $DRY_RUN_CMD rm -f "$target"
    fi
    if ! ${pkgs.diffutils}/bin/cmp -s ${settingsFile} "$target"; then
      $DRY_RUN_CMD ${pkgs.coreutils}/bin/install -m 0644 ${settingsFile} "$target"
    fi
  '';
}
