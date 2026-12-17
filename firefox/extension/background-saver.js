/* NIXFOX screensaver controller (background). Idleness comes from browser.idle,
 * which is system-wide: keys typed into an iframe, the urlbar, the sidebar or
 * devtools all count as activity, which per-page listeners can never see.
 *
 * On "idle": take the active tab of the last-focused normal window; skip when
 * that window is fullscreen or the tab is audible; probe every frame of the tab
 * (shared/saver-probe.js via executeScript allFrames, plus the page's own
 * saver.js probe) and let any playing media veto; inject the engine + the one
 * scene on demand; ask the tab to start. On "active": ask it to stop.
 *
 * Known gaps (accepted): media in closed shadow roots, canvas/WebGL video, and
 * frames we may not inject into (no host permission) are only covered by
 * tab.audible, so a muted autoplay video in such a frame does not veto.
 *
 * Extension pages open a port named "nixfoxSaver" and get { idle: true } back;
 * without that answer they run their own local timer. The same port accepts
 * { op: "simulate", state } and { op: "status" } from extension pages (tests).
 *
 * Config: self.NIXFOX_START.saver, overridden by storage.local nixfoxStart.saver:
 *   { enabled, idleMinutes, scene }.  browser.idle minimum interval is 15 s.
 */
(function () {
  "use strict";
  if (!browser.idle || !browser.tabs || !browser.windows) return;

  const DEFAULTS = { enabled: true, idleMinutes: 5, scene: "random" };
  const SCENES = ["gothic-l", "drift", "level-0"];
  let cfg = Object.assign({}, DEFAULTS);
  const shown = new Set();
  let busy = false;

  async function loadConfig() {
    let stored = null;
    try {
      const res = await browser.storage.local.get("nixfoxStart");
      stored = res && res.nixfoxStart && res.nixfoxStart.saver;
    } catch (_e) {}
    cfg = Object.assign({}, DEFAULTS, (self.NIXFOX_START && self.NIXFOX_START.saver) || {}, stored || {});
    try {
      browser.idle.setDetectionInterval(Math.max(15, Math.round((Number(cfg.idleMinutes) || DEFAULTS.idleMinutes) * 60)));
    } catch (_e) {}
  }

  const send = (tabId, msg) =>
    browser.tabs.sendMessage(tabId, Object.assign({ type: "nixfoxSaver" }, msg)).catch(() => null);

  async function framesPlaying(tabId) {
    try {
      const res = await browser.tabs.executeScript(tabId, {
        file: "shared/saver-probe.js",
        allFrames: true,
        matchAboutBlank: true,
      });
      return Array.isArray(res) && res.some((r) => r === true);
    } catch (_e) {
      return false; // no permission for this page: rely on tab.audible
    }
  }

  function pickScene() {
    if (cfg.scene && cfg.scene !== "random" && SCENES.includes(cfg.scene)) return cfg.scene;
    return SCENES[Math.floor(Math.random() * SCENES.length)];
  }

  async function begin(tabId, scene, probe) {
    try {
      if (!probe.engine) await browser.tabs.executeScript(tabId, { file: "shared/saver-engine.js" });
      if (scene === "gothic-l" && !probe.glyph) await browser.tabs.executeScript(tabId, { file: "shared/glyph-data.js" });
      if (!probe.scenes.includes(scene)) await browser.tabs.executeScript(tabId, { file: "shared/saver-scenes/" + scene + ".js" });
    } catch (_e) {
      return false;
    }
    const res = await send(tabId, { op: "start", scene });
    return !!(res && res.ok);
  }

  async function onIdle(tabId) {
    if (!cfg.enabled || shown.size || busy) return "disabled-or-showing";
    busy = true;
    try {
      let tab;
      if (tabId != null) {
        tab = await browser.tabs.get(tabId).catch(() => null); // test hook: explicit target
      } else {
        const win = await browser.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
        if (!win) return "no-window";
        if (win.state === "fullscreen") return "fullscreen";
        [tab] = await browser.tabs.query({ active: true, windowId: win.id });
      }
      if (!tab) return "no-tab";
      if (tab.audible) return "audible";
      const probe = await send(tab.id, { op: "probe" });
      if (!probe || !probe.ok) return "no-content-script";
      if (probe.playing || probe.hidden || probe.pass) return "vetoed";
      if (await framesPlaying(tab.id)) return "frame-playing";
      let scene = pickScene();
      let ok = await begin(tab.id, scene, probe);
      if (!ok && scene !== "drift") {
        scene = "drift"; // e.g. gothic-l without glyph data
        ok = await begin(tab.id, scene, probe);
      }
      if (ok) shown.add(tab.id);
      return ok ? "started" : "start-failed";
    } finally {
      busy = false;
    }
  }

  async function onActive() {
    const ids = Array.from(shown);
    shown.clear();
    await Promise.all(ids.map((id) => send(id, { op: "stop" })));
  }

  function onState(state, tabId) {
    if (state === "idle") return onIdle(tabId);
    if (state === "active") return onActive().then(() => "stopped");
    return Promise.resolve("ignored");
  }

  browser.idle.onStateChanged.addListener(onState);
  browser.tabs.onRemoved.addListener((id) => shown.delete(id));
  browser.tabs.onUpdated.addListener((id, info) => {
    if (info.status === "loading") shown.delete(id);
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.nixfoxStart) loadConfig();
  });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== "nixfoxSaver") return;
    const trusted = !!(port.sender && port.sender.url && port.sender.url.startsWith(browser.runtime.getURL("")));
    try {
      port.postMessage({ type: "mode", idle: true });
    } catch (_e) {}
    port.onMessage.addListener(async (msg) => {
      if (!trusted || !msg || typeof msg !== "object") return;
      try {
        if (msg.op === "simulate") port.postMessage({ type: "simulated", state: msg.state, result: await onState(msg.state, msg.tabId) });
        else if (msg.op === "status") port.postMessage({ type: "status", shown: Array.from(shown), cfg });
      } catch (_e) {}
    });
  });

  loadConfig();
})();
