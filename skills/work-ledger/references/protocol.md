# work-ledger protocol

## State machine

```
backlog ──> next ──> doing ──> paused ──> doing        (resume / interrupt)
                        │        │
                        │        ├──> blocked (on owner | task:<id>)
                        │        ├──> handoff pending (to <harness>, tier)
                        │        └──> done (dropped if abandoned)
                        ├──> review ──> merge-ready ──> done
                        └──> doing (dispatch failure / review fail)
```

| Status | Meaning | Required |
|---|---|---|
| `backlog` | captured, not planned yet | title |
| `next` | ready to start when picked | title, base; dependencies done to start |
| `doing` | someone is working on it now | branch, worktree, `resume.next_step`, `resume.updated`, lease |
| `paused` | interrupted or parked, resumable | `resume.next_step` |
| `blocked` | waiting on owner answer or another task | `blocked.on` (+ `question` for owner) |
| `review` | work or dispatch finished, awaiting review/checks | branch, `resume.next_step` |
| `merge-ready` | all gates pass | checks ok, review pass, every gate `pass` |
| `done` | integrated / closed with evidence | `done.evidence`/`done.commit` or review pass |
| `dropped` | abandoned | `dropped.reason` |

One writer per task: `lease` records `{harness, model, session/by, at}`. `dispatch` sets a lease and clears it on completion. Never have two workers on the same task branch.

## Task record (tasks/<id>.json on work/state)

Key fields: `id`, `title`, `area`, `status`, `priority` (`p0` interrupt, `p1`, `p2`), `tier`, `gate`, `goal`, `done_when[]`, `depends_on[]`, `files[]`, `base`, `branch`, `worktree`, `merge {into, gate, pr, pushed, ready}`, `checks {cmd, ok, at}`, `review {verdict, by, notes, at}`, `gates {name: pass|fail}`, `handoff`, `dispatch`, `resume {last_step, next_step, branch_tip, updated, by}`, `blocked`, `lease`, `history[]`, `handbook_row`, `source`.

`NOW.md` on the state branch is generated from these records — never edit it by hand.

## Interrupt + resume

User gives a new request while `T-0042` is `doing`:

1. `checkpoint T-0042 --last "<what was done>"` (keeps `next_step`).
2. `add "<title>" --interrupt` — pauses every `doing` task, creates `T-00xx` with `priority p0`, status `next`.
3. `start T-00xx` and work it.
4. When it finishes, `next --brief` lists the paused `T-0042` with its exact next step; `start T-0042` marks it `doing` again (existing worktree reused).

If the request is tiny and inline, still record it when material; if it is not for now, use `add --status backlog`.

## Autonomously adding to the to-do list

Create a backlog task (with `--source`) when you discover:

- a loop-reviewer `should-fix` / `nit` deferred rather than fixed now;
- an unrelated failing check or a flaky test noticed during work;
- an `assumed` spec value, missing lore citation, or capability gap needing the owner;
- a repeated flat score/round (realism loop: two rounds no improvement → stop and raise a decision task for the owner);
- stale/orphan branches, missing handover files, or temp worktrees from `scan`;
- any "we should also…" that is outside the current brief.

Always dedupe by title first; update an existing task instead of creating a near-duplicate. Do not use backlog capture as an excuse to not finish the current brief.

## Gates, merge and PR

- Each task has a gate preset (`code`, `visual`, `realism`, `docs`, `pr`) mapping to gate names in `ledger.json` `gates`. Override per task with `merge.gate`.
- Known gates: `checks` = `task.checks.ok === true`; `review` = `task.review.verdict === 'pass'` by a fresh reviewer (never the executor); any other name (`owner-playtest`, `critic`, `owner-signoff`, `pr`) needs `gate <id> <name> pass`.
- `review <id> --verdict pass --by "<model>"` records the review verdict; `review fail` keeps the task open.
- `merge-ready <id>` never commits, pushes, merges or raises a PR. It sets `merge-ready` only when gates pass and prints the next action: raise PR via the task's `merge.pr` or `ledger.pr_command`, or owner-approved merge into `merge.into`.
- Policy: nothing is pushed or merged without the user's ask or the task record's explicit instruction. `push_allowed` defaults to false.
- `done <id> --evidence "<checks + commit>"`; if the task has `handbook_row` and the user wants the schedule updated, `--update-handbook` flips that row's Status column to `done` in the repo's `docs/pipeline/HANDBOOK.md` (ledger.handbook path is configurable).

## Schedule / docs references

- `ledger.json` → `handbook` points to the dated schedule file; tasks may carry `handbook_row`.
- Long technical handovers belong in the repo's handover doc (`docs/art/handover-*.md`) referenced from the task; the ledger record keeps the compact resume block and branch tip so nothing is lost if a worktree is deleted.

## Realism / Blender loop adaptation

For staged art work: one task per element/stage; a round is a separate fresh builder step (usually dispatched on the `code` tier) + a fresh `critic` step on Claude + machine checks before vision. Deferred critic items become backlog tasks; after two flat rounds, stop and file an owner decision task. Never let one `loop-expert` session run multiple rounds in one context.
