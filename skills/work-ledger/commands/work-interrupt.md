---
description: Do a new request first; the current work-ledger task is paused with a resume point
---
Use the work-ledger skill. Resolve the ledger CLI for this repository; if the
worktree does not contain it, use the copy in the main checkout:

```sh
CLI="$(git rev-parse --show-toplevel)/tools/work/work.mjs"
[ -f "$CLI" ] || CLI="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/tools/work/work.mjs"
```

The user wants this done before continuing: `$ARGUMENTS`

1. If there is an active (`doing`) task and it has unsaved context, checkpoint it
   first with `node "$CLI" checkpoint <current-id> --last "..."` (the next step
   is preserved).
2. Create the interrupt task, which automatically pauses any doing task:
   `node "$CLI" add "<concise title>" --interrupt --goal "<the request>"`
   (if the user asked only to record it, use `/work-later` instead).
3. Start and do it: `node "$CLI" start <new-id>`.
4. When it is finished, checkpoint or wrap it as usual and tell the user which
   paused task will be offered next by `/work-next`.
