# Drawing recipes

Braille recipes come first, then pixel mode (truecolor), then performance. In braille scenes,
all coordinates are dots (`ctx.dw × ctx.dh`). `d = ctx.d`, `h = ctx.hash`. Levels: 1 dim, 2 mid,
3 bright. Every snippet is a fragment of `S.draw(cv, g, t, ctx)` unless it says `init`.

## Contents
- Tone and shading
- Silhouettes and occlusion
- Perspective (floors, tiles, corridors)
- Light
- Water
- Particles (rain, snow, dust, fireflies, stars)
- Smoke, fog, clouds
- VHS / found-footage overlay
- Glyph art on the text grid
- Loops and timing
- Perspective interiors (raycast by column)
- Pixel mode: materials, light, haze, camera
- Performance

## Tone and shading

The tone of an area is **level × density**. A usable ramp, darkest first:

| tone | level | density |
|------|-------|---------|
| shadow texture | 1 | 0.04–0.10 |
| dark surface | 1 | 0.2–0.35 |
| mid surface | 2 | 0.25–0.45 |
| lit surface | 2 | 0.5–0.7 |
| highlight | 3 | 0.5–0.9 |
| light source | 3 | 1.0 |

Above about 0.75, density turns into solid `⣿` blocks and loses texture, so keep it for sources.

Gradient, such as a sky that is brighter toward the horizon:
```lua
d.fill(0, 0, ctx.dw, hy, function(x, y)
  local p = y / hy                                 -- 0 top .. 1 horizon
  return h(x, y, ctx.seed) < 0.03 + 0.25 * p * p and (p > 0.8 and 2 or 1) or nil
end)
```

Sphere shading (lit from the upper left):
```lua
d.fill(cx - r, cy - r, cx + r, cy + r, function(x, y)
  local u, v = (x - cx) / r, (y - cy) / r
  local q = u * u + v * v
  if q > 1 then return nil end
  local light = math.max(0, -0.5 * u - 0.5 * v + 0.7 * math.sqrt(1 - q))
  return h(x, y, ctx.seed) < light * light * 0.6 and (light > 0.7 and 3 or 2) or nil
end)
```

## Silhouettes and occlusion

Readability comes from **shape**. Build the subject from 2–6 polygons (`d.poly`) or an inside
test. Leave the interior unlit or sparse at level 1, and draw a **rim** on the lit side.

Occlusion: the canvas only keeps the brightest level, so it never hides anything for you. Skip
back-layer dots inside the front shape yourself:
```lua
-- init: S.body = { {x1,y1}, {x2,y2}, … } as fractions * ctx.dw/dh
d.fill(0, 0, ctx.dw, ctx.dh, function(x, y)
  if d.inside(S.body, x, y) then return nil end    -- hole where the subject stands
  return h(x, y, ctx.seed) < 0.12 and 1 or nil
end)
d.poly(S.body, 1, 0.06)                            -- near-black interior
-- rim on the left edge only (light from the left)
for i = 1, #S.body do
  local a, b = S.body[i], S.body[i % #S.body + 1]
  if a[1] + b[1] < 2 * S.cx then d.line(a[1], a[2], b[1], b[2], 3, 0.9) end
end
```

Use a signed-distance test for soft organic shapes (hair, clouds, hills):
`dist = math.sqrt((x-cx)^2/rx^2 + (y-cy)^2/ry^2) - 1 + 0.15 * d.noise(x/9, y/9)`. Treat `dist < 0`
as inside and `math.abs(dist) < 0.04` as the edge.

## Perspective (floors, tiles, corridors)

One-point perspective from a vanishing point `(vx, vy)`. Floor depth for a screen row `y` below
the horizon is `z = (ctx.dh - vy) / (y - vy)`.
```lua
local vx, vy = ctx.dw / 2, ctx.dh * 0.42
for y = floor(vy) + 1, ctx.dh - 1 do
  local z = (ctx.dh - vy) / (y - vy)               -- 1 at the bottom, large far away
  if (z * 4) % 1 < 0.12 then d.line(0, y, ctx.dw, y, 1, 0.6 / z) end   -- tile rows
end
for k = -12, 12 do                                 -- tile columns radiate from (vx, vy)
  d.line(vx, vy, vx + k * ctx.dw / 8, ctx.dh, 1, 0.5)
end
```
A corridor uses the same idea: four lines from the screen corners toward the vanishing point,
with nested rectangles at depths `z = 1, 2, 4, 8` (`rect size / z`). Dim with distance:
`density / z`.

## Light

- **Flicker** (a fluorescent tube) holds steady most of the time, with short random dropouts that
  repeat each loop:
  ```lua
  local f = floor(d.loop(t, S.period) * 120)       -- 120 "ticks" per loop
  local on = h(f, 7, ctx.seed) > 0.07              -- off ~7% of ticks
  d.rect(x0, y0, x1, y0 + 2, on and 3 or 1, on and 1 or 0.3)
  ```
