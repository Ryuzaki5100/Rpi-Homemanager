<!-- work-ledger:start -->
## Work ledger (session state lives here)

State is not kept in chat or in this file. It lives on the orphan branch `work/state`, driven by
`node tools/work/work.mjs` (in a worktree without it, use the main checkout copy:
`CLI="$(git rev-parse --show-toplevel)/tools/work/work.mjs"; [ -f "$CLI" ] || CLI="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/tools/work/work.mjs"`).

- **Start a session:** the SessionStart hook/plugin injects the brief; run `/work-next` (or ask
  "what's next?"). It resumes the active/paused task or starts the recommended one. Never invent a
  task that is not in the ledger; create one first.
- **During the session:** checkpoint after every meaningful step with
  `checkpoint <id> --last "..." --next "..." [--checks "<cmd => result>" --checks-ok true|false]`.
  User interrupt: `add "<title>" --interrupt` pauses the current task; work the new one; the paused
  task is offered again next time with its exact next step. Out-of-brief findings become backlog
  tasks (`add ... --status backlog --source ...`), not scope creep.
- **End a session:** `/work-wrap` (checkpoint or pause, gates, report). The Stop hook blocks ending
  while the active task has uncheckpointed changes.
- **Other commands:** `/work-later <thing>`, `/work-queue`, `/work-interrupt <request>`,
  `/work-usage [today|24h|7d|all]`, `/work-attach`.
- **Branches/worktrees:** one task = one branch = one worktree under the ledger's worktree root;
  `start <id>` creates or restores it. The branch is truth; the worktree is disposable.
- **Gates:** `review <id> --verdict pass|fail --by "<model>"`, `gate <id> <name> pass|fail`,
  `merge-ready <id>` (checks gates and prints the next action; it never pushes or merges). Never
  push, force, merge or raise a PR unless the user asked or the task record says so.
- **Multi-model:** briefs name tiers (`scout`, `chore`, `code`, `review`, `critic`, `diagnose`,
  `plan`); routers in `ledger.json` map tiers to models per harness (OpenCode = DeepSeek for
  scout/chore/code; Claude Code = Anthropic for review/critic/diagnose). Hand off with `handoff`
  or run in another harness with `dispatch <id> --step <name> --tier <tier> --wait`. Verify a
  worker's diff and checks before advancing; review is never by the executor.

Protocol details: the `work-ledger` skill (`references/protocol.md`, `multi-model.md`).
<!-- work-ledger:end -->
