"use strict";
/* global ExtensionAPI, ExtensionCommon, Services, ChromeUtils, Cc, Ci */

const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");

const SIDEBAR_ID = "nixfox_ryuzaki_dev-sidebar-action";
const SELF_ID = "nixfox@ryuzaki.dev";
const BROWSER_XHTML = "chrome://browser/content/browser.xhtml";
const DIRS = { KeyH: "left", KeyJ: "down", KeyK: "up", KeyL: "right" };
// Terminal toggles, matched by e.code in EVERY mode (Option+x/b/s would type
// ≈ ∫ ß on macOS); forwarded to the background as `command`.
const TERM_KEYS = { KeyX: "terminal-float", KeyB: "terminal-bottom", KeyS: "terminal-side" };

const keyListeners = new Set();
const windowHandlers = new Map(); // win -> keydown handler
const cssText = { theme: null, preview: null };
const windowCss = new Map(); // win -> { theme: uriString|null, preview: uriString|null }
let sidebarQueue = Promise.resolve();
let transparent = true;
let extRef = null;
let observer = null;

const fail = e => ({ ok: false, error: String((e && e.message) || e) });

function testMode() {
  try { return Services.prefs.getBoolPref("nixfox.test.allowLoopbackInstall", false); } catch (_e) { return false; }
}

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

// --- IDE chrome: bufferline + floating address prompt -----------------------
// The horizontal tab strip is replaced by a thin nvim-bufferline-style bar, and
// the permanent toolbar by an on-demand float (the real #urlbar, so autocomplete
// keeps working). All driven by events: no timers other than short one-shot
// blur/Enter debounces.
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const pendingReady = new Map(); // win -> observer waiting for delayed startup
const ideState = new Map(); // win -> { bar, listeners: [[target, type, fn, cap]], raf, promptTimers }
const BUF_EVENTS = ["TabOpen", "TabClose", "TabSelect", "TabMove", "TabAttrModified", "TabPinned", "TabUnpinned", "TabHide", "TabShow"];

function bufferTabs(win) {
  return Array.from(win.gBrowser.tabs).filter(t => !t.closing && !t.hidden);
}

