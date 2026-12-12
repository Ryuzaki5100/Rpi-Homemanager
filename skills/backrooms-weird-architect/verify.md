# Verify: checks, looking, showing

Nothing is ready until you have run the checks yourself on the merged tip and looked at the
result. Keep three things apart in everything you say: what a worker reported, what you measured,
and what you saw.

## 1. Checks (your own run, on the merged tip)

```sh
lune run tests/run.luau
selene src && stylua --check src scripts tests
lune run scripts/gen-config.luau --check
lune run tools/art/BibleCheckCli <slug>
lune run scripts/level.luau sweep <slug> --seeds 40
lune run scripts/level.luau sweep <slug> --seeds 10 --band <each far band id>
```

All must pass with 0 FAIL. Run the suite in the background and wait for it; do not report a number
from a run that started before the last merge or config change.

Also confirm the add-on rule directly when a round touched shared code: export a plan with the
level's sections removed before and after the change and compare the files byte for byte (or rely
on the existing "absent sections" test, and say which you did).

## 2. Numbers

From the gallery and sweeps, record in the framework doc and tell the user:

- the share of chunks with a composition per band, and on storeys other than the spawn's near the
  spawn;
- the count of distinct families, shapes and arrangements in a far scan;
- the share of any device the user asked to limit (railings, a single prop), with the scan it was
  measured over;
- parts per chunk in the far bands against the budget.

```sh
lune run scripts/level.luau gallery <slug> --seed 1 --count 10
lune run scripts/level.luau gallery <slug> --seed 1 --count 10 --band <id> --json
```

## 3. Looking before Studio

Read the gallery list: are the ten picks ten different things, across bands? If three are the same
family, variety is not there yet, whatever the tests say. If the worker made renders or part
dumps, open them. A render shows shape and blend; it does not show collision, scale against the
player, or how the form reads under the level's light.

## 4. Studio Play

Follow the project's `docs/RUNBOOK.md` and `AGENTS.md` first: find the session with
`list_roblox_studios` (match by `file`, never by window title), check the mode, check the sync
sentinel exists, never run two sync servers. If a Play session is running and may be the user's,
ask before stopping or restarting it.

Use a fixed seed so positions are repeatable. For each form you want to check, take its world
position from the gallery, move the test character there (server-side, anchored while chunks
stream in), then:

| Check | How | Fail when |
|---|---|---|
| It exists and matches the design | capture from the gallery's eye position, and one from above | parts missing, wrong surfaces, floating or buried parts |
| Blend | look at walking surfaces, vertical faces, undersides | any grey or foreign material that is not a configured exception |
| Collision | walk the character into every side of a drop from inside, and along the rim from outside | the character passes through, or drops out of the world |
| Way out | from the bottom of every walkable sunken form, walk out | no route, and the form is not a flagged trap |
| Look-only forms | walk at the barrier all the way round | any gap |
| Traps | drop in; use the project's escape mechanic | cannot escape, or rescue puts the player back in |
| Props | facing, pivot (on the floor, on the wall, hung), size, collision of oversized ones, leaning ones touch the wall | any prop sunk, floating, backwards or blocking the only route |
| Lore features nearby | set pieces, connectors, lore rooms in and around the form | anything moved, clipped, sealed or missing |
| Other lore systems | trigger their dev hooks near the form | they choose a composition or law surface, or a void bridge, as safe ground |
| Multi-storey | visit the top, the middle and the bottom storey; look across | missing floors' edges uncovered, rooms across the gap not lit or not there, stutter when it streams in |
| Near the spawn | walk the spawn storey out to the first band edge | any composition or law inside the familiar band |

Capture what you check. Name captures by form and seed. Helper functions you install in the Play
session are lost when Play restarts; reinstall them.

A faulty form found here goes back to the worker with the seed, storey, position and capture, and
comes back with a test that fails on that case.

## 5. Showing the user

Send:

- 6 to 10 captures of different forms (10 when they asked to see variety), each with seed, storey,
  chunk and world position, grouped by band;
- for a multi-storey form, one capture from each of top, middle and bottom;
- the numbers from section 2;
- a plain list: what is weaker than designed, what was not built, what you did not check in the
  game.

Say "ready to playtest" only when sections 1 and 4 are done for the forms you name. If Studio was
not available, say "tests pass; not looked at in the game" instead.

## 6. What "done" is not

- A worker's "tests green".
- A passing suite when no test exercises the new class of fault. If a bug got past the suite, the
  round owes a test for it.
- A gallery list without a look.
- A render without a walk.
