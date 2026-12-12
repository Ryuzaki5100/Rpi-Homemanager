# Workflow: directing coding sub-agents

You design and judge. Sub-agents write the code. This file is the loop, the brief, and the review.
It follows the project's `docs/workflow/orchestration.md` (the 10-80-10 loop); where that file and
this one differ, that file wins.

## 1. Roles

| Work | Who | Notes |
|---|---|---|
| Lore, bible, norms audit, idea cards, round plan | you | the creative and architectural decisions are never delegated |
| Finding where something lives, summarising a module or a test log | `Explore` or `loop-scout` (Haiku) | cheap; ask for paths and line numbers |
| Families, shapes, edge treatments, arrangements, laws, operators, schema, specs, CLI | `loop-builder` (Sonnet) | the default coder; give it a contract brief |
| Mechanical edits: config values you dictate, docs text, formatting, commit with a given message | `loop-chore` (Haiku) | only with an exact spec |
| Cross-module design under the pins: multi-storey reservations, cross-storey caches, a seam or determinism bug with no known cause | `loop-expert` (Opus) | only after Sonnet failed the step twice with your guidance, or when the step cannot be specified up front. Write the one-line reason in the task list before spawning it |
| Reviewing generation code with fresh context | `loop-reviewer` (your own model) | for any change to layout, carving, collision, caches or pins, and any large diff |
| Studio Play checks, captures, talking to the user | you | not delegated |

Other harnesses (OpenCode and the like): map the builder to the standard coding agent, scout and
chore to the cheapest agent, the reviewer to a fresh session of your own model. With no
sub-agents at all, do the steps yourself in the same order and keep the same gates.

Hard limits: at most two workers at once, and only on disjoint files. Two workers must never both
edit `Compositions.luau`, `CompositionKit.luau`, the level config, the schema or the same spec.
When a round needs both, run them one after the other. Workers work in their own worktree and
commit there; you merge. Workers never push, never merge, never upload, never touch Studio.
Nothing a worker writes carries the user's authority.

## 2. The loop

1. **Plan the round.** 3 to 6 idea cards (`design-language.md` section 6), ordered. For each:
   where it goes (`generator.md` section 4), the pins it touches (section 5), the test that proves
   it. Decide what is one brief: cards that touch the same files go to the same worker.
2. **Scout** anything you are unsure of (does this Kit builder exist, what does this test assert)
   with a cheap reader before writing the brief. A brief that cites a function that does not exist
   wastes a round.
3. **Brief** (template below). Include the user's own words that drove the work.
4. **While the worker runs**, do not poll it and do not start a duplicate. Do the parts that do
   not depend on it: bible `violations` text, the framework doc outline, Studio set-up.
5. **Hand-back.** Read the report as a claim. Then, in this order:
   a. read the diff (`git show --stat`, then the generation files);
   b. send the diff to the reviewer when it touches layout, carving, collision, caches or pins;
   c. merge (cherry-pick) onto the task branch; fix the commit trailer if the project requires one;
   d. run the full suite, selene, stylua, `gen-config --check` yourself on the merged tip;
   e. run the sweeps and the gallery (`verify.md`);
   f. look: renders the worker made, then Studio Play.
6. **Send back** failures to the same worker, each as: what you saw, where (file and line, or seed
   and position), what must be true instead, and the test that should have caught it. A fix always
   comes with a test for that class of fault.
7. **Stop conditions.** Two failed fix rounds on the same step: re-plan the step smaller, or
   escalate with a logged reason. Three rounds on a whole design: tell the user what does not work
   and why.
8. **Show the user** (`verify.md` section 5), then record (`SKILL.md` stage 6).

One round, one commit. A round that mixes a safe widening of variety with a risky structural
change is split in two, safe part first.

## 3. Brief template