function bufferTitle(tab) {
  const raw = String(tab.label || (tab.linkedBrowser && tab.linkedBrowser.currentURI && tab.linkedBrowser.currentURI.spec) || "");
  const t = raw.replace(/^https?:\/\//, "").trim() || "[No Name]";
  return t.length > 24 ? t.slice(0, 23) + "\u2026" : t;
}

function renderBufferline(win) {
  const st = ideState.get(win);
  if (!st || win.closed) return;
  st.raf = 0;
  const doc = win.document;
  const bar = st.bar;
  const tabs = bufferTabs(win);
  const sel = win.gBrowser.selectedTab;
  while (bar.firstChild) bar.firstChild.remove();
  const mk = (cls, text, parent) => {
    const el = doc.createElementNS(XHTML_NS, "span");
    el.className = cls;
    el.textContent = text;
    parent.appendChild(el);
    return el;
  };
  let activeEl = null;
  tabs.forEach((tab, i) => {
    const b = doc.createElementNS(XHTML_NS, "div");
    b.className = "nf-buf";
    b.setAttribute("data-index", String(i));
    if (tab === sel) { b.classList.add("active"); activeEl = b; }
    if (tab.pinned) b.classList.add("pinned");
    if (tab.hasAttribute("busy")) b.classList.add("busy");
    if (tab.hasAttribute("pending")) b.classList.add("discarded");
    b._nfTab = tab;
    mk("nf-buf-num", String(i + 1), b);
    mk("nf-buf-title", bufferTitle(tab), b);
    // markers: loading, audio/muted, pinned, attention (modified)
    if (tab.hasAttribute("busy")) mk("nf-buf-mk nf-buf-busy", "\u25CC", b);
    if (tab.hasAttribute("muted")) mk("nf-buf-mk nf-buf-audio", "\u2715\u266A", b);
    else if (tab.hasAttribute("soundplaying")) mk("nf-buf-mk nf-buf-audio", "\u266A", b);
    if (tab.pinned) mk("nf-buf-mk nf-buf-pin", "\u25C6", b);
    if (tab.hasAttribute("attention")) mk("nf-buf-mk nf-buf-mod", "\u25CF", b);
    mk("nf-buf-close", "\u00D7", b);
    bar.appendChild(b);
  });
  if (activeEl) {
    try { activeEl.scrollIntoView({ inline: "nearest", block: "nearest" }); } catch (_e) {}
  }
}

function scheduleBufferline(win) {
  const st = ideState.get(win);
  if (!st || st.raf) return;
  st.raf = win.requestAnimationFrame(() => renderBufferline(win));
}

function promptHide(win, restoreFocus) {
  const root = win.document.documentElement;
  const st = ideState.get(win);
  if (st) { try { win.clearTimeout(st.blurTimer); } catch (_e) {} }
  if (!root.hasAttribute("nixfox-prompt")) return false;
  root.removeAttribute("nixfox-prompt");
  try { win.gURLBar.view.close(); } catch (_e) {}
  try { win.gURLBar.handleRevert(); } catch (_e) {}
  if (restoreFocus) {
    try { win.gBrowser.selectedBrowser.focus(); } catch (_e) {}
  }
  return true;
}

function promptShow(win, initial) {
  const root = win.document.documentElement;
  root.setAttribute("nixfox-prompt", "1");
  const u = win.gURLBar;
  u.focus();
  if (typeof initial === "string") {
    u.value = initial;
    u.startQuery && u.startQuery({ searchString: initial });
    try { u.inputField.setSelectionRange(initial.length, initial.length); } catch (_e) {}
  } else {
    try { u.select(); } catch (_e) {}
  }
  return { ok: true, visible: true };
}

function addressPrompt(win, action, initial) {
  const visible = win.document.documentElement.hasAttribute("nixfox-prompt");
  if (action === "toggle") action = visible ? "hide" : "show";
  if (action === "hide") return { ok: true, visible: false, was: promptHide(win, true) };
  if (action === "show") return promptShow(win, initial);
  return { ok: false, error: "bad action " + action };
}

function setupIde(win) {
  if (ideState.has(win)) return;
  const doc = win.document;
  const toolbox = doc.getElementById("navigator-toolbox");
  const nav = doc.getElementById("nav-bar");
  if (!toolbox || !win.gBrowser) return;
  const bar = doc.createElementNS(XHTML_NS, "div");
  bar.id = "nixfox-bufferline";
  toolbox.insertBefore(bar, nav || toolbox.firstChild);
  const st = { bar, listeners: [], raf: 0, blurTimer: 0 };
  ideState.set(win, st);
  const on = (target, type, fn, cap) => {
    target.addEventListener(type, fn, cap);
    st.listeners.push([target, type, fn, cap]);
  };
  const rebuild = () => scheduleBufferline(win);
  const tc = win.gBrowser.tabContainer;
  for (const ev of BUF_EVENTS) on(tc, ev, rebuild, false);
  on(bar, "click", ev => {
    const b = ev.target.closest && ev.target.closest(".nf-buf");
    if (!b || ev.button !== 0) return;
    if (ev.target.classList.contains("nf-buf-close")) win.gBrowser.removeTab(b._nfTab, { animate: false });
    else win.gBrowser.selectedTab = b._nfTab;
  }, false);
  on(bar, "auxclick", ev => {
    const b = ev.target.closest && ev.target.closest(".nf-buf");
    if (b && ev.button === 1) { ev.preventDefault(); win.gBrowser.removeTab(b._nfTab, { animate: false }); }
  }, false);
  // Address prompt: Enter / Escape / blur dismiss it; Cmd/Ctrl+L opens it.
  const hideSoon = () => {
    try { win.clearTimeout(st.blurTimer); } catch (_e) {}
    st.blurTimer = win.setTimeout(() => promptHide(win, true), 60);
  };
  on(win, "keydown", ev => {
    const root = doc.documentElement;
    if (root.hasAttribute("nixfox-prompt")) {
      if (ev.key === "Escape") { promptHide(win, true); ev.preventDefault(); ev.stopPropagation(); }
      else if (ev.key === "Enter") hideSoon();
      return;
    }
    if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey && ev.code === "KeyL") {
      ev.preventDefault(); ev.stopPropagation();
      promptShow(win);
    }
  }, true);
  const input = win.gURLBar && win.gURLBar.inputField;
  if (input) {
    on(input, "blur", () => {
      if (!doc.documentElement.hasAttribute("nixfox-prompt")) return;
      try { win.clearTimeout(st.blurTimer); } catch (_e) {}
      st.blurTimer = win.setTimeout(() => {
        if (win.gURLBar.focused) return;
        promptHide(win, false);
      }, 120);
    }, false);
  }
  renderBufferline(win);
}

