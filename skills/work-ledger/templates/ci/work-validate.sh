#!/usr/bin/env sh
# Fail CI/local checks when the work ledger has impossible states.
# Run from the repository root (in a worktree, point CLI at the main checkout copy if needed).
set -eu
root=$(git rev-parse --show-toplevel)
cli="$root/tools/work/work.mjs"
if [ ! -f "$cli" ]; then
	common=$(git rev-parse --path-format=absolute --git-common-dir)
	cli="$(dirname "$common")/tools/work/work.mjs"
fi
exec node "$cli" validate
