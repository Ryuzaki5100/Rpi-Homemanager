// NIXFOX AutoConfig bridge (loaded through Firefox AutoConfig).
try {
  pref("nixfox.autoconfig.loaded", true);
} catch (_e) {}
//
// Reduced to a one-shot: make the first browser window's NSWindow transparent
// as early as possible. Everything else (chrome CSS, sidebar/focus/split view,
// per-window transparency, chrome keys) lives in the browser.nixfox WebExtension
// Experiment API (extension/experiments/nixfox). No timers, no file polling.
var NIXFOX_LIVE_CHROME = (function () {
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

  let done = false;
  function attach(win) {
    try {
      if (done || !win) return;
      if (win.location.href !== "chrome://browser/content/browser.xhtml") return;
      done = true;
      nativeMakeTransparent();
    } catch (_e) {
      try {
        pref("nixfox.autoconfig.error", "attach: " + _e);
      } catch (_e2) {}
    }
  }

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
        if (topic !== "domwindowopened" || done) return;
        const win = subject;
        try {
          win.addEventListener("load", () => attach(win), { once: true, capture: true });
        } catch (_e) {}
      },
    };
    Cc["@mozilla.org/observer-service;1"]
      .getService(Ci.nsIObserverService)
      .addObserver(observer, "domwindowopened");
    this._nixfoxObserver = observer;
  } catch (_e) {}

  return { nativeMakeTransparent };
})();
