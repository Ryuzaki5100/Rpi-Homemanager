# Harness adapters

The ledger itself is harness-agnostic (CLI + JSON on a git branch). Adapters are thin and optional; if a hook fails or is missing, the `/work-*` commands and the skill protocol still work.

## Claude Code

Installed into the repository by `attach.mjs`:

- `.claude/settings.json` (merged, never clobbers existing settings):
  - `SessionStart` matcher `startup|resume|clear|compact` → runs
    `node <CLI> hook claude session-start`. The hook prints
    `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"..."}}`
    with the work-ledger brief, so the model sees state before the first prompt.
  - `Stop` → runs `node <CLI> hook claude stop`. The hook blocks ending
    (`{"decision":"block","reason":"..."}`) only when the current `doing` task has
    uncheckpointed changes (dirty worktree or branch moved since `resume.branch_tip`).
    Checkpointing clears it.
  - `permissions.allow` adds `Bash(node tools/work/work.mjs:*)`.
- Hook command falls back to the main checkout copy via
  `git rev-parse --git-common-dir`, so it works from worktrees based on older branches.
- Slash commands: installed both globally (dotfiles → `~/.claude/commands/work-*.md`)
  and per project (`.claude/commands/work-*.md`).
- Status line: dotfiles `modules/common/claude-code.nix` wraps
  `prodev status --line` and appends `node tools/work/work.mjs status-line`
  when the repo has a ledger (`T-0042 doing · 1 opencode job · 1 paused · 1 needs you`).

## OpenCode

- `.opencode/plugins/work-ledger.ts` (V2 `Plugin.define` server part). On the
  `prompt` session hook it prepends the brief from
  `node <CLI> hook opencode session-start` to the first prompt of each session
  (tracks session ids in memory). Resolves the CLI in the worktree or the main
  checkout's copy via `git rev-parse --git-common-dir`.
- Commands: `.opencode/commands/work-*.md` (same source files as Claude). OpenCode
  expands `/work-next` into the prompt template. `@work-ledger` mentions the skill.
- `opencode run` headless is used by dispatch:
  `opencode run --format json --auto -m opencode-go/deepseek-v4.1-flash#max <prompt>`
  (cwd = task worktree). Usage is read with `opencode session export <sessionID>`.
- `opencode stats --json --cost --models --days N` supplies usage for `/work-usage`.

## CI / validation

- `node tools/work/work.mjs validate` should run in local CI / pre-push. It exits
  non-zero on impossible states (doing without branch/resume, merge-ready without
  gates, done without evidence, invalid handoff routes, stale dispatch, missing deps).
- `node tools/work/work.mjs scan` is informational (orphan branches, temp/scratch
  worktrees, merged-but-open tasks, dirty worktrees).

## Home-manager deployment (dotfiles)

- Skills under `~/dotfiles/skills/<name>/` are deployed to both Claude Code and
  OpenCode by home-manager.
- `modules/common/work-ledger.nix` maps `skills/work-ledger/commands/*.md` to
  `programs.opencode.commands` and `programs.claude-code.commands` (names like
  `work-next`), so `/work-*` exist in every repository.
- Commands are safe in repos without a ledger: each instructs the agent to stop
  and say the ledger is not attached.
- After editing dotfiles, the owner runs `rebuild-home-manager` (never run it unattended).
