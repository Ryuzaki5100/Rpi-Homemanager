/* NIXFOX screensaver engine: dot-space drawing helpers + the canvas player
 * (port of ~/nixvim lua/retro/saver/{draw,scenes}.lua). Loaded on demand (the
 * background injects it into the active tab when the system goes idle), or via
 * <script> on extension pages. Decides nothing about *when* to run; see saver.js.
 */
(function (root) {
  "use strict";
  if (!root.NixfoxSaver || root.NixfoxSaver.engine) return;
  const floor = Math.floor;
  const sin = Math.sin;
  const cos = Math.cos;
  const pi = Math.PI;
  const OVERLAY_ID = "nixfox-saver";
  const scenes = root.NixfoxSaver.scenes;
  let run = null; // the playing saver

  // ---------------------------------------------------------------------------
  // Drawing helpers (port of saver/draw.lua), in dot space
  // ---------------------------------------------------------------------------

  function hash(x, y, seed) {
    const v = sin(x * 12.9898 + y * 78.233 + (seed || 0) * 37.719) * 43758.5453;
    return v - floor(v);
  }
  const smooth = (p) => p * p * (3 - 2 * p);
  function noise(x, y, z) {
    z = z || 0;
    const xi = floor(x);
    const yi = floor(y);
    const zi = floor(z);
    const xf = smooth(x - xi);
    const yf = smooth(y - yi);
    const zf = smooth(z - zi);
    const lerp = (a, b, p) => a + (b - a) * p;
    const plane = (zz) =>
      lerp(
        lerp(hash(xi, yi, zz), hash(xi + 1, yi, zz), xf),
        lerp(hash(xi, yi + 1, zz), hash(xi + 1, yi + 1, zz), xf),
        yf
      );
    return lerp(plane(zi), plane(zi + 1), zf);
  }
  const wave = (t, period, phase) => sin(2 * pi * (t / period + (phase || 0)));
  const loop = (t, period) => (((t / period) % 1) + 1) % 1;
  function inside(pts, x, y) {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0];
      const yi = pts[i][1];
      const xj = pts[j][0];
      const yj = pts[j][1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  function bindDraw(c, ctx) {
    const plot = (x, y, lvl, density, seed) => {
      if (!density || density >= 1 || hash(floor(x), floor(y), seed == null ? ctx.seed : seed) < density) {
        c.dot(x, y, lvl);
      }
    };
    const d = { dot: plot, inside, noise, wave, loop, smooth, hash };
    d.line = (x1, y1, x2, y2, lvl, density, seed) => {
      const n = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1);
      for (let i = 0; i <= n; i++) {
        const p = i / n;
        plot(x1 + (x2 - x1) * p, y1 + (y2 - y1) * p, lvl, density, seed);
      }
    };
    d.ellipse = (cx, cy, rx, ry, lvl, density, a0, a1, seed) => {
      a0 = a0 == null ? 0 : a0;
      a1 = a1 == null ? 2 * pi : a1;
      const n = Math.max(floor(((rx + ry) * 2 * (a1 - a0)) / pi), 8);
      for (let i = 0; i <= n; i++) {
        const a = a0 + ((a1 - a0) * i) / n;
        plot(cx + rx * cos(a), cy + ry * sin(a), lvl, density, seed);
      }
    };
    d.fill = (x0, y0, x1, y1, fn) => {
      x0 = Math.max(floor(x0), 0);
      y0 = Math.max(floor(y0), 0);
      x1 = Math.min(floor(x1), ctx.dw - 1);
      y1 = Math.min(floor(y1), ctx.dh - 1);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const lvl = fn(x, y);
          if (lvl && lvl > 0) c.dot(x, y, lvl);
        }
      }
    };
    d.rect = (x0, y0, x1, y1, lvl, density, seed) =>
      d.fill(x0, y0, x1, y1, (x, y) =>
        !density || hash(x, y, seed == null ? ctx.seed : seed) < density ? lvl : null
      );
    d.disc = (cx, cy, rx, ry, lvl, density, seed) =>
      d.fill(cx - rx, cy - ry, cx + rx, cy + ry, (x, y) => {
        const u = (x - cx) / rx;
        const v = (y - cy) / ry;
        if (u * u + v * v <= 1 && (!density || hash(x, y, seed == null ? ctx.seed : seed) < density)) return lvl;
        return null;
      });
    d.poly = (pts, lvl, density, seed) => {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const p of pts) {
        x0 = Math.min(x0, p[0]);
        y0 = Math.min(y0, p[1]);
        x1 = Math.max(x1, p[0]);
        y1 = Math.max(y1, p[1]);
      }
      d.fill(x0, y0, x1, y1, (x, y) =>
        inside(pts, x + 0.5, y + 0.5) && (!density || hash(x, y, seed == null ? ctx.seed : seed) < density)
          ? lvl
          : null
      );
    };
    return d;
  }

  // ---------------------------------------------------------------------------
  // Theme colours
  // ---------------------------------------------------------------------------

  function themeColours() {
    const cs = getComputedStyle(document.documentElement);
    const v = (name, fb) => cs.getPropertyValue(name).trim() || fb;
    return {
      bg: v("--nf-bg", "#050403"),
      levels: [null, v("--nf-fg-dim", "#996600"), v("--nf-fg", "#ffb000"), v("--nf-fg-bright", "#ffcc00")],
      glow: v("--nf-glow", "rgba(255,176,0,0.55)"),
    };
  }

  // ---------------------------------------------------------------------------
  // Player
  // ---------------------------------------------------------------------------

  function pickScene(name) {
    const usable = Object.keys(scenes)
      .filter((n) => !scenes[n].available || scenes[n].available())
      .sort();
    if (!usable.length) return null;
    if (name && name !== "random" && usable.indexOf(name) >= 0) return scenes[name];
    return scenes[usable[floor(Math.random() * usable.length)]];
  }

  function play(sceneName) {
    if (run) return run.scene.name;
    if (!document.documentElement) return null;
    const scene = pickScene(sceneName);
    if (!scene) return null;

    const colours = themeColours();
    const pixelsMode = scene.mode === "pixels";
    const wrap = document.createElement("div");
    wrap.id = OVERLAY_ID;
    wrap.dataset.scene = scene.name;
    wrap.style.cssText =
      "all:initial;position:fixed;inset:0;z-index:2147483647;background:" +
      colours.bg +
      ";opacity:0;transition:opacity .9s ease;cursor:none;display:block;";
    const cv = document.createElement("canvas");
    cv.style.cssText = "display:block;width:100%;height:100%;" + (pixelsMode ? "image-rendering:pixelated;" : "");
    wrap.appendChild(cv);
    document.documentElement.appendChild(wrap);
    requestAnimationFrame(() => requestAnimationFrame(() => (wrap.style.opacity = "1")));

    const g = cv.getContext("2d");
    const seed = 1 + floor(Math.random() * 1000);
    const s = {
      scene,
      wrap,
      cv,
      raf: 0,
      frame: 0,
      t0: performance.now(),
      lastDraw: 0,
      started: Date.now(),
      ctx: null,
      grid: null,
      img: null,
      off: null,
      texts: [],
      stopped: false,
    };
    run = s;

    function build() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = window.innerWidth;
      const H = window.innerHeight;
      cv.width = Math.max(1, floor(W * dpr));
      cv.height = Math.max(1, floor(H * dpr));
      const ctx = { seed, hash, frame: 0, colours, d: null, W, H };
      ctx.text = (str, fx, fy, color, align) => s.texts.push([str, fx, fy, color, align]);
      if (pixelsMode) {
        const px = Math.max(3, Math.ceil(W / 420));
        ctx.pw = Math.max(8, floor(W / px));
        ctx.ph = Math.max(8, floor(H / px));
        s.off = document.createElement("canvas");
        s.off.width = ctx.pw;
        s.off.height = ctx.ph;
        s.offg = s.off.getContext("2d");
        s.img = s.offg.createImageData(ctx.pw, ctx.ph);
        s.buf = new Uint32Array(s.img.data.buffer);
        ctx.px = { buf: s.buf };
        ctx.rgb = (r, gg, b) => {
          const q = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : floor(v * 255));
          return (0xff000000 | (q(b) << 16) | (q(gg) << 8) | q(r)) >>> 0;
        };
      } else {
        const pitch = Math.max(3, Math.round(4 * dpr) / dpr);
        ctx.pitch = pitch;
        ctx.dw = Math.max(8, floor(W / pitch));
        ctx.dh = Math.max(8, floor(H / pitch));
        s.grid = new Uint8Array(ctx.dw * ctx.dh);
        const c = {
          dot: (x, y, lvl) => {
            x = floor(x + 0.5);
            y = floor(y + 0.5);
            if (x < 0 || y < 0 || x >= ctx.dw || y >= ctx.dh) return;
            const k = y * ctx.dw + x;
            if (s.grid[k] < lvl) s.grid[k] = lvl;
          },
        };
        s.c = c;
        ctx.d = bindDraw(c, ctx);
      }
      s.ctx = ctx;
      if (scene.init) scene.init(ctx);
    }

    function level(l) {
      return colours.levels[l] || colours.levels[3];
    }

    function present(t) {
      const ctx = s.ctx;
      const dpr = cv.width / ctx.W;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = colours.bg;
      g.fillRect(0, 0, cv.width, cv.height);
      if (pixelsMode) {
        s.offg.putImageData(s.img, 0, 0);
        g.imageSmoothingEnabled = false;
        g.drawImage(s.off, 0, 0, cv.width, cv.height);
      } else {
        const p = ctx.pitch * dpr;
        const size = Math.max(1, p - Math.max(1, p * 0.22));
        for (let lvl = 1; lvl <= 3; lvl++) {
          g.fillStyle = level(lvl);
          g.shadowColor = lvl === 3 ? colours.glow : "transparent";
          g.shadowBlur = lvl === 3 ? p * 1.6 : 0;
          g.beginPath();
          const grid = s.grid;
          for (let y = 0; y < ctx.dh; y++) {
            const row = y * ctx.dw;
            for (let x = 0; x < ctx.dw; x++) {
              if (grid[row + x] === lvl) g.rect(x * p, y * p, size, size);
            }
          }
          g.fill();
        }
        g.shadowBlur = 0;
        g.shadowColor = "transparent";
      }
      g.font = Math.round(14 * dpr) + 'px "JetBrainsMono Nerd Font","JetBrains Mono",ui-monospace,monospace';
      g.textBaseline = "alphabetic";
      for (const [str, fx, fy, color, align] of s.texts) {
        g.fillStyle = typeof color === "number" ? level(color) : color || level(1);
        g.textAlign = align || "left";
        g.fillText(str, fx * cv.width, fy * cv.height);
      }
    }

    function tick(now) {
      if (s.stopped) return;
      s.raf = requestAnimationFrame(tick);
      if (document.hidden) return;
      const fps = scene.fps || 15;
      if (now - s.lastDraw < 1000 / fps - 2) return;
      s.lastDraw = now;
      const t = (now - s.t0) / 1000;
      s.ctx.frame = s.frame++;
      s.texts.length = 0;
      try {
        if (pixelsMode) {
          scene.draw(s.ctx.px, t, s.ctx);
        } else {
          s.grid.fill(0);
          scene.draw(s.c, t, s.ctx);
        }
        present(t);
      } catch (err) {
        console.error("nixfox saver scene failed:", err);
        root.NixfoxSaver.stop();
      }
    }

    let resizeTimer = 0;
    s.onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (!s.stopped) build();
      }, 150);
    };
    window.addEventListener("resize", s.onResize);

    build();
    s.raf = requestAnimationFrame(tick);
    return scene.name;
  }

  function halt() {
    const s = run;
    if (!s) return;
    run = null;
    s.stopped = true;
    cancelAnimationFrame(s.raf);
    window.removeEventListener("resize", s.onResize);
    s.wrap.style.transition = "opacity .15s ease";
    s.wrap.style.opacity = "0";
    setTimeout(() => s.wrap.remove(), 160);
  }

  root.NixfoxSaver.util = { hash, noise, wave, loop, smooth, inside };
  root.NixfoxSaver.engine = { play, halt };
})(typeof window !== "undefined" ? window : globalThis);
