---
name: realistic-sfx
description: Use when making realistic sound effects with an agent that cannot hear, for any project and any engine - footsteps per surface (carpet, wet carpet, tile, concrete, wood, metal, gravel), impacts, squelches, drips, scuffs, cloth, sticky/tacky floors, seamless ambience loops (hums, buzzes, alarms, klaxons) - by physically based synthesis, layering, surface damping, round-robin variation, loudness normalisation and engine export, judged blind by spectrogram and metrics with a separate critic. Drives ~/sound-realism-kit (sk CLI). Also use when a game's footsteps or one-shots "sound wrong" (too clicky, too hard, too dry, too samey), when a level or material needs matching sounds, or when wiring a sound bank into Roblox's Audio API. Game projects adapt it with a sound.project.json and an engine profile.
---

# realistic-sfx

You make sound you cannot hear. Every decision rests on a number that traces to a source, or on a
picture (a spectrogram). A critic who did not build the sound judges it.

The kit, `~/sound-realism-kit`, holds the code, the docs, the engine profiles and a worked bank.
This skill is the router: it does not copy them. Read the kit's `README.md` once per session.
Read `docs/do-not.md` before the first render.

| Need | Read |
|---|---|
| Commands, adopting a project, a new engine | kit `README.md` |
| Where the physics and thresholds come from (sourced) | kit `docs/research.md` |
| Recipe keys, starting recipes for new surfaces | kit `docs/footsteps.md` |
| Seamless ambience loops (buzz, hum, alarm): recipe keys, seam and harshness rules | kit `docs/loops.md` (`sk loop`, `sk loop-analyze`, banks of `kind: loop`) |
| Builder / critic / verifier prompts, reading a sheet, take culling | kit `docs/workflow.md` |
| Faults already found and their fixes | kit `docs/do-not.md` |
| Roblox upload limits, quotas, the Audio API, character sounds | kit `docs/engines/roblox.md`; call `get_best_practices` too |
| A worked bank (dry, wet and sticky carpet, walk/run/land) | kit `recipes/footsteps/` |
| A worked loop (klaxon-synth fluorescent buzz) | kit `recipes/loops/` |

```sh
SK=~/sound-realism-kit/bin/sk
$SK project check                     # in the game repo: its sound.project.json
$SK bank <bank> --round r01           # render + analyse (criteria, sheets) into <work>/<bank>/r01
$SK ship <bank> --round r07           # encode via the engine profile, check, manifest (never uploads)
$SK test
```

## Core rules

1. **Quality over quantity.** One surface that sounds right beats five that sound plausible. Longer
   loops are fine.
2. **Synthesis first.** Procedural, physically based layers with measurable parameters.
   - AI generators are optional raw material, used only with keys the owner gives and their
     licence recorded, and they pass the same gates.
   - Recordings (Freesound CC0 included) are reference for analysis only, unless the licence is
     checked and recorded.
3. **Every number traces to a source** or a labelled heuristic, in the recipe's and criteria's
   `_doc` keys.
4. **Criteria before rendering; machine checks before pictures.** A set cannot pass on a
   spectrogram while a criterion fails. Never widen criteria to make a set pass.
5. **The builder never scores its own sound.** A fresh critic judges blind and a fresh verifier
   checks before/after. At most **3 changes per round and 3 rounds**, then stop and report what is
   open.
6. **Never upload** without the owner's explicit yes for the listed files (the `sk ship`
   manifest). The same goes for publishing and paid generation.
7. **State is files.** The recipe, criteria, logged seeds and manifest live in the game repo. A
   sound that exists only in a scratch folder does not exist.
8. **The core stays neutral.** Project names, lore and asset ids live in the game repo's
   `sound.project.json` and config, never in the kit.

## Stages

1. **Inputs.**
   - Which sounds are needed, taken from the project's own list. For a Backrooms level that is the
     Level Bible's `sound` section and its floor materials.
   - The owner's words, and the lore or brief.
   - If the project has no `sound.project.json`, run `sk project init` and follow the README.
2. **Reference study.** Write down the physics:
   - contacts and gait timing;
   - the surface's damping (ΔL), wetness and the room;
   - published numbers from `docs/research.md` §2–4 and §7;
   - optionally, analysed reference recordings.
3. **Criteria.** Write `criteria/<surface>.json`: centroid, roll-off, HF bands, click, attack,
   low-band share, duration, true peak, plus `set.*` spread and distinctness.
4. **Recipe.** Layers:
   - contact force and tip;
   - floor and shoe modes;
   - body;
   - fibre grains;
   - liquid: squish, bubbles, suction, drips;
   - scuff, cloth, room.
5. **Gaits.** Walk is heel then ball. Run is ball first. Land is two feet and heavier.
6. **Surface physics.**
   - Soft coverings get a ΔL FIR.
   - Wet surfaces keep the thud and add Minnaert bubbles (250–1300 Hz), suction and round-attacked
     drips.
   - Hard surfaces keep the click.
7. **Variation.**
   - At least 8 walk and 8 run takes per surface, and 4 for land, culled against the criteria.
   - At runtime: round-robin with no repeats, about ±5% pitch and ±1.5 dB jitter.
8. **Loudness.** Momentary-max LUFS per gait under −1 dBTP, a gentle compressor first, and a set
   spread of 2 dB or less.
9. **Blind critique and verification**, per `docs/workflow.md`.
10. **Ship.** `sk ship`, then the upload list goes to the owner. After the yes, upload and record
    the ids in the game config.
11. **Runtime and hand-over.**
    - Wire the bank per the engine doc.
    - Write a project doc: the sources, the critique history, the file → slot list.
    - Write a playtest plan. A metric pass is not a listening test.

## Done means

- The criteria and the verifier pass.
- Exports are checked.
- The docs name the sources.
- The upload list has been put to the owner.
- The owner has a playtest plan.

Listening in-game is the owner's final gate.
