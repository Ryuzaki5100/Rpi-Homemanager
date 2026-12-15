# Multi-model routing, handoffs and dispatch

## Tiers and routes

Task steps name a **tier**; each tier lists **routes** — concrete `{harness, model}` pairs that actually exist in that harness. The default ledger routes:

| Tier | Routes (in order) | Typical work |
|---|---|---|
| `scout` | opencode/deepseek-v4.1-flash · claude/haiku | read, search, summarise logs/docs |
| `chore` | opencode/deepseek-v4.1-flash · claude/haiku | formatting, renames, doc edits, commits |
| `code` | opencode/deepseek-v4.1-flash#max · claude/sonnet | well-specified code steps with checks |
| `review` | claude/sonnet | fresh review of a diff (never the executor) |
| `critic` | claude/opus (needs vision, fresh) | blind visual critique, pairwise judging |
| `diagnose` | claude/opus | root-cause analysis when a step fails twice |
| `plan` | claude/opus | architecture, ambiguous design |

Rules:

- OpenCode in this setup runs DeepSeek (opencode-go) only; Claude-only tiers (`review`, `critic`, `diagnose`, `plan`) have no OpenCode route and cannot be claimed in OpenCode.
- Want to add a provider/model to OpenCode? Add a route entry in `ledger.json` `tiers.<tier>.routes`; nothing else changes. Models are full specs for OpenCode (`opencode-go/deepseek-v4.1-flash#max`) or Claude aliases (`sonnet`, `opus`, `haiku`).
- The routing order is the default preference: cheap OpenCode DeepSeek first for mechanical/code steps; Claude for judgment. Override per handoff/dispatch with `--to <harness>` and `--model <model>` (the route must exist for that tier/harness, or the CLI refuses).
- `ledger.json` `harnesses.<name>.command` is the executable used for headless dispatch.

## Handoff

```sh
work handoff T-0042 --to opencode --tier code --step apply-review \
  --brief "Apply review-4.json items R4-01..R4-03; run acceptance checks" \
  --accept "lune run tests/run.luau => 0 failed; stylua --check src"
```

- Resolves the tier route; records `handoff {step, tier, to, model, status: pending, brief, accept, do_not_touch}`.
- Marks the task `paused` (if doing) so the next session can pick it up without two writers; `next --brief --harness <h>` lists pending handoffs addressed to that harness (or `any`).
- `claim <id>` by the target harness takes the lease, marks the handoff claimed and the task doing, and ensures the worktree/branch exists. `start <id>` also claims.
- Leaving a handoff pending is fine: it waits in the state branch for the next OpenCode (or Claude Code) session.

## Dispatch (run the handoff once, in the background)

```sh
work dispatch T-0042 --step apply-review --tier code --wait
```

- Prepares: resolves route → ensures worktree → builds self-contained worker prompt → writes `dispatches/d-NNNN.json` (`status: queued`) and `../logs/d-NNNN.prompt.md`.
- Spawns a detached wrapper (`work.mjs _worker`) that launches the harness in the task worktree:
  - OpenCode: `opencode run --format json --auto -m <model> <prompt>`
  - Claude Code: `claude -p <prompt> --output-format json --model <model> --permission-mode acceptEdits`
- On exit the wrapper captures the worker's session usage:
  - OpenCode: extracts `sessionID` from the JSON event stream and runs `opencode session export <id>` → `info.tokens` (`input`, `output`, `reasoning`, `cache.read`, `cache.write`) and model.
  - Claude: parses the result JSON → `usage`, `total_cost_usd`, `num_turns`, `session_id`.
- Updates the dispatch (`done` / `failed` / `timeout`, exit code, usage, report file, 800-char excerpt) and the task: lease cleared, `last_dispatch`, `resume.last_step`/`next_step`, status → `review` on success; a failed dispatch returns to `doing` with the log path. Handoff status becomes `done`/`pending`.
- Timeout is `ledger.dispatch_timeout_min` or `--timeout`; the wrapper kills the worker and records `timeout`.
- `--wait` polls until terminal and prints the result; in Claude Code run the command as a background Bash task to keep the UI responsive and get a completion notification. `work queue` shows running jobs with the last text line from the worker log.

## Quality gates across models

- A cheap model is trusted only through checks: every step has acceptance commands; the orchestrator re-runs them and inspects `git diff --stat` / the diff.
- Review must be a different session/model from the executor (`review.by` recorded). `merge-ready` refuses missing gates.
- Escalation is tier-based: two failed attempts at `code` → `diagnose` step (Claude/Opus) produces a root cause + patch plan → hand the implementation back to `code` (cheap). Never leave an expensive model in an open-ended edit/render loop.
- Realism loops: builder = cheap `code` tier running renders + machine checks; critic = fresh one-pass Claude `critic` tier; verifier = fresh Claude pass on before/after pairs; deferred faults → backlog tasks; two flat rounds → owner decision task.
- Provenance: checkpoints, reviews and dispatches store `by {harness, model/session}` so usage and decisions can be audited per task.

## Usage reporting

`work usage --window 24h|today|7d|all` merges:

- Claude Code: local transcripts `~/.claude/projects/**/*.jsonl` (turns, input/output/cache tokens, priced with `ledger.prices.claude`).
- OpenCode: `opencode stats --json --cost --models --days N` (per model/variant steps, tokens incl. reasoning and cache, provider cost if any), priced with optional `ledger.prices.opencode`.
- Running dispatches with task/step/harness/model/log.

Cost is a pay-as-you-go equivalent for comparison; Anthropic plan limits stay authoritative in `/usage`, and OpenCode Go bills separately.
