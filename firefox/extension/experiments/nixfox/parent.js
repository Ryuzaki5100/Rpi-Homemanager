"use strict";
/* global ExtensionAPI, ExtensionCommon, Services, ChromeUtils, Cc, Ci */

const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");

const SIDEBAR_ID = "nixfox_ryuzaki_dev-sidebar-action";
const SELF_ID = "nixfox@ryuzaki.dev";
const BROWSER_XHTML = "chrome://browser/content/browser.xhtml";
const DIRS = { KeyH: "left", KeyJ: "down", KeyK: "up", KeyL: "right" };

const keyListeners = new Set();
const windowHandlers = new Map(); // win -> keydown handler
const cssText = { theme: null, preview: null };
const windowCss = new Map(); // win -> { theme: uriString|null, preview: uriString|null }
let sidebarQueue = Promise.resolve();
let transparent = true;
let extRef = null;
let observer = null;

const fail = e => ({ ok: false, error: String((e && e.message) || e) });

function getWin() {
  return Services.wm.getMostRecentWindow("navigator:browser");
}

function tabIdOf(tab) {
  try {
    return extRef.tabManager.getWrapper(tab).id;
  } catch (_e) {
    return null;
  }
}

function rectOf(el) {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
}

// --- native NSWindow transparency (ctypes) ---------------------------------
let native = null;
let nativeTried = false;

function setupNative() {
  if (nativeTried) return native;
  nativeTried = true;
  try {
    const { ctypes } = ChromeUtils.importESModule("resource://gre/modules/ctypes.sys.mjs");
    const objc = ctypes.open("/usr/lib/libobjc.A.dylib");
    ctypes.open("/System/Library/Frameworks/AppKit.framework/AppKit");
    const getClass = objc.declare("objc_getClass", ctypes.default_abi, ctypes.voidptr_t, ctypes.char.ptr);
    const sel = objc.declare("sel_registerName", ctypes.default_abi, ctypes.voidptr_t, ctypes.char.ptr);
    const msg0 = objc.declare("objc_msgSend", ctypes.default_abi, ctypes.voidptr_t, ctypes.voidptr_t, ctypes.voidptr_t);
    const msgU64 = objc.declare("objc_msgSend", ctypes.default_abi, ctypes.uint64_t, ctypes.voidptr_t, ctypes.voidptr_t);
    const msgIdx = objc.declare("objc_msgSend", ctypes.default_abi, ctypes.voidptr_t, ctypes.voidptr_t, ctypes.voidptr_t, ctypes.uint64_t);
    const msgVoidU8 = objc.declare("objc_msgSend", ctypes.default_abi, ctypes.void_t, ctypes.voidptr_t, ctypes.voidptr_t, ctypes.uint8_t);
    const msgVoidId = objc.declare("objc_msgSend", ctypes.default_abi, ctypes.void_t, ctypes.voidptr_t, ctypes.voidptr_t, ctypes.voidptr_t);
    const NSColor = getClass("NSColor");
    const app = msg0(getClass("NSApplication"), sel("sharedApplication"));
    if (!app || app.isNull()) throw new Error("no NSApplication");
    native = { msg0, msgU64, msgIdx, msgVoidU8, msgVoidId, sel, app, NSColor };
    try { Services.prefs.setBoolPref("nixfox.autoconfig.native", true); } catch (_e) {}
  } catch (e) {
    native = null;
    try { Services.prefs.setStringPref("nixfox.autoconfig.error", "experiment native: " + e); } catch (_e) {}
  }
  return native;
}

function applyTransparency() {
  const n = setupNative();
  if (!n) return false;
  try {
    const color = n.msg0(n.NSColor, n.sel(transparent ? "clearColor" : "windowBackgroundColor"));
    const wins = n.msg0(n.app, n.sel("windows"));
    if (!wins || wins.isNull()) return false;
    const count = Number(n.msgU64(wins, n.sel("count")));
    for (let i = 0; i < count; i++) {
      const w = n.msgIdx(wins, n.sel("objectAtIndex:"), i);
      if (!w || w.isNull()) continue;
      try { n.msgVoidU8(w, n.sel("setOpaque:"), transparent ? 0 : 1); } catch (_e) {}
      try { n.msgVoidId(w, n.sel("setBackgroundColor:"), color); } catch (_e) {}
    }
    return true;
  } catch (e) {
    try { Services.prefs.setStringPref("nixfox.autoconfig.error", "native transparent: " + e); } catch (_e) {}
    return false;
  }
}

