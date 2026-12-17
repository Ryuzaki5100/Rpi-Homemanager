/* gothic-l: a blackletter capital L floats in the dark while three parallax
 * star layers drift past. Light circles the letter once per 40 s loop; a
 * diagonal sheen sweeps across it. Port of ~/nixvim retro/scenes/gothic-l.lua,
 * using the Cloister Black L outline generated at Nix build time into
 * shared/glyph-data.js (window.NIXFOX_GOTHIC_L).
 */
(function (root) {
  "use strict";
  if (!root.NixfoxSaver) return;

  const floor = Math.floor;
  const sqrt = Math.sqrt;
  const cos = Math.cos;
  const sin = Math.sin;
  const pi = Math.PI;
  const min = Math.min;
  const max = Math.max;
  const S = { name: "gothic-l", fps: 15, period: 40 };
  let G = null;

  S.available = () => !!(root.NIXFOX_GOTHIC_L && root.NIXFOX_GOTHIC_L.outline);

  S.init = function (ctx) {
    const glyph = root.NIXFOX_GOTHIC_L;
    const hash = ctx.hash;
    const seed = ctx.seed;
    const dw = ctx.dw;
    const dh = ctx.dh;
    const aspect = glyph.aspect;
    const outline = glyph.outline;
    // --- geometry ---------------------------------------------------------
    const gh = min(dh * 0.80, (dw * 0.62) / aspect);
    const gwid = gh * aspect;
    const pad = 3;
    const mw = floor(gwid) + pad * 2 + 1;
    const mh = floor(gh) + pad * 2 + 1;

    // mask: dense row-major grid, nonzero winding scanline fill.
    const mask = new Uint8Array(mw * mh);
    const edges = [];
    for (const c of outline) {
      const n = c.length / 2;
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        edges.push([
          c[2 * k] * gh + pad,
          c[2 * k + 1] * gh + pad,
          c[2 * j] * gh + pad,
          c[2 * j + 1] * gh + pad,
        ]);
      }
    }
    for (let y = 0; y < mh; y++) {
      for (let sub = 0.2; sub <= 0.8; sub += 0.3) {
        const sy = y + sub;
        const xs = [];
        for (const e of edges) {
          const y0 = e[1];
          const y1 = e[3];
          if ((y0 <= sy && y1 > sy) || (y1 <= sy && y0 > sy)) {
            xs.push([e[0] + ((sy - y0) / (y1 - y0)) * (e[2] - e[0]), y1 > y0 ? 1 : -1]);
          }
        }
        xs.sort((a, b) => a[0] - b[0]);
        let wind = 0;
        for (let k = 0; k < xs.length - 1; k++) {
          wind += xs[k][1];
          if (wind !== 0) {
            const from = max(0, floor(xs[k][0]));
            const to = min(mw - 1, floor(xs[k + 1][0]));
            for (let x = from; x <= to; x++) mask[y * mw + x] = 1;
          }
        }
      }
    }
    // Trace the outline too so serifs and stroke ends never drop out.
    for (const e of edges) {
      const steps = floor(sqrt((e[2] - e[0]) ** 2 + (e[3] - e[1]) ** 2) * 2) + 1;
      for (let s = 0; s <= steps; s++) {
        const x = floor(e[0] + ((e[2] - e[0]) * s) / steps);
        const y = floor(e[1] + ((e[3] - e[1]) * s) / steps);
        if (x >= 0 && x < mw && y >= 0 && y < mh) mask[y * mw + x] = 1;
      }
    }

    // Chamfer distance to the outside, two passes.
    const INF = 1e9;
    const dist = new Float32Array(mw * mh);
    for (let i = 0; i < mw * mh; i++) dist[i] = mask[i] === 1 ? INF : 0;
    const at = (x, y) => {
      if (x < 0 || x >= mw || y < 0 || y >= mh) return 0;
      return dist[y * mw + x];
    };
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const i = y * mw + x;
        if (dist[i] > 0) {
          dist[i] = min(
            dist[i],
            at(x - 1, y) + 1,
            at(x, y - 1) + 1,
            at(x - 1, y - 1) + 1.4,
            at(x + 1, y - 1) + 1.4
          );
        }
      }
    }
    for (let y = mh - 1; y >= 0; y--) {
      for (let x = mw - 1; x >= 0; x--) {
        const i = y * mw + x;
        if (dist[i] > 0) {
          dist[i] = min(
            dist[i],
            at(x + 1, y) + 1,
            at(x, y + 1) + 1,
            at(x + 1, y + 1) + 1.4,
            at(x - 1, y + 1) + 1.4
          );
        }
      }
    }

    // Per-dot hot lists: position, outward normal, depth, dither, sheen.
    const LX = [];
    const LY = [];
    const NX = [];
    const NY = [];
    const DE = [];
    const TH = [];
    const SH = [];
    const span = gwid + gh * 0.5;
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const dv = dist[y * mw + x];
        if (dv > 0) {
          const gx = at(x + 1, y) - at(x - 1, y);
          const gy = at(x, y + 1) - at(x, y - 1);
          const l = sqrt(gx * gx + gy * gy);
          LX.push(x);
          LY.push(y);
          NX.push(l > 0 ? -gx / l : 0);
          NY.push(l > 0 ? -gy / l : 0);
          DE.push(dv);
          TH.push(hash(x, y, seed));
          SH.push((x + y * 0.5) / span);
        }
      }
    }


    // Stars: three parallax layers, hidden behind the letter.
    const stars = [];
    const starCount = floor((dw * dh) / 260);
    for (let i = 1; i <= starCount; i++) {
      stars.push({
        x: hash(i, 2, seed) * dw,
        y: hash(i, 3, seed) * dh,
        depth: 1 + floor(hash(i, 1, seed) * 3),
      });
    }
    G = { gwid, gh, pad, mw, mh, mask, LX, LY, NX, NY, DE, TH, SH, stars };
  };

  S.draw = function (c, t, ctx) {
    const { gwid, gh, pad, mw, mh, mask, LX, LY, NX, NY, DE, TH, SH, stars } = G;
    const dw = ctx.dw;
    const dh = ctx.dh;
    const hash = ctx.hash;
    const d = ctx.d;
    const loop = d.loop(t, S.period);
    const wave = d.wave(t, S.period);
    const ox = floor(dw / 2 - gwid / 2 - pad + 0.5);
    const oy = floor(dh / 2 - gh / 2 - pad + wave * dh * 0.015 + 0.5);

    // Stars: nearer layers move faster and shine brighter; hidden behind the letter.
    const t3 = floor(t * 3);
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      let x = floor(s.x - loop * s.depth * dw) % dw;
      if (x < 0) x += dw;
      const y = floor(s.y);
      const lx = x - ox;
      const ly = y - oy;
      const behind = lx >= 0 && lx < mw && ly >= 0 && ly < mh && mask[ly * mw + lx] === 1;
      if (!behind && hash(i + 1, t3, 5) > 0.06) c.dot(x, y, s.depth);
    }

    // Orbiting light + sheen.
    const a = 2 * pi * loop;
    const lx = cos(a);
    const ly = sin(a) * 0.8 - 0.2;
    const sp = loop * 1.8 - 0.4;

    for (let i = 0; i < LX.length; i++) {
      const x = ox + LX[i];
      const y = oy + LY[i];
      const de = DE[i];
      if (de <= 1.5) {
        const lam = NX[i] * lx + NY[i] * ly;
        c.dot(x, y, lam > 0.25 ? 3 : lam > -0.45 ? 2 : 1);
      } else {
        let band = SH[i] - sp;
        if (band < 0) band = -band;
        const th = TH[i];
        if (band < 0.05) {
          if (th < 0.6) c.dot(x, y, band < 0.02 ? 3 : 2);
        } else if (de < 4) {
          const lam = NX[i] * lx + NY[i] * ly;
          if (th < 0.4 + 0.35 * max(0, lam)) c.dot(x, y, lam > 0.4 ? 2 : 1);
        } else if (th < 0.34) {
          c.dot(x, y, 1);
        }
      }
    }

    const now = new Date();
    ctx.text(String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0"), 0.012, 0.975, 1);
  };

  root.NixfoxSaver.register(S);
})(typeof window !== "undefined" ? window : globalThis);
