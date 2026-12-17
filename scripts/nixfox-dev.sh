#!/usr/bin/env bash
# NIXFOX dev loop + headless smoke tests, isolated from the real profile
# (~/.config/firefox) and from the user's running Firefox.
#
#   nixfox-dev.sh dev    build from the working tree, relaunch a separate
#                        -no-remote instance on $XDG_CACHE_HOME/nixfox-dev/profile
#   nixfox-dev.sh test   assemble a fresh temp profile, run firefox/tests headless
#   nixfox-dev.sh stop   stop the dev instance (tracked PID only)
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/nixfox-dev"
HM_ATTR="${NIXFOX_HM_ATTR:-ryuzaki-aarch64-darwin}"
PIDFILE="$CACHE/firefox.pid"

build() {
  cd "$REPO"
  # Flakes only see tracked files; make new ones visible without staging content.
  git add -N firefox/tests scripts/nixfox-dev.sh 2>/dev/null || true
  local out
  out="$(nix build --no-link --print-out-paths \
    ".#homeConfigurations.$HM_ATTR.activationPackage" \
    ".#homeConfigurations.$HM_ATTR.config.programs.firefox.finalPackage")"
  ACT="$(sed -n 1p <<<"$out")"
  FFPKG="$(sed -n 2p <<<"$out")"
  PROFILE_SRC="$ACT/home-files/.config/firefox/Profiles/nixfox"
  case "$(uname -s)" in
    Darwin) FFBIN="$(echo "$FFPKG"/Applications/*.app/Contents/MacOS/firefox)" ;;
    *) FFBIN="$FFPKG/bin/firefox-esr"; [ -x "$FFBIN" ] || FFBIN="$FFPKG/bin/firefox" ;;
  esac
  # Real nixfox-tile helper (baked into the nixfox-ctl wrapper); tests only run `status`.
  TILE_REAL="$(grep -o '/nix/store/[^ "'"'"'}]*nixfox-tile[^ "'"'"'}]*/bin/nixfox-tile' "$ACT/home-path/bin/nixfox-ctl" 2>/dev/null | head -1 || true)"
  [ -d "$PROFILE_SRC" ] || { echo "no nixfox profile in $ACT" >&2; exit 1; }
  [ -x "$FFBIN" ] || { echo "firefox binary not found: $FFBIN" >&2; exit 1; }
}

assemble() { # $1 = destination dir (recreated)
  local dst="$1"
  case "$dst" in "$HOME/.config/firefox"*) echo "refusing real profile path" >&2; exit 1 ;; esac
  rm -rf "$dst"; mkdir -p "$(dirname "$dst")"
  cp -RL "$PROFILE_SRC" "$dst"
  chmod -R u+w "$dst"
}

stop_dev() {
  [ -f "$PIDFILE" ] || return 0
  local pid; pid="$(cat "$PIDFILE")"
  # Only kill the PID we launched, and only if it is still our dev firefox.
  if [ -n "$pid" ] && ps -p "$pid" -o command= 2>/dev/null | grep -q "nixfox-dev/profile"; then
    kill "$pid" 2>/dev/null || true
    for _ in $(seq 1 50); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
    kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null || true
  fi
  rm -f "$PIDFILE"
}

cmd_dev() {
  mkdir -p "$CACHE"
  build
  stop_dev
  assemble "$CACHE/profile"
  "$FFBIN" -profile "$CACHE/profile" -no-remote >"$CACHE/firefox.log" 2>&1 &
  echo $! >"$PIDFILE"
  echo "nixfox-dev: started pid $(cat "$PIDFILE") (profile $CACHE/profile, log $CACHE/firefox.log)"
}

cmd_test() {
  build
  local tmp; tmp="$(mktemp -d "${TMPDIR:-/tmp}/nixfox-test.XXXXXX")"
  trap "rm -rf '$tmp'" EXIT
  assemble "$tmp/profile"
  cd "$REPO/firefox/tests"
  NIXFOX_TILE_REAL="${TILE_REAL:-}" NIXFOX_FIREFOX_BIN="$FFBIN" NIXFOX_PROFILE="$tmp/profile" \
    nix shell --impure --expr \
      'with import (builtins.getFlake "nixpkgs") {}; symlinkJoin { name = "nixfox-test-env"; paths = [ geckodriver ffmpeg (python3.withPackages (p: [ p.selenium p.pytest p.pillow ])) ]; }' \
      --command python3 -m pytest -v -p no:cacheprovider "$@"
}

case "${1:-}" in
  dev) cmd_dev ;;
  test) shift; cmd_test "$@" ;;
  stop) stop_dev ;;
  *) echo "usage: $0 dev|test|stop" >&2; exit 2 ;;
esac