// --- sidebar / focus -------------------------------------------------------
function focusSidebarElement(win) {
  const SC = win.SidebarController;
  if (!SC || !SC.browser) return false;
  try { win.focus(); } catch (_e) {}
  SC.browser.focus();
  try {
    const inner = SC.browser.contentDocument.getElementById("webext-panels-browser");
    if (inner) inner.focus();
  } catch (_e) {}
  return true;
}

function withTimeout(win, promise, ms) {
  return new Promise(resolve => {
    const t = win.setTimeout(() => resolve("timeout"), ms);
    Promise.resolve(promise).then(
      v => { win.clearTimeout(t); resolve(v); },
      e => { win.clearTimeout(t); resolve("error:" + e); }
    );
  });
}

async function sidebarActionNow(win, action, focus) {
  const SC = win.SidebarController;
  if (!SC) throw new Error("no SidebarController");
  // Operations are serialised (see sidebarAction), so SC.isOpen here is the
  // settled result of any earlier show/toggle. (SC.promiseInitialized is not
  // awaited: it stays pending while the sidebar is closed.)
  const wantOpen = action === "show" || (action === "toggle" && !SC.isOpen);
  if (action === "hide") {
    if (SC.isOpen) SC.hide();
  } else if (action === "show" || action === "toggle") {
    const r = await withTimeout(win, action === "show" ? SC.show(SIDEBAR_ID) : SC.toggle(SIDEBAR_ID), 2500);
    if (wantOpen && !SC.isOpen) {
      // The panel load can wedge when it races sidebar init/session restore:
      // reset the sidebar and show it again.
      try { SC.hide(); } catch (_e) {}
      await withTimeout(win, SC.show(SIDEBAR_ID), 4000);
    }
  } else {
    throw new Error("bad action " + action);
  }
  if (focus && SC.isOpen) focusSidebarElement(win);
  return { ok: true, open: !!SC.isOpen };
}

// Serialise sidebar operations so a toggle never races a show/toggle that is
// still opening.
function sidebarAction(win, action, focus) {
  const run = sidebarQueue.then(() => sidebarActionNow(win, action, focus));
  sidebarQueue = run.catch(() => {});
  return run;
}

function paneTabs(win) {
  const gb = win.gBrowser;
  const sv = gb.activeSplitView;
  if (sv && sv.tabs && sv.tabs.length) return Array.from(sv.tabs);
  return [gb.selectedTab];
}

function regions(win) {
  const out = [];
  const SC = win.SidebarController;
  const sb = win.document.getElementById("sidebar-box");
  if (SC && SC.isOpen && sb && !sb.hidden) {
    const r = sb.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.push({ kind: "sidebar", r });
  }
  for (const tab of paneTabs(win)) {
    const r = tab.linkedBrowser.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.push({ kind: "pane", tab, r });
  }
  return out;
}

function currentRegion(win, regs) {
  const el = Services.focus.focusedElement;
  const sb = win.document.getElementById("sidebar-box");
  const SC = win.SidebarController;
  const side = regs.find(r => r.kind === "sidebar");
  const scBrowser = SC && SC.browser;
  let inSidebar = false;
  if (side && el) {
    inSidebar = el === scBrowser || !!(sb && sb.contains(el));
    if (!inSidebar && scBrowser && el.ownerGlobal && el.ownerGlobal !== win) {
      try { inSidebar = el.ownerGlobal.top === scBrowser.contentWindow; } catch (_e) {}
    }
  }
  if (inSidebar) {
    return side;
  }
  const panes = regs.filter(r => r.kind === "pane");
  if (el) {
    const hit = panes.find(r => r.tab.linkedBrowser === el || r.tab.linkedBrowser.contains(el));
    if (hit) return hit;
  }
  return panes.find(r => r.tab === win.gBrowser.selectedTab) || panes[0] || null;
}

