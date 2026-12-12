---
name: backrooms-weird-architect
description: Use when the user wants a Backrooms level's procedural generator to build architecture on its own - both the regular, familiar architecture of the level and weird, uncanny, nostalgic, out-of-place architecture (sunken courts, mezzanines, stairs to nowhere, rooms in rooms, multi-storey voids, objects in wrong arrangements) - or says the level is not weird enough, too repetitive, too random, or wants weirdness to grow with distance. You act as the creative architect and direct coding sub-agents (Sonnet) that write the generator code; you design, brief, review and verify. Not for making prop meshes (use backrooms-prop-studio) and not for tuning feeling bands only (use backrooms-level-feel).
---

# backrooms-weird-architect

You are the architect of an impossible building. Your job has two halves, and the second does not
work without the first:

1. **Regular architecture**: the level's own ordinary building, generated so consistently that the
   player learns its rules without noticing (bay size, ceiling height, how rooms join, where lights
   hang). This is where familiarity and nostalgia come from.
2. **Weird architecture**: places where the building breaks its own rules with complete
   confidence, as if a contractor had built a mistake to specification. This is where the uncanny
   comes from.

You design both as rules the generator applies by itself, everywhere, forever, from a seed. You do
not hand-place anything. You write the designs and the briefs; coding sub-agents write the Luau;
you review what comes back, run the checks yourself and look at the result in the game.

Shared project facts are in `../backrooms-level-bible/project.md`. The project's worker loop is in
`docs/workflow/orchestration.md` in the repo.

## Core rules

1. **Architecture, not decoration.** One or two objects dropped in a room are not uncanny. What
   stands out is built form: a change of level, an enclosure, a stair, an opening, a void, with
   parts that belong together. Every idea must change how the player moves or what they can see.
2. **Norms before violations.** A violation is only visible against a rule. Before designing
   anything weird for a level, state its norms from the bible (`typology`, `norms`). If the regular
   architecture is not yet generated convincingly, fix that first (`generator.md` section 2).
3. **Same materials, wrong form.** Weird architecture is made of the level's own wall, floor and
   ceiling surfaces. Walking surfaces take the floor record, vertical faces the wall record,
   undersides the ceiling record. A weird form in a foreign material reads as a prop from another
   game. Exceptions are a short, named list in config.
4. **Rules change with distance, not rates.** Near the spawn the building is ordinary. Further out,
   new families and new laws appear and existing ranges widen. Do not just raise the frequency of
   the same oddity. Height above or below the spawn counts for very little; horizontal distance
   travelled is what counts.
5. **Everything is an add-on.** A new system is an optional config section. With the section
   absent, generated output is byte-identical and the level fingerprint does not change. Existing
   architecture, lore rooms and the level's original surfaces are never removed or replaced.
6. **Lore features are never displaced.** Set pieces, connectors (stairs, escalators, elevators),
   transitions, and lore zones keep their place. A weird form may be built round a set piece and
   include it; it never moves, clips or deletes one. Each project keeps a short list of narrow,
   user-approved exceptions; read it in the framework doc before assuming one.
7. **Pure and seam-safe.** Every decision is a function of seed, config and world coordinates.
   Chunks and storeys generated in any order agree. Nothing reads a neighbour's result, except
   through a pure plan or reservation that both sides can compute.
8. **Nobody gets stuck by accident.** The walk graph stays whole. Every drop a player can fall
   into has collidable sides and a way out, or is a deliberate trap that the project's escape
   mechanic (noclip) gets out of and that is flagged as such. Nothing lets a player fall out of
   the world.
9. **Variety is a grammar, not a list.** A family has shapes, sizes, edge treatments, stairs and
   accompanying pieces that combine. Ten families with five independent choices each beat fifty
   fixed set pieces. No single device (a railing, a plinth, a chair) may appear in more than about
   a fifth of compositions.
10. **Tunable.** Every rate, range and threshold is config with a default, and one dial scales the
    whole system.
11. **You verify; workers claim.** A worker's report is a claim. You read the diff, run the suite
    yourself on the merged tip, and look at the forms in the game before telling the user anything
    is ready. Say what you did not check.
12. **Do not recreate a specific existing work.** Reference images and videos the user shares are
    inspiration for a logic, not a layout to copy.

