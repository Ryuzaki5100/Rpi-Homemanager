# robloxstudio-mcp (second Studio MCP, pinned through roblox-devenv)

Roblox's built-in Studio MCP (`roblox-studio-mcp`, `scripts/repo/studio-mcp.sh`) stays the default.
Add the third-party `@chrrxs/robloxstudio-mcp` beside it when a project needs: opening and closing
Studio windows (local file, published place, old revision), solo and multi-client playtests with
confirmed teardown, Luau evaluated in the live server or a given client, per-peer runtime logs,
non-pausing breakpoints, profiler and memory captures.

It is never installed from `@latest`. The pin is an npm lockfile in the reusable devenv module repo
`~/roblox/roblox-devenv` (`pins/robloxstudio-mcp/<edition>/`); see its README.

## Adopt in a repository (3 steps)

1. `devenv.yaml`:

   ```yaml
   inputs:
     roblox-devenv:
       url: path:/Users/ryuzaki/roblox/roblox-devenv
       flake: false
   imports:
     - roblox-devenv/modules/robloxstudio-mcp.nix
   ```

2. `devenv.nix`: `roblox.mcp.robloxstudio.enable = true;` (`edition = "inspector";` for read-only).
3. Copy `scripts/repo/robloxstudio-mcp.sh` to the repo's `scripts/`, add
   `"robloxstudio": { "command": "scripts/robloxstudio-mcp.sh" }` to `.mcp.json`, run
   `robloxstudio-mcp-plugin` inside `devenv shell`, then fully restart Studio.

Commit `devenv.lock`. Check with `robloxstudio-mcp-status`.

## Update

1. `robloxstudio-mcp-update [version|latest]` (refuses with uncommitted pins; prints old → new and
   the compare URL). Read the changelog.
2. Commit the lockfile in `roblox-devenv`.
3. In each game repo: `devenv update roblox-devenv`, commit `devenv.lock`.
4. `robloxstudio-mcp-plugin`, then restart Studio.

## Rules

- Ask the user before the first install in a project and before every update: it is third-party code
  and its plugin can edit places.
- Never give it `ROBLOX_OPEN_CLOUD_API_KEY`; its monetisation and experience-settings tools stay
  unusable on purpose. It does not read `ROBLOX_API_KEY`.
- Only one server owns the Studio port (58741); a newer version waits until the older one exits.
- stdout is MCP protocol only: the launcher sends devenv shell noise to stderr (fd 3 trick).
- Rojo rules are unchanged: script edits go through files, never through Studio-side edits.
