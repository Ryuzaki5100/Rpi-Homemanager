/* NIXFOX background: native-host bridge, state broadcast, MRU stack, native
 * Vim command backend and the palette data/action backend.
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
        if (message && message.type === "stateChanged" && message._id == null) {
          // Unsolicited push: the CLI changed state.json/override.css/preview.
          onNativeStateChanged();
          return;
        }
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
      // Ask the host to push CLI-originated state changes to this port only.
      nativePort.postMessage({ cmd: "watch" });
    } catch (err) {
      nativePort = null;
    }
    return nativePort;
  }

  function nativeCall(command, timeoutMs) {
    const port = connectNative();
    if (!port) return Promise.resolve({ ok: false, error: "native host unavailable" });
    const id = ++nativeSeq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (nativePending.has(id)) {
          nativePending.delete(id);
          resolve({ ok: false, error: "native host timeout" });
        }
      }, timeoutMs || 5000);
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

  const STATE_CACHE_KEY = "nixfoxStateCache";

  function persistCache(payload) {
    if (!payload || !payload.ok || !payload.state || !payload.theme) return;
    try {
      const data = {
        ok: true,
        state: payload.state,
        theme: payload.theme,
        themes: payload.themes || [],
        defaults: payload.defaults || null,
      };
      self.localStorage.setItem(STATE_CACHE_KEY, JSON.stringify(data));
    } catch (_e) {}
  }

  async function getState(fresh) {
    if (!fresh && cached && cached._fresh) return cached;
    const res = await nativeCall({ cmd: "getState" });
    if (res && res.ok) {
      cached = Object.assign({}, res, { _fresh: true });
      persistCache(cached);
    } else if (!cached) {
      cached = Nixfox.fallbackPayload ? Nixfox.fallbackPayload() : { ok: true };
    }
    return cached;
  }

  function broadcastState(payload) {
    if (payload && payload.ok) {
      cached = Object.assign({}, payload, { _fresh: true });
      persistCache(cached);
    }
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

  async function mutate(command, opts) {
    const res = await nativeCall(command);
    if (res && res.ok) {
      broadcastState(res);
      pushChromeCss();
      if (!(opts && opts.noPersist)) persistFromMutation(command, res);
      return res;
    }
    return res || { ok: false, error: "native host failed" };
  }

  // Committed GUI changes also land in dotfiles (settings.json) through the same
  // settingsSet path as the settings page. Debounced per id; pinned or failing
  // saves never break the live change (one toast per session on error).
  const persistTimers = new Map();
  let persistToastShown = false;

  function schedulePersist(id, value) {
    if (!(self.NixfoxSettingsSchema && self.NixfoxSettingsSchema.byId[id])) return;
    clearTimeout(persistTimers.get(id));
    persistTimers.set(id, setTimeout(async () => {
      persistTimers.delete(id);
      try {
        if (isPinned(id)) return;
        const r = await persistSetting(id, value);
        if (r && r.saveError && !persistToastShown) {
          persistToastShown = true;
          const tab = await getActiveTab();
          if (tab && tab.id != null) {
            browser.tabs.sendMessage(tab.id, { type: "nfToast", toast: { text: "Could not save to dotfiles: " + r.saveError, error: true } }).catch(() => {});
          }
        }
      } catch (_) {}
    }, 600));
  }

  function persistFromMutation(command, res) {
    const st = res && res.state;
    if (!st || !command) return;
    const knobs = st.knobs || {};
    if (command.cmd === "setKnob" || command.cmd === "toggle") {
      if (command.knob in knobs) schedulePersist("knobs." + command.knob, knobs[command.knob]);
    } else if (command.cmd === "preset") {
      if (knobs.preset !== undefined) schedulePersist("knobs.preset", knobs.preset);
    } else if (command.cmd === "setTheme") {
      if (st.theme) schedulePersist("theme", st.theme);
    }
  }

  // -----------------------------------------------------------------------
  // Privileged chrome bridge (browser.nixfox experiment API)
  // -----------------------------------------------------------------------

  const PREVIEW_TTL_MS = 6000;
  let previewTimer = null;
  const pushedCss = { theme: undefined, preview: undefined };

  async function onNativeStateChanged() {
    const res = await nativeCall({ cmd: "getState" });
    if (res && res.ok) broadcastState(res);
    pushChromeCss();
  }

  async function chromeCall(name, ...args) {
    try {
      if (!browser.nixfox || typeof browser.nixfox[name] !== "function") {
        return { ok: false, error: "browser.nixfox unavailable" };
      }
      const res = await browser.nixfox[name](...args);
      return res && typeof res === "object" ? res : { ok: true };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  }

  const FONT_FAMILY_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,59}$/;
  function readFontVars(flat) {
    const out = {};
    const f = flat && flat["nixfox.font.family"];
    const w = flat && flat["nixfox.font.weight"];
    if (typeof f === "string" && FONT_FAMILY_RE.test(f)) out["--nf-font-family"] = JSON.stringify(f) + ', "JetBrainsMono Nerd Font", ui-monospace, monospace';
    if (Number.isInteger(w) && w >= 100 && w <= 900) out["--nf-font-weight"] = String(w);
    return out;
  }

  // Push the combined default+override theme CSS (and live preview CSS) into
  // every chrome window through the experiment API.
  async function pushChromeCss() {
    const res = await nativeCall({ cmd: "chromeCss" });
    if (!res || !res.ok) return;
    const fv = readFontVars(await storedSettings().catch(() => ({})));
    if (res.theme && Object.keys(fv).length) {
      res.theme += "\n:root{" + Object.entries(fv).map(([k, v]) => k + ":" + v + ";").join("") + "}\n";
    }
    for (const slot of ["theme", "preview"]) {
      const css = res[slot] || null;
      if (pushedCss[slot] === css) continue;
      const r = await chromeCall("setChromeCss", slot, css);
      if (r && r.ok) pushedCss[slot] = css;
    }
    clearTimeout(previewTimer);
    previewTimer = null;
    if (res.preview) {
      previewTimer = setTimeout(() => {
        previewTimer = null;
        pushedCss.preview = null;
        chromeCall("setChromeCss", "preview", null);
      }, PREVIEW_TTL_MS);
    }
  }

  // -----------------------------------------------------------------------
  // Extension page ports
  // -----------------------------------------------------------------------

  const pagePorts = new Map(); // tabId -> port (start page / standalone palette page)
  const sidebarPorts = new Set();
  let sidebarFocused = false;

  function focusSidebarTree() {
    for (const port of sidebarPorts) {
      try { port.postMessage({ type: "focus-tree" }); } catch (_e) {}
    }
  }

  // Show the sidebar and move focus into it (wired to <leader>h).
  async function focusSidebarSmart() {
    const res = await chromeCall("sidebar", "show", true);
    sidebarFocused = true;
    focusSidebarTree();
    return res;
  }

  async function focusContentSmart() {
    sidebarFocused = false;
    return await chromeCall("focus", "content");
  }

  // <leader>e: toggle the sidebar without moving focus.
  async function toggleSidebarSmart() {
    const res = await chromeCall("sidebar", "toggle");
    if (res && res.ok && !res.open) sidebarFocused = false;
    return res;
  }

  if (browser.nixfox && browser.nixfox.onChromeKey) {
    browser.nixfox.onChromeKey.addListener((info) => {
      if (info && info.command) {
        self.__nfLastKeyCommand = info.command;
        (self.__nfKeyLog = self.__nfKeyLog || []).push(info.command);
        runCommand(info.command).catch(() => {});
        return;
      }
      if (info && !info.target && !info.shift && !info.ctrl) {
        const dir = { KeyL: "right", KeyJ: "down" }[info.code];
        if (dir) focusGhosttyAtEdge(dir).catch(() => {});
      }
      if (info && info.target === "sidebar") {
        sidebarFocused = true;
        focusSidebarTree();
      } else if (info && info.target) {
        sidebarFocused = false;
      }
    });
  }

  // -----------------------------------------------------------------------
  // Hint frame relay: the parent frame names child frames by frameId (from
  // browser.runtime.getFrameId); all hint data travels over extension
  // messaging only (never window.postMessage).
  // -----------------------------------------------------------------------

  let chromeHintsTab = null;

  browser.tabs.onRemoved.addListener((tabId) => {
    if (chromeHintsTab === tabId) chromeHintsTab = null;
  });

  // The frame must be a direct child of the asking frame, same tab.
  async function nfhResolve(sender, frameId) {
    if (!sender || !sender.tab || !Number.isInteger(frameId) || frameId <= 0) return null;
    try {
      const f = await browser.webNavigation.getFrame({ tabId: sender.tab.id, frameId });
      if (!f || f.parentFrameId !== sender.frameId) return null;
    } catch (_e) {
      return null;
    }
    return { tabId: sender.tab.id, frameId };
  }

  function nfhRace(promise, ms, fallback) {
    return Promise.race([
      promise.catch(() => fallback),
      new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
    ]);
  }

  // Clipboard writes happen here so the text never enters a page document.
  async function copyTextBackground(message, sender) {
    const text = message && typeof message.text === "string" ? message.text : "";
    if (!sender || !sender.tab || !text || text.length > 8192) return { ok: false };
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true };
    } catch (_e) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return { ok };
    } catch (_e) {
      return { ok: false };
    }
  }

  async function nfhCollect(message, sender) {
    const ids = Array.isArray(message.frameIds) ? message.frameIds.slice(0, 32) : [];
    const opts = message.opts && typeof message.opts === "object" ? { inputs: !!message.opts.inputs } : null;
    const replies = await Promise.all(
      ids.map(async (id) => {
        const ent = await nfhResolve(sender, id);
        if (!ent) return [];
        return nfhRace(
          browser.tabs.sendMessage(ent.tabId, { type: "nfhCollect", opts }, { frameId: ent.frameId }),
          700,
          []
        );
      })
    );
    return { ok: true, replies };
  }

  async function nfhAct(message, sender) {
    const ent = await nfhResolve(sender, message.frameId);
    if (!ent) return { error: "no such frame" };
    return nfhRace(
      browser.tabs.sendMessage(
        ent.tabId,
        { type: "nfhAct", k: message.k, mode: message.mode },
        { frameId: ent.frameId }
      ),
      1500,
      { error: "timeout" }
    );
  }

  if (browser.nixfox && browser.nixfox.onChromeHintsEnd) {
    browser.nixfox.onChromeHintsEnd.addListener(() => {
      const id = chromeHintsTab;
      chromeHintsTab = null;
      if (id != null) browser.tabs.sendMessage(id, { type: "nfhChromeHintsEnd" }).catch(() => {});
    });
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
          getState(false).then((payload) => { try { port.postMessage({ type: "state", payload }); } catch (_e) {} });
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
    const [payload, themesRes] = await Promise.all([
      getState(true),
      nativeCall({ cmd: "getThemes" }).catch(() => null),
    ]);
    const paletteThemes =
      themesRes && themesRes.ok && Array.isArray(themesRes.themes)
        ? themesRes.themes
        : payload.themes || [];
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
      themes: paletteThemes,
      keymap: self.NIXFOX_KEYMAP || [],
    };
  }

  function normaliseUrl(url) {
    const text = String(url || "").trim();
    if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return text;
    if (/^localhost(:\d+)?(\/|$)/i.test(text) || /^[\w-]+(\.[\w-]+)+/.test(text)) return "https://" + text;
    return "https://duckduckgo.com/?q=" + encodeURIComponent(text);
  }

  // -----------------------------------------------------------------------
  // Tiling (tmux-style panes; engine lives in the browser.nixfox experiment)
  // -----------------------------------------------------------------------
  function tilePaneUrl(raw) {
    const text = String(raw || "").trim();
    const low = text.toLowerCase();
    if (!text || low === "start" || low === "newtab" || low === "new-tab" || low === "home") {
      return browser.runtime.getURL("start/start.html");
    }
    if (low === "terminal" || low === "term" || low === "terminal-tab") {
      return browser.runtime.getURL("terminal/terminal.html");
    }
    return normaliseUrl(text);
  }

  const TILE_ACTIONS = {
    split: "tileSplit", close: "tileClose", focus: "tileFocus", resize: "tileResize",
    move: "tileMove", cycle: "tileCycle", zoom: "tileZoom", equalize: "tileEqualize", only: "tileOnly",
    getLayout: "tileGetLayout", saveLayout: "tileSaveLayout", loadLayout: "tileLoadLayout",
  };

  async function runTile(action, args) {
    const fn = TILE_ACTIONS[action];
    if (!fn) return { ok: false, error: "unknown tile action" };
    const res = await chromeCall(fn, ...(args || []));
    if (res && res.ok === false) return { ok: false, error: res.error || "tiling failed" };
    return res || { ok: false, error: "tiling unavailable" };
  }

  async function runSplitCommand(orientation, arg) {
    // vim semantics: :vsplit = side by side, :split = stacked
    const res = await runTile("split", [orientation === "vertical" ? "right" : "down", tilePaneUrl(arg)]);
    return res.ok ? { ok: true, notice: "Pane added (" + res.panes + ")" } : res;
  }

  // Firefox's own 2-tab split view (used by the xterm terminal toggles).
  async function runFxSplitCommand(orientation, arg) {
    const active = await getActiveTab();
    if (!active) return { ok: false, error: "no active tab" };
    if (active.pinned) return { ok: false, error: "unpin the tab before splitting" };
    const windowId = active.windowId;
    const raw = String(arg || "").trim();
    let target = null;
    let focus = "a";
    if (raw) {
      const low = raw.toLowerCase();
      let url = null;
      if (low === "terminal" || low === "term" || low === "terminal-tab") {
        url = browser.runtime.getURL("terminal/terminal.html");
      } else if (low === "start" || low === "newtab" || low === "new-tab" || low === "home") {
        url = browser.runtime.getURL("start/start.html");
      } else {
        url = normaliseUrl(raw);
      }
      target = await browser.tabs.create({ windowId, url, active: true });
      focus = "b";
    } else {
      const tabs = (await browser.tabs.query({ windowId })).slice().sort((a, b) => a.index - b.index);
      const pos = tabs.findIndex((t) => t.id === active.id);
      const candidates = [];
      if (pos >= 0) {
        if (tabs[pos + 1]) candidates.push(tabs[pos + 1]);
        if (tabs[pos - 1]) candidates.push(tabs[pos - 1]);
      }
      for (const tab of candidates) {
        if (!tab.pinned && tab.id !== active.id) {
          target = tab;
          break;
        }
      }
      if (!target) {
        target = tabs.find((t) => t.id !== active.id && !t.pinned) || null;
      }
      if (!target) {
        target = await browser.tabs.create({
          windowId,
          url: browser.runtime.getURL("start/start.html"),
          active: true,
        });
        focus = "b";
      } else {
        focus = "a";
      }
    }
    const all = (await browser.tabs.query({ windowId })).slice().sort((a, b) => a.index - b.index);
    const indexA = all.findIndex((t) => t.id === active.id);
    const indexB = all.findIndex((t) => t.id === target.id);
    if (indexA < 0 || indexB < 0) return { ok: false, error: "split tabs not found" };
    const res = await chromeCall("splitView", indexA, indexB, orientation, focus);
    if (!res || !res.ok) return { ok: false, error: (res && res.error) || "split view failed" };
    const label = orientation === "vertical" ? "vertical (top/bottom)" : "horizontal (side by side)";
    return { ok: true, notice: "Split view " + label, tabId: target.id };
  }

  // -----------------------------------------------------------------------
  // Terminal toggles (Alt+x float / Alt+b bottom / Alt+s side / Space t).
  // Backend "ghostty": tile NIXFOX + Ghostty (nvim) via the nixfox-tile helper.
  // Backend "xterm": the in-browser terminal in a split (side = side by side,
  // bottom = top/bottom). Float always uses a centered in-browser popup window
  // (same on both backends: instant, no Accessibility needed).
  // Config: window.NIXFOX_TERMINAL (baked by Nix: nixfox.terminal.*), overridden
  // by browser.storage.local "nixfoxTerminal" (tests / runtime tweaks).
  // -----------------------------------------------------------------------

  const TERM_DEFAULTS = { backend: "ghostty", position: "side", ratio: 0.4, command: "nvim" };
  const termState = { tileSide: null, splitTabId: null, floatWinId: null, last: null };
  self.__nfTermState = termState;

  async function termCfg() {
    const cfg = Object.assign({}, TERM_DEFAULTS, self.NIXFOX_TERMINAL || {});
    try {
      const got = await browser.storage.local.get("nixfoxTerminal");
      if (got && got.nixfoxTerminal && typeof got.nixfoxTerminal === "object") {
        Object.assign(cfg, got.nixfoxTerminal);
      }
    } catch (_e) {}
    return cfg;
  }

  function tileFailure(res, what) {
    const hint = res && res.hint;
    const err = (res && res.error) || what + " failed";
    return { ok: false, error: err, notice: hint ? err + ": " + hint : err };
  }

  // Tile calls go through here so tests can swap the native host out.
  // Test hook: storage key `nixfoxTileFake` swaps the helper for a recording
  // stand-in (nothing is ever moved), since the browser talks to whatever
  // native host is installed.
  async function tileNative(command, timeoutMs) {
    try {
      const got = (await isTestMode()) ? await browser.storage.local.get("nixfoxTileFake") : null;
      if (got && got.nixfoxTileFake === "accessibility" && command.cmd === "tile") {
        (self.__nfTileLog = self.__nfTileLog || []).push(command);
        return { ok: false, error: "accessibility", hint: "grant Accessibility" };
      }
      if (got && got.nixfoxTileFake === true) {
        const log = (self.__nfTileLog = self.__nfTileLog || []);
        log.push(command);
        if (command.cmd === "tile") self.__nfTileFakeSide = command.side;
        if (command.cmd === "untile") self.__nfTileFakeSide = null;
        const side = self.__nfTileFakeSide || null;
        return { ok: true, tiled: !!side, sides: side ? [side] : [], side };
      }
    } catch (_e) {}
    return nativeCall(command, timeoutMs);
  }

  async function refreshTileSide() {
    const st = await tileNative({ cmd: "tileStatus" });
    termState.tileSide = st && st.ok && st.tiled ? (st.sides || [])[0] || null : null;
    return termState.tileSide;
  }

  async function toggleGhostty(side, cfg) {
    const current = await refreshTileSide();
    if (current === side) {
      const res = await tileNative({ cmd: "untile" }, 12000);
      if (!res || !res.ok) return tileFailure(res, "untile");
      termState.tileSide = null;
      return { ok: true, notice: "Ghostty untiled" };
    }
    const res = await tileNative(
      { cmd: "tile", side, ratio: cfg.ratio, command: cfg.command, app: "Ghostty" },
      15000
    );
    if (!res || !res.ok) return Object.assign(tileFailure(res, "tile"), { tileFailed: true });
    termState.tileSide = side;
    return { ok: true, notice: "Ghostty tiled " + side };
  }

  async function toggleTermSplit(orientation) {
    if (termState.splitTabId != null) {
      const id = termState.splitTabId;
      const same = termState.splitOrientation === orientation;
      termState.splitTabId = null;
      let alive = true;
      try { await browser.tabs.get(id); } catch (_e) { alive = false; }
      if (alive) {
        await browser.tabs.remove(id);
        if (same) return { ok: true, notice: "Terminal split closed" };
      }
    }
    const res = await runFxSplitCommand(orientation, "terminal");
    if (res && res.ok) {
      termState.splitTabId = res.tabId;
      termState.splitOrientation = orientation;
    }
    return res;
  }

  async function toggleTermFloat() {
    if (termState.floatWinId != null) {
      const id = termState.floatWinId;
      termState.floatWinId = null;
      let alive = true;
      try { await browser.windows.get(id); } catch (_e) { alive = false; }
      if (alive) {
        await browser.windows.remove(id);
        return { ok: true, notice: "Terminal float closed" };
      }
    }
    const cur = await browser.windows.getCurrent().catch(() => null);
    const w = cur && cur.width ? Math.round(cur.width * 0.7) : 900;
    const h = cur && cur.height ? Math.round(cur.height * 0.6) : 520;
    const win = await browser.windows.create({
      type: "popup",
      url: browser.runtime.getURL("terminal/terminal.html"),
      width: w,
      height: h,
      left: cur && cur.width ? Math.round((cur.left || 0) + (cur.width - w) / 2) : undefined,
      top: cur && cur.height ? Math.round((cur.top || 0) + (cur.height - h) / 2) : undefined,
    });
    termState.floatWinId = win.id;
    return { ok: true, notice: "Terminal float opened", windowId: win.id };
  }

  browser.windows.onRemoved.addListener((id) => {
    if (termState.floatWinId === id) termState.floatWinId = null;
  });
  browser.tabs.onRemoved.addListener((id) => {
    if (termState.splitTabId === id) termState.splitTabId = null;
  });

  // kind: "float" | "bottom" | "side" | "default"
  async function runTerminalToggle(kind) {
    const cfg = await termCfg();
    if (kind === "default") kind = cfg.position === "bottom" ? "bottom" : "side";
    let res;
    if (kind === "float") res = await toggleTermFloat();
    else if (cfg.backend === "xterm") res = await toggleTermSplit(kind === "side" ? "horizontal" : "vertical");
    else {
      const origin = await getActiveTab().catch(() => null);
      res = await toggleGhostty(kind === "side" ? "right" : "bottom", cfg);
      if (res && !res.ok && res.tileFailed) {
        // Ghostty tiling unavailable (no Accessibility / helper missing or failed):
        // open the in-browser xterm split in the same position instead.
        const needsAx = /accessib/i.test(String(res.error || ""));
        const why = needsAx ? "Ghostty tiling needs Accessibility" : "Ghostty tiling unavailable (" + (res.error || "error") + ")";
        res = await toggleTermSplit(kind === "side" ? "horizontal" : "vertical");
        if (res && res.ok) {
          const toast = { text: why + " — opened in-browser terminal", error: false };
          if (needsAx) toast.action = { id: "openAxSettings", label: "open settings" };
          res.notice = toast.text;
          if (toast.action) res.noticeAction = toast.action;
          if (origin && origin.id != null) {
            browser.tabs.sendMessage(origin.id, { type: "nfToast", toast }).catch(() => {});
          }
        }
      }
    }
    termState.last = { kind, backend: cfg.backend, ok: !!(res && res.ok) };
    return res;
  }

  setTimeout(() => refreshTileSide().catch(() => {}), 2000);

  // Alt+hjkl past the browser edge: focus the tiled Ghostty window.
  const EDGE_SIDE = { right: "right", down: "bottom" };
  async function focusGhosttyAtEdge(dir) {
    if (!termState.tileSide || EDGE_SIDE[dir] !== termState.tileSide) return;
    await tileNative({ cmd: "focusApp", app: "Ghostty" });
  }

  async function runUnsplitCommand() {
    const res = await chromeCall("unsplitView");
    if (!res || !res.ok) return { ok: false, error: (res && res.error) || "unsplit failed" };
    return { ok: true, notice: "Split view closed" };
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
      case "split-horizontal":
        return await runSplitCommand("horizontal", "");
      case "split-vertical":
        return await runSplitCommand("vertical", "");
      case "split-terminal-h":
        return await runSplitCommand("horizontal", "terminal");
      case "split-terminal-v":
        return await runSplitCommand("vertical", "terminal");
      case "unsplit-view":
        return await runUnsplitCommand();
      case "terminal-float":
        return await runTerminalToggle("float");
      case "terminal-bottom":
        return await runTerminalToggle("bottom");
      case "terminal-side":
        return await runTerminalToggle("side");
      case "terminal-default":
        return await runTerminalToggle("default");
      case "settings":
        return await openSettings();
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
        const res = await chromeCall("sidebar", "toggle");
        return res && res.ok ? { ok: true } : (res || { ok: false, error: "chrome action failed" });
      }
      case "mru-cycle":
        return await mruStep(1);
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
        await browser.tabs.create({ url: normaliseUrl(action.url), active: action.active !== false });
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

  function parseKnobValue(raw) {
    const s = String(raw == null ? "" : raw).trim();
    const low = s.toLowerCase();
    if (low === "on" || low === "true" || low === "yes") return true;
    if (low === "off" || low === "false" || low === "no") return false;
    if (s !== "" && Number.isFinite(Number(s))) return Number(s);
    return s;
  }

  function vimMutationNotice(res, fallback) {
    if (!res || !res.ok) return { ok: false, error: (res && res.error) || fallback || "command failed" };
    return { ok: true, notice: fallback || "done — live" };
  }

  async function runVimCommand(message) {
    const line = String((message && message.line) || "")
      .trim()
      .replace(/^:/, "")
      .trim();
    if (!line) return { ok: false, error: "empty command" };
    const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(line);
    const cmd = (match && match[1] ? match[1] : "").toLowerCase();
    const rest = match && match[2] ? match[2].trim() : "";
    const active = await getActiveTab();
    switch (cmd) {
      case "settings":
      case "set":
      case "options":
        return await openSettings();
      case "terminal":
      case "term":
        return await runCommand("terminal-tab");
      case "terminalapp":
      case "terminal-app":
        return await runCommand("terminal-external");
      case "ghostty":
        return await runCommand("terminal-ghostty");
      case "palette":
      case "p": {
        const res = await togglePaletteOnActiveTab();
        setTimeout(() => {
          focusContentSmart().catch(() => {});
        }, 180);
        return res;
      }
      case "sidebar":
      case "tree":
        return await toggleSidebarSmart();
      case "glass": {
        if (!active) return { ok: false, error: "no active tab" };
        const delivered = await deliverOverlay(active.id, { type: "overlay", action: "glass" });
        return delivered ? { ok: true } : { ok: false, error: "no NIXFOX surface on this tab" };
      }
      case "colorscheme":
      case "color":
      case "colorscheme-picker":
      case "theme-picker": {
        if (!active) return { ok: false, error: "no active tab" };
        const delivered = await deliverOverlay(active.id, {
          type: "overlay",
          action: "colorscheme-picker",
        });
        return delivered ? { ok: true } : { ok: false, error: "no NIXFOX surface on this tab" };
      }
      case "extensions":
      case "extension":
      case "ext": {
        if (!active) return { ok: false, error: "no active tab" };
        const delivered = await deliverOverlay(active.id, { type: "overlay", action: "extensions" });
        return delivered ? { ok: true } : { ok: false, error: "no NIXFOX surface on this tab" };
      }
      case "theme": {
        if (!rest) {
          const order = self.NIXFOX_THEME_ORDER || [];
          return {
            ok: false,
            error: "usage: theme <name>" + (order.length ? " (" + order.join(", ") + ")" : ""),
          };
        }
        const res = await mutate({ cmd: "setTheme", theme: rest.split(/\s+/)[0] });
        if (!res || !res.ok) return { ok: false, error: (res && res.error) || "theme switch failed" };
        const label = res.theme ? res.theme.label || res.theme.name : rest;
        return { ok: true, notice: "Theme set to " + label + " — live" };
      }
      case "crt":
      case "crtctl": {
        const bits = rest.split(/\s+/).filter(Boolean);
        const sub = (bits.shift() || "").toLowerCase();
        if (sub === "reset") {
          const res = await mutate({ cmd: "reset" });
          return vimMutationNotice(res, "Theme + CRT knobs reset — live");
        }
        if (sub === "preset") {
          if (!bits[0]) return { ok: false, error: "usage: crt preset dim|standard|overdrive" };
          const res = await mutate({ cmd: "preset", preset: bits[0].toLowerCase() });
          return vimMutationNotice(res, "CRT preset set to " + bits[0].toLowerCase() + " — live");
        }
        if (sub === "toggle") {
          if (!bits[0]) return { ok: false, error: "usage: crt toggle <knob>" };
          const res = await mutate({ cmd: "toggle", knob: bits[0].toLowerCase() });
          return vimMutationNotice(res, "Toggled " + bits[0].toLowerCase() + " — live");
        }
        if (sub === "set") {
          if (bits.length < 2) return { ok: false, error: "usage: crt set <knob> <value>" };
          const res = await mutate({
            cmd: "setKnob",
            knob: bits[0].toLowerCase(),
            value: parseKnobValue(bits.slice(1).join(" ")),
          });
          return vimMutationNotice(res, "Set " + bits[0].toLowerCase() + " — live");
        }
        if (sub === "transparency" || sub === "glass") {
          const arg = (bits[0] || "").toLowerCase();
          if (!arg) return { ok: false, error: "usage: crt transparency on|off|0-100" };
          if (arg === "on" || arg === "off" || arg === "true" || arg === "false") {
            const res = await mutate({
              cmd: "setKnob",
              knob: "transparency",
              value: arg === "on" || arg === "true",
            });
            return vimMutationNotice(res, "Window transparency " + arg + " — live");
          }
          const level = Number(arg);
          if (!Number.isFinite(level)) return { ok: false, error: "usage: crt transparency on|off|0-100" };
          const onRes = await mutate({ cmd: "setKnob", knob: "transparency", value: true });
          if (!onRes || !onRes.ok) return { ok: false, error: (onRes && onRes.error) || "transparency failed" };
          const res = await mutate({
            cmd: "setKnob",
            knob: "transparency_level",
            value: Math.max(0, Math.min(100, Math.round(level))),
          });
          if (!res || !res.ok) return { ok: false, error: (res && res.error) || "transparency failed" };
          return { ok: true, notice: "Window transparency " + Math.round(level) + "% — live" };
        }
        return { ok: false, error: "usage: crt preset|set|toggle|transparency|reset …" };
      }
      case "split":
      case "hsplit":
      case "split-horizontal":
        return await runSplitCommand("horizontal", rest);
      case "vsplit":
      case "splitv":
      case "split-vertical":
        return await runSplitCommand("vertical", rest);
      case "unsplit":
        return await runUnsplitCommand();
      case "only": {
        const res = await runTile("only", []);
        return res.ok ? { ok: true, notice: "Tiling off" } : res;
      }
      case "layout": {
        const m = /^(save|load)\s+(\S+)$/i.exec(rest);
        if (!m) return { ok: false, error: "usage: layout save|load <name>" };
        const res = await runTile(m[1].toLowerCase() === "save" ? "saveLayout" : "loadLayout", [m[2]]);
        return res.ok ? { ok: true, notice: "Layout " + m[1].toLowerCase() + "d: " + m[2] } : res;
      }
      case "open": {
        if (!rest) return { ok: false, error: "usage: open <url>" };
        if (!active) return { ok: false, error: "no active tab" };
        await browser.tabs.update(active.id, { url: normaliseUrl(rest) });
        return { ok: true, notice: "Opening " + rest };
      }
      case "tabopen":
      case "tabnew": {
        if (!rest) return { ok: false, error: "usage: tabopen <url>" };
        await browser.tabs.create({ url: normaliseUrl(rest), active: true });
        return { ok: true, notice: "Opened in new tab" };
      }
      case "search": {
        if (!rest) return { ok: false, error: "usage: search <query>" };
        if (!active) return { ok: false, error: "no active tab" };
        const url = "https://duckduckgo.com/?q=" + encodeURIComponent(rest);
        await browser.tabs.update(active.id, { url });
        return { ok: true, notice: "Searching DuckDuckGo: " + rest };
      }
      case "back":
      case "history-back": {
        if (!active) return { ok: false, error: "no active tab" };
        try {
          if (browser.tabs.goBack) {
            await browser.tabs.goBack(active.id);
            return { ok: true };
          }
        } catch (_e) {}
        try {
          await browser.tabs.executeScript(active.id, { code: "history.back()" });
          return { ok: true };
        } catch (_e2) {}
        return { ok: false, error: "no back history" };
      }
      case "forward":
      case "history-forward": {
        if (!active) return { ok: false, error: "no active tab" };
        try {
          if (browser.tabs.goForward) {
            await browser.tabs.goForward(active.id);
            return { ok: true };
          }
        } catch (_e) {}
        try {
          await browser.tabs.executeScript(active.id, { code: "history.forward()" });
          return { ok: true };
        } catch (_e2) {}
        return { ok: false, error: "no forward history" };
      }
      case "reload":
        if (active) await browser.tabs.reload(active.id);
        return { ok: true, notice: "Reloaded" };
      case "tabclose":
      case "close":
        if (active) await browser.tabs.remove(active.id);
        return { ok: true };
      case "mru":
        await mruStep(1);
        return { ok: true };
      case "reset": {
        const res = await mutate({ cmd: "reset" });
        return vimMutationNotice(res, "Theme + CRT knobs reset — live");
      }
      case "help":
        return await openHelp(rest || "index");
      default:
        return { ok: false, error: "unknown command: " + cmd + " (try :help)" };
    }
  }

  // -----------------------------------------------------------------------
  // Messaging: internal (extension pages/content)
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

  // -----------------------------------------------------------------------
  // Extension manager: AMO API v5 client + install/remove/toggle backend
  // -----------------------------------------------------------------------

  const EXT_MESSAGES = new Set([
    "extSearch", "extDetail", "extReviews", "extInstalled", "extInstall",
    "extRemove", "extToggle", "extOpen", "addressPrompt",
  ]);
  const AMO_BASE = "https://addons.mozilla.org/";
  const AMO_TEST_BASE_RE = /^http:\/\/127\.0\.0\.1:\d+\/$/;
  const AMO_SEARCH_TTL = 5 * 60 * 1000;
  const amoSearchCache = new Map();

  // Test hook: storage key `nixfoxAmoBase` is honoured only when it points to
  // a loopback http://127.0.0.1:<port>/ (the fixture server). Production
  // stays https://addons.mozilla.org/ only.
  // storage.local is writable from content scripts, so test hooks only count
  // when the test pref is set in the browser itself.
  async function isTestMode() {
    try {
      return (await browser.nixfox.testMode()) === true;
    } catch (_e) {
      return false;
    }
  }

  async function amoBase() {
    try {
      if (!(await isTestMode())) return { base: AMO_BASE, test: false };
      const got = await browser.storage.local.get("nixfoxAmoBase");
      const v = got && got.nixfoxAmoBase;
      if (typeof v === "string" && AMO_TEST_BASE_RE.test(v)) return { base: v, test: true };
    } catch (_e) {}
    return { base: AMO_BASE, test: false };
  }

  async function amoFetch(path) {
    const { base } = await amoBase();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    try {
      const res = await fetch(base + path, { signal: ctl.signal, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error("AMO " + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function amoLoc(v) {
    if (v == null) return "";
    if (typeof v === "string") return v;
    if (typeof v === "object") {
      const k = v["en-US"] != null ? "en-US" : Object.keys(v)[0];
      return k ? amoLoc(v[k]) : "";
    }
    return String(v);
  }

  function mapAmoAddon(a) {
    const cv = a.current_version || {};
    const file = cv.file || (cv.files && cv.files[0]) || {};
    const home = a.homepage && (a.homepage.url || a.homepage);
    return {
      name: amoLoc(a.name),
      slug: a.slug || "",
      guid: a.guid || "",
      summary: amoLoc(a.summary).replace(/<[^>]*>/g, ""),
      author: (a.authors && a.authors[0] && a.authors[0].name) || "",
      users: Number(a.average_daily_users) || 0,
      rating: a.ratings ? Number(a.ratings.average) || 0 : 0,
      ratingCount: a.ratings ? Number(a.ratings.count) || 0 : 0,
      version: cv.version || "",
      url: file.url || "",
      hash: file.hash || "",
      permissions: [].concat(file.permissions || [], file.host_permissions || []),
      homepage: amoLoc(home),
      icon: a.icon_url || "",
      amoUrl: a.url || "",
    };
  }

  async function extSearch(q) {
    q = String(q || "").trim();
    if (!q) return { ok: true, results: [], count: 0 };
    const { base } = await amoBase();
    const key = base + "\n" + q.toLowerCase();
    const hit = amoSearchCache.get(key);
    if (hit && Date.now() - hit.t < AMO_SEARCH_TTL) return hit.data;
    const json = await amoFetch(
      "api/v5/addons/search/?q=" + encodeURIComponent(q) +
        "&app=firefox&type=extension&sort=relevance&page_size=25&lang=en-US"
    );
    const data = { ok: true, results: (json.results || []).map(mapAmoAddon), count: json.count || 0 };
    amoSearchCache.set(key, { t: Date.now(), data });
    if (amoSearchCache.size > 60) amoSearchCache.delete(amoSearchCache.keys().next().value);
    return data;
  }

  async function extDetailRaw(slug) {
    slug = String(slug || "");
    if (!slug || slug.length > 200) throw new Error("bad slug");
    return mapAmoAddon(await amoFetch("api/v5/addons/addon/" + encodeURIComponent(slug) + "/?lang=en-US"));
  }

  async function extReviews(id) {
    id = String(id || "");
    if (!id || id.length > 200) throw new Error("bad id");
    const json = await amoFetch(
      "api/v5/ratings/rating/?addon=" + encodeURIComponent(id) + "&page_size=10&lang=en-US"
    );
    return {
      ok: true,
      reviews: (json.results || []).map((r) => ({
        score: Number(r.score) || 0,
        title: r.title || "",
        body: String(r.body || ""),
        user: (r.user && (r.user.name || r.user.username)) || "",
        created: r.created || "",
      })),
    };
  }

  // One rule (mirrored by ext_add in nixfox_ctl.py): https, host exactly
  // addons.mozilla.org, no credentials/port, path ends .xpi (query allowed).
  function amoUrlAllowed(url, test, base) {
    let u;
    try {
      u = new URL(String(url || ""));
    } catch (_e) {
      return false;
    }
    if (!u.pathname.endsWith(".xpi")) return false;
    if (u.protocol === "https:" && u.host === "addons.mozilla.org" && !u.username && !u.password) return true;
    return !!(test && String(url).startsWith(base));
  }

  async function chromeConfirm(title, message) {
    try {
      return (await browser.nixfox.confirm(title, message)) === true;
    } catch (_e) {
      return false;
    }
  }

  async function dotfilesList() {
    const res = await nativeCall({ cmd: "extList" });
    return res && res.ok ? res : { ok: false, error: (res && res.error) || "native host failed", extensions: [] };
  }

  async function extInstalled() {
    const [all, dot] = await Promise.all([browser.management.getAll(), dotfilesList()]);
    const inDot = new Set((dot.extensions || []).map((e) => e.id));
    const list = all
      .filter((a) => a.type === "extension" && a.id !== EXT_ID)
      .map((a) => ({
        id: a.id,
        name: a.name,
        version: a.version,
        enabled: !!a.enabled,
        description: a.description || "",
        homepage: a.homepageUrl || "",
        permissions: [].concat(a.permissions || [], a.hostPermissions || []),
        mayDisable: a.mayDisable !== false,
        inDotfiles: inDot.has(a.id),
      }))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    return { ok: true, extensions: list, dotfilesPath: dot.path || "", dotfilesError: dot.ok ? "" : dot.error };
  }

  async function extInstall(slug) {
    const { base, test } = await amoBase();
    const d = await extDetailRaw(slug);
    if (!amoUrlAllowed(d.url, test, base)) {
      return { ok: false, error: "refusing non-AMO download url" };
    }
    if (!/^sha256:[0-9a-f]{64}$/i.test(d.hash || "")) {
      return { ok: false, error: "refusing install: AMO gave no sha256 hash" };
    }
    if (!(await chromeConfirm("NIXFOX extensions", 'Install "' + d.name + '" (' + (d.guid || d.slug) + ") from addons.mozilla.org?"))) {
      return { ok: false, error: "cancelled" };
    }
    const inst = await browser.nixfox.installAddon(d.url, d.hash);
    if (!inst || !inst.ok) return { ok: false, error: (inst && inst.error) || "install failed" };
    const rec = await nativeCall({
      cmd: "extAdd",
      id: inst.id,
      slug: d.slug || String(slug),
      name: d.name || inst.id,
      url: d.url,
      sha256: d.hash,
      version: inst.version || d.version,
    });
    return {
      ok: true,
      id: inst.id,
      version: inst.version,
      name: d.name,
      recorded: !!(rec && rec.ok),
      path: (rec && rec.path) || "",
      recordError: rec && rec.ok ? "" : (rec && rec.error) || "native host failed",
    };
  }

  async function extRemove(id) {
    id = String(id || "");
    if (!id || id === EXT_ID) return { ok: false, error: "refusing to remove NIXFOX" };
    let label = id;
    try { label = (await browser.management.get(id)).name + " (" + id + ")"; } catch (_e) {}
    if (!(await chromeConfirm("NIXFOX extensions", "Remove " + label + "?"))) return { ok: false, error: "cancelled" };
    const res = await browser.nixfox.uninstallAddon(id);
    if (!res || !res.ok) return { ok: false, error: (res && res.error) || "remove failed" };
    const rec = await nativeCall({ cmd: "extRemove", id });
    return {
      ok: true,
      recorded: !!(rec && rec.ok),
      path: (rec && rec.path) || "",
      recordError: rec && rec.ok ? "" : (rec && rec.error) || "native host failed",
    };
  }

  async function handleExtMessage(message, sender) {
    // Only NIXFOX's own pages / content scripts may drive the manager.
    if (!sender || sender.id !== browser.runtime.id) return { ok: false, error: "forbidden" };
    try {
      switch (message.type) {
        case "extSearch":
          return await extSearch(message.q);
        case "extDetail":
          return { ok: true, addon: await extDetailRaw(message.slug) };
        case "extReviews":
          return await extReviews(message.id);
        case "extInstalled":
          return await extInstalled();
        case "extInstall":
          return await extInstall(message.slug);
        case "extRemove":
          return await extRemove(message.id);
        case "extToggle": {
          const id = String(message.id || "");
          if (!id || id === EXT_ID) return { ok: false, error: "refusing to toggle NIXFOX" };
          let label = id;
          try { label = (await browser.management.get(id)).name + " (" + id + ")"; } catch (_e) {}
          if (!(await chromeConfirm("NIXFOX extensions", (message.enabled ? "Enable " : "Disable ") + label + "?"))) {
            return { ok: false, error: "cancelled" };
          }
          // management.setEnabled is themes/policy-only; the experiment API can toggle.
          const res = await browser.nixfox.setAddonEnabled(id, !!message.enabled);
          return res && res.ok ? { ok: true, enabled: !!res.enabled } : { ok: false, error: (res && res.error) || "toggle failed" };
        }
        case "extOpen": {
          const slug = String(message.slug || "");
          if (!/^[^\s/?#]{1,200}$/.test(slug)) return { ok: false, error: "bad slug" };
          await browser.tabs.create({ url: AMO_BASE + "firefox/addon/" + encodeURIComponent(slug) + "/" });
          return { ok: true };
        }
        case "addressPrompt":
          return await browser.nixfox.addressPrompt(message.action, message.initial);
        default:
          return undefined;
      }
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  }

  // -----------------------------------------------------------------------
  // Settings page (settings/settings.html): open modes + validated live apply.
  // Writes (apply / reset / actions / close) are accepted ONLY from the
  // settings page itself (sender.url under settings/); content scripts and other
  // extension pages are refused. Prefs go through the allowlist in parent.js and
  // the native host re-validates everything it persists.
  // -----------------------------------------------------------------------

  const SS = self.NixfoxSettingsSchema;
  const SETTINGS_PRIV = new Set(["settingsLoad", "settingsApply", "settingsReset", "settingsPersist", "settingsAction", "settingsClose"]);
  const settingsUi = { floatWinId: null };

  function settingsUrl() {
    return browser.runtime.getURL("settings/settings.html");
  }

  function fromSettingsPage(sender) {
    return !!(sender && sender.id === browser.runtime.id && typeof sender.url === "string" &&
      sender.url.startsWith(browser.runtime.getURL("settings/")));
  }

  async function storedSettings() {
    const got = await browser.storage.local.get("nixfoxSettings");
    return (got && got.nixfoxSettings && typeof got.nixfoxSettings === "object") ? got.nixfoxSettings : {};
  }

  function bakedSettings() {
    return (self.NIXFOX_SETTINGS && self.NIXFOX_SETTINGS.baked) || {};
  }

  // True Nix defaults (option declarations, BEFORE firefox/settings.json) come from
  // NIXFOX_SETTINGS.nixDefaults; baked/NIXFOX_DEFAULTS already include settings.json.
  function schemaDefault(id) {
    const s = SS.byId[id];
    const nd = (self.NIXFOX_SETTINGS && self.NIXFOX_SETTINGS.nixDefaults) || {};
    if (Object.prototype.hasOwnProperty.call(nd, id)) return nd[id];
    return s ? s.default : undefined;
  }

  async function settingsMode() {
    const stored = await storedSettings();
    const baked = bakedSettings();
    const m = stored["settings.openAs"] || baked["settings.openAs"] || "float";
    return ["float", "side", "bottom", "tab"].includes(m) ? m : "float";
  }

  // Help pages (help/help.html#<topic>): one tab, reused; the topic rides in the hash.
  const HELP_TOPICS = ["index", "tiling"];
  async function openHelp(topic) {
    const t = String(topic || "index").toLowerCase();
    if (!HELP_TOPICS.includes(t)) return { ok: false, error: "no help for '" + String(topic).slice(0, 40) + "' (topics: " + HELP_TOPICS.join(", ") + ")" };
    const base = browser.runtime.getURL("help/help.html");
    const url = base + "#" + t;
    const tabs = await browser.tabs.query({});
    const existing = tabs.find((x) => x.url && x.url.startsWith(base));
    if (existing) {
      await browser.tabs.update(existing.id, { url, active: true }).catch(() => {});
      await browser.windows.update(existing.windowId, { focused: true }).catch(() => {});
      return { ok: true, notice: "Help: " + t, tabId: existing.id };
    }
    const tab = await browser.tabs.create({ url, active: true });
    return { ok: true, notice: "Help: " + t, tabId: tab.id };
  }

  async function openSettings(modeOverride) {
    const url = settingsUrl();
    const tabs = await browser.tabs.query({});
    const existing = tabs.find((t) => t.url && t.url.startsWith(url));
    if (existing) {
      await browser.tabs.update(existing.id, { active: true }).catch(() => {});
      await browser.windows.update(existing.windowId, { focused: true }).catch(() => {});
      return { ok: true, notice: "Settings focused", tabId: existing.id, mode: "existing" };
    }
    const mode = modeOverride || (await settingsMode());
    if (mode === "tab") {
      const tab = await browser.tabs.create({ url, active: true });
      return { ok: true, notice: "Settings opened", tabId: tab.id, mode };
    }
    if (mode === "side" || mode === "bottom") {
      const res = await runTile("split", [mode === "side" ? "right" : "down", url]);
      return res.ok ? { ok: true, notice: "Settings opened", mode } : res;
    }
    const cur = await browser.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
    const w = cur && cur.width ? Math.round(cur.width * 0.8) : 1000;
    const h = cur && cur.height ? Math.round(cur.height * 0.8) : 640;
    const win = await browser.windows.create({
      type: "popup",
      url,
      width: w,
      height: h,
      left: cur && cur.width ? Math.round((cur.left || 0) + (cur.width - w) / 2) : undefined,
      top: cur && cur.height ? Math.round((cur.top || 0) + (cur.height - h) / 2) : undefined,
    });
    settingsUi.floatWinId = win.id;
    return { ok: true, notice: "Settings opened", windowId: win.id, mode };
  }

  browser.windows.onRemoved.addListener((id) => {
    if (settingsUi.floatWinId === id) settingsUi.floatWinId = null;
  });

  function setNested(obj, path, value) {
    const root = Object.assign({}, obj);
    const chain = [root];
    let node = root;
    for (let i = 0; i < path.length - 1; i++) {
      node[path[i]] = Object.assign({}, node[path[i]] && typeof node[path[i]] === "object" ? node[path[i]] : {});
      node = node[path[i]];
      chain.push(node);
    }
    if (value === undefined) delete node[path[path.length - 1]];
    else node[path[path.length - 1]] = value;
    for (let i = chain.length - 1; i > 0; i--) {
      if (!Object.keys(chain[i]).length) delete chain[i - 1][path[i - 1]];
    }
    return root;
  }

  // Live value of a storage-backed (Nix-only) option; undefined removes the override.
  async function storeSetting(id, value) {
    const got = await browser.storage.local.get(["nixfoxSettings", "nixfoxStart", "nixfoxTerminal"]);
    const flat = Object.assign({}, got.nixfoxSettings || {});
    if (value === undefined) delete flat[id];
    else flat[id] = value;
    const upd = { nixfoxSettings: flat };
    if (id.startsWith("nixfox.start.")) upd.nixfoxStart = setNested(got.nixfoxStart || {}, id.slice("nixfox.start.".length).split("."), value);
    if (id.startsWith("nixfox.terminal.")) upd.nixfoxTerminal = setNested(got.nixfoxTerminal || {}, [id.slice("nixfox.terminal.".length)], value);
    await browser.storage.local.set(upd);
    if (id.startsWith("nixfox.font.")) {
      setTimeout(() => { if (cached) broadcastState(cached); }, 50);
      pushChromeCss();
    }
  }

  function keyConflict(id, value, flat) {
    const s = SS.byId[id];
    if (!s || s.type !== "key") return null;
    for (const o of SS.settings) {
      if (o.type !== "key" || o.group !== s.group || o.id === id) continue;
      const cur = Object.prototype.hasOwnProperty.call(flat, o.id) ? flat[o.id] : (bakedSettings()[o.id] !== undefined ? bakedSettings()[o.id] : o.default);
      if (cur === value) return o.label;
    }
    return null;
  }

  async function persistSetting(id, value, force) {
    const s = SS.byId[id];
    if (!s || s.apply === "action" || (s.apply === "engine" && !force)) return { saved: false, skipped: true };
    const res = await nativeCall({ cmd: value === undefined ? "settingsReset" : "settingsSet", path: s.apply === "engine" ? "firefox.defaultEngine" : id, value });
    if (res && res.ok) return { saved: true, path: res.path };
    return { saved: false, saveError: (res && res.error) || "native host failed" };
  }

  async function applyLive(id, value) {
    const s = SS.byId[id];
    switch (s.apply) {
      case "knob": {
        const res = await mutate({ cmd: "setKnob", knob: s.knob, value }, { noPersist: true });
        return res && res.ok ? { ok: true } : { ok: false, error: (res && res.error) || "native host failed" };
      }
      case "preset": {
        const res = await mutate({ cmd: "preset", preset: value }, { noPersist: true });
        return res && res.ok ? { ok: true } : { ok: false, error: (res && res.error) || "native host failed" };
      }
      case "theme": {
        const res = await mutate({ cmd: "setTheme", theme: value }, { noPersist: true });
        return res && res.ok ? { ok: true } : { ok: false, error: (res && res.error) || "native host failed" };
      }
      case "storage":
        await storeSetting(id, value);
        return { ok: true };
      default:
        return { ok: false, error: "not editable" };
    }
  }

  async function settingsApply(id, value) {
    if (typeof id !== "string" || !SS.byId[id]) return { ok: false, error: "unknown setting" };
    const kind = SS.byId[id].apply;
    if (kind === "pref" || kind === "engine") return { ok: false, error: "applied by the settings page itself" };
    const chk = SS.check(id, value);
    if (!chk.ok) return { ok: false, error: chk.error };
    if (SS.byId[id].type === "key") {
      const clash = keyConflict(id, chk.value, await storedSettings());
      if (clash) return { ok: false, error: "key '" + chk.value + "' already used by " + clash };
    }
    if (isPinned(id)) return { ok: false, error: "pinned in .nix: edit the .nix file" };
    const live = await applyLive(id, chk.value);
    if (!live.ok) return live;
    const saved = await persistSetting(id, chk.value);
    return Object.assign({ ok: true }, saved);
  }

  // Persist only (the page applied a pref / engine through browser.nixfox itself).
  async function settingsPersist(id, value, clear) {
    const s = typeof id === "string" && SS.byId[id];
    if (!s || (s.apply !== "pref" && s.apply !== "engine")) return { ok: false, error: "unknown setting" };
    if (clear) return Object.assign({ ok: true }, await persistSetting(id, undefined, true));
    const chk = s.apply === "engine" ? { ok: typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,59}$/.test(value), value } : SS.check(id, value);
    if (!chk.ok) return { ok: false, error: chk.error || "bad value" };
    return Object.assign({ ok: true }, await persistSetting(id, chk.value, true));
  }

  function isPinned(id) {
    const p = (self.NIXFOX_SETTINGS && self.NIXFOX_SETTINGS.pinned) || [];
    return p.includes(id);
  }

  async function settingsReset(id) {
    const s = typeof id === "string" && SS.byId[id];
    if (!s) return { ok: false, error: "unknown setting" };
    if (s.apply === "pref" || s.apply === "engine") return { ok: false, error: "reset by the settings page itself" };
    if (isPinned(id)) return { ok: false, error: "pinned in .nix: edit the .nix file" };
    const def = schemaDefault(id);
    let live = { ok: true };
    if (s.apply !== "action") {
      live = await applyLive(id, def);
    }
    if (!live.ok) return live;
    const saved = await persistSetting(id, undefined);
    return Object.assign({ ok: true, value: def }, saved);
  }

  async function settingsLoad() {
    const state = await getState(false);
    const stored = await storedSettings();
    const baked = bakedSettings();
    const native = (await nativeCall({ cmd: "settingsGet" })) || { ok: false };
    const values = {};
    const defaults = {};
    const prefs = {};
    for (const s of SS.settings) {
      defaults[s.id] = schemaDefault(s.id);
      if (s.apply === "knob") values[s.id] = state && state.state && state.state.knobs ? state.state.knobs[s.knob] : undefined;
      else if (s.apply === "preset") values[s.id] = state && state.state && state.state.knobs ? state.state.knobs.preset : undefined;
      else if (s.apply === "theme") values[s.id] = state && state.state ? state.state.theme : undefined;
      else if (s.apply === "pref") {
        let r = null;
        try { r = await browser.nixfox.prefGet(s.pref); } catch (_e) {}
        prefs[s.id] = !!(r && r.ok);
        values[s.id] = r && r.ok && r.set ? r.value : s.default;
      } else if (s.apply === "storage") {
        values[s.id] = Object.prototype.hasOwnProperty.call(stored, s.id) ? stored[s.id]
          : (Object.prototype.hasOwnProperty.call(baked, s.id) ? baked[s.id] : schemaDefault(s.id));
      }
    }
    let engines = { engines: [], current: "" };
    try {
      const r = await browser.nixfox.searchEngines();
      if (r && r.ok) engines = r;
    } catch (_e) {}
    values["engine.default"] = engines.current || defaults["engine.default"];
    let layouts = [];
    try {
      const r = await browser.nixfox.tileLayouts();
      if (r && r.ok) layouts = r.layouts;
    } catch (_e) {}
    values["tiling.layouts"] = layouts;
    const hm = (await browser.storage.local.get("nixfoxPassthroughHosts")).nixfoxPassthroughHosts || {};
    values["runtime.passthroughHosts"] = Array.isArray(hm) ? hm.slice() : Object.keys(hm).filter((h) => hm[h] === true);
    return {
      ok: true,
      values,
      defaults,
      saved: native && native.ok ? native.settings : {},
      savedPath: native && native.ok ? native.path : "",
      saveError: native && native.ok ? "" : (native && native.error) || "native host unavailable",
      pinned: (self.NIXFOX_SETTINGS && self.NIXFOX_SETTINGS.pinned) || [],
      themes: ((state && state.themes) || []).map((t) => ({ value: t.name, label: t.label || t.name })),
      engines: engines.engines,
      prefsOk: prefs,
    };
  }

  async function settingsAction(message) {
    switch (message.action) {
      case "extensions": {
        const active = await getActiveTab();
        if (!active) return { ok: false, error: "no active tab" };
        const delivered = await deliverOverlay(active.id, { type: "overlay", action: "extensions" });
        return delivered ? { ok: true } : { ok: false, error: "no NIXFOX surface on that tab" };
      }
      case "hostRemove": {
        const host = String(message.host || "");
        const got = await browser.storage.local.get("nixfoxPassthroughHosts");
        let map = got.nixfoxPassthroughHosts || {};
        if (Array.isArray(map)) map = Object.fromEntries(map.map((h) => [h, true]));
        delete map[host];
        await browser.storage.local.set({ nixfoxPassthroughHosts: map });
        return { ok: true };
      }
      default:
        return { ok: false, error: "unknown action" };
    }
  }

  async function handleSettingsMessage(message, sender) {
    if (!fromSettingsPage(sender)) return { ok: false, error: "forbidden" };
    try {
      switch (message.type) {
        case "settingsLoad":
          return await settingsLoad();
        case "settingsApply":
          return await settingsApply(message.id, message.value);
        case "settingsReset":
          return await settingsReset(message.id);
        case "settingsPersist":
          return await settingsPersist(message.id, message.value, !!message.clear);
        case "settingsAction":
          return await settingsAction(message);
        case "settingsClose":
          if (sender.tab) await browser.tabs.remove(sender.tab.id);
          return { ok: true };
        default:
          return { ok: false, error: "unknown" };
      }
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  }

  async function keyOverrides() {
    const stored = await storedSettings();
    const baked = bakedSettings();
    const out = { leader: {}, ctrlw: {} };
    for (const s of SS.settings) {
      if (s.type !== "key") continue;
      const v = Object.prototype.hasOwnProperty.call(stored, s.id) ? stored[s.id] : baked[s.id];
      if (typeof v === "string" && v.length === 1) out[s.group][s.id.split(".")[2]] = v;
    }
    return out;
  }

  async function handleInternal(message, sender) {
    if (!message || typeof message !== "object") return undefined;
    if (SETTINGS_PRIV.has(message.type)) return await handleSettingsMessage(message, sender);
    if (EXT_MESSAGES.has(message.type)) return await handleExtMessage(message, sender);
    switch (message.type) {
      case "getState":
        return await getState(false);
      case "setTransparency": {
        const enabled = !!message.enabled;
        const level = Math.max(0, Math.min(100, Number(message.level) || 0));
        const onRes = await nativeCall({ cmd: "setKnob", knob: "transparency", value: enabled });
        if (!onRes || !onRes.ok) return onRes || { ok: false, error: "native host failed" };
        const res = await nativeCall({ cmd: "setKnob", knob: "transparency_level", value: level });
        if (res && res.ok) {
          broadcastState(res); pushChromeCss();
          schedulePersist("knobs.transparency", enabled);
          schedulePersist("knobs.transparency_level", level);
        }
        return res || { ok: false, error: "native host failed" };
      }
      case "setUiFontSize": {
        const size = Math.max(11, Math.min(20, Math.round(Number(message.size) || 14)));
        const res = await nativeCall({ cmd: "setKnob", knob: "ui_font_size", value: size });
        if (res && res.ok) { broadcastState(res); pushChromeCss(); schedulePersist("knobs.ui_font_size", size); }
        return res || { ok: false, error: "native host failed" };
      }
      case "getSysinfo": {
        const res = await nativeCall({ cmd: "sysinfo" });
        return res && res.ok ? res : { ok: false, error: (res && res.error) || "sysinfo failed" };
      }
      case "paletteData":
        return await getPaletteData();
      case "getThemes":
        return (await nativeCall({ cmd: "getThemes" })) || { ok: false, error: "themes unavailable" };
      case "previewTheme": {
        const res = (await nativeCall({
          cmd: "previewTheme",
          theme: message.theme || "",
          clear: !!message.clear,
        })) || { ok: false, error: "preview unavailable" };
        pushChromeCss();
        return res;
      }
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
      case "bookmarkPage": {
        const url = String(message.url || "");
        if (!/^(https?|file):/.test(url)) return { ok: false, error: "cannot bookmark this page" };
        try {
          const found = await browser.bookmarks.search({ url });
          if (found && found.length) return { ok: true, created: false };
          await browser.bookmarks.create({ title: String(message.title || url), url });
          return { ok: true, created: true };
        } catch (err) {
          return { ok: false, error: String(err) };
        }
      }
      case "settingsOpen": {
        if (!sender || sender.id !== browser.runtime.id) return { ok: false, error: "forbidden" };
        return await openSettings();
      }
      case "helpOpen": {
        if (!sender || sender.id !== browser.runtime.id) return { ok: false, error: "forbidden" };
        return await openHelp(message.topic);
      }
      case "getKeyOverrides":
        if (!sender || sender.id !== browser.runtime.id) return { ok: false, error: "forbidden" };
        return Object.assign({ ok: true }, await keyOverrides());
      case "getPassthrough": {
        const got = await browser.storage.local.get("nixfoxPassthroughHosts");
        const ovr = (await storedSettings())["nixfox.passthroughSites"];
        return {
          ok: true,
          baked: Array.isArray(ovr) ? ovr : (self.NIXFOX_PASSTHROUGH || []),
          overrides: got.nixfoxPassthroughHosts || {},
        };
      }
      case "passthroughSite": {
        const host = String(message.host || "");
        if (!host) return { ok: false, error: "no host" };
        const got = await browser.storage.local.get("nixfoxPassthroughHosts");
        let map = got.nixfoxPassthroughHosts || {};
        if (Array.isArray(map)) map = Object.fromEntries(map.map((h) => [h, true]));
        map[host] = !!message.on; // explicit override, also when off (beats the baked list)
        await browser.storage.local.set({ nixfoxPassthroughHosts: map });
        return { ok: true };
      }
      case "chromeHints": {
        if (message.action !== "hide" && message.action !== "key" && sender && sender.tab) {
          chromeHintsTab = sender.tab.id;
        }
        return await chromeCall(
          "chromeHints",
          message.action === "hide" || message.action === "key" ? message.action : "show",
          message.key == null ? undefined : String(message.key)
        );
      }
      case "copyText":
        return await copyTextBackground(message, sender);
      case "nfhFrames":
        return await nfhCollect(message, sender);
      case "nfhAct":
        return await nfhAct(message, sender);
      case "toggleSidebar":
        return await toggleSidebarSmart();
      case "focusSidebar":
        return await focusSidebarSmart();
      case "focusContent":
        return await focusContentSmart();
      case "focus": {
        if (message.target === "sidebar") return await focusSidebarSmart();
        return await focusContentSmart();
      }
      case "sidebarFocus":
        sidebarFocused = !!message.focused;
        return { ok: true };
      case "openPalette":
      case "palette":
        return await togglePaletteOnActiveTab();
      case "glass": {
        const active = await getActiveTab();
        if (!active) return { ok: false, error: "no active tab" };
        const delivered = await deliverOverlay(active.id, { type: "overlay", action: "glass" });
        return delivered ? { ok: true } : { ok: false, error: "no NIXFOX surface on this tab" };
      }
      case "openAxSettings":
        return (await nativeCall({ cmd: "openAxSettings" })) || { ok: false, error: "native host unavailable" };
      case "vimCommand":
        return await runVimCommand(message);
      case "focusDirection":
      case "termAppMode": {
        const termUrl = browser.runtime.getURL("terminal/terminal.html");
        if (!sender || sender.id !== browser.runtime.id || !sender.url || !sender.url.startsWith(termUrl)) {
          return { ok: false, error: "not allowed" };
        }
        if (message.type === "termAppMode") {
          if (!sender.tab) return { ok: false };
          return await chromeCall("setAltPassthrough", sender.tab.id, !!message.active);
        }
        const dir = { h: "left", j: "down", k: "up", l: "right", left: "left", down: "down", up: "up", right: "right" }[message.dir];
        if (!dir) return { ok: false, error: "bad direction" };
        // chrome focusDirection tries a tiled pane first, then the sidebar/regions
        const res = await chromeCall("focusDirection", dir);
        if (!res || !res.target) await focusGhosttyAtEdge(dir).catch(() => {});
        return { ok: true, target: res && res.target };
      }
      case "tile": {
        // Only NIXFOX itself may drive tiling, with a strict action/argument allowlist
        // (layouts are loaded by NAME from the stored pref; a tree is never accepted).
        if (!sender || sender.id !== browser.runtime.id) return { ok: false, error: "not allowed" };
        const DIRS = { h: "left", j: "down", k: "up", l: "right", left: "left", down: "down", up: "up", right: "right", v: "right", s: "down" };
        const act = String(message.action || "");
        const arg0 = Array.isArray(message.args) ? message.args[0] : undefined;
        switch (act) {
          case "split": {
            const dir = DIRS[message.dir];
            if (!dir) return { ok: false, error: "bad direction" };
            if (message.url != null && (typeof message.url !== "string" || message.url.length > 2048)) {
              return { ok: false, error: "bad url" };
            }
            return await runTile("split", [dir, tilePaneUrl(message.url)]);
          }
          case "focus":
          case "move": {
            const dir = DIRS[arg0];
            if (!dir) return { ok: false, error: "bad direction" };
            return await runTile(act, [dir]);
          }
          case "resize": {
            const dir = DIRS[arg0];
            const step = message.args && message.args[1] == null ? 0.05 : Number(message.args && message.args[1]);
            if (!dir || !(step > 0 && step <= 0.5)) return { ok: false, error: "bad resize" };
            return await runTile("resize", [dir, step]);
          }
          case "cycle":
            return await runTile("cycle", [Number(arg0) < 0 ? -1 : 1]);
          case "close":
          case "zoom":
          case "equalize":
          case "only":
          case "getLayout":
            return await runTile(act, []);
          case "saveLayout":
          case "loadLayout":
            if (typeof arg0 !== "string" || !/^[\w.-]{1,40}$/.test(arg0)) return { ok: false, error: "bad layout name" };
            return await runTile(act, [arg0]);
          default:
            return { ok: false, error: "unknown tile action" };
        }
      }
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

  // Start-page boot bookkeeping: the CRT boot plays on the first visible start page
  // of each window. Windows that already booted live in storage.session.
  let bootChain = Promise.resolve();
  function bootClaim(sender) {
    const run = async () => {
      if (!sender || sender.id !== browser.runtime.id || typeof sender.url !== "string" ||
          !sender.url.startsWith(browser.runtime.getURL("start/")) ||
          !sender.tab || typeof sender.tab.windowId !== "number" || sender.frameId) {
        return { ok: false, error: "forbidden" };
      }
      const got = await browser.storage.session.get("nixfoxBootWindows");
      const ids = Array.isArray(got.nixfoxBootWindows) ? got.nixfoxBootWindows : [];
      if (ids.includes(sender.tab.windowId)) return { ok: true, boot: false };
      ids.push(sender.tab.windowId);
      await browser.storage.session.set({ nixfoxBootWindows: ids });
      return { ok: true, boot: true };
    };
    const res = bootChain.then(run, run);
    bootChain = res.catch(() => {});
    return res;
  }
  browser.windows.onRemoved.addListener((id) => {
    bootChain = bootChain.then(async () => {
      const got = await browser.storage.session.get("nixfoxBootWindows");
      if (Array.isArray(got.nixfoxBootWindows) && got.nixfoxBootWindows.includes(id)) {
        await browser.storage.session.set({ nixfoxBootWindows: got.nixfoxBootWindows.filter((w) => w !== id) });
      }
    }).catch(() => {});
  });

  browser.runtime.onMessage.addListener((message, sender) => {
    if (message && message.type === "bootClaim") return bootClaim(sender);
    return handleInternal(message, sender);
  });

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

  // First-run cleanup: SponsorBlock opens an onboarding tab when it is first
  // installed into the fresh NIXFOX profile. Close it once so the browser
  // lands on the NIXFOX start page instead of an add-on help tab.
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

  // Warm the state cache on startup. The sidebar itself opens on first install
  // via `sidebar_action.open_at_install` and is then restored by Firefox's
  // session state; `gB`/Space-e/palette toggles it afterwards.
  getState(true).catch(() => {});
  pushChromeCss();
  // Re-apply the saved default search engine (settings.json firefox.defaultEngine);
  // the profile's Nix search config is not driven by it.
  (async () => {
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, i ? 3000 : 1500));
      const res = await nativeCall({ cmd: "settingsGet" });
      const name = res && res.ok && res.settings && res.settings["firefox.defaultEngine"];
      if (!name) return;
      const r = await browser.nixfox.setDefaultEngine(String(name)).catch(() => null);
      if (r && r.ok) return;
    }
  })();
  cleanupFirstRunTabs();
  fixStartupNewTab();
})();
