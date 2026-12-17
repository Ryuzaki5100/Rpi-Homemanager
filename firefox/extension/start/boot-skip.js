/* Registered before shared/vim.js so any key or click can skip the boot
 * sequence (start.js installs window.__nfBootSkip once the boot is running).
 */
(function () {
  "use strict";
  function onInput(e) {
    if (!document.getElementById("boot")) return;
    window.__nfBootSkipped = true;
    if (e.type === "keydown") {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    if (window.__nfBootSkip) window.__nfBootSkip();
  }
  window.addEventListener("keydown", onInput, true);
  window.addEventListener("pointerdown", onInput, true);
})();
