-- <name>: <one-line scene spec, e.g. "a moon over still water, ripples and drifting motes">
--
-- Layers (back to front): sky · moon · water · motes · overlay
-- Loop: every motion is periodic in S.period, so frames at 0 and period match.
local floor, abs = math.floor, math.abs

local S = { name = "template", fps = 15, period = 16 }

-- Layout and particles, in dot space, as fractions of the screen. Runs again
-- on every resize, so never cache absolute sizes anywhere else.
function S.init(ctx)
  S.hy = ctx.dh * 0.62 -- horizon
  S.moon = { x = ctx.dw * 0.68, y = ctx.dh * 0.26, r = math.min(ctx.dw, ctx.dh * 2) * 0.07 }
  S.motes = {}
  for i = 1, floor(ctx.dw * ctx.dh / 900) do
    S.motes[i] = {
      x = ctx.hash(i, 1, ctx.seed) * ctx.dw,
      y = ctx.hash(i, 2, ctx.seed) * S.hy,
      phase = ctx.hash(i, 3, ctx.seed),
    }
  end
end

function S.draw(cv, g, t, ctx)
  local d = ctx.d
  local m = S.moon

  -- sky: sparse dim stipple that thickens toward the horizon
  d.fill(0, 0, ctx.dw, S.hy, function(x, y)
    return ctx.hash(x, y, ctx.seed) < 0.05 * (y / S.hy) ^ 2 and 1 or nil
  end)

  -- moon: bright rim, half-lit body, a dim halo
  d.ellipse(m.x, m.y, m.r * 1.6, m.r * 1.6, 1, 0.25)
  d.disc(m.x, m.y, m.r, m.r, 2, 0.45)
  d.ellipse(m.x, m.y, m.r, m.r, 3)

  -- horizon line
  d.line(0, S.hy, ctx.dw, S.hy, 2, 0.8)

  -- water: the moon's reflection as broken horizontal strokes that ripple
  -- with the loop (d.wave keeps it seamless)
  for y = S.hy + 2, ctx.dh - 1, 3 do
    local depth = (y - S.hy) / (ctx.dh - S.hy) -- 0 at the horizon, 1 at the bottom
    local half = m.r * (0.6 + depth * 1.4)
    local shift = d.wave(t, S.period, y / 23) * (2 + depth * 4)
    for x = m.x - half + shift, m.x + half + shift do
      if ctx.hash(floor(x / 3), y, floor(d.loop(t, S.period) * 8)) < 0.7 then
        cv:dot(x, y, abs(x - m.x - shift) < half * 0.4 and 3 or 2)
      end
    end
  end

  -- motes: drift up and fade, wrapping inside the loop
  for _, p in ipairs(S.motes) do
    local k = d.loop(t, S.period) + p.phase
    local y = (p.y - k * S.hy * 0.5) % S.hy
    local x = p.x + d.wave(t, S.period, p.phase) * 3
    cv:dot(x, y, (k * 3) % 1 < 0.5 and 2 or 1)
  end

  -- overlay text (cells, not dots), kept clear of the subject
  g:text(ctx.h - 2, 2, "● REC  " .. os.date("%H:%M"), "RetroDim")
end

return S
