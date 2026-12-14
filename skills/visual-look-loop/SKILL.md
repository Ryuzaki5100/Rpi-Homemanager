---
name: visual-look-loop
description: Use whenever an image, render, game frame or in-engine look must match a target look - lighting, colour grade, surface colours, materials, fog, camera or VHS effects, props - in any game or project (Roblox Studio, Blender, any engine). Gathers references (project media plus an internet search), measures them and the engine's own captures as numbers, changes values live, captures again, and loops until the measured ratios match, then writes config. Use when the user says it does not look right, not liminal, too warm, the colours are off, compare with the references, or asks for visual perfection.
---

# visual-look-loop

A look is done when it **measures** like the references, not when it looks fine at a glance. Loop
until the numbers and the side-by-side agree; then the owner's eye is the last gate.

## Loop

1. **References.** Project media first (lore packs, the user's refs folder), then an internet search
   (WebSearch / firecrawl) for more photos, footage frames or renders of the target and of the real
   place it imitates. Analysis only: nothing found ships; ask before any download. Put 6–9 on one
   contact sheet (ffmpeg `hstack`/`vstack`, then `vstack`) and look at every one.
2. **Measure references** with `measure.sh IMAGE label:x:y:w:h ...` (this folder; ffmpeg + xxd).
   The first box is the anchor (usually the main wall). Read ratios to the anchor and hue (G/R),
   never absolutes: exposure differs per photo, surface relations do not.
3. **Capture the engine** at player or camera height with its post-process on (Roblox:
   `screen_capture` in Play; Blender: `look` / a render) in 2–3 places; measure the same surfaces.
4. **Name the gap in numbers** ("ceiling 0.95 of wall, refs 0.80").
5. **Change one group live** (Roblox: client `execute_luau`; Blender: shader inputs / light
   settings), capture, measure. Repeat 3–5. Remember late-streamed or unedited parts still show the
   old values: measure only what you changed, or restart.
6. **Write to config**, update test pins with a comment carrying the measured targets, run the suite.
7. **Show the owner** the capture beside the references with the numbers. Each new remark becomes a
   new measured target in step 4; keep looping.

## Rules

- Never declare a look done on feel or one capture.
- Keep a table of reference ratios in the project (doc or pin comment) so the next agent starts from
  numbers.
- Do not send input while the user is playing; captures are fine.
- Projects may carry their own copy of `measure.sh` and a look-loop doc (Noclip Protocol:
  `tools/look/measure.sh`, `docs/workflow/look-loop.md`).
