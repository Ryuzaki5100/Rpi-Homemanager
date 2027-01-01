{ writeShellScriptBin }:

# Opens the version that is already here at once; a newer one is fetched behind it, for the next time.
writeShellScriptBin "nixvim-editor" ''
  now="''${XDG_CACHE_HOME:-$HOME/.cache}/nixvim-editor"
  if [ -x "$now/bin/nvim" ]; then
    (nix build github:Ryuzaki5100/nixvim --refresh --out-link "$now" >/dev/null 2>&1 </dev/null &)
  else
    mkdir -p "$(dirname "$now")"
    nix build github:Ryuzaki5100/nixvim --refresh --out-link "$now" || exit 1
  fi
  exec "$now/bin/nvim" "$@"
''
