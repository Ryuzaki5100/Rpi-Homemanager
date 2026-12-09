#!/usr/bin/env bash
# prodev — pro-dev orchestration CLI.
#
# The single entry point shared by the human, the orchestrator agent and the
# worker agents. It owns the vault pointer, the task queue, the two worker
# slots, the GitHub issue format, and the hooks that Claude Code calls.
#
# Usage: prodev <command> [args]   (see `prodev help`)
set -euo pipefail

VERSION="0.1.0"
TEMPLATES="${PRODEV_TEMPLATES:-}"
SLOTS_DEFAULT=2

say() { printf '%s\n' "$*"; }
warn() { printf 'prodev: %s\n' "$*" >&2; }
die() { warn "$*"; exit 1; }

help() {
	cat <<'EOF'
prodev — plan, file, dispatch, verify

  init [--vault PATH] [--slots N]     write .prodev, create + git-init the vault
  vault init|link <path>|status       manage the vault location
  status [--line|--quiet]             vault, task counts, live leases
  context [--max-chars N]             rehydration pack for a fresh/compacted session
  gui on|off|status                   pro-dev for desktop-app sessions in this repo
  task new --title T [options]        create a backlog note
                                      (--tier work|lite, --effort medium|high,
                                       --risk normal|high, --files a,b, --push)
  task claim <id>                     take the lease for a task
  task done <id> [--report-file F]     move to done, release the lease
  task review <id> --verdict pass|fail [--report-file F]
  task requeue <id>                   return a blocked task to the backlog
  plan new <id> [--body-file F|-]     write 20-plans/<id>.md
  kb search <terms>|--file <path>     find knowledge notes (max 8 lines)
  kb show <note> | kb check           print one note / list stale notes
  kb add <name> --summary S [--files a,b] [--tags t] [--body-file F|-]
  dispatch [--tool opencode|claude] [--slots N] [--dry-run]
  merge <id> [--push]                 merge prodev/<id> after a verified report
  issue new --type T --title T [--task id]
  issue close <number> [--task id] [--summary S]
  issue check                         list open issues
  log --role ROLE --task ID --message M
  claude [args...]                    Claude Code in pro-dev mode (used by ccp)
  hook session-start|post-compact|guard-spawn|guard-bash
  doctor

Environment:
  PRODEV_VAULT   override the vault path for one invocation
  PRODEV_MODE=1  set by the pro-dev launchers; enables the hooks
  PRODEV_WORKER=1 set for a headless worker session

Files:
  <repo>/.prodev         committed: vault=<relative path>, slots=<n>,
                         check=<command run on every worker branch>
  <repo>/.prodev.local   ignored: per-machine overrides (vault=, slots=)
EOF
}

# ---------------------------------------------------------------- discovery

find_up() {
	local dir
	dir=$(pwd)
	while :; do
		if [ -e "$dir/$1" ]; then
			printf '%s\n' "$dir"
			return 0
		fi
		[ "$dir" = "/" ] && return 1
		dir=$(dirname "$dir")
	done
}

repo_root() {
	local d
	if d=$(find_up .prodev); then printf '%s\n' "$d"; return 0; fi
	if d=$(find_up .git); then printf '%s\n' "$d"; return 0; fi
	return 1
}

# Worktrees live inside the repo, so a relative vault path must resolve from the
# main checkout, never from the worktree root.
main_root() {
	local common
	common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || return 1
	dirname "$common"
}

conf_get() {
	[ -f "$1" ] || return 1
	sed -n "s/^[[:space:]]*$2[[:space:]]*=[[:space:]]*//p" "$1" | sed -n '1p'
}

conf_set() {
	local file=$1 key=$2 value=$3
	if [ -f "$file" ] && grep -qE "^[[:space:]]*$key[[:space:]]*=" "$file"; then
		sed -i "s|^[[:space:]]*$key[[:space:]]*=.*|$key=$value|" "$file"
	else
		printf '%s=%s\n' "$key" "$value" >>"$file"
	fi
}

vault_from() {
	local repo=$1 value="" root
	value=$(conf_get "$repo/.prodev.local" vault 2>/dev/null || true)
	[ -n "$value" ] || value=$(conf_get "$repo/.prodev" vault 2>/dev/null || true)
	[ -n "$value" ] || return 1
	case $value in
	/*) printf '%s\n' "$value" ;;
	*)
		root=$(main_root 2>/dev/null || printf '%s' "$repo")
		printf '%s\n' "$root/$value"
		;;
	esac
}

resolve_vault() {
	local repo=$1
	if [ -n "${PRODEV_VAULT:-}" ]; then
		case ${PRODEV_VAULT} in
		/*) printf '%s\n' "$PRODEV_VAULT" ;;
		*) printf '%s\n' "$(main_root 2>/dev/null || printf '%s' "$repo")/${PRODEV_VAULT}" ;;
		esac
		return 0
	fi
	vault_from "$repo"
}

require_vault() {
	local vault
	vault=$(resolve_vault "$1") || die "no vault configured for $1 (run: prodev init)"
	[ -d "$vault" ] || die "vault directory is missing: $vault (run: prodev init)"
	printf '%s\n' "$vault"
}

set_vault() {
	VAULT=$1
	BRIEF="$VAULT/00-brief"
	KNOW="$VAULT/10-knowledge"
	PLANS="$VAULT/20-plans"
	BACKLOG="$VAULT/40-tasks/backlog"
	ACTIVE="$VAULT/40-tasks/active"
	DONE="$VAULT/40-tasks/done"
	LOGS="$VAULT/50-log"
	LOGS_ORCH="$LOGS/orchestrator"
	LOGS_WORK="$LOGS/workers"
	DECISIONS="$VAULT/90-decisions"
	LOCKS="$VAULT/.locks"
}

in_mode() { [ "${PRODEV_MODE:-0}" = "1" ]; }
is_worker() { [ "${PRODEV_WORKER:-0}" = "1" ]; }

# ---------------------------------------------------------------- frontmatter

# fm <file> <key>: first value of a key in the leading --- block.
fm() {
	awk -v key="$2" '
		NR == 1 && $0 != "---" { exit }
		NR > 1 && $0 == "---" { exit }
		NR > 1 {
			line = $0
			sub(/^[ \t]*/, "", line)
			if (index(line, key ":") == 1) {
				v = substr(line, length(key) + 2)
				sub(/^[ \t]+/, "", v)
				print v
				exit
			}
		}
	' "$1"
}

set_fm() {
	local file=$1 key=$2 value=$3
	if grep -qE "^$key:" "$file"; then
		sed -i "s|^$key:.*|$key: $value|" "$file"
	else
		sed -i "1a $key: $value" "$file"
	fi
}

slugify() {
	printf '%s' "$1" |
		tr '[:upper:]' '[:lower:]' |
		sed 's/[^a-z0-9][^a-z0-9]*/-/g; s/^-//; s/-$//' |
		cut -c1-48
}

next_id() {
	local max
	max=$(find "$BACKLOG" "$ACTIVE" "$DONE" -maxdepth 1 -name '*.md' 2>/dev/null |
		sed -n 's|.*/\([0-9][0-9]*\)-.*|\1|p' | sort -n | tail -1)
	printf '%04d\n' "$((10#${max:-0} + 1))"
}

task_note() {
	local id=$1 dir
	for dir in "$ACTIVE" "$BACKLOG" "$DONE"; do
		[ -e "$dir/$id.md" ] && { printf '%s\n' "$dir/$id.md"; return 0; }
	done
	# A note may have a slug suffix; fall back to a prefix match.
	local found
	found=$(find "$ACTIVE" "$BACKLOG" "$DONE" -maxdepth 1 -name "$id-*.md" 2>/dev/null | head -1)
	[ -n "$found" ] || return 1
	printf '%s\n' "$found"
}

# cap <chars> <text>: truncate without a pipe, so pipefail never sees SIGPIPE.
cap() {
	local max=$1 text=$2
	if [ "${#text}" -gt "$max" ]; then
		printf '%s\n[truncated]' "${text:0:max}"
	else
		printf '%s' "$text"
	fi
}

# The check command run on every worker branch; empty when unset.
check_command() {
	local repo=$1 value=""
	value=$(conf_get "$repo/.prodev.local" check 2>/dev/null || true)
	[ -n "$value" ] || value=$(conf_get "$repo/.prodev" check 2>/dev/null || true)
	printf '%s' "$value"
}