// gBrowser/gURLBar exist only after the window's delayed startup; the first
// window is usually seen by onStartup before that.
function whenBrowserReady(win, fn) {
  if (win.gBrowserInit && win.gBrowserInit.delayedStartupFinished) {
    fn();
    return;
  }
  const obs = {
    observe(subject, topic) {
      if (subject !== win) return;
      try { Services.obs.removeObserver(obs, "browser-delayed-startup-finished"); } catch (_e) {}
      pendingReady.delete(win);
      if (!win.closed) fn();
    },
  };
  pendingReady.set(win, obs);
  Services.obs.addObserver(obs, "browser-delayed-startup-finished");
}

function teardownIde(win) {
  const pend = pendingReady.get(win);
  if (pend) {
    pendingReady.delete(win);
    try { Services.obs.removeObserver(pend, "browser-delayed-startup-finished"); } catch (_e) {}
  }
  const st = ideState.get(win);
  if (!st) return;
  ideState.delete(win);
  try { if (st.raf) win.cancelAnimationFrame(st.raf); } catch (_e) {}
  try { win.clearTimeout(st.blurTimer); } catch (_e) {}
  for (const [target, type, fn, cap] of st.listeners) {
    try { target.removeEventListener(type, fn, cap); } catch (_e) {}
  }
  try { win.document.documentElement.removeAttribute("nixfox-prompt"); } catch (_e) {}
  try { st.bar.remove(); } catch (_e) {}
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
      let command = null;
      if (!ev.shiftKey && !ev.ctrlKey && TERM_KEYS[ev.code]) {
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.repeat) return;
        command = TERM_KEYS[ev.code];
      }
      const info = {
        command,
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
      teardownIde(win);
    }, { once: true });
    syncWindowCss(win);
    whenBrowserReady(win, () => {
      try { setupIde(win); } catch (e) {
        try { Services.prefs.setStringPref("nixfox.ide.error", String(e)); } catch (_e) {}
      }
    });
    applyTransparency();
  } catch (_e) {}
}

function detachAll() {
  for (const [win, h] of windowHandlers) {
    try { win.removeEventListener("keydown", h, true); } catch (_e) {}
  }
  windowHandlers.clear();
  for (const win of new Set([...ideState.keys(), ...pendingReady.keys()])) teardownIde(win);
}

// --- chrome hints (browser UI) ---------------------------------------------
const HINT_ALPHA = "asdfghjklqwertyuiopzxcvbnm";
const HINT_TIMEOUT_MS = 10000;
const HINT_PAGE = 20; // rows of the stacked tab picker per page
const chromeHintState = new Map(); // win -> state
const hintEndListeners = new Set();

function hintLabels(n) {
  const L = HINT_ALPHA.length;
  let level = HINT_ALPHA.split("");
  const keep = [];
  while (keep.length + level.length < n) {
    const need = n - keep.length - level.length;
    const m = Math.min(level.length, Math.ceil(need / (L - 1)));
    for (let i = 0; i < level.length - m; i++) keep.push(level[i]);
    const next = [];
    for (let i = level.length - m; i < level.length; i++) {
      for (let j = 0; j < L; j++) next.push(level[i] + HINT_ALPHA[j]);
    }
    level = next;
  }
  return keep.concat(level).slice(0, n);
}

function chromeHintTargets(win) {
  const doc = win.document;
  const seen = new Set();
  const out = [];
  const add = (el, kind) => {
    if (!el || seen.has(el)) return false;
    seen.add(el);
    try {
      if (el.hidden || el.disabled || el.collapsed) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 ||
          r.top > win.innerHeight || r.left > win.innerWidth) return false;
      const cs = win.getComputedStyle(el);
      if (cs.visibility !== "visible" || cs.display === "none" || cs.opacity === "0") return false;
      out.push({ el, kind, r });
      return true;
    } catch (_e) { return false; }
  };
  const tabs = Array.from(win.gBrowser.tabs || []);
  const listed = [];
  tabs.forEach((tab, i) => {
    if (!add(tab, "tab:" + i) && !tab.hidden) listed.push({ el: tab, kind: "tab:" + i, list: true });
  });
  add(doc.getElementById("urlbar"), "urlbar");
  const sel = [
    "#navigator-toolbox toolbarbutton",
    "#navigator-toolbox .bookmark-item",
    "#navigator-toolbox .webextension-browser-action",
    "#sidebar-box toolbarbutton",
    "#sidebar-main toolbarbutton",
  ].join(",");
  for (const el of doc.querySelectorAll(sel)) {
    if (el.closest("tab") || el.closest("#urlbar")) continue;
    add(el, "button");
  }
  return { fixed: out, listed };
}