```
ROLE: you implement one round of far-band architecture for <slug> in the procedural generator.
You write Luau and tests. You do not design new forms beyond the cards below.

WHY (the owner's words, <date>): "<quote>". What this means: <one or two lines>.

READ FIRST:
- docs/art/framework.md, section "Far-band architecture" (current truth)
- <skills dir>/backrooms-weird-architect/generator.md (structure and pins)
- src/shared/procgen/field/{Compositions,CompositionFamilies,CompositionKit}.luau
- tests/procgen/compositions.spec.luau

BUILD (in this order; commit a sound slice before widening):
1. <card name>: <form in studs, variation, band, safety class, knobs>.
   Goes in: <file, function>. Config: <section.key = default>. Test: <what must fail without it>.
2. ...

PINS YOU MUST KEEP (each stays tested; add a test where you add a risk):
- absent section => byte-identical layouts, plan and fingerprint
- pure in seed/config/coords; any chunk or storey order agrees
- off the edge ring, set pieces and their door ring, connectors, transitions, voids, pits, the
  spawn, and every zone not in `zones`
- walk graph whole; new floors in it; steps and slopes climbable
- collidable sides from floor to rim on every side; barriers where look-only
- blend rule: floor / wall / ceiling records by role; exceptions only as configured
- <device> share <= <bound>, measured over <scan>
- <any pin specific to this round>

FILES YOU MAY TOUCH: <list>
DO NOT TOUCH: <list: other systems, lore hosts, voids unless stated, assets/, the place file>

CONFIG AND SCHEMA: new keys are optional with defaults that reproduce today's output; add them to
config/schema.json as a small textual addition (no reformat); run gen-config; commit the generated
file.

DONE WHEN:
- the cards are built, each with its test, and the grammar test's counts went up by <n>
- lune run tests/run.luau passes (run it after your last edit, and say the count)
- selene src: 0 warnings; stylua --check src scripts tests: clean; gen-config --check: 0 failures
- sweep <slug> --seeds 40: 0 FAIL; band sweeps (10 seeds each): 0 FAIL
- gallery output for seed 1 with at least <n> picks showing the new forms, and renders or part
  dumps you have looked at
- docs/art/framework.md updated: what was built, measured numbers, what is not built

REPORT (as claims I will check): commit hash; test counts; measured shares; files changed; where
to look (seed, storey, chunk, world position per new form); what only a play session can judge;
what you are unsure about; what is a slice and what is not built. If you changed an existing test,
say which and why.

WHEN STUCK: if a pin cannot be kept, stop and report the conflict with the smallest example. Do
not weaken a test, do not widen an exception, do not skip a lore feature to make room.

COMMIT on your worktree branch with the project's trailer. Do not push.
```

## 4. Review checklist (you, or the reviewer you brief)

Ask the reviewer to find faults, not to approve. Give it the diff, the pins and these questions:

1. Can a player fall out of the world, or into a space with no exit that is not a flagged trap?
   Trace one sunken form's sides on all four edges, including where it meets a wall and where the
   storey below is also sunken.
2. Is any decision made from something other than seed, config and coordinates: iteration order of
   a table, a cache's contents, a neighbour's built layout, `math.random`, time?
3. Does anything write to the edge ring, or read across a chunk border?
4. Is every reserved thing checked before carving: set pieces with their ring, connectors, voids,
   pits, zones?
5. Is every new config key optional, defaulted to today's behaviour, validated, and in the schema?
6. Do the new tests fail without the change? Would any test still pass if the new code did
   nothing at all (a silent no-op)?
7. Are part kinds prefixed and carrying `feature`? Are pit and pocket parts excluded from rescue
   ground?
8. Is any claim in the docs false (a band guarantee, a measured number)?
9. Cost: new layouts per chunk, cache growth, parts per chunk.

Faults already seen in this project, worth asking about every time: sunken forms with no side
collision; a lore system choosing a composition surface as safe ground; uncached cross-storey
layouts; a renderer helper returning the wrong table so a whole class of chunk failed to build
while every test passed; props that were "placed" in a report and never emitted; props standing
inside each other; a guarantee in the docs that the code did not keep.

## 5. Budget

Your own tokens go to design, briefs, review and looking. If you are reading generator files line
by line or writing Luau, you are doing a worker's job at the wrong price: stop and brief it. Do a
step yourself only when it is smaller than its brief (a one-line fix you can verify at once).
Full test runs take minutes and slow each other down; avoid running yours while two workers are
running theirs unless you need the answer now.
