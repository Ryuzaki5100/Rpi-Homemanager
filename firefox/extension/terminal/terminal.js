/* NIXFOX embedded terminal: real shells in a tmux-like split layout.
 *
 * Each pane runs a PTY shell through the NIXFOX native host (connectNative).
 * xterm.js renders the terminal. Alt+hjkl moves focus between panes,
 * Alt+\ splits right, Alt+- splits down, Alt+x closes, Alt+z zooms and
 * Alt+t opens another terminal browser tab.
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

  function sendInput(pane, text) {
    if (!pane || !pane.sessionId || pane.dead) return;
    nativePost({
      cmd: "termWrite",
      id: pane.sessionId,
      data: bytesToB64(new TextEncoder().encode(text)),
    });
  }

  function handleNativeMessage(message) {
    if (!message || typeof message !== "object") return;
    if (message.event === "termData") {
      const pane = sessionToPane.get(message.id);
      if (pane && pane.term) {
        try {
          pane.term.write(b64ToBytes(message.data));
        } catch (_e) {}
      }
      return;
    }
    if (message.event === "termExit") {
      const pane = sessionToPane.get(message.id);
      sessionToPane.delete(message.id);
      if (pane) {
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

  function applyPayload(payload) {
    if (!payload || !payload.ok) return;
    currentPayload = payload;
    const theme = payload.theme || {};
    const knobs = (payload.state && payload.state.knobs) || {};
    Nixfox.applyTheme(document.documentElement, theme, knobs);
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
        fontSize: 13,
        lineHeight: 1.15,
        letterSpacing: 0,
        scrollback: 10000,
        allowProposedApi: true,
        theme: xtermTheme(currentPayload && currentPayload.theme),
      });
      let fit = null;
      if (FitCtor) {
        fit = new FitCtor();
        term.loadAddon(fit);
      }
      term.open(bodyEl);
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
    if (!activePaneId || !panes.has(activePaneId)) return;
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
    if (code === "KeyX" || key === "x") {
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
    window.addEventListener("resize", () => fitAll());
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