- **Glow / halo**: a stippled disc at level 1, then level 2 nearer the source, then the source at
  level 3. Density falls with distance: `0.35 * (1 - dist / R)^2`.
- **Light cone** (a lamp, or a window shaft): fill a triangle with `d.poly` at level 1–2, density
  0.15–0.3, and make it a little denser near the source.

## Water

- **Reflection**: mirror the scene above the waterline at `y' = 2 * hy - y`, draw it only on
  every 2nd–3rd row, and shift each row horizontally by `d.wave(t, P, y / 23) * amp`.
- **Shimmer**: `d.noise(x / 14, y / 5, t * 0.6) > 0.62` → level 2. Add `> 0.8` → level 3 for
  glints.
- **Caustics on a pool floor**: `abs(d.noise(x/10, y/10, t*0.5) - 0.5) < 0.03` draws thin bright
  network lines.

## Particles

Precompute particles in `init` and move them in `draw` with modulo wrapping, so the motion loops:
```lua
-- init
S.drops = {}
for i = 1, floor(ctx.dw * ctx.dh / 400) do
  S.drops[i] = { x = h(i, 1, ctx.seed) * ctx.dw, y = h(i, 2, ctx.seed) * ctx.dh, v = 0.7 + h(i, 3, ctx.seed) * 0.6 }
end
-- draw: rain, slanted streaks
local cycles = 6                                   -- drops fall 6 screens per loop
for _, p in ipairs(S.drops) do
  local y = (p.y + d.loop(t, S.period) * cycles * ctx.dh * p.v) % ctx.dh
  local x = (p.x + y * 0.15) % ctx.dw
  d.line(x, y, x + 0.6, y + 3, p.v > 1 and 2 or 1)
end
```
- **Snow**: slower, with sideways sway `x + d.wave(t, P, p.phase) * 3`, and dots instead of lines.
- **Dust or motes**: few, slow, rising, and blinking between levels 1 and 2.
- **Fireflies**: brightness `(d.wave(t, P, phase) + 1) / 2`. Draw at level 3 above 0.8 and level 1
  above 0.3; otherwise skip.
- **Stars**: put the twinkle on a coarse time step `h(i, floor(t * 3), 5) > 0.06` and the parallax
  in `x - t * speed * depth`. With `% ctx.dw` they wrap. For a seamless loop, choose the speeds so
  that `speed * period` is a multiple of `ctx.dw`.

## Smoke, fog, clouds

Value noise with a threshold gives soft blobs, and animating `z` makes them churn:
```lua
d.fill(0, 0, ctx.dw, hy, function(x, y)
  local n = d.noise(x / 28 + t * 0.05, y / 12, t * 0.1)
  if n > 0.62 then return h(x, y, ctx.seed) < (n - 0.62) * 2.2 and 2 or nil end
end)
```
`t * 0.05` drift is not periodic. For a strict loop, move along a circle in noise space instead:
`d.noise(x/28 + cos(2πt/P) * 2, y/12 + sin(2πt/P) * 2)`.

Fog by depth: multiply every layer's density by `1 - fog * depth`.

## VHS / found-footage overlay

```lua
-- scanline band rolling down once per loop
local by = d.loop(t, S.period) * ctx.dh
d.rect(0, by, ctx.dw, by + 2, 1, 0.35)
-- occasional tear: on a few ticks per loop, shift one band of rows
local tick = floor(d.loop(t, S.period) * 60)
if h(tick, 1, 3) < 0.05 then
  local ty = h(tick, 2, 3) * ctx.dh
  d.rect(0, ty, ctx.dw, ty + 3, 2, 0.5)
end
-- REC + timecode (text grid, cells). The blink is on a 1 s step.
local blink = floor(t) % 2 == 0 and "●" or " "
g:text(1, 2, blink .. " REC", "RetroBright")
g:text(ctx.h - 2, ctx.w - 13, os.date("%H:%M:%S"), "RetroMid")
g:text(1, ctx.w - 12, "CAM 01", "RetroDim")
```
Corner brackets (`┌ ┐ └ ┘`) at the four corners make it read as a viewfinder.

## Glyph art on the text grid

For small, crisp motifs (a sign, a logo-like emblem of your own, a cursor), write multi-line
strings with `g:text` per row, centred from `ctx.w`:
```lua
local art = { "╔══════╗", "║ EXIT ║", "╚══════╝" }
local col = floor(ctx.w * 0.8 - #art[1] / 2)       -- note: use display width for non-ASCII
for i, l in ipairs(art) do g:text(floor(ctx.h * 0.2) + i, col, l, "RetroBright") end
```
The text grid covers the dots underneath, so keep it small.

## Loops and timing

- Make every motion periodic in `S.period`: `d.loop(t, P)` (0..1), `d.wave(t, P, phase)`, or an
  integer number of cycles per loop.
