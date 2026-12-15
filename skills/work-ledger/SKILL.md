---
name: work-ledger
description: Repo-tracked task queue, session continuity and cross-harness handoffs for Claude Code and OpenCode. Use when the user says "what's next", "continue", "where did we leave off", "wrap up", "pause here", "add to backlog/later", "what's blocked on me", "check the ledger", "hand off to deepseek/opencode/claude", "dispatch this step", or "work usage"; when a new session starts in a repository with a work ledger; and when attaching the ledger to a new or existing project repository.
---

# work-ledger

The repository's **work ledger** is the single source of truth for what is queued, active, paused, blocked, under review or done — and which branch/worktree belongs to each task. It lives on the orphan branch `work/state`, checked out in a control worktree outside the code checkout, and is driven by one zero-dependency Node CLI, `work.mjs`. Every harness (Claude Code, OpenCode, headless dispatch) reads and writes the same files, so continuity never depends on a conversation or one model.

Commands are buttons; this skill is the protocol. In this repo the buttons are `/work-next`, `/work-wrap`, `/work-later`, `/work-queue`, `/work-interrupt`, `/work-usage`, `/work-attach`; the CLI is `node tools/work/work.mjs <command>`.

## CLI path in any checkout

```sh
CLI="$(git rev-parse --show-toplevel)/tools/work/work.mjs"
[ -f "$CLI" ] || CLI="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/tools/work/work.mjs"
node "$CLI" <command>
```

The second line finds the copy in the main checkout when a worktree is based on an older branch. State is shared through git config (`work.ledger.control`) and the common `.git`, so it works from anywhere in the clone.

## Always-on rules

1. **Start every session with the ledger.** The SessionStart hook (Claude Code) or plugin (OpenCode) injects a brief automatically; also run `next --brief` at the start if anything is unclear. Never start work without a task id; if the user asks for something new, create a task first.
2. **End every session with a checkpoint.** After each meaningful step, worker report, review verdict or merge, update the record (`checkpoint`, `pause`, `done`, `merge-ready`). A session that ends without a checkpoint loses work.
3. **User interrupts are first-class.** When the user gives a new request while a task is `doing`: checkpoint the current task, create the new one with `add "<title>" --interrupt` (this pauses the doing task automatically), start it. When finished, `next --brief` offers the paused task again from its exact next step.
4. **Capture out-of-brief work as tasks, not scope creep.** A reviewer should-fix not fixed now, a failing unrelated check, an `assumed` value waiting on the owner, a discovered bug, a repeat flat round, a stale branch from `scan`: `add "<title>" --status backlog --priority p2 --source "<where>"`. Deduplicate first (`add` returns `exists: T-…` for the same title). Never silently expand the current task.
5. **Files are the source of truth; chat is not.** Do not rely on memory of a previous session, harness, or model. The task record carries branch, worktree, base, resume block, gates, handoff and dispatch state.
6. **Respect push/merge policy.** Never push, force, merge or raise a PR unless the user asked in this session or the task/ledger says so (`merge.pr`, `pr_command`). `merge-ready` only checks gates and tells you the next action; it never pushes or merges.
7. **Do not self-approve.** `review` must come from a fresh review session/model, not the executor. `checks` must be exact commands you ran and their numbers. `merge-ready` refuses missing gates.
8. **Budgets.** Keep work bounded: one clear step per dispatch; max 3 changes per round and 3 rounds per stage (realism loop); stop and report when two rounds bring no improvement. Never let one expert session run an open-ended render/edit loop.
9. **Model tiers, not model names, in briefs.** Steps name a tier (`scout`, `chore`, `code`, `review`, `critic`, `diagnose`, `plan`); each harness routes the tier to a model it actually has (see `references/multi-model.md`). OpenCode here runs DeepSeek models; Claude Code runs Anthropic models; a tier with only a Claude route (e.g. `critic`, `review`) must be claimed/dispatched in Claude Code.

## Session loop

**Start (`/work-next`)**
1. `node "$CLI" next --brief` (or read the injected brief).
2. If the recommended task is blocked on the owner, ask the question and stop.
3. If it has a pending handoff addressed to this harness (or `any`), `claim <id>` and follow the step brief.
4. Otherwise `start <id>` (paused/ready) or continue if already `doing`.
5. Do the work in the task's worktree; checkpoint after each step.

