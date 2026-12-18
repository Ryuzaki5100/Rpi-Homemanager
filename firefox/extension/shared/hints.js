/* NIXFOX hints engine (all frames, document_start).
 *
 * Collects actionable elements (open shadow roots included), checks cheap
 * geometry before computed style, rejects occluded targets with
 * elementFromPoint. Same-origin child frames are walked directly; other
 * frames are queried through the extension background (tabs.sendMessage per
 * frameId; the frame id of an <iframe> comes from browser.runtime.getFrameId,
 * so no page-visible channel exists at all: nothing is ever postMessage'd).
 * The top frame owns labelling and rendering (shared/vim.js).
 *
 * Window API: window.NixfoxHints = { collect, activate, makeLabels, ... }
 */
(function () {
  "use strict";
  if (window.NixfoxHints) return;

  const isTop = window.top === window;
  const TOKPFX = "__nfh:tok:";
  const MAX_ITEMS = 2000;
  const CURSOR_BUDGET = 600;
  const ALPHABET = "asdfghjklqwertyuiopzxcvbnm";
  const XHTML = "http://www.w3.org/1999/xhtml";

  const ROLES =
    "button,link,tab,menuitem,menuitemcheckbox,menuitemradio,option,checkbox,radio,switch," +
    "treeitem,combobox,textbox,searchbox,slider,spinbutton,gridcell";
  const SELECTOR = [
    "a[href]",
    "area[href]",
    "button",
    'input:not([type="hidden"])',
    "textarea",
    "select",
    "label",
    "summary",
    "details:not(:has(> summary))",
    "video[controls]",
    "audio[controls]",
    "[onclick]",
    '[tabindex]:not([tabindex="-1"])',
    '[contenteditable]:not([contenteditable="false"])',
  ]
    .concat(ROLES.split(",").map((r) => '[role="' + r + '"]'))
    .join(",");
  const STRONG =
    'a[href],area[href],button,input:not([type="hidden"]),textarea,select,label,summary,details,video[controls],audio[controls],[role="button"],[role="link"]';
  const STRONG_ANCESTOR = 'a[href],button,summary,label,[role="button"],[role="link"]';
  const TEXT_INPUT_TYPES = /^(text|search|email|url|tel|password|number|)$/i;
  const TEXT_ROLES = /^(textbox|searchbox|combobox)$/;
  const MODES = new Set(["click", "tab", "yank", "inputs", "bg", "hover", "rclick", "focus"]);
  const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "head", "meta", "link", "title"]);

  // ---- labels ------------------------------------------------------------
  // Shortest prefix-free labels in O(n): leaves of an L-ary tree, expanding
  // only as many shallow nodes as needed (best keys stay single).
  function makeLabels(n) {
    const L = ALPHABET.length;
    let level = ALPHABET.split("");
    const keep = [];
    while (keep.length + level.length < n) {
      const need = n - keep.length - level.length;
      const m = Math.min(level.length, Math.ceil(need / (L - 1)));
      for (let i = 0; i < level.length - m; i++) keep.push(level[i]);
      const next = [];
      for (let i = level.length - m; i < level.length; i++) {
        for (let j = 0; j < L; j++) next.push(level[i] + ALPHABET[j]);
      }
      level = next;
    }
    return keep.concat(level).slice(0, n);
  }

  // ---- helpers -----------------------------------------------------------
  function isUiNode(el) {
    return !!(el && el.closest && el.closest("#nixfox-vim-root,#nixfox-overlay-root"));
  }

  function isTextInput(el) {
    if (!el || el.nodeType !== 1) return false;
    const t = el.localName;
    if (t === "textarea") return true;
    if (t === "input") return TEXT_INPUT_TYPES.test(el.getAttribute("type") || "");
    if (el.isContentEditable && el.getAttribute("contenteditable") !== "false") return true;
    return TEXT_ROLES.test(el.getAttribute("role") || "");
  }

  function unionChildren(el) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    const kids = el.children;
    const n = Math.min(kids.length, 24);
    for (let i = 0; i < n; i++) {
      const c = kids[i].getBoundingClientRect();
      if (c.width < 1 || c.height < 1) continue;
      l = Math.min(l, c.left); t = Math.min(t, c.top);
      r = Math.max(r, c.right); b = Math.max(b, c.bottom);
    }
    return r > l && b > t ? { x: l, y: t, w: r - l, h: b - t } : null;
  }

  function hitOk(el, hit) {
    if (!hit) return true;
    if (hit === el || el.contains(hit)) return true;
    let n = hit;
    for (let i = 0; i < 6 && n; i++) {
      const rt = n.getRootNode && n.getRootNode();
      if (!rt || !rt.host) break;
      n = rt.host;
      if (n === el || el.contains(n)) return true;
    }
    if (hit.closest) {
      const lb = hit.closest("label");
      if (lb && lb.control === el) return true;
      if (isUiNode(hit)) return true;
    }
    return false;
  }

  // b = visible bounds {l,t,r,b} in the element's own document coordinates.
  function notOccluded(el, x, y, w, h, b) {
    const root = el.getRootNode && el.getRootNode();
    if (!root || typeof root.elementFromPoint !== "function") return true;
    const l = Math.max(x, b.l), t = Math.max(y, b.t);
    const wc = Math.min(x + w, b.r - 1) - l, hc = Math.min(y + h, b.b - 1) - t;
    if (wc <= 0 || hc <= 0) return false;
    const pts = [
      [l + wc / 2, t + hc / 2],
      [l + wc * 0.2, t + hc * 0.5],
    ];
    for (const p of pts) {
      let hit = null;
      try { hit = root.elementFromPoint(p[0], p[1]); } catch (_e) { return true; }
      if (hitOk(el, hit)) return true;
    }
    return false;
  }

  // ---- local collection --------------------------------------------------
  function frameIdOf(f) {
    try {
      const id = browser.runtime.getFrameId(f);
      return Number.isInteger(id) && id > 0 ? id : 0;
    } catch (_e) {
      return 0;
    }
  }
  const SAFE_URL = /^(https?|file):$/i;

  function safeUrl(u) {
    try { return SAFE_URL.test(new URL(String(u)).protocol); } catch (_e) { return false; }
  }

  // clip: visible bounds in this frame's viewport coordinates; (ox, oy) is the
  // origin of `doc` in the same coordinates. Items come back in viewport coords.
  function walkDoc(doc, win, ox, oy, clip, opts, st, depth) {
    const inputsOnly = !!(opts && opts.inputs);
    const b = {
      l: Math.max(0, clip.l - ox),
      t: Math.max(0, clip.t - oy),
      r: Math.min(win.innerWidth, clip.r - ox),
      b: Math.min(win.innerHeight, clip.b - oy),
    };
    if (b.r <= b.l || b.b <= b.t) return;
    let lastParent = null;
    let lastParentPointer = false;
    const roots = [doc];
    const clickTargets = globalThis.__nfClickTargets || null;
    const filter = {
      acceptNode(n) {
        if (SKIP_TAGS.has(n.localName)) return NodeFilter.FILTER_REJECT;
        if (n.id === "nixfox-vim-root" || n.id === "nixfox-overlay-root") return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    };
    const frames = [];
    while (roots.length) {
      const root = roots.pop();
      const tw = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, filter);
      let el;
      while ((el = tw.nextNode())) {
        if (st.items.length >= MAX_ITEMS) return;
        if (el.shadowRoot) roots.push(el.shadowRoot);
        const name = el.localName;
        if (name === "iframe" || name === "frame") {
          frames.push(el);
          continue;
        }
        let cand = el.matches(SELECTOR) || (clickTargets !== null && clickTargets.has(el));
        let cursorTest = false;
        let r = null;
        if (!cand) {
          if (inputsOnly || st.cursorLeft <= 0 || el.namespaceURI !== XHTML) continue;
          r = el.getBoundingClientRect();
          if (r.width < 6 || r.height < 6 || r.bottom < b.t || r.right < b.l || r.top > b.b || r.left > b.r) continue;
          cursorTest = true;
        } else {
          if (el.disabled) continue;
          if (name === "label" && !el.control) continue;
          if (inputsOnly && !isTextInput(el)) continue;
          r = el.getBoundingClientRect();
        }
        let x = r.left, y = r.top, w = r.width, h = r.height;
        if (w < 1 || h < 1) {
          if (!cand) continue;
          const u = unionChildren(el);
          if (!u) continue;
          x = u.x; y = u.y; w = u.w; h = u.h;
        }
        if (x + w < b.l || y + h < b.t || x > b.r || y > b.b) continue;
        if (w < 2 || h < 2) continue;
        const strong = cand && el.matches(STRONG);
        if (!strong) {
          const p = el.parentElement;
          if (p && p.closest(STRONG_ANCESTOR)) continue;
          if (w * h > 0.5 * (b.r - b.l) * (b.b - b.t)) continue;
        }
        const cs = win.getComputedStyle(el);
        if (cs.visibility === "hidden" || cs.visibility === "collapse" || cs.display === "none") continue;
        if (cs.opacity === "0") continue;
        if (cursorTest) {
          st.cursorLeft--;
          if (cs.cursor !== "pointer") continue;
          const p = el.parentElement;
          if (p) {
            if (p !== lastParent) {
              lastParent = p;
              lastParentPointer = win.getComputedStyle(p).cursor === "pointer";
            }
            if (lastParentPointer) continue;
          }
          if (!notOccluded(el, x, y, w, h, b)) continue;
          st.items.push({ el, x: x + ox, y: y + oy, w, h });
          continue;
        }
        if (!notOccluded(el, x, y, w, h, b)) continue;
        st.items.push({ el, x: x + ox, y: y + oy, w, h });
      }
    }

    for (const f of frames) {
      if (depth > 6) break;
      const r = f.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.bottom < b.t || r.right < b.l || r.top > b.b || r.left > b.r) continue;
      const cs = win.getComputedStyle(f);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      const bl = f.clientLeft + (parseFloat(cs.paddingLeft) || 0);
      const bt = f.clientTop + (parseFloat(cs.paddingTop) || 0);
      const fox = ox + r.left + bl;
      const foy = oy + r.top + bt;
      const fclip = {
        l: Math.max(clip.l, ox + r.left),
        t: Math.max(clip.t, oy + r.top),
        r: Math.min(clip.r, ox + r.right),
        b: Math.min(clip.b, oy + r.bottom),
      };
      let cd = null;
      try { cd = f.contentDocument; } catch (_e) {}
      const fid = frameIdOf(f);
      if (cd && cd.documentElement) {
        // Same-origin: walk directly unless it hosts frames itself (its own
        // content script handles those).
        const nested = fid && cd.querySelector("iframe,frame");
        if (!nested) {
          walkDoc(cd, f.contentWindow, fox, foy, fclip, opts, st, depth + 1);
          continue;
        }
      }
      if (fid) st.remotes.push({ frameId: fid, ox: fox, oy: foy, clip: fclip });
    }
  }

  let reg = []; // token -> { el } | { frameId, ck }

  function gatherLocal(opts) {
    const st = { items: [], remotes: [], cursorLeft: CURSOR_BUDGET };
    walkDoc(document, window, 0, 0, { l: 0, t: 0, r: window.innerWidth, b: window.innerHeight }, opts, st, 0);
    // A label whose control is hinted itself is redundant.
    const set = new Set();
    for (const it of st.items) set.add(it.el);
    const items = st.items.filter((it) => !(it.el.localName === "label" && it.el.control && set.has(it.el.control)));
    const myReg = [];
    reg = myReg;
    const out = items.map((it) => ({ k: myReg.push({ el: it.el }) - 1, x: it.x, y: it.y, w: it.w, h: it.h }));
    return { items: out, remotes: st.remotes, reg: myReg };
  }

  const fin = (n) => typeof n === "number" && Number.isFinite(n);

  // Items answered by other frames arrive through the background only and are
  // validated like untrusted input.
  async function remoteItems(g, opts) {
    if (!g.remotes.length) return [];
    let res;
    try {
      res = await browser.runtime.sendMessage({
        type: "nfhFrames",
        frameIds: g.remotes.map((r) => r.frameId),
        opts: opts || null,
      });
    } catch (_e) {
      return [];
    }
    if (!res || !res.ok || !Array.isArray(res.replies)) return [];
    const out = [];
    g.remotes.forEach((r, i) => {
      const rep = res.replies[i];
      if (!Array.isArray(rep)) return;
      const n = Math.min(rep.length, MAX_ITEMS);
      for (let j = 0; j < n && out.length < MAX_ITEMS * 2; j++) {
        const c = rep[j];
        if (!c || typeof c !== "object") continue;
        if (!(Number.isInteger(c.k) && c.k >= 0) || !fin(c.x) || !fin(c.y) || !fin(c.w) || !fin(c.h)) continue;
        if (c.w <= 0 || c.h <= 0 || c.w > 1e5 || c.h > 1e5) continue;
        const x = r.ox + c.x, y = r.oy + c.y;
        const cx = x + c.w / 2, cy = y + c.h / 2;
        if (cx < r.clip.l || cx > r.clip.r || cy < r.clip.t || cy > r.clip.b) continue;
        out.push({ k: g.reg.push({ frameId: r.frameId, ck: c.k }) - 1, x, y, w: c.w, h: c.h });
      }
    });
    return out;
  }

  async function gatherAll(opts) {
    const g = gatherLocal(opts);
    return g.items.concat(await remoteItems(g, opts));
  }

  // Local items now; frame items (if any) via onMore when they arrive.
  async function collect(opts, onMore) {
    const g = gatherLocal(opts);
    if (g.remotes.length && onMore) {
      remoteItems(g, opts).then((more) => {
        if (more.length) onMore(more);
      });
    }
    return g.items;
  }

  try {
    browser.runtime.onMessage.addListener((msg, sender) => {
      // Only the extension background may drive a frame (never a page, never
      // another content script).
      if (!msg || typeof msg !== "object" || !sender || sender.id !== browser.runtime.id || sender.tab) return undefined;
      if (msg.type === "nfhCollect") return gatherAll(msg.opts && typeof msg.opts === "object" ? { inputs: !!msg.opts.inputs } : null);
      if (msg.type === "nfhAct") return actLocal(msg.k, msg.mode);
      return undefined;
    });
  } catch (_e) {}

  // ---- activation --------------------------------------------------------
  function hrefOf(el) {
    const a = (el.closest && el.closest("a[href],area[href]")) || el;
    let h = a.href;
    if (h && typeof h === "object") h = h.baseVal || h.animVal;
    if (!h && a.getAttribute) h = a.getAttribute("href") || a.getAttribute("xlink:href");
    if (!h) return "";
    try {
      const u = new URL(String(h), a.baseURI || document.baseURI).href;
      return safeUrl(u) ? u : "";
    } catch (_e) {
      return "";
    }
  }

  function centre(el) {
    let r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) {
      const u = unionChildren(el);
      if (u) r = { left: u.x, top: u.y, width: u.w, height: u.h };
    }
    return [r.left + r.width / 2, r.top + r.height / 2];
  }

  function fire(el, type, cx, cy, extra) {
    const pointer = type.charAt(0) === "p";
    const init = {
      bubbles: !/^(pointer|mouse)(enter|leave)$/.test(type),
      cancelable: true,
      composed: true,
      clientX: cx,
      clientY: cy,
      screenX: cx + (window.screenX || 0),
      screenY: cy + (window.screenY || 0),
      button: 0,
      buttons: 0,
    };
    if (pointer) {
      init.pointerId = 1;
      init.pointerType = "mouse";
      init.isPrimary = true;
    }
    Object.assign(init, extra || {});
    const Ctor = pointer && typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
    return el.dispatchEvent(new Ctor(type, init));
  }

  const HOVER_SEQ = ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"];

  function hover(el) {
    const [cx, cy] = centre(el);
    for (const t of HOVER_SEQ) fire(el, t, cx, cy);
  }

  function realClick(el) {
    const [cx, cy] = centre(el);
    try {
      for (const t of HOVER_SEQ.slice(0, 4)) fire(el, t, cx, cy);
      const down = { buttons: 1 };
      fire(el, "pointerdown", cx, cy, down);
      fire(el, "mousedown", cx, cy, down);
      try { el.focus({ preventScroll: true }); } catch (_e) {}
      fire(el, "pointerup", cx, cy);
      fire(el, "mouseup", cx, cy);
      fire(el, "click", cx, cy, { detail: 1 });
    } catch (_e) {
      try { el.click(); } catch (_e2) {}
    }
  }

  function rightClick(el) {
    const [cx, cy] = centre(el);
    for (const t of HOVER_SEQ.slice(0, 4)) fire(el, t, cx, cy);
    const e = { button: 2, buttons: 2 };
    fire(el, "pointerdown", cx, cy, e);
    fire(el, "mousedown", cx, cy, e);
    fire(el, "pointerup", cx, cy, { button: 2 });
    fire(el, "mouseup", cx, cy, { button: 2 });
    fire(el, "contextmenu", cx, cy, { button: 2, buttons: 0 });
  }

  const CLICK_INPUTS = /^(checkbox|radio|button|submit|reset|image|file|color|range)$/i;

  function actEl(el, mode) {
    if (mode === "hover") { hover(el); return {}; }
    if (mode === "rclick") { rightClick(el); return {}; }
    if (mode === "yank") {
      const u = hrefOf(el);
      return u ? { url: u } : { error: "no link" };
    }
    if (mode === "tab" || mode === "bg") {
      const u = hrefOf(el);
      if (u) return { url: u };
    }
    const t = el.localName;
    const focusOnly =
      t === "textarea" ||
      t === "select" ||
      (t === "input" && !CLICK_INPUTS.test(el.getAttribute("type") || "")) ||
      (el.isContentEditable && el.getAttribute("contenteditable") !== "false") ||
      mode === "focus";
    if (focusOnly) {
      try { el.focus({ preventScroll: false }); } catch (_e) {}
      return { focused: true };
    }
    realClick(el);
    return {};
  }

  async function actLocal(k, mode) {
    if (!MODES.has(mode) || !Number.isInteger(k)) return { error: "bad request" };
    const ent = reg[k];
    if (!ent) return { error: "stale" };
    if (ent.el) return actEl(ent.el, mode);
    let res;
    try {
      res = await browser.runtime.sendMessage({ type: "nfhAct", frameId: ent.frameId, k: ent.ck, mode });
    } catch (_e) {
      return { error: "unreachable" };
    }
    if (!res || typeof res !== "object") return { error: "no reply" };
    const out = {};
    if (typeof res.url === "string" && safeUrl(res.url)) out.url = res.url;
    if (res.focused === true) out.focused = true;
    if (typeof res.error === "string") out.error = res.error.slice(0, 40);
    return out;
  }

  window.NixfoxHints = {
    _loaded: true,
    collect,
    activate: actLocal,
    makeLabels,
    hrefOf,
    safeUrl,
    isTextInput,
  };
})();
