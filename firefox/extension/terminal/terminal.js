/* NIXFOX embedded terminal: real shells in a tmux-like split layout.
 *
 * Each pane runs a PTY shell through the NIXFOX native host (connectNative).
 * xterm.js renders the terminal. Alt+hjkl moves focus between panes,
 * Alt+\ splits right, Alt+- splits down, Alt+w closes, Alt+z zooms and
 * Alt+t opens another terminal browser tab. (Alt+x/b/s belong to the chrome:
 * toggle terminal float/bottom/side; Alt+w closes a pane here.)
 *
 * Speed: WebGL renderer when it initialises, PTY output written once per
 * animation frame, keystrokes batched per 8 ms, resize throttled to 100 ms.
 * On the shell prompt (normal buffer) `jk` / Esc Esc leave terminal input for
 * NIXFOX normal mode; on the alternate screen (nvim, less, htop) the app owns
 * jk and Esc (nvim reports its mode via OSC 5150: in nvim normal mode a
 * second jk leaves). Ctrl-\ Ctrl-n always leaves. Cmd keys always go to the browser.
 */
(function () {
  "use strict";

  const Nixfox = window.Nixfox || {};
  const XTermCtor = window.Terminal;
  const FitCtor = window.FitAddon && window.FitAddon.FitAddon;

  const layoutEl = document.getElementById("term-layout");
  const themeLabelEl = document.getElementById("term-theme");
  const layoutNameEl = document.getElementById("term-layout-name");
  const paneInfoEl = document.getElementById("term-pane-info");

  const panes = new Map();
  window.__nfTermPanes = panes; // test hook
  const sessionToPane = new Map();
  let paneSeq = 0;
  let rootLayout = null;
  let activePaneId = null;
  let zoomPaneId = null;
  let currentPayload = null;

  // -----------------------------------------------------------------------
  // Native host connection
  // -----------------------------------------------------------------------

  let nativePort = null;
  let nativeSeq = 0;
  const pending = new Map();

  function connectNative() {
    if (nativePort) return nativePort;
    try {
      nativePort = browser.runtime.connectNative("nixfox");
      nativePort.onMessage.addListener(handleNativeMessage);
      nativePort.onDisconnect.addListener(() => {
        nativePort = null;
        for (const entry of pending.values()) {
          clearTimeout(entry.timer);
          entry.resolve({ ok: false, error: "native host disconnected" });
        }
        pending.clear();
        for (const pane of panes.values()) {
          if (!pane.dead) {
            pane.dead = true;
            if (pane.term) {
              pane.term.write(
                "\r\n\x1b[31m[nixfox: native host disconnected]\x1b[0m\r\n"
              );
            }
          }
        }
      });
    } catch (_e) {
      nativePort = null;
    }
    return nativePort;
  }

  function nativeRequest(message, timeoutMs) {
    const port = connectNative();
    if (!port) return Promise.resolve({ ok: false, error: "native host unavailable" });
    const id = ++nativeSeq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          resolve({ ok: false, error: "native host timeout" });
        }
      }, timeoutMs || 6000);
      pending.set(id, { resolve, timer });
      try {
        port.postMessage(Object.assign({}, message, { _id: id }));
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        resolve({ ok: false, error: String(err) });
      }
    });
  }

  function nativePost(message) {
    if (window.__nfTermLog) window.__nfTermLog.push(message);
    const port = connectNative();
    if (!port) return;
    try {
      port.postMessage(message);
    } catch (_e) {}
  }

  function bytesToB64(bytes) {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function b64ToBytes(b64) {
    const binary = atob(b64 || "");
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  // Keystrokes within 8 ms share one native message; the host takes the text
  // as a plain JSON string ("text"), no base64.
  const INPUT_BATCH_MS = 8;

  function flushInput(pane) {
    if (pane.inTimer) {
      clearTimeout(pane.inTimer);
      pane.inTimer = 0;
    }
    const text = pane.inBuf;
    pane.inBuf = "";
    if (!text || !pane.sessionId || pane.dead) return;
    nativePost({ cmd: "termWrite", id: pane.sessionId, text });
  }

  function sendInput(pane, text) {
    if (!pane || !pane.sessionId || pane.dead) return;
    pane.inBuf = (pane.inBuf || "") + text;
    if (!pane.inTimer) pane.inTimer = setTimeout(() => flushInput(pane), INPUT_BATCH_MS);
  }

  // PTY output: collect chunks, write once per animation frame (a timer
  // backstop keeps hidden tabs, where rAF is paused, draining).
  function flushOutput(pane) {
    if (pane.outRaf) cancelAnimationFrame(pane.outRaf);
    if (pane.outTimer) clearTimeout(pane.outTimer);
    pane.outRaf = 0;
    pane.outTimer = 0;
    const chunks = pane.outChunks;
    if (!chunks || !chunks.length || !pane.term) return;
    pane.outChunks = [];
    let total = 0;
    for (const c of chunks) total += c.length;
    const merged = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      merged.set(c, off);
      off += c.length;
    }
    try {
      pane.term.write(merged);
    } catch (_e) {}
  }

  function queueOutput(pane, bytes) {
    (pane.outChunks || (pane.outChunks = [])).push(bytes);
    if (!pane.outRaf) pane.outRaf = requestAnimationFrame(() => flushOutput(pane));
    if (!pane.outTimer) pane.outTimer = setTimeout(() => flushOutput(pane), 100);
  }

  function handleNativeMessage(message) {
    if (!message || typeof message !== "object") return;
    if (message.event === "termData") {
      const pane = sessionToPane.get(message.id);
      if (pane && pane.term) queueOutput(pane, b64ToBytes(message.data));
      return;
    }
    if (message.event === "termExit") {
      const pane = sessionToPane.get(message.id);
      sessionToPane.delete(message.id);
      if (pane) {
        flushOutput(pane);
        pane.dead = true;
        pane.metaEl.textContent = "exited" + (message.code != null ? " " + message.code : "");
        if (pane.term) {
          try {
            pane.term.write(
              "\r\n\x1b[90m[process exited" +
                (message.code != null ? " (" + message.code + ")" : "") +
                "]\x1b[0m\r\n"
            );
          } catch (_e2) {}
        }
        updateChrome();
      }
      return;
    }
    const id = message._id;
    if (id != null && pending.has(id)) {
      const entry = pending.get(id);
      pending.delete(id);
      clearTimeout(entry.timer);
      entry.resolve(message);
    }
  }

  // -----------------------------------------------------------------------
  // Theme
  // -----------------------------------------------------------------------

  function xtermTheme(theme) {
    const t = theme || {};
    const v = (key, fallback) =>
      typeof t[key] === "string" && t[key] ? t[key] : fallback;
    const bg = v("bg", "#0a0a08");
    const fg = v("fg", "#ffb000");
    const fgBright = v("fg_bright", "#ffcc00");
    const fgDim = v("fg_dim", "#996600");
    const accent = v("accent", "#ffbb00");
    const accentAlt = v("accent_alt", "#ff8800");
    const error = v("error", "#ff8800");
    const warn = v("warn", "#ffd700");
    const border = v("border", "#805500");
    return {
      background: bg,
      foreground: fg,
      cursor: accent,
      cursorAccent: bg,
      selectionBackground: v("selection_bg", "#2a1f00"),
      selectionForeground: v("selection_fg", "#ffdd00"),
      black: v("bg_alt", "#12100c"),
      red: error,
      green: accent,
      yellow: warn,
      blue: accentAlt,
      magenta: accentAlt,
      cyan: accent,
      white: fg,
      brightBlack: fgDim,
      brightRed: error,
      brightGreen: fgBright,
      brightYellow: warn,
      brightBlue: accent,
      brightMagenta: accentAlt,
      brightCyan: accent,
      brightWhite: fgBright,
    };
  }

  // xterm text follows the UI font size knob (one px smaller, as before: 13 at 14).
  function termFontSize() {
    const k = currentPayload && currentPayload.state && currentPayload.state.knobs;
    const n = Math.round(Number(k && k.ui_font_size));
    return (Number.isFinite(n) ? Math.max(11, Math.min(20, n)) : 14) - 1;
  }

  function applyPayload(payload) {
    if (!payload || !payload.ok) return;
    currentPayload = payload;
    const theme = payload.theme || {};
    const knobs = (payload.state && payload.state.knobs) || {};
    Nixfox.applyTheme(document.documentElement, theme, knobs);
    const fs = termFontSize();
    let refit = false;
    for (const pane of panes.values()) {
      if (pane.term && pane.term.options.fontSize !== fs) {
        pane.term.options.fontSize = fs;
        refit = true;
      }
    }
    if (refit && typeof fitAll === "function") setTimeout(fitAll, 0);
    if (window.NixfoxBoot && window.NixfoxBoot.reveal) window.NixfoxBoot.reveal(payload);
    if (themeLabelEl) {
      themeLabelEl.textContent =
        (payload.state && payload.state.theme) || theme.label || "retro-orange";
    }
    const xt = xtermTheme(theme);
    for (const pane of panes.values()) {
      if (pane.term) {
        try {
          pane.term.options.theme = xt;
        } catch (_e) {}
      }
    }
  }

  window.addEventListener("nixfox-theme-preview", (e) => {
    const d = e && e.detail ? e.detail : {};
    const theme = d.theme || (currentPayload && currentPayload.theme);
    if (!theme) return;
    const knobs = (currentPayload && currentPayload.state && currentPayload.state.knobs) || {};
    try {
      if (window.Nixfox && window.Nixfox.applyTheme) {
        window.Nixfox.applyTheme(document.documentElement, theme, knobs);
      }
    } catch (_e0) {}
    if (themeLabelEl) {
      themeLabelEl.textContent =
        (d.theme && theme.name) ||
        (currentPayload && currentPayload.state && currentPayload.state.theme) ||
        theme.label ||
        "retro-orange";
    }
    const xt = xtermTheme(theme);
    for (const pane of panes.values()) {
      if (pane.term) {
        try {
          pane.term.options.theme = xt;
        } catch (_e) {}
      }
    }
  });

  function connectStatePort() {
    try {
      const port = browser.runtime.connect({ name: "terminal" });
      port.onMessage.addListener((msg) => {
        if (!msg || typeof msg !== "object") return;
        // Forward overlay commands (palette, glass, MRU) from the background.
        if (window.NixfoxOverlay && window.NixfoxOverlay.handlePortMessage) {
          try {
            window.NixfoxOverlay.handlePortMessage(msg);
          } catch (_eO) {}
        }
        if (
          (msg.type === "stateChanged" || msg.type === "state") &&
          msg.payload &&
          msg.payload.ok
        ) {
          applyPayload(msg.payload);
        }
      });
      port.postMessage({ type: "getState" });
    } catch (_e) {}
    try {
      browser.runtime.onMessage.addListener((msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "stateChanged" && msg.payload && msg.payload.ok) {
          applyPayload(msg.payload);
        }
      });
    } catch (_e) {}
  }

  // -----------------------------------------------------------------------
  // Panes + split layout tree
  // -----------------------------------------------------------------------

  function createPane() {
    const id = "pane-" + ++paneSeq;
    const el = document.createElement("section");
    el.className = "nf-term-pane";
    el.dataset.paneId = id;
    const head = document.createElement("div");
    head.className = "nf-term-pane-head";
    const titleEl = document.createElement("span");
    titleEl.className = "nf-term-pane-title";
    titleEl.textContent = "shell";
    const metaEl = document.createElement("span");
    metaEl.className = "nf-term-pane-meta";
    head.appendChild(titleEl);
    head.appendChild(metaEl);
    const bodyEl = document.createElement("div");
    bodyEl.className = "nf-term-xterm";
    el.appendChild(head);
    el.appendChild(bodyEl);

    const pane = {
      id,
      el,
      titleEl,
      metaEl,
      bodyEl,
      term: null,
      fit: null,
      sessionId: null,
      dead: false,
    };
    panes.set(id, pane);

    if (XTermCtor) {
      const term = new XTermCtor({
        allowTransparency: true,
        cursorBlink: true,
        cursorStyle: "block",
        fontFamily:
          '"JetBrainsMono Nerd Font", "JetBrains Mono", "JetBrainsMono Nerd Font Mono", monospace',
        fontSize: termFontSize(),
        lineHeight: 1.15,
        letterSpacing: 0,
        scrollback: 10000,
        macOptionIsMeta: true,
        allowProposedApi: true,
        theme: xtermTheme(currentPayload && currentPayload.theme),
      });
      let fit = null;
      if (FitCtor) {
        fit = new FitCtor();
        term.loadAddon(fit);
      }
      term.open(bodyEl);
      const WebglCtor = window.WebglAddon && window.WebglAddon.WebglAddon;
      if (WebglCtor) {
        try {
          const gl = new WebglCtor();
          gl.onContextLoss(() => {
            try { gl.dispose(); } catch (_e) {}
          });
          term.loadAddon(gl);
          pane.webgl = true;
        } catch (_e) {
          pane.webgl = false; // falls back to xterm's DOM renderer
        }
      }
      // Cmd combos belong to the browser: xterm must neither act on nor swallow them.
      // nvim reports its mode as OSC 5150;nixfox-mode=n|i|exit (see nixvim nixfox-term.nix).
      // Honoured only on the alternate screen AND with this PTY's random token
      // (`t=<hex>;`): plain program output (cat, curl, ssh) cannot steer focus.
      term.parser.registerOscHandler(5150, (raw) => {
        const tm = /^t=([0-9a-f]{32});(.*)$/.exec(raw);
        if (!tm || !pane.token || tm[1] !== pane.token) return true;
        if (term.buffer.active.type !== "alternate") return true;
        const data = tm[2];
        const nav = /^nixfox-nav=([hjkl])$/.exec(data);
        if (nav) {
          // nvim hit its own edge: move to the next pane, else past the browser edge
          if (!moveFocus(nav[1])) {
            try {
              browser.runtime.sendMessage({ type: "focusDirection", dir: nav[1] }).catch(() => {});
            } catch (_e) {}
          }
          return true;
        }
        const m = /^nixfox-mode=(n|i|exit)$/.exec(data);
        if (m) {
          pane.appMode = m[1] === "n" ? "n" : m[1] === "i" ? "i" : null;
          reportAppMode(pane.appMode !== null);
          if (pane.appMode !== "n") flushHeldJ();
        }
        return true;
      });
      term.buffer.onBufferChange((b) => {
        if (b.type !== "alternate") { pane.appMode = null; reportAppMode(false); }
      });
      term.attachCustomKeyEventHandler((ev) => !ev.metaKey);
      term.onData((data) => sendInput(pane, data));
      term.onResize(({ cols, rows }) => {
        if (pane.sessionId && !pane.dead) {
          nativePost({ cmd: "termResize", id: pane.sessionId, cols, rows });
        }
      });
      pane.term = term;
      pane.fit = fit;
    } else {
      bodyEl.textContent = "xterm.js failed to load";
    }

    el.addEventListener("mousedown", () => focusPane(id, true));
    return pane;
  }

  async function openSession(pane) {
    if (!pane || !pane.el.isConnected) return;
    fitPane(pane);
    const cols = pane.term ? pane.term.cols : 80;
    const rows = pane.term ? pane.term.rows : 24;
    const res = await nativeRequest({ cmd: "termOpen", cols, rows });
    if (!pane.el.isConnected) {
      if (res && res.ok) nativePost({ cmd: "termClose", id: res.id });
      return;
    }
    if (!res || !res.ok) {
      pane.dead = true;
      pane.metaEl.textContent = "failed";
      if (pane.term) {
        pane.term.write(
          "\r\n\x1b[31m[nixfox: " +
            String((res && res.error) || "failed to start shell").replace(/[^ -~]/g, " ") +
            "]\x1b[0m\r\n"
        );
      }
      return;
    }
    pane.sessionId = res.id;
    pane.token = typeof res.token === "string" ? res.token : "";
    sessionToPane.set(res.id, pane);
    const shellName = String(res.shell || "shell").split("/").pop();
    pane.titleEl.textContent = shellName;
    const shortCwd = String(res.cwd || "").replace(/^\/Users\/[^/]+/, "~");
    pane.metaEl.textContent = "pid " + res.pid + (shortCwd ? " · " + shortCwd : "");
    if (pane.term) {
      nativePost({
        cmd: "termResize",
        id: res.id,
        cols: pane.term.cols,
        rows: pane.term.rows,
      });
    }
    updateChrome();
  }

  function leafNode(paneId) {
    return { kind: "leaf", paneId };
  }

  function findLeaf(node, paneId) {
    if (!node) return null;
    if (node.kind === "leaf") return node.paneId === paneId ? node : null;
    for (const child of node.children) {
      const found = findLeaf(child, paneId);
      if (found) return found;
    }
    return null;
  }

  function hasPane(node, paneId) {
    return !!findLeaf(node, paneId);
  }

  function replaceLeaf(node, target, replacement) {
    if (!node || node.kind !== "split") return false;
    const idx = node.children.indexOf(target);
    if (idx >= 0) {
      node.children[idx] = replacement;
      return true;
    }
    return node.children.some((child) => replaceLeaf(child, target, replacement));
  }

  function removeLeaf(node, target) {
    if (!node || node.kind !== "split") return false;
    const idx = node.children.indexOf(target);
    if (idx >= 0) {
      node.children.splice(idx, 1);
      return true;
    }
    return node.children.some((child) => removeLeaf(child, target));
  }

  function simplifyLayout(node) {
    if (!node || node.kind === "leaf") return node;
    node.children = node.children
      .map(simplifyLayout)
      .filter((child) => child && (child.kind !== "leaf" || panes.has(child.paneId)));
    if (node.children.length === 0) return null;
    if (node.children.length === 1) return node.children[0];
    return node;
  }

  function flattenPaneIds(node, out) {
    if (!node) return out;
    if (node.kind === "leaf") {
      if (panes.has(node.paneId)) out.push(node.paneId);
      return out;
    }
    for (const child of node.children) flattenPaneIds(child, out);
    return out;
  }

  function buildNodeDom(node) {
    if (node.kind === "leaf") {
      const pane = panes.get(node.paneId);
      if (!pane) return null;
      pane.el.classList.toggle("active", node.paneId === activePaneId);
      return pane.el;
    }
    const wrap = document.createElement("div");
    wrap.className = "nf-term-split " + (node.direction === "column" ? "column" : "row");
    for (const child of node.children) {
      const el = buildNodeDom(child);
      if (el) wrap.appendChild(el);
    }
    return wrap;
  }

  function renderLayout() {
    while (layoutEl.firstChild) layoutEl.removeChild(layoutEl.firstChild);
    if (!rootLayout) {
      updateChrome();
      return null;
    }
    if (zoomPaneId && hasPane(rootLayout, zoomPaneId)) {
      const pane = panes.get(zoomPaneId);
      if (pane) {
        pane.el.classList.add("active");
        layoutEl.appendChild(pane.el);
        updateChrome();
        return pane;
      }
    }
    zoomPaneId = null;
    const el = buildNodeDom(rootLayout);
    if (el) layoutEl.appendChild(el);
    updateChrome();
    return el;
  }

  function fitPane(pane) {
    if (!pane || !pane.term || !pane.fit) return;
    if (!pane.el.isConnected || !pane.el.offsetParent) return;
    try {
      pane.fit.fit();
    } catch (_e) {}
  }

  function fitAll() {
    for (const pane of panes.values()) fitPane(pane);
  }

  // Window / container resizes: fit (and so PTY resize) at most every 100 ms.
  const FIT_THROTTLE_MS = 100;
  let fitTimer = 0;
  let lastFitAt = 0;
  function scheduleFit() {
    if (fitTimer) return;
    const wait = Math.max(0, FIT_THROTTLE_MS - (performance.now() - lastFitAt));
    fitTimer = setTimeout(() => {
      fitTimer = 0;
      lastFitAt = performance.now();
      fitAll();
    }, wait);
  }

  // -----------------------------------------------------------------------
  // Leaving terminal input: `jk` (within the chord window) and Esc Esc go back
  // to NIXFOX normal mode, like nvim terminal mode. Everything else, Esc
  // included, reaches the PTY; Cmd combos are never touched.
  // -----------------------------------------------------------------------

  const CHORD_MS = (window.NixfoxModes && window.NixfoxModes.CHORD_MS) || 200;
  const ESC_ESC_MS = 350;
  let heldJ = null; // { pane, timer }
  let heldBs = null; // pane that got Ctrl-\ (held until the next key)
  let lastEscAt = 0;

  function leaveTerminalInput() {
    heldJ = null;
    heldBs = null;
    lastEscAt = 0;
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
    if (window.NixfoxVim && window.NixfoxVim.setTerminalNormal) window.NixfoxVim.setTerminalNormal(true);
  }

  // Tell the background whether a full-screen app (nvim) owns the keyboard, so the
