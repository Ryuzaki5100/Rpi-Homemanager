/* NIXFOX shared helpers: theme application, fuzzy matching, DOM helpers.
 * Loaded by extension pages, content scripts and the background script.
 */
(function (root) {
  "use strict";

  const Nixfox = (root.Nixfox = root.Nixfox || {});

  const THEME_VAR_MAP = {
    bg: "bg",
    bg_alt: "bg-alt",
    bg_float: "bg-float",
    fg: "fg",
    fg_bright: "fg-bright",
    fg_dim: "fg-dim",
    fg_muted: "fg-muted",
    accent: "accent",
    accent_alt: "accent-alt",
    warn: "warn",
    error: "error",
    border: "border",
    selection_bg: "selection-bg",
    selection_fg: "selection-fg",
    glow: "glow",
    scanline: "scanline",
    tint: "tint",
  };

  // Live UI-font override from the settings page (storage.local `nixfoxSettings`,
  // flat ids). Merged into every cssVars() result; extension pages also get it
  // applied to <html> as soon as it changes. Never touches web page content.
  Nixfox.fontVars = {};
  const FAMILY_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,59}$/;
  function readFontVars(flat) {
    const out = {};
    const f = flat && flat["nixfox.font.family"];
    const w = flat && flat["nixfox.font.weight"];
    if (typeof f === "string" && FAMILY_RE.test(f)) {
      out["--nf-font-family"] = JSON.stringify(f) + ', "JetBrainsMono Nerd Font", ui-monospace, monospace';
    }
    if (Number.isInteger(w) && w >= 100 && w <= 900) out["--nf-font-weight"] = String(w);
    return out;
  }
  function setFontVars(flat) {
    const prev = Nixfox.fontVars;
    Nixfox.fontVars = readFontVars(flat);
    if (typeof document !== "undefined" && root.location && root.location.protocol === "moz-extension:" && document.documentElement) {
      const st = document.documentElement.style;
      for (const k of Object.keys(prev)) if (!(k in Nixfox.fontVars)) st.removeProperty(k);
      for (const [k, v] of Object.entries(Nixfox.fontVars)) st.setProperty(k, v);
    }
  }
  try {
    if (root.browser && root.browser.storage && root.browser.storage.local) {
      root.browser.storage.local.get("nixfoxSettings").then((r) => setFontVars(r && r.nixfoxSettings)).catch(() => {});
      root.browser.storage.onChanged.addListener((ch, area) => {
        if (area === "local" && ch.nixfoxSettings) setFontVars(ch.nixfoxSettings.newValue);
      });
    }
  } catch (_e) {}

  Nixfox.cssVars = function (theme, knobs) {
    const t = theme || {};
    const k = knobs || {};
    const vars = {};
    for (const [key, name] of Object.entries(THEME_VAR_MAP)) {
      if (typeof t[key] === "string") vars["--nf-" + name] = t[key];
    }
    const num = (value, fallback) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    };
    vars["--nf-scanlines"] = (num(k.scanlines, 45) / 100).toFixed(2);
    vars["--nf-ui-font-size"] = Math.max(11, Math.min(20, Math.round(num(k.ui_font_size, 14)))) + "px";
    vars["--nf-text-tint"] = String(num(k.text_tint, 0.6));
    vars["--nf-bloom"] = (num(k.bloom, 45) / 100).toFixed(2);
    vars["--nf-vignette"] = (num(k.vignette, 58) / 100).toFixed(2);
    vars["--nf-overlay-on"] = k.overlay === false ? "0" : "1";
    vars["--nf-overlay-strength"] = (num(k.overlay_strength, 35) / 100).toFixed(2);
    vars["--nf-flicker-on"] = k.flicker ? "1" : "0";
    vars["--nf-curvature-on"] = k.curvature ? "1" : "0";
    vars["--nf-bezel-w"] = k.bezel === false ? "0px" : "10px";
    vars["--nf-bezel-r"] = k.bezel === false ? "0px" : "16px";
    const transparencyOn = k.transparency !== false;
    const level = Math.max(0, Math.min(100, num(k.transparency_level, 30)));
    const base = Math.max(0, Math.min(100, 100 - level));
    vars["--nf-transparency-on"] = transparencyOn ? "1" : "0";
    if (!transparencyOn) {
      vars["--nf-glass-pct"] = "100%";
      vars["--nf-glass-pct-strong"] = "100%";
      vars["--nf-glass-pct-weak"] = "100%";
      vars["--nf-page-alpha"] = "100%";
      vars["--nf-page-alpha-strong"] = "100%";
    } else {
      vars["--nf-glass-pct"] = base + "%";
      vars["--nf-glass-pct-strong"] = Math.min(100, base + 15) + "%";
      vars["--nf-glass-pct-weak"] = Math.max(0, base - 25) + "%";
      // Page glass uses a gentler see-through curve than chrome surfaces:
      // 70% slider -> 35% see-through (65% opaque), 100% -> 50% see-through.
      const pageBase = Math.max(0, Math.min(100, Math.round(100 - level * 0.5)));
      vars["--nf-page-alpha"] = pageBase + "%";
      vars["--nf-page-alpha-strong"] = Math.min(100, pageBase + 20) + "%";
    }
    Object.assign(vars, Nixfox.fontVars);
    return vars;
  };

  Nixfox.applyTheme = function (el, theme, knobs) {
    if (!el) return;
    const vars = Nixfox.cssVars(theme, knobs);
    for (const [key, value] of Object.entries(vars)) {
      el.style.setProperty(key, value);
    }
  };

  Nixfox.fallbackPayload = function () {
    const themes = root.NIXFOX_THEMES || {};
    const order = root.NIXFOX_THEME_ORDER || Object.keys(themes);
    const defaults = root.NIXFOX_DEFAULTS || {
      theme: "retro-orange",
      knobs: {
        scanlines: 45,
        text_tint: 0.6,
        ui_font_size: 14,
        bloom: 45,
        vignette: 58,
        bezel: true,
        power_on: true,
        overlay: true,
        overlay_strength: 35,
        flicker: false,
        curvature: false,
        transparency: true,
        transparency_level: 30,
        preset: "standard",
      },
    };
    const theme = themes[defaults.theme] || themes[order[0]] || {};
    return {
      ok: true,
      state: defaults,
      theme,
      themes: order.map((name) => themes[name]).filter(Boolean),
      defaults,
      paths: {},
    };
  };

  Nixfox.escapeHtml = function (value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  };

  // Fuzzy subsequence score: null when `query` isn't a subsequence of `text`.
  Nixfox.fuzzyScore = function (query, text) {
    const q = String(query || "").toLowerCase().trim();
    const t = String(text || "").toLowerCase();
    if (!q) return 0;
    let qi = 0;
    let score = 0;
    let streak = 0;
    let lastIndex = -99;
    for (let i = 0; i < t.length && qi < q.length; i++) {
      const ch = t[i];
      if (ch === q[qi]) {
        let bonus = 1;
        if (i === lastIndex + 1) {
          streak += 1;
          bonus += streak * 2;
        } else {
          streak = 0;
        }
        if (i === 0 || /[\s/\-_.:@#]/.test(t[i - 1])) bonus += 3;
        if (t[i] === q[qi] && text[i] === q[qi]) bonus += 1; // case match
        score += bonus;
        lastIndex = i;
        qi += 1;
      }
    }
    if (qi < q.length) return null;
    // Prefer shorter matches and matches starting earlier.
    score -= Math.min(8, Math.floor(t.length / 12));
    return score;
  };

  Nixfox.formatClock = function (date) {
    const pad = (n) => String(n).padStart(2, "0");
    return {
      time: pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds()),
      date:
        date.getFullYear() +
        "-" +
        pad(date.getMonth() + 1) +
        "-" +
        pad(date.getDate()),
      weekday: date.toLocaleDateString(undefined, { weekday: "short" }).toUpperCase(),
    };
  };

  Nixfox.shortUrl = function (url) {
    try {
      const u = new URL(url);
      const path = u.pathname && u.pathname !== "/" ? u.pathname : "";
      return (u.hostname.replace(/^www\./, "") + path).slice(0, 72);
    } catch (_e) {
      return String(url || "").slice(0, 72);
    }
  };

  Nixfox.hostname = function (url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch (_e) {
      return "";
    }
  };

  Nixfox.debounce = function (fn, ms) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), ms);
    };
  };
})(typeof window !== "undefined" ? window : globalThis);
