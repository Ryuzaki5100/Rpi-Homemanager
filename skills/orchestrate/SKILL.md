---
name: orchestrate
description: Run a task with the 10-80-10 loop - the session's own model plans (10%) and reviews (10%), while delegated workers execute (80%) using the cheapest capable tier for each step. Use when the user types /orchestrate, or asks to run work "with the loop" or "10-80-10".
argument-hint: "<task>"
---

# Orchestrate: the 10-80-10 loop

Task from the user: the invocation arguments (Claude Code appends `ARGUMENTS: ...`; in OpenCode
the task follows the `/orchestrate` command prompt). If invoked without arguments, use the user's
current request; ask only if there is no task in context.

Read the repository's `AGENTS.md` / `CLAUDE.md` if present. If the repo has
`docs/workflow/orchestration.md`, read it now and follow it; it is the project's exact rulebook and
wins over this skill.

If `PRODEV_MODE=1` is set in this session, stop: this is a prodev session and prodev's own rules
apply. Tell the user to run `/orchestrate` from a normal session (not `prodev gui on`).

## The split

| Share | Who | What |
|---|---|---|
| **10% plan** | orchestrator (you) | Understand the request and repo state, cut the work into steps, choose a tier per step, write each worker brief as a contract. |
| **80% execute** | workers | Delegate search, reading, mechanical edits and implementation to cheaper/capable subagents. |
| **10% review** | orchestrator (you) | Read every diff, re-run the checks yourself, send failures back with exact evidence, decide when done. Repeat. |

The percentages are a budget for orchestrator tokens, not a quota: if you are editing code or
reading many files line by line, you are spending the 80% at the orchestrator's price.

## 0. Session state and ledger (when present)

If the repository has a work ledger (`tools/work/work.mjs`, or `work.ledger.control` in `.git/config`),
follow the `work-ledger` skill and keep its state updated:

1. Run the brief first. Resolve the CLI even from a worktree:

   ```sh
   CLI="$(git rev-parse --show-toplevel)/tools/work/work.mjs"
   [ -f "$CLI" ] || CLI="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/tools/work/work.mjs"
   node "$CLI" next --brief
   ```

2. Adopt the active/paused task or start the recommended one (`node "$CLI" start <id>`). If the
   user gave a new request while a task is doing, checkpoint that task with `--next`, add the request
   with `add "<title>" --interrupt`, then start it.
3. If a task is blocked on the user, ask the question before planning; do not invent work.
4. Checkpoint after every completed step:
   `node "$CLI" checkpoint <id> --last "..." --next "..."`. Out-of-brief findings (reviewer
   should-fix, flat rounds, assumed values, failing unrelated checks) become backlog tasks:
   `add "<title>" --status backlog --priority p2 --source "<where>"`.

If no work ledger is attached, skip this section and keep the plan and checkpoints in your own task
list.

## 1. Plan (10%, you)

1. Say in one line which model and harness you are (the orchestrator) and that the review tier runs
   on the same model.
2. Get the state cheaply: repository instructions (`AGENTS.md`, `CLAUDE.md`) are already loaded; for
   anything else send a search/read worker rather than reading many files yourself. Read in-thread
   only what you need to plan.
3. Cut the task into steps. Tag each step with its tier: `search`, `read`, `chore`, `code`, `expert`
   or `review`. An `expert` step carries its one-line reason.
4. Write every worker brief as a contract: goal, exact files, done-when, check command,
   do-not-touch, and what to do when stuck. Workers start cold, so put facts in the brief instead of
   making them rediscover them.
5. Keep the loop bounded: `expert` is for diagnosis and a patch plan only (target <= 40 turns; stop
   once the root cause and smallest fix are stated; never let one expert run a multi-round render/edit
   loop). Prefer a retry with guidance first; a flat score/check two rounds in a row stops for
   re-plan or an owner decision.

## 2. Execute (80%, workers)

Route by **how easy the result is to check**, not by how hard the task sounds. Use project-defined
tier agents when the repo provides them (for Backrooms: `Explore`, `loop-scout`, `loop-chore`,
`loop-builder`, `loop-expert`, `loop-reviewer`). Otherwise map the tiers to the harness:

| Tier | Typical work | Claude Code | OpenCode |
|---|---|---|---|
| `search` | where is X defined, which files mention Y | `Explore` | `explore` |
| `read` | summarise files, logs, tests, issues, diffs | `Explore` or a cheap subagent | `explore` |
| `chore` | formatting, renames, docs, commits with an exact spec | cheap subagent (Haiku-class) | `general` with a cheap/light model |
| `code` | modules, tests, scripts, clear-spec fixes | `general-purpose` (Sonnet-class) | `general` (standard model) |
| `expert` | rare escalation: concurrency, tricky determinism/seam bugs, performance, cross-module design | strongest available model, logged reason | strongest available model, logged reason |

- Do a step yourself only when it is smaller than writing its brief.
- At most two workers at once, on disjoint files; never two writers on the same file. Read-only
  scouts can run beside a writer.
- If the repo has work-ledger dispatch, a well-specified `code`/`chore` step can be sent to another
  harness with `node "$CLI" dispatch <id> --step <name> --tier code --wait` (run it as a background
  command; see the `work-ledger` skill and `references/multi-model.md`). Vision critique, review and
  hard diagnosis stay on the orchestrator's model.
- If the harness has no subagents, do the steps yourself in the same order and keep the same brief
  and review gates.

## 3. Review (10%, you)

For every result: read the diff (`git show --stat`, then the changed files), re-run at least the
test suite or the task's check command yourself, and compare against done-when. Never accept a
worker's numbers without re-running them.

- Small diff: review in-thread.
- Large or risky diff (generation logic, pins, config values, > ~300 changed lines): spawn a fresh
  reviewer subagent on your own model (`loop-reviewer` when present) with the goal, done-when, diff
  range and worker report.
- Send failures back to the same tier with exact evidence: what you saw, where (file:line or seed),
  what must be true instead, and the test that should have caught it. A fix comes with a test for
  that fault class.
- After two failed rounds on the same step, decide whether to re-plan smaller or escalate to
  `expert`. Loop until done-when holds.

## 4. Close

1. If this repo has a work ledger: checkpoint or pause the task (`--last`, `--next`, `--checks`,
   `--checks-ok`) before reporting. If finished, record `review`, mark any extra gates (`gate <id>
   <name> pass`), run `merge-ready <id>`, and only then `done <id> --evidence "..."`. Capture every
   deferred follow-up as a backlog task.
2. Report to the user:
   - task id and status if there is a ledger; what changed (files, branch, commit if any) and the
     exact check commands and numbers you re-ran yourself;
   - a table of steps with the tier that did each;
   - the spend when available: if the repo has `tools/usage/spend.mjs`, run
     `node tools/usage/spend.mjs --session "$CLAUDE_SESSION_ID"` (or the session id from the
     transcript path) and paste the summary; if the work ledger is attached, also run
     `node "$CLI" usage --window today` when available;
   - anything left undone or blocked on the user.

No push. Commit only if the user asked or the task says so. Never force anything.

If the repo's `docs/workflow/orchestration.md` exists, its model/tier names and project-specific
rules take precedence over the generic mapping above.