# Keep a prodev-owned path out of `git status` without editing tracked files.
ensure_ignored() {
	local root=$1 path=$2 common
	git -C "$root" rev-parse --git-dir >/dev/null 2>&1 || return 0
	git -C "$root" check-ignore -q "$path" && return 0
	common=$(git -C "$root" rev-parse --path-format=absolute --git-common-dir)
	mkdir -p "$common/info"
	printf '%s\n' "$path" >>"$common/info/exclude"
}

render() {
	local file=$1 out
	shift
	out=$(cat "$file")
	for pair in "$@"; do
		out=$(printf '%s' "$out" | awk -v k="{{${pair%%=*}}}" -v v="${pair#*=}" '{gsub(k, v)}1')
	done
	printf '%s\n' "$out"
}

vault_commit() {
	local message=$1
	if [ -d "$VAULT/.git" ]; then
		git -C "$VAULT" add -A >/dev/null 2>&1 || true
		git -C "$VAULT" commit -qm "$message" >/dev/null 2>&1 || true
	fi
}

lock_count() {
	find "$LOCKS" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l | tr -d ' '
}

# ---------------------------------------------------------------- init / vault

cmd_init() {
	local vault="" slots=""
	while [ $# -gt 0 ]; do
		case $1 in
		--vault) vault=${2:-}; shift 2 ;;
		--slots) slots=${2:-}; shift 2 ;;
		*) die "init: unknown argument $1" ;;
		esac
	done

	local repo
	repo=$(repo_root) || repo=$(pwd)
	[ -d "$repo/.git" ] || warn "$repo is not a git repository (agents will refuse to dispatch)"

	if [ ! -f "$repo/.prodev" ]; then
		{
			printf 'vault=.prodev-vault\n'
			printf 'slots=%s\n' "${slots:-$SLOTS_DEFAULT}"
			printf '# command that must pass on every worker branch, e.g. check=make test\n'
			printf 'check=\n'
		} >"$repo/.prodev"
		say "created: $repo/.prodev"
	else
		say "kept:    $repo/.prodev"
	fi
	[ -n "$slots" ] && conf_set "$repo/.prodev" slots "$slots"
	[ -n "$vault" ] && conf_set "$repo/.prodev" vault "$vault"

	local ignore="$repo/.gitignore"
	touch "$ignore"
	local entry
	for entry in ".prodev-vault/" ".prodev.local" ".prodev-worktrees/" ".DS_Store"; do
		grep -qxF "$entry" "$ignore" || printf '%s\n' "$entry" >>"$ignore"
	done

	local target
	target=$(resolve_vault "$repo") || die "cannot resolve the vault path"
	mkdir -p "$target"/{00-brief,10-knowledge,20-plans,40-tasks/{backlog,active,done},50-log/{orchestrator,workers},90-decisions,templates,.locks}

	[ -f "$target/README.md" ] || cat >"$target/README.md" <<'EOF'
---
tags: [moc]
---
# Project vault

Shared memory for this repository's pro-dev workflow.

| Folder | Holds |
|---|---|
| `00-brief/` | what the project is, constraints, stack |
| `10-knowledge/` | linked notes; `graph.md` is the entry point |
| `20-plans/` | one plan per task |
| `40-tasks/` | backlog → active → done |
| `50-log/` | orchestrator and worker logs |
| `90-decisions/` | ADRs |
EOF

	[ -f "$target/10-knowledge/graph.md" ] || cat >"$target/10-knowledge/graph.md" <<'EOF'
---
tags: [moc, graph]
---
# Knowledge graph

Add one line per durable fact, linking the note that owns it.

- [[architecture]] — how the system fits together
- [[gotchas]] — things that have bitten us before
- [[commands]] — build, test, and release commands
EOF

	for note in architecture gotchas commands; do
		[ -f "$target/10-knowledge/$note.md" ] ||
			printf -- '---\ntags: [knowledge]\n---\n# %s\n\n' "$note" >"$target/10-knowledge/$note.md"
	done

	[ -f "$target/00-brief/project.md" ] || cat >"$target/00-brief/project.md" <<'EOF'
---
tags: [brief]
---
# Project brief

## What it is

## Constraints

## How it is verified
EOF

	printf '.locks/\n.DS_Store\n.obsidian/workspace*\n' >"$target/.gitignore"
	if [ ! -d "$target/.git" ]; then
		git -C "$target" init -q
		git -C "$target" add -A
		git -C "$target" commit -qm "chore: initialise pro-dev vault" || true
		say "created: $target (git repository)"
	else
		say "kept:    $target"
	fi

	# The pointer and the ignore entries are part of the setup, and the
	# orchestrator cannot commit them itself. Commit just those two paths.
	if [ -d "$repo/.git" ]; then
		git -C "$repo" add -- .prodev .gitignore 2>/dev/null || true
		if ! git -C "$repo" diff --cached --quiet -- .prodev .gitignore 2>/dev/null; then
			git -C "$repo" commit -qm "chore(prodev): add vault pointer and ignore entries" -- .prodev .gitignore || true
			say "committed: .prodev, .gitignore"
		fi
	fi

	say ""
	say "vault:   $target"
	say "repo:    $repo"
	say "next:    set check= in .prodev, then prodev doctor && ccp (desktop app: prodev gui on)"
}

cmd_vault() {
	local action=${1:-status}
	shift || true
	local repo vault
	repo=$(repo_root) || die "not inside a project"
	case $action in
	init)
		cmd_init --vault "${1:-}"
		;;
	link)
		[ -n "${1:-}" ] || die "vault link: missing path"
		[ -d "$1" ] || die "vault link: not a directory: $1"
		conf_set "$repo/.prodev.local" vault "$(cd "$1" && pwd)"
		say "linked: $(cd "$1" && pwd)"
		;;
	status)
		vault=$(resolve_vault "$repo") || die "no vault configured"
		say "vault: $vault"
		[ -d "$vault" ] && say "state: ok" || say "state: missing"
		;;
	*) die "vault: unknown action $action" ;;
	esac
}

# ---------------------------------------------------------------- status

cmd_status() {
	local line=0 quiet=0
	while [ $# -gt 0 ]; do
		case $1 in
		--line) line=1; shift ;;
		--quiet) quiet=1; shift ;;
		*) die "status: unknown argument $1" ;;
		esac
	done

	if [ "$quiet" -eq 1 ]; then
		in_mode && exit 0
		exit 1
	fi

	local mode repo vault name backlog=0 active=0 done=0 workers=0
	if in_mode; then mode="pro"; else mode="off"; fi

	repo=$(repo_root 2>/dev/null || true)
	vault=""
	name="-"
	if [ -n "$repo" ]; then
		vault=$(resolve_vault "$repo" 2>/dev/null || true)
	fi
	if [ -n "$vault" ] && [ -d "$vault" ]; then
		set_vault "$vault"
		name=$(basename "${repo:-$vault}")
		backlog=$(find "$BACKLOG" -maxdepth 1 -name '*.md' 2>/dev/null | wc -l | tr -d ' ')
		active=$(find "$ACTIVE" -maxdepth 1 -name '*.md' 2>/dev/null | wc -l | tr -d ' ')
		done=$(find "$DONE" -maxdepth 1 -name '*.md' 2>/dev/null | wc -l | tr -d ' ')
		workers=$(lock_count)
	else
		name="none"
	fi

	if [ "$line" -eq 1 ]; then
		# Claude Code passes the session JSON on stdin. Read it only when stdin
		# is not a terminal, so `prodev status --line` still works by hand.
		local payload="" model="" agent="" effort=""
		if [ ! -t 0 ]; then
			payload=$(cat 2>/dev/null || true)
		fi
		if [ -n "$payload" ]; then
			model=$(printf '%s' "$payload" | jq -r '.model.display_name // empty' 2>/dev/null || true)
			agent=$(printf '%s' "$payload" | jq -r '.agent.name // empty' 2>/dev/null || true)
			effort=$(printf '%s' "$payload" | jq -r '.effort.level // empty' 2>/dev/null || true)
			# Trust the active agent over the environment: a pro-* agent means
			# this is a pro-dev session even if PRODEV_MODE did not propagate.
			case $agent in
			pro-*) mode="pro" ;;
			esac
		fi
		local detail=""
		[ -n "$agent" ] && detail="$detail · $agent"
		[ -n "$model" ] && detail="$detail · $model"
		[ -n "$effort" ] && detail="$detail · $effort"
		printf '[%s]%s · %s · vault:%s · workers %s/%s\n' \
			"$mode" "$detail" "$name" "$(basename "${vault:-none}")" "$workers" "$SLOTS_DEFAULT"
		return 0
	fi

	say "mode:    $mode"
	say "repo:    ${repo:-not in a project}"
	say "vault:   ${vault:-none}"
	say "tasks:   backlog $backlog · active $active · done $done"
	say "workers: $workers/$SLOTS_DEFAULT"
	if [ "$workers" -gt 0 ] && [ -d "$LOCKS" ]; then
		find "$LOCKS" -mindepth 1 -maxdepth 1 -type d -exec basename {} \; | sed 's/^/  lease: /'
	fi
}

