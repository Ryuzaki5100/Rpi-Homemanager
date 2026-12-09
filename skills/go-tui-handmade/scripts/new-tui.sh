#!/usr/bin/env bash
# Scaffold a handmade Go TUI from templates/project.
#
#   bash new-tui.sh <target-dir> [module-path]
#
# Copies the skeleton, substitutes the module path, and builds it when a Go toolchain is
# available. Fails loudly: a broken template must not survive to the first feature commit.
set -euo pipefail

usage() {
    echo "usage: $0 <target-dir> [module-path]" >&2
    echo "       module-path defaults to example.com/$(basename "${1:-mytui}")" >&2
    exit 2
}

[ $# -ge 1 ] || usage

target=$1
module=${2:-"example.com/$(basename "$target")"}
src=$(cd "$(dirname "${BASH_SOURCE[0]}")/../templates/project" && pwd)

if [ -e "$target" ] && [ -n "$(ls -A "$target" 2>/dev/null || true)" ]; then
    echo "error: $target exists and is not empty" >&2
    exit 1
fi

echo "scaffolding $module into $target"
mkdir -p "$target"
# -a keeps the tree; the trailing /. copies contents, not the directory itself.
cp -a "$src/." "$target/"

# go.mod.txt -> go.mod, with the module path substituted everywhere Go source can mention it.
mv "$target/go.mod.txt" "$target/go.mod"
# perl -pi is portable between GNU and BSD, unlike sed -i. The replacement goes through the
# environment so a module path containing "/" or "&" can't break the substitution.
find "$target" -type f \( -name '*.go' -o -name 'go.mod' -o -name '*.md' \) -print0 |
    MODULE="$module" xargs -0 perl -pi -e 's/__MODULE__/$ENV{MODULE}/g'

if ! command -v go >/dev/null 2>&1; then
    echo
    echo "go not found: skipped build verification."
    echo "next: cd $target && go mod tidy && go build ./... && go run ."
    exit 0
fi

echo "resolving dependencies"
(cd "$target" && go mod tidy)

echo "building"
if ! (cd "$target" && go build ./...); then
    echo "error: the scaffold does not build. The template is broken; fix it before using it." >&2
    exit 1
fi

echo "vetting"
(cd "$target" && go vet ./...) || echo "warning: go vet reported issues" >&2

echo
echo "done: $target"
echo "run: cd $target && go run ."
