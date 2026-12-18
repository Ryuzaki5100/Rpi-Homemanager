/* NIXFOX settings schema: the single description of every setting the settings
 * page (settings/settings.html) can show. Mirrored by the native host
 * (scripts/nixfox_ctl.py SETTINGS_SPEC), which re-validates every write, and by
 * the pref allowlist in experiments/nixfox/parent.js.
 *
 * Entry: { id, cat, label, help, type, default, apply, ... }
 *   type:  bool | int | float | enum | text | list-enum | list-text | key | action | layouts | hostmap
 *   apply: knob | theme | preset | storage | pref | engine | action
 *   ids:   nixfox.<option path> | knobs.<knob> | theme | firefoxPrefs.<pref> |
 *          keys.leader.<id> | keys.ctrlw.<id> | settings.openAs
 */
(function (root) {
  "use strict";

  const CATS = [
    "Appearance / CRT", "Fonts", "Theme", "Keys", "Start page", "Screensaver", "Terminal",
    "Tiling", "Hints & passthrough", "Extensions",
    "Firefox: General / Startup", "Firefox: Search", "Firefox: Privacy & tracking",
    "Firefox: Downloads", "Firefox: Scrolling", "Firefox: Media",
  ];

  const S = [];
  const add = (cat, id, label, type, def, extra) => S.push(Object.assign({ cat, id, label, type, default: def, apply: "storage" }, extra || {}));
  const opts = (...vals) => vals.map((v) => (Array.isArray(v) ? { value: v[0], label: v[1] } : { value: v, label: String(v) }));

  // --- Appearance / CRT (runtime knobs; native, live) ---
  const A = "Appearance / CRT";
  const knob = (id, label, help, min, max, def) =>
    add(A, "knobs." + id, label, "int", def, { apply: "knob", knob: id, min, max, step: 1, help });
  knob("scanlines", "Scanlines", "Strength of the CRT scanline overlay (0-100).", 0, 100, 45);
  knob("bloom", "Bloom", "Phosphor glow strength (0-100).", 0, 100, 45);
  knob("vignette", "Vignette", "Dark edge falloff (0-100).", 0, 100, 58);
  add(A, "knobs.bezel", "Bezel", "bool", true, { apply: "knob", knob: "bezel", help: "Draw the CRT bezel around windows." });
  add(A, "knobs.power_on", "Power-on animation", "bool", true, { apply: "knob", knob: "power_on", help: "CRT power-on flash when a window opens." });
  add(A, "knobs.curvature", "Curvature", "bool", false, { apply: "knob", knob: "curvature", help: "Barrel-curve the screen corners." });
  add(A, "knobs.transparency", "Transparency", "bool", true, { apply: "knob", knob: "transparency", help: "Glass transparency of the browser chrome." });
  knob("transparency_level", "Transparency level", "How see-through the glass is (0-100).", 0, 100, 30);
  add(A, "knobs.text_tint", "Text tint", "float", 0.6, { apply: "knob", knob: "text_tint", min: 0, max: 1, step: 0.05, help: "Phosphor tint applied to page text (0-1)." });
  add(A, "knobs.preset", "CRT preset", "enum", "standard", { apply: "preset", options: opts("dim", "standard", "overdrive"), help: "Applies scanlines/bloom/vignette presets (nixfox.defaultPreset)." });
  add(A, "settings.openAs", "Open settings as", "enum", "float", { options: opts("float", "side", "bottom", "tab"), help: "Where this settings page opens: floating popup window, tiled side/bottom pane or a tab." });

  // --- Fonts ---
  const F = "Fonts";
  add(F, "nixfox.font.family", "UI font family", "text", "JetBrains Mono", { pattern: "^[A-Za-z0-9][A-Za-z0-9 _.-]{0,59}$", help: "Font for all browser UI (never web page content). Must be installed." });
  add(F, "knobs.ui_font_size", "UI font size", "int", 14, { apply: "knob", knob: "ui_font_size", min: 11, max: 20, step: 1, help: "Base UI font size in px (11-20)." });
  add(F, "nixfox.font.weight", "UI font weight", "int", 500, { min: 100, max: 900, step: 100, help: "500-600 keeps the UI bold, not thin." });

  // --- Theme ---
  add("Theme", "theme", "Colorscheme", "enum", "retro-orange", { apply: "theme", options: [], help: "Live palette (phosphor and base16 schemes). Written to Nix as defaultTheme." });

  // --- Keys (leader and Ctrl-w tables of vim.js) ---
  const K = "Keys";
  const LEADER = [
    ["sidebar", "e", "toggle sidebar"], ["focusSidebar", "h", "focus sidebar"], ["paletteSpace", " ", "command palette (leader leader)"],
    ["terminalTab", "T", "terminal tab"], ["terminal", "t", "terminal (default)"], ["palette", "p", "command palette"],
    ["open", "o", "open URL"], ["splitDown", "s", "split below (pick)"], ["splitRight", "v", "split right (pick)"],
    ["window", "w", "window / pane keys"], ["settings", ",", "settings"],
    ["help", "?", "help (tiling, keys)"],
  ];
  const CTRLW = [
    ["splitRight", "v", "split right (pick)"], ["splitDown", "s", "split below (pick)"], ["close", "q", "close pane"],
    ["zoom", "o", "zoom pane toggle"], ["equalize", "=", "equalize panes"], ["moveLeft", "H", "move pane left"],
    ["moveDown", "J", "move pane down"], ["moveUp", "K", "move pane up"], ["moveRight", "L", "move pane right"],
    ["focusLeft", "h", "focus left"], ["focusDown", "j", "focus down"], ["focusUp", "k", "focus up"],
    ["focusRight", "l", "focus right"], ["next", "w", "next pane"], ["prev", "W", "previous pane"],
  ];
  for (const [id, key, desc] of LEADER) add(K, "keys.leader." + id, "<leader> " + desc, "key", key, { group: "leader", help: "Key pressed after the leader (Space) in normal mode." });
  for (const [id, key, desc] of CTRLW) add(K, "keys.ctrlw." + id, "<C-w> " + desc, "key", key, { group: "ctrlw", help: "Key pressed after Ctrl-w in normal mode." });

  // --- Start page ---
  const P = "Start page";
  add(P, "nixfox.start.boot.enabled", "Boot sequence", "bool", true, { help: "Play the boot sequence on the start page." });
  add(P, "nixfox.start.boot.minMs", "Boot minimum (ms)", "int", 3000, { min: 1, max: 60000, step: 250, help: "Minimum boot sequence duration." });
  add(P, "nixfox.start.layout", "Layout", "enum", "split", { options: opts("split", "three-columns", "left-stack", "top-wide"), help: "Start page pane layout." });
  add(P, "nixfox.start.panes", "Panes (order = slots)", "list-enum", ["matrix", "fetch", "github"], { options: opts("fetch", "github", "matrix"), help: "Panes shown, in slot order. a add, dd delete, J/K reorder." });
  add(P, "nixfox.start.fetch.tool", "Fetch tool", "enum", "nitch", { options: opts("nitch", "fastfetch"), help: "System-info program in the fetch pane (nitch falls back to fastfetch when missing)." });
  add(P, "nixfox.start.github.enabled", "GitHub pane", "bool", true, { help: "Show the GitHub pane." });
  add(P, "nixfox.start.github.user", "GitHub user", "text", "", { pattern: "^[A-Za-z0-9-]{0,39}$", help: "GitHub login for the pane (empty: pane stays idle)." });
  add(P, "nixfox.start.matrix.speed", "Matrix speed", "float", 1, { min: 0.1, max: 5, step: 0.1, help: "Matrix rain speed multiplier." });
  add(P, "nixfox.start.matrix.density", "Matrix density", "float", 1, { min: 0.1, max: 5, step: 0.1, help: "Matrix rain density multiplier." });
  add(P, "nixfox.start.matrix.charset", "Matrix charset", "enum", "katakana", { options: opts("katakana", "binary", "ascii"), help: "Matrix rain character set." });

  // --- Screensaver ---
  const V = "Screensaver";
  add(V, "nixfox.start.saver.enabled", "Screensaver", "bool", true, { help: "Idle screensaver." });
  add(V, "nixfox.start.saver.idleMinutes", "Idle minutes", "float", 5, { min: 0.5, max: 240, step: 0.5, help: "Idle time before the screensaver starts." });
  add(V, "nixfox.start.saver.scene", "Scene", "enum", "random", { options: opts("random", "gothic-l", "drift", "level-0"), help: "Screensaver scene." });

  // --- Terminal ---
  const T = "Terminal";
  add(T, "nixfox.terminal.backend", "Backend", "enum", "ghostty", { options: opts("ghostty", "xterm"), help: "Ghostty tiled by NIXFOX (Accessibility) or the in-browser xterm.js terminal." });
  add(T, "nixfox.terminal.position", "Position", "enum", "side", { options: opts("side", "bottom"), help: "Where the default terminal (leader t) opens." });
  add(T, "nixfox.terminal.ratio", "Ghostty size ratio", "float", 0.4, { min: 0.15, max: 0.8, step: 0.05, help: "Share of the screen the tiled Ghostty takes." });
  add(T, "nixfox.terminal.command", "Ghostty command", "text", "nvim", { pattern: "^[A-Za-z0-9_./ =:+-]{1,200}$", help: "Command Ghostty runs when NIXFOX launches it." });

  // --- Tiling ---
  add("Tiling", "tiling.layouts", "Saved layouts", "layouts", [], { apply: "action", help: "Layouts saved with :layout save <name>. dd or R deletes the selected one." });

  // --- Hints & passthrough ---
  const H = "Hints & passthrough";
  add(H, "nixfox.passthroughSites", "Passthrough site globs", "list-text", [], { pattern: "^[A-Za-z0-9*.-]{1,253}$", help: "Host globs where NIXFOX consumes no keys (e.g. *.youtube.com). a add, dd delete." });
  add(H, "runtime.passthroughHosts", "Runtime passthrough hosts", "hostmap", [], { apply: "action", help: "Hosts toggled with the palette command 'Passthrough: toggle for this site' (this machine only)." });

  // --- Extensions ---
  add("Extensions", "action.extensions", "Extension manager", "action", null, { apply: "action", actionLabel: "open the palette Extensions view", help: "Search, install, enable and remove add-ons (recorded in firefox/extensions.json)." });

  // --- Firefox prefs (allowlist lives in parent.js and nixfox_ctl.py) ---
  const pref = (cat, name, label, type, def, extra) =>
    add(cat, "firefoxPrefs." + name, label, type, def, Object.assign({ apply: "pref", pref: name }, extra || {}));
  const G = "Firefox: General / Startup";
  pref(G, "browser.startup.page", "On startup", "enum", 1, { options: opts([0, "blank page"], [1, "home page"], [3, "restore previous session"]), help: "What Firefox opens on launch." });
  pref(G, "browser.startup.homepage", "Home page", "text", "about:newtab", { pattern: "^(https?://[^\\s|]+|about:[a-z-]+)$", help: "http(s) URL or about: page (no | multi-homepage)." });
  pref(G, "browser.tabs.loadInBackground", "Open links in background tabs", "bool", true, { help: "New tabs from links do not steal focus." });
  const E = "Firefox: Search";
  add(E, "engine.default", "Default search engine", "enum", "DuckDuckGo", { apply: "engine", options: [], help: "Applies live to this profile (Nix sets the engine at build time)." });
  pref(E, "browser.search.suggest.enabled", "Search suggestions", "bool", true, { help: "Show search suggestions." });
  pref(E, "browser.urlbar.suggest.history", "Address bar: history", "bool", true, {});
  pref(E, "browser.urlbar.suggest.bookmark", "Address bar: bookmarks", "bool", true, {});
  pref(E, "browser.urlbar.suggest.openpage", "Address bar: open tabs", "bool", true, {});
  pref(E, "browser.urlbar.suggest.searches", "Address bar: searches", "bool", true, {});
  const Y = "Firefox: Privacy & tracking";
  pref(Y, "privacy.trackingprotection.enabled", "Tracking protection", "bool", false, { help: "Block known trackers in all windows." });
  pref(Y, "privacy.trackingprotection.socialtracking.enabled", "Block social trackers", "bool", false, {});
  pref(Y, "privacy.globalprivacycontrol.enabled", "Global Privacy Control", "bool", false, { help: "Send the GPC signal." });
  pref(Y, "privacy.donottrackheader.enabled", "Do Not Track header", "bool", false, {});
  pref(Y, "network.cookie.cookieBehavior", "Cookie policy", "enum", 5, { options: opts([0, "accept all"], [1, "block third-party"], [2, "block all"], [3, "block unvisited"], [4, "block cross-site (legacy)"], [5, "total cookie protection"]), help: "Firefox cookie behaviour." });
  pref(Y, "privacy.sanitize.sanitizeOnShutdown", "Clear data on shutdown", "bool", false, {});
  pref(Y, "signon.rememberSignons", "Remember logins", "bool", true, {});
  const D = "Firefox: Downloads";
  pref(D, "browser.download.useDownloadDir", "Save to download folder", "bool", true, { help: "Off: always ask where to save." });
  pref(D, "browser.download.dir", "Download folder", "text", "", { pattern: "^/[^\\u0000-\\u001f]+$", help: "Absolute path of an existing directory (R resets to Firefox default)." });
  pref(D, "browser.download.always_ask_before_handling_new_types", "Ask for new file types", "bool", false, {});
  const R = "Firefox: Scrolling";
  pref(R, "general.smoothScroll", "Smooth scrolling", "bool", true, {});
  pref(R, "general.autoScroll", "Autoscroll (middle click)", "bool", false, {});
  pref(R, "mousewheel.default.delta_multiplier_y", "Wheel speed (%)", "int", 100, { min: 50, max: 400, step: 10, help: "Vertical mouse wheel multiplier." });
  const M = "Firefox: Media";
  pref(M, "media.autoplay.default", "Autoplay", "enum", 1, { options: opts([0, "allow all"], [1, "block audible"], [5, "block all"]), help: "Autoplay policy." });
  pref(M, "media.autoplay.blocking_policy", "Autoplay blocking policy", "enum", 0, { options: opts([0, "sticky activation"], [1, "transient activation"], [2, "user input only"]), help: "How a page may unlock autoplay." });

  const api = { categories: CATS, settings: S, byId: {}, leader: LEADER, ctrlw: CTRLW };
  for (const s of S) api.byId[s.id] = s;

  // Value check used by the background and the page; the native host re-checks.
  api.check = function (id, value) {
    const s = api.byId[id];
    if (!s) return { ok: false, error: "unknown setting" };
    const t = s.type;
    const num = (v) => typeof v === "number" && Number.isFinite(v);
    if (t === "bool") return typeof value === "boolean" ? { ok: true, value } : { ok: false, error: "expected on/off" };
    if (t === "int" || t === "float") {
      if (!num(value) || (t === "int" && !Number.isInteger(value))) return { ok: false, error: "expected a number" };
      if (value < s.min || value > s.max) return { ok: false, error: "out of range " + s.min + ".." + s.max };
      return { ok: true, value: t === "int" ? value : Math.round(value * 100) / 100 };
    }
    if (t === "enum") {
      if (s.apply === "theme" || s.apply === "engine") return typeof value === "string" && value ? { ok: true, value } : { ok: false, error: "bad value" };
      return s.options.some((o) => o.value === value) ? { ok: true, value } : { ok: false, error: "not an allowed value" };
    }
    if (t === "text") {
      if (typeof value !== "string" || value.length > 1024) return { ok: false, error: "bad text" };
      return new RegExp(s.pattern || ".*").test(value) ? { ok: true, value } : { ok: false, error: "invalid text" };
    }
    if (t === "key") {
      if (typeof value !== "string" || value.length !== 1) return { ok: false, error: "one key only" };
      const c = value.charCodeAt(0);
      return c >= 33 && c <= 126 ? { ok: true, value } : { ok: false, error: "printable key only" };
    }
    if (t === "list-enum") {
      const allowed = s.options.map((o) => o.value);
      if (!Array.isArray(value) || value.length > allowed.length || new Set(value).size !== value.length || value.some((v) => !allowed.includes(v))) {
        return { ok: false, error: "bad list" };
      }
      return { ok: true, value };
    }
    if (t === "list-text") {
      const re = new RegExp(s.pattern);
      if (!Array.isArray(value) || value.length > 100 || value.some((v) => typeof v !== "string" || !re.test(v))) return { ok: false, error: "bad list" };
      return { ok: true, value };
    }
    return { ok: false, error: "not editable" };
  };

  root.NixfoxSettingsSchema = api;
})(typeof window !== "undefined" ? window : self);