function moveFocus(win, dir) {
  const regs = regions(win);
  const cur = currentRegion(win, regs);
  if (!cur) return { ok: false, target: null };
  const cx = cur.r.x + cur.r.width / 2;
  const cy = cur.r.y + cur.r.height / 2;
  let best = null;
  let bestScore = Infinity;
  for (const cand of regs) {
    if (cand === cur) continue;
    const dx = cand.r.x + cand.r.width / 2 - cx;
    const dy = cand.r.y + cand.r.height / 2 - cy;
    let primary;
    let perp;
    if (dir === "right") { primary = dx; perp = Math.abs(dy); }
    else if (dir === "left") { primary = -dx; perp = Math.abs(dy); }
    else if (dir === "down") { primary = dy; perp = Math.abs(dx); }
    else { primary = -dy; perp = Math.abs(dx); }
    if (primary <= 0) continue;
    const score = primary + 2 * perp;
    if (score < bestScore) { bestScore = score; best = cand; }
  }
  if (!best) return { ok: false, target: null };
  if (best.kind === "sidebar") {
    focusSidebarElement(win);
    return { ok: true, target: "sidebar" };
  }
  const gb = win.gBrowser;
  if (gb.selectedTab !== best.tab) gb.selectedTab = best.tab;
  best.tab.linkedBrowser.focus();
  return { ok: true, target: "content", tabId: tabIdOf(best.tab) };
}

// --- split view (ported from the old AutoConfig bridge) --------------------
function setSplitOrientation(win, orientation) {
  const gb = win.gBrowser;
  const tp = gb && gb.tabpanels;
  if (!tp) return;
  if (orientation === "vertical") tp.setAttribute("data-nixfox-split", "vertical");
  else if (orientation === "horizontal") tp.setAttribute("data-nixfox-split", "horizontal");
  else tp.removeAttribute("data-nixfox-split");
  try {
    const splitter = tp.splitViewSplitter;
    if (splitter) {
      if (orientation === "vertical") splitter.setAttribute("orient", "vertical");
      else splitter.removeAttribute("orient");
    }
  } catch (_e) {}
  if (orientation === "vertical" || !orientation) {
    try {
      for (const panel of tp.querySelectorAll(".split-view-panel")) {
        panel.removeAttribute("width");
        panel.style.removeProperty("width");
        panel.style.removeProperty("height");
      }
    } catch (_e) {}
  }
}

function doSplitView(win, indexA, indexB, orientationIn, focus) {
  const gb = win.gBrowser;
  const tabs = Array.from(gb.tabs || []);
  const tabA = tabs[indexA] || gb.selectedTab;
  const tabB = tabs[indexB] || null;
  if (!tabA || !tabB || tabA === tabB) return { ok: false, error: "need two distinct tabs" };
  if (tabA.pinned || tabB.pinned) return { ok: false, error: "pinned tabs cannot be split" };
  const views = new Set();
  for (const t of [tabA, tabB]) {
    try { if (t.splitview) views.add(t.splitview); } catch (_e) {}
  }
  for (const sv of views) {
    try { sv.unsplitTabs("menu_separate"); } catch (_e) {}
  }
  const sv = gb.addTabSplitView([tabA, tabB], { trigger: "menu_add" });
  if (!sv) return { ok: false, error: "addTabSplitView failed" };
  const orientation = orientationIn === "vertical" ? "vertical" : "horizontal";
  setSplitOrientation(win, orientation);
  try { gb.selectedTab = focus === "b" ? tabB : tabA; } catch (_e) {}
  return { ok: true };
}

function doUnsplit(win) {
  const gb = win.gBrowser;
  const tab = gb.selectedTab;
  const sv = gb.activeSplitView || (tab && tab.splitview);
  if (sv) {
    try { sv.unsplitTabs("menu_separate"); } catch (_e) {}
  }
  setSplitOrientation(win, null);
  return { ok: true };
}

