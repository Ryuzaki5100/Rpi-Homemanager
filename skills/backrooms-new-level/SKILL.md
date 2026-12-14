---
name: backrooms-new-level
description: Use when the user gives a Backrooms level (a Wikidot slug, URL, or description plus media) and wants the whole pipeline - lore, bible, generation feel, materials, props, renders and sound. Runs backrooms-level-bible, backrooms-level-feel, backrooms-level-art and realistic-sfx (footsteps per floor, ambience) in order, with backrooms-prop-studio and backrooms-weird-architect as optional deeper steps, and a gate and a review for the user at each step.
---

# backrooms-new-level

One level, start to finish: lore pack, Level Bible, generation feel, materials, props, renders, sound.
The three stage skills hold the commands. This skill sets the order, the gates, and what you show
the user. Shared facts (root, vault, branch rules, evidence classes) are in
`../backrooms-level-bible/project.md`.

## Core rules

1. Work on a branch off `main` (`git switch -c art/<slug> main`). Never push. The user merges.
2. Lore before config: no level value without its pack read and a cite.
3. Nothing is uploaded to Roblox without the user's explicit yes.
4. Each stage ends with a gate. Stop at a failed gate; do not carry on.

## Step 0: typology check

Read the level's typology from `docs/art/framework.md` section 6 (the table of levels 0-99 by
typology). If the level is not in that table, judge it from the Field description, using the
typology list in the same section. Then find its strategy:

| Typology | Strategy (`docs/art/framework.md` section 6) | Built today |
|---|---|---|
| open-plate | `open_additive` | yes |
| bay-grid | bay grid | no |
| corridor-lattice | corridor lattice | no |
| cellular-rooms | cellular rooms | no |
| big-hall | hall with mezzanines | no |
| pipes-tunnels | tunnel graph | no |
| vertical | stacked storeys (connectors exist) | no |
| outdoor-natural | terrain strategy | no |
| outdoor-urban | street grid | no |
| abstract/other | hand-built or out of scope | no |

Only `open_additive` exists. For any other typology, do not force the level into `open_additive`.
Write the bible, and do the art track against a hand-made or nearest-strategy plan (the stand-in
path in the art skill). Tell the user plainly that the layout strategy for that typology is not
built yet.

A level with two layers (e.g. halls plus corridors) gets the typology of its dominant,
signature space in `typology.value`. Record the secondary one as a `norms[]` entry. Model the
signature space first.

GATE: stop unless the typology is `open-plate`, or the user has accepted a hand-made or
nearest-strategy plan for the typology that is not built.

## Step 1: bible

Follow `../backrooms-level-bible/SKILL.md`, stages 1 to 4: lore pack, reference sheet, the bible,
lint. Stage 1 may waive an unfetchable media gap, and stage 2 may exclude entity portraits and
title cards; both are recorded there.

GATE: stop unless the pack's Gaps section is `- none` (or every gap is waived as the bible skill
allows) and `lune run tools/art/BibleCheckCli <slug>` ends with `: ok`.

Show the user the reference sheet pages (`.cache/art/<slug>/sheet-1.jpg`, and the rest) and a
bible summary: typology, norms, violations with rarity, feeling bands, camera shots. List any
waived gaps.

## Step 2: feel

Follow `../backrooms-level-feel/SKILL.md`: measure, try values with flags, enforce the forms, then
commit values to the config.

GATE: stop unless the sweep ends with `0 FAIL`, `tests/run.luau` passes, and the built-in require
rows (closure, spawn, clearance, fallbacks) all PASS (exit-reach may SKIP).

Show the user the feel table before and after tuning.

## Step 3: materials, props, renders

Follow `../backrooms-level-art/SKILL.md`: plan export, bake and render, critique rounds (at most 3).
Run Stage 4 (new prop) for each bible object that has no kit module yet, and set its `module` in
the bible.

If the typology has no strategy yet, the renders are a stand-in on another level's plan. Tell the
user plainly that the architecture shown is borrowed. Score the critique on five axes (not
`proportion`): pass = no zero and total 8 or more of 10. A stand-in pass means "materials, light
and props are ready", never "the level is done".

