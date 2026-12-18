/* NIXFOX hint support, page-world half (document_start, all frames).
 *
 * Wraps EventTarget.prototype.addEventListener through Firefox's Xray API
 * (exportFunction on window.wrappedJSObject): no inline <script>, no CSP
 * report, no page-visible globals. Element targets of click/mousedown/
 * pointerdown/mouseup listeners are recorded in a WeakSet kept in the content-
 * script global (globalThis.__nfClickTargets, shared with shared/hints.js, not
 * page-visible); nothing is ever written to the page DOM (custom-element
 * constructors may not add attributes). If anything is unavailable nothing happens and
 * hints fall back to the cursor:pointer heuristic.
 */
(function () {
  "use strict";
  try {
    if (!/^(https?|file):$/.test(location.protocol)) return;
    if (typeof exportFunction !== "function" || !window.wrappedJSObject) return;
    const w = window.wrappedJSObject;
    const proto = w.EventTarget.prototype;
    const orig = proto.addEventListener;
    if (typeof orig !== "function") return;
    const targets = globalThis.__nfClickTargets || (globalThis.__nfClickTargets = new WeakSet());
    const types = { click: 1, mousedown: 1, pointerdown: 1, mouseup: 1 };
    // Same arity as the native method (length 2); exportFunction names it
    // and gives it a native-looking toString.
    exportFunction(
      function addEventListener(type, listener) {
        try {
          const t = this;
          if (
            types[type] === 1 &&
            t &&
            t.nodeType === 1 &&
            t !== document.documentElement &&
            t !== document.body
          ) {
            targets.add(t);
          }
        } catch (_e) {}
        return Reflect.apply(orig, this, arguments);
      },
      proto,
      { defineAs: "addEventListener" }
    );
  } catch (_e) {}
})();
