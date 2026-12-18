/*
 * NIXFOX overlay input gate (document_start, before any page script runs).
 *
 * The overlay lives in a closed shadow root, but key/input events from its
 * fields still bubble to the PAGE (retargeted to the host). A page with its own
 * single-key shortcuts then preventDefaults letters (`r`, `j`, `/`...) before the
 * overlay sees them. This gate registers the first window-capture listener,
 * runs the overlay's own handlers itself (registered through NixfoxGate.on),
 * then stops the event so the page never sees it. Trusted events only; the
 * overlay host is identified by identity, not by id.
 */
(() => {
  "use strict";
  if (window.NixfoxGate) return;
  const TYPES = [
    "keydown", "keyup", "keypress", "beforeinput", "input", "textInput",
    "compositionstart", "compositionupdate", "compositionend",
  ];
  let host = null;
  let shadow = null;
  const windowFns = []; // [type, fn, capture]
  const innerFns = new Map(); // el -> [[type, fn, capture]]

  function run(list, type, el, e, capture) {
    for (const [t, fn, cap] of list) {
      if (t !== type || !!cap !== capture) continue;
      try { fn.call(el, e); } catch (_e) {}
      if (e.__nfStopImmediate) return true;
    }
    return false;
  }

  const gate = (e) => {
    if (!host || e.target !== host) return;
    if (!e.isTrusted) {
      // page-synthesized events aimed at the overlay: never delivered anywhere
      e.stopImmediatePropagation();
      return;
    }
    // window-level overlay handlers (capture) first
    run(windowFns, e.type, window, e, true);
    const inner = shadow && shadow.activeElement;
    if (inner) {
      const chain = [];
      for (let n = inner; n && n !== shadow; n = n.parentNode) chain.push(n);
      for (let i = chain.length - 1; i >= 0; i--) run(innerFns.get(chain[i]) || [], e.type, chain[i], e, true);
      for (let i = 0; i < chain.length; i++) run(innerFns.get(chain[i]) || [], e.type, chain[i], e, false);
    }
    run(windowFns, e.type, window, e, false);
    e.stopImmediatePropagation();
  };
  for (const t of TYPES) window.addEventListener(t, gate, true);

  window.NixfoxGate = {
    setHost(h, s) { host = h; shadow = s; },
    on(target, type, fn, capture) {
      const cap = capture === true || (capture && capture.capture === true);
      target.addEventListener(type, fn, capture);
      if (TYPES.indexOf(type) < 0) return;
      if (target === window) windowFns.push([type, fn, cap]);
      else {
        let l = innerFns.get(target);
        if (!l) innerFns.set(target, (l = []));
        l.push([type, fn, cap]);
      }
    },
  };
})();
