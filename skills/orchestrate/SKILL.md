---
name: orchestrate
description: Run a task with the 10-80-10 loop - the session's own model (Opus) plans (10%) and reviews (10%), while delegated workers execute (80%) on the cheapest capable tier (Sonnet builds, Haiku searches and does chores). Also "/orchestrate report" for spend per model and "/orchestrate audit" for wasted spend. Use when the user types /orchestrate, or asks to run work "with the loop" or "10-80-10".
argument-hint: "<task> [--daily N] | budget | report [--days N|--all] | audit"
---

# Orchestrate: the 10-80-10 loop

Task from the user: the invocation arguments (Claude Code appends `ARGUMENTS: ...`; in OpenCode
the task follows the `/orchestrate` command prompt). If invoked without arguments, use the user's
current request; ask only if there is no task in context.

If the arguments are just `report` (or `spend`, `cost`), do **Report** below; if just `audit`, do
**Audit** below; if just `budget`, do **Budget status** below. Anything else is a task for the loop,
and the daily budget below always applies to it; no keyword is needed. A `--daily N` flag in the
task (for example `/orchestrate --daily 20 build the GUI`) overrides today's allowance to N points.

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

## Budget: Opus where it decides, OpenCode where it types

Goal: use Opus fully for what only it does well (judgment) and keep the Claude weekly limit for
that, while volume work runs on OpenCode at no cost to Claude. Quality is held by contracts and
re-run checks, not by which model typed the code.

**Opus spends on:** planning and cutting steps, writing briefs, reading diffs, re-running checks,
deciding pass/fail, hard diagnosis, and one final look at a visual result. **Opus never spends on:**
bulk reading, typing code, render/edit loops, retries, or watching long commands.

1. **Daily budget (always on).** Spread the weekly limit evenly over the days left:
   - **Read usage** with `get_usage` (Claude desktop; otherwise ask the user for the weekly %).
   - **Baseline:** the first time each day, record the weekly % in
     `~/.local/state/orchestrate/budget.json` as `{date, start_pct, allowance, override}`. Reuse that
     record for the rest of the day.
   - **Allowance:** `allowance = (100 - start_pct) / days_left`, where `days_left` counts today up to
     the weekly reset, rounded up. With a fresh week that is about 14 points a day.
   - **Cap:** `cap = start_pct + allowance`.
   - **Opening line:** say in one line "weekly X%, today's cap Y% (allowance Z)".
   - **Estimate:** before executing, estimate the task in weekly points from its step count and tiers,
     for example 1–2 points for a small Opus-reviewed stage with OpenCode workers. If the estimate
     exceeds what's left today, warn and offer to split it across days.
   - **Re-check** after every step and before every review round:
     - **at cap −1:** warn, finish the current review, commit what passes, checkpoint, stop
     - **at the cap:** halt on its own, checkpoint, and tell the user how much is left in the week and
       when tomorrow's allowance starts
     - **5-hour window ≥80%:** pause until it resets
   - **Override:** the user may raise today's allowance (`--daily N`, or by saying so). Record
     `override` in the state file, and say once in one line what that does to the remaining days'
     allowance. Keep enforcing the new cap the same way.
2. **OpenCode is the default `code`/`chore` worker.** Dispatch through the work ledger
   (`node "$CLI" dispatch <id> --tier code --harness opencode --wait`) or `opencode run`, as a
   background command with an explicit timeout. Claude workers are the fallback:
   - Sonnet `loop-builder` only after 2 failed dispatches
   - Haiku for search/read/chore when OpenCode isn't set up
3. **Kill runaway workers.** Before testing a worker's result, check that its process has exited
   (`ps`). A dispatch that hit its timeout can keep writing, and it once wiped build outputs
   mid-test. Never test while a writer is live in the same worktree.
4. **Fresh session per stage.** Never execute in a long planning session: every turn resends its
   context. Write the plan to a file and start each stage in a new session whose prompt is the plan
   path, the stage number and the budget rules. Keep state in the ledger or plan file, not in chat.
5. **Read little, check everything.** Read `git diff --stat` and then the changed files, plus check
   output tails of at most 30 lines. Never read whole logs, transcripts or generated files. Re-run
   every check yourself; a worker's numbers are a claim.
6. **No images in loops.** Use measured numbers (scripts, gates) and a local or cheap critic for
   anything visual. Opus sees at most one ≤768 px contact sheet per batch, never per candidate.
   Generation runs as a headless batch CLI, never as an MCP edit/render chat.
7. **Cap the expensive helpers.** `loop-expert` gives a diagnosis and patch plan in ≤40 turns and
   never renders or edits. `loop-reviewer` only for diffs over ~300 lines or risky logic; small
   diffs are reviewed in-thread. `general-purpose` always gets an explicit `model`.