function chromeHintsHide(win, restoreFocus) {
  const st = chromeHintState.get(win);
  if (!st) return false;
  chromeHintState.delete(win);
  try { win.clearTimeout(st.timer); } catch (_e) {}
  for (const [type, fn, cap] of st.listeners) {
    try { (type === "TabSelect" ? win.gBrowser.tabContainer : win).removeEventListener(type, fn, cap); } catch (_e) {}
  }
  try { st.box.remove(); } catch (_e) {}
  if (restoreFocus) {
    try { win.gBrowser.selectedBrowser.focus(); } catch (_e) {}
  }
  for (const cb of Array.from(hintEndListeners)) {
    try { cb({}); } catch (_e) {}
  }
  return true;
}

function chromeHintsActivate(win, t) {
  const el = t.el;
  if (t.kind.startsWith("tab:")) {
    win.gBrowser.selectedTab = el;
    try { win.gBrowser.selectedBrowser.focus(); } catch (_e) {}
    return;
  }
  if (t.kind === "urlbar") {
    promptShow(win);
    return;
  }
  if (typeof el.doCommand === "function" && (el.hasAttribute("oncommand") || el.hasAttribute("command"))) {
    el.doCommand();
  } else {
    el.click();
  }
}

// Rebuild the label overlay for the current page of the tab picker.
function chromeHintsRender(win, st) {
  const doc = win.document;
  while (st.box.firstChild) st.box.firstChild.remove();
  const pages = Math.max(1, Math.ceil(st.listed.length / HINT_PAGE));
  st.page = Math.max(0, Math.min(pages - 1, st.page));
  const rows = st.listed.slice(st.page * HINT_PAGE, (st.page + 1) * HINT_PAGE);
  const targets = st.fixed.map(t => ({ ...t })).concat(rows.map((t, i) => ({
    ...t, r: { left: 16, top: 90 + 22 * i, width: 0, height: 0 },
  })));
  const labels = hintLabels(targets.length);
  const X = "http://www.w3.org/1999/xhtml";
  st.entries = targets.map((t, i) => {
    const tag = doc.createElementNS(X, "div");
    tag.className = "nixfox-chrome-hint";
    tag.setAttribute("data-target", t.kind);
    tag.textContent = labels[i];
    tag.style.cssText =
      "position:absolute;transform:translate(-50%,-50%);padding:1px 4px;font:700 11px monospace;" +
      "line-height:1.2;white-space:nowrap;background:var(--nf-accent,#ffbb00);color:var(--nf-bg,#0a0a08);" +
      "border:1px solid var(--nf-bg,#0a0a08);box-shadow:0 0 8px var(--nf-accent,#ffbb00);" +
      "left:" + Math.round(t.r.left + Math.min(t.r.width / 2, 24)) + "px;" +
      "top:" + Math.round(t.r.top + t.r.height / 2) + "px;";
    st.box.appendChild(tag);
    if (t.list) {
      const title = doc.createElementNS(X, "div");
      title.className = "nixfox-chrome-hint-title";
      title.textContent = String(t.el.label || (t.el.linkedBrowser && t.el.linkedBrowser.currentURI.spec) || "tab").slice(0, 60);
      title.style.cssText =
        "position:absolute;transform:translateY(-50%);padding:1px 6px;font:11px monospace;white-space:nowrap;" +
        "background:var(--nf-bg,#0a0a08);color:var(--nf-accent,#ffbb00);border:1px solid var(--nf-accent,#ffbb00);" +
        "left:" + (t.r.left + 18) + "px;top:" + Math.round(t.r.top) + "px;";
      st.box.appendChild(title);
    }
    return { label: labels[i], tag, target: t };
  });
  if (pages > 1) {
    const info = doc.createElementNS(X, "div");
    info.className = "nixfox-chrome-hint-page";
    info.textContent = "tabs " + (st.page + 1) + "/" + pages + "  (Down/Up: page)";
    info.style.cssText =
      "position:absolute;left:16px;top:" + (90 + 22 * rows.length + 8) + "px;padding:1px 6px;font:11px monospace;" +
      "background:var(--nf-bg,#0a0a08);color:var(--nf-accent,#ffbb00);border:1px solid var(--nf-accent,#ffbb00);";
    st.box.appendChild(info);
  }
  st.buffer = "";
}

