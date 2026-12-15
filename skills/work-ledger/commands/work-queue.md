---
description: Show the work-ledger queue, blocked items, running dispatches and warnings
---
Use the work-ledger skill. Resolve the ledger CLI for this repository; if the
worktree does not contain it, use the copy in the main checkout:

```sh
CLI="$(git rev-parse --show-toplevel)/tools/work/work.mjs"
[ -f "$CLI" ] || CLI="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/tools/work/work.mjs"
node "$CLI" queue
node "$CLI" scan
node "$CLI" validate
```

Summarize for the user: active/paused tasks (with next step and branch), items
blocked on them, pending handoffs, running dispatches, and any scan/validate
warnings. Do not start or change any task from this command unless asked.