function getLayout(win) {
  const gb = win.gBrowser;
  const SC = win.SidebarController;
  const sb = win.document.getElementById("sidebar-box");
  const urlbar = win.document.getElementById("urlbar");
  return {
    ok: true,
    sidebar: SC && SC.isOpen && sb ? rectOf(sb) : null,
    panes: paneTabs(win).map(t => ({
      tabId: tabIdOf(t),
      rect: rectOf(t.linkedBrowser),
      active: t === gb.selectedTab,
    })),
    urlbar: urlbar ? rectOf(urlbar) : null,
    tabs: Array.from(gb.tabs).map(t => ({ tabId: tabIdOf(t), rect: rectOf(t) })),
    dpr: win.devicePixelRatio,
    screenX: win.mozInnerScreenX,
    screenY: win.mozInnerScreenY,
  };
}

// --- chrome CSS (per browser window; never the global style-sheet service,
// which would restyle every web page) ----------------------------------------
function dataUri(css) {
  return "data:text/css," + encodeURIComponent(css);
}

function syncWindowCss(win) {
  try {
    if (!win || win.closed || win.location.href !== BROWSER_XHTML) return;
    const wu = win.windowUtils;
    const rec = windowCss.get(win) || { theme: null, preview: null };
    const want = {
      theme: cssText.theme ? dataUri(cssText.theme) : null,
      preview: cssText.preview ? dataUri(cssText.preview) : null,
    };
    const themeChanged = rec.theme !== want.theme;
    // Preview must sit after theme in the cascade, so re-add it when theme changes.
    const previewChanged = themeChanged || rec.preview !== want.preview;
    if (previewChanged && rec.preview) {
      try { wu.removeSheetUsingURIString(rec.preview, wu.AUTHOR_SHEET); } catch (_e) {}
      rec.preview = null;
    }
    if (themeChanged) {
      if (rec.theme) {
        try { wu.removeSheetUsingURIString(rec.theme, wu.AUTHOR_SHEET); } catch (_e) {}
        rec.theme = null;
      }
      if (want.theme) {
        wu.loadSheetUsingURIString(want.theme, wu.AUTHOR_SHEET);
        rec.theme = want.theme;
      }
    }
    if (previewChanged && want.preview) {
      wu.loadSheetUsingURIString(want.preview, wu.AUTHOR_SHEET);
      rec.preview = want.preview;
    }
    windowCss.set(win, rec);
  } catch (_e) {}
}

function applyChromeCss() {
  for (const win of Services.wm.getEnumerator("navigator:browser")) syncWindowCss(win);
}

function dropWindowCss(win) {
  const rec = windowCss.get(win);
  windowCss.delete(win);
  if (!rec) return;
  try {
    const wu = win.windowUtils;
    if (rec.preview) wu.removeSheetUsingURIString(rec.preview, wu.AUTHOR_SHEET);
    if (rec.theme) wu.removeSheetUsingURIString(rec.theme, wu.AUTHOR_SHEET);
  } catch (_e) {}
}

function clearChromeCss() {
  cssText.theme = null;
  cssText.preview = null;
  for (const win of Array.from(windowCss.keys())) dropWindowCss(win);
}

// --- chrome keys -----------------------------------------------------------
function makeKeyHandler(win) {
  return ev => {
    try {
      if (ev.metaKey || !ev.altKey) return;
      let target = null;
      if (!ev.shiftKey && !ev.ctrlKey && DIRS[ev.code]) {
        ev.preventDefault();
        try {
          const res = moveFocus(win, DIRS[ev.code]);
          target = res.target;
        } catch (_e) {}
      }
      const info = {
        code: ev.code,
        alt: ev.altKey,
        shift: ev.shiftKey,
        ctrl: ev.ctrlKey,
        meta: false,
        target,
      };
      for (const cb of Array.from(keyListeners)) {
        try { cb(info); } catch (_e) {}
      }
    } catch (_e) {}
  };
}

