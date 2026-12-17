// NIXFOX live chrome theme bridge (loaded through Firefox AutoConfig).
try {
  pref("nixfox.autoconfig.loaded", true);
} catch (_e) {}
//
// Watches the Nix-managed default-theme.css and the runtime override.css and
// mirrors their CSS variables into a <style> element in every browser window.
// That makes palette + CRT/transparency changes apply to the URL bar, toolbar,
// sidebar chrome and bezel immediately, without restarting Firefox.
var NIXFOX_LIVE_CHROME = (function () {
  const DEFAULT_CSS = "@CONFIG_DIR@/default-theme.css";
  const OVERRIDE_CSS = "@STATE_DIR@/override.css";
  const PREVIEW_CSS = "@STATE_DIR@/theme-preview.css";
  const PREVIEW_TTL_MS = 6000;
  const ACTION_FILE = "@STATE_DIR@/chrome-action";
  const SIDEBAR_ID = "nixfox_ryuzaki_dev-sidebar-action";
  const STYLE_ID = "nixfox-live-theme";
  const POLL_MS = 300;

  let lastKey = "";
  let cachedCss = "";
  const attached = new WeakSet();

  // --- Native macOS window transparency ------------------------------------
  // NSVisualEffectView ("appearance: -moz-sidebar") only gives a blurred,
  // tinted material. Clearing the NSWindow background + opaque flag via the
  // Objective-C runtime lets our semi-transparent CSS surfaces show the real,
  // unblurred windows and desktop behind Firefox.
  let nativeTried = false;
  let nativeReady = false;
  let nativeApi = null;

  function setupNative() {
    if (nativeTried) return nativeReady;
    nativeTried = true;
    try {
      const { ctypes } = ChromeUtils.importESModule(
        "resource://gre/modules/ctypes.sys.mjs"
      );
      const objc = ctypes.open("/usr/lib/libobjc.A.dylib");
      const appkit = ctypes.open("/System/Library/Frameworks/AppKit.framework/AppKit");
      const objc_getClass = objc.declare(
        "objc_getClass",
        ctypes.default_abi,
        ctypes.voidptr_t,
        ctypes.char.ptr
      );
      const sel_registerName = objc.declare(
        "sel_registerName",
        ctypes.default_abi,
        ctypes.voidptr_t,
        ctypes.char.ptr
      );
      const msg0 = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.voidptr_t,
        ctypes.voidptr_t,
        ctypes.voidptr_t
      );
      const msgU64 = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.uint64_t,
        ctypes.voidptr_t,
        ctypes.voidptr_t
      );
      const msgIdx = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.voidptr_t,
        ctypes.voidptr_t,
        ctypes.voidptr_t,
        ctypes.uint64_t
      );
      const msgVoidU8 = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.void_t,
        ctypes.voidptr_t,
        ctypes.voidptr_t,
        ctypes.uint8_t
      );
      const msgVoidId = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.void_t,
        ctypes.voidptr_t,
        ctypes.voidptr_t,
        ctypes.voidptr_t
      );
      const NSApplication = objc_getClass("NSApplication");
      const NSColor = objc_getClass("NSColor");
      const app = msg0(NSApplication, sel_registerName("sharedApplication"));
      const clear = msg0(NSColor, sel_registerName("clearColor"));
      if (!app || !clear) return false;
      nativeApi = { objc, appkit, msg0, msgU64, msgIdx, msgVoidU8, msgVoidId, app, clear, sel_registerName };
      nativeReady = true;
      try {
        pref("nixfox.autoconfig.native", true);
        pref("nixfox.autoconfig.error", "");
      } catch (_e) {}
      return true;
    } catch (e) {
      try {
        pref("nixfox.autoconfig.error", "native setup: " + e);
      } catch (_e2) {}
      return false;
    }
  }

  function nativeMakeTransparent() {
    if (!nativeReady && !setupNative()) return;
    try {
      const { msg0, msgU64, msgIdx, msgVoidU8, msgVoidId, app, clear, sel_registerName } = nativeApi;
      const windows = msg0(app, sel_registerName("windows"));
      if (!windows) return;
      const count = msgU64(windows, sel_registerName("count"));
      for (let i = 0; i < count; i++) {
        const w = msgIdx(windows, sel_registerName("objectAtIndex:"), i);
        if (!w) continue;
        try {
          msgVoidU8(w, sel_registerName("setOpaque:"), 0);
        } catch (_e) {}
        try {
          msgVoidId(w, sel_registerName("setBackgroundColor:"), clear);
        } catch (_e) {}
      }
    } catch (e) {
      try {
        pref("nixfox.autoconfig.error", "native transparent: " + e);
      } catch (_e2) {}
    }
  }

  // --- Privileged chrome actions (sidebar / focus / split view) -----------
  function setNixfoxSplitOrientation(win, orientation) {
    try {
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
    } catch (_e) {}
  }

  function executeSplitView(win, payload) {
    try {
      const gb = win.gBrowser;
      if (!gb) return;
      const tabs = Array.from(gb.tabs || []);
      const idxA = Number(payload && payload.indexA);
      const idxB = Number(payload && payload.indexB);
      let tabA = Number.isInteger(idxA) && tabs[idxA] ? tabs[idxA] : gb.selectedTab;
      let tabB = Number.isInteger(idxB) && tabs[idxB] ? tabs[idxB] : null;
      if (!tabA) tabA = gb.selectedTab;
      if (!tabA || !tabB || tabA === tabB) return;
      if (tabA.pinned || tabB.pinned) return;
      // Resolve tab references first, then dissolve any existing split views
      // containing either tab so tab index shifts cannot invalidate them.
      const views = new Set();
      for (const t of [tabA, tabB]) {
        try {
          if (t.splitview) views.add(t.splitview);
        } catch (_e) {}
      }
      for (const sv of views) {
        try {
          sv.unsplitTabs("menu_separate");
        } catch (_e) {}
      }
      const sv = gb.addTabSplitView([tabA, tabB], { trigger: "menu_add" });
      if (!sv) return;
      const orientation = payload && payload.orientation === "vertical" ? "vertical" : "horizontal";
      setNixfoxSplitOrientation(win, orientation);
      const focus = payload && payload.focus;
      const focusTab = focus === "b" ? tabB : tabA;
      try {
        gb.selectedTab = focusTab;
      } catch (_e) {}
      try {
        if (gb.tabpanels && gb.tabpanels.splitViewSplitter) {
          if (orientation === "vertical") gb.tabpanels.splitViewSplitter.setAttribute("orient", "vertical");
          else gb.tabpanels.splitViewSplitter.removeAttribute("orient");
        }
      } catch (_e) {}
    } catch (e) {
      try {
        pref("nixfox.autoconfig.error", "split-view: " + e);
      } catch (_e2) {}
    }
  }

  function executeUnsplitView(win) {
    try {
      const gb = win.gBrowser;
      if (!gb) return;
      const tab = gb.selectedTab;
      const sv = gb.activeSplitView || (tab && tab.splitview);
      if (sv) {
        try {
          sv.unsplitTabs("menu_separate");
        } catch (_e) {}
      }
      setNixfoxSplitOrientation(win, null);
    } catch (e) {
      try {
        pref("nixfox.autoconfig.error", "unsplit-view: " + e);
      } catch (_e2) {}
    }
  }

  function executeAction(win, action, payload) {
    try {
      if (action === "split-view") {
        executeSplitView(win, payload || {});
        return;
      } else if (action === "unsplit-view") {
        executeUnsplitView(win);
        return;
      } else if (action === "set-split-orientation") {
        setNixfoxSplitOrientation(win, payload && payload.orientation);
        return;
      }
      if (action === "toggle-sidebar") {
        if (win.SidebarController) win.SidebarController.toggle(SIDEBAR_ID);
      } else if (action === "show-sidebar") {
        if (win.SidebarController) win.SidebarController.show(SIDEBAR_ID);
      } else if (action === "hide-sidebar") {
        try {
          if (win.SidebarController) {
            if (win.SidebarController.isOpen) win.SidebarController.toggle(SIDEBAR_ID);
          }
        } catch (_e) {}
        try {
          if (win.gBrowser && win.gBrowser.selectedBrowser) {
            win.gBrowser.selectedBrowser.focus();
          }
        } catch (_e) {}
      } else if (action === "focus-sidebar") {
        try {
          if (win.SidebarController) {
            const sc = win.SidebarController;
            if (!sc.isOpen) sc.show(SIDEBAR_ID);
            const focusBrowser = () => {
              try {
                const sb = sc.browser || win.document.getElementById("sidebar");
                if (!sb) return;
                try { win.focus(); } catch (_e0) {}
                try { sb.focus(); } catch (_e1) {}
                const wrapDoc =
                  sb.contentDocument || (sb.contentWindow && sb.contentWindow.document);
                const inner =
                  wrapDoc &&
                  (wrapDoc.getElementById("webext-panels-browser") ||
                    wrapDoc.querySelector("browser"));
                if (inner) {
                  try { inner.focus(); } catch (_e2) {}
                  try {
                    if (inner.contentWindow) inner.contentWindow.focus();
                  } catch (_e3) {}
                  try {
                    const innerDoc =
                      inner.contentDocument ||
                      (inner.contentWindow && inner.contentWindow.document);
                    const tree = innerDoc && innerDoc.getElementById("tree");
                    if (tree) tree.focus();
                  } catch (_e4) {}
                }
              } catch (_e5) {}
            };
            focusBrowser();
            win.setTimeout(focusBrowser, 90);
          }
        } catch (_e) {}
      } else if (action === "focus-content") {
        try {
          if (win.gBrowser && win.gBrowser.selectedBrowser) {
            win.gBrowser.selectedBrowser.focus();
          }
        } catch (_e) {}
      }
    } catch (e) {
      try {
        pref("nixfox.autoconfig.error", "action " + action + ": " + e);
      } catch (_e2) {}
    }
  }

  function mtimeKey(path) {
    try {
      const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      file.initWithPath(path);
      if (!file.exists()) return "0";
      return String(file.lastModifiedTime) + ":" + String(file.fileSize);
    } catch (_e) {
      return "0";
    }
  }

  function readText(path) {
    try {
      const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      file.initWithPath(path);
      if (!file.exists()) return "";
      const stream = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(
        Ci.nsIFileInputStream
      );
      stream.init(file, 0x01, 0, 0);
      const sis = Cc["@mozilla.org/scriptableinputstream;1"].createInstance(
        Ci.nsIScriptableInputStream
      );
      sis.init(stream);
      let out = "";
      let available = 0;
      while ((available = sis.available()) > 0) {
        const chunk = sis.read(available);
        if (!chunk) break;
        out += chunk;
      }
      sis.close();
      stream.close();
      return out;
    } catch (_e) {
      return "";
    }
  }

  function previewKey() {
    try {
      const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      file.initWithPath(PREVIEW_CSS);
      if (!file.exists()) return "0";
      const mtime = file.lastModifiedTime;
      if (Math.abs(Date.now() - mtime / 1000) > PREVIEW_TTL_MS) return "stale";
      return String(mtime) + ":" + String(file.fileSize);
    } catch (_e) {
      return "0";
    }
  }

  function currentCss() {
    const pKey = previewKey();
    const key = mtimeKey(DEFAULT_CSS) + "|" + mtimeKey(OVERRIDE_CSS) + "|" + pKey;
    if (key !== lastKey) {
      lastKey = key;
      let css = readText(DEFAULT_CSS) + "\n" + readText(OVERRIDE_CSS);
      if (pKey !== "0" && pKey !== "stale") css += "\n" + readText(PREVIEW_CSS);
      cachedCss = css;
    }
    return cachedCss;
  }

  function apply(win) {
    if (!win || win.closed) return;
    try {
      const doc = win.document;
      if (!doc || !doc.documentElement) return;
      const css = currentCss();
      if (!css) return;
      let style = doc.getElementById(STYLE_ID);
      if (!style) {
        style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
        style.id = STYLE_ID;
        (doc.head || doc.documentElement).appendChild(style);
      }
      if (style.textContent !== css) style.textContent = css;
    } catch (_e) {
      try {
        pref("nixfox.autoconfig.error", "apply: " + _e);
      } catch (_e2) {}
    }
  }

  function attach(win) {
    try {
      if (!win || attached.has(win)) return;
      if (win.location.href !== "chrome://browser/content/browser.xhtml") return;
      attached.add(win);
      apply(win);
      nativeMakeTransparent();
      let lastAction = "";
      // Do not replay a stale action from a previous session on startup.
      try {
        lastAction = readText(ACTION_FILE).trim();
      } catch (_e0) {}
      const timer = win.setInterval(() => {
        if (win.closed) {
          win.clearInterval(timer);
          return;
        }
        apply(win);
        // Consume queued chrome actions (once per token, in the focused window).
        try {
          const token = readText(ACTION_FILE).trim();
          if (token && token !== lastAction) {
            lastAction = token;
            if (win.document && win.document.hasFocus()) {
              const p1 = token.indexOf("|");
              const rest = p1 >= 0 ? token.slice(p1 + 1) : token;
              const p2 = rest.indexOf("|");
              const action = (p2 >= 0 ? rest.slice(0, p2) : rest).trim();
              let payload = {};
              if (p2 >= 0) {
                try {
                  payload = JSON.parse(rest.slice(p2 + 1));
                } catch (_eParse) {
                  payload = {};
                }
              }
              if (action) executeAction(win, action, payload);
            }
          }
        } catch (_e) {}
        // Re-assert native transparency for newly created NSWindows.
        if (nativeReady) nativeMakeTransparent();
      }, POLL_MS);
    } catch (_e) {
      try {
        pref("nixfox.autoconfig.error", "attach: " + _e);
      } catch (_e2) {}
    }
  }

  // Attach to windows already open (e.g. on script injection) and to future
  // browser windows.
  try {
    const wm = Cc["@mozilla.org/appshell/window-mediator;1"].getService(
      Ci.nsIWindowMediator
    );
    const e = wm.getEnumerator("navigator:browser");
    while (e.hasMoreElements()) attach(e.getNext());
  } catch (_e) {}

  try {
    const observer = {
      observe(subject, topic) {
        if (topic !== "domwindowopened") return;
        const win = subject;
        const check = () => {
          try {
            if (win.location.href === "chrome://browser/content/browser.xhtml") {
              attach(win);
            }
          } catch (_e) {}
        };
        try {
          win.addEventListener("load", check, { once: true, capture: true });
        } catch (_e) {}
      },
    };
    Cc["@mozilla.org/observer-service;1"]
      .getService(Ci.nsIObserverService)
      .addObserver(observer, "domwindowopened");
    this._nixfoxObserver = observer;
  } catch (_e) {}

  return { apply, currentCss };
})();