function chromeHintsRefresh(st) {
  for (const e of st.entries) {
    e.tag.style.opacity = !st.buffer || e.label.startsWith(st.buffer) ? "1" : "0.25";
  }
}

function chromeHintsArm(win, st) {
  try { win.clearTimeout(st.timer); } catch (_e) {}
  st.timer = win.setTimeout(() => chromeHintsHide(win, true), HINT_TIMEOUT_MS);
}

// Feed one key to the active chrome hints (from the chrome capture listener,
// or forwarded by the content script that owns keyboard focus).
function chromeHintsKey(win, key) {
  const st = chromeHintState.get(win);
  if (!st) return { ok: true, active: false };
  chromeHintsArm(win, st);
  if (key === "Escape") {
    chromeHintsHide(win, true);
    return { ok: true, active: false };
  }
  if (key === "ArrowDown" || key === "PageDown" || key === "ArrowUp" || key === "PageUp") {
    st.page += key === "ArrowDown" || key === "PageDown" ? 1 : -1;
    chromeHintsRender(win, st);
    return { ok: true, active: true };
  }
  if (key === "Backspace") {
    if (st.buffer) {
      st.buffer = st.buffer.slice(0, -1);
      chromeHintsRefresh(st);
      return { ok: true, active: true };
    }
    chromeHintsHide(win, true);
    return { ok: true, active: false };
  }
  if (typeof key !== "string" || key.length !== 1) return { ok: true, active: true };
  const next = st.buffer + key.toLowerCase();
  const hits = st.entries.filter(e => e.label.startsWith(next));
  if (!hits.length) return { ok: true, active: true };
  const exact = hits.find(e => e.label === next);
  if (exact) {
    chromeHintsHide(win, false);
    try { chromeHintsActivate(win, exact.target); } catch (_e) {}
    return { ok: true, active: false };
  }
  st.buffer = next;
  chromeHintsRefresh(st);
  return { ok: true, active: true };
}

