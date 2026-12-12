# Dossier template (sections A–M)

Copy this skeleton. Every section is required; write "n/a, because …" rather than dropping a section.
Tag facts **[V]** (verified, with a URL), **[R]** (read from user references) or **[A]** (assumption).

```markdown
# Production dossier: <subject>

<project> · <type: asset | collection | module | room | environment | level | procedural system> ·
prepared <date> · Status: draft for review

## A. Concept overview
- What it is, its function in the game, and where the player meets it (playable, backdrop, interactive?).
- Aesthetic direction in concrete terms: era, region, condition, light character.
- What makes it unsettling: scale, repetition, emptiness, light, ageing, ambiguity (pick the real ones).
- What it must NOT look like (the project never-list, plus subject-specific ones).

## B. Reference research
B.1 User references: a table of still | source and time | what it shows [R]. IP and rights notes.
B.2 Real-world research: a table of element | finding | [V]/[A] | source URL.
B.3 Not yet researched: a list the downstream agent must research before modelling those parts.
B.4 Variant chosen (era, region, product family) and why.

## C. Asset breakdown
A table of id | asset | role | method (procedural / AI / hybrid) | real geometry | texture or shader only.

## D. Dimensional specification
D.0 Scale convention and calibration object (mandatory).
D.1+ Tables in project units AND metres; tolerances; spatial constraints; placement rules.

## E. Geometry specification
E.1 General rules (units, axes, pivot, front direction, bevels, thickness, gaps, fasteners, hygiene,
    imperfections as geometry versus shader).
E.2 The collection hierarchy for each non-trivial asset.
E.3 Step-by-step construction for each key asset.
E.4 Triangle targets and maximums per asset class.

## F. Material specification
A table of material id | base colour (hex) | rough | metal | normal/bump | variation and ageing,
each with its physical cause. Then the texture requirements: texel density, resolutions, format,
bit depth, normal orientation, UVs, padding, atlasing, the ComfyUI workflow (if any) and the
map-alignment validation.

## G. Procedural generation strategy
The generator module layout, parameters and ranges, the deterministic seed formula, the layout source
(hand-authored versus generated), and variation limits.

## H. AI generation requirements
Where image-to-3D or image generation is allowed, its inputs, the integration steps (inspect →
clean → retopo → UV → re-texture → scale check → pivot), rejection criteria, and provenance logging.
"None" is a valid answer.

## I. Lighting and rendering
Engine, view transform, exposure, white balance, each light (type, size, K, intensity, purpose),
volumetrics, and the camera table (shot, lens, position, purpose), including the mandatory views.

## J. Roblox implementation
Export settings; the upload path; a material mapping table (Blender → MaterialVariant /
SurfaceAppearance / Roblox material / lights); pivots; placement relative to the architecture;
contract part names; collision; performance budgets; streaming; LOD; shadows.

## K. Quality assurance
The iterative loop, the rubric and pass mark, acceptance criteria (scale, geometry, materials,
repetition, readiness, the engine-side check), and the expected unresolved risks.

## L. Final execution prompt
One standalone block quote. It restates the context, files to read, scale, the space or asset spec
with numbers, method, contract parts, budgets, materials, lighting and renders, the QA loop, Roblox
export, prohibitions and deliverables. It must work pasted into a fresh session.

## M. Deliverable manifest
An exact directory tree of the expected files.
```

## Checklist before saving

- [ ] Every number has units; studs and metres are both given for environment work.
- [ ] Every wear or ageing effect names its cause (hands, feet, gravity, light, water, heat).
- [ ] Assumptions are tagged; unresearched items are listed, not invented.
- [ ] No reference game's names, logos, signage, UI or layout appear as instructions.
- [ ] Section L repeats every number it needs; it does not say "see above".
- [ ] The Roblox section respects the limits in `noclip-conventions.md` (or the target project's).