8. **Two failed rounds → stop and ask**, rather than escalating into an Opus loop.
9. **Watch where usage goes and suggest fixes.** After each step, compare the usage delta with the
   estimate. When a step costs more than about 1.5× its estimate, or one model or agent dominates
   (check `spend.js --days 1` or the repo's `tools/usage/spend.mjs`), tell the user in one or two
   lines: where it went, and one concrete fix, such as moving a step to OpenCode, splitting a long
   session, dropping image reads or lowering a worker's tier. Offer it; apply it only if the user
   accepts, and don't repeat a suggestion they declined.
10. **Report spend.** In the close, give the weekly % at start and end, today's cap and how much of
    it was used, and which steps ran on OpenCode vs Claude.

Quality gates that make cheap workers safe: every brief has done-when plus a check command, the
orchestrator re-runs the checks, the repo's local CI runs before any push, and a fault class that
slips through gets a test in the fix.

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

Route by **how easy the result is to check**, not by how hard the task sounds: if a quick look or a
test can confirm the result, it goes to a cheaper model. The orchestrator is Opus; the review tier
runs on Opus too. Dotfiles deploy these user-level Claude Code agents with fixed models (a project's
own `.claude/agents` of the same name wins):

| Tier | Typical work | Claude Code agent (model, effort) | OpenCode |
|---|---|---|---|
| `search` | where is X defined, which files mention Y | `Explore` or `loop-scout` (Haiku, low) | `explore` |
| `read` | bulk reading, summarising files, logs, tests, issues, diffs, git history, fetching info from big repos | `Explore` or `loop-scout` (Haiku, low) | `explore` |
| `chore` | formatting, renames, docs, mechanical edits with an exact spec | `loop-chore` (Haiku, low) | `general` with a cheap/light model |
| `code` | modules, tests, scripts, clear-spec fixes: the 80% | `loop-builder` (Sonnet, medium) | `general` (standard model) |
| `expert` | rare escalation: concurrency, tricky determinism/seam bugs, performance, cross-module design | `loop-expert` (Opus, high), logged reason | strongest available model, logged reason |
| `review` | fresh-eyes review of a large or risky diff | `loop-reviewer` (Opus, medium) | the orchestrator's model |

- Never run a read-only worker (search, read, summarise) on Opus. The dotfiles replace the built-in
  `Explore` with a Haiku one (read-only Bash for git/`gh`, WebFetch for docs), so `Explore` and
  `loop-scout` are both cheap; `general-purpose` still inherits the session model. If you must use a generic agent,
  pass `model` explicitly (haiku for search/extract, sonnet for code or clear-spec work).
- Keep worker effort at low or medium; only `loop-expert` runs high.
- Every brief, whatever the tier, states: the goal, what done looks like (done-when), the check
  command, the rules and files it may touch, what to avoid (do-not-touch), what to do if it gets
  stuck, and asks for a short report back.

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
     transcript path) and paste the summary; otherwise run this skill's own report,
     `node "${CLAUDE_SKILL_DIR:-$HOME/.claude/skills/orchestrate}/scripts/spend.js" --days 1`, and
     give its model split and helper line in one or two sentences; if the work ledger is attached, also run
     `node "$CLI" usage --window today` when available;
   - anything left undone or blocked on the user.

No push. Commit only if the user asked or the task says so. Never force anything.

If the repo's `docs/workflow/orchestration.md` exists, its model/tier names and project-specific
rules take precedence over the generic mapping above.

## Budget status (`/orchestrate budget`)

Change nothing; just report. Read usage and the state file, and show:
- weekly %, the reset time and days left
- today's start %, allowance, cap and what's used so far, plus any override
- the allowance per day for the remaining days at the current pace
- the top spender today (`spend.js --days 1`), and at most two suggestions to reduce it

## Report (`/orchestrate report`)

Spend per model, read from Claude Code's own transcripts on this machine (nothing is uploaded or
changed). Adapted from fable-for-cheap.

1. Run `node "${CLAUDE_SKILL_DIR:-$HOME/.claude/skills/orchestrate}/scripts/spend.js"` and show its
   output as it is. Pass `--all` for the whole history or `--days N` for another window. If `node`
   is missing, say so; don't add up transcripts by hand.
2. In two or three sentences: which model took the biggest share, whether helper (subagent) turns
   ran on Opus (fine for `loop-expert`/`loop-reviewer`, wasteful for search/read/chore), and what the
   same work would have cost one model down.
3. The prices are pay-as-you-go rates; on a subscription they show how hard each model leans on the
   limit, not a bill. Say that once if it matters. Don't talk the numbers up.

## Audit (`/orchestrate audit`)

Change no files until the user approves. Everything is Nix-managed in `~/dotfiles`, so fixes are
edits there followed by `home-manager switch`, never writes into `~/.claude` symlinks.

1. List everything that shapes how Claude works here: every `CLAUDE.md` (global and project),
   skills, agents (`~/.claude/agents`, project `.claude/agents`), commands, and `model`/`effortLevel`
   in `settings.json` (source: `modules/common/claude-code.nix`).
2. For each, say what it's for and where it's weak: vague instructions, workarounds for older
   models, overlap with another skill, "never" rules with no exception.
3. Flag what costs more than it needs: an agent with no `model` (inherits Opus), a read-only agent on
   Opus, anything at `xhigh`/`max` effort, a missing Haiku `Explore` override (searches would then run on Opus).
4. Give a routing table of the user's regular tasks with the cheapest model and effort that does
   each well, routed by how easy the result is to check.
5. Rewrite the three weakest items so Sonnet or Haiku could follow them without guessing (goal,
   done-when, how to check).
6. Rank every fix by saving or improvement, then stop and ask which to make.
