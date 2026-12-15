---
description: Add a task to the work-ledger backlog without interrupting current work
---
Use the work-ledger skill. Resolve the ledger CLI for this repository; if the
worktree does not contain it, use the copy in the main checkout:

```sh
CLI="$(git rev-parse --show-toplevel)/tools/work/work.mjs"
[ -f "$CLI" ] || CLI="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/tools/work/work.mjs"
```

Turn the user's text into a concise backlog task and add it:

`node "$CLI" add "<title>" --status backlog --priority p2 --source "user request"`

If a detail is clearly needed for the record (goal, files, area) include the
matching flags; do not invent a plan. Do not interrupt or pause the active task.
Report the task id and title back in one line.
