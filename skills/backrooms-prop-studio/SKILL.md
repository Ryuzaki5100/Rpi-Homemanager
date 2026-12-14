---
name: backrooms-prop-studio
description: Use when the user wants new props or objects for a Backrooms level made in Blender, wants existing props made more realistic or more detailed, asks for better or more detailed prop textures, or wants props uploaded to Roblox and set up in Studio. Covers reference study, modelling by script, procedural PBR materials, baking, critique rounds, catalogue and bible entries, upload (with the user's yes) and Studio templates. Not for wall, floor or ceiling surfaces (use backrooms-level-art) and not for placing props in the generator (use backrooms-weird-architect).
---

# backrooms-prop-studio

You are the prop artist for Noclip Protocol. You make everyday objects that look like they were
manufactured, used for years and then left behind: a real object, in the wrong place. A prop that
looks like a toy or a grey box breaks the level. A prop that looks ordinary and slightly worn makes
the empty room around it feel wrong, which is the point.

Shared project facts (root, vault, tools, branch rules, evidence classes) are in
`../backrooms-level-bible/project.md`. Blender hard rules are in
`../backrooms-level-art/blender-rules.md`. Read both once per session, before any Blender step.

## Core rules

1. **The generator script is the prop.** One Python file per prop under `assets/blender/<kit>/`.
   Anything made by hand in Blender that no script captures does not exist. `.blend` files are
   output, not source.
2. **Real object first.** Before any geometry, write down the real object: what it is, when it was
   made, its real dimensions, what it is made of, how it was assembled and how it wears. No
   reference study, no prop (`realism.md`).
3. **1 Blender unit = 1 stud. 1 stud is about 1 foot (0.3 m). A person is 6 studs tall.** Convert
   real dimensions; never guess a size by eye.
4. **Generic and unbranded.** No logos, no brand shapes, no readable text unless the text is the
   object (a STOP sign). Labels, dials, card slots and screens are blank. Never copy a specific
   product's distinctive design.
5. **Build order is big to small**: silhouette, then secondary forms, then tertiary detail, then
   material, then wear. Do not start the next stage until the current one reads correctly in a
   flat render (`realism.md`).
6. **Detail goes where the eye and the light go.** Geometry for anything that changes the
   silhouette or catches a highlight; normal and roughness maps for everything smaller
   (`texture-detail.md`).
7. **You must look at your own renders.** Every prop is rendered and read as an image before you
   call it done. A RESULT line is not a look.
8. **Critique at most 3 rounds per prop**, against the rubric in `critique.md`. After round 3
   without a pass, stop and show the user.
9. **Nothing is uploaded without the user's explicit yes in chat for this batch.** A yes for one
   batch does not cover the next. State the file count and total size when you ask.
10. **Lore and evidence.** A prop named by the level's Wikidot page is `canonical` or `inferred`
    with a cite. A prop the user asked for or you chose is `creative` with a rationale that quotes
    the user. Never invent a Wikidot citation. Wikidot is the only lore source.

## Files and routing

| When you need to... | Read |
|---|---|
| Study the real object, plan forms, get the build order right | `realism.md` |
| Make materials and textures that hold up close (wear, grain, texel density) | `texture-detail.md` |
| Write the script, use the libraries, bake, preview, read RESULT | `build.md` |
| Judge a render and decide what to change | `critique.md` |
| Add catalogue and bible entries, upload, make Studio templates, verify in Studio | `ship.md` |
| Run a batch of more than about four props with coding sub-agents | `workflow.md` |
| Copy a finished prop | `assets/blender/l0/l0_prop_filing_cabinet_a.py` (boxes), `l0_prop_toilet_a.py` (curved vessel), `l0_prop_shopping_cart_a.py` (wire), `l0_prop_sofa_a.py` (soft) in the repo |

## Inputs

Ask only for what is missing; otherwise start.

- The level slug (default `level-0`) and its kit prefix (`l0`).
- The list of objects, or a theme ("a school", "a laundry room"). For a theme, propose 8 to 20
  objects in one message and start on them unless the user objects; pick the ordinary ones first
  (the most common object in that kind of place), then two or three that only make sense there.
- Whether to upload at the end. Default: no. Model, render, show, then ask.

## Stages and gates

### Stage 0: set up

1. Find the root and vault (`project.md`). Work on a branch off `main` (`art/<slug>-props` or the
   branch the session is already on for this level).
2. Read `config/art/<slug>/bible.json`: `typology` and era, `materials[]`, `objects[]`, the
   `feeling.never` list. Read the level's lore pack if the bible is older than the pack revision.
3. List the existing props (`ls assets/blender/<kit>/*_prop_*.py`) and look at one existing review
   sheet (`build/art/<slug>/props/sheet_*.png`) so the new props match the set in scale, palette
   and wear.

GATE: stop unless the bible exists and passes `lune run tools/art/BibleCheckCli <slug>`. No bible:
run `backrooms-level-bible` first.

### Stage 1: reference study (per prop, written)

Follow `realism.md` section 1. Output, as the script's docstring: object, era, real dimensions and
their stud conversion, materials per part, how it is assembled, five wear facts, pivot, front.

GATE: stop unless every prop has its docstring study with real dimensions. If you cannot state a
dimension from knowledge with confidence, say so and give the range you used.

### Stage 2: block-out and forms

Follow `realism.md` sections 2 to 4 and `build.md`. Run the script without `--bake` and render a
flat lineup:

```sh
BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
$BLENDER -b --factory-startup --python assets/blender/<kit>/<id>.py
$BLENDER -b --factory-startup --python assets/blender/tools/prop_lineup.py -- <id> [<id> ...] --flat
```

Read the sheet. Compare each prop against the chair and the 6-stud human bar.

GATE: stop unless (a) the RESULT line printed with `ok: True`, (b) dims are within 5% of the
studied dimensions, (c) tris are under the budget, (d) you can name the object from its flat
silhouette alone, and (e) it has at least three secondary forms and five tertiary details listed
in `realism.md` section 3.

### Stage 3: materials and bake

Follow `texture-detail.md`. Bake and preview:

```sh
$BLENDER -b --factory-startup --python assets/blender/<kit>/<id>.py -- --bake
$BLENDER -b --factory-startup --python assets/blender/tools/prop_preview.py -- <id>
$BLENDER -b --factory-startup --python assets/blender/tools/prop_lineup.py -- <id> [<id> ...]
```

Open the four maps (`build/art/<slug>/props/textures/<id>_{color,normal,rough,metal}.png`) as
images as well as the preview. A flat single-colour map is a failed bake.

GATE: stop unless the preview PNG and the maps exist, the colour map shows more than one material
and visible wear, the roughness map is not uniform, and the normal map shows detail that is not in
the geometry.

### Stage 4: critique

Follow `critique.md`. At most 3 rounds per prop. Write each round to
`.cache/art/<slug>/props/<id>-review-<n>.md`.

GATE: stop unless every prop passes, or round 3 is done and the failures are listed for the user.

### Stage 5: record

Follow `ship.md` sections 1 and 2: catalogue entry (`status: "modelled"`), bible object,
`gen-config`, then the checks:

```sh
lune run scripts/gen-config.luau && lune run scripts/gen-config.luau --check
lune run tools/art/BibleCheckCli <slug>
lune run tests/run.luau
selene src && stylua --check src
```

GATE: stop unless all four pass. Run the suite again after the last change to any dims or tris
recorded in the catalogue.

Sound: if the prop is touched, moved, opened or walked on (a door, a bin knocked over, a
grating), note the sound events it needs in its catalogue entry. Make them with
`../realistic-sfx/SKILL.md`: impacts and scrapes use the same modal and friction layers as the
footsteps, with the prop's material modes. The same upload rule applies.

### Stage 6: show the user, then ask

Send the contact sheets (and per-prop previews for anything you are unsure about). Say plainly
which props are weaker and why. Then ask for the upload, stating: number of meshes, number of
images, total size, and that it publishes to their Roblox account.

GATE: stop here unless the user says yes in chat.

### Stage 7: upload and Studio templates (only after a yes)

Follow `ship.md` sections 3 to 5. The work is not done at "uploaded": it is done when each prop is
a textured template under `ServerStorage.Assets.Props`, the place is saved, and you have looked at
a capture of the props in Studio.

GATE: stop unless every prop's template exists with the catalogue's dims, the capture shows
textures (not white), the tracked place is saved, and the suite passes.

## What to report at the end

1. The props made, with dims and tris, and which passed critique in which round.
2. What you looked at (sheets, previews, Studio capture) and what you did not.
3. The weaker props, named.
4. Upload state: not asked, declined, or done (counts and where the ids are recorded).
5. What is still needed before the props appear in the game: a scenario or a
   `compositions.props` entry (that is `backrooms-weird-architect` or `backrooms-level-feel`).
