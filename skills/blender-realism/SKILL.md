---
name: blender-realism
description: Use when making any realistic asset, material, surface, prop or render in Blender with an agent, for any project and any engine. Drives the reusable ~/blender-realism-kit (units, geometry, procedural materials, bake, render, element samples, FBX export) through an 11-stage loop with a separate builder, critic and verifier, machine checks before vision checks, and a spec that every number must trace to. Use for realistic carpets, walls, ceilings, fixtures, props, junctions, look-target renders, and for judging a render for realism. Game projects adapt it with a realism.project.json and an engine profile.
---

# blender-realism

You are the orchestrator of a realism loop. The kit (`~/blender-realism-kit`) holds the code, the
prompts (`prompts/`), the schemas (`schemas/`) and the docs (`docs/`). This skill is the router:
it does not copy the templates. Read the kit's `prompts/00-conventions.md` first, every session.

## Core rules

0. **Look work runs the `visual-look-loop` skill** (references from project media and an internet
   search, measured ratios, live change, capture, repeat until they match). Feel is never enough.

1. **State is files**, in the kit repo, committed: `~/blender-realism-kit/projects/<project-name>/elements/<element-id>/` (`{dir}`; intermediates in its git-ignored `work/`). Shipping maps and FBX go to the game project's `paths.textures` / `paths.exports`, hashes recorded in the kit. Commit after each passing gate.
   Anything that exists only in an open Blender session does not exist.
2. **Every number traces to `spec.json`** (value, unit, source, read level, or null with a reason).
   Never type a dimension, albedo, roughness or lumen figure into a script.
3. **The builder never scores its own work.** The critic is a fresh subagent that did not build it
   and sees images and words, not scripts. The verifier is a third fresh subagent.
4. **Machine checks first, vision second.** A stage cannot pass on a picture while a number fails.
5. **At most 3 changes per round, 3 rounds per stage.** Then stop and show the owner the reviews.
6. **Edit, do not regenerate.** Never delete a failing line to silence an error.
7. **Look at the images** (at most 2576 px long edge, labelled with provenance). A `RESULT` line is
   not a look.
8. **Provenance and licences.** Every third-party input has a `provenance.json` row. Other
   commercial games' media is reference only: never committed, never given to image-to-3D. See
   `~/blender-realism-kit/docs/licences.md`.
9. **Uploads, publishing and paid generation need the owner's explicit yes** for the batch.
10. **Writes go headless** (`bin/rk`, `blender -b`); under an MCP bridge only build and look.
11. **Quality over quantity, always.** One element made incredibly realistic beats several made
    adequately. Spend the render time, samples, resolution, geometry segments and critique rounds the
    look needs; never cut them to finish more elements or to finish sooner. Preview and look renders
    use enough samples to be noise-free (denoise as a finish, not a crutch) at full shot resolution.
    Cheap draft renders are for framing only and are never shown as the result. (Owner, 2026-12-14.)

## Stage router

Read the stage file when you reach the stage, not before. All paths are in `~/blender-realism-kit/`.

| Stage | Read | Gate in one line |
|---|---|---|
| Conventions, gate table, roles | `prompts/00-conventions.md` | read first |
| Faults to avoid (paste as `{do_not}`) | `prompts/do-not.md` | grows with each review |
| 0 Research how the best make it (web, both Blender and engine) | `prompts/00-research.md` | playbook in `research/` with sources, numbers, checklist |
| 1 Reference study | `prompts/01-reference-study.md` | provenance complete, parts observed |
| 2 Spec and hidden rubric | `prompts/02-spec.md` | `spec.json` valid and sourced |
| 3 Geometry | `prompts/03-geometry.md` | size, mesh and junction checks |
| 4 Material (recipe first) | `prompts/04-material.md` | recipe compiles, maps within spec |
| 5 Lighting | `prompts/05-lighting.md` | sources match spec K and lumens |
| 6 Render set | `prompts/06-render.md` | complete, deterministic, labelled |
| 7 Critique | `prompts/07-critique.md` | blind A, scored B, pairwise, rubric |
| 8 Fix loop and verifier | `prompts/08-fix-loop.md` | each fix applied, not regressed |
| 9 Bake | `prompts/09-bake.md` | maps seamless, right convention |
| 10 Export | `prompts/10-export.md` | round trip equals spec |
| 11 Engine check | `prompts/11-engine-check.md` | engine capture passes Round C |
| The whole loop, adapting, new builders | `docs/workflow.md` | |
| Licences | `docs/licences.md` | |
| JSON shapes | `schemas/*.schema.json`, `schemas/examples/` | |

