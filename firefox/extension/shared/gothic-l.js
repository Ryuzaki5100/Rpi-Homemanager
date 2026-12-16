/* gothic-l: a faithful JS port of ~/nixvim's screensaver scene
 * (plugins/ide-lua/lua/retro/scenes/gothic-l.lua).
 *
 * A blackletter capital L floats in the dark while three parallax star layers
 * drift past. Light circles the letter once per 40 s loop; a diagonal sheen
 * sweeps across it. Rendered as braille dot art (2x4 dots per terminal cell)
 * in three phosphor tones, using the Cloister Black L outline generated at
 * Nix build time into shared/glyph-data.js.
 */
(function (root) {
  "use strict";

  const floor = Math.floor;
  const sqrt = Math.sqrt;
  const cos = Math.cos;
  const sin = Math.sin;
  const pi = Math.PI;
  const min = Math.min;
  const max = Math.max;

  function hash(x, y, seed) {
    const v = Math.sin(x * 12.9898 + y * 78.233 + (seed || 0) * 37.719) * 43758.5453;
    return v - floor(v);
  }

  const BRAILLE = [];
  for (let i = 0; i < 256; i++) BRAILLE.push(String.fromCodePoint(0x2800 + i));
  const DOTBIT = [
    [0x01, 0x02, 0x04, 0x40],
    [0x08, 0x10, 0x20, 0x80],
  ];

  function create(cols, rows, options) {
    const glyph = root.NIXFOX_GOTHIC_L;
    if (!glyph || !glyph.outline) return null;
    options = options || {};
    const seed = options.seed != null ? options.seed : 3;
    const period = 40;
    const dw = cols * 2;
    const dh = rows * 4;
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

    // --- render -----------------------------------------------------------
    function renderHtml(t) {
      const loop = ((t / period) % 1 + 1) % 1;
      const wave = sin(2 * pi * (t / period));
      const ox = floor(dw / 2 - gwid / 2 - pad + 0.5);
      const oy = floor(dh / 2 - gh / 2 - pad + wave * dh * 0.015 + 0.5);

      const dots = new Uint8Array(dw * dh);
      const plot = (x, y, level) => {
        x = floor(x + 0.5);
        y = floor(y + 0.5);
        if (x < 0 || y < 0 || x >= dw || y >= dh) return;
        const k = y * dw + x;
        if (dots[k] < level) dots[k] = level;
      };

      // Stars.
      const t3 = floor(t * 3);
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        let x = floor(s.x - loop * s.depth * dw) % dw;
        if (x < 0) x += dw;
        const y = floor(s.y);
        const lx = x - ox;
        const ly = y - oy;
        const behind =
          lx >= 0 && lx < mw && ly >= 0 && ly < mh && mask[ly * mw + lx] === 1;
        if (!behind && hash(i + 1, t3, 5) > 0.06) plot(x, y, s.depth);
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
          plot(x, y, lam > 0.25 ? 3 : lam > -0.45 ? 2 : 1);
        } else {
          let band = SH[i] - sp;
          if (band < 0) band = -band;
          const th = TH[i];
          if (band < 0.05) {
            if (th < 0.6) plot(x, y, band < 0.02 ? 3 : 2);
          } else if (de < 4) {
            const lam = NX[i] * lx + NY[i] * ly;
            if (th < 0.4 + 0.35 * max(0, lam)) {
              plot(x, y, lam > 0.4 ? 2 : 1);
            }
          } else if (th < 0.34) {
            plot(x, y, 1);
          }
        }
      }

      // Braille cell packing.
      const bits = new Uint8Array(cols * rows);
      const levels = new Uint8Array(cols * rows);
      for (let y = 0; y < dh; y++) {
        for (let x = 0; x < dw; x++) {
          const level = dots[y * dw + x];
          if (!level) continue;
          const cx = floor(x / 2);
          const cy = floor(y / 4);
          const ci = cy * cols + cx;
          bits[ci] |= DOTBIT[x % 2][y % 4];
          if (level > levels[ci]) levels[ci] = level;
        }
      }

      // Build HTML: one span per run of equal level.
      const lines = [];
      for (let row = 0; row < rows; row++) {
        let html = "";
        let runLevel = 0;
        let runText = "";
        const flush = () => {
          if (!runText) return;
          if (runLevel > 0) html += '<span class="nf-gl' + runLevel + '">' + runText + "</span>";
          else html += runText;
          runText = "";
        };
        for (let col = 0; col < cols; col++) {
          const ci = row * cols + col;
          const level = levels[ci];
          const ch = level > 0 ? BRAILLE[bits[ci]] : " ";
          if (level !== runLevel) {
            flush();
            runLevel = level;
          }
          runText += ch;
        }
        flush();
        lines.push(html);
      }
      return lines.join("\n");
    }

    return {
      cols,
      rows,
      period,
      renderHtml,
    };
  }

  root.NixfoxGothicL = { create };
})(typeof window !== "undefined" ? window : globalThis);