# ---------------------------------------------------------------- context

context_queue() {
	local note found=0
	for note in "$ACTIVE"/*.md "$BACKLOG"/*.md; do
		[ -e "$note" ] || continue
		found=1
		printf -- '- %s [%s] %s (github: %s)\n' \
			"$(fm "$note" id)" "$(fm "$note" status)" "$(fm "$note" title)" "$(fm "$note" github)"
	done
	[ "$found" -eq 1 ] || printf 'empty\n'
}

context_leases() {
	if [ "$(lock_count)" -eq 0 ]; then
		printf 'none\n'
	else
		find "$LOCKS" -mindepth 1 -maxdepth 1 -type d -exec basename {} \; | sed 's/^/- /'
	fi
}

# One line per plan whose task is still open; finished plans stay on disk.
context_plans() {
	local plan name id goal found=0
	for plan in "$PLANS"/*.md; do
		[ -e "$plan" ] || continue
		name=$(basename "$plan" .md)
		id=${name%%-*}
		[ -n "$(find "$ACTIVE" "$BACKLOG" -maxdepth 1 \( -name "$id.md" -o -name "$id-*.md" \) 2>/dev/null)" ] ||
			continue
		goal=$(awk '/^## Goal/ { g = 1; next } g && /^## / { exit } g && NF { print; exit }' "$plan")
		printf -- '- 20-plans/%s.md — %s\n' "$name" "$(cap 120 "$goal")"
		found=1
	done
	[ "$found" -eq 1 ] || printf 'none\n'
}

context_section() {
	local title=$1 max=$2 body=$3
	printf '## %s\n\n%s\n\n' "$title" "$(cap "$max" "$body")"
}

cmd_context() {
	local max=5000
	while [ $# -gt 0 ]; do
		case $1 in
		--max-chars) max=${2:-5000}; shift 2 ;;
		*) die "context: unknown argument $1" ;;
		esac
	done
	local repo vault
	repo=$(repo_root) || die "not inside a project"
	vault=$(resolve_vault "$repo") || die "no vault configured"
	set_vault "$vault"

	local issues="gh not installed" log="" text="none" out
	if command -v gh >/dev/null 2>&1; then
		issues=$(cd "$repo" && gh issue list --state open --limit 10 2>/dev/null) ||
			issues="gh not authenticated or offline (run: gh auth login)"
	fi
	log=$(find "$LOGS_ORCH" -maxdepth 1 -name '*.md' 2>/dev/null | sort | tail -1)
	[ -n "$log" ] && text=$(cat "$log")

	# Order matters: live state first, so truncation only ever costs background.
	out=$(
		printf '# pro-dev context\n\n'
		printf -- '- mode: %s\n' "$(in_mode && echo pro || echo off)"
		printf -- '- repo: %s\n' "$repo"
		printf -- '- vault: %s\n' "$vault"
		printf -- '- notes: search with `prodev kb search <terms>` before reading code\n\n'
		context_section "Task queue" 1500 "$(context_queue)"
		context_section "Worker leases" 200 "$(context_leases)"
		context_section "Open plans" 800 "$(context_plans)"
		if [ -f "$BRIEF/project.md" ]; then context_section "Brief" 800 "$(cat "$BRIEF/project.md")"; fi
		if [ -f "$KNOW/graph.md" ]; then context_section "Knowledge map" 800 "$(cat "$KNOW/graph.md")"; fi
		context_section "Open issues" 600 "${issues:-none}"
		context_section "Recent orchestrator log" 500 "$text"
	)
	cap "$max" "$out"
	printf '\n'
}

# ---------------------------------------------------------------- tasks

cmd_task() {
	local action=${1:-}
	shift || true
	local repo vault
	repo=$(repo_root) || die "not inside a project"
	vault=$(require_vault "$repo")
	set_vault "$vault"

	case $action in
	new)
		local title="" tier="work" files="" depends="" goal="" acceptance="" push="no" effort="medium" risk="normal"
		while [ $# -gt 0 ]; do
			case $1 in
			--title) title=${2:-}; shift 2 ;;
			--tier) tier=${2:-}; shift 2 ;;
			--files) files=${2:-}; shift 2 ;;
			--depends) depends=${2:-}; shift 2 ;;
			--goal) goal=${2:-}; shift 2 ;;
			--acceptance) acceptance=${2:-}; shift 2 ;;
			--push) push="yes"; shift ;;
			--effort) effort=${2:-}; shift 2 ;;
			--risk) risk=${2:-}; shift 2 ;;
			*) die "task new: unknown argument $1" ;;
			esac
		done
		[ -n "$title" ] || die "task new: --title is required"
		[ "$tier" = "work" ] || [ "$tier" = "lite" ] || die "task new: --tier must be work or lite"
		[ "$effort" = "medium" ] || [ "$effort" = "high" ] || die "task new: --effort must be medium or high"
		[ "$risk" = "normal" ] || [ "$risk" = "high" ] || die "task new: --risk must be normal or high"
		if [ "$risk" = "high" ] && [ "$tier" = "lite" ]; then
			die "task new: a high-risk task cannot be tier lite"
		fi
		# A lite task runs on Haiku, which never escalates.
		[ "$tier" = "lite" ] && effort="medium"
		local id slug note
		id=$(next_id)
		slug=$(slugify "$title")
		note="$BACKLOG/$id-$slug.md"
		render "$TEMPLATES/task.md" \
			"ID=$id" "TITLE=$title" "TIER=$tier" "EFFORT=$effort" "FILES=$files" \
			"DEPENDS=$depends" "GITHUB=" "PUSH=$push" "DATE=$(date +%Y-%m-%d)" \
			"GOAL=$goal" "ACCEPTANCE=$acceptance" "RISK=$risk" >"$note"
		vault_commit "task: add $id"
		say "$note"
		;;
	claim)
		local id=${1:-}
		[ -n "$id" ] || die "task claim: missing id"
		mkdir "$LOCKS/$id" 2>/dev/null || die "task $id is already claimed"
		local note
		note=$(task_note "$id") || die "task $id not found"
		case $note in
		"$BACKLOG"/*)
			mv "$note" "$ACTIVE/$(basename "$note")"
			note="$ACTIVE/$(basename "$note")"
			set_fm "$note" status active
			;;
		esac
		vault_commit "task: claim $id"
		say "$note"
		;;
	done)
		local id=${1:-} report=""
		shift || true
		while [ $# -gt 0 ]; do
			case $1 in
			--report-file)
				if [ "${2:-}" = "-" ]; then report=$(cat); else report=$(cat "${2:-}"); fi
				shift 2
				;;
			*) die "task done: unknown argument $1" ;;
			esac
		done
		[ -n "$id" ] || die "task done: missing id"
		local note
		note=$(task_note "$id") || die "task $id not found"
		[ -n "$report" ] && printf '\n## Result\n\n%s\n' "$report" >>"$note"
		set_fm "$note" status done
		printf '\n- done %s\n' "$(date '+%Y-%m-%d %H:%M')" >>"$note"
		mv "$note" "$DONE/$(basename "$note")" 2>/dev/null || true
		rmdir "$LOCKS/$id" 2>/dev/null || true
		vault_commit "task: done $id"
		say "done: $id"
		;;
	review)
		local id=${1:-} verdict="" report=""
		shift || true
		while [ $# -gt 0 ]; do
			case $1 in
			--verdict) verdict=${2:-}; shift 2 ;;
			--report-file)
				if [ "${2:-}" = "-" ]; then report=$(cat); else report=$(cat "${2:-}"); fi
				shift 2
				;;
			*) die "task review: unknown argument $1" ;;
			esac
		done
		[ -n "$id" ] || die "task review: missing id"
		[ "$verdict" = "pass" ] || [ "$verdict" = "fail" ] || die "task review: --verdict must be pass or fail"
		local note sha
		note=$(task_note "$id") || die "task $id not found"
		sha=$(git -C "$repo" rev-parse --verify -q "refs/heads/prodev/$id") ||
			die "task review: branch prodev/$id does not exist"
		# The verdict is frontmatter, tied to a commit: a worker report cannot
		# forge it, and new commits invalidate it.
		set_fm "$note" review "$verdict"
		set_fm "$note" review_sha "$sha"
		printf '\n## Review (%s)\n\n%s\n' "$verdict" "${report:-no notes}" >>"$note"
		vault_commit "task: review $id $verdict"
		say "review: $id $verdict at ${sha:0:9}"
		;;
	requeue)
		local id=${1:-} note
		[ -n "$id" ] || die "task requeue: missing id"
		note=$(task_note "$id") || die "task $id not found"
		[ "$(fm "$note" status)" = "blocked" ] || die "task requeue: $id is not blocked"
		set_fm "$note" status backlog
		set_fm "$note" review ""
		mv "$note" "$BACKLOG/$(basename "$note")"
		vault_commit "task: requeue $id"
		say "requeued: $id"
		;;
	*) die "task: unknown action ${action:-}" ;;
	esac
}

# ---------------------------------------------------------------- plans

cmd_plan() {
	local action=${1:-} id=${2:-} body=""
	[ "$action" = "new" ] || die "plan: unknown action ${action:-}"
	[ -n "$id" ] || die "plan new: missing task id"
	shift 2
	while [ $# -gt 0 ]; do
		case $1 in
		--body-file)
			if [ "${2:-}" = "-" ]; then body=$(cat); else body=$(cat "${2:-}"); fi
			shift 2
			;;
		*) die "plan new: unknown argument $1" ;;
		esac
	done
	local repo vault note file
	repo=$(repo_root) || die "not inside a project"
	vault=$(require_vault "$repo")
	set_vault "$vault"
	note=$(task_note "$id") || die "task $id not found"
	file="$PLANS/$id.md"
	if [ -n "$body" ]; then
		printf '%s\n' "$body" >"$file"
	else
		render "$TEMPLATES/plan.md" "TASK=$id" "GITHUB=$(fm "$note" github)" \
			"DATE=$(date +%Y-%m-%d)" "TITLE=$(fm "$note" title)" "GOAL=" "STEP=" \
			"FILES=$(fm "$note" files)" "RISKS=" "ACCEPTANCE=" >"$file"
	fi
	vault_commit "plan: $id"
	say "$file"
}

# ---------------------------------------------------------------- knowledge

kb_notes() {
	find "$KNOW" "$DECISIONS" -name '*.md' 2>/dev/null | sort
}

# kb_stale <note> <code root>: print why a note may be out of date.
kb_stale() {
	local note=$1 root=$2 verified files f
	verified=$(fm "$note" verified)
	files=$(fm "$note" files)
	[ -n "$files" ] || return 1
	for f in ${files//,/ }; do
		[ -e "$root/$f" ] || { printf 'missing: %s' "$f"; return 0; }
	done
	[ -n "$verified" ] || return 1
	git -C "$root" cat-file -e "$verified^{commit}" 2>/dev/null ||
		{ printf 'unknown verified commit %s' "$verified"; return 0; }
	for f in ${files//,/ }; do
		if [ -n "$(git -C "$root" log --oneline "$verified..HEAD" -- "$f" 2>/dev/null)" ]; then
			printf 'changed since %s: %s' "$verified" "$f"
			return 0
		fi
	done
	return 1
}

kb_line() {
	local note=$1 root=$2 summary flag=""
	summary=$(fm "$note" summary)
	[ -n "$summary" ] || summary=$(sed -n 's/^# //p' "$note" | sed -n '1p')
	if kb_stale "$note" "$root" >/dev/null; then flag=" [stale]"; fi
	printf -- '- %s — %s%s\n' "${note#"$VAULT"/}" "$(cap 160 "$summary")" "$flag"
}

# kb_match_file <note> <path>: does the note cover this file or its directory?
kb_match_file() {
	local files f
	files=$(fm "$1" files)
	for f in ${files//,/ }; do
		case $2 in
		"$f" | "${f%/}"/*) return 0 ;;
		esac
	done
	return 1
}

kb_search() {
	local root=$1 max=8 file="" shown=0 note term ok
	shift
	if [ "${1:-}" = "--file" ]; then
		file=${2:-}
		[ -n "$file" ] || die "kb search: --file needs a path"
	else
		[ $# -gt 0 ] || die "kb search: give search terms or --file <path>"
	fi
	while IFS= read -r note; do
		[ -n "$note" ] || continue
		if [ -n "$file" ]; then
			kb_match_file "$note" "$file" || continue
		else
			ok=1
			for term in "$@"; do
				grep -qiF -- "$term" "$note" || { ok=0; break; }
			done
			[ "$ok" -eq 1 ] || continue
		fi
		kb_line "$note" "$root"
		shown=$((shown + 1))
		[ "$shown" -ge "$max" ] && break
	done <<<"$(kb_notes)"
	[ "$shown" -gt 0 ] || say "no notes found"
}

# Notes relevant to a task's files, for the worker prompt (no model tokens).
kb_for_files() {
	local root=$1 files=$2 note f line count=0
	while IFS= read -r note; do
		[ -n "$note" ] || continue
		for f in ${files//,/ }; do
			if kb_match_file "$note" "$f"; then
				line=$(kb_line "$note" "$root")
				printf -- '- %s/%s\n' "$VAULT" "${line#- }"
				count=$((count + 1))
				break
			fi
		done
		[ "$count" -ge 5 ] && break
	done <<<"$(kb_notes)"
	return 0
}

cmd_kb() {
	local action=${1:-}
	shift || true
	local repo vault root
	repo=$(repo_root) || die "not inside a project"
	vault=$(require_vault "$repo")
	set_vault "$vault"
	root=$(main_root 2>/dev/null || printf '%s' "$repo")

	case $action in
	search) kb_search "$root" "$@" ;;
	show)
		local name=${1:-} note
		[ -n "$name" ] || die "kb show: missing note"
		name=$(basename "$name" .md)
		note=$(kb_notes | awk -v n="/$name.md" 'index($0, n) && !seen++')
		[ -n "$note" ] || die "kb show: no note named $name"
		cat "$note"
		;;
	add)
		local name=${1:-} summary="" files="" tags="" body=""
		shift || true
		while [ $# -gt 0 ]; do
			case $1 in
			--summary) summary=${2:-}; shift 2 ;;
			--files) files=${2:-}; shift 2 ;;
			--tags) tags=${2:-}; shift 2 ;;
			--body-file)
				if [ "${2:-}" = "-" ]; then body=$(cat); else body=$(cat "${2:-}"); fi
				shift 2
				;;
			*) die "kb add: unknown argument $1" ;;
			esac
		done
		name=$(slugify "$name")
		[ -n "$name" ] || die "kb add: missing note name"
		[ -n "$summary" ] || die "kb add: --summary is required"
		local sha file="$KNOW/$name.md"
		sha=$(git -C "$root" rev-parse --short HEAD 2>/dev/null || true)
		# Written directly: summaries may hold characters `render` would mangle.
		{
			printf -- '---\nsummary: %s\nfiles: %s\ntags: [%s]\nverified: %s\n---\n# %s\n' \
				"${summary//$'\n'/ }" "$files" "$tags" "$sha" "$name"
			if [ -n "$body" ]; then printf '\n%s\n' "$body"; fi
		} >"$file"
		vault_commit "kb: $name"
		say "$file"
		;;
	check)
		local note why stale=0
		while IFS= read -r note; do
			[ -n "$note" ] || continue
			if why=$(kb_stale "$note" "$root"); then
				say "stale: ${note#"$VAULT"/} — $why"
				stale=$((stale + 1))
			fi
		done <<<"$(kb_notes)"
		[ "$stale" -eq 0 ] && say "all notes current"
		return 0
		;;
	*) die "kb: unknown action ${action:-}" ;;
	esac
}

# ---------------------------------------------------------------- dispatch

REPORT_CHARS=1500

paths_overlap() {
	local a=$1 b=$2 x y
	for x in ${a//,/ }; do
		for y in ${b//,/ }; do
			[ "$x" = "$y" ] && return 0
		done
	done
	return 1
}

# resolve_worker <tier> <note> -> "agent overlay effort model"
#   lite                     -> pro-worker-lite  worker-lite  medium  haiku
#   work + effort: high      -> pro-worker-deep  worker-deep  high    sonnet
#   work (default)           -> pro-worker       worker       medium  sonnet
resolve_worker() {
	local tier=$1 note=$2 effort
	effort=$(fm "$note" effort 2>/dev/null || true)
	[ -n "$effort" ] || effort="medium"
	[ "$tier" = "lite" ] && effort="medium"
	if [ "$tier" = "lite" ]; then
		printf 'pro-worker-lite worker-lite medium haiku\n'
	elif [ "$effort" = "high" ]; then
		printf 'pro-worker-deep worker-deep high sonnet\n'
	else
		printf 'pro-worker worker medium sonnet\n'
	fi
}

worker_prompt() {
	local note=$1 id=$2 wt=$3 feedback=$4 files push_policy commit_policy notes
	local branch="prodev/$id"
	files=$(fm "$note" files)
	push_policy="Do not push."
	[ "$(fm "$note" push)" = "yes" ] &&
		push_policy="After the checks pass, push this branch to origin (never to the default branch)."
	commit_policy="Commit your work on this branch. $push_policy Do not touch files outside the task's files: list."
	[ -n "$files" ] ||
		commit_policy="This is a read-only investigation: change nothing. Your report is the deliverable."

	cat <<EOF
Implement exactly one task and report.
Task note: $note
Plan (the task's goal, steps and acceptance; read it first): $PLANS/$id.md
Branch: $branch (already checked out in this worktree: $wt)
The dispatcher has already claimed this task. Do not run \`prodev task claim\` or
\`prodev task done\`; your final message is recorded as the report.
$commit_policy Do not merge. Never edit the prodev queue (.prodev-vault/40-tasks, 20-plans, 50-log, 10-knowledge, .locks); other .prodev-vault paths only if listed in files:, committed in the vault git.
Run the project checks. Finish with a report under 1500 characters:
Changed, Verified, Not verified, Follow-ups, and optionally Learned
(non-obvious facts only, with path:symbol pointers).
EOF
	notes=$(kb_for_files "$wt" "$files")
	if [ -n "$notes" ]; then
		printf '\nVault notes about these files (read only what you need; [stale] means re-check):\n%s\n' "$notes"
	fi
	if [ -n "$feedback" ]; then
		printf '\nA previous attempt on this branch failed. Fix this:\n%s\n' "$feedback"
	fi
}

# run_attempt <note> <id> <class> <overlay> <effort> <model> <tool> <wt> <log> <base> <out> <feedback> <repo>
# Returns 0 verified, 10 failed verification (retryable), 11 tool error (not
# retryable). Writes the report to <out>.report and the reason to <out>.reason.
# Called with `|| rc=$?`, which disables set -e: handle every failure here.
run_attempt() {
	local note=$1 id=$2 class=$3 overlay=$4 effort=$5 model=$6 tool=$7 wt=$8 log=$9
	local base=${10} out=${11} feedback=${12} repo=${13}
	local prompt rc=0 raw="$out.raw"
	: >"$out.report"
	: >"$out.reason"
	prompt=$(worker_prompt "$note" "$id" "$wt" "$feedback")

	printf '\n## attempt\n\n- tool: %s\n- agent: %s\n- model: %s\n- effort: %s\n- worktree: %s\n\n' \
		"$tool" "$class" "$model" "$effort" "$wt" >>"$log"

	case $tool in
	opencode)
		(cd "$wt" && opencode --standalone run --agent "$class" --title "$id" "$prompt") \
			</dev/null >"$raw" 2>>"$log" || rc=$?
		cat "$raw" >>"$log"
		cp "$raw" "$out.report"
		if [ "$rc" -ne 0 ]; then
			echo "opencode exited $rc" >"$out.reason"
			return 11
		fi
		;;
	claude)
		(cd "$wt" && PRODEV_MODE=1 PRODEV_WORKER=1 claude -p --agent "$class" \
			--settings "$HOME/.claude/prodev/$overlay.settings.json" \
			--model "$model" --effort "$effort" --output-format json "$prompt") \
			</dev/null >"$raw" 2>>"$log" || rc=$?
		local result
		result=$(jq -c 'if type == "array" then (map(select(.type == "result")) | last) else . end' "$raw" 2>/dev/null) ||
			result=""
		if [ -z "$result" ] || [ "$result" = "null" ]; then
			cat "$raw" >>"$log"
			echo "claude exited $rc without a JSON result" >"$out.reason"
			return 11
		fi
		printf '%s' "$result" | jq -r '.result // empty' >"$out.report"
		{
			printf -- '- models used: %s\n' "$(printf '%s' "$result" | jq -r '(.modelUsage // {}) | keys | join(", ")')"
			printf -- '- usage: %s\n\n' "$(printf '%s' "$result" | jq -c '.usage // {}')"
			cat "$out.report"
		} >>"$log"
		if [ "$(printf '%s' "$result" | jq -r '.subtype // empty')" = "error_max_turns" ]; then
			echo "worker ran out of turns" >"$out.reason"
			return 10
		fi
		if [ "$rc" -ne 0 ] || [ "$(printf '%s' "$result" | jq -r '.is_error // false')" = "true" ]; then
			echo "claude reported an error (exit $rc); see the log" >"$out.reason"
			return 11
		fi
		;;
	esac

	if ! grep -q '[^[:space:]]' "$out.report"; then
		echo "worker returned no report" >"$out.reason"
		return 10
	fi
	# Read-only tasks have no files: the report is the deliverable.
	[ -n "$(fm "$note" files)" ] || return 0

	if [ "$(git -C "$wt" rev-list --count "$base..HEAD" 2>/dev/null || echo 0)" -eq 0 ]; then
		echo "worker made no commit on the branch" >"$out.reason"
		return 10
	fi
	if [ -n "$(git -C "$wt" status --porcelain --untracked-files=no)" ]; then
		echo "worker left uncommitted changes" >"$out.reason"
		return 10
	fi

	local check
	check=$(check_command "$repo")
	if [ -n "$check" ]; then
		if ! (cd "$wt" && PATH="${PRODEV_ORIG_PATH:-$PATH}" bash -c "$check") >"$out.check" 2>&1 </dev/null; then
			printf 'check failed: %s\n%s\n' "$check" "$(tail -n 40 "$out.check")" >"$out.reason"
			cat "$out.reason" >>"$log"
			return 10
		fi
		printf '\ncheck passed: %s\n' "$check" >>"$log"
	fi
	return 0
}

# execute_task <note> <id> <tier> <tool> <repo> <log> <out>
# Runs one worker, retries once on the deep class when verification fails, and
# leaves ok | blocked | escalate in <out>.outcome. Never touches the vault git.
execute_task() {
	local note=$1 id=$2 tier=$3 tool=$4 repo=$5 log=$6 out=$7
	local class overlay effort model
	read -r class overlay effort model <<<"$(resolve_worker "$tier" "$note")"

	local wt="$repo/.prodev-worktrees/wt-$id" branch="prodev/$id" base rc=0
	printf '# worker log — %s\n' "$id" >"$log"
	mkdir -p "$repo/.prodev-worktrees"
	if [ ! -d "$wt" ]; then
		# No fallback to the main checkout: a worker must never edit it.
		if git -C "$repo" show-ref --verify --quiet "refs/heads/$branch"; then
			git -C "$repo" worktree add -q "$wt" "$branch" >>"$log" 2>&1 || rc=11
		else
			git -C "$repo" worktree add -q -b "$branch" "$wt" HEAD >>"$log" 2>&1 || rc=11
		fi
	fi
	if [ "$rc" -ne 0 ]; then
		echo "could not create the worktree $wt" >"$out.reason"
		: >"$out.report"
		echo blocked >"$out.outcome"
		return 0
	fi
	# The branch's fork point, so commits from an earlier attempt still count.
	base=$(git -C "$repo" merge-base HEAD "$branch")
	echo "$base" >"$out.base"

	run_attempt "$note" "$id" "$class" "$overlay" "$effort" "$model" "$tool" "$wt" "$log" \
		"$base" "$out" "" "$repo" || rc=$?

	if [ "$rc" -eq 10 ] && [ "$tier" = "work" ] && [ "$effort" = "medium" ]; then
		local feedback
		feedback=$(cat "$out.reason")
		set_fm "$note" effort high
		read -r class overlay effort model <<<"$(resolve_worker "$tier" "$note")"
		echo "retry: $id on $class ($(sed -n '1p' "$out.reason"))" >"$out.retry"
		rc=0
		run_attempt "$note" "$id" "$class" "$overlay" "$effort" "$model" "$tool" "$wt" "$log" \
			"$base" "$out" "$feedback" "$repo" || rc=$?
	fi

	if [ "$rc" -eq 0 ]; then
		echo ok >"$out.outcome"
	elif [ "$rc" -eq 10 ] && [ "$tier" = "work" ]; then
		echo escalate >"$out.outcome"
	else
		echo blocked >"$out.outcome"
	fi
}

cmd_dispatch() {
	local tool="" slots="$SLOTS_DEFAULT" dry=0
	while [ $# -gt 0 ]; do
		case $1 in
		--tool) tool=${2:-}; shift 2 ;;
		--slots) slots=${2:-}; shift 2 ;;
		--dry-run) dry=1; shift ;;
		*) die "dispatch: unknown argument $1" ;;
		esac
	done
	if [ -z "$tool" ]; then
		if [ "${CLAUDECODE:-}" = "1" ]; then tool="claude"; else tool="opencode"; fi
	fi
	[ "$tool" = "claude" ] || [ "$tool" = "opencode" ] || die "dispatch: unknown tool $tool"

	local repo vault
	repo=$(repo_root) || die "not inside a project"
	repo=$(cd "$repo" && main_root) || die "dispatch needs a git repository"
	vault=$(require_vault "$repo")
	set_vault "$vault"
	[ -n "$(check_command "$repo")" ] ||
		warn "no check= in .prodev: worker branches are not verified by a command"

	local -a picked=() ids=() sets=()
	local note id github files ok previous
	while IFS= read -r note; do
		[ -e "$note" ] || continue
		id=$(fm "$note" id)
		github=$(fm "$note" github)
		files=$(fm "$note" files)
		[ -n "$id" ] || continue
		if [ -z "$github" ]; then
			warn "skip $id: no GitHub issue (issue-first rule)"
			continue
		fi
		if [ -d "$LOCKS/$id" ]; then
			warn "skip $id: already claimed"
			continue
		fi
		ok=1
		for previous in ${sets[@]+"${sets[@]}"}; do
			if paths_overlap "$previous" "$files"; then ok=0; break; fi
		done
		if [ "$ok" -eq 0 ]; then
			warn "skip $id: files overlap an already-selected task"
			continue
		fi
		picked+=("$note")
		ids+=("$id")
		sets+=("$files")
		[ ${#picked[@]} -ge "$slots" ] && break
	done < <(find "$BACKLOG" -maxdepth 1 -name '*.md' 2>/dev/null | sort)

	if [ ${#picked[@]} -eq 0 ]; then
		say "nothing to dispatch"
		return 0
	fi

	if [ "$dry" -eq 1 ]; then
		local i class overlay effort model
		for i in "${!picked[@]}"; do
			read -r class overlay effort model <<<"$(resolve_worker "$(fm "${picked[$i]}" tier)" "${picked[$i]}")"
			say "would run: ${ids[$i]} (tool=$tool, tier=$(fm "${picked[$i]}" tier), model=$model, effort=$effort, agent=$class, files=${sets[$i]})"
		done
		return 0
	fi

	ensure_ignored "$repo" ".prodev-worktrees/"

	# Claim every selected task before spawning, so a failure to claim shrinks
	# the batch instead of racing another dispatcher.
	local -a run_notes=() run_ids=() run_tiers=()
	local i claimed
	for i in "${!picked[@]}"; do
		if mkdir "$LOCKS/${ids[$i]}" 2>/dev/null; then
			claimed="$ACTIVE/$(basename "${picked[$i]}")"
			mv "${picked[$i]}" "$claimed"
			set_fm "$claimed" status active
			set_fm "$claimed" review ""
			run_notes+=("$claimed")
			run_ids+=("${ids[$i]}")
			run_tiers+=("$(fm "$claimed" tier)")
		else
			warn "skip ${ids[$i]}: lost the claim race"
		fi
	done
	[ ${#run_ids[@]} -gt 0 ] || { say "nothing to dispatch"; return 0; }
	vault_commit "task: dispatch ${run_ids[*]}"

	# Scratch files for this run; the system temp directory reclaims them.
	local tmp
	tmp=$(mktemp -d)
	local -a pids=() run_logs=()
	for i in "${!run_ids[@]}"; do
		run_logs+=("$LOGS_WORK/$(date +%Y%m%d-%H%M%S)-${run_ids[$i]}.md")
		execute_task "${run_notes[$i]}" "${run_ids[$i]}" "${run_tiers[$i]}" "$tool" "$repo" \
			"${run_logs[$i]}" "$tmp/${run_ids[$i]}" &
		pids+=($!)
	done

	# Output stays small on purpose: the orchestrator pays for every line of it.
	local failed=0 out outcome
	for i in "${!pids[@]}"; do
		out="$tmp/${run_ids[$i]}"
		wait "${pids[$i]}" || true
		outcome=$(cat "$out.outcome" 2>/dev/null || echo blocked)
		[ -e "$out.retry" ] && cat "$out.retry"
		say "$outcome: ${run_ids[$i]} (log: ${run_logs[$i]})"
		if [ "$outcome" = "ok" ]; then
			set_fm "${run_notes[$i]}" status review
			printf '\n## Result\n\n%s\n' "$(cat "$out.report")" >>"${run_notes[$i]}"
			git -C "$repo" diff --stat "$(cat "$out.base")..prodev/${run_ids[$i]}" | tail -n 12
			say "$(cap "$REPORT_CHARS" "$(cat "$out.report")")"
		else
			set_fm "${run_notes[$i]}" status blocked
			printf '\n## Blocked\n\n%s\n\nLog: %s\n\n%s\n' "$(cat "$out.reason" 2>/dev/null)" \
				"${run_logs[$i]}" "$(cat "$out.report" 2>/dev/null)" >>"${run_notes[$i]}"
			say "reason: $(cap "$REPORT_CHARS" "$(cat "$out.reason" 2>/dev/null)")"
			if [ "$outcome" = "escalate" ]; then
				say "next: consult pro-architect for ${run_ids[$i]} (note: ${run_notes[$i]})"
			fi
			failed=$((failed + 1))
		fi
		rmdir "$LOCKS/${run_ids[$i]}" 2>/dev/null || true
	done
	vault_commit "task: dispatch results"
	[ "$failed" -eq 0 ] || warn "$failed worker(s) failed; tasks stay active with status blocked"
}

# ---------------------------------------------------------------- merge

cmd_merge() {
	local id=${1:-} push=0
	shift || true
	[ "${1:-}" = "--push" ] && push=1
	[ -n "$id" ] || die "merge: missing task id"

	local repo vault note status branch base sha
	repo=$(repo_root) || die "not inside a project"
	vault=$(require_vault "$repo")
	set_vault "$vault"

	note=$(task_note "$id") || die "task $id not found"
	status=$(fm "$note" status)
	branch="prodev/$id"

	case $status in
	blocked) die "task $id is blocked; fix it with a worker before merging" ;;
	done | merged) die "task $id is already $status" ;;
	esac
	grep -q '^## Result' "$note" || die "task $id has no worker report; nothing to merge"
	git -C "$repo" show-ref --verify --quiet "refs/heads/$branch" ||
		die "branch $branch does not exist"
	if [ "$(fm "$note" risk)" = "high" ]; then
		if [ "$(fm "$note" review)" != "pass" ] ||
			[ "$(fm "$note" review_sha)" != "$(git -C "$repo" rev-parse "refs/heads/$branch")" ]; then
			die "task $id is high risk: it needs a passing review of the current branch (prodev task review $id --verdict pass)"
		fi
	fi
	# `.gitignore` and `.prodev` are excluded: `prodev init` appends the
	# vault/worktree entries and writes the pointer, and those setup edits must
	# not block a merge (init commits them when it runs inside a repository).
	if [ -n "$(git -C "$repo" status --porcelain -- . ':(exclude).gitignore' ':(exclude).prodev')" ]; then
		die "working tree is dirty; commit or stash before merging"
	fi

	base=$(git -C "$repo" symbolic-ref --short HEAD)
	[ "$base" = "main" ] || warn "merging into $base, not main"

	if ! git -C "$repo" merge --no-ff "$branch" -m "merge: $id"; then
		git -C "$repo" merge --abort 2>/dev/null || true
		set_fm "$note" status blocked
		printf '\n## Merge conflict\n\n`git merge --no-ff %s` conflicted on %s. Resolve it with a worker task; never resolve by guesswork.\n' \
			"$branch" "$(date '+%Y-%m-%d %H:%M')" >>"$note"
		vault_commit "merge: conflict $id"
		die "merge conflict on $branch; task $id marked blocked"
	fi

	sha=$(git -C "$repo" rev-parse --short HEAD)
	set_fm "$note" status merged
	printf '\n- merged %s into %s at %s\n' "$sha" "$base" "$(date '+%Y-%m-%d %H:%M')" >>"$note"
	vault_commit "merge: $id -> $base"
	say "merged: $id ($sha) into $base"

	if [ "$push" -eq 1 ]; then
		git -C "$repo" push origin "$base" || die "push of $base failed"
		say "pushed: $base"
	fi
}

# ---------------------------------------------------------------- issues

cmd_issue() {
	local action=${1:-}
	shift || true
	local repo vault
	repo=$(repo_root) || die "not inside a project"
	command -v gh >/dev/null 2>&1 || die "gh is not installed"
	vault=$(resolve_vault "$repo" 2>/dev/null || true)
	[ -n "$vault" ] && [ -d "$vault" ] && set_vault "$vault"

	case $action in
	new)
		local type="feature" title="" task="" context="" plan="" files="" acceptance=""
		while [ $# -gt 0 ]; do
			case $1 in
			--type) type=${2:-}; shift 2 ;;
			--title) title=${2:-}; shift 2 ;;
			--task) task=${2:-}; shift 2 ;;
			--context) context=${2:-}; shift 2 ;;
			--plan) plan=${2:-}; shift 2 ;;
			--files) files=${2:-}; shift 2 ;;
			--acceptance) acceptance=${2:-}; shift 2 ;;
			*) die "issue new: unknown argument $1" ;;
			esac
		done
		[ -n "$title" ] || die "issue new: --title is required"
		local body
		body=$(mktemp)
		render "$TEMPLATES/issue.md" \
			"CONTEXT=${context:-TBD}" "PLAN=${plan:-TBD}" "FILES=${files:-TBD}" \
			"ACCEPTANCE=${acceptance:-TBD}" "TASK=${task:-none}" >"$body"
		local url
		if ! url=$(cd "$repo" && gh issue create --title "$title" --label "$type" --body-file "$body" 2>&1); then
			warn "label '$type' is not available in this repository; creating without it"
			url=$(cd "$repo" && gh issue create --title "$title" --body-file "$body" 2>&1) ||
				die "gh issue create failed: $url"
		fi
		rm -f "$body"
		local number
		number=$(printf '%s' "$url" | sed -n 's|.*/issues/\([0-9][0-9]*\).*|\1|p')
		say "issue: $number"
		say "$url"
		if [ -n "$task" ] && [ -n "$number" ] && [ -n "$vault" ]; then
			local note
			note=$(task_note "$task") || true
			if [ -n "$note" ] && [ -e "$note" ]; then
				set_fm "$note" github "$number"
				vault_commit "issue: link $task -> #$number"
			fi
		fi
		;;
	close)
		local number=${1:-} task="" summary=""
		shift || true
		while [ $# -gt 0 ]; do
			case $1 in
			--task) task=${2:-}; shift 2 ;;
			--summary) summary=${2:-}; shift 2 ;;
			*) die "issue close: unknown argument $1" ;;
			esac
		done
		[ -n "$number" ] || die "issue close: missing issue number"
		(cd "$repo" && gh issue close "$number" --comment "Closed via pro-dev.

${summary:-No summary provided.}") || die "gh issue close failed"
		say "closed: $number"
		;;
	check)
		(cd "$repo" && gh issue list --state open --limit 30)
		;;
	*) die "issue: unknown action ${action:-}" ;;
	esac
}