// chrome-level plain Alt+hjkl is left to the app (it hands focus back at its edge).
let appModeReported = false;
function reportAppMode(_ignored) {
  // per pane: only the focused pane's app state counts
  const ap = panes.get(activePaneId);
  const active = !!(ap && ap.appMode) && !document.hidden;
  if (active === appModeReported) return;
  appModeReported = active;
  try { browser.runtime.sendMessage({ type: "termAppMode", active }).catch(() => {}); } catch (_e) {}
}
window.addEventListener("pagehide", () => {
  appModeReported = true;
  try { browser.runtime.sendMessage({ type: "termAppMode", active: false }).catch(() => {}); } catch (_e) {}
});
document.addEventListener("visibilitychange", () => reportAppMode());

function flushHeldJ() {
    if (!heldJ) return;
    const h = heldJ;
    heldJ = null;
    clearTimeout(h.timer);
    sendInput(h.pane, "j");
  }

  function onAlternateScreen(pane) {
    try {
      return !!(pane && pane.term && pane.term.buffer.active.type === "alternate");
    } catch (_e) {
      return false;
    }
  }

  function isXtermTarget(e) {
    const t = e.target;
    return !!(t && t.classList && t.classList.contains("xterm-helper-textarea"));
  }

  function plainKey(e) {
    return !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !e.isComposing;
  }

  function handleTerminalInputKey(e) {
    if (!isXtermTarget(e)) {
      flushHeldJ();
      return;
    }
    const pane = panes.get(activePaneId);
    if (e.metaKey) {
      flushHeldJ();
      return;
    }
    // Ctrl-\ is held until the next key: Ctrl-n leaves (nvim's own terminal
    // escape), anything else sends both bytes to the PTY.
    if (heldBs) {
      if (e.key === "Control" || e.key === "Shift" || e.key === "Alt") return;
      const hp = heldBs;
      heldBs = null;
      if (e.ctrlKey && !e.altKey && (e.key === "n" || e.code === "KeyN")) {
        e.preventDefault();
        e.stopPropagation();
        leaveTerminalInput();
        return;
      }
      sendInput(hp, "\x1c");
    }
    if (e.ctrlKey && !e.altKey && !e.shiftKey && (e.key === "\\" || e.code === "Backslash") && pane && !pane.dead) {
      e.preventDefault();
      e.stopPropagation();
      flushHeldJ();
      heldBs = pane;
      return;
    }
    if (onAlternateScreen(pane)) {
      lastEscAt = 0;
      if (pane.appMode !== "n") {
        flushHeldJ();
        return; // the app (nvim, less, htop) owns jk and Esc
      }
      // nvim is in normal mode: a second jk leaves to NIXFOX normal mode.
      if (heldJ) {
        if (e.key === "k" && plainKey(e) && !e.repeat) {
          clearTimeout(heldJ.timer);
          heldJ = null;
          e.preventDefault();
          e.stopPropagation();
          leaveTerminalInput();
          return;
        }
        flushHeldJ();
      }
      if (e.key === "j" && plainKey(e) && !e.repeat && !pane.dead) {
        e.preventDefault();
        e.stopPropagation();
        heldJ = { pane, timer: setTimeout(flushHeldJ, CHORD_MS) };
      }
      return;
    }
    pane.appMode = null;
    reportAppMode(false);
    if (heldJ) {
      const h = heldJ;
      if (e.key === "k" && plainKey(e) && !e.repeat) {
        clearTimeout(h.timer);
        heldJ = null;
        e.preventDefault();
        e.stopPropagation();
        leaveTerminalInput();
        return;
      }
      flushHeldJ();
    }
    if (e.key === "j" && plainKey(e) && !e.repeat && pane && !pane.dead) {
      e.preventDefault();
      e.stopPropagation();
      heldJ = { pane, timer: setTimeout(flushHeldJ, CHORD_MS) };
      return;
    }
    if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      const now = performance.now();
      if (lastEscAt && now - lastEscAt <= ESC_ESC_MS) {
        e.preventDefault();
        e.stopPropagation();
        leaveTerminalInput();
        return;
      }
      lastEscAt = now; // first Esc still reaches the PTY (vi, readline, ...)
      return;
    }
    lastEscAt = 0;
  }

  function updateChrome() {
    const ids = rootLayout ? flattenPaneIds(rootLayout, []) : [];
    const total = Math.max(1, ids.length);
    const idx = ids.indexOf(activePaneId);
    if (layoutNameEl) {
      layoutNameEl.textContent = total === 1 ? "1 pane" : total + " panes";
    }
    if (paneInfoEl) {
      let text =
        "pane " + (idx >= 0 ? idx + 1 : 1) + "/" + total + " · " + (panes.size) + " shells";
      if (zoomPaneId) text += " · zoomed";
      paneInfoEl.textContent = text;
    }
    if (window.NixfoxVim && window.NixfoxVim.setContext) {
      let ctx =
        (total === 1 ? "1 pane" : total + " panes") +
        " · " +
        panes.size +
        (panes.size === 1 ? " shell" : " shells");
      if (zoomPaneId) ctx += " · zoomed";
      window.NixfoxVim.setContext(ctx);
    }
  }

  function focusPane(id, doFocus) {
    if (!panes.has(id)) return;
    activePaneId = id;
    for (const [pid, pane] of panes) {
      pane.el.classList.toggle("active", pid === id);
    }
    reportAppMode();
    updateChrome();
    if (doFocus !== false) {
      const pane = panes.get(id);
      if (pane && pane.term) {
        try {
          pane.term.focus();
        } catch (_e) {}
      }
    }
  }

  function splitActive(direction) {
    if (!rootLayout || !activePaneId) return;
    const targetLeaf = findLeaf(rootLayout, activePaneId);
    if (!targetLeaf) return;
    const pane = createPane();
    const newLeaf = leafNode(pane.id);
    zoomPaneId = null;
    const split = {
      kind: "split",
      direction,
      children: [targetLeaf, newLeaf],
    };
    if (rootLayout === targetLeaf) rootLayout = split;
    else replaceLeaf(rootLayout, targetLeaf, split);
    activePaneId = pane.id;
    renderLayout();
    requestAnimationFrame(() => {
      fitAll();
      focusPane(pane.id, true);
      openSession(pane);
    });
  }

  function closePane(id) {
    const pane = panes.get(id);
    if (!pane) return;
    if (pane.sessionId) {
      nativePost({ cmd: "termClose", id: pane.sessionId });
      sessionToPane.delete(pane.sessionId);
    }
    try {
      if (pane.term) pane.term.dispose();
    } catch (_e) {}
    pane.el.remove();
    panes.delete(id);
    const leaf = findLeaf(rootLayout, id);
    if (leaf) removeLeaf(rootLayout, leaf);
    rootLayout = simplifyLayout(rootLayout);
    if (zoomPaneId === id) zoomPaneId = null;
    if (!rootLayout || panes.size === 0) {
      rootLayout = null;
      try {
        if (browser.tabs && browser.tabs.getCurrent) {
          browser.tabs.getCurrent().then((tab) => {
            if (tab) browser.tabs.remove(tab.id);
          });
        } else {
          window.close();
        }
      } catch (_e2) {}
      return;
    }
    if (activePaneId === id) {
      const ids = flattenPaneIds(rootLayout, []);
      activePaneId = ids[0] || null;
    }
    renderLayout();
    requestAnimationFrame(() => {
      fitAll();
      if (activePaneId) focusPane(activePaneId, true);
    });
  }

  function moveFocus(key) {
    if (!activePaneId || !panes.has(activePaneId)) return false;
    if (zoomPaneId) {
      zoomPaneId = null;
      renderLayout();
      fitAll();
    }
    const curRect = panes.get(activePaneId).el.getBoundingClientRect();
    const cx = curRect.left + curRect.width / 2;
    const cy = curRect.top + curRect.height / 2;
    let best = null;
    let bestScore = Infinity;
    for (const [id, pane] of panes) {
      if (id === activePaneId || !pane.el.isConnected) continue;
      const rect = pane.el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      let primary = 0;
      if (key === "h" && x < cx - 4) primary = cx - x;
      else if (key === "l" && x > cx + 4) primary = x - cx;
      else if (key === "k" && y < cy - 4) primary = cy - y;
      else if (key === "j" && y > cy + 4) primary = y - cy;
      else continue;
      const secondary = Math.abs(key === "h" || key === "l" ? cy - y : cx - x);
      const score = primary + secondary * 0.7;
      if (score < bestScore) {
        bestScore = score;
        best = id;
      }
    }
    if (best) focusPane(best, true);
    return !!best;
  }

  function toggleZoom() {
    if (!activePaneId) return;
    zoomPaneId = zoomPaneId ? null : activePaneId;
    renderLayout();
    requestAnimationFrame(() => {
      fitAll();
      focusPane(activePaneId, true);
    });
  }

  function handleKeydown(e) {
    if (!e.isTrusted) return; // page-synthesized events never drive NIXFOX
    handleTerminalInputKey(e);
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const code = e.code || "";
    const key = (e.key || "").toLowerCase();
    const dir =
      code === "KeyH" || key === "h"
        ? "h"
        : code === "KeyJ" || key === "j"
          ? "j"
          : code === "KeyK" || key === "k"
            ? "k"
            : code === "KeyL" || key === "l"
              ? "l"
              : "";
    if (dir) {
      // nvim (alt screen, mode reported) owns Alt+hjkl and hands back at its edge
      const ap = panes.get(activePaneId);
      if (ap && ap.appMode && onAlternateScreen(ap)) return;
      e.preventDefault();
      e.stopPropagation();
      moveFocus(dir);
      return;
    }
    if (code === "Backslash" || e.key === "\\") {
      e.preventDefault();
      e.stopPropagation();
      splitActive("row");
      return;
    }
    if (code === "Minus" || e.key === "-") {
      e.preventDefault();
      e.stopPropagation();
      splitActive("column");
      return;
    }
    if (code === "KeyW") {
      e.preventDefault();
      e.stopPropagation();
      if (activePaneId) closePane(activePaneId);
      return;
    }
    if (code === "KeyZ" || key === "z") {
      e.preventDefault();
      e.stopPropagation();
      toggleZoom();
      return;
    }
    if (code === "KeyT" || key === "t") {
      e.preventDefault();
      e.stopPropagation();
      try {
        browser.tabs.create({
          url: browser.runtime.getURL("terminal/terminal.html"),
          active: true,
        });
      } catch (_e) {}
    }
  }

  // -----------------------------------------------------------------------
  // Boot
  // -----------------------------------------------------------------------

  async function boot() {
    connectStatePort();
    window.addEventListener("keydown", handleKeydown, true);
    window.addEventListener("resize", scheduleFit);
    if (window.ResizeObserver && layoutEl) new ResizeObserver(scheduleFit).observe(layoutEl);
    // Focusing a terminal (click, Enter/i from normal mode) re-enters input mode.
    document.addEventListener("focusin", (e) => {
      if (isXtermTarget(e) && window.NixfoxVim && window.NixfoxVim.setTerminalNormal) {
        window.NixfoxVim.setTerminalNormal(false);
      }
    });
    window.addEventListener("nixfox-terminal-enter", () => {
      if (activePaneId) focusPane(activePaneId, true);
    });
    window.addEventListener("nixfox-vim-command-closed", () => {
      const ov = window.NixfoxOverlay;
      if (ov && (ov.isPaletteOpen() || ov.isMruOpen() || ov.isGlassOpen())) return;
      if (activePaneId) focusPane(activePaneId, true);
    });
    window.addEventListener("nixfox-overlay-closed", () => {
      const ov = window.NixfoxOverlay;
      if (ov && (ov.isPaletteOpen() || ov.isMruOpen() || ov.isGlassOpen())) return;
      if (!window.NixfoxVim || !window.NixfoxVim.isCommandOpen()) {
        if (activePaneId) focusPane(activePaneId, true);
      }
    });
    const cmdBtn = document.getElementById("term-open-cmd");
    if (cmdBtn) {
      cmdBtn.addEventListener("click", () => {
        if (window.NixfoxVim && window.NixfoxVim.openCommandBar) {
          window.NixfoxVim.openCommandBar("");
        }
      });
    }
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) fitAll();
    });

    const first = createPane();
    rootLayout = leafNode(first.id);
    activePaneId = first.id;
    renderLayout();
    requestAnimationFrame(() => {
      fitAll();
      focusPane(first.id, true);
      openSession(first);
    });
  }

  boot();
})();
