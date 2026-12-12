# run_level: flags, stages, RESULT keys

Source: the header of `assets/blender/run_level.py`. Run headless from the repo root:

```sh
BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
$BLENDER -b --factory-startup --python assets/blender/run_level.py -- <slug> [options]
```

## Options

| Option | Meaning |
|---|---|
| `--stage bake\|render\|all` | Default `all`. See the stage table below. |
| `--res WxH`, `--samples N` | Render size and samples (iteration 960x540, 64; final 1920x1080, 128). |
| `--size N` | Texture size in pixels. |
| `--seed N` | Plan seed (default 1). |
| `--plan <path>` | Use this plan file instead of `build/plans/<slug>/<seed>.json`. |
| `--override '<json>'` | Deep-merge a JSON object into the bible for this run. The file is not written. |
| `--shots id,id` | Render only these bible cameras. |
| `--grade` | Found-footage grade. |
| `--stand-in <slug>` | Use another level's plan (see Stand-in in `SKILL.md`). |

## Stages

| Stage | Bakes | Renders | Notes |
|---|---|---|---|
| `all` (default) | every material (full bake) | yes | Use for a clean bake. |
| `render` | only materials whose definition changed (hash of builder, params, palette, wear, studs per tile, size and the library sources) | yes | Safe with `--override`: a changed material re-bakes. Missing bakes also re-bake. |
| `bake` | every material | no | Bake only. |

A plan must exist first: `lune run scripts/level.luau plan-export <slug> --seed 1`. A missing plan
stops the run with the command to make it.

## RESULT keys

The run prints one `RESULT run_level {...}` line. Read these:

- `ev`: the one exposure for the whole level (solved on the first bible camera, reused for every
  shot).
- `material_map`: surface to material ids with part counts. Check that each surface got the
  materials you wrote.
- `placements`: each scenario placement (object, anchor, position, lit count, depth).
- `unplaced`: objects with no builder. Not empty means an object's `module` is missing or wrong;
  fix the bible before you judge the render. A WARNING line is printed for each.
- `stand_in`: the stand-in slug, or null.
- `rebaked`: the materials baked in this run.
- Each shot record has `luminance`, for the exposure check.
