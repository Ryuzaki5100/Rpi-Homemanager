/* NIXFOX start page: gothic-l braille animation, fastfetch-style readout,
 * live clock, palette swatches and the CRT power-on transition.
 */
(function () {
  "use strict";

  const Nixfox = window.Nixfox || {};
  const $ = (sel) => document.querySelector(sel);

  let current = null;
  let sysinfo = null;
  let browserInfo = null;
  let uptimeBase = null;
  let uptimeFetchedAt = 0;
  let scene = null;
  let lastFrame = 0;
  let animationStart = performance.now();
  const COLS = 72;
  const ROWS = 26;

  function sendBackground(message) {
    try {
      return browser.runtime.sendMessage(message).catch((err) => ({ ok: false, error: String(err) }));
    } catch (err) {
      return Promise.resolve({ ok: false, error: String(err) });
    }
  }

  // -----------------------------------------------------------------------
  // Theme / knobs
  // -----------------------------------------------------------------------

  function applyPayload(payload) {
    if (!payload || !payload.ok) return;
    current = payload;
    Nixfox.applyTheme(document.documentElement, payload.theme, payload.state.knobs);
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
        "scanlines " +
        knobs.scanlines +
        " / bloom " +
        knobs.bloom +
        " / vignette " +
        knobs.vignette +
        (knobs.overlay ? "" : " / overlay off") +
        (knobs.flicker ? " / flicker" : "") +
        (knobs.curvature ? " / curvature" : "");
    }
    renderSwatches(payload.theme);
    renderFetch();
    if (!knobs.power_on) skipPowerOn();
  }

  function renderSwatches(theme) {
    const el = $("#swatches");
    if (!el || !theme) return;
    const keys = ["bg_alt", "bg", "fg_muted", "fg_dim", "fg", "fg_bright", "accent", "accent_alt", "warn", "error", "selection_bg"];
    el.innerHTML =
      '<span class="sw-label">palette</span>' +
      keys
        .filter((k) => theme[k])
        .map(
          (k) =>
            '<span class="sw" style="background:' +
            Nixfox.escapeHtml(theme[k]) +
            '" title="' +
            Nixfox.escapeHtml(k + " " + theme[k]) +
            '"></span>'
        )
        .join("") +
      '<span class="sw-name">' +
      Nixfox.escapeHtml(theme.name || "") +
      "</span>";
  }

  // -----------------------------------------------------------------------
  // Clock + uptime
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

  function tickClock() {
    const now = new Date();
    const fmt = Nixfox.formatClock(now);
    const t = $("#clock-time");
    const d = $("#clock-date");
    const w = $("#clock-weekday");
    if (t) t.textContent = fmt.time;
    if (d) d.textContent = fmt.date;
    if (w) w.textContent = fmt.weekday;
    if (sysinfo && typeof sysinfo.uptime_seconds === "number") {
      const elapsed = (Date.now() - uptimeFetchedAt) / 1000;
      const cell = document.querySelector('[data-fetch="uptime"]');
      if (cell) cell.textContent = formatUptime(sysinfo.uptime_seconds + elapsed);
    }
  }

  // -----------------------------------------------------------------------
  // Fastfetch-style readout
  // -----------------------------------------------------------------------

  function addRow(label, value) {
    return (
      '<dt>' +
      Nixfox.escapeHtml(label) +
      "</dt><dd>" +
      (value && value.html ? value.html : Nixfox.escapeHtml(value)) +
      "</dd>"
    );
  }

  function renderFetch() {
    const rows = $("#fetch-rows");
    const who = $("#fetch-who");
    if (!rows) return;
    const payload = current || Nixfox.fallbackPayload();
    const state = payload.state;
    const themeLabel = (payload.theme && payload.theme.label) || state.theme;
    if (who) {
      const user = (sysinfo && sysinfo.user) || "";
      const host = (sysinfo && sysinfo.host) || "nixfox";
      who.textContent = user ? user + "@" + host : host;
    }
    const html = [];
    if (sysinfo) {
      html.push(addRow("os", sysinfo.os || "unknown"));
      if (sysinfo.cpu) {
        const cores = sysinfo.cores ? " (" + sysinfo.cores + " cores)" : "";
        html.push(addRow("cpu", (sysinfo.cpu || "") + cores));
      }
      if (sysinfo.memory_total) {
        html.push(
          addRow(
            "memory",
            (sysinfo.memory_used || "?") +
              " / " +
              sysinfo.memory_total +
              (sysinfo.memory_pct != null ? " (" + sysinfo.memory_pct + "%)" : "")
          )
        );
      }
      if (sysinfo.battery) html.push(addRow("battery", sysinfo.battery));
      html.push(
        addRow(
          "uptime",
          { html: '<span data-fetch="uptime">' + Nixfox.escapeHtml(sysinfo.uptime || "—") + "</span>" }
        )
      );
    } else {
      html.push(addRow("os", "loading host info…"));
    }
    const browserVersion = (browserInfo && browserInfo.version) || "?";
    html.push(
      addRow(
        "nixfox",
        { html: "NIXFOX " + Nixfox.escapeHtml(browserVersion) + ' <span class="val-dim">/</span> ' + Nixfox.escapeHtml(themeLabel) }
      )
    );
    rows.innerHTML = html.join("");
  }

  // -----------------------------------------------------------------------
  // Gothic-l braille animation
  // -----------------------------------------------------------------------

  function fitArt() {
    const wrap = $("#art-wrap");
    const pre = $("#gothic-l");
    if (!wrap || !pre || !scene) return;
    const rect = wrap.getBoundingClientRect();
    const availW = Math.max(120, rect.width - 8);
    const availH = Math.max(120, rect.height - 8);
    const byW = availW / (COLS * 0.62);
    const byH = availH / (ROWS * 1.04);
    const fontSize = Math.max(4.8, Math.min(18, byW, byH));
    pre.style.fontSize = fontSize.toFixed(2) + "px";
    pre.style.lineHeight = (fontSize * 1.04).toFixed(2) + "px";
  }

  function startArt() {
    const pre = $("#gothic-l");
    if (!pre || !window.NixfoxGothicL) return;
    scene = window.NixfoxGothicL.create(COLS, ROWS, { seed: 3 });
    if (!scene) {
      pre.textContent = "(gothic-l glyph data missing)";
      return;
    }
    fitArt();
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => fitArt());
      ro.observe($("#art-wrap"));
    } else {
      window.addEventListener("resize", fitArt);
    }
    const loop = (now) => {
      if (!document.hidden) {
        if (now - lastFrame >= 1000 / 15 - 2) {
          lastFrame = now;
          const t = (now - animationStart) / 1000;
          pre.innerHTML = scene.renderHtml(t);
        }
      } else {
        animationStart = now - 1000 * ((lastFrame - animationStart) / 1000);
      }
      requestAnimationFrame(loop);
    };
    // Draw the first frame immediately.
    pre.innerHTML = scene.renderHtml(0);
    requestAnimationFrame(loop);
  }

  // -----------------------------------------------------------------------
  // Power-on transition
  // -----------------------------------------------------------------------

  function skipPowerOn() {
    const el = $("#power-on");
    if (el && !el.classList.contains("nf-power-skip")) el.classList.add("nf-power-skip");
  }

  function setupPowerOn() {
    const el = $("#power-on");
    if (!el) return;
    window.addEventListener("keydown", skipPowerOn, { capture: true, once: true });
    window.addEventListener("pointerdown", skipPowerOn, { capture: true, once: true });
    el.addEventListener("animationend", () => {
      el.classList.add("nf-power-skip");
    });
  }

  // -----------------------------------------------------------------------
  // Boot
  // -----------------------------------------------------------------------

  let pendingSpaceAt = 0;
  let pendingGAt = 0;

  function setupStartKeys() {
    const glassBtn = $("#open-glass");
    if (glassBtn) {
      glassBtn.addEventListener("click", () => {
        if (window.NixfoxOverlay) window.NixfoxOverlay.openGlass();
      });
    }
    window.addEventListener("keydown", (e) => {
      const overlay = window.NixfoxOverlay;
      if (!overlay) return;
      if (overlay.isPaletteOpen()) return; // palette input handles its own keys
      const target = e.target;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = e.key;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && key.toLowerCase() === "p") {
        e.preventDefault();
        overlay.openPalette();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        if (key === "h" || key === "H" || key === "ArrowLeft" || e.code === "KeyH") {
          e.preventDefault();
          sendBackground({ type: "focusSidebar" });
          return;
        }
        if (key === "l" || key === "L" || key === "ArrowRight" || e.code === "KeyL") {
          e.preventDefault();
          sendBackground({ type: "focusContent" });
          return;
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (key === "g") {
        pendingGAt = Date.now();
        return;
      }
      if (pendingGAt) {
        const elapsed = Date.now() - pendingGAt;
        pendingGAt = 0;
        if (elapsed < 700) {
          const k = key.toLowerCase();
          if (k === "c") {
            e.preventDefault();
            overlay.openGlass();
            return;
          }
          if (k === "b") {
            e.preventDefault();
            sendBackground({ type: "toggleSidebar" });
            return;
          }
        }
      }

      // Space is the leader key (matching ~/nixvim): Space Space palette,
      // Space e / Space h toggle the tab-tree sidebar.
      if (key === " ") {
        e.preventDefault();
        const now = Date.now();
        if (now - pendingSpaceAt < 650) {
          pendingSpaceAt = 0;
          overlay.openPalette();
        } else {
          pendingSpaceAt = now;
        }
        return;
      }
      if (pendingSpaceAt) {
        const elapsed = Date.now() - pendingSpaceAt;
        pendingSpaceAt = 0;
        if (elapsed < 800) {
          const k = key.toLowerCase();
          if (k === "e" || k === "h") {
            e.preventDefault();
            sendBackground({ type: "toggleSidebar" });
            return;
          }
        }
      }

      if (key === "Tab") {
        e.preventDefault();
        sendBackground({ type: "mruStep", dir: e.shiftKey ? -1 : 1 });
        return;
      }
      if (key === "Enter" && overlay.isMruOpen()) {
        e.preventDefault();
        sendBackground({ type: "mruCommit" });
        return;
      }
      if (key === "Escape" && overlay.isMruOpen()) {
        e.preventDefault();
        sendBackground({ type: "mruCancel" });
      }
    });
  }

  function initOverlay() {
    if (!window.NixfoxOverlay) return;
    window.NixfoxOverlay.ensureRoot();
    const fallback = Nixfox.fallbackPayload();
    if (fallback) {
      Nixfox.applyTheme(document.documentElement, fallback.theme, fallback.state.knobs);
    }
    try {
      const port = browser.runtime.connect({ name: "start" });
      port.onMessage.addListener((msg) => {
        window.NixfoxOverlay.handlePortMessage(msg);
      });
    } catch (_e) {}
    browser.runtime.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "stateChanged" && msg.payload && msg.payload.ok) {
        applyPayload(msg.payload);
      }
    });
  }

  async function boot() {
    initOverlay();
    setupStartKeys();
    setupPowerOn();
    startArt();
    tickClock();
    setInterval(tickClock, 250);

    const fallback = Nixfox.fallbackPayload();
    if (fallback) applyPayload(fallback);

    const [stateRes, sysRes, info] = await Promise.all([
      sendBackground({ type: "getState" }),
      sendBackground({ type: "getSysinfo" }),
      browser.runtime.getBrowserInfo ? browser.runtime.getBrowserInfo().catch(() => null) : Promise.resolve(null),
    ]);
    if (stateRes && stateRes.ok) applyPayload(stateRes);
    if (sysRes && sysRes.ok && sysRes.sysinfo) {
      sysinfo = sysRes.sysinfo;
      uptimeFetchedAt = Date.now();
    }
    browserInfo = info;
    renderFetch();
    tickClock();

    // Small dev/demo hooks: ?demo=palette or ?demo=mru opens the matching
    // overlay on load (handy for screenshots and smoke tests).
    const demo = new URLSearchParams(location.search).get("demo");
    if (demo === "palette") {
      setTimeout(() => window.NixfoxOverlay && window.NixfoxOverlay.openPalette(), 200);
    } else if (demo === "glass") {
      setTimeout(() => window.NixfoxOverlay && window.NixfoxOverlay.openGlass(), 300);
    } else if (demo === "mru") {
      (async () => {
        const tabs = await browser.tabs.query({ currentWindow: true }).catch(() => []);
        if (tabs.length <= 1) {
          await browser.tabs.create({ url: "https://example.com", active: false }).catch(() => {});
          await new Promise((resolve) => setTimeout(resolve, 800));
        }
        sendBackground({ type: "mruStep", dir: 1 });
      })();
    }
  }

  boot();
})();
