/* NIXFOX start page: CRT power-on + POST boot (first window launch only), then
 * three panes: nitch/fastfetch system info, GitHub contribution graph, cmatrix.
 * Animation is canvas + requestAnimationFrame only; the DOM is rendered once per
 * data change and the clock ticks once a second.
 *
 * Settings: window.NIXFOX_START (baked by Nix, shared/start-config.js), overridden
 * by browser.storage.local key `nixfoxStart`. Expected shape (all optional):
 *   {
 *     boot:   { enabled: true, minMs: 3000 },
 *     layout: "split" | "three-columns" | "left-stack" | "top-wide",
 *     panes:  ["matrix", "fetch", "github"],   // order = slot order; omit to hide
 *     github: { user: "", enabled: true },     // user "" = whoever `gh` is logged in as
 *     matrix: { speed: 1, density: 1, charset: "katakana" | "binary" | "ascii" },
 *     saver:  { enabled: true, idleMinutes: 5, scene: "random" | "gothic-l" | "drift" | "level-0" }
 *   }
 */
(function () {
  "use strict";

  const Nixfox = window.Nixfox || {};
  const $ = (sel) => document.querySelector(sel);

  const DEFAULTS = {
    boot: { enabled: true, minMs: 3000 },
    layout: "split",
    panes: ["matrix", "fetch", "github"],
    fetch: { tool: "nitch" },
    github: { user: "", enabled: true },
    matrix: { speed: 1, density: 1, charset: "katakana" },
    saver: { enabled: true, idleMinutes: 5, scene: "random" },
  };
  const LAYOUTS = ["split", "three-columns", "left-stack", "top-wide"];
  const reducedMotion = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  let cfg = DEFAULTS;
  let current = null;
  let sysinfo = null;
  let sysOnline = false;
  let browserInfo = null;
  let uptimeBase = 0;
  let uptimeAt = 0;

  function sendBackground(message) {
    try {
      return browser.runtime.sendMessage(message).catch((err) => ({ ok: false, error: String(err) }));
    } catch (err) {
      return Promise.resolve({ ok: false, error: String(err) });
    }
  }

  function native(message) {
    try {
      return browser.runtime.sendNativeMessage("nixfox", message).catch((err) => ({ ok: false, error: String(err) }));
    } catch (err) {
      return Promise.resolve({ ok: false, error: String(err) });
    }
  }

  function mergeConfig(...layers) {
    const out = JSON.parse(JSON.stringify(DEFAULTS));
    for (const layer of layers) {
      if (!layer || typeof layer !== "object") continue;
      for (const key of Object.keys(out)) {
        if (layer[key] === undefined) continue;
        if (out[key] && typeof out[key] === "object" && !Array.isArray(out[key])) {
          if (layer[key] && typeof layer[key] === "object") Object.assign(out[key], layer[key]);
        } else {
          out[key] = layer[key];
        }
      }
    }
    if (!LAYOUTS.includes(out.layout)) out.layout = DEFAULTS.layout;
    if (!Array.isArray(out.panes)) out.panes = DEFAULTS.panes.slice();
    out.panes = out.panes.filter((p) => ["fetch", "github", "matrix"].includes(p)).slice(0, 3);
    return out;
  }

  async function loadConfig() {
    let stored = null;
    try {
      const res = await browser.storage.local.get("nixfoxStart");
      stored = res && res.nixfoxStart;
    } catch (_e) {}
    return mergeConfig(window.NIXFOX_START, stored);
  }

  // -----------------------------------------------------------------------
  // Theme / knobs
  // -----------------------------------------------------------------------

  function applyPayload(payload) {
    if (!payload || !payload.ok) return;
    current = payload;
    Nixfox.applyTheme(document.documentElement, payload.theme, payload.state.knobs);
    if (window.NixfoxBoot && window.NixfoxBoot.reveal) window.NixfoxBoot.reveal(payload);
    const themeLabel = (payload.theme && payload.theme.label) || payload.state.theme;
    const topTheme = $("#top-theme");
    if (topTheme) topTheme.textContent = payload.state.theme;
    const panelTheme = $("#panel-theme");
    if (panelTheme) panelTheme.textContent = themeLabel;
    const preset = $("#bottom-preset");
    if (preset) preset.textContent = payload.state.knobs.preset || "custom";
    const knobs = payload.state.knobs;
    const bottomKnobs = $("#bottom-knobs");
    if (bottomKnobs) {
      bottomKnobs.textContent =
        "scanlines " + knobs.scanlines + " / bloom " + knobs.bloom + " / vignette " + knobs.vignette +
        (knobs.overlay ? "" : " / overlay off") + (knobs.flicker ? " / flicker" : "") + (knobs.curvature ? " / curvature" : "");
    }
    renderSwatches(payload.theme);
    renderFetch();
  }

  window.addEventListener("nixfox-theme-preview", (e) => {
    const d = e && e.detail ? e.detail : {};
    const theme = d.theme || (current && current.theme);
    if (!theme) return;
    const topTheme = $("#top-theme");
    if (topTheme) topTheme.textContent = theme.name || "";
    const panelTheme = $("#panel-theme");
    if (panelTheme) panelTheme.textContent = theme.label || theme.name || "";
    renderSwatches(theme);
  });

  function renderSwatches(theme) {
    const el = $("#swatches");
    if (!el || !theme) return;
    const keys = ["bg_alt", "bg", "fg_muted", "fg_dim", "fg", "fg_bright", "accent", "accent_alt", "warn", "error", "selection_bg"];
    el.innerHTML =
      '<span class="sw-label">palette</span>' +
      keys
        .filter((k) => theme[k])
        .map((k) => '<span class="sw" style="background:' + Nixfox.escapeHtml(theme[k]) + '" title="' + Nixfox.escapeHtml(k + " " + theme[k]) + '"></span>')
        .join("") +
      '<span class="sw-name">' + Nixfox.escapeHtml(theme.name || "") + "</span>";
  }

  // -----------------------------------------------------------------------
  // Clock + uptime (one update per second, aligned to the second)
  // -----------------------------------------------------------------------

  function formatUptime(totalSeconds) {
    const total = Math.max(0, Math.floor(totalSeconds));
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const pad = (n) => String(n).padStart(2, "0");
    if (days) return days + "d " + hours + "h " + minutes + "m";
    if (hours) return hours + "h " + pad(minutes) + "m " + pad(seconds) + "s";
    return minutes + "m " + pad(seconds) + "s";
  }

  function setText(el, value) {
    if (el && el.textContent !== value) el.textContent = value;
  }

  function tickClock() {
    const fmt = Nixfox.formatClock(new Date());
    setText($("#clock-time"), fmt.time);
    setText($("#clock-date"), fmt.date);
    setText($("#clock-weekday"), fmt.weekday);
    const cell = document.querySelector('[data-fetch="uptime"]');
    if (cell) setText(cell, formatUptime(uptimeBase + (Date.now() - uptimeAt) / 1000));
    setTimeout(tickClock, 1000 - (Date.now() % 1000) + 5);
  }

  // -----------------------------------------------------------------------
  // Pane 1: fastfetch-style readout
  // -----------------------------------------------------------------------

  const LOGO = [
    "      /\\                 /\\      ",
    "     /  \\_______________/  \\     ",
    "    / /\\ \\             / /\\ \\    ",
    "   / /  \\ \\           / /  \\ \\   ",
    "  /_/    \\_\\_________/_/    \\_\\  ",
    "  |                           |  ",
    "  |    ___             ___    |  ",
    "  |   /   \\           /   \\   |  ",
    "  |   \\_o_/    _^_    \\_o_/   |  ",
    "   \\            \\_/            /  ",
    "    \\         \\_____/         /   ",
    "     \\_         \\ /         _/    ",
    "       \\___      V      ___/      ",
    "           \\_____ _____/          ",
    "     N I X F O X  *  tty0         ",
  ].join("\n");

  function offlineSysinfo() {
    const nav = navigator;
    return {
      user: "",
      host: location.hostname ? "nixfox" : "nixfox",
      os: nav.oscpu || nav.platform || "unknown",
      kernel: nav.platform || "?",
      cores: nav.hardwareConcurrency || null,
      shell: "—",
      locale: nav.language || "?",
      display: screen.width + "x" + screen.height + " @" + (window.devicePixelRatio || 1) + "x",
      network: nav.onLine ? "online" : "offline",
    };
  }

  function fetchRows() {
    const info = sysinfo || offlineSysinfo();
    const rows = [];
    const add = (k, v, dim) => {
      if (v != null && v !== "") rows.push([k, String(v), !!dim]);
    };
    add("os", info.os);
    add("host", info.model ? info.model : info.host);
    add("kernel", info.kernel);
    rows.push(["uptime", info.uptime || "—", false, "uptime"]);
    add("packages", info.packages);
    add("shell", info.shell);
    add("terminal", info.terminal);
    add("cpu", info.cpu ? info.cpu + (info.cores ? " (" + info.cores + ")" : "") : info.cores ? info.cores + " cores" : null);
    add("gpu", info.gpu);
    if (info.memory_total) {
      add("memory", (info.memory_used || "?") + " / " + info.memory_total + (info.memory_pct != null ? " (" + info.memory_pct + "%)" : ""));
    }
    add("disk", info.disk);
    add("battery", info.battery);
    add("locale", info.locale);
    add("display", info.display);
    const themeLabel = current ? (current.theme && current.theme.label) || current.state.theme : "";
    add("theme", themeLabel);
    add("nixfox", "NIXFOX " + ((browserInfo && browserInfo.version) || ""));
    if (!sysOnline) add("native", "host offline", true);
    return rows;
  }

  function renderFetch() {
    const rows = $("#fetch-rows");
    const who = $("#fetch-who");
    if (!rows) return;
    const info = sysinfo || offlineSysinfo();
    if (who) setText(who, info.user ? info.user + "@" + info.host : info.host || "nixfox");
    const html = fetchRows()
      .map(([k, v, dim, hook]) =>
        "<dt>" + Nixfox.escapeHtml(k) + "</dt><dd" + (dim ? ' class="dim"' : "") + (hook ? ' data-fetch="' + hook + '"' : "") + ">" + Nixfox.escapeHtml(v) + "</dd>")
      .join("");
    if (rows.dataset.sig !== html) {
      rows.dataset.sig = html;
      rows.innerHTML = html;
    }
  }

  // Real nitch/fastfetch output (HTML built by the native host). Only escaped text and
  // ansi-N/bold class spans (coloured by start.css from the live theme) are accepted; anything else falls back to the ASCII view.
  const FF_SAFE = /^(?:[^<>]|<span class="(?:ansi-(?:bg-)?(?:[0-9]|1[0-5])|bold)(?: (?:ansi-(?:bg-)?(?:[0-9]|1[0-5])|bold))*">|<\/span>)*$/;
  let ffHtml = "";

  function fitFastfetch() {
    const pre = $("#fetch-ff");
    const body = pre && pre.parentElement;
    if (!pre || pre.hidden || !body) return;
    pre.style.fontSize = "10px";
    const w = pre.scrollWidth || 1;
    const h = pre.scrollHeight || 1;
    const cs = getComputedStyle(body);
    const aw = body.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ah = body.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const scale = Math.min(aw / w, ah / h);
    if (scale > 0 && isFinite(scale)) pre.style.fontSize = Math.max(5, Math.min(20, 10 * scale * 0.98)).toFixed(2) + "px";
  }

  function showFastfetch(html) {
    const pre = $("#fetch-ff");
    const body = pre && pre.parentElement;
    if (!pre || typeof html !== "string" || !html || !FF_SAFE.test(html)) return false;
    ffHtml = html;
    pre.innerHTML = html;
    pre.hidden = false;
    if (body) body.classList.add("has-ff");
    fitFastfetch();
    if (window.ResizeObserver && !pre.dataset.ro) {
      pre.dataset.ro = "1";
      new ResizeObserver(fitFastfetch).observe(body);
    }
    return true;
  }

  async function loadFastfetch() {
    const tool = cfg.fetch && cfg.fetch.tool === "fastfetch" ? "fastfetch" : "nitch";
    const res = await native({ cmd: tool });
    if (res && res.ok && showFastfetch(res.html)) {
      const t = $("#fetch-title");
      if (t) t.textContent = "SYS://" + (typeof res.tool === "string" && res.tool.startsWith("nitch") ? "NITCH" : tool.toUpperCase());
    }
  }

  async function loadSysinfo() {
    let res = await native({ cmd: "sysinfo" });
    if (!(res && res.ok && res.sysinfo)) res = await sendBackground({ type: "getSysinfo" });
    if (res && res.ok && res.sysinfo) {
      sysinfo = res.sysinfo;
      sysOnline = true;
      uptimeAt = Date.now();
      uptimeBase = typeof sysinfo.uptime_seconds === "number" ? sysinfo.uptime_seconds : 0;
    }
    renderFetch();
    return sysinfo;
  }

  // -----------------------------------------------------------------------
  // Pane 2: GitHub
  // -----------------------------------------------------------------------

  function streaks(cal) {
    let longest = 0;
    let run = 0;
    for (const d of cal) {
      run = d.count > 0 ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
    // Current streak: trailing days, today may still be empty.
    let cur = 0;
    let i = cal.length - 1;
    if (i >= 0 && cal[i].count === 0) i--;
    for (; i >= 0 && cal[i].count > 0; i--) cur++;
    return { current: cur, longest };
  }

  function renderGithub(data) {
    const body = $("#gh-body");
    const tag = $("#gh-tag");
    if (!body) return;
    const E = Nixfox.escapeHtml;
    if (!data || !data.ok) {
      body.dataset.state = "offline";
      if (tag) tag.textContent = "[ offline ]";
      body.innerHTML =
        '<div class="gh-off"><span class="accent">github: offline</span>' +
        E((data && data.error) || "no data") +
        "<br>run <span class=\"fg\">gh auth login</span> or set github.user</div>";
      return;
    }
    body.dataset.state = data.calendar && data.calendar.length ? "graph" : "repos";
    if (tag) tag.textContent = "[ " + (data.stale ? "cached" : "online") + " ]";
    let html = '<div class="gh-head"><span class="gh-user accent">' + E(data.user) + "</span>";
    const cal = data.calendar || [];
    if (cal.length) {
      const st = streaks(cal);
      const total = (data.totals && data.totals.contributions) || cal.reduce((n, d) => n + d.count, 0);
      html +=
        '<span class="fg">' + total + ' contributions</span><span class="dim">streak ' + st.current + "d / best " + st.longest + "d</span>";
    }
    if (data.followers != null) html += '<span class="dim">' + data.followers + " followers</span>";
    html += "</div>";
    if (cal.length) {
      // Pad the first week so rows are weekdays (Sun..Sat).
      const lead = new Date(cal[0].date + "T00:00:00Z").getUTCDay();
      let cells = '<span class="gh-cell" data-l="x" style="visibility:hidden"></span>'.repeat(lead);
      for (const d of cal) {
        cells += '<span class="gh-cell" data-l="' + d.level + '" title="' + E(d.date + ": " + d.count) + '"></span>';
      }
      html += '<div class="gh-graph" id="gh-graph">' + cells + "</div>";
      html +=
        '<div class="gh-legend">less ' +
        [0, 1, 2, 3, 4].map((l) => '<span class="gh-cell" data-l="' + l + '"></span>').join("") +
        " more</div>";
    }
    if (data.repos && data.repos.length) {
      html += '<ul class="gh-repos">';
      for (const r of data.repos.slice(0, 6)) {
        html +=
          '<li><span class="name">' + E(r.name) + '</span><span class="stars">★ ' + (r.stars || 0) +
          '</span><span class="lang">' + E(r.lang || "—") + "</span></li>";
      }
      html += "</ul>";
    }
    body.innerHTML = html;
  }

  async function publicGithub(user) {
    // No gh / no calendar: public REST gives repos and counts only.
    const [u, repos] = await Promise.all([
      fetch("https://api.github.com/users/" + encodeURIComponent(user)).then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status)))),
      fetch("https://api.github.com/users/" + encodeURIComponent(user) + "/repos?sort=pushed&per_page=30").then((r) => (r.ok ? r.json() : [])),
    ]);
    return {
      ok: true,
      user: u.login,
      calendar: [],
      totals: {},
      followers: u.followers,
      repos: repos
        .filter((r) => !r.fork)
        .sort((a, b) => b.stargazers_count - a.stargazers_count)
        .slice(0, 6)
        .map((r) => ({ name: r.name, stars: r.stargazers_count, lang: r.language, pushed: r.pushed_at })),
    };
  }

  const GH_TTL = 30 * 60 * 1000; // matches the native cache; public API allows only 60 req/h
  const GH_FAIL_TTL = 5 * 60 * 1000;

  async function loadGithub() {
    if (!cfg.github.enabled) return renderGithub({ ok: false, error: "disabled in settings" });
    const want = (cfg.github.user || "").toLowerCase();
    let cached = null;
    try {
      cached = JSON.parse(localStorage.getItem("nixfoxStartGh") || "null");
    } catch (_e) {}
    if (cached && !(cached.ok && (!want || String(cached.user).toLowerCase() === want))) cached = null;
    const age = cached ? Date.now() - (cached._at || 0) : Infinity;
    if (cached && age < GH_TTL) return renderGithub(cached); // fresh: no native call, no network
    if (cached) renderGithub({ ...cached, stale: true });
    let failedAt = 0;
    try {
      failedAt = Number(localStorage.getItem("nixfoxStartGhFail") || 0);
    } catch (_e) {}
    if (Date.now() - failedAt < GH_FAIL_TTL) return cached ? undefined : renderGithub({ ok: false, error: "github unavailable (retrying later)" });

    let res = await native({ cmd: "github", user: cfg.github.user || undefined });
    if (!(res && res.ok) && cfg.github.user) {
      try {
        res = await publicGithub(cfg.github.user);
      } catch (err) {
        res = { ok: false, error: String(err && err.message ? err.message : err) };
      }
    }
    try {
      if (res && res.ok) {
        localStorage.setItem("nixfoxStartGh", JSON.stringify({ ...res, _at: Date.now() }));
        localStorage.removeItem("nixfoxStartGhFail");
      } else {
        localStorage.setItem("nixfoxStartGhFail", String(Date.now()));
      }
    } catch (_e) {}
    if (res && res.ok) renderGithub(res);
    else if (!cached) renderGithub(res);
  }

  // -----------------------------------------------------------------------
  // Pane 3: cmatrix rain (canvas + rAF; paused when hidden / reduced motion)
  // -----------------------------------------------------------------------

  const CHARSETS = {
    katakana: Array.from({ length: 56 }, (_, i) => String.fromCharCode(0xff66 + i)).concat("0123456789".split("")),
    binary: ["0", "1"],
    ascii: Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)),
  };

  function startMatrix() {
    const canvas = $("#matrix");
    if (!canvas) return;
    const g = canvas.getContext("2d");
    const chars = CHARSETS[cfg.matrix.charset] || CHARSETS.katakana;
    const speed = Math.max(0.1, Number(cfg.matrix.speed) || 1);
    const density = Math.max(0.05, Math.min(2, Number(cfg.matrix.density) || 1));
    const CELL = 15;
    let cols = 0;
    let rows = 0;
    let drops = [];
    let colors = null;
    let running = false;
    let last = 0;
    let carry = 0;

    function readColors() {
      const cs = getComputedStyle(document.documentElement);
      const v = (n, fb) => cs.getPropertyValue(n).trim() || fb;
      colors = { head: v("--nf-fg-bright", "#ffcc00"), body: v("--nf-fg", "#ffb000"), glow: v("--nf-glow", "rgba(255,176,0,0.55)") };
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, canvas.clientWidth);
      const h = Math.max(1, canvas.clientHeight);
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.font = CELL - 1 + 'px "JetBrainsMono Nerd Font","JetBrains Mono",ui-monospace,monospace';
      g.textBaseline = "top";
      cols = Math.max(1, Math.floor(w / CELL));
      rows = Math.max(1, Math.floor(h / CELL));
      drops = [];
      for (let i = 0; i < cols; i++) {
        drops.push(Math.random() < 0.5 * density ? Math.floor(Math.random() * rows) : -Math.floor(Math.random() * rows * 1.5));
      }
      readColors();
      for (let i = 0; i < rows * 2; i++) step(true); // pre-roll so it is never blank
    }

    function glyph(x, y, color, glow) {
      const px = x * CELL;
      const py = y * CELL;
      g.save();
      g.globalCompositeOperation = "destination-out";
      g.fillStyle = "#000";
      g.fillRect(px, py, CELL, CELL);
      g.restore();
      g.fillStyle = color;
      g.shadowColor = glow ? colors.glow : "transparent";
      g.shadowBlur = glow ? 8 : 0;
      g.fillText(chars[Math.floor(Math.random() * chars.length)], px + 1, py + 1);
      g.shadowBlur = 0;
    }

    function step(silentFade) {
      // fade every cell a little: trails decay without redrawing the world
      g.save();
      g.globalCompositeOperation = "destination-out";
      g.fillStyle = "rgba(0,0,0," + (silentFade ? 0.1 : 0.09) + ")";
      g.fillRect(0, 0, cols * CELL, rows * CELL);
      g.restore();
      for (let i = 0; i < cols; i++) {
        const y = drops[i];
        if (y >= 0 && y < rows) {
          if (y > 0) glyph(i, y - 1, colors.body, false);
          glyph(i, y, colors.head, true);
        }
        drops[i] = y + 1;
        if (drops[i] > rows + 6 && Math.random() < 0.06 * density) drops[i] = -Math.floor(Math.random() * rows * 0.4);
      }
    }

    function tick(now) {
      if (document.visibilityState !== "visible" || reducedMotion()) {
        running = false;
        return;
      }
      requestAnimationFrame(tick);
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      carry += dt * 18 * speed; // steps per second
      let n = Math.floor(carry);
      if (n < 1) return;
      carry -= n;
      n = Math.min(n, 4);
      while (n--) step(false);
    }

    function kick() {
      if (running || document.visibilityState !== "visible" || reducedMotion()) return;
      running = true;
      last = performance.now();
      requestAnimationFrame(tick);
    }

    if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);
    else window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", kick);
    window.addEventListener("nixfox-theme-preview", readColors);
    resize();
    kick();
    window.__nixfoxMatrix = { kick, resize };
  }

  // -----------------------------------------------------------------------
  // Boot: CRT power-on + POST
  // -----------------------------------------------------------------------

  // Resolves once this page is actually on screen: visible, and (with a short
  // timeout so it can never block) its window focused/painted.
  async function waitShown() {
    if (document.visibilityState !== "visible") {
      await new Promise((resolve) => {
        const on = () => {
          if (document.visibilityState !== "visible") return;
          document.removeEventListener("visibilitychange", on);
          resolve();
        };
        document.addEventListener("visibilitychange", on);
      });
    }
    if (!document.hasFocus()) {
      await new Promise((resolve) => {
        const done = () => { window.removeEventListener("focus", done); clearTimeout(t); resolve(); };
        const t = setTimeout(done, 800);
        window.addEventListener("focus", done);
      });
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }

  // The boot plays on the first visible start page of each browser window (the
  // background keeps the set of windows that already booted).
  async function shouldBoot() {
    if (!cfg.boot.enabled || reducedMotion()) return false;
    if (window.top !== window) return false;
    await waitShown();
    try {
      if (browser.storage.session) {
        const res = await browser.storage.session.get("nixfoxBooted");
        if (res && res.nixfoxBooted) return false; // global "already booted" override
        const claim = await browser.runtime.sendMessage({ type: "bootClaim" });
        if (claim && claim.ok) return !!claim.boot;
      }
    } catch (_e) {}
    try {
      const at = Number(localStorage.getItem("nixfoxBootedAt") || 0);
      if (Date.now() - at < 6 * 3600 * 1000) return false;
      localStorage.setItem("nixfoxBootedAt", String(Date.now()));
    } catch (_e) {}
    return true;
  }

  function finishBoot(el, instant) {
    if (el.dataset.done) return;
    el.dataset.done = "1";
    document.body.dataset.booting = "0";
    if (instant) {
      el.classList.add("boot-gone");
      el.remove();
      return;
    }
    el.classList.add("boot-out");
    setTimeout(() => el.remove(), 400);
  }

  function runBoot(sysPromise) {
    const el = $("#boot");
    const post = $("#boot-post");
    if (!el || !post) return;
    document.body.dataset.booting = "1";
    const total = Math.max(800, Number(cfg.boot.minMs) || 3000);
    const timers = [];
    let memTimer = 0;
    const done = (instant) => {
      timers.forEach(clearTimeout);
      clearInterval(memTimer);
      window.__nfBootSkip = null;
      finishBoot(el, instant);
    };
    window.__nfBootSkip = () => done(false); // wired to keys/clicks by boot-skip.js
    if (window.__nfBootSkipped) return done(true);

    const E = Nixfox.escapeHtml;
    const version = (browserInfo && browserInfo.version) || "ESR";
    const lines = [
      () => '<span class="hl">NIXFOX BIOS v0.1.0</span>  (C) 2026 ryuzaki.dev  Firefox ' + E(version),
      () => '<span class="dim">' + E((navigator.userAgent || "").slice(0, 80)) + "</span>",
      () => "",
      () => "CPU : " + E(sysinfo && sysinfo.cpu ? sysinfo.cpu + " x" + (sysinfo.cores || "?") : (navigator.hardwareConcurrency || "?") + " logical cores"),
      () => "MEM : <span id=\"boot-mem\">0K</span>",
      () => "",
      () => "Detecting devices ...",
      () => "  TTY0  ....  " + E(screen.width + "x" + screen.height + " framebuffer") + '  <span class="ok">[ OK ]</span>',
      () => "  DISK0 ....  " + E((sysinfo && sysinfo.disk) || "unknown") + '  <span class="ok">[ OK ]</span>',
      () => "  NET0  ....  " + (navigator.onLine ? "link up" : "no carrier") + '  <span class="ok">[ OK ]</span>',
      () => "  PWR0  ....  " + E((sysinfo && sysinfo.battery) || "AC") + '  <span class="ok">[ OK ]</span>',
      () => "",
      () => "Loading phosphor profile  " + E(current ? current.state.theme : "default") + '  <span class="ok">[ OK ]</span>',
      () => "Mounting /home  ...  " + '<span class="ok">[ OK ]</span>',
      () => 'Starting nixfox-session  ...  <span class="ok">[ OK ]</span>',
      () => "",
      () => '<span class="dim">press any key to skip</span><span class="cur"></span>',
    ];
    const first = total * 0.2;
    const span = total * 0.62;
    let memTarget = 0;
    lines.forEach((make, i) => {
      timers.push(
        setTimeout(() => {
          const row = document.createElement("div");
          row.innerHTML = make() || "&nbsp;";
          post.appendChild(row);
          if (row.querySelector("#boot-mem")) {
            const mem = row.querySelector("#boot-mem");
            const totalKb = sysinfo && sysinfo.memory_total ? parseFloat(sysinfo.memory_total) * 1048576 : 16 * 1048576;
            memTarget = Math.round(totalKb);
            let cur = 0;
            const t0 = performance.now();
            const dur = total * 0.28;
            memTimer = setInterval(() => {
              const p = Math.min(1, (performance.now() - t0) / dur);
              cur = Math.floor(memTarget * p);
              mem.textContent = cur + "K" + (p >= 1 ? "  OK" : "");
              if (p >= 1) clearInterval(memTimer);
            }, 50);
          }
        }, first + (span * i) / lines.length)
      );
    });
    timers.push(setTimeout(() => done(false), total));
    if (sysPromise) sysPromise.then(() => {});
  }

  // -----------------------------------------------------------------------
  // Layout + wiring
  // -----------------------------------------------------------------------

  function applyLayout() {
    const panes = $("#panes");
    if (!panes) return;
    const n = Math.max(1, cfg.panes.length);
    // Fewer than three panes always fall back to equal columns.
    panes.dataset.layout = cfg.panes.length === 3 ? cfg.layout : "three-columns";
    const named = panes.dataset.layout === "split"; // split places panes by name, not slot
    panes.style.setProperty("--nf-panes", String(n));
    document.querySelectorAll(".pane").forEach((p) => {
      const idx = cfg.panes.indexOf(p.dataset.pane);
      p.hidden = idx < 0;
      p.style.gridArea = idx >= 0 && !named ? "s" + (idx + 1) : "";
    });
  }

  function setupStartKeys() {
    const glassBtn = $("#open-glass");
    if (glassBtn) glassBtn.addEventListener("click", () => window.NixfoxOverlay && window.NixfoxOverlay.openGlass());
    const terminalBtn = $("#open-terminal");
    if (terminalBtn) terminalBtn.addEventListener("click", () => sendBackground({ type: "vimCommand", line: "terminal" }));
  }

  function initOverlay() {
    if (!window.NixfoxOverlay) return;
    window.NixfoxOverlay.ensureRoot();
    try {
      const port = browser.runtime.connect({ name: "start" });
      port.onMessage.addListener((msg) => window.NixfoxOverlay.handlePortMessage(msg));
    } catch (_e) {}
    browser.runtime.onMessage.addListener((msg) => {
      if (msg && typeof msg === "object" && msg.type === "stateChanged" && msg.payload && msg.payload.ok) applyPayload(msg.payload);
    });
  }

  async function boot() {
    cfg = await loadConfig();
    const bootDecision = shouldBoot();
    $("#fetch-logo").textContent = LOGO;
    applyLayout();
    initOverlay();
    setupStartKeys();
    if (window.NixfoxSaver) window.NixfoxSaver.configure(cfg.saver);
    tickClock();
    renderFetch();
    startMatrix();

    const stateP = sendBackground({ type: "getState" }).then((r) => {
      if (r && r.ok) applyPayload(r);
    });
    const infoP = (browser.runtime.getBrowserInfo ? browser.runtime.getBrowserInfo().catch(() => null) : Promise.resolve(null)).then((i) => {
      browserInfo = i;
    });
    const sysP = loadSysinfo();
    loadFastfetch();
    loadGithub();

    if (await bootDecision) {
      runBoot(Promise.all([stateP, infoP, sysP]));
    } else {
      const el = $("#boot");
      if (el) finishBoot(el, true);
    }
    await Promise.all([stateP, infoP, sysP]);
    renderFetch();

    // Dev/demo hooks: ?demo=palette|glass|mru opens the matching overlay on load.
    const demo = new URLSearchParams(location.search).get("demo");
    if (demo === "palette") {
      setTimeout(() => window.NixfoxOverlay && window.NixfoxOverlay.openPalette(), 200);
    } else if (demo === "glass") {
      setTimeout(() => window.NixfoxOverlay && window.NixfoxOverlay.openGlass(), 300);
    } else if (demo === "mru") {
      const tabs = await browser.tabs.query({ currentWindow: true }).catch(() => []);
      if (tabs.length <= 1) {
        await browser.tabs.create({ url: "https://example.com", active: false }).catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 800));
      }
      sendBackground({ type: "mruStep", dir: 1 });
    }
  }

  window.__nfStart = { renderGithub, renderFetch, showFastfetch }; // test hooks
  boot();
})();
