---
description: Resume the next task from the work ledger (start or continue)
---
Use the work-ledger skill. Resolve the ledger CLI for this repository; if the
worktree does not contain it, use the copy in the main checkout:

```sh
CLI="$(git rev-parse --show-toplevel)/tools/work/work.mjs"
[ -f "$CLI" ] || CLI="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/tools/work/work.mjs"
node "$CLI" next --brief
```

Read the brief it prints. Then act without asking the user to repeat context:

1. If there are items under NEEDS YOU that block the recommended task, surface
   the question and stop for the user's answer.
2. If the user passed a task id in `$ARGUMENTS`, resume that task instead.
3. If the chosen task has a PENDING HANDOFF addressed to this harness (or to
   `any`), run `node "$CLI" claim <id>` and continue with its step brief.
4. Otherwise if the task is paused or ready, run `node "$CLI" start <id>` and
   continue from its `next step`. If it is already doing, just continue.
5. Keep state in the ledger: checkpoint after every meaningful step
   (`node "$CLI" checkpoint <id> --last "..." --next "..."`), and never invent a
   task that is not in the ledger.

If the ledger is not attached to this repository, say so and use the
work-ledger skill's attach flow only if the user asked for it.
