# Guide: from a description to a screensaver scene

## 1. The medium: choose it first

The nixvim screensaver has two procedural media. Picking the wrong one is the most common
failure: a scene can be drawn well and still not look like what was described.

**Braille** (the default) draws on a dot canvas. Each terminal cell holds 2×4 dots, so an 80×24
terminal is a 160×96 dot image. Every lit dot has one of three **levels** (1 dim, 2 mid,
3 bright), mapped to the user's colorscheme over a transparent background. A **text grid**
(`g:text`) places crisp characters over the dots. The vocabulary is dot density, three tones,
crisp text and time. It is good for stylised, line-art, phosphor, abstract and iconic subjects.
It **cannot** look realistic: colour, soft light and materials don't survive three tones of dots,
so a real place comes out as a wireframe.

**Pixels** (`mode = "pixels"`) draws a truecolor picture with two pixels per cell (`▀`): an
80×24 terminal is 80×48 pixels, a 200×55 one 200×110, and the pixels are close to square. The
scene picks its own colours, and the background is opaque. Use it for anything that should look
like a real place or object, or whose identity is colour, light or material.

When in doubt, and the description names a real-feeling place, use pixels.

## 2. Scene spec (write before code)

Turn the description into this spec and show it to the user in 6–10 lines:

| Item | Decide |
|------|--------|
| **Subject** | The one thing that must be recognised, and its silhouette in 2–3 primitive shapes |
| **Framing** | Where the subject sits (thirds, not dead centre unless it's iconic), the horizon line, and the camera height |
| **Layers** | Back (sky, wall, far field), mid (architecture, terrain), front (subject, foreground framing). Note which ones move |
| **Light** | Where the light comes from. The brightest level goes only on light sources, rim light and the focal point |
| **Tone map** | Map each area to level × density, e.g. sky `1@15%`, water `2@30%` with shimmer, subject `unlit` + rim `3` |
| **Motion** | 1 primary motion (the thing you'd notice) plus 1–2 ambient ones (particles, flicker, drift). Give the speed of each |
| **Loop** | `period` in seconds (8–40). Every motion must be periodic in it |
| **Text layer** | Optional: overlays (REC ●, timecode, a sign, a caption) and where they go |
| **Mood words** | 3 words (e.g. *liminal, humid, still*). Use them to settle choices: stillness → slow, sparse motion |
| **Materials** *(pixels)* | Each surface's base colour (hex) and texture (grain, pattern, stains) |
| **Lighting** *(pixels)* | Ambient level, each source (position, colour, falloff, flicker), haze colour and distance |

Translating common descriptive words (for pixels, translate into material and light values instead
of densities):
- *dark, night, empty* → low density everywhere and a single bright source
- *neon, glowing* → level 3 strokes with a level 1 halo (a stippled disc around the stroke)
- *foggy, dreamy* → density falling off with distance (`density = base * (1 - depth)`) and soft edges
  through noise thresholds
- *busy, city, crowd* → repetition with jitter, never uniform grids
- *retro, VHS, found footage* → scanline sweep, occasional horizontal tear, REC overlay, timecode
  (`references/techniques.md` §VHS)

## 3. Write the scene

1. Copy `templates/scene.lua` to `<nixvim>/plugins/ide-lua/lua/retro/scenes/<name>.lua`.
2. In `init(ctx)`, compute the layout in dot space as fractions: horizon `hy = ctx.dh * 0.62`,
   subject box, polygon points, and particle tables (positions from `ctx.hash(i, k, ctx.seed)`).
3. In `draw`, paint **back to front**. Overlap keeps the brightest level, so "occlusion" means
   *not drawing* the back layer inside the front silhouette. Test with `d.inside(poly, x, y)` or
   the subject's own SDF.
4. Leave the subject's interior unlit or very sparse. Define its edge with a rim (level 2–3 on the
   lit side) so it reads against the field.
5. Add the motion last, then check the dot budget.

Keep the file self-contained: no `require` beyond what `ctx` provides (`ctx.d`, `ctx.hash`), and use
`math` only.

## 4. Self-check loop (mandatory)

Render through the real canvas, headless. For a **pixel** scene, `--png` is the only useful view:

```sh
nvim --headless -l $B $F --size 120x36 --t 0,<P/4>,<P/2> --png /tmp/s.png   # then read the PNG
nvim --headless -l $B $F --size 200x55 --t 0 --png /tmp/big.png
```

For a **braille** scene, start with the text frames:

```sh
B=<skill-dir>/scripts/bake.lua
F=<nixvim>/plugins/ide-lua/lua/retro/scenes/<name>.lua
nvim --headless -l $B $F --size 80x24  --t 0,<P/4>,<P/2>
nvim --headless -l $B $F --size 120x36 --t 0
nvim --headless -l $B $F --size 200x55 --t 0,<P*0.999>
```

(`--nixvim DIR` if the repo isn't at `~/nixvim`.) Each frame is printed inside a `+---+` ruler.
Braille text is hard to judge by eye for dense scenes, so **also look at it as an image**:
`nvim --headless -l $B $F --size 120x36 --t 0,<P/4>,<P/2> --png /tmp/s.png`, then read the PNG. It draws every dot at its level, with the frames stacked vertically. Check it
against the **acceptance list**:

1. **Recognisable.** Would someone who heard the description name it from the picture alone? If it
   could be "any corridor" or "any forest", it fails: add the specific traits the description
   leans on (its colours, its light, its odd details). Squint at the 80x24 frame. Does the subject read without being told? If not,
   strengthen the silhouette and cut interior detail.
2. **Not mush.** No large area is a solid wall of `⣿`, and backgrounds read as texture, not noise.
   Random stipple above ~5% everywhere *is* mush. Structure comes from lines and regular patterns.
   In pixel scenes, mush means flat saturated fills or noisy textures: use soft gradients.
3. **Nothing clipped** at any of the three sizes, and the subject keeps its proportions (it is not
   stretched at 200x55).
4. **Motion visible.** Frames at 0, P/4 and P/2 differ where the motion should be, and only there.
5. **Seamless.** The first and last frames of the loop are near-identical.
6. **Text overlays** sit inside the frame and don't cover the subject.
7. **Fast enough.** `nvim --headless -l $B $F --size 200x55 --bench 60` reports `OK`, meaning
   under 1000/fps ms per frame. That bench draws exactly as the screensaver does. A JSON bake is
   slower and is no measure.

Fix and re-bake until all 7 pass. Expect 2–4 iterations, and state which checks failed each round.
If the bench fails, read `references/techniques.md` §Performance before guessing. The usual
causes are LuaJIT trace aborts (sparse tables) and per-dot work that is really per-column.

## 5. Hand over

- Live preview, with no rebuild: in nixvim run `:Screensaver <absolute path to the .lua>`. Any
  key exits.
- Optional fixed-size export:
  `nvim --headless -l $B $F --size 120x36 --json <nixvim>/plugins/ide-lua/lua/retro/scenes/<name>-baked.json`.
  Use it only when the user asks. Baked scenes don't resize, and they get large (~2 KB per frame
  at 120x36).
- Tell the user to commit in the nixvim repo and rebuild (`nix run ~/nixvim`, or their usual
  build), then pick the scene with the palette entry *Screensaver: choose scene*.
- Report: the scene name, the spec in one line, the loop period, which acceptance checks needed
  fixes, and the preview command.

## 6. Editing an existing scene

Read the scene, bake it at 80x24 first so you see what it looks like now, change it, and run the
self-check loop again. Keep its name unless the user asks otherwise.
