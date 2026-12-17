/* NIXFOX background: native-host bridge, state broadcast, MRU stack and the
 * palette data/action backend. Tridactyl talks to us through
 * runtime.onMessageExternal (see nixfox@ryuzaki.dev).
 */
(function () {
  "use strict";

  const Nixfox = self.Nixfox || {};
  const EXT_ID = "nixfox@ryuzaki.dev";
  const NATIVE_HOST = "nixfox";

  // -----------------------------------------------------------------------
  // State + native messaging bridge
  // -----------------------------------------------------------------------

  let cached = Nixfox.fallbackPayload ? Nixfox.fallbackPayload() : null;
  let nativePort = null;
  let nativeSeq = 0;
  const nativePending = new Map();

  function connectNative() {
    if (nativePort) return nativePort;
    try {
      nativePort = browser.runtime.connectNative(NATIVE_HOST);
      nativePort.onMessage.addListener((message) => {
        const id = message && message._id;
        if (id != null && nativePending.has(id)) {
          const entry = nativePending.get(id);
          nativePending.delete(id);
          clearTimeout(entry.timer);
          entry.resolve(message);
        }
      });
      nativePort.onDisconnect.addListener(() => {
        const err = browser.runtime.lastError;
        for (const entry of nativePending.values()) {
          clearTimeout(entry.timer);
          entry.resolve({ ok: false, error: (err && err.message) || "native host disconnected" });
        }
        nativePending.clear();
        nativePort = null;
      });
    } catch (err) {
      nativePort = null;
    }
    return nativePort;
  }

  function nativeCall(command) {
    const port = connectNative();
    if (!port) return Promise.resolve({ ok: false, error: "native host unavailable" });
    const id = ++nativeSeq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (nativePending.has(id)) {
          nativePending.delete(id);
          resolve({ ok: false, error: "native host timeout" });
        }
      }, 5000);
      nativePending.set(id, { resolve, timer });
      try {
        port.postMessage(Object.assign({}, command, { _id: id }));
      } catch (err) {
        nativePending.delete(id);
        clearTimeout(timer);
        resolve({ ok: false, error: String(err) });
      }
    });
  }

  async function getState(fresh) {
    if (!fresh && cached && cached._fresh) return cached;
    const res = await nativeCall({ cmd: "getState" });
    if (res && res.ok) {
      cached = Object.assign({}, res, { _fresh: true });
    } else if (!cached) {
      cached = Nixfox.fallbackPayload ? Nixfox.fallbackPayload() : { ok: true };
    }
    return cached;
  }

  function broadcastState(payload) {
    if (payload && payload.ok) cached = Object.assign({}, payload, { _fresh: true });
    try {
      browser.runtime.sendMessage({ type: "stateChanged", payload }).catch(() => {});
    } catch (_e) {}
    browser.tabs.query({}).then((tabs) => {
      for (const tab of tabs) {
        browser.tabs.sendMessage(tab.id, { type: "stateChanged", payload }).catch(() => {});
      }
    }).catch(() => {});
    for (const port of pagePorts.values()) {
      try { port.postMessage({ type: "stateChanged", payload }); } catch (_e) {}
    }
    for (const port of sidebarPorts) {
      try { port.postMessage({ type: "stateChanged", payload }); } catch (_e) {}
    }
  }

  async function mutate(command) {
    const res = await nativeCall(command);
    if (res && res.ok) {
      broadcastState(res);
      return res;
    }
    return res || { ok: false, error: "native host failed" };
  }

  // -----------------------------------------------------------------------
  // Extension page ports
  // -----------------------------------------------------------------------

  const pagePorts = new Map(); // tabId -> port (start page / standalone palette page)
  const sidebarPorts = new Set();
  let sidebarFocused = false;

  function focusSidebarTree() {
    for (const delay of [160, 420, 900, 1600]) {
      setTimeout(() => {
        for (const port of sidebarPorts) {
          try { port.postMessage({ type: "focus-tree" }); } catch (_e) {}
        }
      }, delay);
    }
  }

  async function focusSidebarSmart() {
    const res = await nativeCall({ cmd: "chromeAction", action: "focus-sidebar" });
    sidebarFocused = true;
    focusSidebarTree();
    return res || { ok: false, error: "focus failed" };
  }

  async function focusContentSmart() {
    sidebarFocused = false;
    const res = await nativeCall({ cmd: "chromeAction", action: "focus-content" });
    return res || { ok: false, error: "focus failed" };
  }

  async function toggleSidebarSmart() {
    if (sidebarFocused) {
      sidebarFocused = false;
      const res = await nativeCall({ cmd: "chromeAction", action: "hide-sidebar" });
      return res || { ok: false, error: "hide-sidebar failed" };
    }
    return await focusSidebarSmart();
  }

  browser.runtime.onConnect.addListener((port) => {
    if (
      port.name === "start" ||
      port.name === "palette" ||
      port.name === "terminal"
    ) {
      const tabId = port.sender && port.sender.tab ? port.sender.tab.id : null;
      if (tabId != null) pagePorts.set(tabId, port);
      port.onDisconnect.addListener(() => {
        if (tabId != null && pagePorts.get(tabId) === port) pagePorts.delete(tabId);
      });
      port.onMessage.addListener((msg) => {
        // Extension pages can use the port for direct requests; runtime
        // messaging covers most cases, but keep this for completeness.
        if (msg && msg.type === "getState") {
          getState(true).then((payload) => { try { port.postMessage({ type: "state", payload }); } catch (_e) {} });
        }
      });
    } else if (port.name === "sidebar") {
      sidebarPorts.add(port);
      port.onMessage.addListener((msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "sidebarFocus") sidebarFocused = !!msg.focused;
      });
      port.onDisconnect.addListener(() => {
        sidebarPorts.delete(port);
        if (sidebarPorts.size === 0) sidebarFocused = false;
      });
    }
  });

  async function deliverOverlay(tabId, message) {
    if (tabId == null) return false;
    const pagePort = pagePorts.get(tabId);
    if (pagePort) {
      try {
        pagePort.postMessage(message);
        return true;
      } catch (_e) {}
    }
    try {
      await browser.tabs.sendMessage(tabId, message);
      return true;
    } catch (_e) {
      return false;
    }
  }

  async function deliverOverlayWithSidebarFallback(tabId, message) {
    const ok = await deliverOverlay(tabId, message);
    if (!ok) {
      for (const port of sidebarPorts) {
        try { port.postMessage(message); } catch (_e) {}
      }
    }
    return ok;
  }

  async function getActiveTab() {
    try {
      const win = await browser.windows.getLastFocused({ windowTypes: ["normal"] });
      const tabs = await browser.tabs.query({ active: true, windowId: win.id });
      if (tabs.length) return tabs[0];
    } catch (_e) {}
    const tabs = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    if (tabs.length) return tabs[0];
    const all = await browser.tabs.query({ active: true });
    return all[0] || null;
  }

  // -----------------------------------------------------------------------
  // MRU stack + HUD cycling
  // -----------------------------------------------------------------------

  const mruStacks = new Map(); // windowId -> [tabId, ...] most recent first
  let mruSession = null;

  function stackFor(windowId) {
    if (!mruStacks.has(windowId)) mruStacks.set(windowId, []);
    return mruStacks.get(windowId);
  }

  function noteActivated(tabId, windowId) {
    const list = stackFor(windowId);
    const idx = list.indexOf(tabId);
    if (idx >= 0) list.splice(idx, 1);
    list.unshift(tabId);
  }

  async function getMRUTabs(windowId) {
    const tabs = await browser.tabs.query({ windowId });
    const byId = new Map(tabs.map((t) => [t.id, t]));
    const list = stackFor(windowId).filter((id) => byId.has(id));
    const missing = tabs
      .filter((t) => !list.includes(t.id))
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    for (const tab of missing) list.push(tab.id);
    mruStacks.set(windowId, list);
    return list.map((id) => byId.get(id)).filter(Boolean);
  }

  function minimalTab(tab) {
    return {
      id: tab.id,
      windowId: tab.windowId,
      index: tab.index,
      title: tab.title || "",
      url: tab.url || "",
      favIconUrl: tab.favIconUrl || "",
      active: !!tab.active,
      pinned: !!tab.pinned,
      audible: !!tab.audible,
      muted: !!(tab.mutedInfo && tab.mutedInfo.muted),
      openerTabId: tab.openerTabId,
      cookieStoreId: tab.cookieStoreId || "firefox-default",
      status: tab.status || "complete",
    };
  }

  browser.tabs.onActivated.addListener(({ tabId, windowId }) => {
    noteActivated(tabId, windowId);
    if (mruSession) {
      // A manual switch (or our own commit) ends the HUD session.
      const session = mruSession;
      mruSession = null;
      deliverOverlay(session.hudTabId, { type: "overlay", action: "mru-hide" });
    }
  });
  browser.tabs.onRemoved.addListener((tabId) => {
    for (const list of mruStacks.values()) {
      const idx = list.indexOf(tabId);
      if (idx >= 0) list.splice(idx, 1);
    }
    if (mruSession && mruSession.hudTabId === tabId) mruSession = null;
  });
  browser.tabs.onDetached.addListener((tabId) => {
    for (const list of mruStacks.values()) {
      const idx = list.indexOf(tabId);
      if (idx >= 0) list.splice(idx, 1);
    }
  });
  browser.windows.onRemoved.addListener((windowId) => mruStacks.delete(windowId));

  async function sendMruHud() {
    if (!mruSession) return;
    const items = mruSession.items.map((t) => ({
      id: t.id,
      windowId: t.windowId,
      title: t.title,
      url: t.url,
      favIconUrl: t.favIconUrl,
      pinned: t.pinned,
    }));
    const message = {
      type: "overlay",
      action: "mru",
      payload: { items, selected: mruSession.selected, windowId: mruSession.windowId },
    };
    await deliverOverlayWithSidebarFallback(mruSession.hudTabId, message);
  }

  async function mruStep(dir) {
    const active = await getActiveTab();
    if (!active) return { ok: false, error: "no active tab" };
    const windowId = active.windowId;
    if (!mruSession || mruSession.windowId !== windowId) {
      const tabs = await getMRUTabs(windowId);
      if (tabs.length <= 1) {
        return { ok: true, empty: true };
      }
      // The active tab always leads the list.
      const ordered = tabs.slice().sort((a, b) => Number(b.active) - Number(a.active));
      mruSession = {
        windowId,
        hudTabId: active.id,
        originalTabId: active.id,
        items: ordered.map(minimalTab),
        selected: dir < 0 ? ordered.length - 1 : 1,
      };
    } else {
      const len = mruSession.items.length;
      mruSession.selected = (mruSession.selected + (dir < 0 ? -1 : 1) + len) % len;
    }
    await sendMruHud();
    return { ok: true };
  }

  async function mruCommit() {
    if (!mruSession) return { ok: false, error: "no MRU session" };
    const session = mruSession;
    mruSession = null;
    const target = session.items[session.selected] || session.items[0];
    await deliverOverlay(session.hudTabId, { type: "overlay", action: "mru-hide" });
    if (target) {
      try {
        await browser.tabs.update(target.id, { active: true });
        await browser.windows.update(session.windowId, { focused: true });
      } catch (_e) {}
    }
    return { ok: true };
  }

  async function mruCancel() {
    if (!mruSession) return { ok: true };
    const session = mruSession;
    mruSession = null;
    await deliverOverlay(session.hudTabId, { type: "overlay", action: "mru-hide" });
    return { ok: true };
  }

  async function mruCommitTo(tabId) {
    if (!mruSession) return { ok: false };
    const session = mruSession;
    mruSession = null;
    await deliverOverlay(session.hudTabId, { type: "overlay", action: "mru-hide" });
    try {
      await browser.tabs.update(tabId, { active: true });
      await browser.windows.update(session.windowId, { focused: true });
    } catch (_e) {}
    return { ok: true };
  }

  // -----------------------------------------------------------------------
  // Palette data + actions
  // -----------------------------------------------------------------------

  function flattenBookmarks(nodes, folder, out) {
    for (const node of nodes || []) {
      if (node.url) {
        if (/^(https?|file):/i.test(node.url)) {
          out.push({ title: node.title || node.url, url: node.url, folder });
        }
      } else if (node.children) {
        flattenBookmarks(node.children, folder ? folder + "/" + (node.title || "") : node.title || "", out);
      }
    }
  }

  async function getPaletteData() {
    const payload = await getState(true);
    const win = await browser.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
    const allTabs = await browser.tabs.query({}).catch(() => []);
    const recentTabs = win ? await getMRUTabs(win.id).catch(() => []) : [];
    let bookmarks = [];
    try {
      const tree = await browser.bookmarks.getTree();
      flattenBookmarks(tree, "", bookmarks);
    } catch (_e) {}
    let history = [];
    try {
      history = await browser.history.search({ text: "", maxResults: 180, startTime: 0 });
      history.sort((a, b) => (b.lastVisitTime || 0) - (a.lastVisitTime || 0));
    } catch (_e) {}
    let closed = [];
    try {
      const raw = await browser.sessions.getRecentlyClosed({ maxResults: 12 });
      for (const entry of raw) {
        if (entry.tab) {
          closed.push({
            kind: "tab",
            sessionId: entry.tab.sessionId,
            title: entry.tab.title || entry.tab.url || "Closed tab",
            url: entry.tab.url || "",
          });
        } else if (entry.window) {
          const first = (entry.window.tabs && entry.window.tabs[0]) || {};
          closed.push({
            kind: "window",
            sessionId: entry.window.sessionId,
            title: entry.window.title || first.title || "Closed window",
            url: first.url || "",
          });
        }
      }
    } catch (_e) {}
    return {
      ok: true,
      payload,
      tabs: allTabs.map(minimalTab),
      recentTabs: recentTabs.map(minimalTab),
      bookmarks: bookmarks.slice(0, 250),
      history: history.map((h) => ({ title: h.title || h.url, url: h.url, lastVisitTime: h.lastVisitTime })),
      closed,
      themes: payload.themes || [],
      keymap: self.NIXFOX_KEYMAP || [],
    };
  }

  function normaliseUrl(url) {
    const text = String(url || "").trim();
    if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return text;
    if (/^localhost(:\d+)?(\/|$)/i.test(text) || /^[\w-]+(\.[\w-]+)+/.test(text)) return "https://" + text;
    return "https://duckduckgo.com/?q=" + encodeURIComponent(text);
  }

  async function runCommand(id) {
    const active = await getActiveTab();
    switch (id) {
      case "new-tab":
        await browser.tabs.create({});
        return { ok: true };
      case "new-window":
        await browser.windows.create({});
        return { ok: true };
      case "close-tab":
        if (active) await browser.tabs.remove(active.id);
        return { ok: true };
      case "duplicate-tab":
        if (active) {
          if (browser.tabs.duplicate) {
            try { await browser.tabs.duplicate(active.id); return { ok: true }; } catch (_e) {}
          }
          await browser.tabs.create({ url: active.url, active: true });
        }
        return { ok: true };
      case "reload":
        if (active) await browser.tabs.reload(active.id);
        return { ok: true };
      case "terminal-tab": {
        const tab = await browser.tabs.create({
          url: browser.runtime.getURL("terminal/terminal.html"),
          active: true,
        });
        return { ok: true, tabId: tab.id, notice: "NIXFOX terminal opened" };
      }
      case "terminal-external": {
        const res = await nativeCall({ cmd: "openTerminal", app: "terminal" });
        return Object.assign({}, res || { ok: false, error: "terminal launch failed" }, {
          notice: res && res.ok ? "External terminal launched" : (res && res.error) || "terminal launch failed",
        });
      }
      case "terminal-ghostty": {
        const res = await nativeCall({ cmd: "openTerminal", app: "ghostty" });
        return Object.assign({}, res || { ok: false, error: "Ghostty launch failed" }, {
          notice: res && res.ok ? "Ghostty launched" : (res && res.error) || "Ghostty launch failed",
        });
      }
      case "toggle-sidebar": {
        const res = await nativeCall({ cmd: "chromeAction", action: "toggle-sidebar" });
        return res && res.ok ? { ok: true } : (res || { ok: false, error: "chrome action failed" });
      }
      case "mru-cycle":
        return await mruStep(1);
      case "toggle-overlay": {
        const res = await mutate({ cmd: "toggle", knob: "overlay" });
        return Object.assign({}, res, {
          notice: res.ok
            ? "Page overlay " + (res.state.knobs.overlay ? "on" : "off") + " — live"
            : res.error,
        });
      }
      case "toggle-flicker": {
        const res = await mutate({ cmd: "toggle", knob: "flicker" });
        return Object.assign({}, res, {
          notice: res.ok
            ? "Flicker " + (res.state.knobs.flicker ? "on" : "off") + " — live"
            : res.error,
        });
      }
      case "toggle-curvature": {
        const res = await mutate({ cmd: "toggle", knob: "curvature" });
        return Object.assign({}, res, {
          notice: res.ok
            ? "Curvature " + (res.state.knobs.curvature ? "on" : "off") + " — live"
            : res.error,
        });
      }
      case "toggle-bezel": {
        const res = await mutate({ cmd: "toggle", knob: "bezel" });
        return Object.assign({}, res, {
          notice: res.ok
            ? "Rounded bezel " + (res.state.knobs.bezel ? "on" : "off") + " — live"
            : res.error,
        });
      }
      case "toggle-transparency": {
        const res = await mutate({ cmd: "toggle", knob: "transparency" });
        const on = res.ok && res.state.knobs.transparency;
        return Object.assign({}, res, {
          notice: res.ok ? "Window transparency " + (on ? "on" : "off") + " — live" : res.error,
        });
      }
      case "toggle-power-on": {
        const res = await mutate({ cmd: "toggle", knob: "power_on" });
        return Object.assign({}, res, {
          notice: res.ok
            ? "Start-page power-on " + (res.state.knobs.power_on ? "on" : "off")
            : res.error,
        });
      }
      case "preset-dim":
      case "preset-standard":
      case "preset-overdrive": {
        const preset = id.replace("preset-", "");
        const res = await mutate({ cmd: "preset", preset });
        return Object.assign({}, res, {
          notice: res.ok ? "CRT preset set to " + preset + " — live" : res.error,
        });
      }
      case "reset-crt": {
        const res = await mutate({ cmd: "reset" });
        return Object.assign({}, res, {
          notice: res.ok ? "Theme + CRT knobs reset to build-time defaults — live" : res.error,
        });
      }
      default:
        return { ok: false, error: "unknown command: " + id };
    }
  }

  async function runPaletteAction(action) {
    if (!action || typeof action !== "object") return { ok: false, error: "bad action" };
    switch (action.type) {
      case "activate-tab": {
        if (action.tabId == null) return { ok: false, error: "missing tab id" };
        try {
          await browser.tabs.update(action.tabId, { active: true });
          const tab = await browser.tabs.get(action.tabId);
          await browser.windows.update(tab.windowId, { focused: true });
        } catch (err) {
          return { ok: false, error: String(err) };
        }
        return { ok: true };
      }
      case "search":
        await browser.tabs.create({ url: "https://duckduckgo.com/?q=" + encodeURIComponent(action.query || "") });
        return { ok: true };
      case "open-url":
        await browser.tabs.create({ url: normaliseUrl(action.url) });
        return { ok: true };
      case "restore": {
        if (!action.sessionId) {
          try { await browser.sessions.restore(); return { ok: true }; } catch (err) { return { ok: false, error: String(err) }; }
        }
        try { await browser.sessions.restore(action.sessionId); return { ok: true }; } catch (err) {
          try { await browser.sessions.restore(); return { ok: true }; } catch (err2) { return { ok: false, error: String(err2) }; }
        }
      }
      case "command":
        return await runCommand(action.id);
      case "set-theme": {
        const res = await mutate({ cmd: "setTheme", theme: action.theme });
        const label = res && res.theme ? res.theme.label || res.theme.name : action.theme;
        return Object.assign({}, res, {
          ok: !!(res && res.ok),
          notice: res && res.ok
            ? "Theme set to " + label + " — live"
            : (res && res.error) || "theme switch failed",
        });
      }
      case "noop":
        return { ok: true, message: action.notice || action.message || "" };
      default:
        return { ok: false, error: "unknown palette action: " + action.type };
    }
  }

  // -----------------------------------------------------------------------
  // Messaging: internal (extension pages/content) and external (Tridactyl)
  // -----------------------------------------------------------------------

  async function togglePaletteOnActiveTab() {
    const active = await getActiveTab();
    if (!active) return { ok: false, error: "no active tab" };
    const delivered = await deliverOverlay(active.id, { type: "overlay", action: "palette" });
    if (!delivered) {
      // Privileged pages (about:, addons.mozilla.org, etc.) can't host content
      // scripts; open the standalone palette page in a new tab instead.
      const activePort = pagePorts.get(active.id);
      if (!activePort) {
        await browser.tabs.create({ url: browser.runtime.getURL("palette/palette.html") });
      }
    }
    return { ok: true };
  }

  async function handleInternal(message) {
    if (!message || typeof message !== "object") return undefined;
    switch (message.type) {
      case "getState":
        return await getState(true);
      case "setTransparency": {
        const enabled = !!message.enabled;
        const level = Math.max(0, Math.min(100, Number(message.level) || 0));
        const onRes = await nativeCall({ cmd: "setKnob", knob: "transparency", value: enabled });
        if (!onRes || !onRes.ok) return onRes || { ok: false, error: "native host failed" };
        const res = await nativeCall({ cmd: "setKnob", knob: "transparency_level", value: level });
        if (res && res.ok) broadcastState(res);
        return res || { ok: false, error: "native host failed" };
      }
      case "getSysinfo": {
        const res = await nativeCall({ cmd: "sysinfo" });
        return res && res.ok ? res : { ok: false, error: (res && res.error) || "sysinfo failed" };
      }
      case "paletteData":
        return await getPaletteData();
      case "runPaletteAction":
        return await runPaletteAction(message.action);
      case "runCommand":
        return await runCommand(message.id);
      case "mruStep":
        return await mruStep(message.dir || 1);
      case "mruCommit":
        return await mruCommit();
      case "mruCancel":
        return await mruCancel();
      case "mruCommitTo":
        return await mruCommitTo(message.tabId);
      case "toggleSidebar":
        return await toggleSidebarSmart();
      case "focusSidebar":
        return await focusSidebarSmart();
      case "focusContent":
        return await focusContentSmart();
      case "sidebarFocus":
        sidebarFocused = !!message.focused;
        return { ok: true };
      case "openPalette":
        return togglePaletteOnActiveTab();
      case "getMRU": {
        const active = await getActiveTab();
        if (!active) return { ok: false, error: "no active tab" };
        const tabs = await getMRUTabs(active.windowId);
        return { ok: true, tabs: tabs.map(minimalTab) };
      }
      default:
        return undefined;
    }
  }

  browser.runtime.onMessage.addListener((message, _sender) => handleInternal(message));

  browser.runtime.onMessageExternal.addListener(async (message, _sender) => {
    if (!message || typeof message !== "object") return { ok: false };
    const cmd = message.cmd || message.type;
    switch (cmd) {
      case "palette":
        return togglePaletteOnActiveTab();
      case "glass": {
        const active = await getActiveTab();
        if (!active) return { ok: false, error: "no active tab" };
        const delivered = await deliverOverlay(active.id, { type: "overlay", action: "glass" });
        return { ok: delivered };
      }
      case "escape": {
        if (mruSession) return mruCancel();
        const active = await getActiveTab();
        if (!active) return { ok: true };
        await deliverOverlay(active.id, { type: "overlay", action: "escape" });
        return { ok: true };
      }
      case "mru":
        return mruStep(message.dir || 1);
      case "mruCommit":
        return mruCommit();
      case "mruCancel":
        return mruCancel();
      case "sidebar":
        return await toggleSidebarSmart();
      case "terminal": {
        const tab = await browser.tabs.create({
          url: browser.runtime.getURL("terminal/terminal.html"),
          active: true,
        });
        return { ok: true, tabId: tab.id };
      }
      case "terminalExternal": {
        const res = await nativeCall({
          cmd: "openTerminal",
          app: message.app || "terminal",
        });
        return res || { ok: false, error: "terminal launch failed" };
      }
      case "focus": {
        if (message.target === "sidebar") return await focusSidebarSmart();
        return await focusContentSmart();
      }
      case "state":
        return getState(true);
      case "sysinfo":
        return nativeCall({ cmd: "sysinfo" });
      default:
        return Promise.resolve({ ok: false, error: "unknown cmd: " + cmd });
    }
  });

  browser.browserAction.onClicked.addListener(() => {
    togglePaletteOnActiveTab();
  });

  if (browser.commands && browser.commands.onCommand) {
    browser.commands.onCommand.addListener((command) => {
      if (command === "open-palette") togglePaletteOnActiveTab();
      else if (command === "cycle-recent") mruStep(1);
    });
  }

  // First-run cleanup: Tridactyl and SponsorBlock open onboarding tabs when
  // they are first installed into the fresh NIXFOX profile. Close them once so
  // the browser lands on the NIXFOX start page instead of an add-on help tab.
  async function cleanupFirstRunTabs() {
    try {
      const data = await browser.storage.local.get({ nixfoxFirstRunClean: false });
      if (data.nixfoxFirstRunClean) return;
      let elapsed = 0;
      const poll = setInterval(async () => {
        elapsed += 500;
        try {
          const tabs = await browser.tabs.query({ windowType: "normal" }).catch(() => []);
          let startTab = null;
          let closed = false;
          for (const tab of tabs) {
            const url = tab.url || "";
            if (url.includes("/start/start.html")) startTab = tab;
            if (
              url.startsWith("moz-extension://") &&
              (url.includes("/static/clippy/1-tutor.html") || url.includes("/help/index.html"))
            ) {
              await browser.tabs.remove(tab.id).catch(() => {});
              closed = true;
            }
          }
          if (closed) {
            const still = await browser.tabs.query({ windowType: "normal" }).catch(() => []);
            const freshStart = still.find((t) => (t.url || "").includes("/start/start.html")) || startTab;
            if (freshStart) await browser.tabs.update(freshStart.id, { active: true }).catch(() => {});
          }
          if (elapsed >= 6000) {
            clearInterval(poll);
            await browser.storage.local.set({ nixfoxFirstRunClean: true }).catch(() => {});
          }
        } catch (_e) {
          // keep polling until the window elapses
        }
      }, 500);
    } catch (_e) {}
  }

  // On a brand-new profile the very first window can be created before
  // Firefox has registered the extension's chrome_url_overrides.newtab, so it
  // sits on about:newtab. Redirect any such stragglers to the NIXFOX start
  // page for a few seconds after startup. No-op on later launches.
  async function fixStartupNewTab() {
    let tries = 0;
    const poll = setInterval(async () => {
      tries += 1;
      try {
        const tabs = await browser.tabs.query({ windowType: "normal" }).catch(() => []);
        for (const tab of tabs) {
          if (tab.url === "about:newtab") {
            await browser.tabs
              .update(tab.id, { url: browser.runtime.getURL("start/start.html") })
              .catch(() => {});
          }
        }
      } catch (_e) {}
      if (tries >= 15) clearInterval(poll);
    }, 300);
  }

  // Poll the runtime state file via the native host so theme/knob changes made
  // from the fish CLI (`firefox-set-theme`, `firefox-crt`) propagate to every
  // open extension surface live, even when the change didn't come from the
  // command palette.
  let lastStateSignature = "";
  function stateSignature(payload) {
    if (!payload || !payload.ok) return "";
    return JSON.stringify([payload.state && payload.state.theme, payload.state && payload.state.knobs]);
  }
  lastStateSignature = stateSignature(cached);
  setInterval(async () => {
    try {
      const res = await nativeCall({ cmd: "getState" });
      if (!res || !res.ok) return;
      const sig = stateSignature(res);
      if (sig && sig !== lastStateSignature) {
        lastStateSignature = sig;
        broadcastState(res);
      }
    } catch (_e) {}
  }, 1000);

  // Warm the state cache on startup. The sidebar itself opens on first install
  // via `sidebar_action.open_at_install` and is then restored by Firefox's
  // session state; `gB`/Space-e/palette toggles it afterwards.
  getState(true).catch(() => {});
  cleanupFirstRunTabs();
  fixStartupNewTab();
})();
