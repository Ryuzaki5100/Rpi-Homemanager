# Project facts (shared by the four backrooms-level skills)

Read once per session. The other skills point here instead of repeating these facts.

## Project root

The root is the directory that contains `roblox.json`. Walk up from the current directory:

```sh
ROOT=$PWD; while [ "$ROOT" != / ] && [ ! -f "$ROOT/roblox.json" ]; do ROOT=$(dirname "$ROOT"); done
[ -f "$ROOT/roblox.json" ] && echo "root: $ROOT" || echo "no roblox.json above $PWD"
```

The game name is `game.name` in `roblox.json` (currently "Noclip Protocol"). Never take the game
name from the folder or repo name. Never rename anything to match.

## Lore vault

The vault is gitignored, so it may exist only in the main checkout. Resolve it in this order:
`$NOCLIP_VAULT`, then `<root>/.prodev-vault/noclip-protocol-vault`, then
`<root>/../backrooms/.prodev-vault/noclip-protocol-vault`.

```sh
VAULT=${NOCLIP_VAULT:-$ROOT/.prodev-vault/noclip-protocol-vault}
[ -d "$VAULT" ] || VAULT="$ROOT/../backrooms/.prodev-vault/noclip-protocol-vault"
test -d "$VAULT/60-lore" && echo "vault: $VAULT" || echo "vault not found: set NOCLIP_VAULT"
```

Wikidot (backrooms-wiki.wikidot.com) is the only lore source. Lore lives in `$VAULT/60-lore/`.
Never name or cite any other wiki.

## Tools

`lune`, `stylua`, `selene`, `node` (Node 22, no npm packages), `ffmpeg`, `jq`, and Blender 5.3 at
`/Applications/Blender.app/Contents/MacOS/Blender`. `devenv shell` provides the Luau tools
(`lune`, `stylua`, `selene`, `jq`). Run every project command from `$ROOT`.

## Git rules

- Work on a branch off `main`: `git switch -c <branch> main`. Name it for the level, e.g.
  `art/<slug>`.
- Never push. Never force anything. Never delete branches.
- The user reviews and merges. Stop there.
- Commit only when the user asks.
- Keep `build/`, `.cache/`, `assets/refs/` and `*.rbxl` out of commits. `.blend` files are Git LFS
  (1 GB quota): do not save or stage them casually.

## Evidence classes

Every bible item and every lore-derived config value has one class:

| Class | Needs |
|---|---|
| `canonical` | `cite`: `{note, revision}` or `{ref}` |
| `inferred` | `cite` |
| `reference-supported` | `cite` (the note, or a file under `assets/refs/`) |
| `creative` | `rationale` (a sentence saying why it is a choice) |
| `unspecified` | nothing; leave it out where possible |

`cite.revision` is the note revision from the lore pack (`source.revision`). If the pack reports a
newer revision than the bible or config pins, re-check the claims before editing.

## Sources and publishing

- References are looked at, never copied into an asset.
- Sources: procedural first. Poly Haven (CC0) is the fallback, with provenance in
  `config/assets/catalog.json`. No paid generators.
- Uploading to Roblox publishes to the user's account. Always ask the user first.
