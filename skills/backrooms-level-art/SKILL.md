---
name: backrooms-level-art
description: Use when making realistic Blender materials, props, scenes or renders for a Backrooms level, baking PBR textures, building a look-target render, or critiquing a render against lore references. Produces build/art/<slug>/ textures, previews and renders.
---

# backrooms-level-art

Track B: the Level Bible becomes baked materials, props, and a Cycles look-target render of the
game's own generated geometry. Shared facts are in `../backrooms-level-bible/project.md`. Hard
Blender rules are in `blender-rules.md`. Read it before any Blender step. Run flags and RESULT
keys are in `run-level.md`.

## Core rules

0. Any look change (render or in-engine) runs the `visual-look-loop` skill until the measured
   ratios match the references.

1. Generator scripts are the source of truth. MCP builds and inspects; headless exports and saves.
2. 1 Blender unit = 1 stud. Props pivot at floor centre.
3. Every render starts from a plan export of the real generator (Stage 1), or from a stand-in
   plan (see Stand-in below).
4. Try bible values with `--override`. Do not edit the bible during a critique round.
5. Bake output goes to `build/art/<slug>/`, never to `assets/textures/`.

## Files & routing

| When you need to… | Read | Purpose |
|---|---|---|
| Follow the Blender hard rules | `blender-rules.md` | Rules from `docs/BLENDER.md` |
| Run `run_level` and read RESULT | `run-level.md` | Flags, stages, RESULT keys |
| Make a new prop | `new-prop.md` | Stage 4 steps, module, catalog |
| Copy a finished prop | `assets/blender/l0/l0_prop_trash_bin_a.py` | Prop pattern (in repo) |
| Know what the libraries do | `docs/BLENDER.md` "Art pipeline libraries" | `matlib`, `bake`, `props`, `stage`, `render` |

## Stage 1: plan

```sh
lune run scripts/level.luau plan-export <slug> --seed 1
```

Writes `build/plans/<slug>/1.json`. To render a tuned variant, add `--fields '<json>'` and/or
`--experience '<json>'` (see `backrooms-level-feel`).

GATE: stop unless `build/plans/<slug>/1.json` exists. If the level declares fields, the plan has a
top-level `fields` object.

Sound: every floor material you make or change needs a matching footstep surface in the bible's
`sound.footsteps`. A new wet or worn variant is a new surface. Hand that to
`../realistic-sfx/SKILL.md` in the same branch, so the floor never ships silent or with the
wrong sound.

## Stage 2: bake and render

```sh
BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
$BLENDER -b --factory-startup --python assets/blender/run_level.py -- <slug> --stage all --res 960x540 --samples 64
$BLENDER -b --factory-startup --python assets/blender/run_level.py -- <slug> --stage all --res 1920x1080 --samples 128
```

The first line is for iteration; the second is the final. While you iterate on materials, use
`--stage render` after an `--override`: it re-bakes only the materials whose definition changed.
`--stage all` forces a full bake. Outputs: `build/art/<slug>/textures/`, `previews/`, `renders/`.

Read the RESULT line (keys in `run-level.md`). If `unplaced` is not empty, an object's `module` in
the bible is missing or wrong: fix it and run again before you judge the render.

GATE: stop unless the `RESULT run_level` line printed, `unplaced` is empty, and the first camera's
PNG exists under `build/art/<slug>/renders/`.

## Stand-in: a level with no layout strategy yet

When the typology has no strategy (see `backrooms-new-level` step 0), test materials, light and
props on another level's plan:

```sh
$BLENDER -b --factory-startup --python assets/blender/run_level.py -- <slug> --stand-in level-0 --stage all --res 1920x1080 --samples 128
```

The plan is `build/plans/<stand-in>/<seed>.json`; run `plan-export` for that level first. The run
prints `WARNING: architecture is a stand-in`, and RESULT has `stand_in` set. Rules:

1. Tell the user plainly that the architecture shown is borrowed from the stand-in level.
2. In the critique, do NOT score `proportion`. Score the other five axes. Pass = no zero and a
   total of 8 or more out of 10.
3. A stand-in pass means "materials, light and props are ready". It never means "the level is
   done".

## Stage 3: critique (at most 3 rounds)

1. Read the first camera's render, `build/art/<slug>/renders/<camera id>-seed1.png`, beside the
   reference sheet (`.cache/art/<slug>/sheet-1.jpg`, and the other pages if needed).
2. Score 0 to 2 each on: palette, material scale, wear, light colour and falloff, proportion,
   feeling. Total is out of 12. On a stand-in, leave out proportion (see Stand-in).
3. Write `.cache/art/<slug>/review-<n>.md` with the scores and the change each score calls for.
4. Change values with `--override '<json>'`, re-render at iteration size, and go back to step 1.
5. Pass when no score is 0 and the total is 9 or more of 12 (8 or more of 10 on a stand-in). Then
   write the values into `config/art/<slug>/bible.json`, and run
   `lune run tools/art/BibleCheckCli <slug>`.

GATE: stop unless the last review passes. After round 3 without a pass, stop and show the user
the reviews.

Before round 1, read `lessons.md` (lessons from Level 0: light, materials, exposure, props).

## Stage 4: new prop

Follow `new-prop.md` for one quick prop that a bible object needs for a render. For a batch of
props, or props that must be realistic and detailed up close, use the `backrooms-prop-studio`
skill instead. The bible object must
name the module in `objects[].module`; without it the object is never placed in a render. A prop
needs no catalog entry to appear in renders, only to ship.

GATE: stop unless `tests/run.luau` passes.

## Stage 5: smoke

```sh
$BLENDER -b --factory-startup --python assets/blender/tests/smoke.py
```

GATE: stop unless it exits 0 and prints `RESULT smoke {...}`.

## Stage 6: ship (ask the user first)

Uploading publishes to the user's Roblox account. Ask, and wait for a yes.

1. Headless export of a module (writes the FBX to `assets/exports/`, which is gitignored):
   `$BLENDER -b --factory-startup --python assets/blender/l0/<module_id>.py`. This run also saves
   the module's `.blend` (LFS). Do not stage it unless the user asks.
2. Upload. Needs `ROBLOX_API_KEY` and either `ROBLOX_CREATOR_USER_ID` or `ROBLOX_CREATOR_GROUP_ID`:
   `lune run tools/UploadAssetsCli`. It uploads FBX models with status `modelled` and writes
   `config/assets/bindings.json`.
3. Prop texture maps upload with `lune run tools/art/UploadPropTexturesCli <slug>`, and each prop
   then needs a Studio template. The full prop flow (realism, textures, upload, templates) is the
   `backrooms-prop-studio` skill: use it for any prop work beyond one quick prop.
4. Run `lune run tests/run.luau`.

GATE: stop unless the user said yes and `tests/run.luau` passes after the upload.
