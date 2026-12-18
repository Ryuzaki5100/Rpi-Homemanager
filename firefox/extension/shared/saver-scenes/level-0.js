/* level-0: an empty fluorescent office bay seen at eye height, the kind that
 * goes on further than any building should. Truecolor (pixels mode).
 * Port of ~/nixvim retro/scenes/level-0.lua: a small raytracer, one ray per
 * pixel, cast by column. Every wall stands floor to ceiling, so the wall a
 * column meets is found once, with ceiling above it and carpet below.
 * Over it a handheld camcorder: sway, vignette, rolling band, REC + date.
 * Loop: 20 s. Lua arrays were 1-based; the ones that keep their layout
 * (state, on, stain, ROWS) keep a dummy slot 0 so the maths is unchanged.
 */
(function (root) {
  "use strict";
  if (!root.NixfoxSaver) return;

  const floor = Math.floor;
  const abs = Math.abs;
  const sqrt = Math.sqrt;
  const min = Math.min;
  const max = Math.max;
  const exp = Math.exp;
  const sin = Math.sin;

  const S = { name: "level-0", mode: "pixels", fps: 12, period: 20 };

  const EYE = 1.6;
  const CEIL = 2.6; // metres
  const TILE = 0.61; // 2 x 2 ft ceiling tile
  const SLOT = 2.44; // one troffer every 4 tiles along a line
  const ROWS = [0, -1.83, 0.61, 3.05]; // troffer lines (X), 1-based
  const NROWS = 3;
  const FAR = 70;

  // x-walls stand at X = c between z0..z1; z-walls at Z = c between x0..x1
  const WALLS = [
    { axis: "x", c: -1.3, z0: 1.0, z1: 4.2, paper: "dots", rail: [1.6, 3.1] },
    { axis: "x", c: 1.5, z0: 0.6, z1: 3.6, paper: "chevron", outlet: 2.4 },
    { axis: "z", c: 14, x0: -6.5, x1: 3.2, paper: "plain", panel: [-1.2, 0.2] },
    { axis: "x", c: -6.5, z0: 9, z1: 14, paper: "dots" },
    { axis: "z", c: 23, x0: 3.8, x1: 13, paper: "stripes" },
    { axis: "x", c: 7.5, z0: 17, z1: 23, paper: "plain" },
    { axis: "z", c: 31, x0: -14, x1: -2, paper: "chevron" },
  ];

  const hex = (s) => {
    const n = parseInt(s.replace("#", ""), 16);
    return [floor(n / 65536) / 255, (floor(n / 256) % 256) / 255, (n % 256) / 255];
  };
  const WALL = hex("#E3D478");
  const WALL_ALT = hex("#D6C458");
  const CARPET_A = hex("#A6975C");
  const CARPET_B = hex("#8C7F4C");
  const CEILING = hex("#E9E4C6");
  const TBAR = hex("#F3F0E2");
  const RAIL = hex("#C9A56A");
  const OUTLET = hex("#E4D9A6");
  const DAMP = hex("#8E7F45");
  const LENS = [1.0, 1.0, 0.96];
  const DEAD = [0.62, 0.62, 0.57];
  const GRILLE = [0.55, 0.53, 0.44];
  const HAZE = [0.93, 0.87, 0.58];

  // Fixture state per (line, slot): 1 lit, 0 missing, -1 dead, 2 stutters.
  function fixture(ri, si) {
    let v = sin(ri * 91.7 + si * 13.3 + 5.117) * 43758.5453;
    v = v - floor(v);
    if (v < 0.16) return 0;
    if (v < 0.24) return -1;
    if (v < 0.27) return 2;
    return 1;
  }

  let state = [];
  let stain = [];
  let grain = null;
  let F = 1;

  S.init = function (ctx) {
    F = ctx.ph * 0.95; // focal length in pixels
    state = [null];
    const slots = floor(FAR / SLOT) + 2;
    for (let ri = 1; ri <= NROWS; ri++) {
      const row = [undefined];
      for (let si = 0; si <= slots; si++) row[si + 1] = fixture(ri, si);
      state[ri] = row;
    }
    state[2][3] = 2; // a stutterer in plain view
    state[3][2] = 2;
    // water stains: smooth noise on a 0.5 m floor grid, bilinear at lookup
    const noise = root.NixfoxSaver.util.noise;
    stain = [];
    for (let gz = 1; gz <= FAR * 2 + 4; gz++) {
      const row = [];
      for (let gx = 1; gx <= 201; gx++) row[gx] = noise((gx - 101) * 0.2, gz * 0.2, 3);
      stain[gz] = row;
    }
    // fixed per-pixel grain, so carpet and tiles have tooth without crawling
    grain = new Float32Array(ctx.pw * ctx.ph);
    for (let i = 0; i < grain.length; i++) {
      grain[i] = ctx.hash(i % ctx.pw, floor(i / ctx.pw), 11) - 0.5;
    }
  };

  // Light output of a fixture at loop position k: 1 steady; stutterers drop
  // out in short irregular bursts.
  function output(st, ri, si, k, hash) {
    if (st === 1) return 1;
    if (st !== 2) return 0;
    const tick = floor(k * 240);
    const burst = hash(floor(tick / 10), ri * 17 + si, 3) < 0.35;
    if (burst && hash(tick, ri * 17 + si, 5) < 0.6) return 0.08;
    return 1;
  }

  function smoothstep(a, b, x) {
    const t = min(max((x - a) / (b - a), 0), 1);
    return t * t * (3 - 2 * t);
  }

  S.draw = function (px, t, ctx) {
    const d = ctx.d || root.NixfoxSaver.util;
    const hash = ctx.hash;
    const pw = ctx.pw;
    const ph = ctx.ph;
    const rgb = ctx.rgb;
    const util = root.NixfoxSaver.util;
    const k = util.loop(t, S.period);
    const f = F;

    // handheld sway (periodic in the loop)
    const vx = pw * 0.5 + util.wave(t, S.period) * pw * 0.012 + util.wave(t, S.period / 3, 0.2) * 1.5;
    const vy = ph * 0.4 + util.wave(t, S.period / 2, 0.35) * ph * 0.012;
    const hazeb = 0.97 + 0.03 * util.wave(t, S.period / 2); // far field breathes

    const on = [null];
    for (let ri = 1; ri <= NROWS; ri++) {
      const row = [undefined];
      for (let i = 1; i < state[ri].length; i++) row[i] = output(state[ri][i], ri, i - 1, k, hash);
      on[ri] = row;
    }

    // Irradiance at (X, Y, Z): flat ambient plus each nearby fixture's falloff.
    // `up` weights by how much the surface faces the ceiling (1 floor, 0.25 wall).
    function light(X, Y, Z, up) {
      let e = 0;
      const si = floor(Z / SLOT);
      const dy = CEIL - Y;
      for (let ri = 1; ri <= NROWS; ri++) {
        const dx = X - ROWS[ri];
        if (dx > -7 && dx < 7) {
          const row = on[ri];
          for (let s = si - 2; s <= si + 2; s++) {
            const lv = row[s + 1];
            if (lv && lv > 0) {
              const dz = Z - (s * SLOT + 1.21);
              const d2 = dx * dx + dy * dy + dz * dz;
              e += (lv * ((up * dy) / sqrt(d2) + (1 - up) * 0.5)) / (1 + 0.5 * d2);
            }
          }
        }
      }
      return 0.58 + 0.75 * e;
    }

    function stainat(X, Z) {
      const gx = X * 2 + 101;
      const gz = Z * 2 + 1;
      const ix = floor(gx);
      const iz = floor(gz);
      const r0 = stain[iz];
      const r1 = stain[iz + 1];
      if (!r0 || !r1 || ix < 1 || ix > 200) return 0;
      const fx = gx - ix;
      const fz = gz - iz;
      const a = r0[ix] + (r0[ix + 1] - r0[ix]) * fx;
      const b = r1[ix] + (r1[ix + 1] - r1[ix]) * fx;
      return a + (b - a) * fz;
    }

    // final pixel: shaded colour -> haze by distance -> vignette and band
    const band = k * ph * 1.3 - ph * 0.15; // soft rolling camcorder band
    const buf = px.buf;
    function out(x, y, r, g, b, z) {
      const hz = 1 - exp(-max(z - 5, 0) / 34);
      r = r + (HAZE[0] * hazeb - r) * hz;
      g = g + (HAZE[1] * hazeb - g) * hz;
      b = b + (HAZE[2] * hazeb - b) * hz;
      const u = (x - pw / 2) / pw;
      const v = (y - ph / 2) / ph;
      let vig = 1 - 0.55 * (u * u + v * v);
      const bd = abs(y - band);
      if (bd < 6) vig = vig * (1.035 - bd * 0.006);
      buf[y * pw + x] = rgb(r * vig, g * vig, b * vig);
    }

    for (let x = 0; x < pw; x++) {
      const rx = (x - vx) / f;
      // the wall this column meets
      let wz = FAR;
      let wall = null;
      let wu = 0;
      for (let i = 0; i < WALLS.length; i++) {
        const w = WALLS[i];
        if (w.axis === "x") {
          if (rx !== 0) {
            const z = w.c / rx;
            if (z > 0.3 && z < wz && z >= w.z0 && z <= w.z1) {
              wz = z;
              wall = w;
              wu = z;
            }
          }
        } else if (w.c < wz) {
          const xx = rx * w.c;
          if (xx >= w.x0 && xx <= w.x1) {
            wz = w.c;
            wall = w;
            wu = xx;
          }
        }
      }
      const ytop = vy - (f * (CEIL - EYE)) / wz;
      const ybot = vy + (f * EYE) / wz;

      // ceiling
      for (let y = 0; y <= min(floor(ytop), ph - 1); y++) {
        const z = ((CEIL - EYE) * f) / (vy - y);
        const X = rx * z;
        const ps = z / f; // pixel footprint, metres
        let col = CEILING;
        let e = 0.84; // recessed troffers throw little light up: flat and pale
        let ri = 0;
        for (let r = 1; r <= NROWS; r++) if (abs(X - ROWS[r]) < 0.3) ri = r;
        const si = floor(z / SLOT);
        const dz = z - si * SLOT;
        const st = ri > 0 && dz > 0.6 && dz < 1.82 ? state[ri][si + 1] || 0 : 0;
        const tx = ((X / TILE) % 1 + 1) % 1 * TILE;
        const tz = ((z / TILE) % 1 + 1) % 1 * TILE;
        const lw = max(0.025, ps);
        if (st !== 0) {
          const lv = on[ri][si + 1];
          if (lv > 0.5) {
            // prismatic lens: blown-out white with a faint grid, a metal rim
            const rim = abs(X - ROWS[ri]) > 0.26 || dz < 0.64 || dz > 1.78;
            col = LENS;
            e = rim ? 1.0 : 1.25 - 0.06 * (((X * 40) % 1 + 1) % 1 < 0.5 ? 1 : 0);
          } else {
            col = DEAD;
            e = 0.55 + 0.3 * lv;
          }
        } else if (tx < lw || tz < lw) {
          const cov = 0.025 / lw; // the grid thins into the tiles with distance
          col = [CEILING[0] + (TBAR[0] - CEILING[0]) * cov, CEILING[1] + (TBAR[1] - CEILING[1]) * cov, TBAR[2]];
          e = e * (1 + 0.08 * cov);
        } else if (hash(floor(X / TILE), floor(z / TILE), 21) < 0.03) {
          col = GRILLE; // louvred return-air grille, dusty
          if (((tz * 14) % 1 + 1) % 1 < 0.4) e = e * 0.7;
        }
        const gi = grain[y * pw + x] * 0.06 * (1 - min(z / 12, 1));
        out(x, y, col[0] * (e + gi), col[1] * (e + gi), col[2] * (e + gi), z);
      }

      // wall
      if (wall) {
        const ps = wz / f;
        const p = wall.paper;
        const e0 = wall.axis === "x" ? wall.z0 : wall.x0;
        const e1 = wall.axis === "x" ? wall.z1 : wall.x1;
        const edge = abs(wu - e0) < ps * 1.2 || abs(wu - e1) < ps * 1.2;
        const wx = wall.axis === "x" ? wall.c : wu;
        const wzz = wall.axis === "x" ? wu : wall.c;
        const rail = wall.rail && wu > wall.rail[0] && wu < wall.rail[1];
        const outlet = wall.outlet != null && abs(wu - wall.outlet) < 0.04;
        const stripes = p === "stripes" || (wall.panel && wu > wall.panel[0] && wu < wall.panel[1]);
        const ccol = (((wu * 3.2) % 1) + 1) % 1;
        const fr = (v) => ((v % 1) + 1) % 1;
        for (let y = max(floor(ytop) + 1, 0); y <= min(floor(ybot), ph - 1); y++) {
          const wy = EYE - ((y - vy) / f) * wz;
          let ink = 0;
          if (p === "dots" && fr(wu * 9) < 0.3 && fr(wy * 9) < 0.3) {
            ink = 0.55 * min(1, 0.012 / ps); // tiny dots fade to a tint far off
          } else if (p === "chevron" && (ccol < 0.08 || abs(fr(wy * 3.2 + abs(ccol - 0.5)) % 0.5 - 0.25) < 0.04)) {
            ink = 0.6;
          } else if (stripes && fr(wu * 6) < 0.35 && (p === "stripes" || wy < 2.1)) {
            ink = 0.5;
          }
          let r = WALL[0] + (WALL_ALT[0] - WALL[0]) * ink;
          let g = WALL[1] + (WALL_ALT[1] - WALL[1]) * ink;
          let b = WALL[2] + (WALL_ALT[2] - WALL[2]) * ink;
          let e = light(wx, wy, wzz, 0.25);
          if (rail && abs(wy - 0.8) < 0.018 + ps * 0.5) {
            r = RAIL[0];
            g = RAIL[1];
            b = RAIL[2];
            e = e * (wy > 0.8 ? 1.08 : 0.85); // lit top edge, shadowed lip
          } else if (outlet && abs(wy - 0.3) < 0.055) {
            r = OUTLET[0];
            g = OUTLET[1];
            b = OUTLET[2];
            const o = wu - wall.outlet;
            if (abs(wy - 0.3) < 0.03 && (abs(o + 0.012) < 0.004 || abs(o - 0.012) < 0.004)) e = e * 0.4; // the slots
          } else if (wy < 0.06 + ps) {
            r = DAMP[0]; // paper wicking up moisture, no skirting
            g = DAMP[1];
            b = DAMP[2];
          }
          e = e * (0.86 + 0.14 * smoothstep(0, 0.5, wy)); // floor corner slightly dimmer
          if (edge) e = e * 0.82; // the cut edge of a free-standing panel
          out(x, y, r * e, g * e, b * e, wz);
        }
      } else {
        for (let y = max(floor(ytop) + 1, 0); y <= min(floor(ybot), ph - 1); y++) {
          out(x, y, HAZE[0], HAZE[1], HAZE[2], FAR);
        }
      }

      // carpet
      for (let y = max(floor(ybot) + 1, 0); y < ph; y++) {
        const z = (EYE * f) / (y - vy);
        const X = rx * z;
        const mixv = smoothstep(0.35, 0.7, stainat(X * 0.5 + 40, z * 0.5));
        const wet = smoothstep(0.56, 0.7, stainat(X, z)) * 0.24; // soft-edged water clouds
        const gi = grain[y * pw + x] * 0.14 * (1 - min(z / 9, 1)); // loop pile, near only
        const e = light(X, 0, z, 1) * (1 - wet) * (1 + gi);
        out(
          x,
          y,
          (CARPET_A[0] + (CARPET_B[0] - CARPET_A[0]) * mixv) * e,
          (CARPET_A[1] + (CARPET_B[1] - CARPET_A[1]) * mixv) * e,
          (CARPET_A[2] + (CARPET_B[2] - CARPET_A[2]) * mixv) * e,
          z
        );
      }
    }

    // camcorder overlay
    if (floor(t) % 2 === 0) ctx.text("●", 0.02, 0.06, "#E0402A");
    ctx.text("REC", 0.04, 0.06, "#F4F1E4");
    const now = new Date();
    const mon = now.toLocaleString("en-US", { month: "short" }).toUpperCase();
    const stamp =
      mon + " " + String(now.getDate()).padStart(2, "0") + " " + now.getFullYear() + " " +
      String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
    ctx.text(stamp, 0.98, 0.95, "#F4F1E4", "right");
  };

  root.NixfoxSaver.register(S);
})(typeof window !== "undefined" ? window : globalThis);
