{ pkgs, ... }:

# Roblox game development on macOS.
#
# Roblox Studio is deliberately *not* packaged here: it installs and updates
# itself from Roblox's own installer at a fixed path, and its bundled MCP server
# lives inside the .app. Everything on our side of that boundary is pinned by
# nixpkgs instead: the Luau toolchain, the Studio MCP registration, and the
# language server OpenCode drives.
let
  studioMacOS = "/Applications/RobloxStudio.app/Contents/MacOS";

  # luau-lsp takes --sourcemap/--definitions only when the files exist; passing
  # a missing path makes it fail at startup. The wrapper keeps one global LSP
  # entry valid across repos that have not been scaffolded (or synced) yet.
  luauLsp = pkgs.writeShellScriptBin "luau-lsp-roblox" ''
    args=()
    [ -f sourcemap.json ] && args+=("--sourcemap=sourcemap.json")
    [ -f globalTypes.d.luau ] && args+=("--definitions=globalTypes.d.luau")
    exec ${pkgs.luau-lsp}/bin/luau-lsp lsp "''${args[@]}"
  '';

  # Stable command name for the Studio MCP server, so project-level OpenCode
  # configs can reference `roblox-studio-mcp` instead of hardcoding an absolute
  # .app path. Repos also provide this name through their own devenv.
  studioMcp = pkgs.writeShellScriptBin "roblox-studio-mcp" ''
    if [ -x "${studioMacOS}/StudioMCP" ]; then
      exec "${studioMacOS}/StudioMCP"
    fi
    if [ -n "''${LOCALAPPDATA:-}" ] && [ -f "$LOCALAPPDATA/Roblox/mcp.bat" ]; then
      exec cmd.exe /c "$LOCALAPPDATA/Roblox/mcp.bat"
    fi
    echo "roblox-studio-mcp: Roblox Studio MCP server not found; is Roblox Studio installed?" >&2
    exit 1
  '';
in {
  home.packages = with pkgs; [
    rojo # filesystem <-> Studio project mapping, serve/build/upload
    selene # Luau linter
    stylua # Luau formatter
    luau-lsp # language server (registered with OpenCode below)
    luau # interpreter for one-off checks
    lune # Luau scripting / test runner
    luauLsp
    studioMcp

    # wally is intentionally absent: nixpkgs marks it badPlatforms on
    # aarch64-darwin. If a project needs Luau packages, pin wally's prebuilt
    # darwin release in that project's devenv instead of forcing it here.
  ];

  programs.opencode.settings = {
    lsp.luau-lsp = {
      command = [ "luau-lsp-roblox" ];
      extensions = [ ".luau" ".lua" ];
    };
  };

  # Open Cloud key for asset uploads and publish. The secret stays in the
  # macOS Keychain; only the lookup is in the Nix store.
  programs.fish.shellInit = ''
    set -gx ROBLOX_API_KEY (security find-generic-password -s ROBLOX_API_KEY -w 2>/dev/null)
    set -gx ROBLOX_CREATOR_USER_ID 169894418
  '';

  home.file.".zshenv".text = ''
    export ROBLOX_API_KEY="$(security find-generic-password -s ROBLOX_API_KEY -w 2>/dev/null)"
    export ROBLOX_CREATOR_USER_ID=169894418
  '';
}