# ---------------------------------------------------------------- log

cmd_log() {
	local role="orchestrator" task="none" message=""
	while [ $# -gt 0 ]; do
		case $1 in
		--role) role=${2:-}; shift 2 ;;
		--task) task=${2:-}; shift 2 ;;
		--message) message=${2:-}; shift 2 ;;
		*) die "log: unknown argument $1" ;;
		esac
	done
	local repo vault
	repo=$(repo_root) || die "not inside a project"
	vault=$(require_vault "$repo")
	set_vault "$vault"
	local dir
	case $role in
	orchestrator) dir="$LOGS_ORCH" ;;
	worker) dir="$LOGS_WORK" ;;
	*) die "log: --role must be orchestrator or worker" ;;
	esac
	local file="$dir/$(date +%Y%m%d-%H%M%S)-$task.md"
	render "$TEMPLATES/log.md" "TASK=$task" "ROLE=$role" \
		"DATE=$(date '+%Y-%m-%d %H:%M')" "MESSAGE=${message}" >"$file"
	vault_commit "log: $role $task"
	say "$file"
}

# ---------------------------------------------------------------- claude

cmd_claude() {
	local repo vault
	repo=$(repo_root) || die "not inside a project (run: prodev init)"
	vault=$(require_vault "$repo")
	PRODEV_MODE=1
	PRODEV_VAULT="$vault"
	export PRODEV_MODE PRODEV_VAULT
	exec claude \
		--settings "$HOME/.claude/prodev/settings.json" \
		--agent pro-dev \
		"$@"
}

