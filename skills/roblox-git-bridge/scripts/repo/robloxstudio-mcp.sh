#!/bin/sh
# Stdio entry for the third-party robloxstudio-mcp server, pinned via roblox-devenv.
# Same pattern as studio-mcp.sh: a stable committed name for MCP clients (.mcp.json).
# stdout is MCP protocol only; devenv noise goes to stderr.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
exec "${ROBLOX_DEVENV_DIR:-$HOME/roblox/roblox-devenv}/bin/robloxstudio-mcp-stdio" "$root" -- "$@"
