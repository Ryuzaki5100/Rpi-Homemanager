# Noclip Protocol conventions (verify against the repo each time)

The repo is `~/roblox/backrooms`. Its own files win over this summary:
`AGENTS.md`, `docs/art/framework.md`, `assets/blender/lib/kit.py`, `config/scale.json`.

## Identity and lore

- The game is **Noclip Protocol** (from `roblox.json`); never infer it from the repo name.
- Lore comes from Wikidot only. Run the lore pack before any level work:
  `node .prodev-vault/noclip-protocol-vault/tools/wikidot/lore-pack.mjs <slug> --links`. The vault may
  live at `~/roblox/noclip-protocol-vault/`; check.
- The hub is the **Limen Research Institute** Laboratory (original, non-Wikidot). Its terminal UI uses
  "Sodium" amber phosphor `#E9D27A` on `#070A0C`. See `~/roblox/noclip-protocol-laboratory-plan.md`.

## Scale and axes

- **1 Blender unit = 1 stud.** Real-world conversion is 1 stud ≈ 0.28 m (Roblox's documented unit;
  confirm before relying on it).
- Calibration objects:
  - `assets/blender/l0/l0_door_double_a.py`, an 8-stud clear door;
  - an R15 proxy, about 5.2 studs tall.
- `config/scale.json` gives:
  - cell 16;
  - chunk 18 cells;
  - block 6;
  - wall thickness 1;
  - ceiling heights 10 / 12 / 14;
  - pillar 5.
- Blender is Z-up. The FBX exports Y-up / −Z forward, so Blender (x, y, z) becomes Roblox (x, z, −y).
  Catalog dims are `[x, height, depth]` in Roblox order.
- FBX export uses `global_scale=0.01`: Studio reads FBX as centimetres.
- Default pivot is the floor centre. For wall-mounted assets it is back-centre on the wall plane; for
  ceiling-mounted assets, top-centre on the ceiling plane.

## Pipeline (docs/art/framework.md §5)

- Generator Python scripts are the source of truth: one module per asset, `<level>_<name>_<variant>`.
  The `.blend` is a cache.
- Helpers: `assets/blender/lib/kit.py`, `props.py`, `matlib.py` (procedural materials), `bake.py`
  (aligned map sets), `render.py` (the Cycles look target), `stage.py` (rebuilds the game's own
  layout).
- Asset sources: procedural first, then Poly Haven CC0. No paid generators unless the user agrees.
- Baked textures go to `build/art/<slug>/`. Reviews go to `.cache/art/<slug>/review-<n>.md`.
- Critique rubric: palette, material scale, wear, light colour and falloff, proportion, feeling, each
  0–2. A pass is no zero and at least 9 out of 12. At most 3 rounds.
- Upload with `tools/UploadAssets.luau`, which handles FBX only and **asks the user first**. Texture
  maps reach MaterialVariants by hand today (a known gap).
- Never save Studio-only changes, never commit or push, and never upload without asking.

## Roblox limits (sources)

| Limit | Value | Source |
|---|---|---|
| Triangles per mesh | 20,000; Studio auto-decimates above it | https://create.roblox.com/docs/en-us/onboarding/artists |
| SurfaceAppearance maps | Albedo (sRGB), Normal, Roughness, Metalness; plus an Emissive mask in newer versions | https://create.roblox.com/docs/art/modeling/texture-specifications |
| Normal maps | OpenGL tangent-space only | same |
| Texture size | 1024² documented ceiling (the page also mentions 4096). Budget guidance: 512² for ~10-stud objects, 1024² for ~20-stud, 256² for non-albedo maps | same |
| Meshes and PBR | Four PBR maps per SurfaceAppearance; MaterialVariant for tiling physical materials | https://create.roblox.com/docs/parts/meshes |
| Glass | Roblox Glass ignores SurfaceAppearance; use a Glass part plus Transparency and a decal for dust | [A] check it in Studio |

## Default budgets (unless the dossier sets its own)

| Class | Tris (target / max) |
|---|---|
| Architectural module | 600 / 2,000 |
| Repeating fixture | 400 / 900 |
| Prop | 800–2,500 / 4,500 |
| Hero interactive | 9,000 / 15,000 |
| Machine segment instanced many times | 3,500 / 6,000, plus a mobile LOD |

- Small props: `CastShadow`, `CanCollide`, `CanQuery` and `CanTouch` all false. Collision is a Box or
  invisible Parts.
- Use clones (instances) of one MeshPart for every repeated asset.
