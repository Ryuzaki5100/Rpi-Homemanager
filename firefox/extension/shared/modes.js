/* NIXFOX modal key engine (shared).
 *
 * Neovim-style insert chords, implemented with a HELD key instead of
 * type-then-delete:
 *   j then k  (<= 200 ms)  -> onJK  (leave insert)
 *   j then l  (<= 200 ms)  -> onJL  (leave insert, open ':' bar)
 *   k then j  (<= 200 ms)  -> onKJ  (bookmark page)
 * On keydown of j/k in an editable field the key is swallowed and held. If
 * the next key is not the chord partner (or 200 ms pass) the held key is
 * inserted at the caret and the next key proceeds normally.
 *
 * Used by shared/vim.js (page inputs, command bar), shared/overlay.js
 * (palette, colorscheme picker) and sidebar/tree.js (tree filter).
 */
(function () {
  "use strict";
  if (window.NixfoxModes) return;

  const CHORD_MS = 200;

  const TEXT_TYPES = /^(text|search|url|tel|password|email)$/;

  function isInputLike(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.tagName || "").toLowerCase();
    if (tag === "textarea") return true;
    if (tag === "input") return TEXT_TYPES.test(String(el.type || "text").toLowerCase());
    return false;
  }

  /* Can this element take a held j/k (and a later synthetic insert)? */
  function canHold(el) {
    if (!el || el.nodeType !== 1) return false;
    if (isInputLike(el)) return !el.disabled && !el.readOnly;
    return !!el.isContentEditable;
  }

  function insertText(el, text, opts) {
    if (!el) return;
    const noFocus = !!(opts && opts.noFocus);
    if (!noFocus) {
      try {
        el.focus({ preventScroll: true });
      } catch (_e) {}
    }
    let ok = false;
    if (!noFocus) {
      try {
        ok = document.execCommand("insertText", false, text);
      } catch (_e) {
        ok = false;
      }
      if (ok) return;
    }
    if (isInputLike(el)) {
      try {
        if (typeof el.setRangeText === "function" && typeof el.selectionStart === "number") {
          el.setRangeText(text, el.selectionStart, el.selectionEnd, "end");
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
        }
      } catch (_e) {}
      return;
    }
    if (el.isContentEditable) {
      try {
        let r = opts && opts.range;
        if (!r) {
          const sel = window.getSelection();
          if (sel && sel.rangeCount) r = sel.getRangeAt(0);
        }
        if (!r) return;
        r.deleteContents();
        const n = document.createTextNode(text);
        r.insertNode(n);
        r.setStartAfter(n);
        r.collapse(true);
        const sel = window.getSelection();
        if (sel && !noFocus) {
          sel.removeAllRanges();
          sel.addRange(r);
        }
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      } catch (_e) {}
    }
  }

  function deepActive() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  function plain(e) {
    return !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
  }

  // Keydowns we swallowed: swallow their keyups too (page never saw the down).
  const upSwallow = new Set();
  window.addEventListener(
    "keyup",
    (e) => {
      if (!e.isTrusted) return;
      const k = String(e.key || "").toLowerCase();
      if (upSwallow.has(k)) {
        upSwallow.delete(k);
        try {
          e.stopPropagation();
          if (e.stopImmediatePropagation) e.stopImmediatePropagation();
        } catch (_e) {}
      }
    },
    true
  );

  /* opts: { onJK(el, e), onJL(el, e), onKJ(el, e) }; a missing handler means
   * that second key is NOT a chord (held key is written, key proceeds). */
  function createChord(opts) {
    opts = opts || {};
    let held = null; // { key, ts, el, range, timer }

    function clearHeld() {
      if (held && held.timer) clearTimeout(held.timer);
      held = null;
    }

    function flush(blurred) {
      if (!held) return;
      const h = held;
      clearHeld();
      const active = deepActive();
      let stillFocused =
        h.el && (active === h.el || (h.el.contains && h.el.contains(active)));
      if (!stillFocused && h.el && h.el.getRootNode) {
        // Input inside a closed shadow root (NIXFOX overlay): the page-level
        // active element is the host.
        const rn = h.el.getRootNode();
        stillFocused = !!(rn && rn.host && rn.host === active && rn.activeElement === h.el);
      }
      if (blurred === true) {
        if (h.el && h.el.isConnected) insertText(h.el, h.key, { noFocus: true, range: h.range });
      } else if (stillFocused) {
        insertText(h.el, h.key);
      }
    }

    function swallow(e) {
      upSwallow.add(String(e.key || "").toLowerCase());
      try {
        e.preventDefault();
        e.stopPropagation();
        if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      } catch (_e) {}
    }

    document.addEventListener(
      "focusout",
      (e) => {
        if (!held) return;
        const path = e.composedPath ? e.composedPath() : [e.target];
        if (path.indexOf(held.el) >= 0) flush(true);
      },
      true
    );

    /* Returns true when the event was consumed by the chord engine. */
    function handle(e, el) {
      if (!e.isTrusted) return false;
      if (e.isComposing || e.keyCode === 229 || e.key === "Process") {
        flush();
        return false;
      }
      if (held) {
        const dt = e.timeStamp - held.ts;
        const prev = held;
        if (plain(e) && !e.repeat && dt >= 0 && dt <= CHORD_MS) {
          let fn = null;
          if (prev.key === "j" && e.key === "k") fn = opts.onJK;
          else if (prev.key === "j" && e.key === "l") fn = opts.onJL;
          else if (prev.key === "k" && e.key === "j") fn = opts.onKJ;
          if (fn) {
            clearHeld();
            swallow(e);
            fn(prev.el || el, e);
            return true;
          }
        }
        flush();
      }
      if (
        (e.key === "j" || e.key === "k") &&
        plain(e) &&
        !e.repeat &&
        (e.key !== "k" || opts.onKJ) &&
        canHold(el)
      ) {
        swallow(e);
        let range = null;
        if (el.isContentEditable && !isInputLike(el)) {
          try {
            const sel = window.getSelection();
            if (sel && sel.rangeCount) range = sel.getRangeAt(0).cloneRange();
          } catch (_e) {}
        }
        const timer = setTimeout(flush, CHORD_MS);
        held = { key: e.key, ts: e.timeStamp, el, range, timer };
        return true;
      }
      return false;
    }

    return { handle, flush, cancel: clearHeld, isHeld: () => !!held };
  }

  /* Attach a chord engine to a single input element (keydown, capture). */
  function attach(el, opts) {
    const chord = createChord(opts);
    el.addEventListener(
      "keydown",
      (e) => {
        if (opts && opts.enabled && !opts.enabled()) {
          chord.cancel();
          return;
        }
        chord.handle(e, el);
      },
      true
    );
    return chord;
  }

  function globToRegExp(glob) {
    const esc = String(glob).trim().toLowerCase().replace(/[.+^${}()|[\]\\]/g, "\\$&");
    return new RegExp("^" + esc.replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
  }

  function hostMatches(host, globs) {
    host = String(host || "").toLowerCase();
    return (globs || []).some((g) => {
      try {
        return g && globToRegExp(g).test(host);
      } catch (_e) {
        return false;
      }
    });
  }

  window.NixfoxModes = { CHORD_MS, createChord, attach, insertText, deepActive, hostMatches, canHold };
})();
