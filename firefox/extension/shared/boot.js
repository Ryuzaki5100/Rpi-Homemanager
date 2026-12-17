/* NIXFOX extension-page boot: hydrate the last known theme synchronously from
 * the background's localStorage cache before first paint, so start / sidebar /
 * terminal pages never flash the build-time fallback palette while waiting for
 * the background process to answer getState.
 */
(function () {
  "use strict";

  const html = document.documentElement;
  if (!html) return;

  const CACHE_KEY = "nixfoxStateCache";
  const Nixfox = window.Nixfox || {};

  // In case the HTML did not carry the class, still mask until hydrated.
  if (!html.classList.contains("nf-boot")) html.classList.add("nf-boot");

  let cached = null;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (raw) cached = JSON.parse(raw);
  } catch (_e) {
    cached = null;
  }

  function isValid(payload) {
    return !!(payload && payload.ok && payload.theme && payload.state);
  }

  function applyCached(payload) {
    if (!isValid(payload)) return false;
    window.__nixfoxCachedPayload = payload;
    try {
      if (Nixfox.applyTheme) {
        Nixfox.applyTheme(html, payload.theme, payload.state.knobs || {});
      }
    } catch (_e) {}
    return true;
  }

  function reveal(payload) {
    const had = applyCached(payload);
    if (!had && !window.__nixfoxCachedPayload) applyCached(cached);
    html.classList.remove("nf-boot");
    html.setAttribute("data-nf-ready", "1");
    return had;
  }

  const hydrated = applyCached(cached);
  if (hydrated) {
    html.classList.remove("nf-boot");
    html.setAttribute("data-nf-ready", "1");
  } else {
    // Safety net: never leave an extension page hidden forever if the
    // background is slow or the native host is unavailable.
    setTimeout(() => {
      html.classList.remove("nf-boot");
    }, 1800);
  }

  window.NixfoxBoot = {
    cached: isValid(cached) ? cached : null,
    hydrate: applyCached,
    reveal,
  };
})();