# ---------------------------------------------------------------- gui

# The desktop app takes no --settings/--agent flags, so the same pro overlay
# `ccp` loads is merged into the repo's gitignored settings.local.json.
GUI_JQ_STRIP='
def strip_hooks:
	if .hooks then
		.hooks |= (with_entries(.value |= map(
			.hooks |= map(select((.command // "") | test("prodev hook ") | not))
			| select(.hooks | length > 0)))
			| with_entries(select(.value | length > 0)))
		| if .hooks == {} then del(.hooks) else . end
	else . end;
'

gui_is_on() {
	[ -f "$1" ] && jq -e '.agent == "pro-dev" and .env.PRODEV_MODE == "1"' "$1" >/dev/null 2>&1
}

cmd_gui() {
	local action=${1:-status} repo root file backup overlay tmp
	repo=$(repo_root) || die "not inside a project (run: prodev init)"
	root=$(cd "$repo" && main_root 2>/dev/null || printf '%s' "$repo")
	file="$root/.claude/settings.local.json"
	backup="$file.pre-prodev"
	overlay="${PRODEV_OVERLAY:-$HOME/.claude/prodev/settings.json}"

	case $action in
	status)
		if gui_is_on "$file"; then say "gui: on ($file)"; else say "gui: off"; fi
		;;
	on)
		require_vault "$repo" >/dev/null
		[ -f "$overlay" ] || die "pro overlay not deployed: $overlay (run home-manager switch)"
		mkdir -p "$root/.claude"
		if [ -f "$file" ]; then
			jq -e 'type == "object"' "$file" >/dev/null 2>&1 || die "$file is not valid JSON; fix it first"
		fi
		ensure_ignored "$root" ".claude/settings.local.json"
		ensure_ignored "$root" ".claude/settings.local.json.pre-prodev"
		# Only snapshot the pre-prodev state, never an already-merged file.
		if ! gui_is_on "$file"; then
			if [ -f "$file" ]; then cp "$file" "$backup"; else rm -f -- "$backup"; fi
		fi
		tmp=$(mktemp "$root/.claude/.prodev.XXXXXX")
		if [ -f "$file" ]; then cat "$file"; else echo '{}'; fi |
			jq --slurpfile o "$overlay" "$GUI_JQ_STRIP"'
				($o[0]) as $p
				| strip_hooks
				| .agent = $p.agent
				| .effortLevel = $p.effortLevel
				| .env = ((.env // {}) + $p.env)
				| .permissions.allow = (reduce ((.permissions.allow // []) + ($p.permissions.allow // []))[] as $x
					([]; if index($x) then . else . + [$x] end))
				| reduce ($p.hooks | to_entries[]) as $e (.; .hooks[$e.key] = ((.hooks[$e.key] // []) + $e.value))
			' >"$tmp" || die "could not merge settings (left $tmp for inspection)"
		mv "$tmp" "$file"
		say "gui: on ($file)"
		say "next: start a new desktop session on $root (worktree option off, model Opus)"
		;;
	off)
		if ! gui_is_on "$file"; then
			say "gui: off"
			return 0
		fi
		[ -f "$overlay" ] || die "pro overlay not deployed: $overlay"
		local before='{}'
		[ -f "$backup" ] && before=$(cat "$backup")
		tmp=$(mktemp "$root/.claude/.prodev.XXXXXX")
		jq --slurpfile o "$overlay" --argjson b "$before" "$GUI_JQ_STRIP"'
			($o[0]) as $p
			| strip_hooks
			| if .agent == "pro-dev" then
				(if $b.agent then .agent = $b.agent else del(.agent) end) else . end
			| if .effortLevel == $p.effortLevel then
				(if $b.effortLevel then .effortLevel = $b.effortLevel else del(.effortLevel) end) else . end
			| del(.env.PRODEV_MODE)
			| if $b.env.PRODEV_MODE then .env.PRODEV_MODE = $b.env.PRODEV_MODE else . end
			| if .env == {} then del(.env) else . end
			| .permissions.allow = ((.permissions.allow // [])
				- (($p.permissions.allow // []) - ($b.permissions.allow // [])))
			| if .permissions.allow == [] then del(.permissions.allow) else . end
			| if .permissions == {} then del(.permissions) else . end
		' "$file" >"$tmp" || die "could not restore settings (left $tmp for inspection)"
		mv "$tmp" "$file"
		say "gui: off (start a new session for it to take effect)"
		;;
	*) die "gui: unknown action $action" ;;
	esac
}

# ---------------------------------------------------------------- hooks

hook_session_start() {
	in_mode || return 0
	# Workers may inherit the repo's hooks; they do not need the orchestrator pack.
	if is_worker; then return 0; fi
	local repo
	repo=$(repo_root 2>/dev/null) || return 0
	[ -n "$repo" ] || return 0
	cmd_context --max-chars 5000 || return 0
}

hook_post_compact() {
	in_mode || return 0
	local repo vault
	repo=$(repo_root 2>/dev/null) || return 0
	vault=$(resolve_vault "$repo" 2>/dev/null) || return 0
	[ -n "$vault" ] && [ -d "$vault" ] || return 0
	set_vault "$vault"
	printf '\n## Compaction\n\n- compacted at %s\n' "$(date '+%Y-%m-%d %H:%M')" \
		>>"$LOGS_ORCH/$(date +%Y%m%d)-session.md"
}

hook_guard_spawn() {
	in_mode || return 0
	local payload
	payload=$(cat)
	local repo vault
	repo=$(repo_root 2>/dev/null) || return 0
	vault=$(resolve_vault "$repo" 2>/dev/null) || return 0
	[ -n "$vault" ] && [ -d "$vault" ] || return 0
	set_vault "$vault"

	local active
	active=$(lock_count)
	if [ "$active" -ge "$SLOTS_DEFAULT" ]; then
		local ids
		ids=$(find "$LOCKS" -mindepth 1 -maxdepth 1 -type d -exec basename {} \; | paste -sd, -)
		printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s worker slots are already in use (%s). Wait for a report, or finish one task before spawning another."}}\n' \
			"$SLOTS_DEFAULT" "$ids"
	fi
	: "$payload"
}

hook_deny() {
	printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s"}}\n' "$1"
}

hook_guard_bash() {
	in_mode || return 0

	local payload command agent
	payload=$(cat)
	command=$(printf '%s' "$payload" | jq -r '.tool_input.command // empty' 2>/dev/null || true)
	agent=$(printf '%s' "$payload" | jq -r '.agent_type // empty' 2>/dev/null || true)
	[ -n "$command" ] || return 0

	# Match only at a command position (start, or after a shell separator) so a
	# log message or commit body that merely mentions a dangerous string is not
	# blocked.
	local prefix='(^|[;&|]|\$\()[[:space:]]*'

	# Destructive commands stay blocked for every role, workers included.
	if printf '%s' "$command" | grep -Eq "${prefix}(sudo[[:space:]]+)?git[[:space:]]+reset[[:space:]]+--hard"; then
		hook_deny "git reset --hard is forbidden in pro-dev"
		return 0
	fi
	if printf '%s' "$command" | grep -Eq "${prefix}(sudo[[:space:]]+)?git[[:space:]]+clean[[:space:]]+-[a-zA-Z]*f"; then
		hook_deny "git clean -fdx is forbidden in pro-dev"
		return 0
	fi
	if printf '%s' "$command" | grep -Eq "${prefix}(sudo[[:space:]]+)?rm[[:space:]]+(-[a-zA-Z]*([rR][a-zA-Z]*f|f[a-zA-Z]*[rR])|-r[[:space:]]+-f|-f[[:space:]]+-r|--recursive)"; then
		hook_deny "recursive force delete is forbidden in pro-dev"
		return 0
	fi

	# Force-push is forbidden for every role. Checked only when a real push is
	# present, so a commit message or log note mentioning the flags is fine.
	local push_cmd force_flag
	push_cmd="${prefix}(sudo[[:space:]]+)?git([[:space:]]+-C[[:space:]]+[^[:space:]]+)?[[:space:]]+push([[:space:]]|$)"
	force_flag="(^|[[:space:]])(--force(-with-lease)?|-f)([[:space:]=]|$)|[[:space:]]\+[^[:space:]]"
	if printf '%s' "$command" | grep -Eq "$push_cmd" &&
		printf '%s' "$command" | grep -Eq "$force_flag"; then
		hook_deny "force-push is forbidden in pro-dev"
		return 0
	fi

	# Workers may commit and push (see the task's push: policy); the
	# orchestrator delegates both. Headless workers carry PRODEV_WORKER=1
	# because they run as a main thread with no agent_type.
	case $agent in
	pro-worker | pro-worker-deep | pro-worker-lite) return 0 ;;
	esac
	is_worker && return 0

	if printf '%s' "$command" | grep -Eq "${prefix}(sudo[[:space:]]+)?git([[:space:]]+-C[[:space:]]+[^[:space:]]+)?[[:space:]]+push"; then
		hook_deny "the orchestrator does not push; delegate to pro-worker-lite"
		return 0
	fi
	if printf '%s' "$command" | grep -Eq "${prefix}(sudo[[:space:]]+)?git([[:space:]]+-C[[:space:]]+[^[:space:]]+)?[[:space:]]+commit"; then
		hook_deny "the orchestrator does not commit; delegate to pro-worker-lite"
		return 0
	fi
}

# ---------------------------------------------------------------- doctor

cmd_doctor() {
	local rc=0
	check() {
		local label=$1
		shift
		if "$@" >/dev/null 2>&1; then
			say "ok    $label"
		else
			say "FAIL  $label"
			rc=1
		fi
	}
	local repo vault
	repo=$(repo_root 2>/dev/null) || repo=""
	if [ -n "$repo" ]; then
		say "ok    project: $repo"
	else
		say "FAIL  not inside a project (run: prodev init)"
		rc=1
	fi
	if [ -n "$repo" ] && [ -f "$repo/.prodev" ]; then
		say "ok    pointer: $repo/.prodev"
	else
		say "FAIL  missing .prodev"
		rc=1
	fi
	vault=$(resolve_vault "${repo:-.}" 2>/dev/null || true)
	if [ -n "$vault" ] && [ -d "$vault/.git" ]; then
		say "ok    vault: $vault"
	else
		say "FAIL  vault missing or not a git repository: ${vault:-unresolved}"
		rc=1
	fi
	check "git" git --version
	check "gh" gh --version
	if gh auth status >/dev/null 2>&1; then
		say "ok    gh auth"
	else
		say "FAIL  gh auth — run: gh auth login --hostname github.com --git-protocol ssh --scopes repo,read:org,gist"
		rc=1
	fi
	check "jq" jq --version
	check "opencode" opencode --version
	check "claude" claude --version
	[ -d "$HOME/.claude/prodev" ] && say "ok    claude pro overlay" || say "warn  claude pro overlay not deployed"
	if [ -n "$repo" ]; then
		if [ -n "$(check_command "$repo")" ]; then
			say "ok    check: $(check_command "$repo")"
		else
			say "warn  no check= in .prodev (worker branches are not verified by a command)"
		fi
		say "info  $(cmd_gui status)"
	fi
	return "$rc"
}

# ---------------------------------------------------------------- main

command=${1:-help}
shift || true
case $command in
init) cmd_init "$@" ;;
vault) cmd_vault "$@" ;;
status) cmd_status "$@" ;;
context) cmd_context "$@" ;;
gui) cmd_gui "$@" ;;
plan) cmd_plan "$@" ;;
kb) cmd_kb "$@" ;;
task) cmd_task "$@" ;;
dispatch) cmd_dispatch "$@" ;;
merge) cmd_merge "$@" ;;
issue) cmd_issue "$@" ;;
log) cmd_log "$@" ;;
claude) cmd_claude "$@" ;;
doctor) cmd_doctor "$@" ;;
hook)
	hook_action=${1:-}
	shift || true
	case $hook_action in
	session-start) hook_session_start ;;
	post-compact) hook_post_compact ;;
	guard-spawn) hook_guard_spawn ;;
	guard-bash) hook_guard_bash ;;
	*) die "hook: unknown hook $hook_action" ;;
	esac
	;;
version | -v | --version) say "$VERSION" ;;
help | -h | --help) help ;;
*) die "unknown command: $command (try: prodev help)" ;;
esac