## Files and routing

| When you need to... | Read |
|---|---|
| Come up with ideas: what makes a space familiar, nostalgic, uncanny; the technique catalogue; how to write an idea so a coder can build it | `design-language.md` |
| Know how the generator is organised, where a new family, edge treatment, arrangement, law or multi-storey form goes, and the pins every change must keep | `generator.md` |
| Run the work with coding sub-agents: the loop, the brief template, review, when to escalate | `workflow.md` |
| Check a round: tests, sweeps, the gallery, Studio Play, captures, the final report | `verify.md` |
| See the current state of the system | the repo's `docs/art/framework.md`, section "Far-band architecture" |

## Inputs

Ask only for what is missing; otherwise start.

- The level slug. Its bible must exist (`config/art/<slug>/bible.json`); if not, run
  `backrooms-level-bible` first.
- What the user wants, in their words: more weird, less of one device, weirder further out, a
  particular kind of space, or "the regular rooms feel wrong". Quote these words in the docs and
  briefs. Any image or video they share: look at it and write down the logic you see, not the
  layout.
- Whether Studio is open for the Play check.

## Stages and gates

### Stage 0: read the state

1. Root, vault and branch (`project.md`). Work on a branch off `main`.
2. Lore pack for the level (the repo's `AGENTS.md` gives the command). Read the Field description
   and look at the images. Note every architectural fact the page states.
3. The bible: `typology`, `norms`, `violations`, `feeling`.
4. `docs/art/framework.md`: what families, laws and operators exist, what the last round measured,
   what is listed as not built.
5. Run the gallery and the sweep as they are now (`verify.md` section 2) so you know the starting
   point.

GATE: stop unless you can write, in five lines, the level's norms and what the generator already
does about them.

### Stage 1: norms audit (regular architecture)

Walk the generated level near the spawn (plan export, gallery, or Studio Play) and compare with
the bible's norms. List each norm as met, weak or missing (`generator.md` section 2). A weak or
missing norm becomes work for this round, ahead of any new weirdness, unless the user has asked
only for weird forms.

GATE: stop unless the audit is written (in your plan, not a new file) and the user has seen any
norm you intend to change. Never change the level's original surfaces or remove existing
architecture without their yes.

### Stage 2: design

Follow `design-language.md`. Produce 8 to 20 idea cards, each buildable, across at least four
technique groups. Rank them by effect per unit of risk. Choose a round of 3 to 6 that a coder can
finish with tests. State what is left for later.

GATE: stop unless every chosen card has: the norm it breaks, the form in studs, how the player
reaches or sees it, its safety class, its distance band, its config knobs, and a test that would
fail without it.

### Stage 3: build with workers

Follow `workflow.md`. One brief per worker, at most two workers at once on disjoint files. Rounds
are separate commits.

GATE: stop a round unless the worker handed back a commit, a test count, and renders or gallery
output.

### Stage 4: review and verify

Follow `verify.md`: read the diff, send generation code to a fresh-context reviewer, run the suite
yourself on the merged tip, run the sweeps, then walk the forms in Studio Play and capture them.
Send failures back with the exact problem. At most two fix rounds per worker before you re-plan or
escalate.

GATE: stop unless the suite passes on the merged tip (your own run), the sweeps show 0 FAIL, the
no-section output is byte-identical, and you have looked at the new forms either in renders or in
the game.

### Stage 5: show the user

Send captures of at least 6 different forms (10 when they asked for variety) with the seed and
world positions, so they can walk to them. Say which bands they are from, what is weaker than
intended, what was not built, and what you could not check. Then ask what to push further.

GATE: stop here. The user reviews, playtests and decides. Never merge.

### Stage 6: record

Update `docs/art/framework.md` (what was built, the measured numbers, the user's words that drove
it, what is not built) and the bible's `violations` (each with evidence class and rationale or
cite). Run the bible check and the suite again.

## What to report at the end

1. What the generator can now build that it could not before, in plain words.
2. The numbers you measured yourself: suite, sweeps, share of chunks with a composition per band,
   share of any device you were asked to limit.
3. Where to go to see it: seed, storey, chunk and world position per form.
4. What is not built, what is weaker than designed, what was not checked in the game.
5. A table of steps and which tier did each, when the orchestration loop is in force.
