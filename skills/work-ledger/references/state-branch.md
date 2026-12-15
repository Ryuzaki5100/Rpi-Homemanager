# State branch, control worktree and locks

## Why a separate branch

The ledger must be visible from every worktree and every feature branch. If the state files sat on the code branch, a session in another worktree would see stale state until merge, and ledger commits would conflict with code changes. So:

- State lives on orphan branch `work/state` in the same git repository.
- It is checked out in a control worktree outside the code checkout:
  `~/.worktrees/control/<repo>-<hash>/state` (hash of the git common dir, so two clones never collide). `git config work.ledger.control` stores the path; the CLI finds it from any worktree of that clone.
- Files on `work/state`: `ledger.json`, `tasks/T-*.json`, `dispatches/d-*.json`, `NOW.md` (generated), plus any repo-specific files you add (e.g. seed notes).
- Every CLI mutation acquires `<control-parent>/.lock`, rewrites the JSON files, regenerates `NOW.md`, `git add -A` and commits (`work: ...`). Logs, prompts and dispatch stdout live beside the control worktree in `../logs/` (not in git).

## Sharing across clones and machines

- Set `"state_push": true` in `ledger.json` (or pass `--state-push` to attach) to have every mutation push `work/state` to `origin`. Pull/fetch happens automatically when a clone's control worktree does not exist yet (`git fetch origin work/state:refs/heads/work/state`).
- Without `state_push`, sync manually: `git -C <control> push origin work/state` or fetch from another clone. The CLI never pushes a code branch.
- Merging `work/state` into code branches is never done; it is a side channel. CI/lint ignores it.

## Worktrees

- Task worktrees live under `ledger.worktree_root` (default `~/.worktrees/<repo>`): `<root>/<T-id>`.
- Branch is truth; the worktree is a disposable cache. `start`/`resume` recreates the worktree from the branch if missing (`git worktree add <path> <branch>`).
- Never keep task worktrees under `/private/tmp` or scratchpads; `scan` flags those and prunable worktrees.
- Temp scratchpad worktrees created by harnesses may vanish; always commit work to the task branch and checkpoint `branch_tip`.

## Locks

- `<control-parent>/.lock` is a directory lock with a 120 s stale timeout. Mutating commands wait up to 30 s.
- `dispatch` yields the lock before spawning the worker; the detached wrapper re-acquires it only to write the final record.
- If a lock is stale, remove it manually: `rm -rf ~/.worktrees/control/<repo>-<hash>/.lock`.

## Attach / bootstrap

`scripts/attach.mjs` copies the CLI and adapters into the repo, then calls `work.mjs _bootstrap --repo <root> --config-file <ledger.json>`. Bootstrap:

1. resolves the control worktree path (or uses `--control`);
2. creates `work/state` as an orphan commit if missing (or fetches it from origin if present);
3. checks it out as the control worktree;
4. writes `ledger.json` + generated `NOW.md` and commits.

Idempotent: re-running updates `ledger.json` and never duplicates tasks.
