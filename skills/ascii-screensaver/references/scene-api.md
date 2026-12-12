# Scene API (mirror of nixvim `plugins/ide-lua/lua/retro/scenes/README.md`; that file wins if they differ)

Every file in nixvim's `lua/retro/scenes/` directory is a scene for the idle screensaver
(`lua/retro/saver/`). The file name is the scene name: `:Screensaver <name>`
plays it, and the palette's *Screensaver: choose scene* lists it. Scenes are
re-read from disk on every play, and `:Screensaver /path/to/scene.lua` plays
one that isn't bundled yet.

There are two kinds of procedural scene:

- **Braille** (the default): dots and text in three **levels** (1 dim, 2 mid,
  3 bright) of the active colorscheme, over a transparent background. It suits
  stylised, line-art and phosphor looks.
- **Pixels** (`mode = "pixels"`): a truecolor picture with its own palette, two
  pixels per cell (`▀`). It suits anything that should look realistic: light,
  materials and colour. It does not follow the colorscheme, and its background is
  opaque.

## Procedural scene (`<name>.lua`)

```lua
local S = { name = "pool", fps = 15, period = 12 }

function S.init(ctx) end              -- optional; runs again on every resize

function S.draw(cv, g, t, ctx)        -- one frame; t = seconds since start
  ctx.d.disc(ctx.dw / 2, ctx.dh / 2, 20, 20, 2, 0.4)
  g:text(1, 2, "REC ●", "RetroBright")
end

return S
```

| field    | meaning |
|----------|---------|
| `fps`    | frames per second (default 15; 2 while the terminal is unfocused) |
| `period` | loop length in seconds; a seamless loop should repeat every `period` (also the default bake length) |
| `init`   | precompute layouts and particle tables, sized from `ctx` |
| `draw`   | draw the frame. The canvas is cleared before every call |

**`cv`** is the braille dot layer (`retro/canvas.lua`): `cv:dot(x, y, level)`
lights one dot. Dot space is `ctx.dw × ctx.dh` (2 × 4 dots per cell, so dots
are close to square). Off-screen dots are ignored, and the brightest level
wins when dots overlap.

**`g`** is a text grid (`canvas.grid`): `g:text(row, col, str, hl_group)`
writes characters in cells, over the dots. Use `RetroDim`, `RetroMid`,
`RetroBright`, or any highlight group the colorscheme defines.

**`ctx`**: `w`, `h` (cells), `dw`, `dh` (dots), `seed` (random per play),
`frame`, `hash(x, y, seed)` (stable pseudo-random value in `[0, 1)`), and
`d`, the helpers in `retro/saver/draw.lua`:

| helper | draws |
|--------|-------|
| `d.dot(x, y, lvl, density?, seed?)` | one dot, kept with probability `density` |
| `d.line(x1, y1, x2, y2, lvl, density?, seed?)` | a straight line |
| `d.ellipse(cx, cy, rx, ry, lvl, density?, a0?, a1?, seed?)` | an outline or arc |
| `d.disc(cx, cy, rx, ry, lvl, density?, seed?)` | a filled ellipse |
| `d.rect(x0, y0, x1, y1, lvl, density?, seed?)` | a filled box |
| `d.poly({{x,y},…}, lvl, density?, seed?)` | a filled polygon |
| `d.fill(x0, y0, x1, y1, fn)` | a per-dot shader: `fn(x, y)` returns a level or nil |
| `d.inside(pts, x, y)` | point-in-polygon test |
| `d.noise(x, y, z)` | smooth value noise in `[0, 1)`; animate through `z` |
| `d.wave(t, period, phase?)` | `sin` over a seamless loop |
| `d.loop(t, period)` | position in the loop, `0..1` |
| `d.smooth(p)` | smoothstep |

`density < 1` stipples through `hash`, so it gives shading, fog and dithering
for free. The pattern is fixed by default; pass `seed = ctx.frame` for a
shimmer that changes every frame.

## Pixel scene (`<name>.lua`, `mode = "pixels"`)

```lua
local S = { name = "bay", mode = "pixels", fps = 12, period = 20 }

function S.init(ctx) end              -- optional; ctx.pw x ctx.ph pixels

function S.draw(px, t, ctx)
  for y = 0, ctx.ph - 1 do
    for x = 0, ctx.pw - 1 do
      px.buf[y * ctx.pw + x + 1] = ctx.c.rgb(x / ctx.pw, y / ctx.ph, 0.4)
    end
  end
  px:text(1, 2, "REC", 0xF4F1E4)
end

return S
```

The picture is `ctx.pw × ctx.ph` (columns × 2·rows), and its pixels are close to
square. Write every pixel each frame: `px.buf[y*pw + x + 1] = colour`, or
`px:set(x, y, colour)`. Colours are packed `0xRRGGBB` ints; `ctx.c` builds them:

| helper | does |
|--------|------|
| `c.rgb(r, g, b)` | floats 0..1 (clamped) to a packed colour |
| `c.split(col)` | packed colour to r, g, b floats |
| `c.hex("#E3D478")` | r, g, b floats (call once in `init`) |
| `c.mix(a, b, t)` | blend two packed colours |
| `px:text(row, col, s, colour)` | text in cells, over the picture's own colour |

At render time, colours are quantised to 5 bits per channel through a fixed 2×2
ordered dither, and each `(top, bottom)` pair becomes a cached highlight group.
Avoid per-frame random noise over the whole picture: it churns that cache. Use a
fixed grain precomputed in `init` instead. `ctx.d` (noise, wave, loop, smooth)
and `ctx.hash` work as in braille scenes. `scenes/level-0.lua` is a worked
example: a raytraced office bay with materials, fixture lighting and haze.

## Baked scene (`<name>.json`)

```json
{ "name": "pool", "fps": 10, "w": 120, "h": 36,
  "frames": [["line", "…"], …],
  "levels": [["0123…", "…"], …] }
```

Each frame is a list of lines of width-1 characters. They are centred, and
cropped or letterboxed to the terminal size. `levels` is optional: one digit
(0–3) per character. Without it, every non-space character is bright. A
procedural scene can be baked with the `ascii-screensaver` skill's
`scripts/bake.lua --json`.
