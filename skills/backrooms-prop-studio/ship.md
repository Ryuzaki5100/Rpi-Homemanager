# Ship: record, upload, Studio templates

Sections 1 and 2 are always done. Sections 3 to 5 happen only after the user says yes to the
upload in chat, for this batch.

## 1. Catalogue entry

Add one object per prop to the `modules` array of `config/assets/catalog.json`. Copy an existing
prop entry and change every field:

```json
{
  "id": "l0_prop_filing_cabinet_a",
  "kit": "l0",
  "slot": "fixture",
  "status": "modelled",
  "source": "assets/blender/l0/l0_prop_filing_cabinet_a.py",
  "blend": "assets/blender/l0/l0_prop_filing_cabinet_a.blend",
  "dims": [1.6, 4.44, 2.095],
  "pivot": "floor_centre",
  "sockets": [],
  "materials": [
    { "slot": "cabinet", "material": "l0.paint_cream" },
    { "slot": "trim", "material": "l0.plastic_black" },
    { "slot": "pull", "material": "l0.fixture_metal" }
  ],
  "tris": 820,
  "collision": "box",
  "provenance": { "class": "creative", "ref": "<why this object, who asked, how it was made>" }
}
```

- `dims` are `[x width, height, depth]` in studs, from the RESULT line of a non-bake run
  (Blender's Z is the height). `tris` from the same line.
- `pivot`: `floor_centre`, `back_centre` or `back_foot`.
- `collision`: `box` for boxy objects; `hull` for curved or open ones a player can walk round
  (toilet, basin, tub, bucket, extinguisher); `none` for flat wall objects nobody can touch.
- `status` stays `"modelled"` until the upload tool changes it. Do not add a `bindings.json`
  entry by hand.

## 2. Bible object, generated config, checks

Add the object to `objects[]` in `config/art/<slug>/bible.json`:

```json
{
  "id": "filing_cabinet",
  "name": "Four-drawer steel filing cabinet",
  "dims": [1.6, 4.4, 2.1],
  "material": "l0.paint_cream",
  "rarity": 0.001,
  "evidence": "creative",
  "rationale": "<the user's own words asking for it, with the date>; generic unbranded period object, not Wikidot canon",
  "module": "l0_prop_filing_cabinet_a"
}
```

A prop the Wikidot page names uses `canonical` or `inferred` with `cite: {note, revision}`
instead of a rationale. `module` must equal the script's `MODULE_ID`, or renders never place it.

Then:

```sh
lune run scripts/gen-config.luau
lune run scripts/gen-config.luau --check
lune run tools/art/BibleCheckCli <slug>
lune run tests/run.luau
selene src && stylua --check src
```

`gen-config` rewrites `src/config/assets/Catalog.luau`; commit it with the catalogue. Add a short
paragraph to `docs/BLENDER.md` (the round, the props, anything a later artist must know).

Files that are never committed: `assets/exports/*.fbx`, everything under `build/`, `.blend` files
unless the user asks (Git LFS quota).

## 3. Upload (after a yes)

Ask with the facts: "N meshes (X MB) and M texture images (Y MB), published to your Roblox
account." Count the files in `assets/exports/` and `build/art/<slug>/props/textures/` for the
batch. Wait for a yes. Then:

```sh
lune run tools/UploadAssetsCli                  # meshes: every catalogue module with status "modelled" and an FBX
lune run tools/art/UploadPropTexturesCli <slug> # maps listed in config/art/<slug>/prop-textures.json
lune run scripts/gen-config.luau
```

- Both tools need `ROBLOX_API_KEY` and `ROBLOX_CREATOR_USER_ID` (or `ROBLOX_CREATOR_GROUP_ID`) in
  the environment. If they are missing, tell the user; never ask them to paste a key into chat.
- **`UploadAssetsCli` has no dry run and no help flag. Any invocation uploads.** Do not run it to
  "see what it does".
- Both skip files whose hash has not changed, so a re-run is safe and existing props are not
  uploaded twice.
- The meshes take a few minutes; run the command in the background and wait for it.
- Results: mesh ids in `config/assets/bindings.json`, the catalogue status flips to `uploaded`,
  texture ids in `config/art/<slug>/prop-texture-assets.json`. Check the counts match the batch,
  then commit these with the regenerated `Catalog.luau`.
- If the worktree that baked the props is not the one you upload from, copy the FBX files and
  maps across first; both folders are gitignored.

## 4. Studio templates

The game clones each prop from a MeshPart template named by module id under
`ServerStorage.Assets.Props`, carrying a SurfaceAppearance. SurfaceAppearance maps can only be
set in Studio Edit mode, so this step is done through the Studio MCP.

Before touching Studio, follow the project's `docs/RUNBOOK.md`: find the session with
`list_roblox_studios` (match by the `file` field, never the window title), confirm Edit mode with
`get_studio_state`, and confirm `ServerScriptService.NoclipBoot` exists. If Studio is in Play and
the user may be the one playing, ask before stopping it.

For each prop, in one `execute_luau` call on the Edit DataModel (batch all props, `task.wait()`
between them):

1. Skip it if `ServerStorage.Assets.Props` already has a child with that name.
2. Load the uploaded model: `game:GetObjects("rbxassetid://" .. bindingAssetId)`. The binding id
   is a **Model** asset. `AssetService:CreateMeshPartAsync` on that id fails with "Failed to load
   mesh asset": the mesh has a different id inside the model.
3. Take the MeshPart out of the loaded model, destroy the rest.
4. Set `Name` = module id, `Anchored = true`, `Material = SmoothPlastic`, `Color = white`.
5. Set `PivotOffset`. An uploaded prop arrives with its front on Roblox +Z, so the offset includes
   a half turn about Y, with the position for the catalogue pivot (`s` is the part's Size):
   - `floor_centre`: `CFrame.new(0, -s.Y/2, 0) * CFrame.Angles(0, math.pi, 0)`
   - `back_foot`: `CFrame.new(0, -s.Y/2, -s.Z/2) * CFrame.Angles(0, math.pi, 0)`
   - `back_centre`: `CFrame.new(0, 0, -s.Z/2) * CFrame.Angles(0, math.pi, 0)`
6. Set attributes `noclipModule` = module id and `noclipFrontFixed` = true.
7. Add a `SurfaceAppearance` with `ColorMap`, `NormalMap`, `RoughnessMap` and, when the prop has
   one, `MetalnessMap`, each `"rbxassetid://" .. id` from `prop-texture-assets.json`.
8. Parent it to `ServerStorage.Assets.Props`.

Return each part's size from the call and compare with the catalogue dims. A mismatch over 1% means
the wrong asset or a stale export.

## 5. Verify, save, commit

1. Build a temporary lineup in `workspace` (clones of the new templates on a plain floor with a
   few PointLights), take a `screen_capture`, and look at it. Textures stream in: if props are
   white, wait a few seconds and capture again. White after 30 seconds usually means the images
   are still in moderation; say so and check again later rather than calling it done.
2. Delete the lineup. Nothing temporary may be saved into the place.
3. `save_place`. It writes the tracked place file for a local place. Check the item count of the
   saved file went up and nothing was lost
   (`git show HEAD:place/<file> | grep -c '<Item class='` against the working copy).
4. Commit the place. Send the capture to the user.
5. Run `lune run tests/run.luau` once more on the committed state. A suite run that overlaps the
   upload fails the catalogue test spuriously; run it after `gen-config`, not during.

Still not checked after this, and to be said in the report: the prop's facing and collision when
the generator places it, and how it looks under the level's own lighting. Those are checked in
Studio Play once a scenario or composition uses the prop.
