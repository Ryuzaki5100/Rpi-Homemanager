# Level Bible: section guide

Worked example, complete and linted: `config/art/level-0/bible.json`. Copy its shape. Schema:
`config/art/bible.schema.json`. Units: studs (see Scale below). Ceiling height in this project is
12 studs.

Every item has `evidence`, and `cite` or `rationale` as set out in `project.md`.

## Scale

- Convert metres to studs by dividing by 0.225 (2.7 m is 12 studs). Use the value from the
  Level 0 bible; the repo has no separate metres-per-stud constant.
- With no known object in the photo, use the project constants: 1 stud is about 0.225 m, a door
  is about 9 studs tall, the ceiling is 12 studs, a parking bay is about 11 x 21 studs. Mark the
  value `inferred` with a `cite` to the note, and say in the `statement` that it is a constant.
- Never guess a scale and mark it `canonical`.

## typology

What the level imitates in the real world.

- `value`: the real building type. Use a typology name from `docs/art/framework.md` section 6 where
  one fits (e.g. `open-plate`). A level with two layers gets the type of its dominant, signature
  space here; model that space first.
- `era`: the period and place, e.g. "1970s-1990s North American office and retail back rooms".
- `references`: short phrases naming real fittings or spaces the level copies.
- `evidence`, plus `cite` (note and revision).

## norms

What repeats. Each norm is one statement and, where possible, one number.

- `id`, `statement`, `evidence`, `cite`.
- `param` when the norm has a number: `{name, value, unit}`, unit `studs`. Example:
  `ceilingHeight` 12 studs.
- Write norms the generator can honour: bay size, ceiling height, fixture rhythm, how spaces join.
- Do not write norms the lore does not state. Mark them `creative` with a `rationale` if you must.
- A secondary layer or a second sector is a norm too: `statement` says what it is, and its
  `evidence` and `cite` point at the note or the reference that shows it.

## violations

How the level breaks its own norms. Each is rare by design.

- `id`, `kind` (a short tag such as `light-gap`, `grid-break`, `surface-mismatch`, `trim-fragment`,
  `purposeless-segment`), `statement`, `rarity`, `evidence`, `cite` or `rationale`.
- `rarity` is the expected count per 100 chunks. Level 0 uses 8 to 40. A sparse level takes the
  low end.

## feeling

- `words`: 3 to 7 mood words.
- `never`: things the level must not show (e.g. "signage or text", "visible entities").
- `bands`: measured limits that sweep enforces. Each band is `{metric, op, value, evidence, cite}`.
  - `op` is `between` (value `[min, max]`), `<=` or `>=` (value a number).
  - `metric` must be one of these 24 names (`BibleCheck.METRICS` in `tools/art/BibleCheck.luau`):
    sightlineMean, sightlineMax, enclosedShare, openShare, largestRegionShare, reachableShare,
    sightlineP10, sightlineP50, sightlineP90, deadEnds, deadEndDepthMean, deadEndDepthMax,
    repetitionIndex, lightCount, lightDeadShare, darkCellShare, darkRegionMaxCells,
    noveltySpacingMean, noveltySpacingP90, landmarkSpacingMean, noveltyEvents, landmarkEvents,
    repetitionSimilarity, motifShare.
  - Set `unit` to `studs` for distances.
  - Start from the Level 0 bands (`reachableShare >= 1`, `openShare` between 0.7 and 0.95,
    `sightlineMax >= 110` studs). Change them only with a cite or rationale.

## materials

One entry per surface kind the level needs. Each is `{id, surface, builder, description,
studsPerTile, palette, params, wear, evidence, cite, share}`.

- `id`: `<level prefix>.<name>`, e.g. `l0.wall`. Lowercase, dots and underscores.
- `surface`: one of `wall`, `floor`, `ceiling`, `trim`, `prop`.
- `builder`: a name from `config/art/builders.json`. The params and what each is for are in
  `builders.md`.
- `studsPerTile`: measured against a known object. See the chevron note in `SKILL.md`.
- `palette`: `#RRGGBB` hexes. Take them from `.cache/art/<slug>/palette.json`, then correct for the
  light in the photo. Describe the material as it looks in neutral light.
- `params`: keys that the builder takes (see `builders.md`). Level 0 wallpaper uses `motif`,
  `repeat`, `contrast`, `rows`.
