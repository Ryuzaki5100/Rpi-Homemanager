/* Standalone palette tab (fallback for privileged pages where content scripts
 * cannot be injected). It reuses the exact same overlay UI as web pages. */
(function () {
  "use strict";
  const Nixfox = window.Nixfox || {};

  function apply(payload) {
    if (payload && payload.ok) Nixfox.applyTheme(document.documentElement, payload.theme, payload.state.knobs);
  }

  const fallback = Nixfox.fallbackPayload ? Nixfox.fallbackPayload() : null;
  if (fallback) apply(fallback);

  try {
    const port = browser.runtime.connect({ name: "palette" });
    port.onMessage.addListener((msg) => {
      if (msg && msg.type === "stateChanged") apply(msg.payload);
      if (window.NixfoxOverlay) window.NixfoxOverlay.handlePortMessage(msg);
    });
  } catch (_e) {}

  browser.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "stateChanged") apply(msg.payload);
    if (window.NixfoxOverlay) window.NixfoxOverlay.handleMessage(msg);
  });

  browser.runtime
    .sendMessage({ type: "getState" })
    .then((res) => {
      apply(res);
      if (window.NixfoxOverlay) window.NixfoxOverlay.openPalette();
    })
    .catch(() => {
      if (window.NixfoxOverlay) window.NixfoxOverlay.openPalette();
    });
})();
