# Critique: judging a prop render

Judge the baked preview (`build/art/<slug>/props/<id>.png`) and the lineup sheet, not the RESULT
line. Open the images. For each prop, score seven axes 0 to 2 and write the round to
`.cache/art/<slug>/props/<id>-review-<n>.md`.

## Rubric

| Axis | 0 | 1 | 2 |
|---|---|---|---|
| **Identity** | cannot name the object | nameable with thought | named at a glance from the silhouette |
| **Proportion and scale** | wrong against the 6-stud bar or the chair | plausible but thick or squat | matches the studied dimensions; thin parts are thin |
| **Construction** | one carved block | some separate parts | parts, gaps, joins and fixings read as assembled |
| **Edges and light** | razor edges, no highlights | bevels present but uniform | edges catch light; curves are smooth in profile |
| **Material truth** | all one plastic | materials differ in colour only | each material differs in colour, gloss and micro surface |
| **Wear with cause** | factory new, or random noise and blotches | wear present but uniform | wear sits where hands, feet, dust and water would put it |
| **Fit to the level** | wrong era, branded, or tells a story | acceptable | period-correct, blank, quietly out of place; palette sits with the set |

Pass: no axis at 0 and a total of 11 or more out of 14.

## For each round

1. Name the single worst axis and the single change that would raise it. Make that change first.
2. Change at most three things per round, so you can see what each did.
3. Re-run the cheapest step that shows the change: geometry changes without `--bake` and a
   `--flat` lineup; material changes with `--bake` and `prop_preview`.
4. Compare the new image with the previous one side by side. If a change made it worse, undo it.

Review file format:

```
# <id> review <n>
image: build/art/<slug>/props/<id>.png
scores: identity 2, proportion 1, construction 2, edges 1, material 1, wear 0, fit 2 = 9/14
worst: wear (uniform blotches on the fabric)
changes: 1) halve fabric macro noise; 2) add scuff band scuff_z=0.4; 3) dull the arm tops
result: <filled in after the re-render>
```

## Common faults and their fixes

| What you see | Cause | Fix |
|---|---|---|
| Looks like a toy | parts too thick, bevels too big, colours too saturated | thin the sheet parts, halve bevels, desaturate by a third |
| Looks like a grey box | no secondary forms | add a plinth, an overhang, a set-back panel, a handle that stands off |
| Looks like plastic everywhere | flat roughness | give each material its own roughness range and break it with dull and dust |
| Camouflage blotches | macro noise too strong or too slow | halve strength, double frequency |
| Dirty in a random way | wear has no cause | remove it, then add one stain or scuff at a time where the cause is |
| Too dark to read | albedo too low, or judged in a dark shot | lift dark materials to at least 0.04-0.06 linear; judge in the preview set |
| Curves look faceted | too few sides in a profile curve | raise sides on that part only |
| Fine detail turned to mush | texel density too low for the detail | coarser detail, or delete hidden faces (`texture-detail.md` section 3) |
| Reads as modern | wrong era | square the corners, add visible fixings, shift colours to the period palette |

## Honesty rule

When you show the user, say which props are weaker and on which axis. Do not describe a prop as
finished if an axis is at 0 or it took the third round to scrape a pass.
