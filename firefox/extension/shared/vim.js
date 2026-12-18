/* NIXFOX native Vim layer: normal/insert modes, fast jk/jl chords,
 * smooth hjkl scrolling, leader keys, hints, command bar and mode badge.
 *
 * Runs as a content script on web pages and is included by the NIXFOX
 * extension pages (start, sidebar, terminal). Surfaces:
 *   page     - normal Vim behavior + leader keys + command bar.
 *   start    - same leader/command behavior on the NIXFOX start page.
 *   sidebar  - exposes openCommandBar() for tree.js (`:`), no global keys.
 *   terminal - only Ctrl+Shift+; opens the command bar; raw shell keys stay.
 */
(function () {
  "use strict";
  if (window.NixfoxVim && window.NixfoxVim._loaded) return;

  const SMOOTH_MS = 220;
  const LINE_PX = 72;
  const COL_PX = 72;

  function detectSurface() {
    try {
      if (
        location.protocol === "http:" ||
        location.protocol === "https:" ||
        location.protocol === "file:"
      ) {
        return "page";
      }
      const bodyAttr =
        document.body && document.body.getAttribute("data-nixfox-surface");
      if (bodyAttr) return bodyAttr;
      const rootAttr =
        document.documentElement &&
        document.documentElement.getAttribute("data-nixfox-surface");
      return rootAttr || "extension";
    } catch (_e) {
      return "page";
    }
  }

  const surface = detectSurface();
  if (document.documentElement) {
    document.documentElement.setAttribute("data-nixfox-surface", surface);
  }

  function sendBackground(message) {
    try {
      return browser.runtime.sendMessage(message).catch((err) => ({
        ok: false,
        error: String(err),
      }));
    } catch (err) {
      return Promise.resolve({ ok: false, error: String(err) });
    }
  }

  function getOverlay() {
    return window.NixfoxOverlay || null;
  }

  // -----------------------------------------------------------------------
  // DOM / editable helpers
  // -----------------------------------------------------------------------

  function deepActiveElement() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) {
      el = el.shadowRoot.activeElement;
    }
    return el;
  }

  function isEditableElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.tagName || "").toLowerCase();
    if (tag === "textarea") return !el.disabled && !el.readOnly;
    if (tag === "input") {
      const type = String(el.type || "text").toLowerCase();
      if (
        /^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(
          type
        )
      ) {
        return false;
      }
      return !el.disabled && !el.readOnly;
    }
    if (el.isContentEditable) return true;
    return false;
  }

  function isVimUiNode(node) {
    if (!node) return false;
    if (node.nodeType !== 1) node = node.parentElement;
    if (!node || !node.closest) return false;
    return !!node.closest("#nixfox-overlay-root, #nixfox-vim-root");
  }

  function eventIsUiTarget(e) {
    if (isVimUiNode(e.target)) return true;
    const path = e.composedPath ? e.composedPath() : [];
    for (const node of path) {
      if (node && node.id && (node.id === "nixfox-overlay-root" || node.id === "nixfox-vim-root")) {
        return true;
      }
    }
    return false;
  }

  // Codes of keys whose keydown we took: their keypress/keyup must not reach the
  // page either (YouTube toggles play/pause on keyup of Space/k on BODY).
  const consumedUp = new Set();

  function consume(e) {
    try {
      if (e.type === "keydown" && e.isTrusted && e.code && surface === "page") consumedUp.add(e.code);
      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    } catch (_e) {}
  }

  // -----------------------------------------------------------------------
  // UI: mode badge, command bar, hints, toast
  // -----------------------------------------------------------------------

  // Everything vim.js renders lives in a CLOSED shadow root under one opaque
  // host (#nixfox-vim-root): the page can neither read nor observe the status
  // text, the ':' bar contents, which-key or toasts. Events from inside reach
  // document level retargeted to the host, so a window-level capture gate
  // (installUiGate) handles AND swallows them before any page listener.
  let hostEl = null; // opaque host in the page DOM
  let shadowEl = null; // closed shadow root
  let rootEl = null; // #nf-root wrapper inside the shadow
  let cmdChord = null;
  let uiCssPromise = null;
  let modeEl = null;
  let statusContextEl = null;
  let themeEl = null;
  let presetEl = null;
  let glassEl = null;
  let scrollEl = null;
  let scrollRaf = 0;
  let glassWrapEl = null;
  let cmdWrapEl = null;
  let cmdInputEl = null;
  let cmdStatusEl = null;
  let compEl = null;
  let hintsEl = null; // container inside the closed shadow root
  let hintsHostEl = null; // opaque host element in the page DOM
  let toastEl = null;
  let whichKeyEl = null;
  let passthrough = false;
  let toastTimer = 0;

  let commandOpen = false;
  let hintState = null;
  let visualState = null;
  let inputNormalEl = null;
  let themePreviewName = null;
  let lastEditable = null;
  let lastCaret = null;
  let statePayload = null;
  let contextOverride = null;
  let compItems = [];
  let pickDir = null; // non-null: the ':' bar is the new-pane picker for this direction
  let pickTabs = [];
  let compSelected = 0;

  const HOST_CSS =
    "position:fixed!important;inset:0!important;z-index:2147483646!important;" +
    "display:block!important;width:auto!important;height:auto!important;" +
    "margin:0!important;padding:0!important;border:0!important;" +
    "background:none!important;pointer-events:none!important;opacity:1!important;" +
    "transform:none!important;filter:none!important;clip-path:none!important;" +
    "overflow:visible!important;float:none!important;";

  function loadUiCss() {
    if (!uiCssPromise) {
      uiCssPromise = fetch(browser.runtime.getURL("shared/vim.css"))
        .then((r) => r.text())
        .catch(() => "");
    }
    return uiCssPromise;
  }

  function ensureUi() {
    if (hostEl && hostEl.isConnected) return hostEl;
    const parent = document.documentElement;
    if (!parent) return null;
    hostEl = document.createElement("div");
    hostEl.id = "nixfox-vim-root";
    hostEl.setAttribute("data-nixfox-ui", "1");
    hostEl.style.cssText = HOST_CSS;
    shadowEl = hostEl.attachShadow({ mode: "closed" });
    rootEl = document.createElement("div");
    rootEl.id = "nf-root";
    rootEl.setAttribute("data-nixfox-surface", surface);
    rootEl.style.visibility = "hidden"; // until the stylesheet is in (no unstyled flash)
    const styleEl = document.createElement("style");
    shadowEl.appendChild(styleEl);
    shadowEl.appendChild(rootEl);
    loadUiCss().then((css) => {
      styleEl.textContent = css;
      rootEl.style.visibility = "";
    });
    rootEl.innerHTML =
      '<div class="nf-vim-statusbar" id="nf-vim-statusbar">' +
      '<span class="nf-vim-mode" id="nf-vim-mode" data-mode="normal">NORMAL</span>' +
      '<span class="nf-vim-st-context" id="nf-vim-context"></span>' +
      '<span class="nf-vim-st-right">' +
      '<span class="nf-vim-st-scroll"><b id="nf-vim-scroll">Top</b></span>' +
      '<span class="nf-vim-st-theme"><b id="nf-vim-theme">—</b></span>' +
      '<span class="nf-vim-st-preset"><b id="nf-vim-preset">—</b></span>' +
      '<span class="nf-vim-st-glass" id="nf-vim-glass-wrap" data-on="0"><b id="nf-vim-glass">off</b></span>' +
      "</span>" +
      "</div>" +
      '<div class="nf-vim-hints nf-vim-hidden" id="nf-vim-hints"></div>' +
      '<div class="nf-vim-toast nf-vim-hidden" id="nf-vim-toast"></div>' +
      '<div class="nf-vim-whichkey nf-vim-hidden" id="nf-vim-whichkey"></div>' +
      '<div class="nf-vim-cmdwrap nf-vim-hidden" id="nf-vim-cmdwrap">' +
      '<div class="nf-vim-completions nf-vim-hidden" id="nf-vim-completions"></div>' +
      '<div class="nf-vim-cmdline">' +
      '<span class="nf-vim-prompt">:</span>' +
      '<input class="nf-vim-cmdinput" id="nf-vim-cmdinput" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="NIXFOX command" />' +
      '<span class="nf-vim-cmdstatus" id="nf-vim-cmdstatus"></span>' +
      "</div>" +
      "</div>";
    parent.appendChild(hostEl);
    modeEl = rootEl.querySelector("#nf-vim-mode");
    statusContextEl = rootEl.querySelector("#nf-vim-context");
    themeEl = rootEl.querySelector("#nf-vim-theme");
    presetEl = rootEl.querySelector("#nf-vim-preset");
    glassEl = rootEl.querySelector("#nf-vim-glass");
    scrollEl = rootEl.querySelector("#nf-vim-scroll");
    updateScrollPct();
    glassWrapEl = rootEl.querySelector("#nf-vim-glass-wrap");
    cmdWrapEl = rootEl.querySelector("#nf-vim-cmdwrap");
    cmdInputEl = rootEl.querySelector("#nf-vim-cmdinput");
    cmdStatusEl = rootEl.querySelector("#nf-vim-cmdstatus");
    compEl = rootEl.querySelector("#nf-vim-completions");
    hintsHostEl = rootEl.querySelector("#nf-vim-hints");
    // Hint labels live in a CLOSED shadow root: the page (and other frames'
    // pages) can neither read nor observe label text or positions.
    const hintShadow = hintsHostEl.attachShadow({ mode: "closed" });
    hintShadow.innerHTML =
      "<style>" +
      ".nf-vim-hint{position:fixed;display:inline-flex;align-items:center;justify-content:center;" +
      "padding:1px 4px;background:var(--nf-fg-bright,#ffcc00);color:var(--nf-bg,#0a0a08);" +
      "border:1px solid var(--nf-bg,#0a0a08);box-shadow:0 0 8px var(--nf-glow,rgba(255,176,0,.55));" +
      "font:700 calc(var(--nf-ui-font-size,14px) * .917)/1.2 monospace;letter-spacing:.03em;transform:translate(-50%,-50%);white-space:nowrap}" +
      ".nf-vim-hint.matched{background:var(--nf-accent,#ffbb00)}" +
      '</style><div id="layer"></div>';
    hintsEl = hintShadow.getElementById("layer");
    toastEl = rootEl.querySelector("#nf-vim-toast");
    whichKeyEl = rootEl.querySelector("#nf-vim-whichkey");
    if (cmdInputEl) {
      if (Modes) {
        // jk / jl leave the ':' bar (back to normal); typed text is never mangled.
        // Driven from the window gate (events never reach the input itself).
        cmdChord = Modes.createChord({
          onJK: () => closeCommandBar(),
        });
      }
    }
    if (!statePayload && window.__nixfoxCachedPayload) statePayload = window.__nixfoxCachedPayload;
    setModeBadge(computeMode());
    renderStatusInfo();
    renderStatusContext();
    return hostEl;
  }

  // Window-level CAPTURE gate for events whose target is our host (i.e. coming
  // from inside the closed shadow). Registered at document_start, before any
  // page script, and swallows them so pages never see typed keys / text.
  function installUiGate() {
    const swallowOnly = [
      "keyup", "keypress", "beforeinput", "textInput",
      "compositionstart", "compositionupdate", "compositionend",
    ];
    const kill = (e) => {
      try {
        e.stopImmediatePropagation();
        e.stopPropagation();
      } catch (_e) {}
    };
    // Keys whose keydown we took from the bar: their keyup (which may land on
    // the page once the bar closed, e.g. Escape/Enter) is swallowed too.
    const downKeys = new Set();
    const gate = (e) => {
      if (e.type === "keyup" && downKeys.has(e.key) && e.isTrusted) {
        downKeys.delete(e.key);
        kill(e);
        return;
      }
      if (!hostEl || e.target !== hostEl) return;
      switch (e.type) {
        case "keydown":
          if (e.isTrusted) downKeys.add(e.key);
          if (!cmdChord || !cmdInputEl || !cmdChord.handle(e, cmdInputEl)) onCmdInputKeydown(e);
          break;
        case "input":
          if (e.isTrusted) {
            compSelected = 0;
            renderCompletions();
          }
          break;
        case "focusin":
        case "focus":
          if (e.type === "focusin") updateMode();
          break;
        case "focusout":
          if (cmdChord) cmdChord.flush(true);
          setTimeout(updateMode, 0);
          break;
        case "blur":
          // Clicking elsewhere should dismiss the bar if focus really moved out.
          setTimeout(() => {
            if (commandOpen && innerActiveEl() !== cmdInputEl) {
              const active = deepActiveElement();
              if (!active || active === document.body || active === document.documentElement) {
                closeCommandBar();
              }
            }
          }, 0);
          break;
        default:
          break;
      }
      kill(e);
    };
    for (const t of ["keydown", "input", "focusin", "focusout", "focus", "blur"].concat(swallowOnly)) {
      window.addEventListener(t, gate, true);
    }
  }

  function innerActiveEl() {
    return shadowEl ? shadowEl.activeElement : null;
  }

  // -----------------------------------------------------------------------
  // Status bar (theme/context/mode)
  // -----------------------------------------------------------------------

  function applyStatePayload(payload) {
    if (!payload || !payload.ok || !payload.state) return;
    statePayload = payload;
    renderStatusInfo();
  }

  function renderStatusInfo() {
    if (!themeEl && !presetEl && !glassEl) return;
    const p = statePayload;
    const knobs = (p && p.state && p.state.knobs) || {};
    const themeName =
      themePreviewName ||
      (p && p.state && p.state.theme) ||
      (p && p.theme && p.theme.name) ||
      "—";
    if (themeEl) themeEl.textContent = themeName;
    if (presetEl) presetEl.textContent = (p && knobs.preset) || "custom";
    const on = !!p && knobs.transparency !== false && Number(knobs.transparency_level || 0) > 0;
    if (glassEl) glassEl.textContent = on ? Number(knobs.transparency_level || 0) + "%" : "off";
    if (glassWrapEl) glassWrapEl.setAttribute("data-on", on ? "1" : "0");
  }

  // nvim-style ruler: Top / Bot / NN% of the root scroller. (No tab n/N: the
  // background offers no tab-index message and content scripts lack tabs API.)
  function updateScrollPct() {
    scrollRaf = 0;
    if (!scrollEl) return;
    const de = document.scrollingElement || document.documentElement;
    const max = Math.max(0, (de.scrollHeight || 0) - (de.clientHeight || window.innerHeight || 0));
    const y = de.scrollTop || 0;
    let text;
    if (max <= 1 || y <= 0) text = "Top";
    else if (y >= max - 1) text = "Bot";
    else text = Math.round((y / max) * 100) + "%";
    if (scrollEl.textContent !== text) scrollEl.textContent = text;
  }

  function scheduleScrollPct() {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(updateScrollPct);
  }

  function pageContextText() {
    if (contextOverride != null) return contextOverride;
    if (surface === "start") return "tty0 · NIXFOX";
    if (surface === "sidebar") return "tab tree";
    if (surface === "terminal") return "terminal";
    if (surface === "extension") return document.title || "NIXFOX";
    let base = "";
    try {
      if (location.protocol === "file:") {
        base = decodeURIComponent(location.pathname || "");
      } else {
        const host = (location.hostname || "").replace(/^www\./, "");
        let path = location.pathname && location.pathname !== "/" ? location.pathname : "";
        try {
          path = decodeURIComponent(path);
        } catch (_e) {}
        if (path.length > 40) path = path.slice(0, 39) + "…";
        base = host + path;
      }
    } catch (_e) {
      base = "";
    }
    let title = "";
    try {
      title = (document.title || "").trim().replace(/\s+/g, " ");
    } catch (_e) {}
    if (title.length > 96) title = title.slice(0, 96) + "…";
    return base + (title ? " · " + title : "");
  }

  function renderStatusContext() {
    if (!statusContextEl) return;
    const overlay = getOverlay();
    let text = pageContextText();
    if (
      overlay &&
      overlay.isColorschemePickerOpen &&
      overlay.isColorschemePickerOpen()
    ) {
      const base = text;
      const previewName =
        overlay.getColorschemePreviewName && overlay.getColorschemePreviewName();
      text =
        "colorscheme" +
        (previewName ? " · " + previewName + " (preview)" : "") +
        (base ? " · " + base : "");
    } else if (overlay && overlay.isPaletteOpen && overlay.isPaletteOpen()) {
      const base = text;
      if (overlay.isPaletteNormal && overlay.isPaletteNormal()) {
        text = "palette-normal" + (base ? " · " + base : "");
      } else {
        text = "palette" + (base ? " · " + base : "");
      }
    } else {
      if (isInputNormalActive(deepActiveElement())) text = "input-normal · " + text;
      if (visualState) {
        let count = 0;
        try {
          const sel = window.getSelection();
          if (sel) count = sel.toString().length;
        } catch (_e) {}
        text = "VISUAL · " + count + " chars" + (text ? " · " + text : "");
      }
    }
    statusContextEl.textContent = text;
  }

  function setContext(text) {
    contextOverride = text == null ? null : String(text);
    renderStatusContext();
  }

  function connectState() {
    if (!statePayload && window.__nixfoxCachedPayload) applyStatePayload(window.__nixfoxCachedPayload);
    try {
      if (typeof browser !== "undefined" && browser.runtime && browser.runtime.onMessage) {
        browser.runtime.onMessage.addListener((msg) => {
          if (msg && msg.type === "stateChanged" && msg.payload && msg.payload.ok) {
            applyStatePayload(msg.payload);
          }
          if (msg && msg.type === "nfToast" && msg.toast && typeof msg.toast.text === "string") {
            showToast(msg.toast.text, !!msg.toast.error, 0, msg.toast.action);
          }
        });
      }
    } catch (_e) {}
    sendBackground({ type: "getState" }).then((res) => {
      if (res && res.ok) applyStatePayload(res);
    });
  }

  function computeMode() {
    if (passthrough) return "pass";
    if (commandOpen) return "command";
    if (hintState) return "hint";
    if (visualState) return "visual";
    const overlay = getOverlay();
    if (
      overlay &&
      overlay.isColorschemePickerOpen &&
      overlay.isColorschemePickerOpen()
    ) {
      return overlay.isColorschemeFilterFocused && overlay.isColorschemeFilterFocused()
        ? "insert"
        : "normal";
    }
    if (overlay && overlay.isPaletteOpen && overlay.isPaletteOpen()) {
      if (overlay.isPaletteNormal && overlay.isPaletteNormal()) return "normal";
      return "insert";
    }
    if (surface === "terminal") return termNormal ? "normal" : "terminal";
    const active = deepActiveElement();
    if (isInputNormalActive(active)) return "normal";
    const editable = isEditableElement(active) && !isVimUiNode(active);
    if (surface === "sidebar") return editable ? "insert" : "tree";
    if (editable) return "insert";
    return "normal";
  }

  // Terminal surface: false = keys go to the PTY (TERMINAL badge); true = the
  // user left terminal input with `jk` / Esc Esc and NIXFOX normal keys apply.
  let termNormal = false;

  const MODE_TEXT = {
    normal: "NORMAL",
    insert: "INSERT",
    visual: "VISUAL",
    command: "COMMAND",
    hint: "HINT",
    pass: "PASS",
    tree: "TREE",
    terminal: "TERMINAL",
  };

  function setModeBadge(mode) {
    if (!modeEl) return;
    const key = MODE_TEXT[mode] ? mode : "normal";
    modeEl.textContent = MODE_TEXT[key];
    modeEl.setAttribute("data-mode", key);
  }

  function updateMode() {
    setModeBadge(computeMode());
    renderStatusContext();
  }

  // Toast actions are a fixed allow-list; the label is data, the message is not.
  const TOAST_ACTIONS = { openAxSettings: { type: "openAxSettings" } };

  function showToast(text, isError, ms, action) {
    if (!text) return;
    ensureUi();
    if (!toastEl) return;
    toastEl.textContent = String(text);
    toastEl.classList.toggle("has-action", false);
    if (action && TOAST_ACTIONS[action.id]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "nf-vim-toast-btn";
      btn.textContent = "[" + String(action.label || "open").slice(0, 40) + "]";
      btn.addEventListener("click", (e) => {
        if (!e.isTrusted) return;
        sendBackground(TOAST_ACTIONS[action.id]);
        toastEl.classList.add("nf-vim-hidden");
      });
      toastEl.appendChild(document.createTextNode(" "));
      toastEl.appendChild(btn);
      toastEl.classList.add("has-action");
      ms = Math.max(ms || 0, 9000);
    }
    toastEl.classList.toggle("error", !!isError);
    toastEl.classList.remove("nf-vim-hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.classList.add("nf-vim-hidden");
    }, ms || 2400);
  }

  // -----------------------------------------------------------------------
  // Commands / completions
  // -----------------------------------------------------------------------

  const COMMANDS = [
    { name: "settings", desc: "Open the NIXFOX settings page (also :set)" },
    { name: "terminal", desc: "Open embedded NIXFOX terminal tab" },
    { name: "terminalapp", desc: "Open Terminal.app (macOS) / default terminal (Linux)" },
    { name: "ghostty", desc: "Open external Ghostty (macOS/Linux)" },
    { name: "palette", desc: "Open the NIXFOX command palette" },
    { name: "colorscheme", desc: "Open the colorscheme picker (live preview, Enter chooses)" },
    { name: "sidebar", desc: "Focus/open or hide the tab-tree sidebar" },
    { name: "glass", desc: "Open the GLASS transparency panel" },
    { name: "split", desc: "Horizontal split (side by side): split [url|terminal|start]" },
    { name: "vsplit", desc: "Vertical split (top/bottom): vsplit [url|terminal|start]" },
    { name: "unsplit", desc: "Close the current split view" },
    { name: "theme", desc: "Switch palette: theme <name>" },
    { name: "crt", desc: "CRT controls: crt preset|set|toggle|transparency|reset" },
    { name: "open", desc: "Open URL in current tab: open <url>" },
    { name: "tabopen", desc: "Open URL in new tab: tabopen <url>" },
    { name: "search", desc: "DuckDuckGo search: search <query>" },
    { name: "reload", desc: "Reload current tab" },
    { name: "back", desc: "Go back in history (H)" },
    { name: "forward", desc: "Go forward in history (L)" },
    { name: "tabclose", desc: "Close current tab" },
    { name: "mru", desc: "Open the recent-tab MRU HUD" },
    { name: "reset", desc: "Reset theme + CRT knobs" },
    { name: "help", desc: "Help topics (:help tiling)" },
  ];
  const COMMAND_NAMES = COMMANDS.map((c) => c.name);
  const CRT_KNOBS = [
    "scanlines",
    "bloom",
    "vignette",
    "transparency_level",
    "bezel",
    "power_on",
    "curvature",
    "transparency",
  ];

  function themeNames() {
    const order = window.NIXFOX_THEME_ORDER;
    if (Array.isArray(order) && order.length) return order;
    return Object.keys(window.NIXFOX_THEMES || {});
  }

  function buildPick(text) {
    const q = String(text || "").trim();
    const ql = q.toLowerCase();
    const dir = pickDir;
    const out = [];
    const add = (label, desc, run) => out.push({ label, desc, run, value: "" });
    const hit = (...xs) => !ql || xs.some((x) => String(x || "").toLowerCase().includes(ql));
    if (q) add("open: " + q, "URL or search", () => tileSplit(dir, q));
    if (hit("start page", "new tab")) add("start page", "NIXFOX start page", () => tileSplit(dir, "start"));
    for (const t of pickTabs) {
      if (hit(t.title, t.url)) add(String(t.title || t.url || "tab").slice(0, 60), "recent: " + String(t.url || "").slice(0, 60), () => tileSplit(dir, t.url));
    }
    if (hit("terminal", "xterm")) add("terminal (xterm)", "in-browser terminal", () => tileSplit(dir, "terminal"));
    if (hit("ghostty")) {
      add("Ghostty", "tile with Ghostty", () =>
        sendBackground({ type: "runCommand", id: dir === "down" ? "terminal-bottom" : "terminal-side" }));
    }
    return out.slice(0, 10);
  }

  function tileSplit(dir, url) {
    sendBackground({ type: "tile", action: "split", dir, url }).then((r) => {
      if (r && r.ok === false) showToast(r.error || "split failed", true);
    });
  }

  function tileDo(action, args) {
    sendBackground({ type: "tile", action, args: args || [] }).then((r) => {
      if (r && r.ok === false) showToast(r.error || "tiling failed", true);
    });
  }

  function openPicker(dir) {
    pickDir = dir;
    pickTabs = [];
    openCommandBar("");
    const prompt = rootEl && rootEl.querySelector(".nf-vim-prompt");
    if (prompt) prompt.textContent = (dir === "down" ? "split↓" : "split→") + " ";
    renderCompletions();
    sendBackground({ type: "getMRU" }).then((r) => {
      if (pickDir && r && r.ok && Array.isArray(r.tabs)) {
        pickTabs = r.tabs.slice(0, 8);
        renderCompletions();
      }
    });
  }

  function buildCompletions(text) {
    if (pickDir) return buildPick(text);
    const raw = String(text || "");
    const trimmed = raw.trim();
    const parts = trimmed.split(/\s+/).filter(Boolean);
    const out = [];
    if (parts.length === 0) {
      for (const c of COMMANDS.slice(0, 10)) {
        out.push({ value: c.name + " ", label: c.name, desc: c.desc });
      }
      return out;
    }
    const first = parts[0].toLowerCase();
    if (parts.length === 1) {
      const q = first;
      const matches = COMMANDS.filter((c) => c.name.startsWith(q)).map((c) => ({
        value: c.name + " ",
        label: c.name,
        desc: c.desc,
      }));
      matches.sort((a, b) => a.label.length - b.label.length || a.label.localeCompare(b.label));
      return matches.slice(0, 10);
    }
    if (first === "theme") {
      const q = parts.slice(1).join(" ").toLowerCase();
      return themeNames()
        .filter((name) => !q || name.toLowerCase().includes(q) || name.toLowerCase().startsWith(q))
        .slice(0, 10)
        .map((name) => ({
          value: "theme " + name,
          label: name,
          desc: "palette",
        }));
    }
    if (first === "crt") {
      const sub = parts[1] ? parts[1].toLowerCase() : "";
      const rest = parts.slice(2).join(" ").toLowerCase();
      const subs = [
        ["preset", "dim | standard | overdrive"],
        ["set", "<knob> <value>"],
        ["toggle", "<knob>"],
        ["transparency", "on | off | 0-100"],
        ["reset", "defaults"],
      ];
      if (parts.length === 2 && !parts[1].includes(" ")) {
        const hits = subs.filter(([name]) => name.startsWith(sub)).map(([name, desc]) => ({
          value: "crt " + name + " ",
          label: name,
          desc: desc,
        }));
        if (hits.length) return hits.slice(0, 10);
      }
      if (sub === "preset") {
        return ["dim", "standard", "overdrive"]
          .filter((p) => !rest || p.startsWith(rest))
          .map((p) => ({ value: "crt preset " + p, label: p, desc: "CRT preset" }));
      }
      if (sub === "set" || sub === "toggle") {
        const knobQuery = parts[2] ? parts[2].toLowerCase() : "";
        return CRT_KNOBS.filter((k) => !knobQuery || k.startsWith(knobQuery))
          .slice(0, 10)
          .map((k) => ({
            value: "crt " + sub + " " + k + (sub === "set" ? " " : ""),
            label: k,
            desc: sub === "set" ? "knob value" : "toggle knob",
          }));
      }
    }
    if (first === "open" || first === "tabopen" || first === "search") {
      return [];
    }
    return out;
  }

  function renderCompletions() {
    if (!compEl || !cmdInputEl) return;
    const text = cmdInputEl.value;
    compItems = buildCompletions(text);
    if (compSelected >= compItems.length) compSelected = 0;
    if (!compItems.length) {
      compEl.classList.add("nf-vim-hidden");
      compEl.innerHTML = "";
      return;
    }
    compEl.classList.remove("nf-vim-hidden");
    compEl.innerHTML = compItems
      .map(
        (item, i) =>
          '<div class="nf-vim-completion' +
          (i === compSelected ? " selected" : "") +
          '" data-nf-comp-index="' +
          i +
          '"><b>' +
          String(item.label || "").replace(/[<>&]/g, "") +
          "</b><span>" +
          String(item.desc || "").replace(/[<>&]/g, "") +
          "</span></div>"
      )
      .join("");
  }

  function setCompSelected(idx) {
    if (!compItems.length) return;
    compSelected = (idx + compItems.length) % compItems.length;
    if (compEl) {
      compEl.querySelectorAll(".nf-vim-completion").forEach((row, i) => {
        row.classList.toggle("selected", i === compSelected);
        if (i === compSelected) row.scrollIntoView({ block: "nearest" });
      });
    }
  }

  function onCmdInputKeydown(e) {
    if (!e.isTrusted) return; // page-synthesized events never drive NIXFOX
    e.stopPropagation();
    if (e.key === "Escape") {
      consume(e);
      closeCommandBar();
      return;
    }
    if (e.key === "ArrowDown") {
      consume(e);
      setCompSelected(compSelected + 1);
      return;
    }
    if (e.key === "ArrowUp") {
      consume(e);
      setCompSelected(compSelected - 1);
      return;
    }
    if (e.key === "Tab") {
      consume(e);
      if (compItems.length) {
        const item = compItems[compSelected] || compItems[0];
        if (item && item.value) {
          cmdInputEl.value = item.value;
          compSelected = 0;
          renderCompletions();
        }
      }
      return;
    }
    if (e.key === "Enter") {
      consume(e);
      if (pickDir) {
        const item = compItems[compSelected] || compItems[0];
        closeCommandBar();
        if (item && item.run) item.run();
        return;
      }
      const line = cmdInputEl.value.trim();
      if (!line) {
        closeCommandBar();
        return;
      }
      executeCommand(line);
      return;
    }
  }

  function openCommandBar(initial) {
    if (commandOpen) {
      if (cmdInputEl) cmdInputEl.focus({ preventScroll: true });
      return;
    }
    cancelHints();
    if (visualState) exitVisual(true);
    ensureUi();
    if (!cmdInputEl) return;
    commandOpen = true;
    cmdInputEl.value = initial || "";
    if (cmdStatusEl) {
      cmdStatusEl.textContent = "";
      cmdStatusEl.classList.remove("error");
    }
    if (cmdWrapEl) cmdWrapEl.classList.remove("nf-vim-hidden");
    setModeBadge("command");
    compSelected = 0;
    renderCompletions();
    const focusInput = () => {
      if (!commandOpen || !cmdInputEl) return;
      try {
        cmdInputEl.focus({ preventScroll: true });
        cmdInputEl.setSelectionRange(cmdInputEl.value.length, cmdInputEl.value.length);
      } catch (_e) {}
    };
    focusInput();
    setTimeout(focusInput, 0);
  }

  function closeCommandBar() {
    if (!commandOpen) return;
    commandOpen = false;
    if (pickDir) {
      pickDir = null;
      const prompt = rootEl && rootEl.querySelector(".nf-vim-prompt");
      if (prompt) prompt.textContent = ":";
    }
    if (cmdWrapEl) cmdWrapEl.classList.add("nf-vim-hidden");
    if (cmdInputEl) {
      const val = cmdInputEl.value;
      cmdInputEl.blur();
      cmdInputEl.value = "";
    }
    if (compEl) {
      compEl.classList.add("nf-vim-hidden");
      compEl.innerHTML = "";
    }
    setModeBadge(computeMode());
    try {
      window.dispatchEvent(new CustomEvent("nixfox-vim-command-closed"));
    } catch (_e) {}
  }

  async function executeCommand(line) {
    if (!line) return;
    if (cmdStatusEl) {
      cmdStatusEl.textContent = "running…";
      cmdStatusEl.classList.remove("error");
    }
    const res = await sendBackground({ type: "vimCommand", line });
    if (res && res.ok) {
      closeCommandBar();
      if (res.notice) showToast(res.notice, false, 0, res.noticeAction);
      return;
    }
    const err = (res && res.error) || "command failed";
    if (cmdStatusEl) {
      cmdStatusEl.textContent = err;
      cmdStatusEl.classList.add("error");
    }
    showToast(err, true);
    if (cmdInputEl) cmdInputEl.focus({ preventScroll: true });
  }

  // -----------------------------------------------------------------------
  // Palette / glass / sidebar / terminal helpers
  // -----------------------------------------------------------------------

  function openPalette() {
    const overlay = getOverlay();
    if (overlay && overlay.openPalette) {
      overlay.openPalette();
      return;
    }
    sendBackground({ type: "palette" });
  }

  function openGlassPanel() {
    const overlay = getOverlay();
    if (overlay && overlay.openGlass) {
      overlay.openGlass();
      return;
    }
    sendBackground({ type: "glass" });
  }

  function toggleSidebar() {
    sendBackground({ type: "toggleSidebar" });
  }

  function focusSidebar() {
    sendBackground({ type: "focusSidebar" });
  }

  function focusContent() {
    sendBackground({ type: "focusContent" });
  }

  function openTerminalTab() {
    sendBackground({ type: "vimCommand", line: "terminal" });
  }

  // Floating address prompt (background -> browser.nixfox.addressPrompt).
  function addressPrompt(initial) {
    const msg = { type: "addressPrompt", action: "show" };
    if (initial != null) msg.initial = initial;
    return sendBackground(msg).then((r) => {
      if (!r || r.ok === false) showToast((r && r.error) || "address prompt unavailable", true);
      return r;
    });
  }

  function runCommandLine(line) {
    if (/^\s*open\s*$/.test(String(line || ""))) return addressPrompt();
    const res = sendBackground({ type: "vimCommand", line });
    res.then((r) => {
      if (r && r.ok && r.notice) showToast(r.notice, false, 0, r.noticeAction);
      else if (r && !r.ok) showToast((r && r.error) || "command failed", true);
    });
    return res;
  }

  // -----------------------------------------------------------------------
  // Smooth scrolling
  // -----------------------------------------------------------------------

  let mouseX = 0;
  let mouseY = 0;
  let mouseSeen = false;
  const scrollStates = new Map();

  function canScroll(el, vertical) {
    if (!el || el.nodeType !== 1) return false;
    if (el === document.body || el === document.documentElement) return false;
    if (isVimUiNode(el)) return false;
    const st = getComputedStyle(el);
    if (vertical) {
      if (!/(auto|scroll|overlay)/.test(st.overflowY)) return false;
      return el.scrollHeight > el.clientHeight + 2;
    }
    if (!/(auto|scroll|overlay)/.test(st.overflowX)) return false;
    return el.scrollWidth > el.clientWidth + 2;
  }

  const scrollTargetCache = { true: null, false: null };

  function scrollTargetFor(vertical) {
    const key = vertical ? "true" : "false";
    const c = scrollTargetCache[key];
    const t = performance.now();
    if (
      c &&
      t - c.at < 500 &&
      c.mx === mouseX &&
      c.my === mouseY &&
      c.res.el.isConnected
    ) {
      return c.res;
    }
    const res = scrollTargetForUncached(vertical);
    scrollTargetCache[key] = { at: t, mx: mouseX, my: mouseY, res };
    return res;
  }

  function scrollTargetForUncached(vertical) {
    let node = null;
    if (mouseSeen) {
      try {
        node = document.elementFromPoint(mouseX, mouseY);
      } catch (_e) {
        node = null;
      }
    }
    while (node && node !== document.documentElement) {
      if (canScroll(node, vertical)) return { el: node, prop: vertical ? "scrollTop" : "scrollLeft" };
      node = node.parentElement;
    }
    const doc = document.scrollingElement || document.documentElement;
    return { el: doc, prop: vertical ? "scrollTop" : "scrollLeft" };
  }

  function animateAxis(el, prop, delta) {
    if (!el) return;
    let states = scrollStates.get(el);
    if (!states) {
      states = {};
      scrollStates.set(el, states);
    }
    const now = performance.now();
    const max = Math.max(
      0,
      prop === "scrollTop" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
    );
    let st = states[prop];
    if (!st || now - st.lastInput > 500) {
      st = {
        from: el[prop],
        to: el[prop] + delta,
        startTime: now,
        lastInput: now,
        raf: 0,
      };
      states[prop] = st;
    } else {
      st.from = el[prop];
      st.to = st.to + delta;
      st.startTime = now;
      st.lastInput = now;
    }
    st.to = Math.max(0, Math.min(max, st.to));
    if (st.raf) cancelAnimationFrame(st.raf);
    const tick = (t) => {
      const k = Math.max(0, Math.min(1, (t - st.startTime) / SMOOTH_MS));
      const eased = 1 - Math.pow(1 - k, 3);
      const next = st.from + (st.to - st.from) * eased;
      if (prop === "scrollTop") el.scrollTop = next;
      else el.scrollLeft = next;
      if (k < 1) {
        st.raf = requestAnimationFrame(tick);
      } else {
        st.raf = 0;
        st.from = st.to;
      }
    };
    st.raf = requestAnimationFrame(tick);
  }

  function smoothScrollBy(dx, dy) {
    if (dy) {
      const t = scrollTargetFor(true);
      animateAxis(t.el, t.prop, dy);
    }
    if (dx) {
      const t = scrollTargetFor(false);
      animateAxis(t.el, t.prop, dx);
    }
  }

  function smoothScrollTo(edge) {
    const t = scrollTargetFor(true);
    const el = t.el;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    const current = el.scrollTop;
    const target = edge === "top" ? 0 : max;
    animateAxis(el, "scrollTop", target - current);
  }

  // -----------------------------------------------------------------------
  // Focus first input
  // -----------------------------------------------------------------------

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const st = getComputedStyle(el);
    return st.visibility !== "hidden" && st.display !== "none" && Number(st.opacity) !== 0;
  }

  // -----------------------------------------------------------------------
  // Text-field insert/normal mode helpers
  // -----------------------------------------------------------------------

  function inputSupportsCaret(el) {
    if (!el || (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA")) return false;
    try {
      return typeof el.selectionStart === "number";
    } catch (_e) {
      return false;
    }
  }

  function saveEditableState(el) {
    if (!el || el.nodeType !== 1) return;
    lastEditable = el;
    try {
      if (inputSupportsCaret(el)) {
        lastCaret = {
          kind: "input",
          start: el.selectionStart,
          end: el.selectionEnd,
          direction: el.selectionDirection || "none",
        };
      } else if (el.isContentEditable) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount) lastCaret = { kind: "range", range: sel.getRangeAt(0).cloneRange() };
      }
    } catch (_e) {}
  }

  function restoreEditableState(el) {
    if (!el) return;
    try {
      if (inputSupportsCaret(el)) {
        const len = String(el.value || "").length;
        let start = len;
        let end = len;
        if (lastCaret && lastCaret.kind === "input") {
          start = Math.max(0, Math.min(Number(lastCaret.start) || 0, len));
          end = Math.max(start, Math.min(Number(lastCaret.end == null ? start : lastCaret.end), len));
        }
        el.setSelectionRange(start, end, (lastCaret && lastCaret.direction) || "none");
      } else if (el.isContentEditable && lastCaret && lastCaret.kind === "range") {
        const sel = window.getSelection();
        const r = lastCaret.range;
        if (sel && r && el.contains(r.startContainer)) {
          sel.removeAllRanges();
          sel.addRange(r);
        }
      }
    } catch (_e) {}
  }

  function isInputNormalActive(activeEl) {
    if (!inputNormalEl) return false;
    if (!inputNormalEl.isConnected) {
      inputNormalEl = null;
      return false;
    }
    const active = activeEl || deepActiveElement();
    if (active && active !== inputNormalEl && !(inputNormalEl.contains && inputNormalEl.contains(active))) {
      inputNormalEl = null;
      return false;
    }
    return true;
  }

  function leaveInputNormal(blurEl) {
    if (!inputNormalEl) return;
    saveEditableState(inputNormalEl);
    const el = inputNormalEl;
    inputNormalEl = null;
    if (blurEl) {
      try {
        el.blur();
      } catch (_e) {}
    }
    updateMode();
  }

  function resumeLastEditable() {
    if (!lastEditable || !lastEditable.isConnected) return false;
    if (isVimUiNode(lastEditable)) return false;
    if (lastEditable.disabled || lastEditable.readOnly) return false;
    if (!isVisible(lastEditable)) return false;
    try {
      lastEditable.focus({ preventScroll: false });
    } catch (_e) {
      try {
        lastEditable.focus();
      } catch (_e2) {
        return false;
      }
    }
    restoreEditableState(lastEditable);
    updateMode();
    return true;
  }

  function inputLineBounds(el) {
    const v = String(el.value || "");
    let pos = el.selectionStart;
    if (typeof pos !== "number") pos = v.length;
    pos = Math.max(0, Math.min(pos, v.length));
    const lineStart = v.lastIndexOf("\n", pos - 1) + 1;
    let lineEnd = v.indexOf("\n", pos);
    if (lineEnd === -1) lineEnd = v.length;
    return { v, pos, lineStart, lineEnd };
  }

  function moveInputCaret(el, pos) {
    if (!inputSupportsCaret(el)) return;
    const len = String(el.value || "").length;
    const p = Math.max(0, Math.min(Number(pos) || 0, len));
    try {
      el.setSelectionRange(p, p, "none");
    } catch (_e) {}
  }

  function moveInputLine(el, dir) {
    if (!inputSupportsCaret(el)) return;
    const v = String(el.value || "");
    let pos = el.selectionStart;
    if (typeof pos !== "number") return;
    const lineStart = v.lastIndexOf("\n", pos - 1) + 1;
    const col = pos - lineStart;
    if (dir < 0) {
      if (lineStart === 0) return;
      const prevEnd = lineStart - 1;
      const prevStart = v.lastIndexOf("\n", prevEnd - 1) + 1;
      moveInputCaret(el, Math.min(prevStart + col, prevEnd));
    } else {
      const lineEnd = v.indexOf("\n", pos);
      if (lineEnd === -1) return;
      const nextStart = lineEnd + 1;
      const nextEndIdx = v.indexOf("\n", nextStart);
      const nextEnd = nextEndIdx === -1 ? v.length : nextEndIdx;
      moveInputCaret(el, Math.min(nextStart + col, nextEnd));
    }
  }

  function isWordChar(ch) {
    return /[A-Za-z0-9_]/.test(ch || "");
  }

  function inputWordForward(v, pos) {
    const n = v.length;
    let i = Math.max(0, Math.min(pos, n));
    if (i >= n) return n;
    if (/\s/.test(v[i])) {
      while (i < n && /\s/.test(v[i])) i++;
      return i;
    }
    if (isWordChar(v[i])) {
      while (i < n && isWordChar(v[i])) i++;
    } else {
      while (i < n && !isWordChar(v[i]) && !/\s/.test(v[i])) i++;
    }
    while (i < n && /\s/.test(v[i])) i++;
    return i;
  }

  function inputWordBackward(v, pos) {
    let i = Math.max(0, Math.min(pos, v.length));
    while (i > 0 && /\s/.test(v[i - 1])) i--;
    if (i === 0) return 0;
    if (isWordChar(v[i - 1])) {
      while (i > 0 && isWordChar(v[i - 1])) i--;
    } else {
      while (i > 0 && !isWordChar(v[i - 1]) && !/\s/.test(v[i - 1])) i--;
    }
    return i;
  }

  function inputWordEndIndex(v, pos) {
    const n = v.length;
    let i = Math.max(0, Math.min(pos, n));
    while (i < n && /\s/.test(v[i])) i++;
    if (i >= n) return n;
    if (isWordChar(v[i])) {
      while (i < n && isWordChar(v[i])) i++;
    } else {
      while (i < n && !isWordChar(v[i]) && !/\s/.test(v[i])) i++;
    }
    return Math.max(0, i - 1);
  }

  function setEditableValue(el, value) {
    const tag = el.tagName;
    try {
      const proto = tag === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && desc.set) desc.set.call(el, value);
      else el.value = value;
    } catch (_e) {
      try {
        el.value = value;
      } catch (_e2) {}
    }
    try {
      el.dispatchEvent(
        new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: null })
      );
    } catch (_e3) {
      try {
        el.dispatchEvent(new Event("input", { bubbles: true }));
      } catch (_e4) {}
    }
  }

  function deleteInputChar(el, forward) {
    if (!inputSupportsCaret(el)) return;
    const v = String(el.value || "");
    let start = el.selectionStart;
    let end = el.selectionEnd;
    if (typeof start !== "number" || typeof end !== "number") return;
    if (end > start) {
      setEditableValue(el, v.slice(0, start) + v.slice(end));
      moveInputCaret(el, start);
      return;
    }
    if (forward) {
      if (start >= v.length) return;
      setEditableValue(el, v.slice(0, start) + v.slice(start + 1));
      moveInputCaret(el, start);
    } else {
      if (start <= 0) return;
      setEditableValue(el, v.slice(0, start - 1) + v.slice(start));
      moveInputCaret(el, start - 1);
    }
  }

  function handleInputNormalKeydown(e, el) {
    if (e.altKey && /^Key[HJKLXBS]$/.test(e.code || "")) {
      e.preventDefault();
      return false;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const key = e.key;
    if (key === "Tab") {
      // Tab is plain focus navigation: leave input-normal, do not consume.
      leaveInputNormal(false);
      return false;
    }
    if (key === "Escape") {
      consume(e);
      leaveInputNormal(true);
      return true;
    }
    let handled = true;
    switch (key) {
      case "i": {
        consume(e);
        try {
          if (inputSupportsCaret(el) && el.selectionEnd > el.selectionStart) {
            moveInputCaret(el, el.selectionStart);
          }
        } catch (_e) {}
        inputNormalEl = null;
        saveEditableState(el);
        updateMode();
        return true;
      }
      case "a": {
        consume(e);
        try {
          if (inputSupportsCaret(el)) {
            const b = inputLineBounds(el);
            if (el.selectionStart !== el.selectionEnd) {
              moveInputCaret(el, el.selectionEnd);
            } else if (b.pos < b.lineEnd) {
              moveInputCaret(el, b.pos + 1);
            }
          } else if (el.isContentEditable) {
            const sel = window.getSelection();
            if (sel) sel.modify("move", "forward", "character");
          }
        } catch (_e) {}
        inputNormalEl = null;
        saveEditableState(el);
        updateMode();
        return true;
      }
      case "I": {
        consume(e);
        try {
          if (inputSupportsCaret(el)) {
            const b = inputLineBounds(el);
            let p = b.lineStart;
            while (p < b.lineEnd && /[ \t]/.test(b.v[p])) p++;
            moveInputCaret(el, p);
          } else if (el.isContentEditable) {
            const sel = window.getSelection();
            if (sel) sel.modify("move", "backward", "lineboundary");
          }
        } catch (_e) {}
        inputNormalEl = null;
        saveEditableState(el);
        updateMode();
        return true;
      }
      case "A": {
        consume(e);
        try {
          if (inputSupportsCaret(el)) {
            const b = inputLineBounds(el);
            moveInputCaret(el, b.lineEnd);
          } else if (el.isContentEditable) {
            const sel = window.getSelection();
            if (sel) sel.modify("move", "forward", "lineboundary");
          }
        } catch (_e) {}
        inputNormalEl = null;
        saveEditableState(el);
        updateMode();
        return true;
      }
      case "h":
      case "ArrowLeft": {
        if (inputSupportsCaret(el)) {
          const pos = el.selectionStart !== el.selectionEnd ? el.selectionStart : el.selectionStart - 1;
          moveInputCaret(el, pos);
        } else if (el.isContentEditable) {
          const sel = window.getSelection();
          if (sel) {
            if (sel.isCollapsed) sel.modify("move", "backward", "character");
            else {
              const r = sel.getRangeAt(0);
              sel.removeAllRanges();
              sel.addRange(r);
            }
          }
        }
        break;
      }
      case "l":
      case "ArrowRight": {
        if (inputSupportsCaret(el)) {
          const pos = el.selectionStart !== el.selectionEnd ? el.selectionEnd : el.selectionStart + 1;
          moveInputCaret(el, pos);
        } else if (el.isContentEditable) {
          const sel = window.getSelection();
          if (sel) sel.modify("move", "forward", "character");
        }
        break;
      }
      case "j":
      case "ArrowDown": {
        if (inputSupportsCaret(el) && el.tagName === "TEXTAREA") {
          moveInputLine(el, 1);
        } else if (inputSupportsCaret(el)) {
          smoothScrollBy(0, LINE_PX);
        } else if (el.isContentEditable) {
          const sel = window.getSelection();
          if (sel) sel.modify("move", "forward", "line");
        }
        break;
      }
      case "k":
      case "ArrowUp": {
        if (inputSupportsCaret(el) && el.tagName === "TEXTAREA") {
          moveInputLine(el, -1);
        } else if (inputSupportsCaret(el)) {
          smoothScrollBy(0, -LINE_PX);
        } else if (el.isContentEditable) {
          const sel = window.getSelection();
          if (sel) sel.modify("move", "backward", "line");
        }
        break;
      }
      case "w": {
        if (inputSupportsCaret(el)) {
          moveInputCaret(el, inputWordForward(String(el.value || ""), el.selectionEnd));
        } else if (el.isContentEditable) {
          const sel = window.getSelection();
          if (sel) sel.modify("move", "forward", "word");
        }
        break;
      }
      case "b": {
        if (inputSupportsCaret(el)) {
          moveInputCaret(el, inputWordBackward(String(el.value || ""), el.selectionStart));
        } else if (el.isContentEditable) {
          const sel = window.getSelection();
          if (sel) sel.modify("move", "backward", "word");
        }
        break;
      }
      case "e": {
        if (inputSupportsCaret(el)) {
          moveInputCaret(el, inputWordEndIndex(String(el.value || ""), el.selectionStart));
        } else if (el.isContentEditable) {
          const sel = window.getSelection();
          if (sel) sel.modify("move", "forward", "word");
        }
        break;
      }
      case "0":
      case "Home": {
        if (inputSupportsCaret(el)) {
          moveInputCaret(el, inputLineBounds(el).lineStart);
        } else if (el.isContentEditable) {
          const sel = window.getSelection();
          if (sel) sel.modify("move", "backward", "lineboundary");
        }
        break;
      }
      case "^": {
        if (inputSupportsCaret(el)) {
          const b = inputLineBounds(el);
          let p = b.lineStart;
          while (p < b.lineEnd && /[ \t]/.test(b.v[p])) p++;
          moveInputCaret(el, p);
        }
        break;
      }
      case "$":
      case "End": {
        if (inputSupportsCaret(el)) {
          moveInputCaret(el, inputLineBounds(el).lineEnd);
        } else if (el.isContentEditable) {
          const sel = window.getSelection();
          if (sel) sel.modify("move", "forward", "lineboundary");
        }
        break;
      }
      case "x":
      case "Delete": {
        if (inputSupportsCaret(el)) deleteInputChar(el, true);
        else if (el.isContentEditable) {
          const sel = window.getSelection();
          if (sel) {
            if (sel.isCollapsed) sel.modify("extend", "forward", "character");
            if (!sel.isCollapsed) document.execCommand("delete");
          }
        }
        break;
      }
      case "X":
      case "Backspace": {
        if (inputSupportsCaret(el)) deleteInputChar(el, false);
        else if (el.isContentEditable) {
          const sel = window.getSelection();
          if (sel) {
            if (sel.isCollapsed) sel.modify("extend", "backward", "character");
            if (!sel.isCollapsed) document.execCommand("delete");
          }
        }
        break;
      }
      default:
        handled = false;
        break;
    }
    if (handled) {
      consume(e);
      saveEditableState(el);
      return true;
    }
    // Let normal-mode page commands work (Space leader, :, f, H/L, d/u, r...)
    // while always blocking the key from typing into the field.
    handleNormalKeydown(e);
    if (!e.defaultPrevented) consume(e);
    if (inputNormalEl && inputNormalEl.isConnected) saveEditableState(inputNormalEl);
    return true;
  }

  function focusFirstInput() {
    if (visualState) exitVisual(true);
    if (resumeLastEditable()) return true;
    const candidates = Array.from(
      document.querySelectorAll(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""]'
      )
    );
    for (const el of candidates) {
      if (el.disabled || el.readOnly) continue;
      if (el.tagName === "INPUT") {
        const type = String(el.type || "text").toLowerCase();
        if (/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(type)) continue;
      }
      if (isVimUiNode(el) || !isVisible(el)) continue;
      if (el.getAttribute && el.getAttribute("aria-hidden") === "true") continue;
      try {
        el.focus({ preventScroll: false });
        if (el.select && /^(text|search|url|tel|password|email|number)$/i.test(String(el.type || "text"))) {
          try { el.select(); } catch (_e) {}
        }
      } catch (_e) {
        try { el.focus(); } catch (_e2) {}
      }
      updateMode();
      return true;
    }
    showToast("no input on page", true, 1400);
    return false;
  }

  // -----------------------------------------------------------------------
  // Hints
  // -----------------------------------------------------------------------

  const HINT_MODES = {
    click: "f",
    tab: "F",
    yank: "yf",
    inputs: "gf",
    bg: ";b",
    hover: ";h",
    rclick: ";r",
  };
  let hintSeq = 0;

  function hintsEngine() {
    return window.NixfoxHints || null;
  }

  function hintSortKey(a, b) {
    const ra = Math.floor(a.y / 6);
    const rb = Math.floor(b.y / 6);
    return ra !== rb ? ra - rb : a.x - b.x;
  }

  // mode: click | tab | yank | inputs | bg | hover | rclick (or boolean = newTab).
  function startHints(mode) {
    if (mode === true) mode = "tab";
    if (!mode || typeof mode !== "string") mode = "click";
    cancelHints();
    if (visualState) exitVisual(true);
    ensureUi();
    const engine = hintsEngine();
    if (!hintsEl || !engine) return;
    const seq = ++hintSeq;
    try { performance.mark("nixfox-hints-start"); } catch (_e) {}
    const all = [];
    const render = (items) => {
      if (seq !== hintSeq) return;
      const prev = hintState;
      if (prev && prev.buffer) return; // user already typing: keep labels stable
      if (!items.length) {
        if (!prev) showToast("no hints on screen", true, 1400);
        return;
      }
      items.sort(hintSortKey);
      const labels = engine.makeLabels(items.length);
      const entries = [];
      const fragment = document.createDocumentFragment();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      items.forEach((it, idx) => {
        const tag = document.createElement("div");
        tag.className = "nf-vim-hint";
        tag.textContent = labels[idx];
        tag.style.left = Math.max(6, Math.min(vw - 6, it.x + it.w / 2)) + "px";
        tag.style.top = Math.max(6, Math.min(vh - 6, it.y + it.h / 2)) + "px";
        fragment.appendChild(tag);
        entries.push({ label: labels[idx], k: it.k, tag });
      });
      hintsEl.textContent = "";
      hintsEl.appendChild(fragment);
      hintsHostEl.classList.remove("nf-vim-hidden");
      hintState = { entries, buffer: "", mode };
      setModeBadge("hint");
      try { performance.mark("nixfox-hints-end"); } catch (_e) {}
      try {
        requestAnimationFrame(() => {
          try { performance.mark("nixfox-hints-painted"); } catch (_e) {}
        });
      } catch (_e) {}
    };
    engine
      .collect({ inputs: mode === "inputs" }, (more) => {
        // frame hints arrive later; merge them into the visible set
        for (const m of more) all.push(m);
        render(all.slice());
      })
      .then((items) => {
        for (const it of items) all.push(it);
        render(all.slice());
      })
      .catch(() => showToast("hints failed", true, 1400));
  }

  function updateHintMatches() {
    if (!hintState) return;
    const buf = hintState.buffer;
    for (const entry of hintState.entries) {
      const matches = !buf || entry.label.startsWith(buf);
      entry.tag.classList.toggle("matched", !!buf && matches);
      entry.tag.style.opacity = matches ? "1" : "0.25";
    }
  }

  function cancelHints() {
    hintSeq++;
    if (!hintState && !hintsEl) return;
    hintState = null;
    if (hintsEl) {
      hintsEl.textContent = "";
      hintsHostEl.classList.add("nf-vim-hidden");
    }
    setModeBadge(computeMode());
  }

  function handleHintKey(e) {
    if (!hintState) return;
    if (e.isComposing) return;
    if (e.key === "Escape") {
      consume(e);
      cancelHints();
      return;
    }
    if (e.key === "Backspace") {
      consume(e);
      if (hintState.buffer) {
        hintState.buffer = hintState.buffer.slice(0, -1);
        updateHintMatches();
      } else {
        cancelHints();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (typeof e.key !== "string" || e.key.length !== 1) return;
    consume(e);
    const next = hintState.buffer + e.key.toLowerCase();
    const matches = hintState.entries.filter((entry) => entry.label.startsWith(next));
    if (!matches.length) {
      hintState.buffer = "";
      updateHintMatches();
      return;
    }
    // Labels are prefix-free: an exact match is final.
    const exact = matches.find((entry) => entry.label === next);
    if (exact) {
      const { k } = exact;
      const mode = hintState.mode;
      cancelHints();
      activateHintTarget(k, mode);
      return;
    }
    hintState.buffer = next;
    updateHintMatches();
  }

  // The URL never touches the page DOM (no textarea, no copy event): write
  // from the content script, else let the background page copy it.
  function copyText(text) {
    const viaBackground = () =>
      sendBackground({ type: "copyText", text }).then((res) => !!(res && res.ok));
    try {
      return navigator.clipboard.writeText(text).then(() => true, viaBackground);
    } catch (_e) {
      return viaBackground();
    }
  }

  function activateHintTarget(k, mode) {
    const engine = hintsEngine();
    if (!engine) return;
    engine.activate(k, mode).then((res) => {
      res = res || {};
      if (res.url && engine.safeUrl(res.url)) {
        if (mode === "yank") {
          copyText(res.url).then((ok) =>
            showToast(ok ? "yanked link" : "clipboard unavailable", !ok, 1800)
          );
        } else {
          sendBackground({
            type: "runPaletteAction",
            action: { type: "open-url", url: res.url, active: mode !== "bg" },
          });
        }
      } else if (res.error && mode === "yank") {
        showToast("no link there", true, 1400);
      }
      updateMode();
    });
  }

  // Browser-UI hints: the chrome draws them; while active this frame keeps
  // keyboard focus, so typed keys are forwarded to the chrome.
  let chromeHintsOn = false;
  let chromeHintsTimer = 0;

  function endChromeHints() {
    if (!chromeHintsOn) return;
    chromeHintsOn = false;
    clearTimeout(chromeHintsTimer);
    setModeBadge(computeMode());
  }

  function armChromeHints() {
    clearTimeout(chromeHintsTimer);
    chromeHintsTimer = setTimeout(() => {
      if (chromeHintsOn) sendBackground({ type: "chromeHints", action: "hide" });
      endChromeHints();
    }, 10000);
  }

  function chromeHints() {
    sendBackground({ type: "chromeHints", action: "show" }).then((res) => {
      if (res && res.ok) {
        chromeHintsOn = true;
        armChromeHints();
        setModeBadge("hint");
      } else {
        showToast("chrome hints unavailable", true, 1400);
      }
    });
  }

  function handleChromeHintKey(e) {
    if (e.isComposing) return;
    const key = e.key;
    if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta") return;
    if (e.ctrlKey || e.metaKey || e.altKey) {
      sendBackground({ type: "chromeHints", action: "hide" });
      endChromeHints();
      return;
    }
    consume(e);
    armChromeHints();
    sendBackground({ type: "chromeHints", action: "key", key }).then((res) => {
      if (!res || !res.ok || res.active !== true) endChromeHints();
    });
  }

  try {
    browser.runtime.onMessage.addListener((msg, sender) => {
      if (msg && msg.type === "nfhChromeHintsEnd" && sender && sender.id === browser.runtime.id && !sender.tab) {
        endChromeHints();
      }
    });
  } catch (_e) {}
  window.addEventListener(
    "mousedown",
    (e) => {
      if (!e.isTrusted) return;
      if (chromeHintsOn) {
        sendBackground({ type: "chromeHints", action: "hide" });
        endChromeHints();
      }
    },
    true
  );

  // -----------------------------------------------------------------------
  // Insert-mode chords (held j/k, engine in shared/modes.js)
  // -----------------------------------------------------------------------

  function bookmarkPage() {
    sendBackground({ type: "bookmarkPage", url: location.href, title: document.title }).then((r) => {
      if (r && r.ok) showToast(r.created === false ? "already bookmarked" : "bookmarked", false, 1400);
      else showToast((r && r.error) || "bookmark failed", true);
    });
  }

  function chordLeaveInsert(el) {
    // jk -> NORMAL mode with the field still focused and the caret live.
    inputNormalEl = el;
    lastEditable = el;
    try {
      el.focus({ preventScroll: true });
    } catch (_e0) {}
    saveEditableState(el);
    updateMode();
  }

  function chordCommandBar(el) {
    // jl -> save the field, leave insert mode and open the ':' bar.
    saveEditableState(el);
    try {
      el.blur();
    } catch (_e1) {}
    updateMode();
    openCommandBar("");
  }

  const Modes = window.NixfoxModes || null;
  const insertChord = Modes
    ? Modes.createChord({ onJK: chordLeaveInsert, onJL: chordCommandBar, onKJ: bookmarkPage })
    : null;

  function handleInsertKeydown(e, target) {
    if (insertChord && insertChord.handle(e, target)) return;
    if (e.isComposing) return;
    // Alt/Option+hjkl: the chrome moves focus; never treat it as text.
    if (e.altKey && /^Key[HJKL]$/.test(e.code || "")) {
      // The chrome moves focus; just make sure no dead-key glyph (˙¬∆˚) is typed.
      e.preventDefault();
      return;
    }
    if (
      e.key === "Escape" ||
      (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.key === "[")
    ) {
      consume(e);
      saveEditableState(target);
      const overlay = getOverlay();
      if (overlay && overlay.handleMessage) {
        try {
          overlay.handleMessage({ type: "overlay", action: "escape" });
        } catch (_e) {}
      }
      try {
        target.blur();
      } catch (_e) {}
      updateMode();
    }
  }

  // -----------------------------------------------------------------------
  // Visual mode: v starts a DOM text selection; hjkl/arrows/w/b extend it,
  // y copies the selection and Esc exits.
  // -----------------------------------------------------------------------

  function firstTextNodeIn(el) {
    if (!el || el.nodeType !== 1) return null;
    try {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.data || !node.data.trim()) return NodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (!parent || isVimUiNode(parent)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      return walker.nextNode();
    } catch (_e) {
      return null;
    }
  }

  function findVisualStart() {
    try {
      const points = [
        [0.5, 0.35],
        [0.5, 0.5],
        [0.33, 0.3],
        [0.66, 0.45],
        [0.5, 0.2],
        [0.25, 0.6],
      ];
      for (const [fx, fy] of points) {
        const x = Math.max(1, Math.min(window.innerWidth - 1, Math.round(window.innerWidth * fx)));
        const y = Math.max(1, Math.min(window.innerHeight - 1, Math.round(window.innerHeight * fy)));
        let pos = null;
        if (document.caretPositionFromPoint) {
          pos = document.caretPositionFromPoint(x, y);
        } else if (document.caretRangeFromPoint) {
          const r = document.caretRangeFromPoint(x, y);
          if (r) pos = { offsetNode: r.startContainer, offset: r.startOffset };
        }
        if (!pos || !pos.offsetNode) continue;
        let node = pos.offsetNode;
        let offset = pos.offset || 0;
        if (node.nodeType === 1) {
          const text = firstTextNodeIn(node);
          if (!text) continue;
          node = text;
          offset = 0;
        }
        if (node.nodeType !== 3 || !node.data) continue;
        const parent = node.parentElement;
        if (!parent || isVimUiNode(parent)) continue;
        if (offset > node.data.length) offset = node.data.length;
        return { node, offset };
      }
    } catch (_e) {}
    try {
      const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.data || !node.data.trim()) return NodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (!parent || isVimUiNode(parent)) return NodeFilter.FILTER_REJECT;
          const range = document.createRange();
          range.selectNodeContents(node);
          const rect = range.getBoundingClientRect();
          if (!rect || rect.width < 1 || rect.height < 1) return NodeFilter.FILTER_REJECT;
          if (rect.bottom < 2 || rect.top > window.innerHeight - 2) return NodeFilter.FILTER_REJECT;
          if (rect.right < 2 || rect.left > window.innerWidth - 2) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      const node = walker.nextNode();
      if (node) return { node, offset: 0 };
    } catch (_e2) {}
    return null;
  }

  function startVisual() {
    if (visualState) {
      exitVisual(true);
      return true;
    }
    let sel = null;
    try {
      sel = window.getSelection();
    } catch (_e) {}
    if (!sel) return false;
    let hasSelection = false;
    try {
      hasSelection =
        sel.rangeCount > 0 &&
        !sel.isCollapsed &&
        !!sel.anchorNode &&
        !isVimUiNode(sel.anchorNode);
    } catch (_e) {}
    if (!hasSelection) {
      const start = findVisualStart();
      if (!start) {
        showToast("visual: no selectable text here", true, 1200);
        return false;
      }
      try {
        const range = document.createRange();
        range.setStart(start.node, start.offset);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } catch (_e) {
        showToast("visual: could not start selection", true, 1200);
        return false;
      }
    }
    visualState = { anchorNode: sel.anchorNode, anchorOffset: sel.anchorOffset };
    updateMode();
    return true;
  }

  function exitVisual(clearSelection) {
    if (!visualState) return;
    visualState = null;
    if (clearSelection !== false) {
      try {
        const sel = window.getSelection();
        if (sel) sel.removeAllRanges();
      } catch (_e) {}
    }
    updateMode();
  }

  function ensureVisualCaretVisible(sel) {
    try {
      const node = sel.focusNode;
      if (!node) return;
      let rect = null;
      if (node.nodeType === 3 && node.data) {
        const len = node.data.length;
        let off = Math.max(0, Math.min(sel.focusOffset || 0, len));
        if (len > 0) {
          const a = Math.min(Math.max(0, off - 1), len - 1);
          const range = document.createRange();
          range.setStart(node, a);
          range.setEnd(node, a + 1);
          rect = range.getBoundingClientRect();
        }
      } else if (node.nodeType === 1) {
        rect = node.getBoundingClientRect();
      }
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        const el = node.nodeType === 3 ? node.parentElement : node;
        if (el && el.getBoundingClientRect) rect = el.getBoundingClientRect();
      }
      if (!rect) return;
      const statusH = 24;
      const bottomLimit = window.innerHeight - statusH;
      if (rect.top < 16) window.scrollBy(0, rect.top - 48);
      else if (rect.bottom > bottomLimit - 8) window.scrollBy(0, rect.bottom - bottomLimit + 48);
    } catch (_e) {}
  }

  function extendVisual(key) {
    let sel;
    try {
      sel = window.getSelection();
    } catch (_e) {
      return false;
    }
    if (!sel || !sel.rangeCount) return false;
    let dir = "";
    let gran = "character";
    if (key === "h" || key === "ArrowLeft") dir = "backward";
    else if (key === "l" || key === "ArrowRight") dir = "forward";
    else if (key === "j" || key === "ArrowDown") {
      dir = "forward";
      gran = "line";
    } else if (key === "k" || key === "ArrowUp") {
      dir = "backward";
      gran = "line";
    } else if (key === "w") {
      dir = "forward";
      gran = "word";
    } else if (key === "b") {
      dir = "backward";
      gran = "word";
    } else {
      return false;
    }
    try {
      sel.modify("extend", dir, gran);
    } catch (_e) {
      try {
        sel.modify("extend", dir === "forward" ? "right" : "left", gran);
      } catch (_e2) {}
    }
    ensureVisualCaretVisible(sel);
    renderStatusContext();
    return true;
  }

  async function yankVisual() {
    let text = "";
    try {
      const sel = window.getSelection();
      if (sel) text = sel.toString();
    } catch (_e) {}
    if (!text) {
      showToast("visual: nothing selected", true, 1200);
      exitVisual(true);
      return;
    }
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (_e) {}
    if (!ok) {
      try {
        ok = document.execCommand("copy");
      } catch (_e) {}
    }
    exitVisual(true);
    showToast(ok ? "yanked " + text.length + " chars" : "copy failed", !ok, 1400);
  }

  function handleVisualKeydown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const key = e.key;
    if (key === "Escape" || key === "v") {
      consume(e);
      exitVisual(true);
      return true;
    }
    if (key === "y") {
      consume(e);
      yankVisual();
      return true;
    }
    if ("hjklwb".includes(key) && key.length === 1) {
      consume(e);
      extendVisual(key);
      return true;
    }
    if (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown") {
      consume(e);
      extendVisual(key);
      return true;
    }
    // Any other key leaves visual mode and is handled normally.
    exitVisual(true);
    return false;
  }

  // -----------------------------------------------------------------------
  // Passthrough mode (Shift+Escape; per-site list from nix + storage)
  // -----------------------------------------------------------------------

  function setPassthrough(on) {
    on = !!on;
    if (on === passthrough) return;
    passthrough = on;
    if (on) {
      if (insertChord) insertChord.flush();
      if (commandOpen) closeCommandBar();
      if (hintState) cancelHints();
      if (visualState) exitVisual(true);
      clearPrefixes();
      inputNormalEl = null;
    }
    updateMode();
  }

  function togglePassthroughSite() {
    const host = location.hostname;
    const next = !passthrough;
    setPassthrough(next);
    showToast(next ? "passthrough on" : "passthrough off", false, 1400);
    if (host) sendBackground({ type: "passthroughSite", host, on: next });
  }

  // Storage shape: nixfoxPassthroughHosts = { "<hostname>": true|false }
  // (explicit per-host override; wins over the baked nix globs).
  // Legacy array form means every listed host is on.
  function passthroughOverride(map, host) {
    if (Array.isArray(map)) return map.indexOf(host) >= 0 ? true : undefined;
    if (map && typeof map === "object" && typeof map[host] === "boolean") return map[host];
    return undefined;
  }

  function initPassthrough() {
    if (surface !== "page" || !Modes) return;
    const host = location.hostname;
    let baked = [];
    sendBackground({ type: "getPassthrough" }).then((res) => {
      if (!res || !res.ok) return;
      baked = res.baked || [];
      const ov = passthroughOverride(res.overrides, host);
      setPassthrough(ov !== undefined ? ov : Modes.hostMatches(host, baked));
    });
    try {
      browser.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes.nixfoxPassthroughHosts) return;
        const oldV = passthroughOverride(changes.nixfoxPassthroughHosts.oldValue, host);
        const newV = passthroughOverride(changes.nixfoxPassthroughHosts.newValue, host);
        if (oldV === newV) return;
        setPassthrough(newV !== undefined ? newV : Modes.hostMatches(host, baked));
      });
    } catch (_e) {}
  }

  // -----------------------------------------------------------------------
  // Normal-mode keys
  // -----------------------------------------------------------------------

  let pendingGAt = 0;
  let pendingPrefix = "";
  let pendingPrefixAt = 0;
  let leaderPending = false;
  let leaderTimer = 0;
  let whichKeyTimer = 0;
  const WHICH_KEY_MS = 400;

  const LEADER = [
    { id: "sidebar", key: "e", desc: "toggle sidebar", run: () => toggleSidebar() },
    { id: "focusSidebar", key: "h", desc: "focus sidebar", run: () => focusSidebar() },
    { id: "paletteSpace", key: " ", desc: "command palette", run: () => openPalette() },
    { id: "terminalTab", key: "T", desc: "terminal tab", run: () => openTerminalTab() },
    { id: "terminal", key: "t", desc: "terminal (default)", run: () => sendBackground({ type: "runCommand", id: "terminal-default" }) },
    { id: "palette", key: "p", desc: "command palette", run: () => openPalette() },
    { id: "open", key: "o", desc: "open URL · O edits URL", run: () => addressPrompt() },
    { id: "splitDown", key: "s", desc: "split below (pick)", run: () => openPicker("down") },
    { id: "splitRight", key: "v", desc: "split right (pick)", run: () => openPicker("right") },
    { id: "window", key: "w", desc: "window / pane keys", run: () => startCtrlW() },
    { id: "settings", key: ",", desc: "settings", run: () => sendBackground({ type: "settingsOpen" }) },
    { id: "help", key: "?", desc: "help (tiling, keys)", run: () => sendBackground({ type: "helpOpen", topic: "tiling" }) },
  ];

  // Ctrl-w (nvim style) pane keys; trusted normal-mode events only.
  const CTRLW = [
    { id: "splitRight", key: "v", desc: "split right (pick)", run: () => openPicker("right") },
    { id: "splitDown", key: "s", desc: "split below (pick)", run: () => openPicker("down") },
    { id: "close", key: "q", desc: "close pane", run: () => tileDo("close") },
    { id: "zoom", key: "o", desc: "zoom pane toggle", run: () => tileDo("zoom") },
    { id: "equalize", key: "=", desc: "equalize panes", run: () => tileDo("equalize") },
    { id: "moveLeft", key: "H", desc: "move pane left", run: () => tileDo("move", ["left"]) },
    { id: "moveDown", key: "J", desc: "move pane down", run: () => tileDo("move", ["down"]) },
    { id: "moveUp", key: "K", desc: "move pane up", run: () => tileDo("move", ["up"]) },
    { id: "moveRight", key: "L", desc: "move pane right", run: () => tileDo("move", ["right"]) },
    { id: "focusLeft", key: "h", desc: "focus left", run: () => tileDo("focus", ["left"]) },
    { id: "focusDown", key: "j", desc: "focus down", run: () => tileDo("focus", ["down"]) },
    { id: "focusUp", key: "k", desc: "focus up", run: () => tileDo("focus", ["up"]) },
    { id: "focusRight", key: "l", desc: "focus right", run: () => tileDo("focus", ["right"]) },
    { id: "next", key: "w", desc: "next pane", run: () => cyclePane(1) },
    { id: "prev", key: "W", desc: "previous pane", run: () => cyclePane(-1) },
  ];
  let ctrlWPending = false;

  // Key overrides from the settings page ({leader:{id:key}, ctrlw:{id:key}}).
  let keyOverrides = { leader: {}, ctrlw: {} };
  function effectiveKeys(list, group) {
    const ov = keyOverrides[group] || {};
    return list.map((l) => (typeof ov[l.id] === "string" && ov[l.id].length === 1 ? Object.assign({}, l, { key: ov[l.id] }) : l));
  }
  function loadKeyOverrides() {
    sendBackground({ type: "getKeyOverrides" }).then((res) => {
      if (res && res.ok) keyOverrides = { leader: res.leader || {}, ctrlw: res.ctrlw || {} };
    }).catch(() => {});
  }
  try {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.nixfoxSettings) loadKeyOverrides();
    });
  } catch (_e) {}

  function cyclePane(step) {
    tileDo("cycle", [step]);
  }

  function startCtrlW() {
    clearPrefixes();
    ctrlWPending = true;
    clearTimeout(whichKeyTimer);
    whichKeyTimer = setTimeout(() => showWhichKey(effectiveKeys(CTRLW, "ctrlw"), "<C-w>"), WHICH_KEY_MS);
  }

  function wkEsc(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  function showWhichKey(list, title) {
    if (!leaderPending && !ctrlWPending) return;
    ensureUi();
    if (!whichKeyEl) return;
    list = list || effectiveKeys(LEADER, "leader");
    title = title || "<leader>";
    whichKeyEl.innerHTML =
      '<div class="nf-vim-wk-title">' + title.replace(/</g, "&lt;").replace(/>/g, "&gt;") + "</div>" +
      list.map(
        (l) =>
          '<div class="nf-vim-wk-row"><b>' +
          wkEsc(l.key === " " ? "SPC" : l.key) +
          '</b><span title="' + wkEsc(l.desc) + '">' +
          l.desc +
          "</span></div>"
      ).join("");
    whichKeyEl.classList.remove("nf-vim-hidden");
  }

  function hideWhichKey() {
    clearTimeout(whichKeyTimer);
    if (whichKeyEl) whichKeyEl.classList.add("nf-vim-hidden");
  }

  function clearPrefixes() {
    pendingGAt = 0;
    pendingPrefix = "";
    leaderPending = false;
    ctrlWPending = false;
    clearTimeout(leaderTimer);
    hideWhichKey();
  }

  function handleMruKey(e) {
    const key = e.key;
    let handled = true;
    if (key === "Tab") {
      sendBackground({ type: "mruStep", dir: e.shiftKey ? -1 : 1 });
    } else if (key === "Enter") {
      sendBackground({ type: "mruCommit" });
    } else if (key === "Escape") {
      sendBackground({ type: "mruCancel" });
    } else if (key === "j" || key === "ArrowDown") {
      sendBackground({ type: "mruStep", dir: 1 });
    } else if (key === "k" || key === "ArrowUp") {
      sendBackground({ type: "mruStep", dir: -1 });
    } else {
      handled = false;
    }
    if (handled) consume(e);
  }

  function handleNormalKeydown(e) {
    const key = e.key;
    const now = performance.now();

    // Cmd (metaKey) is never ours; Alt/Option+hjkl belongs to the chrome.
    if (e.metaKey || e.altKey) {
      clearPrefixes();
      return;
    }

    if (ctrlWPending) {
      if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta") return;
      let k = key;
      if (e.ctrlKey && key.toLowerCase() === "w") k = e.shiftKey ? "W" : "w"; // C-w C-w cycles
      clearPrefixes();
      if (key === "Escape") {
        consume(e);
        return;
      }
      const hit = effectiveKeys(CTRLW, "ctrlw").find((l) => l.key === k);
      if (hit) {
        consume(e);
        hit.run();
        return;
      }
      if (e.ctrlKey) return;
    }

    if (e.ctrlKey) {
      if (!e.shiftKey && key && key.toLowerCase() === "w") {
        consume(e);
        startCtrlW();
        return;
      }
      if (!e.shiftKey && key && key.toLowerCase() === "p") {
        consume(e);
        clearPrefixes();
        openPalette();
        return;
      }
      clearPrefixes();
      return;
    }

    if (key === "Tab") {
      // MRU switcher only on a web page with nothing focused.
      const act = deepActiveElement();
      const nothingFocused = !act || act === document.body || act === document.documentElement;
      clearPrefixes();
      if (surface === "page" && nothingFocused) {
        consume(e);
        sendBackground({ type: "mruStep", dir: e.shiftKey ? -1 : 1 });
      }
      return;
    }

    if (leaderPending) {
      if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta") return;
      clearPrefixes();
      if (key === "Escape") {
        consume(e);
        return;
      }
      const leaderKeys = effectiveKeys(LEADER, "leader");
      // exact key first, then the lowercase fallback, so remaps never make an entry unreachable
      const hit = leaderKeys.find((l) => l.key === key) || (key.length === 1 ? leaderKeys.find((l) => l.key === key.toLowerCase()) : undefined);
      if (hit) {
        consume(e);
        hit.run();
        return;
      }
      // unmatched leader key: fall through and treat it normally.
    }

    if (pendingGAt && now - pendingGAt <= 800) {
      const k = key.toLowerCase();
      pendingGAt = 0;
      if (key === "g") {
        consume(e);
        smoothScrollTo("top");
        return;
      }
      if (k === "b") {
        consume(e);
        toggleSidebar();
        return;
      }
      if (k === "c") {
        consume(e);
        openGlassPanel();
        return;
      }
      if (k === "t") {
        consume(e);
        openTerminalTab();
        return;
      }
      if (k === "i") {
        consume(e);
        focusFirstInput();
        return;
      }
      if (key === "f") {
        consume(e);
        startHints("inputs");
        return;
      }
      if (key === "u") {
        consume(e);
        chromeHints();
        return;
      }
      // fall through: treat this key normally after an unmatched g prefix.
    }

    if (pendingPrefix && now - pendingPrefixAt <= 800) {
      const p = pendingPrefix;
      pendingPrefix = "";
      let mode = "";
      if (p === "y" && key === "f") mode = "yank";
      else if (p === ";" && key === "b") mode = "bg";
      else if (p === ";" && key === "h") mode = "hover";
      else if (p === ";" && key === "r") mode = "rclick";
      if (mode) {
        consume(e);
        startHints(mode);
        return;
      }
    }
    pendingPrefix = "";

    if (key === "g" && !e.shiftKey) {
      consume(e);
      pendingGAt = now;
      return;
    }
    if ((key === "y" || key === ";") && !e.shiftKey) {
      consume(e);
      pendingPrefix = key;
      pendingPrefixAt = now;
      return;
    }

    if (key === " ") {
      consume(e);
      pendingGAt = 0;
      leaderPending = true;
      clearTimeout(leaderTimer);
      clearTimeout(whichKeyTimer);
      whichKeyTimer = setTimeout(() => showWhichKey(effectiveKeys(LEADER, "leader"), "<leader>"), WHICH_KEY_MS);
      // no auto-hide: like nvim which-key, the state ends only on a key or a click
      return;
    }

    switch (key) {
      case ":":
        consume(e);
        openCommandBar("");
        return;
      case "i":
        if (!e.shiftKey) {
          consume(e);
          focusFirstInput();
          return;
        }
        break;
      case "o":
        if (!e.shiftKey) {
          consume(e);
          addressPrompt();
          return;
        }
        break;
      case "O":
        consume(e);
        addressPrompt(location.href);
        return;
      case "f":
        consume(e);
        startHints(false);
        return;
      case "F":
        consume(e);
        startHints(true);
        return;
      case "j":
        consume(e);
        smoothScrollBy(0, LINE_PX);
        return;
      case "k":
        consume(e);
        smoothScrollBy(0, -LINE_PX);
        return;
      case "h":
        consume(e);
        smoothScrollBy(-COL_PX, 0);
        return;
      case "l":
        consume(e);
        smoothScrollBy(COL_PX, 0);
        return;
      case "d":
        consume(e);
        smoothScrollBy(0, Math.round(window.innerHeight * 0.5));
        return;
      case "u":
        consume(e);
        smoothScrollBy(0, -Math.round(window.innerHeight * 0.5));
        return;
      case "G":
        consume(e);
        smoothScrollTo("bottom");
        return;
      case "r":
        consume(e);
        runCommandLine("reload");
        return;
      case "H":
        consume(e);
        runCommandLine("back");
        return;
      case "L":
        consume(e);
        runCommandLine("forward");
        return;
      case "v":
        if (!e.shiftKey) {
          consume(e);
          startVisual();
          return;
        }
        break;
      case "Escape": {
        clearPrefixes();
        const overlay = getOverlay();
        if (overlay) {
          if (overlay.isMruOpen && overlay.isMruOpen()) {
            consume(e);
            sendBackground({ type: "mruCancel" });
            return;
          }
          if (overlay.isGlassOpen && overlay.isGlassOpen()) {
            consume(e);
            if (overlay.closeGlass) overlay.closeGlass();
            else sendBackground({ type: "overlay-escape" });
            return;
          }
          if (overlay.isPaletteOpen && overlay.isPaletteOpen()) {
            consume(e);
            if (overlay.closePalette) overlay.closePalette();
            return;
          }
        }
        return;
      }
      default:
        break;
    }
    clearPrefixes();
  }

  function handleTerminalCommandKey(e) {
    if (
      e.ctrlKey &&
      e.shiftKey &&
      !e.altKey &&
      !e.metaKey &&
      (e.key === ":" || e.code === "Semicolon")
    ) {
      consume(e);
      openCommandBar("");
      return;
    }
    if (
      e.altKey &&
      e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      (e.code === "KeyP" || String(e.key || "").toLowerCase() === "p")
    ) {
      consume(e);
      openPalette();
    }
  }

  function onKeydown(e) {
    if (!e.isTrusted) return; // page-synthesized events never drive NIXFOX
    // A held j/k must be written before ANY other key (Cmd, Alt, Shift+Esc,
    // composition...) is looked at; chord partners are resolved here too.
    if (insertChord && insertChord.isHeld()) {
      const t = deepActiveElement();
      if (!passthrough && isEditableElement(t) && !isVimUiNode(t)) {
        if (insertChord.handle(e, t)) return;
      } else {
        insertChord.flush();
      }
    }
    // Passthrough: Shift+Escape is the only key NIXFOX ever consumes.
    if (
      e.key === "Escape" &&
      e.shiftKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      surface !== "terminal" &&
      surface !== "sidebar"
    ) {
      consume(e);
      setPassthrough(!passthrough);
      return;
    }
    if (passthrough) return;
    // Cmd is never ours (Cmd+P print, Cmd+L, ...).
    if (e.metaKey) return;
    if (eventIsUiTarget(e)) return;
    const overlay = getOverlay();
    if (overlay) {
      if (
        overlay.isColorschemePickerOpen &&
        overlay.isColorschemePickerOpen()
      ) {
        return;
      }
      if (overlay.isPaletteOpen && overlay.isPaletteOpen()) return;
      if (overlay.isMruOpen && overlay.isMruOpen()) {
        handleMruKey(e);
        return;
      }
      if (overlay.isGlassOpen && overlay.isGlassOpen()) {
        return;
      }
    }
    if (surface === "terminal") {
      if (!termNormal) {
        handleTerminalCommandKey(e);
        return;
      }
      if (
        !leaderPending &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key === "i" || e.key === "a" || e.key === "Enter")
      ) {
        consume(e);
        window.dispatchEvent(new CustomEvent("nixfox-terminal-enter"));
        return;
      }
      handleNormalKeydown(e);
      return;
    }
    if (surface === "sidebar") return;
    if (commandOpen) return;
    if (hintState) {
      handleHintKey(e);
      return;
    }
    if (chromeHintsOn) {
      handleChromeHintKey(e);
      return;
    }
    if (e.isComposing) return;
    if (visualState) {
      if (handleVisualKeydown(e)) return;
    }
    const active = deepActiveElement();
    if (isInputNormalActive(active)) {
      handleInputNormalKeydown(e, active);
      return;
    }
    const editable = isEditableElement(active) && !isVimUiNode(active);
    if (editable) {
      handleInsertKeydown(e, active);
      return;
    }
    handleNormalKeydown(e);
  }

  function onMouseMove(e) {
    mouseX = e.clientX;
    mouseY = e.clientY;
    mouseSeen = true;
  }

  let contextObserversReady = false;
  function installContextObservers() {
    if (contextObserversReady) return;
    contextObserversReady = true;
    try {
      const head = document.head || document.documentElement;
      if (head && window.MutationObserver) {
        const titleMo = new MutationObserver(() => renderStatusContext());
        titleMo.observe(head, { childList: true, subtree: true, characterData: true });
      }
    } catch (_e) {}
    window.addEventListener("scroll", scheduleScrollPct, { passive: true, capture: true });
    window.addEventListener("resize", scheduleScrollPct, { passive: true });
    window.addEventListener("load", scheduleScrollPct);
    window.addEventListener("popstate", renderStatusContext);
    window.addEventListener("hashchange", renderStatusContext);
    window.addEventListener("pageshow", renderStatusContext);
    document.addEventListener("selectionchange", () => {
      if (visualState) renderStatusContext();
    });
    document.addEventListener(
      "mousedown",
      (e) => {
        if (!e.isTrusted) return;
        if (leaderPending || ctrlWPending) clearPrefixes();
        if (visualState) exitVisual(false);
        if (inputNormalEl) {
          const t = e.target;
          if (t === inputNormalEl || (inputNormalEl.contains && inputNormalEl.contains(t))) {
            inputNormalEl = null;
            updateMode();
          }
        }
      },
      true
    );
  }

  function initPage() {
    ensureUi();
    updateMode();
    installContextObservers();
  }

  // -----------------------------------------------------------------------
  // Boot
  // -----------------------------------------------------------------------

  installUiGate();
  if (surface === "page") {
    window.addEventListener("keyup", (e) => {
      if (e.isTrusted && consumedUp.delete(e.code)) consume(e);
    }, true);
    window.addEventListener("keypress", (e) => {
      if (e.isTrusted && consumedUp.has(e.code)) consume(e);
    }, true);
    window.addEventListener("blur", () => consumedUp.clear());
  }
  if (surface === "page" || surface === "start" || surface === "extension") {
    window.addEventListener("keydown", onKeydown, true);
  } else if (surface === "terminal") {
    window.addEventListener("keydown", onKeydown, true);
  }

  document.addEventListener(
    "focusin",
    (e) => {
      const t = e.target;
      if (t && t.nodeType === 1 && isEditableElement(t) && !isVimUiNode(t)) {
        lastEditable = t;
        if (inputNormalEl && inputNormalEl !== t) inputNormalEl = null;
      }
      updateMode();
    },
    true
  );
  document.addEventListener(
    "focusout",
    (e) => {
      const t = e.target;
      if (t && t.nodeType === 1 && isEditableElement(t) && !isVimUiNode(t)) {
        saveEditableState(t);
        if (inputNormalEl === t) inputNormalEl = null;
      }
      setTimeout(updateMode, 0);
    },
    true
  );
  window.addEventListener("mousemove", onMouseMove, { passive: true, capture: true });
  window.addEventListener("scroll", () => {
    if (hintState) cancelHints();
  }, true);
  window.addEventListener("resize", () => {
    if (hintState) cancelHints();
  });
  window.addEventListener("blur", () => {
    if (commandOpen) closeCommandBar();
    if (hintState) cancelHints();
    if (inputNormalEl) {
      saveEditableState(inputNormalEl);
      inputNormalEl = null;
      updateMode();
    }
  });

  window.addEventListener("nixfox-overlay-mode", () => updateMode());
  window.addEventListener("nixfox-theme-preview", (e) => {
    const d = e && e.detail ? e.detail : {};
    themePreviewName = d.theme && d.theme.name ? d.theme.name : null;
    renderStatusInfo();
    updateMode();
  });
  connectState();
  initPassthrough();
  loadKeyOverrides();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initPage, { once: true });
  } else {
    initPage();
  }

  window.NixfoxVim = {
    _loaded: true,
    surface,
    openCommandBar,
    closeCommandBar,
    openPalette,
    openGlass: openGlassPanel,
    toggleSidebar,
    focusSidebar,
    focusContent,
    openTerminalTab,
    runCommandLine,
    focusFirstInput,
    startHints,
    chromeHints,
    HINT_MODES,
    setContext,
    updateMode,
    isCommandOpen: () => commandOpen,
    isVisual: () => !!visualState,
    startVisual,
    exitVisual,
    getMode: computeMode,
    setTerminalNormal(on) {
      if (surface !== "terminal" || termNormal === !!on) return;
      termNormal = !!on;
      clearPrefixes();
      updateMode();
    },
    togglePassthroughSite,
    isPassthrough: () => passthrough,
  };
})();