## Roles (subagents)

Spawn with the Agent tool. Pass **file paths**, not summaries. Details in `roles.md`.

| Role | Does | Gets | Never gets |
|---|---|---|---|
| builder | stages 1-6, applying fixes, 9-11 | spec, recipe, scripts, checks, review items | the hidden rubric |
| critic | stage 7, Round C | labelled images, the intent, the spec table in Round B | scripts, recipe, build chat |
| verifier | stage 8 | the fix items and before/after image pairs | the critic's reasoning |
| scout / chore (cheap model) | find references, read datasheets, mechanical edits | a narrow brief | judgement calls |

## Start of a job

1. Find the project file: `$REALISM_PROJECT` or walk up for `realism.project.json`. No file: copy
   `~/blender-realism-kit/examples/realism.project.json` and ask the owner for `metresPerUnit` and the
   engine. Never guess the unit.
2. Make `{dir}` (`projects/<name>/` where `<name>` is the project file's `name`; read `projects/README.md`) and `progress.md` (one dated line per decision).
3. Check the kit: `~/blender-realism-kit/bin/rk describe` lists builders; `bin/rk test` must pass.
4. Run stage 1. Do not start building before `spec.json` passes its gate.

## What exists, what is to build

Exists: units, geometry, materials registry (`rk describe`), bake, render, `rk sample`, measure,
FBX export, the RESULT contract. To build (do by hand and say so in `checks.json` until then):
`rk validate`, `rk check mesh|maps|lights|images|provenance|roundtrip|literals|all`,
`rk compile-recipe`, `rk views`. The table is in `prompts/00-conventions.md`.

## Hand-off from the backrooms skills

The game project's `backrooms-level-art`, `backrooms-prop-studio` and `env-art-dossier` skills keep
their lore, bible, catalogue and upload rules. For realism work they hand off here:

- The **element spec** (`elements[]` entry: realProduct, dimsM, sheen, ageing, commonMistakes) becomes
  `spec.json`; the **blind critic rounds A-C** are stages 7 and 11 with the same axes; the
  **unit** (1 stud = 0.225 m in `realism.project.json`) replaces any local conversion.
- The game's Wikidot-only lore rule, evidence classes, `bindings.json`, catalogue and upload yes stay
  with those skills; this skill produces the maps and a checked mesh, they bind and ship.
- Level-0-style generated spaces: this loop judges **elements**, the level skills judge the assembled
  space. Run the element through this loop before putting it into a level render.
- A fault found by a level critic that is really an element fault goes back here as a review item.

## Matching sound

A realistic material that is walked on or struck needs a matching sound, or it reads wrong.
- Carpet and wet carpet, tile, concrete, wet concrete, wood planks and metal: hand the element's
  physical description (covering, underlay, wetness, hardness) to `../realistic-sfx/SKILL.md`
  (`~/sound-realism-kit`).
- Hand it the same spec numbers, so the look and the sound come from one description.
- A wet variant of a material, such as `realism_kit.wetness`, is also a separate sound surface.

## Grow it

Every new kind of fault found by a critic is appended to `prompts/do-not.md` in the same commit.
A new builder or element type is added as in `docs/workflow.md` (so it is reusable next project).
