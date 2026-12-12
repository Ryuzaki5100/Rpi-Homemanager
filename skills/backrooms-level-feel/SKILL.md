---
name: backrooms-level-feel
description: Use when tuning a level's procedural generation so it feels liminal, repetitive, decayed or frightening; when setting feeling bands, world fields, motifs or light failure; or when a sweep fails a feel.* form. Works from the Level Bible's feeling.bands and the sweep command.
---

# backrooms-level-feel

A feeling is a number with a band. Sweep fails when a level leaves its band. You tune values
with flags first, enforce the bible's bands second, and commit to the level config last.

## Prerequisites

- The bible exists and lints (`backrooms-level-bible`). Its `feeling.bands` are the targets.
- The lore pack was read and the values you will commit are cited (see `project.md`).
- Shared facts (root, vault, git) are in `../backrooms-level-bible/project.md`.

## The principle

Liminal = a familiar typology, repeated, emptied, with rare rule-breaks and one coherent slow change.

| Quality | Where it comes from | Mechanism |
|---|---|---|
| Familiar, nostalgic | A real building type from a recognisable era, with its materials and fittings | `typology` + `norms` in the bible; materials and kit from the art track |
| Liminal | That typology repeated far past where it should end, with no people and no purpose | strategy params; repetition index and enclosure metrics hold it in band |
| Weird | Rare breaks of the level's own norms | `violations`: a budgeted placer driven by a `strangeness` field |
| Coherent, real | Wear, light failure and sound change together and slowly | world fields (`decay`, `lightHealth`) sampled by every system |
| Frightening | Uncertainty: occluded sightlines, failing light, dead ends, the sense something changed | sightline, dead-end and light-cluster bands; novelty spacing |
| Never boring | Something new every few minutes of walking | novelty spacing metric with a band per level |

Rules that hold on every run:

1. Generation stays a pure function of seed, config, version and coordinates. No clock, no stream
   reads, no order-dependent state.
2. Never break the seam rule: two chunks that sample the same world point must agree.
3. Anything new is opt-in per level. Absent config means the code does not run.
4. Look at a render before you trust a number: `plan-export`, then the art skill.

## Step 1: measure

```sh
lune run scripts/level.luau sweep <slug> --seeds 20 --feel
```

Record the baseline table. What each metric means is in `metrics.md`.

## Step 2: try values without editing level files

Pass a JSON object on the command line. Nothing is written to the config.

```sh
lune run scripts/level.luau sweep <slug> --seeds 20 --feel --fields '<json>' --experience '<json>'
lune run scripts/level.luau plan-export <slug> --seed 1 --fields '<json>' --experience '<json>'
```

Shapes:

- `fields`: `{ "<name>": { "scale": <studs > 0>, "octaves": 1..4 (integer), "bias": -1..1,
  "contrast": > 0, "salt": "<string>", "follow": { "field": "<other>", "weight": 0..1 },
  "invert": true|false } }`. Only `scale` is required. `follow` lerps toward another field;
  `invert` gives `1 - value` after `follow`.
- `experience`: `{ "motifs": { "count": 1..16 (integer), "share": 0..1, "runBlocks": 1..64
  (integer, default 3) }, "lights": { "field": "<name>", "deadGain": 0..1, "missingGain": 0..1,
  "curve": 1..4 (integer, default 2) }, "wear": { "field": "<name>", "stainMin": 0..1,
  "stainMax": 0..1 } }`. Motifs need both `count` and `share`.

The run validates these before it starts and stops on any error:

- `curve` is an integer from 1 to 4; `runBlocks` is an integer from 1 to 64.
- `salt` is letters, digits and underscores only.
- A field named by `experience` (`lights.field`, `wear.field`) or by `follow.field` must be
  declared in `fields`.

Level 0's shipped values and its before and after measurements are in `level0-reference.md`.

Connectivity repair erodes exact repetition, so `repetitionIndex` drops even when the look does
not change. Judge repetition by `repetitionSimilarity`.

## Step 3: enforce the bible's bands

```sh
lune run tools/art/BibleFormsCli <slug>
lune run scripts/level.luau sweep <slug> --seeds 20 --forms build/art/<slug>/forms.json
```

`BibleFormsCli` writes one `feel.<metric>` form per band in `feeling.bands`. The sweep's summary
line starts with `0 FAIL,` when every form passes.

GATE: stop unless the sweep ends with `0 FAIL`. If it does not, return to Step 2 with new values.

## Step 4: commit values to the level config

Commit values only after the lore pack has been read and each lore-derived value cites
`{note, revision}`. Level config lives in `config/levels/<slug>/level.json` (Level 0:
`config/levels/level-0/level.json`). Then:

```sh
lune run scripts/gen-config.luau
lune run tests/run.luau
lune run scripts/level.luau sweep <slug> --seeds 20 --forms build/art/<slug>/forms.json
```

GATE: stop unless all of these hold:

- `tests/run.luau` passes.
- The sweep ends with `0 FAIL`.
- The built-in require rows all say PASS: `require.closure`, `require.spawn`,
  `require.clearance`, `require.fallbacks`. `require.exit-reach` shows SKIP on a level with no
  exit markers; that is not a failure.

Show the user the feel table before and after, and the sweep summary.

Once a level carries its layer in config, `sweep <slug> --feel` needs no flags. Use
`--fields` and `--experience` only to try OTHER values.
