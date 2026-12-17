/* NIXFOX page effects (document_start):
 *  1. Creates the CRT tint / vignette / scanline layers before first paint so
 *     web pages never flash in normal view before the CRT skin appears.
 *  2. Applies a persistent inline SVG luminance mask (black holes over
 *     visible media rects: img/video/canvas/iframe/svg/role=img + large photo
 *     background images) to the colour-tint layer, keeping photos/videos
 *     sharp and original while scanlines/vignette stay uniform and avoiding
 *     polygon clip-path triangulation artifacts in Firefox. The mask's rects
 *     are updated in place so scrolling never reloads mask-image as a data:
 *     URI (which makes Firefox drop the tint layer during smooth scrolling).
 *  3. Applies the GLASS transparency slider to all non-media page elements by
 *     alpha-mixing captured original colours (text, backgrounds, borders,
 *     outlines, gradients) via live CSS variables — without group opacity, so
 *     media subtrees stay completely opaque.
 */
(function () {
  "use strict";
  if (window.NixfoxPageEffects && window.NixfoxPageEffects._loaded) return;

  const Nixfox = window.Nixfox || {};
  let root = document.documentElement;

  const CRT_IDS = ["nixfox-crt-tint", "nixfox-crt-vignette", "nixfox-crt-scan"];
  const CRT_MASK_SVG_ID = "nixfox-crt-mask-svg";
  const CRT_MASK_ID = "nixfox-crt-mask-resource";
  const CRT_MASK_BASE_ID = "nixfox-crt-mask-base";
  const CRT_MASK_HOLES_ID = "nixfox-crt-mask-holes";
  const CRT_MASK_VALUE = 'url("#nixfox-crt-mask-resource")';
  const SVG_NS = "http://www.w3.org/2000/svg";
  const MEDIA_SELECTOR = "img, video, picture, canvas, iframe, embed, object, svg, [role='img']";
  const MEDIA_TAGS = new Set([
    "IMG",
    "VIDEO",
    "PICTURE",
    "CANVAS",
    "IFRAME",
    "EMBED",
    "OBJECT",
    "SVG",
    "AUDIO",
    "MAP",
  ]);
  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "LINK",
    "META",
    "TITLE",
    "HEAD",
    "BASE",
    "BR",
    "WBR",
    "SOURCE",
    "TRACK",
    "PARAM",
    "COL",
    "COLGROUP",
  ]);
  const MIN_MEDIA_SIDE = 40;
  const MIN_MEDIA_AREA = 1600;
  const MIN_PHOTO_BG_SIDE = 128;
  const MIN_PHOTO_BG_AREA = 16384;
  const MAX_HOLES = 140;
  const SCAN_BUDGET_MS = 8;
  const TRANSPARENT = "rgba(0, 0, 0, 0)";

  let glassEnabled = false;
  let crtLayers = [];
  let lastClipSig = "";
  let mediaList = [];
  let mediaListDirty = true;
  let mediaRefreshTimer = 0;
  let mediaRaf = 0;
  let resizeObserver = null;
  let clipShapeCache = new WeakMap();
  const unsafeStyleTags = new Set();
  let observedMedia = new WeakSet();
  const bgUrlCandidates = new Set();
  let bgCandidatesChanged = false;
  const shadowRoots = new Set();
  let shadowRootsChanged = false;
  let shadowStyleSheet = null;
  let adoptedShadowRoots = new WeakSet();
  let domObserver = null;
  let markersApplied = false;
  let deferredGlassScan = false;
  let deferredShadowRoots = new Set();
  let markedShadowRoots = new WeakSet();
  let unmarkedWhileOff = new Set();
  let shadowDiscoveryTimer = 0;

  // -----------------------------------------------------------------------
  // CRT layers + media mask
  // -----------------------------------------------------------------------

  function ensureCrtMaskSvg() {
    if (!document.documentElement) return null;
    const doc = document;
    let svg = doc.getElementById(CRT_MASK_SVG_ID);
    if (!svg) {
      svg = doc.createElementNS(SVG_NS, "svg");
      svg.id = CRT_MASK_SVG_ID;
      svg.setAttribute("data-nixfox", "crt");
      svg.setAttribute("aria-hidden", "true");
      svg.style.cssText =
        "display:block !important;visibility:visible !important;opacity:1 !important;" +
        "position:fixed !important;left:0 !important;top:0 !important;" +
        "width:100vw !important;height:100vh !important;max-width:none !important;" +
        "max-height:none !important;pointer-events:none !important;" +
        "overflow:visible !important;z-index:-1 !important;";
      doc.documentElement.appendChild(svg);
    }
    let mask = doc.getElementById(CRT_MASK_ID);
    let base = doc.getElementById(CRT_MASK_BASE_ID);
    let holes = doc.getElementById(CRT_MASK_HOLES_ID);
    if (!mask || !base || !holes) {
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      mask = doc.createElementNS(SVG_NS, "mask");
      mask.id = CRT_MASK_ID;
      mask.setAttribute("data-nixfox", "crt");
      mask.setAttribute("maskUnits", "userSpaceOnUse");
      mask.setAttribute("maskContentUnits", "userSpaceOnUse");
      mask.setAttribute("x", "0");
      mask.setAttribute("y", "0");
      mask.setAttribute("width", String(Math.max(1, window.innerWidth || 1)));
      mask.setAttribute("height", String(Math.max(1, window.innerHeight || 1)));
      base = doc.createElementNS(SVG_NS, "rect");
      base.id = CRT_MASK_BASE_ID;
      base.setAttribute("data-nixfox", "crt");
      base.setAttribute("x", "0");
      base.setAttribute("y", "0");
      base.setAttribute("width", "100%");
      base.setAttribute("height", "100%");
      base.setAttribute("fill", "white");
      base.style.setProperty("fill", "#ffffff", "important");
      holes = doc.createElementNS(SVG_NS, "g");
      holes.id = CRT_MASK_HOLES_ID;
      holes.setAttribute("data-nixfox", "crt");
      mask.appendChild(base);
      mask.appendChild(holes);
      svg.appendChild(mask);
    }
    return { svg, mask, base, holes };
  }

  function ensureCrtLayers() {
    if (!document.documentElement) return false;
    let changed = false;
    ensureCrtMaskSvg();
    for (const id of CRT_IDS) {
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElement("div");
        el.id = id;
        el.setAttribute("data-nixfox", "crt");
        document.documentElement.appendChild(el);
        changed = true;
      }
      if (!el.hasAttribute("data-nixfox")) el.setAttribute("data-nixfox", "crt");
      if (id === "nixfox-crt-tint") {
        try {
          if (el.style.getPropertyValue("--nf-crt-mask") !== CRT_MASK_VALUE) {
            el.style.setProperty("--nf-crt-mask", CRT_MASK_VALUE);
          }
        } catch (_e) {}
      } else {
        try {
          el.style.removeProperty("--nf-crt-mask");
        } catch (_e) {}
      }
      if (!crtLayers.includes(el)) crtLayers.push(el);
    }
    if (changed) {
      // Re-collect in case the page moved/replaced layers.
      crtLayers = CRT_IDS.map((id) => document.getElementById(id)).filter(Boolean);
    }
    if (document.documentElement && !resizeObserver && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        clipShapeCache = new WeakMap();
        scheduleMediaUpdate();
      });
      try {
        resizeObserver.observe(document.documentElement);
        if (document.body) resizeObserver.observe(document.body);
      } catch (_e) {}
    }
    return crtLayers.length === CRT_IDS.length;
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }
  // Shadow DOM (Reddit/shreddit, YouTube etc.): one shared constructable sheet
  // carries the same page-glass rules into every open shadow root, and media
  // queries/mutations include shadow roots discovered during traversal.
  const SHADOW_GLASS_CSS = `
[data-nf-glass="1"][data-nf-glass="1"] {
  color: color-mix(in srgb, var(--nf-g-fg, currentColor) var(--nf-page-alpha-strong, 100%), transparent) !important;
  background-color: color-mix(in srgb, var(--nf-g-bg, transparent) var(--nf-page-alpha, 100%), transparent) !important;
  border-top-color: color-mix(in srgb, var(--nf-g-bt, currentColor) var(--nf-page-alpha-strong, 100%), transparent) !important;
  border-right-color: color-mix(in srgb, var(--nf-g-br, currentColor) var(--nf-page-alpha-strong, 100%), transparent) !important;
  border-bottom-color: color-mix(in srgb, var(--nf-g-bb, currentColor) var(--nf-page-alpha-strong, 100%), transparent) !important;
  border-left-color: color-mix(in srgb, var(--nf-g-bl, currentColor) var(--nf-page-alpha-strong, 100%), transparent) !important;
  outline-color: color-mix(in srgb, var(--nf-g-outline, currentColor) var(--nf-page-alpha-strong, 100%), transparent) !important;
  text-decoration-color: color-mix(in srgb, var(--nf-g-deco, currentColor) var(--nf-page-alpha-strong, 100%), transparent) !important;
  column-rule-color: color-mix(in srgb, var(--nf-g-deco, currentColor) var(--nf-page-alpha-strong, 100%), transparent) !important;
}
[data-nf-glass="1"][data-nf-glass-img="1"][data-nf-glass="1"] {
  background-image: var(--nf-g-bgimg, none) !important;
}
`;

  function ensureShadowSheet() {
    if (shadowStyleSheet) return shadowStyleSheet;
    try {
      if (typeof CSSStyleSheet !== "undefined") {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(SHADOW_GLASS_CSS);
        shadowStyleSheet = sheet;
      }
    } catch (_e) {}
    return shadowStyleSheet;
  }

  function adoptShadowSheet(sr) {
    if (!sr || !glassEnabled || adoptedShadowRoots.has(sr)) return;
    const sheet = ensureShadowSheet();
    if (!sheet) return;
    try {
      const cur = Array.from(sr.adoptedStyleSheets || []);
      if (!cur.includes(sheet)) sr.adoptedStyleSheets = cur.concat([sheet]);
      adoptedShadowRoots.add(sr);
      markedShadowRoots.add(sr);
    } catch (_e) {}
  }

  function removeShadowSheet(sr) {
    const sheet = shadowStyleSheet;
    if (!sr || !sheet) return;
    try {
      const cur = Array.from(sr.adoptedStyleSheets || []);
      if (cur.includes(sheet)) sr.adoptedStyleSheets = cur.filter((s) => s !== sheet);
    } catch (_e) {}
  }

  function ensureElementShadowSheet(el) {
    if (!el || !glassEnabled) return;
    try {
      const rn = el.getRootNode ? el.getRootNode() : null;
      if (rn && rn.nodeType === 11 && rn.host) {
        if (deferredGlassScan) deferredShadowRoots.add(rn);
        else adoptShadowSheet(rn);
      }
    } catch (_e) {}
  }

  function registerShadowRoot(sr) {
    if (!sr || shadowRoots.has(sr)) return;
    shadowRoots.add(sr);
    shadowRootsChanged = true;
    mediaListDirty = true;
    if (domObserver) {
      try {
        domObserver.observe(sr, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["hidden", "open"],
        });
      } catch (_e) {}
    }
  }

  function discoverShadowRoots(rootNode) {
    let changed = false;
    let queued = false;
    const visit = (node) => {
      if (!node) return;
      if (node.nodeType === 1) {
        if (!isNixfoxUi(node)) {
          let sr = null;
          try {
            sr = node.shadowRoot || null;
          } catch (_e) {}
          if (sr && !shadowRoots.has(sr)) {
            const hostAlreadySeen = processed.has(node) || bgDone.has(node);
            registerShadowRoot(sr);
            changed = true;
            if (hostAlreadySeen && domReady) {
              // Custom element upgraded after its host was already scanned:
              // queue the newly attached shadow subtree for marking.
              const skids = sr.children;
              if (skids) {
                for (let k = 0; k < skids.length; k++) {
                  const sk = skids[k];
                  if (sk && sk.nodeType === 1 && !isInsideMedia(sk)) {
                    queuePending(sk, false);
                    queued = true;
                  }
                }
              }
            }
            visit(sr);
          }
        }
      }
      let kids = null;
      try {
        kids = node.children;
      } catch (_e) {}
      if (!kids) return;
      for (let i = 0; i < kids.length; i++) visit(kids[i]);
    };
    if (rootNode) {
      if (rootNode.nodeType === 1) visit(rootNode);
      else {
        let kids = null;
        try {
          kids = rootNode.children;
        } catch (_e) {}
        if (kids) for (let i = 0; i < kids.length; i++) visit(kids[i]);
      }
    }
    if (changed) {
      mediaListDirty = true;
      scheduleMediaRefresh();
    }
    if (queued) scheduleScanSoon(0);
    return changed;
  }

  function scheduleShadowDiscovery(delay) {
    if (shadowDiscoveryTimer || !domReady) return;
    shadowDiscoveryTimer = setTimeout(() => {
      const run = () => {
        shadowDiscoveryTimer = 0;
        if (domReady) discoverShadowRoots(document);
      };
      if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 1500 });
      else run();
    }, delay || 400);
  }


  function rebuildMediaList() {
    mediaListDirty = false;
    clipShapeCache = new WeakMap();
    mediaList = [];
    const roots = [document];
    for (const sr of Array.from(shadowRoots)) {
      if (sr && sr.host && sr.host.isConnected) roots.push(sr);
      else shadowRoots.delete(sr);
    }
    for (const r of roots) {
      try {
        const found = r.querySelectorAll(MEDIA_SELECTOR);
        for (let i = 0; i < found.length; i++) {
          if (isNixfoxUi(found[i])) continue;
          mediaList.push(found[i]);
        }
      } catch (_e) {}
    }
    for (const el of Array.from(bgUrlCandidates)) {
      if (!el || !el.isConnected) bgUrlCandidates.delete(el);
      else mediaList.push(el);
    }
    if (resizeObserver) {
      for (const el of mediaList) {
        if (!el || observedMedia.has(el)) continue;
        const tag = el.tagName;
        if (tag === "IMG" || tag === "VIDEO" || tag === "CANVAS" || tag === "IFRAME") {
          observedMedia.add(el);
          try {
            resizeObserver.observe(el);
          } catch (_e) {}
        }
      }
    }
  }

  // Some custom elements (e.g. YouTube's template view-model wrappers) shadow
  // the DOM `style` property in the page world with a sentinel. Glassing or
  // writing inline custom properties onto those elements breaks the page's
  // own template renderer (YouTube SPA hydration throws and stalls on the
  // skeleton screen), so detect and leave them to their host component.
  function hasPageStyleOverride(el) {
    try {
      const tag = String(el.tagName || "").toUpperCase();
      if (tag.indexOf("-") === -1) return false;
      if (unsafeStyleTags.has(tag)) return true;
      let raw = null;
      try {
        raw = el.wrappedJSObject || null;
      } catch (_e) {
        raw = null;
      }
      if (!raw) return false;
      let rawStyle;
      try {
        rawStyle = raw.style;
      } catch (_e2) {
        unsafeStyleTags.add(tag);
        return true;
      }
      if (!rawStyle || typeof rawStyle !== "object" || typeof rawStyle.setProperty !== "function") {
        unsafeStyleTags.add(tag);
        return true;
      }
    } catch (_e3) {}
    return false;
  }

  function parseRadiusComponent(value, base) {
    const text = String(value || "").trim();
    const n = parseFloat(text);
    if (!isFinite(n)) return 0;
    const px = text.charAt(text.length - 1) === "%" ? (base * n) / 100 : n;
    return Math.max(0, px);
  }

  function maxCornerRadii(cs, width, height) {
    const vals = [
      cs.borderTopLeftRadius,
      cs.borderTopRightRadius,
      cs.borderBottomRightRadius,
      cs.borderBottomLeftRadius,
    ];
    let rx = 0;
    let ry = 0;
    for (const value of vals) {
      const bits = String(value || "0px").trim().split(/\s+/);
      const x = parseRadiusComponent(bits[0], width);
      const y = parseRadiusComponent(bits[1] || bits[0], height);
      if (x > rx) rx = x;
      if (y > ry) ry = y;
    }
    return [Math.min(rx, width / 2), Math.min(ry, height / 2)];
  }

  function mediaCornerRadii(el, width, height) {
    let cached = null;
    try {
      cached = clipShapeCache.get(el) || null;
    } catch (_e) {}
    if (cached) {
      return {
        rx: Math.min(cached.rx, width / 2),
        ry: Math.min(cached.ry, height / 2),
      };
    }
    let rx = 0;
    let ry = 0;
    let node = el;
    let depth = 0;
    const clipRe = /(hidden|clip|auto|scroll)/;
    while (node && node.nodeType === 1 && depth < 12) {
      let cs;
      let r;
      try {
        cs = getComputedStyle(node);
        r = node.getBoundingClientRect();
      } catch (_e) {
        break;
      }
      const rw = Math.max(1, r.width);
      const rh = Math.max(1, r.height);
      const pair = maxCornerRadii(cs, rw, rh);
      const clips =
        clipRe.test(cs.overflow || "") ||
        clipRe.test(cs.overflowX || "") ||
        clipRe.test(cs.overflowY || "");
      // The media element's own rounded corners count even without overflow;
      // ancestors only contribute when they actually clip the media box.
      if (node === el || clips) {
        if (pair[0] > rx) rx = pair[0];
        if (pair[1] > ry) ry = pair[1];
      }
      if (node === document.body || node === document.documentElement) break;
      node = node.parentElement || null;
      depth++;
    }
    try {
      clipShapeCache.set(el, { rx, ry });
    } catch (_e) {}
    return { rx: Math.min(rx, width / 2), ry: Math.min(ry, height / 2) };
  }

  // Exact union of axis-aligned rectangles as disjoint rectangles so the
  // SVG mask holes never overlap (overlapping black rects are harmless but
  // keeping them disjoint keeps the SVG small and predictable).
  function unionRects(rects) {
    if (!rects.length) return [];
    if (rects.length === 1) return [Object.assign({}, rects[0])];
    const ySet = new Set();
    for (const r of rects) {
      ySet.add(r.y1);
      ySet.add(r.y2);
    }
    const ys = Array.from(ySet).sort((a, b) => a - b);
    const out = [];
    let active = new Map(); // xKey -> rect currently being built
    for (let i = 0; i < ys.length - 1; i++) {
      const y1 = ys[i];
      const y2 = ys[i + 1];
      if (y2 - y1 < 0.01) continue;
      const mid = (y1 + y2) / 2;
      const intervals = [];
      for (const r of rects) {
        if (r.y1 <= mid && r.y2 > mid) intervals.push([r.x1, r.x2]);
      }
      if (!intervals.length) {
        active = new Map();
        continue;
      }
      intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const merged = [];
      for (const iv of intervals) {
        const last = merged[merged.length - 1];
        if (!last || iv[0] > last[1] + 0.01) merged.push([iv[0], iv[1]]);
        else if (iv[1] > last[1]) last[1] = iv[1];
      }
      const nextActive = new Map();
      for (const [x1, x2] of merged) {
        const key = x1.toFixed(2) + ":" + x2.toFixed(2);
        const existing = active.get(key);
        if (existing && Math.abs(existing.y2 - y1) < 0.02) {
          existing.y2 = y2;
          nextActive.set(key, existing);
        } else {
          const nr = { x1, y1, x2, y2 };
          out.push(nr);
          nextActive.set(key, nr);
        }
      }
      active = nextActive;
    }
    return out;
  }

  function updateCrtMask() {
    if (!document.documentElement) return;
    ensureCrtLayers();
    if (mediaListDirty) rebuildMediaList();

    const vw = Math.max(
      Math.round(window.innerWidth || 0),
      Math.round((document.documentElement && document.documentElement.clientWidth) || 0)
    );
    const vh = Math.max(
      Math.round(window.innerHeight || 0),
      Math.round((document.documentElement && document.documentElement.clientHeight) || 0)
    );
    if (!vw || !vh) return;

    const raw = [];
    const viewportArea = vw * vh;
    for (const el of mediaList) {
      if (!el || !el.isConnected) continue;
      if (el === document.body || el === document.documentElement) continue;
      if (isNixfoxUi(el)) continue;
      let r;
      try {
        r = el.getBoundingClientRect();
      } catch (_e) {
        continue;
      }
      // YouTube's ambient/theater mode paints huge <canvas> backdrops behind
      // the player and content. Punching that bounding box out of the CRT tint
      // wipes the tint off most of the page (and makes a rectangular contour),
      // so ignore oversized non-video canvases.
      if (
        String(el.tagName || "").toUpperCase() === "CANVAS" &&
        r.width * r.height > viewportArea * 1.15
      ) {
        continue;
      }
      let cs;
      try {
        cs = getComputedStyle(el);
      } catch (_e) {
        continue;
      }
      if (
        !cs ||
        cs.display === "none" ||
        cs.visibility === "hidden" ||
        cs.visibility === "collapse" ||
        Number(cs.opacity) === 0
      ) {
        continue;
      }
      const isBg = bgUrlCandidates.has(el);
      const minSide = isBg ? MIN_PHOTO_BG_SIDE : MIN_MEDIA_SIDE;
      const minArea = isBg ? MIN_PHOTO_BG_AREA : MIN_MEDIA_AREA;
      if (!r || r.width < minSide || r.height < minSide) continue;
      if (r.width * r.height < minArea) continue;
      const x1 = round2(Math.max(0, r.left));
      const y1 = round2(Math.max(0, r.top));
      const x2 = round2(Math.min(vw, r.right));
      const y2 = round2(Math.min(vh, r.bottom));
      if (x2 - x1 < minSide || y2 - y1 < minSide) continue;
      if ((x2 - x1) * (y2 - y1) < minArea * 0.5) continue;
      const radii = mediaCornerRadii(el, r.width, r.height);
      raw.push({
        x1,
        y1,
        x2,
        y2,
        area: (x2 - x1) * (y2 - y1),
        rx: round2(radii.rx),
        ry: round2(radii.ry),
      });
    }

    let holes = raw;
    if (holes.length > MAX_HOLES) {
      holes = holes.slice().sort((a, b) => b.area - a.area).slice(0, MAX_HOLES);
    }
    const merged = [];
    const seenHoles = new Set();
    for (const h of holes) {
      const w = round2(h.x2 - h.x1);
      const ht = round2(h.y2 - h.y1);
      const rx = round2(Math.min(h.rx || 0, w / 2));
      const ry = round2(Math.min(h.ry || 0, ht / 2));
      const key = h.x1 + "," + h.y1 + "," + w + "," + ht + "," + rx + "," + ry;
      if (seenHoles.has(key)) continue;
      seenHoles.add(key);
      merged.push({ x1: h.x1, y1: h.y1, w, ht, rx, ry });
    }
    const maskRefs = ensureCrtMaskSvg();
    if (!maskRefs) return;
    const setAttr = (el, name, value) => {
      try {
        const sv = String(value);
        if (el.getAttribute(name) !== sv) el.setAttribute(name, sv);
      } catch (_e) {}
    };
    // Keep the persistent inline SVG mask resource in sync with the viewport;
    // changing its rect geometry avoids reloading a new data: mask-image every
    // scroll frame, which made Firefox stop painting the tint layer mid-scroll.
    setAttr(maskRefs.svg, "width", vw);
    setAttr(maskRefs.svg, "height", vh);
    setAttr(maskRefs.svg, "viewBox", "0 0 " + vw + " " + vh);
    setAttr(maskRefs.mask, "x", 0);
    setAttr(maskRefs.mask, "y", 0);
    setAttr(maskRefs.mask, "width", vw);
    setAttr(maskRefs.mask, "height", vh);
    setAttr(maskRefs.base, "x", 0);
    setAttr(maskRefs.base, "y", 0);
    setAttr(maskRefs.base, "width", vw);
    setAttr(maskRefs.base, "height", vh);

    const parts = [vw + "x" + vh];
    for (const h of merged) {
      parts.push(h.x1 + "," + h.y1 + "," + h.w + "," + h.ht + "," + h.rx + "," + h.ry);
    }
    const sig = parts.join(";");
    if (sig === lastClipSig) return;
    lastClipSig = sig;

    const holeEls = maskRefs.holes.children;
    for (let i = 0; i < merged.length; i++) {
      const h = merged[i];
      let rect = holeEls[i];
      if (!rect) {
        rect = document.createElementNS(SVG_NS, "rect");
        rect.setAttribute("data-nixfox", "crt");
        rect.setAttribute("fill", "black");
        rect.style.setProperty("fill", "#000000", "important");
        maskRefs.holes.appendChild(rect);
      }
      // Ensure the page's own rect CSS cannot override the mask holes.
      if (rect.getAttribute("fill") !== "black") rect.setAttribute("fill", "black");
      setAttr(rect, "x", h.x1);
      setAttr(rect, "y", h.y1);
      setAttr(rect, "width", h.w);
      setAttr(rect, "height", h.ht);
      setAttr(rect, "rx", h.rx);
      setAttr(rect, "ry", h.ry);
    }
    for (let i = merged.length; i < maskRefs.holes.children.length; i++) {
      const rect = maskRefs.holes.children[i];
      setAttr(rect, "x", 0);
      setAttr(rect, "y", 0);
      setAttr(rect, "width", 0);
      setAttr(rect, "height", 0);
      setAttr(rect, "rx", 0);
      setAttr(rect, "ry", 0);
    }
  }

  function scheduleMediaUpdate() {
    if (mediaRaf) return;
    mediaRaf = requestAnimationFrame(() => {
      mediaRaf = 0;
      updateCrtMask();
    });
  }

  function scheduleMediaRefresh() {
    mediaListDirty = true;
    if (mediaRefreshTimer) return;
    mediaRefreshTimer = setTimeout(() => {
      mediaRefreshTimer = 0;
      try {
        const d = document.documentElement.dataset;
        d.nfRescans = String((parseInt(d.nfRescans || "0", 10) || 0) + 1);
      } catch (_e) {}
      scheduleMediaUpdate();
      scheduleScanSoon();
    }, 80);
  }

  // -----------------------------------------------------------------------
  // Page glass alpha engine
  // -----------------------------------------------------------------------

  let processed = new WeakMap();
  let bgDone = new WeakSet();
  let dirtySet = new Set();
  let traversalStack = [];
  let pendingQueue = [];
  let pendingSeen = new WeakSet();
  let scanning = false;
  let scanTimer = 0;
  let domReady = false;
  let rootStyleObserver = null;
  let lastGlassSig = "";

  function isNixfoxUi(el) {
    if (!el || el.nodeType !== 1) return false;
    const id = el.id || "";
    if (id === "nixfox-vim-root" || id === "nixfox-overlay-root") return true;
    if (id.indexOf("nixfox-crt-") === 0) return true;
    try {
      if (el.closest && el.closest('[data-nixfox="crt"]')) return true;
    } catch (_e) {}
    return false;
  }

  function isTransparentColor(color) {
    if (!color) return true;
    const s = String(color).trim().toLowerCase();
    if (s === "transparent" || s === "rgba(0, 0, 0, 0)" || s === "rgba(0,0,0,0)") return true;
    const rgb = /^rgba?\(([^)]+)\)$/.exec(s);
    if (rgb) {
      const bits = rgb[1].split(/[,\s/]+/).filter(Boolean);
      if (bits.length >= 4) return parseFloat(bits[3]) === 0;
      return false;
    }
    const slash = /\/\s*([0-9.]+)(%?)\s*\)$/.exec(s);
    if (slash) {
      const a = slash[2] ? parseFloat(slash[1]) / 100 : parseFloat(slash[1]);
      return a === 0;
    }
    return false;
  }

  function hasGradient(bgImage) {
    return !!bgImage && /gradient\(/i.test(bgImage) && !/url\(/i.test(bgImage);
  }

  function hasUrlImage(bgImage) {
    return !!bgImage && /url\(/i.test(bgImage);
  }

  function alphaMixGradient(raw) {
    if (!raw || !/gradient\(/i.test(raw)) return null;
    return raw.replace(
      /(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/gi,
      (m) => {
        const low = m.toLowerCase().replace(/\s+/g, "");
        if (low === "rgba(0,0,0,0)" || low === "transparent") return m;
        return "color-mix(in srgb, " + m + " var(--nf-page-alpha, 100%), transparent)";
      }
    );
  }

  function measure(el, cs, originalColor) {
    const rawBgImage = cs.backgroundImage || "none";
    const computedColor = cs.color || "currentColor";
    const corrected = !!originalColor && originalColor !== computedColor;
    const fg = corrected ? originalColor : computedColor;
    const pick = (value) => (corrected && value === computedColor ? fg : value);
    return {
      fg,
      bg: cs.backgroundColor || "transparent",
      bt: pick(cs.borderTopColor || "currentColor"),
      br: pick(cs.borderRightColor || "currentColor"),
      bb: pick(cs.borderBottomColor || "currentColor"),
      bl: pick(cs.borderLeftColor || "currentColor"),
      outline: pick(cs.outlineColor || "currentColor"),
      deco: pick(cs.textDecorationColor || computedColor || "currentColor"),
      rawBgImage,
      bgimg: null,
    };
  }

  function finalizeSnap(m) {
    let bgimg = null;
    if (!hasUrlImage(m.rawBgImage) && hasGradient(m.rawBgImage)) {
      bgimg = alphaMixGradient(m.rawBgImage);
    }
    return {
      fg: m.fg,
      bg: m.bg,
      bt: m.bt,
      br: m.br,
      bb: m.bb,
      bl: m.bl,
      outline: m.outline,
      deco: m.deco,
      bgimg,
      photo: hasUrlImage(m.rawBgImage),
    };
  }

  function sameSnap(a, b) {
    if (!a || !b) return false;
    return (
      a.fg === b.fg &&
      a.bg === b.bg &&
      a.bt === b.bt &&
      a.br === b.br &&
      a.bb === b.bb &&
      a.bl === b.bl &&
      a.outline === b.outline &&
      a.deco === b.deco &&
      a.bgimg === b.bgimg
    );
  }

  function applySnap(el, snap) {
    const prev = processed.get(el);
    if (prev && sameSnap(prev, snap) && el.getAttribute("data-nf-glass") === "1") {
      return;
    }
    const st = el.style;
    const setVar = (name, value) => {
      try {
        if (st.getPropertyValue(name) !== value) st.setProperty(name, value);
      } catch (_e) {}
    };
    setVar("--nf-g-fg", snap.fg);
    setVar("--nf-g-bg", snap.bg);
    setVar("--nf-g-bt", snap.bt);
    setVar("--nf-g-br", snap.br);
    setVar("--nf-g-bb", snap.bb);
    setVar("--nf-g-bl", snap.bl);
    setVar("--nf-g-outline", snap.outline);
    setVar("--nf-g-deco", snap.deco);
    if (snap.bgimg) {
      setVar("--nf-g-bgimg", snap.bgimg);
      if (el.getAttribute("data-nf-glass-img") !== "1") el.setAttribute("data-nf-glass-img", "1");
    } else {
      if (el.hasAttribute("data-nf-glass-img")) el.removeAttribute("data-nf-glass-img");
      if (st.getPropertyValue("--nf-g-bgimg")) {
        try {
          st.removeProperty("--nf-g-bgimg");
        } catch (_e) {}
      }
    }
    if (el.getAttribute("data-nf-glass") !== "1") el.setAttribute("data-nf-glass", "1");
    markersApplied = true;
    ensureElementShadowSheet(el);
    processed.set(el, snap);
  }

  function clearBackgroundOf(snap, rawBgImage) {
    const out = Object.assign({}, snap, { bg: TRANSPARENT });
    if (hasUrlImage(rawBgImage) || hasGradient(rawBgImage)) out.bgimg = "none";
    else out.bgimg = null;
    return out;
  }

  function measureRootHosts() {
    if (!glassEnabled) return [];
    const html = document.documentElement;
    if (!html) return [];
    const body = document.body;
    let htmlM = measure(html, getComputedStyle(html));
    let bodyM = body ? measure(body, getComputedStyle(body)) : null;

    const htmlPhoto = hasUrlImage(htmlM.rawBgImage);
    const bodyPhoto = bodyM ? hasUrlImage(bodyM.rawBgImage) : false;
    const htmlHasBg =
      !isTransparentColor(htmlM.bg) || (htmlM.rawBgImage !== "none" && !htmlPhoto);
    const bodyHasBg =
      !!bodyM && (!isTransparentColor(bodyM.bg) || (bodyM.rawBgImage !== "none" && !bodyPhoto));

    let htmlSnap = finalizeSnap(htmlM);
    let bodySnap = bodyM ? finalizeSnap(bodyM) : null;

    if (bodyPhoto) {
      // Keep the body's photo background opaque; clear html behind it.
      htmlSnap = clearBackgroundOf(htmlSnap, htmlM.rawBgImage);
    } else if (bodyHasBg) {
      // Body carries the page background; avoid html/body double-alpha.
      htmlSnap = clearBackgroundOf(htmlSnap, htmlM.rawBgImage);
    } else if (htmlPhoto) {
      // Keep an html photo background opaque; body stays clear.
      if (bodySnap) bodySnap = clearBackgroundOf(bodySnap, bodyM.rawBgImage);
    } else if (htmlHasBg) {
      // Html carries the page background; body stays clear.
      if (bodySnap) bodySnap = clearBackgroundOf(bodySnap, bodyM.rawBgImage);
    } else {
      if (bodySnap) bodySnap = clearBackgroundOf(bodySnap, bodyM.rawBgImage);
      htmlSnap = clearBackgroundOf(htmlSnap, htmlM.rawBgImage);
    }

    const updates = [{ el: html, snap: htmlSnap }];
    if (body && bodySnap) updates.push({ el: body, snap: bodySnap });
    return updates;
  }

  function recordBgCandidate(el, cs) {
    const raw = cs.backgroundImage || "none";
    const isPhotoBg = hasUrlImage(raw) && !/data:image\/svg/i.test(raw);
    if (isPhotoBg) {
      if (!bgUrlCandidates.has(el)) {
        bgUrlCandidates.add(el);
        bgCandidatesChanged = true;
      }
    } else if (bgUrlCandidates.has(el)) {
      bgUrlCandidates.delete(el);
      bgCandidatesChanged = true;
    }
  }

  function pushChildren(el, force) {
    const kids = el.children;
    if (kids && kids.length) {
      for (let i = kids.length - 1; i >= 0; i--) {
        traversalStack.push({ el: kids[i], force });
      }
    }
    let sr = null;
    try {
      sr = el.shadowRoot || null;
    } catch (_e) {}
    if (sr) {
      registerShadowRoot(sr);
      const skids = sr.children;
      if (skids && skids.length) {
        for (let i = skids.length - 1; i >= 0; i--) {
          traversalStack.push({ el: skids[i], force });
        }
      }
    }
  }

  function isInsideMedia(el) {
    try {
      let n = el;
      while (n) {
        if (n.nodeType === 1) {
          const tag = String(n.tagName || "").toUpperCase();
          if (MEDIA_TAGS.has(tag) || n.getAttribute("role") === "img") return true;
        }
        if (n.parentElement) n = n.parentElement;
        else if (n.parentNode && n.parentNode.host) n = n.parentNode.host;
        else n = null;
      }
    } catch (_e) {}
    return false;
  }

  function queuePending(el, force) {
    if (!el || el.nodeType !== 1 || !el.isConnected) return;
    if (isNixfoxUi(el) || pendingSeen.has(el)) return;
    if (isInsideMedia(el)) return;
    pendingSeen.add(el);
    pendingQueue.push({ el, force: !!force });
  }

  function drainPendingQueue() {
    if (!pendingQueue.length) return;
    const q = pendingQueue;
    pendingQueue = [];
    pendingSeen = new WeakSet();
    // Stack pops from the end, so push in reverse to keep FIFO order.
    for (let i = q.length - 1; i >= 0; i--) {
      const item = q[i];
      if (item && item.el && item.el.isConnected) traversalStack.push(item);
    }
  }

  function pushInitialNodes() {
    if (!document.body) return;
    const kids = document.body.children;
    for (let i = kids.length - 1; i >= 0; i--) {
      traversalStack.push({ el: kids[i], force: false });
    }
  }

  function runScanChunk() {
    if (scanning) return;
    if (!document.body) return;
    if (!traversalStack.length && pendingQueue.length) drainPendingQueue();
    scanning = true;
    const started = performance.now();
    const updates = [];
    let rootUpdates = [];
    let count = 0;
    const parentGlassColorCache = new WeakMap();
    const chunkOriginalColor = new WeakMap();
    try {
      const rootHostsDone =
        processed.has(document.documentElement) &&
        (!document.body || processed.has(document.body));
      if (!rootHostsDone) {
        rootUpdates = measureRootHosts();
        for (let i = 0; i < rootUpdates.length; i++) {
          if (rootUpdates[i] && rootUpdates[i].el && rootUpdates[i].snap) {
            chunkOriginalColor.set(rootUpdates[i].el, rootUpdates[i].snap.fg);
          }
        }
      }
      while (traversalStack.length) {
        if (count > 0 && performance.now() - started >= SCAN_BUDGET_MS) break;
        if (count > 800) break;
        const item = traversalStack.pop();
        const el = item.el;
        if (!el || el.nodeType !== 1 || !el.isConnected) continue;
        if (isNixfoxUi(el)) continue;
        const tag = String(el.tagName || "").toUpperCase();
        if (SKIP_TAGS.has(tag)) continue;
        if (MEDIA_TAGS.has(tag) || el.getAttribute("role") === "img") {
          bgDone.add(el);
          continue;
        }
        const force = !!item.force;
        if (hasPageStyleOverride(el)) {
          const wasDirty = dirtySet.has(el);
          bgDone.add(el);
          dirtySet.delete(el);
          count++;
          pushChildren(el, force || wasDirty);
          continue;
        }
        if (glassEnabled) {
          if (!force && processed.has(el) && !dirtySet.has(el)) continue;
        } else if (!force && bgDone.has(el)) {
          continue;
        }
        let cs;
        try {
          cs = getComputedStyle(el);
        } catch (_e) {
          continue;
        }
        recordBgCandidate(el, cs);
        if (!glassEnabled) {
          if (markersApplied && !el.hasAttribute("data-nf-glass")) unmarkedWhileOff.add(el);
        }
        if (glassEnabled) {
          let originalColor = null;
          if (!deferredGlassScan) {
            // The element itself is unmarked so its own properties are still
            // the page's originals, but an inherited color can come from an
            // already glassed parent (possibly one processed earlier in this
            // same chunk and therefore not yet applied). Use the parent's
            // captured original color to avoid compounding alpha.
            let p = el.parentElement;
            if (!p && el.parentNode && el.parentNode.host) p = el.parentNode.host;
            if (p) {
              const psnap = processed.get(p);
              const parentOriginal = psnap ? psnap.fg : chunkOriginalColor.get(p);
              if (parentOriginal) {
                let pColor = parentGlassColorCache.get(p);
                if (pColor === undefined) {
                  try {
                    pColor = getComputedStyle(p).color;
                  } catch (_e) {
                    pColor = null;
                  }
                  parentGlassColorCache.set(p, pColor);
                }
                if (pColor && pColor === cs.color) originalColor = parentOriginal;
              }
            }
          }
          const snap = finalizeSnap(measure(el, cs, originalColor));
          chunkOriginalColor.set(el, snap.fg);
          updates.push({ el, snap });
        }
        const wasDirty = dirtySet.has(el);
        bgDone.add(el);
        dirtySet.delete(el);
        count++;
        pushChildren(el, force || wasDirty);
      }
    } catch (_err) {
      // Keep scan scheduling alive even if one element triggers a host-page
      // edge case; the remaining traversal continues on the next chunk.
    } finally {
      try {
        for (let i = 0; i < rootUpdates.length; i++) {
          applySnap(rootUpdates[i].el, rootUpdates[i].snap);
        }
        for (let i = 0; i < updates.length; i++) {
          applySnap(updates[i].el, updates[i].snap);
        }
      } catch (_e) {}
      scanning = false;
    }
    if (bgCandidatesChanged || shadowRootsChanged) {
      bgCandidatesChanged = false;
      shadowRootsChanged = false;
      mediaListDirty = true;
      scheduleMediaRefresh();
    }
    if (!traversalStack.length && pendingQueue.length) drainPendingQueue();
    if (traversalStack.length) {
      scheduleScanSoon(0);
    } else {
      if (deferredGlassScan) finishDeferredGlass();
      scheduleMediaUpdate();
    }
  }

  function finishDeferredGlass() {
    if (!deferredGlassScan) return;
    deferredGlassScan = false;
    for (const sr of deferredShadowRoots) adoptShadowSheet(sr);
    deferredShadowRoots = new Set();
    try {
      root.setAttribute("data-nf-page-glass", "on");
    } catch (_e) {}
  }

  function scheduleScanSoon(delay) {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = 0;
      if (!domReady || !document.body) return;
      if (!traversalStack.length && pendingQueue.length) drainPendingQueue();
      if (traversalStack.length) runScanChunk();
      else if (deferredGlassScan) finishDeferredGlass();
    }, delay || 0);
  }

  function syncGlassFromCss() {
    let on = "0";
    let alpha = "";
    let strong = "";
    try {
      const cs = getComputedStyle(document.documentElement);
      on = cs.getPropertyValue("--nf-transparency-on").trim();
      alpha = cs.getPropertyValue("--nf-page-alpha").trim();
      strong = cs.getPropertyValue("--nf-page-alpha-strong").trim();
    } catch (_e) {
      return;
    }
    const sig = on + "|" + alpha + "|" + strong;
    if (sig === lastGlassSig) return;
    lastGlassSig = sig;
    const enabled = on === "1" && !!alpha && alpha !== "100%" && alpha !== "100";
    if (enabled === glassEnabled) return;
    setGlassEnabled(enabled);
  }

  function setGlassEnabled(enabled) {
    if (enabled === glassEnabled) return;
    glassEnabled = !!enabled;
    if (glassEnabled) {
      deferredGlassScan = false;
      deferredShadowRoots = new Set();
      if (markersApplied) {
        // Re-enabling after glass was off: snapshots/markers captured earlier
        // are still valid. Restore the rules immediately, re-adopt sheets for
        // shadow roots that already carry markers, and scan only elements
        // that were added/left unmarked while transparency was off.
        root.setAttribute("data-nf-page-glass", "on");
        for (const sr of shadowRoots) {
          if (markedShadowRoots.has(sr)) adoptShadowSheet(sr);
        }
        const list = Array.from(unmarkedWhileOff);
        unmarkedWhileOff = new Set();
        for (const el of list) {
          if (el && el.nodeType === 1 && el.isConnected && !pendingSeen.has(el)) {
            pendingSeen.add(el);
            pendingQueue.push({ el, force: false });
          }
        }
        if (!traversalStack.length && pendingQueue.length) drainPendingQueue();
        scheduleScanSoon(0);
      } else {
        // First enable: progressive scan over the document.
        root.setAttribute("data-nf-page-glass", "on");
        processed = new WeakMap();
        bgDone = new WeakSet();
        dirtySet = new Set();
        traversalStack = [];
        pendingQueue = [];
        pendingSeen = new WeakSet();
        unmarkedWhileOff = new Set();
        pushInitialNodes();
        scheduleScanSoon(0);
      }
    } else {
      deferredGlassScan = false;
      deferredShadowRoots = new Set();
      root.removeAttribute("data-nf-page-glass");
      for (const sr of shadowRoots) removeShadowSheet(sr);
      adoptedShadowRoots = new WeakSet();
      unmarkedWhileOff = new Set();
      // Markers stay in the DOM (inert while data-nf-page-glass is off), so
      // re-enabling transparency restores html/body + descendant glass at once.
    }
    scheduleMediaUpdate();
  }

  function applyState(payload) {
    if (!payload || !payload.ok || !payload.theme || !payload.state) return;
    try {
      if (Nixfox.applyTheme) {
        Nixfox.applyTheme(root, payload.theme, payload.state.knobs || {});
      }
    } catch (_e) {}
    syncGlassFromCss();
  }

  function requestState() {
    try {
      if (typeof browser !== "undefined" && browser.runtime && browser.runtime.sendMessage) {
        browser.runtime.sendMessage({ type: "getState" }).then((res) => {
          if (res && res.ok) applyState(res);
        }).catch(() => {});
      }
    } catch (_e) {}
  }

  // -----------------------------------------------------------------------
  // Observers + boot
  // -----------------------------------------------------------------------

  function onScroll() {
    scheduleMediaUpdate();
    if (glassEnabled && traversalStack.length) scheduleScanSoon(0);
  }

  function onResize() {
    scheduleMediaUpdate();
    scheduleMediaRefresh();
  }

  function onResourceLoad() {
    scheduleMediaUpdate();
    scheduleShadowDiscovery(350);
  }

  const OWN_SELECTOR =
    '[data-nixfox],#nixfox-vim-root,#nixfox-overlay-root,#nixfox-overlay-style,[id^="nixfox-crt-"]';

  function isOwnNode(n) {
    if (!n) return false;
    const el = n.nodeType === 1 ? n : n.parentElement;
    if (!el) return false;
    try {
      return !!(el.closest && el.closest(OWN_SELECTOR));
    } catch (_e) {
      return false;
    }
  }

  function nodeHasMedia(node) {
    if (node.nodeType !== 1) return false;
    try {
      if (node.shadowRoot) return true;
      return node.matches(MEDIA_SELECTOR) || !!node.querySelector(MEDIA_SELECTOR);
    } catch (_e) {
      return true;
    }
  }

  function attrAffectsMedia(t) {
    if (!t || t.nodeType !== 1) return false;
    if (nodeHasMedia(t)) return true;
    for (let i = 0; i < mediaList.length; i++) {
      try {
        if (t.contains(mediaList[i])) return true;
      } catch (_e) {}
    }
    return false;
  }

  function onMutations(mutations) {
    let touched = false;
    let added = false;
    for (const m of mutations) {
      if (isOwnNode(m.target)) continue;
      if (m.type === "childList") {
        if (m.addedNodes && m.addedNodes.length && domReady) {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1 && !isNixfoxUi(node) && !isOwnNode(node)) {
              queuePending(node, false);
              if (discoverShadowRoots(node) || nodeHasMedia(node)) touched = true;
              added = true;
            }
          }
        }
        if (m.removedNodes && m.removedNodes.length && !touched) {
          for (const node of m.removedNodes) {
            if (node.nodeType === 1 && !isOwnNode(node) && nodeHasMedia(node)) {
              touched = true;
              break;
            }
          }
        }
      } else if (m.type === "attributes") {
        if (!touched && attrAffectsMedia(m.target)) touched = true;
      }
    }
    if (touched) {
      mediaListDirty = true;
      scheduleMediaRefresh();
    }
    if (added || touched) scheduleShadowDiscovery(350);
  }

  function onDomReady() {
    if (domReady) return;
    domReady = true;
    ensureCrtLayers();
    syncGlassFromCss();
    discoverShadowRoots(document);
    if (document.body) {
      if (resizeObserver) {
        try {
          resizeObserver.observe(document.body);
        } catch (_e) {}
      }
    }
    // The state request can enable glass while the parser is still building
    // <body>, leaving an early partial stack. Always index the complete body
    // once DOMContentLoaded arrives, otherwise newly parsed sections (e.g.
    // YouTube recommendations/comments) would never be glassed.
    traversalStack = [];
    pendingQueue = [];
    pendingSeen = new WeakSet();
    pushInitialNodes();
    scheduleScanSoon(0);
    scheduleMediaUpdate();
    setTimeout(() => {
      if (domReady) discoverShadowRoots(document);
    }, 400);
    setTimeout(() => {
      if (domReady) discoverShadowRoots(document);
    }, 1400);
    try {
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => scheduleMediaUpdate()).catch(() => {});
      }
    } catch (_e) {}
  }

  function init() {
    root = document.documentElement;
    ensureCrtLayers();
    syncGlassFromCss();
    requestState();

    try {
      domObserver = new MutationObserver(onMutations);
      domObserver.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "hidden", "open"],
      });
    } catch (_e) {}

    try {
      let rootSnap = "";
      let rootRaf = 0;
      const snap = () => {
        const st = root.style;
        return (
          (st.getPropertyValue("--nf-transparency-on") || "") + "|" +
          (st.getPropertyValue("--nf-page-alpha") || "") + "|" +
          (st.getPropertyValue("--nf-page-alpha-strong") || "") + "|" +
          (root.className || "")
        );
      };
      rootSnap = snap();
      rootStyleObserver = new MutationObserver(() => {
        if (rootRaf) return;
        rootRaf = requestAnimationFrame(() => {
          rootRaf = 0;
          const n = snap();
          if (n === rootSnap) return;
          rootSnap = n;
          syncGlassFromCss();
        });
      });
      rootStyleObserver.observe(root, { attributes: true, attributeFilter: ["style", "class"] });
    } catch (_e) {}

    if (typeof browser !== "undefined" && browser.runtime && browser.runtime.onMessage) {
      browser.runtime.onMessage.addListener((msg) => {
        if (msg && msg.type === "stateChanged" && msg.payload && msg.payload.ok) {
          applyState(msg.payload);
        }
      });
    }

    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("load", onResourceLoad, { once: true });
    document.addEventListener("load", onResourceLoad, true);
    window.addEventListener("transitionend", onResourceLoad, true);
    window.addEventListener("animationend", onResourceLoad, true);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        scheduleMediaUpdate();
        if (glassEnabled && traversalStack.length) scheduleScanSoon(0);
      }
    });
    if (window.visualViewport) {
      try {
        window.visualViewport.addEventListener("resize", scheduleMediaUpdate);
        window.visualViewport.addEventListener("scroll", scheduleMediaUpdate);
      } catch (_e) {}
    }
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", onDomReady, { once: true });
    } else {
      onDomReady();
    }
  }

  window.NixfoxPageEffects = {
    _loaded: true,
    refreshMedia: scheduleMediaUpdate,
    scan: () => scheduleScanSoon(0),
    isGlassEnabled: () => glassEnabled,
  };

  if (root) {
    try {
      init();
    } catch (_e) {}
  } else {
    try {
      const waitMo = new MutationObserver(() => {
        if (!document.documentElement) return;
        waitMo.disconnect();
        root = document.documentElement;
        try {
          init();
        } catch (_e) {}
      });
      waitMo.observe(document, { childList: true });
    } catch (_e) {}
  }
})();
