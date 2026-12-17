/* Injected by background-saver.js into every frame of the active tab right
 * before the screensaver starts. The completion value is the answer: true if
 * any <video>/<audio> in this frame (including open shadow roots) is playing.
 * Closed shadow roots, canvas/WebGL video and cross-process-hidden media can't
 * be seen; tab.audible covers audible ones.
 */
(function () {
  "use strict";
  function walk(node) {
    var media = node.querySelectorAll("video,audio");
    for (var i = 0; i < media.length; i++) {
      if (!media[i].paused && !media[i].ended) return true;
    }
    var all = node.querySelectorAll("*");
    for (var j = 0; j < all.length; j++) {
      if (all[j].shadowRoot && walk(all[j].shadowRoot)) return true;
    }
    return false;
  }
  return walk(document);
})();
