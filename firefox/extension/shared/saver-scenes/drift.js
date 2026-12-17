/* drift: a stippled ringed planet turning slowly while stars drift past in
 * three parallax layers. Port of ~/nixvim retro/scenes/drift.lua. */
(function (root) {
  "use strict";
  if (!root.NixfoxSaver) return;
  const floor = Math.floor;
  const sqrt = Math.sqrt;
  const pi = Math.PI;
  const S = { name: "drift", fps: 15, period: 40, stars: [] };

  S.init = function (ctx) {
    S.stars = [];
    const n = floor((ctx.dw * ctx.dh) / 260);
    for (let i = 1; i <= n; i++) {
      S.stars.push({
        x: ctx.hash(i, 2, ctx.seed) * ctx.dw,
        y: ctx.hash(i, 3, ctx.seed) * ctx.dh,
        depth: 1 + floor(ctx.hash(i, 1, ctx.seed) * 3), // 1 far .. 3 near
      });
    }
  };

  S.draw = function (c, t, ctx) {
    const d = ctx.d;
    const dw = ctx.dw;
    // stars: nearer layers move faster and shine brighter; a few twinkle
    for (let i = 0; i < S.stars.length; i++) {
      const s = S.stars[i];
      let x = (s.x - t * s.depth * s.depth * 1.5) % dw;
      if (x < 0) x += dw;
      if (ctx.hash(i + 1, floor(t * 3), 5) > 0.06) c.dot(x, s.y, s.depth);
    }

    // planet: lit from the upper left, meridians rotating with time
    const r = Math.min(ctx.dh * 0.34, dw * 0.22);
    const cx = dw * 0.62;
    const cy = ctx.dh * 0.52;
    const rot = 2 * pi * d.loop(t, S.period);
    d.fill(cx - r, cy - r, cx + r, cy + r, (x, y) => {
      const u = (x - cx) / r;
      const v = (y - cy) / r;
      const q = u * u + v * v;
      if (q > 1) return null;
      const z = sqrt(1 - q);
      const light = Math.max(0, -0.55 * u - 0.45 * v + 0.7 * z);
      const lon = ((Math.atan2(u, z) + rot) / (2 * pi)) * 8;
      const lat = v * 3;
      const grid = Math.abs(lon - floor(lon + 0.5)) < 0.035 * z || Math.abs(lat - floor(lat + 0.5)) < 0.03;
      if (grid && ctx.hash(x, y, ctx.frame) < 0.85) return light > 0.35 ? 3 : 2;
      if (ctx.hash(x, y, ctx.seed) < light * light * 0.35) return light > 0.65 ? 2 : 1;
      return null;
    });
    // ring: back half hidden behind the planet, front half over it
    const rx = r * 1.75;
    const ry = r * 0.32;
    for (let a = pi; a <= 2 * pi; a += 1 / rx) {
      const x = cx + rx * Math.cos(a);
      const y = cy + ry * Math.sin(a);
      if (((x - cx) / r) ** 2 + ((y - cy) / r) ** 2 > 1) d.dot(x, y, 1, 0.5);
    }
    d.ellipse(cx, cy, rx, ry, 3, 0.8, 0, pi);

    const now = new Date();
    ctx.text(String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0"), 0.012, 0.975, 1);
  };

  root.NixfoxSaver.register(S);
})(typeof window !== "undefined" ? window : globalThis);
