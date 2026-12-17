/* NIXFOX idle screensaver, content/page side. Deliberately tiny: it parses on
 * every web page, so the drawing engine (saver-engine.js) and scenes
 * (saver-scenes/*.js, glyph-data.js) are injected on demand by
 * background-saver.js when the system goes idle.
 *
 * Idleness is decided in the background with browser.idle (system-wide, so
 * typing in an iframe, the urlbar, the sidebar or devtools all count as
 * activity). This script only reacts to runtime messages
 *   { type: "nixfoxSaver", op: "probe" | "start" | "stop", scene?, force? }
 * and, while the saver is showing, dismisses it on any input.
 * No page listeners exist while the saver is not showing. Exception: extension
 * pages (start, terminal) fall back to a local idle timer (passive listeners)
 * if the background does not answer {op:"mode"} with { idle: true }.
 *
 * Config (fallback only; the background reads the same):
 *   window.NIXFOX_START.saver, overridden by storage.local nixfoxStart.saver
 *   { enabled: true, idleMinutes: 5, scene: "random" | "gothic-l" | "drift" | "level-0" }
 *
 * Scene contract (see saver-engine.js, scenes call NixfoxSaver.register):
 *   dots   { name, fps, period, init?(ctx), draw(c, t, ctx), available?() }
 *   pixels { mode: "pixels", ... draw(px, t, ctx) }
 */