- Slow is calm: ambient motion should take 4–20 s per cycle. Use one primary motion that is
  faster and noticeable.
- To stagger particles, use a per-particle `phase = h(i, 3, ctx.seed)` added to the loop position.
- Twinkle and flicker run on coarse integer steps (`floor(loop * N)`), not per frame, so they
  don't strobe.

## Perspective interiors (raycast by column)

For a room or corridor (floor, ceiling, walls standing floor to ceiling), don't run one branchy
per-dot shader. Cast **one ray per screen column**: the wall it meets, at depth `wz`, covers the
rows `vy - f*(CEIL-EYE)/wz .. vy + f*EYE/wz`, with ceiling above and floor below. Then run three
tight loops per column, one per surface. Everything that depends only on the column (the wall hit,
the position along the wall, edge tests, the horizontal part of a wallpaper pattern) is computed
once per column. Depth per row is `z = (CEIL-EYE)*f/(vy-sy)` for the ceiling and
`z = EYE*f/(sy-vy)` for the floor, with world `X = (sx-vx)/f * z`. `scenes/level-0.lua` in nixvim
is a worked example: a 1-point office interior with troffers, wallpaper patterns and haze.

## Pixel mode: materials, light, haze, camera

Realism in pixel mode comes from **light on materials**, not from detail. Every pixel is
`material × irradiance`, then haze, then a camera grade. `scenes/level-0.lua` in nixvim does all of
the following.

- **Materials** are real colours taken from the description or a reference palette, as float
  triples made once at load (`hex("#E3D478")`). Patterns (wallpaper, tiles, planks) mix the base
  colour toward a second ink colour by a small amount (`ink` 0.3–0.6). High-contrast patterns look
  printed on, not part of the surface.
- **Irradiance** = a strong ambient term (0.5–0.7 for flat, high-key interiors; 0.1–0.3 for night)
  plus each source's falloff `I / (1 + k·d²)`, weighted by how much the surface faces it. Sum only
  the sources within range (look them up by grid cell; don't loop over all of them).
- **Emitters** (lamps, screens, windows) are drawn at `e > 1`, so they clip to near-white. That is
  what reads as "glowing" in 8-bit colour.
- **Contact darkening**: multiply by `0.85 + 0.15·smooth(0, 0.5, height)` near floors and inside
  corners. It is cheap, and it removes the floating look.
- **Haze**: `col = col + (HAZE - col) · (1 - exp(-max(z - z0, 0) / L))`. Its colour sets the mood:
  warm milky for interiors, blue-grey for outdoors, black only when the description says dark.
- **Texture without shimmer**: precompute a per-pixel grain table in `init` and scale it down with
  distance (`(1 - min(z / 9, 1))`), so near surfaces have tooth and far ones stay smooth. Never
  draw fresh random noise every frame: it crawls, and it churns the highlight cache.
- **Antialiased lines** (grids, seams): compare against `max(width, pixelFootprint)`, where the
  footprint is `z / f`, and blend by `width / thatMax`, so lines fade into the surface with distance
  instead of aliasing into moiré.
- **Camera**: a vignette `1 - 0.5·r²`, a slow handheld sway of the vanishing point (periodic in the
  loop), and an optional soft rolling brightness band. Put text overlays in with
  `px:text(row, col, s, 0xRRGGBB)`; they sit on the picture's own colour.
- **Flicker** of a source changes both the emitter's look and its contribution to irradiance, so
  the room dims with it. That is what sells it.

Check pixel scenes only through `bake.lua --png`. Text output is just `▀` cells.

## Performance (Raspberry Pi 5, LuaJIT, 15 fps)

- `d.fill` costs `width × height` dot shader calls. Limit it to the region that needs it. A
  full-screen fill at 200×55 is 88k calls, so do at most one of them.
- Precompute every static layout (polygons, star positions, tile rows) in `init`.
- No table creation inside per-dot functions. Hoist the locals (`local floor = math.floor`).
- **LuaJIT must be able to compile the hot loop.** A table indexed with `0` or negative keys (a
  "mixed sparse/dense table") aborts the trace, and the whole shader falls back to the interpreter.
  Make lookup tables 1-based and dense (`grid[floor(x) + OFFSET]`). To see aborts, run the scene with
  `require("jit.v").on("-")` and grep for `NYI`.
- Many branches per dot split the code into dozens of side traces. Restructure by surface or by
  column (see §Perspective interiors) instead of one shader full of `if`s. That restructure took
  one scene from 74 to 34 ms/frame at 200x55.
- Precompute per-dot random thresholds once in `init`
  (`S.dither[y*dw+x+1] = ctx.hash(x, y, ctx.seed)`) instead of calling `hash` (a `sin`) per dot
  per frame.
- Measure with `nvim --headless -l scripts/bake.lua <scene> --size 200x55 --bench 60`. It draws
  exactly as the screensaver does and prints ms/frame against the fps budget.
