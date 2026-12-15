---
description: Show Claude Code and OpenCode Go usage side by side, plus running DeepSeek jobs
---
Use the work-ledger skill. Resolve the ledger CLI for this repository; if the
worktree does not contain it, use the copy in the main checkout:

```sh
CLI="$(git rev-parse --show-toplevel)/tools/work/work.mjs"
[ -f "$CLI" ] || CLI="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/tools/work/work.mjs"
```

Read the optional window from `$ARGUMENTS`: use `today`, `24h` (default), `7d`
or `all`; map "session" to `24h` and say so. Run:

`node "$CLI" usage --window <window>`

Show the output as printed (running OpenCode jobs and the by-model table with
Claude and OpenCode Go side by side), then add one short note: cost is a
pay-as-you-go equivalent from local data, Claude's own `/usage` remains
authoritative for Anthropic plan limits, and OpenCode Go usage is separate.
