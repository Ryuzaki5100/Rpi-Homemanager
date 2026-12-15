---
description: Checkpoint the current work-ledger task and wrap up this session
---
Use the work-ledger skill. Resolve the ledger CLI for this repository; if the
worktree does not contain it, use the copy in the main checkout:

```sh
CLI="$(git rev-parse --show-toplevel)/tools/work/work.mjs"
[ -f "$CLI" ] || CLI="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/tools/work/work.mjs"
```

1. Find the active task with `node "$CLI" show` (or the task id in
   `$ARGUMENTS`). If there is none, report that and stop.
2. Record what actually happened in this session:
   - `--last` = the concrete last completed step (files, commits, findings);
   - `--next` = the exact next action a fresh session should take;
   - `--checks` = the exact command(s) you ran and their numbers, with
     `--checks-ok true|false`; omit `--checks` if none ran.
3. Prefer `node "$CLI" checkpoint <id> --last "..." --next "..." [--checks ...]`
   when work continues later, or `node "$CLI" pause <id> --last "..." --next "..."`
   when the task is parked.
4. If the task now meets its gates, record evidence first: `review`,
   `gate <id> <name> pass`, then `merge-ready <id>`. Do not push, raise a PR or
   merge unless the user asked in this session or the task record says so.
5. Commit only what the user/task asked for. Report: task id and status, branch,
   last step, next step, checks, open dispatches and anything blocked on the
   user. Do not claim checks you did not run.