GATE: stop unless the last critique review passes. For a level with a strategy: no zero and total
9 or more of 12. For a stand-in: the five-axis rule above.

Show the user the renders beside the reference images.

## Step 3a: props in depth (optional, on request or when the level needs many objects)

Follow `../backrooms-prop-studio/SKILL.md`: reference study, modelling by script, detailed baked
textures, critique, catalogue and bible entries. It stops and asks before any upload, then makes
the Studio templates. Use it instead of the art skill's quick Stage 4 whenever props must hold up
close, or there are more than about four.

GATE: its own gates. Show the user the contact sheets.

## Step 3b: architecture the generator builds itself (optional, `open-plate` levels today)

Follow `../backrooms-weird-architect/SKILL.md`: norms audit of the regular architecture, idea
cards for weird forms, coding sub-agents build them as optional config sections, then review,
sweeps and a Studio Play check. Props from step 3a join the forms through `compositions.props`.

GATE: its own gates. Show the user captures of at least 6 different forms with seed and position.

## Step 3c: sound (footsteps per floor, ambience)

Sound is a stage, not an afterthought. Follow `../realistic-sfx/SKILL.md`, which drives
`~/sound-realism-kit` through the repo's `sound.project.json`.

1. The bible drives it.
   - `sound.footsteps` holds one surface per floor state, for example `carpet` and `carpet_wet`
     on `l0.floor`. `BibleCheck` fails while any floor material has none.
   - `sound.ambience` holds the hum, spikes and distant sounds the lore names.
   - Fill both in step 1 (see `../backrooms-level-bible/sections.md` → sound).
2. Each footstep surface gets a bank entry in `sound.project.json` with its recipe and criteria
   (`tools/audio/`). Reuse an existing surface when the physics match; a new floor kind gets new
   criteria first.
3. Render, critique blind (at most 3 changes × 3 rounds), then `sk ship` to
   `assets/audio/<slug>/`.
4. Make the runtime pick the surface:
   - a `noclipSurface` attribute, a MaterialVariant keyword or a Material, in
     `src/client/player/Surface.luau`;
   - the sets go in `SoundConfig.luau`;
   - the doc goes in `docs/audio/`.

GATE: stop unless the criteria pass, the verifier reports no regression, and `sk ship` passes.
Show the user the sheets, the open critic items and the upload list. **Ask before any upload.**

## Step 4: smoke and tests

```sh
$BLENDER -b --factory-startup --python assets/blender/tests/smoke.py
lune run tests/run.luau
```

Set `BLENDER=/Applications/Blender.app/Contents/MacOS/Blender` first.

GATE: stop unless the smoke test exits 0 and the tests pass.

## Step 5: ship (only with the user's yes)

Follow `../backrooms-level-art/SKILL.md` Stage 6: headless export, `lune run tools/UploadAssetsCli`,
then tests. Ask first. Props ship through `../backrooms-prop-studio/ship.md` (meshes, texture
maps, Studio templates).

## What done looks like

- `lune run tools/art/BibleCheckCli <slug>` ends with `: ok`.
- `lune run scripts/level.luau sweep <slug> --seeds 20 --forms build/art/<slug>/forms.json` ends
  with `0 FAIL`, using the bible's bands.
- `assets/blender/tests/smoke.py` exits 0.
- Final renders exist in `build/art/<slug>/renders/` (1920x1080, 128 samples), and the last review
  in `.cache/art/<slug>/` passes (the stand-in rule applies to a stand-in). A stand-in pass is
  reported as "materials, light and props are ready", not as done.
- Any waived gaps are listed in `.cache/art/<slug>/gaps-waived.md`.
- Every floor material in the bible has a `sound.footsteps` surface and a shipped (or
  approval-pending) bank, with a playtest plan in `docs/audio/`.
- Nothing has been uploaded unless the user said yes.
- The branch `art/<slug>` holds the work; the user reviews and merges it.