**During**
- New urgent request: `add "<title>" --interrupt`, then `start <new-id>`.
- New non-urgent request: `add "<title>" --status backlog --priority p2`.
- Discovered issue: `add ... --source "<file/line/review>"`.
- Blocked on the user: `block <id> --on owner --question "..."`; when answered: `unblock <id> --answer "..."`.
- Handoff to another harness/model: `handoff <id> --to opencode|claude|any --tier code --step <name> --brief "<brief>"`; or run it now with `dispatch <id> --step <name> --tier code --wait`.

**End (`/work-wrap`)**
- `checkpoint <id> --last "<done>" --next "<exact next action>" [--checks "<cmd => result>" --checks-ok true|false]`
- or `pause <id> --last ... --next ...` when parking.
- If the task is finished: record `review`, `gate <id> <name> pass` for any non-standard gate (`owner-playtest`, `critic`, `owner-signoff`), then `merge-ready <id>` and follow the action it prints (raise PR / tell the user it is ready to merge). Only then `done <id> --evidence "..."` (add `--update-handbook` when `handbook_row` is set).
- Report: task id/status, branch, last step, next step, checks, running dispatches, blocked-on-user items.

## Dispatch: using OpenCode Go (DeepSeek) under Claude Code

`dispatch` runs one step of a task in another harness as a background job, in the task's worktree, using the route configured for the tier in `ledger.json`:

```sh
node "$CLI" dispatch T-0042 --step apply-review --tier code --wait
```

- Default route order comes from `ledger.json` `tiers.<tier>.routes` (OpenCode Go DeepSeek for `scout`/`chore`/`code`; Claude for `review`/`critic`/`diagnose`/`plan`). A tier with no route for a harness cannot be dispatched there.
- The worker gets a self-contained brief (goal, files, do-not-touch, acceptance checks, report format), runs real checks, and its report/usage is stored in the dispatch record. The task moves to `review` on success, back to `doing` on failure. Always verify the worker's diff and checks yourself before advancing.
- `--wait` runs the launcher in the foreground: in Claude Code use it as a **background Bash command** so the task list shows live output and completion notifies Claude. Without `--wait` the job runs detached; `/work-queue` shows running jobs and the last output line.
- Usage: `/work-usage` (`node "$CLI" usage --window 24h|today|7d|all`) prints running jobs and Claude vs OpenCode Go usage side by side from local Claude transcripts and `opencode stats`. Cost is an equivalent, not a bill; `/usage` remains authoritative for Anthropic plan limits. DeepSeek work always runs in OpenCode; it is billed to the OpenCode Go quota, not Claude's.

## References

- `references/protocol.md` — state machine, fields, interrupts, capture rules, gates, handbook/schedule links.
- `references/state-branch.md` — `work/state`, control worktree, locking, syncing across clones/worktrees, worktree conventions.
- `references/multi-model.md` — tiers, routing table, handoffs, dispatch, cross-model review, budgets.
- `references/adapters.md` — Claude Code hooks, OpenCode plugin, commands, status line, CI.
- `references/attach.md` — attaching the ledger to any repository with `scripts/attach.mjs`.

## Attaching to another repository

Run `node <skill-dir>/scripts/attach.mjs --repo <path> --dry-run` first, show the plan, then apply (idempotent). It copies `tools/work/work.mjs`, project commands, the OpenCode plugin, Claude hooks (merged into `.claude/settings.json`), and the AGENTS.md section, creates `work/state`, and prints how to push that branch (opt-in). See `references/attach.md`.

## Hooks

- Claude Code project `.claude/settings.json`: `SessionStart` (`startup|resume|clear|compact`) injects the brief; `Stop` blocks ending only when the active task has uncheckpointed changes.
- OpenCode project `.opencode/plugins/work-ledger.ts`: prepends the brief to the first prompt of a session.
- Both call `node tools/work/work.mjs hook <harness> <event>`; if a hook is not installed or fails, the commands and this protocol still work.