function chromeHintsShow(win) {
  chromeHintsHide(win, false);
  const doc = win.document;
  const { fixed, listed } = chromeHintTargets(win);
  if (!fixed.length && !listed.length) return { ok: false, error: "no chrome targets" };
  const cmp = (a, b) => (Math.abs(a.r.top - b.r.top) > 6 ? a.r.top - b.r.top : a.r.left - b.r.left);
  fixed.sort(cmp);
  const box = doc.createXULElement("box");
  box.id = "nixfox-chrome-hints";
  box.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
  const sel = win.gBrowser.selectedTab;
  const selIdx = listed.findIndex(t => t.el === sel);
  const st = {
    box, fixed, listed, entries: [], buffer: "", timer: 0, listeners: [],
    page: selIdx < 0 ? 0 : Math.floor(selIdx / HINT_PAGE),
  };
  const end = () => chromeHintsHide(win, false);
  const onKey = ev => {
    try {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const k = ev.key;
      const nav = k === "ArrowDown" || k === "ArrowUp" || k === "PageDown" || k === "PageUp";
      if (k !== "Escape" && k !== "Backspace" && !nav && (typeof k !== "string" || k.length !== 1)) return;
      ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation();
      chromeHintsKey(win, k);
    } catch (_e) {}
  };
  // Any mouse press, window deactivation or tab switch ends the mode.
  st.listeners = [
    ["keydown", onKey, true],
    ["mousedown", end, true],
    ["deactivate", end, true],
    ["TabSelect", end, false],
  ];
  chromeHintsRender(win, st);
  doc.documentElement.appendChild(box);
  for (const [type, fn, cap] of st.listeners) {
    (type === "TabSelect" ? win.gBrowser.tabContainer : win).addEventListener(type, fn, cap);
  }
  chromeHintState.set(win, st);
  chromeHintsArm(win, st);
  // Key events from remote content reach chrome capture listeners only when
  // the chrome side has focus; otherwise the content script forwards keys.
  try { win.focus(); } catch (_e) {}
  try { Services.focus.clearFocus(win); } catch (_e) {}
  return { ok: true, count: st.entries.length };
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
    for (const win of Array.from(chromeHintState.keys())) chromeHintsHide(win, false);
    hintEndListeners.clear();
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
            promptShow(win);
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
        testMode: guard(async () => testMode()),
        confirm: withWin(async (win, title, message) => {
          // Chrome-side prompt a web page cannot script. Tests auto-accept
          // only when BOTH test prefs are set (never in a real profile).
          if (testMode() && Services.prefs.getBoolPref("nixfox.test.autoConfirm", false)) return true;
          const flags = Services.prompt.STD_YES_NO_BUTTONS | Services.prompt.BUTTON_POS_1_DEFAULT;
          return Services.prompt.confirmEx(win, String(title), String(message), flags, null, null, null, null, {}) === 0;
        }),
        installAddon: guard(async (url, hash) => {
          let u;
          try { u = Services.io.newURI(String(url)); } catch (_e) { return { ok: false, error: "bad url" }; }
          const amo = u.scheme === "https" && u.hostPort === "addons.mozilla.org" && !u.userPass;
          // Test-only: loopback fixture server, only under the test pref.
          const loopbackOk = testMode() && u.scheme === "http" && u.host === "127.0.0.1";
          if (!amo && !loopbackOk) return { ok: false, error: "only addons.mozilla.org installs are allowed" };
          if (!/^sha256:[0-9a-f]{64}$/i.test(String(hash || ""))) return { ok: false, error: "sha256 hash required" };
          const install = await AddonManager.getInstallForURL(u.spec, {
            hash: String(hash).toLowerCase(),
            telemetryInfo: { source: "nixfox" },
          });
          const addon = await install.install();
          return { ok: true, id: addon.id, version: addon.version };
        }),
        uninstallAddon: guard(async id => {
          if (id === SELF_ID) return { ok: false, error: "refusing to uninstall NIXFOX" };
          const addon = await AddonManager.getAddonByID(id);
          if (!addon) return { ok: false, error: "no such add-on" };
          if (addon.isSystem || addon.isBuiltin) return { ok: false, error: "refusing system/built-in add-on" };
          if (!(addon.permissions & AddonManager.PERM_CAN_UNINSTALL)) return { ok: false, error: "add-on cannot be uninstalled" };
          await addon.uninstall();
          return { ok: true };
        }),
        setAddonEnabled: guard(async (id, enabled) => {
          // browser.management.setEnabled refuses extensions outside enterprise policy.
          if (id === SELF_ID) return { ok: false, error: "refusing to toggle NIXFOX" };
          const addon = await AddonManager.getAddonByID(id);
          if (!addon) return { ok: false, error: "no such add-on" };
          if (addon.isSystem || addon.isBuiltin) return { ok: false, error: "refusing system/built-in add-on" };
          const need = enabled ? AddonManager.PERM_CAN_ENABLE : AddonManager.PERM_CAN_DISABLE;
          if (!(addon.permissions & need)) return { ok: false, error: "add-on cannot be " + (enabled ? "enabled" : "disabled") };
          if (enabled) await addon.enable();
          else await addon.disable();
          return { ok: true, enabled: !addon.userDisabled };
        }),
        chromeHints: withWin(async (win, action, key) => {
          if (action === "key") return chromeHintsKey(win, key);
          if (action === "hide") return { ok: true, hidden: chromeHintsHide(win, true) };
          return chromeHintsShow(win);
        }),
        addressPrompt: withWin(async (win, action, initial) => addressPrompt(win, action, initial)),
        setWindowTransparent: guard(async enabled => {
          transparent = !!enabled;
          return { ok: applyTransparency() };
        }),
        onChromeHintsEnd: new ExtensionCommon.EventManager({
          context,
          name: "nixfox.onChromeHintsEnd",
          register: fire => {
            const cb = info => fire.async(info);
            hintEndListeners.add(cb);
            return () => hintEndListeners.delete(cb);
          },
        }).api(),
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
