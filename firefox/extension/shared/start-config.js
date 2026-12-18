/* NIXFOX start page settings. This placeholder is replaced at Nix build time
 * (like shared/themes.js) with the values from the Nix options. Shape:
 *   window.NIXFOX_START = {
 *     boot:   { enabled, minMs },
 *     layout: "split" | "three-columns" | "left-stack" | "top-wide",
 *     panes:  ["matrix", "fetch", "github"],     // order = slot order
 *     fetch:  { tool },                          // nitch | fastfetch
 *     github: { user, enabled },
 *     matrix: { speed, density, charset },       // charset: katakana | binary | ascii
 *     saver:  { enabled, idleMinutes, scene }    // scene: random | gothic-l | drift | level-0
 *   };
 * browser.storage.local key `nixfoxStart` (same shape) overrides it at runtime.
 */
window.NIXFOX_START = window.NIXFOX_START || {};