(function (root) {
  "use strict";

  if (root.NixfoxSaver) return;

  const DEFAULTS = { enabled: true, idleMinutes: 5, scene: "random" };
  const scenes = {};
  let cfg = Object.assign({}, DEFAULTS);
  let running = false;
  let startedAt = 0;
  let fallback = false;
  let lastActivity = Date.now();
  let idleTimer = 0;

  // Any <video>/<audio> actually playing, including open shadow roots and
  // same-origin iframes of this document.
  function playingIn(doc, depth) {
    let found = false;
    const walk = (node) => {
      const media = node.querySelectorAll("video,audio");
      for (let i = 0; i < media.length; i++) {
        if (!media[i].paused && !media[i].ended) return (found = true);
      }
      const all = node.querySelectorAll("*");
      for (let i = 0; i < all.length && !found; i++) {
        const el = all[i];
        if (el.shadowRoot && walk(el.shadowRoot)) return true;
        if (depth < 4 && (el.tagName === "IFRAME" || el.tagName === "FRAME")) {
          try {
            if (el.contentDocument && playingIn(el.contentDocument, depth + 1)) return (found = true);
          } catch (_e) {} // cross-origin: the background probe covers it
        }
      }
      return found;
    };
    return walk(doc);
  }

  function canStart() {
    const de = document.documentElement;
    if (!de || document.hidden || document.fullscreenElement) return false;
    if (de.dataset.nfMode === "pass") return false;
    return !playingIn(document, 0);
  }

  // ---- dismissal (listeners exist only while showing) -------------------------
  const PASSIVE = ["mousedown", "mousemove", "wheel", "touchstart", "pointerdown"];
  const KEYS = ["keydown", "keyup", "keypress"];

  function onDismiss(e) {
    if (!running) return;
    if (e.type === "mousemove" && (Date.now() - startedAt < 700 || (e.movementX === 0 && e.movementY === 0))) return;
    if (KEYS.indexOf(e.type) >= 0) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type !== "keydown") return;
    }
    stop();
  }

  function attach(on) {
    const fn = on ? "addEventListener" : "removeEventListener";
    for (const ev of PASSIVE) window[fn](ev, onDismiss, { capture: true, passive: true });
    for (const ev of KEYS) window[fn](ev, onDismiss, { capture: true, passive: false });
  }

  function start(sceneName, opts) {
    if (running) return NixfoxSaver.scene;
    if (!(opts && opts.force) && !canStart()) return null;
    const eng = NixfoxSaver.engine;
    if (!eng) return null;
    const name = eng.play(sceneName || cfg.scene);
    if (!name) return null;
    running = true;
    startedAt = Date.now();
    attach(true);
    detachFallback();
    return name;
  }

  function stop() {
    if (!running) return;
    running = false;
    attach(false);
    if (NixfoxSaver.engine) NixfoxSaver.engine.halt();
    lastActivity = Date.now();
    armFallback();
  }

  // ---- local fallback (extension pages only) ----------------------------------
  const ACTIVITY = ["keydown", "mousedown", "mousemove", "wheel", "touchstart"];
  const bump = () => (lastActivity = Date.now());

  function detachFallback() {
    clearTimeout(idleTimer);
    for (const ev of ACTIVITY) window.removeEventListener(ev, bump, true);
  }

  function armFallback() {
    clearTimeout(idleTimer);
    if (!fallback || !cfg.enabled || running) return;
    const idleMs = Math.max(0.01, Number(cfg.idleMinutes) || DEFAULTS.idleMinutes) * 60000;
    idleTimer = setTimeout(() => {
      if (running) return;
      if (Date.now() - lastActivity < idleMs - 20) return armFallback();
      if (!start()) lastActivity = Date.now();
      armFallback();
    }, Math.max(50, idleMs - (Date.now() - lastActivity)));
  }

  function enableFallback() {
    if (fallback) return;
    fallback = true;
    for (const ev of ACTIVITY) window.addEventListener(ev, bump, { capture: true, passive: true });
    armFallback();
  }

  function configure(next) {
    cfg = Object.assign({}, DEFAULTS, cfg, next && typeof next === "object" ? next : {});
    if (!cfg.enabled && running) stop();
    armFallback();
  }

  // ---- background messages ----------------------------------------------------
  function onMessage(msg) {
    if (!msg || msg.type !== "nixfoxSaver") return undefined;
    if (msg.op === "probe") {
      return Promise.resolve({
        ok: true,
        playing: playingIn(document, 0),
        hidden: !!document.hidden,
        pass: document.documentElement.dataset.nfMode === "pass",
        engine: !!NixfoxSaver.engine,
        glyph: !!root.NIXFOX_GOTHIC_L,
        scenes: Object.keys(scenes),
        running,
      });
    }
    if (msg.op === "start") {
      const name = start(msg.scene, { force: !!msg.force });
      return Promise.resolve({ ok: !!name, scene: name, error: name ? undefined : "not started (busy, hidden or scene not loaded)" });
    }
    if (msg.op === "stop") {
      stop();
      return Promise.resolve({ ok: true });
    }
    return undefined;
  }

  function install() {
    try {
      if (typeof browser === "undefined" || !browser.runtime || !browser.runtime.onMessage) return;
      browser.runtime.onMessage.addListener(onMessage);
      if (location.protocol !== "moz-extension:") return;
      // Extension pages: take config, and run the local timer unless the
      // background (browser.idle) owns idleness.
      configure(root.NIXFOX_START && root.NIXFOX_START.saver);
      if (browser.storage && browser.storage.local) {
        browser.storage.local.get("nixfoxStart").then((res) => {
          const s = res && res.nixfoxStart && res.nixfoxStart.saver;
          if (s) configure(s);
        }, () => {});
        browser.storage.onChanged.addListener((ch, area) => {
          if (area === "local" && ch.nixfoxStart) {
            const nv = ch.nixfoxStart.newValue;
            configure(Object.assign({}, DEFAULTS, (root.NIXFOX_START && root.NIXFOX_START.saver) || {}, (nv && nv.saver) || {}));
          }
        });
      }
      // Handshake with background-saver.js over a port (a runtime message could
      // be answered first by an unrelated listener): idle:true means it owns idleness.
      let answered = false;
      const port = browser.runtime.connect({ name: "nixfoxSaver" });
      port.onMessage.addListener((m) => {
        if (m && m.idle) answered = true;
      });
      setTimeout(() => {
        if (!answered) enableFallback();
      }, 1500);
    } catch (_e) {}
  }

  const NixfoxSaver = (root.NixfoxSaver = {
    scenes,
    engine: null,
    util: null,
    register(scene) {
      if (scene && scene.name && typeof scene.draw === "function") scenes[scene.name] = scene;
    },
    configure,
    start,
    stop,
    install,
    get running() {
      return running;
    },
    get scene() {
      const el = document.getElementById("nixfox-saver");
      return running && el ? el.dataset.scene : null;
    },
  });

  install();
})(typeof window !== "undefined" ? window : globalThis);