- `wear`: `stain`, `grime`, `yellowing`, each 0 to 1. Large stains are world-space, handled later
  by the art stage; keep `stain` low here.
- `share`: when several materials have the same `surface`, plan parts are split among them by
  share (deterministic per part). Without `share` they are split equally. Level 0: `0.8` and `0.2`
  on the two wall papers.
- `trim` and `prop` surfaces are not applied to plan geometry. A `prop` material is used by the
  object that names it (`objects[].material`).

Multi-sector levels: do not mix sectors' palettes into one material. Each sector's look is a
separate norm; the materials describe the signature sector only.

## lighting

- `fixture` (text), `colorTempK`, `deadShare` (0 to 1), `flickerShare` (0 to 1), `spacingStuds`,
  `fogStart`, `fogEnd` (studs), `evidence`, `cite`.
- Required by the schema: `fixture`, `colorTempK`, `deadShare`, `flickerShare`, `evidence`.
- Level 0: a recessed 2x4 troffer, 4100 K, dead share 0.2, flicker 0.03, fog 120 to 420 studs.
- `colorTempK` is physically honest and visually subtle: 6000 K renders near neutral. A visibly
  coloured light needs `tintStrength` (0 to 1, default 0.35; 1 is the raw blackbody), not a lie
  about kelvin. Keep `colorTempK` true to the lore.
- `hazeEmission` (0 to 0.05, default 0.008): how much the air itself glows. Use 0 for cold, damp
  air; Level 0's yellow haze is about 0.008.

## sound

`hum` (text), `description`, `evidence` and `cite` are required once there is a `sound` section.
Write only what the lore says. Two lists drive the sound stage (`../realistic-sfx/SKILL.md`):

- `footsteps`: one entry per floor state, each
  `{surface, materials, state, physics, bank, evidence, cite}`.
  - `surface` is the runtime key (`carpet`, `carpet_wet`, `tile`, `concrete_wet`).
  - `materials` lists the bible's material ids.
  - `physics` says what makes the sound: covering, underlay, wetness, hardness.
  - Once the list exists, `BibleCheck` fails for any `floor` material that no entry covers, and
    for an unknown material id or a duplicate surface.
  - A wet or damaged floor is its own surface, not a pitch shift.
  - Level 0: `carpet` and `carpet_wet` on `l0.floor` (rev 51: always-damp Berber, water stains,
    the Arches' deeper, wetter carpet).
- `ambience`: `{id, description, evidence, cite}` per bed or one-shot the lore names.
  - Level 0: `fluorescent_hum` (constant buzz with loud spikes, silent in blackouts) and
    `sourceless_voices`.

## objects

Only what the lore or the images show. Each is `{id, name, dims, material, module, rarity,
evidence, cite}`.

- `dims`: `[x, y, z]` in studs, measured against a known object (or the Scale constants, marked
  `inferred`). Level 0 bin: 2.2 x 3.0 x 2.2.
- `material`: a material `id` from this bible (lint checks it).
- `module`: the prop generator's module id, the file `assets/blender/<kit>/<module>.py` (it must
  expose `make()`). Without it the object is never placed in a render: run_level prints a WARNING
  and lists the object under `unplaced`. Fix `module` before you judge a render.
- `rarity`: `objects[].rarity` is not read by the placer. The placement count comes from the
  scenario's `rarity` (below). Level 0 sets 0.001 on both.

## scenarios

Small compositions of objects. Each is `{id, statement, objects, anchor, rarity, evidence, cite}`.

- `objects`: object ids from this bible (lint checks them).
- `anchor`: one of `floor`, `wall`, `ceiling`, `corner`, `doorway`. Only `floor`, `wall` and
  `corner` produce candidates in a render; `ceiling` and `doorway` yield none.
- `rarity`: a share of the candidate anchor points in the rendered window. Level 0 uses 0.001,
  which gave 5 placements in 9 chunks. At least one is always placed, and the count is capped at
  40. Raise it to place more.
- Keep them small: one to three objects. Level 0 has one: a bin a step from a blank wall.

## camera

Two to four shots. Each is `{id, statement, heightStuds, fovDeg}`.

- The first shot is the level's signature view. The art stage reads its render first.
- `heightStuds`: eye level is about 5.5 studs (about 1.2 m).
- `fovDeg`: Level 0 uses 62 and 55.
- Describe the composition in `statement`: what is near, what is far, where the haze should read.