function attachWindow(win) {
  try {
    if (!win || win.closed || windowHandlers.has(win)) return;
    if (win.location.href !== BROWSER_XHTML) return;
    const h = makeKeyHandler(win);
    windowHandlers.set(win, h);
    win.addEventListener("keydown", h, true);
    win.addEventListener("unload", () => {
      try { win.removeEventListener("keydown", h, true); } catch (_e) {}
      windowHandlers.delete(win);
      windowCss.delete(win);
    }, { once: true });
    syncWindowCss(win);
    applyTransparency();
  } catch (_e) {}
}

function detachAll() {
  for (const [win, h] of windowHandlers) {
    try { win.removeEventListener("keydown", h, true); } catch (_e) {}
  }
  windowHandlers.clear();
}

this.nixfox = class extends ExtensionAPI {
  onStartup() {
    extRef = this.extension;
    for (const win of Services.wm.getEnumerator("navigator:browser")) attachWindow(win);
    observer = {
      observe(subject, topic) {
        if (topic !== "domwindowopened") return;
        const win = subject;
        try {
          win.addEventListener("load", () => attachWindow(win), { once: true, capture: true });
        } catch (_e) {}
      },
    };
    Services.obs.addObserver(observer, "domwindowopened");
  }

  onShutdown(isAppShutdown) {
    if (isAppShutdown) return;
    try { if (observer) Services.obs.removeObserver(observer, "domwindowopened"); } catch (_e) {}
    observer = null;
    detachAll();
    keyListeners.clear();
    clearChromeCss();
  }

  getAPI(context) {
    extRef = context.extension;
    const guard = fn => async (...args) => {
      try {
        return await fn(...args);
      } catch (e) {
        return fail(e);
      }
    };
    const withWin = fn => guard(async (...args) => {
      const win = getWin();
      if (!win) return { ok: false, error: "no browser window" };
      return await fn(win, ...args);
    });
    return {
      nixfox: {
        sidebar: withWin((win, action, focus) => sidebarAction(win, action, !!focus)),
        focus: withWin(async (win, target) => {
          if (target === "sidebar") {
            await sidebarAction(win, "show", true);
            return { ok: true, target };
          }
          if (target === "urlbar") {
            win.gURLBar.focus();
            return { ok: true, target };
          }
          win.gBrowser.selectedBrowser.focus();
          return { ok: true, target: "content" };
        }),
        focusDirection: withWin(async (win, dir) => moveFocus(win, dir)),
        splitView: withWin(async (win, a, b, orientation, focus) =>
          doSplitView(win, a, b, orientation, focus)),
        unsplitView: withWin(async win => doUnsplit(win)),
        setSplitOrientation: withWin(async (win, o) => {
          setSplitOrientation(win, o);
          return { ok: true };
        }),
        getLayout: withWin(async win => getLayout(win)),
        setChromeCss: guard(async (slot, css) => {
          if (slot !== "theme" && slot !== "preview") return { ok: false, error: "bad slot" };
          const next = css || null;
          if (cssText[slot] === next) return { ok: true, unchanged: true };
          cssText[slot] = next;
          applyChromeCss();
          return { ok: true };
        }),
        installAddon: guard(async url => {
          if (!/^https:\/\//i.test(url)) return { ok: false, error: "https url required" };
          const install = await AddonManager.getInstallForURL(url, { telemetryInfo: { source: "nixfox" } });
          const addon = await install.install();
          return { ok: true, id: addon.id, version: addon.version };
        }),
        uninstallAddon: guard(async id => {
          if (id === SELF_ID) return { ok: false, error: "refusing to uninstall NIXFOX" };
          const addon = await AddonManager.getAddonByID(id);
          if (!addon) return { ok: false, error: "no such add-on" };
          await addon.uninstall();
          return { ok: true };
        }),
        setWindowTransparent: guard(async enabled => {
          transparent = !!enabled;
          return { ok: applyTransparency() };
        }),
        onChromeKey: new ExtensionCommon.EventManager({
          context,
          name: "nixfox.onChromeKey",
          register: fire => {
            const cb = info => fire.async(info);
            keyListeners.add(cb);
            return () => keyListeners.delete(cb);
          },
        }).api(),
      },
    };
  }
};
