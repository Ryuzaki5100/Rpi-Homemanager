---
description: Attach the work ledger to this repository (state branch, CLI, hooks, commands)
---
Use the work-ledger skill's attach flow. Read `references/attach.md` from the
skill directory first, then run the skill's `scripts/attach.mjs --dry-run` for
this repository and show the user the plan.

Only apply after the user confirms (or when they explicitly asked to attach):
run `scripts/attach.mjs` without `--dry-run`, ask about `state_push` (pushing
the `work/state` branch to origin) separately, and then optionally seed tasks
with `add` from the repository's docs and branches. Report what was installed
and how to use `/work-next` and `/work-wrap`.
