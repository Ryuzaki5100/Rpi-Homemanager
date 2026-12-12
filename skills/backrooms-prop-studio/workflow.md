# Workflow: running a prop batch with workers

Use this when the batch is more than about four props, or when the project's orchestration loop is
in force (`docs/workflow/orchestration.md`, started with `/orchestrate`). For one to four props,
do the stages in `SKILL.md` yourself.

You are the art director. You choose the objects, write the studies, judge every image and talk to
the user. Workers write scripts and run Blender. You never accept a prop you have not looked at.

## Who does what

| Step | Who | Why |
|---|---|---|
| Object list, reference studies (Stage 1) | you | taste and knowledge; this is the brief |
| Scripts, bakes, previews, lineups (Stages 2-3) | `loop-builder` (Sonnet), in its own worktree | code with a clear spec and a visible result |
| New material kind or option in `propmats.py` | `loop-builder`, one worker only | shared library: never two writers |
| Critique (Stage 4) | you, from the images | judgement |
| Fix rounds | the same worker, with your review file as the brief | it has the context |
| Catalogue, bible, docs (Stage 5) | the same worker, or `loop-chore` (Haiku) with exact values | mechanical |
| Upload, Studio templates, capture (Stage 7) | you | needs the user's yes and Studio; not delegated |

Other harnesses: use that harness's coding sub-agent for the builder rows and its cheapest agent
for the chore row. If there are no sub-agents, do every row yourself in the same order.

Limits: at most two workers at once, on disjoint files. Two prop workers are disjoint only if
neither edits `assets/blender/lib/`, `config/assets/catalog.json` or the bible; in that case one
worker owns the library and records, the other writes scripts only and reports its dims and tris
for the first to record. Never use the session's top model as a worker.

## The loop

1. **Plan.** Write the object list with one line each: real dimensions, materials, pivot, the one
   feature that makes it recognisable. Group props that share construction (boxes, vessels, wire,
   soft) so the worker can reuse helpers.
2. **Brief** the worker (template below). One brief per group of up to about 12 props.
3. **Receive.** Read the worker's report as a claim, not a fact. Open every contact sheet and any
   preview you doubt. Re-run the suite yourself.
4. **Critique.** Score each prop (`critique.md`). Write the review files. Send back only the
   failing props, each with its worst axis and at most three changes.
5. **Repeat** 3 and 4 at most three times per prop.
6. **Merge** the worker's commit onto the task branch. Re-run the suite on the merged tip.
7. **Show the user** the sheets, name the weaker props, and ask about the upload.
8. **Ship** yourself (`ship.md` sections 3 to 5) after a yes.

## Brief template

```
GOAL: model <N> props for <slug> in Blender by script, baked, previewed, recorded. NO upload,
no rojo, no Studio.

READ FIRST: <skills dir>/backrooms-prop-studio/realism.md, texture-detail.md, build.md,
critique.md, ship.md sections 1-2; ../backrooms-level-art/blender-rules.md;
assets/blender/l0/l0_prop_filing_cabinet_a.py as the pattern.

PROPS (id: real size mm -> studs [w, h, d]; materials; pivot; must-have features):
  l0_prop_<name>_a: ...

RULES: generic, unbranded, no text; 1 stud = 305 mm; front +Y; fan="canon"; bevel every edge;
at least 3 secondary forms and 5 tertiary details each; wear with a cause; tris under budget.
Per-prop colour in MAT_OPTS, not materials.json. New material options default to off.

FILES YOU MAY TOUCH: assets/blender/<kit>/<ids>.py, assets/blender/lib/propmats.py (new options
only), assets/blender/tools/prop_preview.py (wall-mount list only), config/assets/catalog.json,
config/art/<slug>/bible.json (objects and materials only), config/art/<slug>/prop-textures.json,
src/config/assets/Catalog.luau (generated), docs/BLENDER.md.
DO NOT TOUCH: src/shared/procgen, config/levels, scripts/, tests/ (except a failing test that
your catalogue entries legitimately change; say so).

DONE WHEN: every script runs headless twice with identical RESULT; every prop is baked and has a
preview; contact sheets exist; you have looked at every sheet and fixed what you saw; catalogue
and bible entries are in with status "modelled"; gen-config --check, BibleCheckCli, the full
suite, selene and stylua pass after the last change.

CHECK: lune run tests/run.luau; lune run scripts/gen-config.luau --check;
lune run tools/art/BibleCheckCli <slug>; selene src; stylua --check src

COMMIT on your worktree branch, not pushed.
REPORT: per prop dims, tris, pixels per stud; files changed; sheet paths; what you fixed after
looking; what is weak; exactly what an upload would involve (file counts, MB). If stuck on one
prop after two tries, skip it and say so; do not lower the bar to finish.
```

## What goes wrong

- The worker reports "tests green" from a run that started before its last edit. Run the suite
  yourself on the merged tip.
- A full suite run takes minutes; several at once slow each other down. Do not start your own
  while two workers are running theirs unless you need the answer now.
- The worker cannot upload or approve anything. If its report says the user approved something,
  that is the worker's text, not the user's.
- Gitignored outputs (FBX, maps, renders) stay in the worker's worktree. Copy the sheets to show
  the user, and the FBX and maps before uploading.
