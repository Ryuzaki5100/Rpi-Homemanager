#!/usr/bin/env bash
# Moves the dotfiles to the newest PaperDesk, but only once GitHub has built it,
# so that it is downloaded and never compiled here.
set -euo pipefail

DOTFILES="$HOME/dotfiles"
URL="https://ryuzaki5100.github.io/PaperDesk"

old=$(mktemp)
cp "$DOTFILES/flake.lock" "$old"
back() { cp "$old" "$DOTFILES/flake.lock"; }
trap 'back; rm -f "$old"' ERR INT

nix flake update paperdesk --flake "$DOTFILES"
system=$(nix eval --impure --raw --expr builtins.currentSystem)
path=$(nix eval --raw --inputs-from "$DOTFILES" "paperdesk#packages.$system.default.outPath")
hash=$(basename "$path" | cut -c1-32)

if [ ! -e "$path" ] && ! curl -sf -o /dev/null "$URL/$hash.narinfo"; then
  back
  rm -f "$old"
  echo "GitHub has not finished building the newest PaperDesk. Nothing was changed; try again in a few minutes."
  exit 1
fi
rm -f "$old"
trap - ERR INT

home-manager switch --impure --flake "$DOTFILES#$(whoami)"
echo "A desktop that is running keeps its old version until: desk stop"
