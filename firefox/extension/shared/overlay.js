/* NIXFOX in-page overlay: command palette + recent-tab MRU HUD.
 *
 * Rendered in light DOM so the NIXFOX Vim layer and page inputs see the
 * focused palette input normally. Every rule is scoped under
 * #nixfox-overlay-root and uses !important where a host page could otherwise
 * leak into the terminal UI.
 */
(function () {
  "use strict";
  if (window.NixfoxOverlay) return;

  const Nixfox = window.Nixfox || {};
  const ROOT_ID = "nixfox-overlay-root";
  const STYLE_ID = "nixfox-overlay-style";

  let rootEl = null;
  let styleEl = null;
  let backdropEl = null;
  let paletteEl = null;
  let mruEl = null;
  let glassPanelEl = null;
  let glassToggleEl = null;
  let glassRangeEl = null;
  let glassValueEl = null;
  let glassHintEl = null;
  let glassCurrentEl = null;
  let paletteInput = null;
  let resultsEl = null;
  let noticeEl = null;
  let mruListEl = null;
  let stateLabelEl = null;
  let footerThemeEl = null;
  let current = null;

  let paletteOpen = false;
  let paletteData = null;
  let paletteQuery = "";
  let paletteItems = []; // flattened actionable items
  let paletteRows = []; // headers + items for rendering
  let paletteSelected = 0;
  let paletteNotice = "";
  let paletteNormal = false;
  let paletteSavedCaret = null;
  let paletteJAt = 0;
  let mruState = null;
  let glassOpen = false;
  const CATEGORY_ORDER = [
    "SEARCH",
    "TERMINAL",
    "SPLIT",
    "RECENT",
    "TABS",
    "COMMANDS",
    "THEMES",
    "BOOKMARKS",
    "HISTORY",
    "CLOSED",
    "KEYS",
  ];

  const CSS = `
#nixfox-overlay-root {
  all: initial;
  position: fixed !important;
  inset: 0 !important;
  z-index: 2147483647 !important;
  pointer-events: none !important;
  font-family: "JetBrainsMono Nerd Font", "JetBrains Mono", ui-monospace, monospace !important;
  color: var(--nf-fg, #ffb000) !important;
  line-height: 1.35 !important;
  font-size: 14px !important;
  text-align: left !important;
  -webkit-font-smoothing: antialiased !important;
}
#nixfox-overlay-root * {
  box-sizing: border-box !important;
  font-family: inherit !important;
}
#nixfox-overlay-root .nf-hidden { display: none !important; }
#nixfox-overlay-root .nf-backdrop {
  position: fixed !important;
  inset: 0 !important;
  background:
    repeating-linear-gradient(to bottom, rgba(0,0,0,0) 0px, rgba(0,0,0,0) 1px, var(--nf-scanline, rgba(0,0,0,.55)) 2px, rgba(0,0,0,0) 3px),
    radial-gradient(ellipse at center, rgba(0,0,0,0.72) 0%, rgba(0,0,0,0.9) 100%) !important;
  pointer-events: auto !important;
}
#nixfox-overlay-root .nf-palette {
  position: fixed !important;
  top: 8vh !important;
  left: 50% !important;
  transform: translateX(-50%) !important;
  width: min(920px, 88vw) !important;
  max-height: 80vh !important;
  display: flex !important;
  flex-direction: column !important;
  background: color-mix(in srgb, var(--nf-bg, #0a0a08) var(--nf-glass-pct-strong, 100%), transparent) !important;
  color: var(--nf-fg, #ffb000) !important;
  border: 1px solid var(--nf-border, #805500) !important;
  box-shadow:
    0 0 0 1px rgba(0,0,0,0.9),
    0 0 calc(24px + var(--nf-bloom, .45) * 36px) var(--nf-glow, rgba(255,176,0,.55)),
    inset 0 0 40px rgba(0,0,0,0.55) !important;
  padding: 0 !important;
  overflow: hidden !important;
  pointer-events: auto !important;
  text-shadow: 0 0 calc(var(--nf-bloom, .45) * 6px) var(--nf-glow, rgba(255,176,0,.55)) !important;
}
#nixfox-overlay-root .nf-palette::after {
  content: "" !important;
  position: absolute !important;
  inset: 0 !important;
  pointer-events: none !important;
  background: repeating-linear-gradient(to bottom, rgba(0,0,0,0) 0px, rgba(0,0,0,0) 1px, var(--nf-scanline, rgba(0,0,0,.55)) 2px, rgba(0,0,0,0) 3px) !important;
  opacity: calc(var(--nf-scanlines, .45) * 0.45) !important;
  z-index: 4 !important;
}
#nixfox-overlay-root .nf-titlebar {
  display: flex !important;
  justify-content: space-between !important;
  align-items: center !important;
  gap: 12px !important;
  padding: 7px 12px !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) var(--nf-glass-pct-strong, 100%), transparent) !important;
  border-bottom: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-fg-dim, #996600) !important;
  font-size: 12px !important;
  letter-spacing: 0.08em !important;
  text-transform: uppercase !important;
}
#nixfox-overlay-root .nf-title {
  color: var(--nf-accent, #ffbb00) !important;
  font-weight: bold !important;
}
#nixfox-overlay-root .nf-inputline {
  display: flex !important;
  align-items: center !important;
  gap: 8px !important;
  padding: 10px 12px !important;
  background: color-mix(in srgb, var(--nf-bg, #0a0a08) var(--nf-glass-pct-strong, 100%), transparent) !important;
  border-bottom: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-fg-bright, #ffcc00) !important;
  font-size: 16px !important;
}
#nixfox-overlay-root .nf-prompt {
  color: var(--nf-accent, #ffbb00) !important;
  font-weight: bold !important;
  font-size: 17px !important;
}
#nixfox-overlay-root .nf-input {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  background: transparent !important;
  border: 0 !important;
  outline: 0 !important;
  padding: 0 !important;
  margin: 0 !important;
  color: var(--nf-fg-bright, #ffcc00) !important;
  font-size: 16px !important;
  font-family: inherit !important;
  caret-color: var(--nf-fg-bright, #ffcc00) !important;
  box-shadow: none !important;
  height: 24px !important;
  line-height: 24px !important;
}
#nixfox-overlay-root .nf-input::placeholder {
  color: var(--nf-fg-muted, #805500) !important;
  opacity: 0.9 !important;
}
#nixfox-overlay-root .nf-results {
  overflow-y: auto !important;
  max-height: calc(80vh - 140px) !important;
  padding: 6px 0 !important;
  scrollbar-color: var(--nf-fg-muted, #805500) var(--nf-bg, #0a0a08) !important;
  scrollbar-width: thin !important;
}
#nixfox-overlay-root .nf-cat {
  display: flex !important;
  align-items: center !important;
  gap: 8px !important;
  padding: 8px 14px 3px 14px !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: 11px !important;
  letter-spacing: 0.14em !important;
  text-transform: uppercase !important;
  user-select: none !important;
}
#nixfox-overlay-root .nf-cat::before { content: "──" !important; color: var(--nf-border, #805500) !important; }
#nixfox-overlay-root .nf-cat::after { content: "" !important; flex: 1 !important; height: 1px !important; background: var(--nf-border, #805500) !important; opacity: .55 !important; }
#nixfox-overlay-root .nf-row {
  display: flex !important;
  align-items: baseline !important;
  gap: 10px !important;
  padding: 4px 14px !important;
  cursor: pointer !important;
  border-left: 2px solid transparent !important;
  color: var(--nf-fg, #ffb000) !important;
  user-select: none !important;
}
#nixfox-overlay-root .nf-row.nf-selected {
  background: var(--nf-selection-bg, #2a1f00) !important;
  color: var(--nf-selection-fg, #ffdd00) !important;
  border-left-color: var(--nf-accent, #ffbb00) !important;
  box-shadow: inset 0 0 calc(var(--nf-bloom, .45) * 16px) var(--nf-glow, rgba(255,176,0,.55)) !important;
}
#nixfox-overlay-root .nf-row .nf-mark {
  width: 1.3em !important;
  flex: 0 0 1.3em !important;
  color: var(--nf-accent, #ffbb00) !important;
  text-align: center !important;
}
#nixfox-overlay-root .nf-row.nf-selected .nf-mark { color: var(--nf-selection-fg, #ffdd00) !important; }
#nixfox-overlay-root .nf-badge {
  flex: 0 0 auto !important;
  font-size: 10px !important;
  letter-spacing: 0.08em !important;
  padding: 1px 5px !important;
  border: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-fg-dim, #996600) !important;
  opacity: .95 !important;
  min-width: 4.2em !important;
  text-align: center !important;
}
#nixfox-overlay-root .nf-row.nf-selected .nf-badge {
  border-color: var(--nf-selection-fg, #ffdd00) !important;
  color: var(--nf-selection-fg, #ffdd00) !important;
}
#nixfox-overlay-root .nf-titletext {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  white-space: nowrap !important;
  font-size: 14px !important;
}
#nixfox-overlay-root .nf-sub {
  flex: 0 1 38% !important;
  min-width: 0 !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  white-space: nowrap !important;
  color: var(--nf-fg-dim, #996600) !important;
  font-size: 12px !important;
  text-align: right !important;
}
#nixfox-overlay-root .nf-row.nf-selected .nf-sub { color: var(--nf-selection-fg, #ffdd00) !important; opacity: .8 !important; }
#nixfox-overlay-root .nf-keyhint {
  flex: 0 0 auto !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: 11px !important;
  margin-left: 4px !important;
}
#nixfox-overlay-root .nf-row.nf-selected .nf-keyhint { color: var(--nf-selection-fg, #ffdd00) !important; opacity: .75 !important; }
#nixfox-overlay-root .nf-empty {
  padding: 18px 14px !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: 13px !important;
}
#nixfox-overlay-root .nf-notice {
  min-height: 0 !important;
  padding: 0 14px !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) var(--nf-glass-pct-strong, 100%), transparent) !important;
  color: var(--nf-accent, #ffbb00) !important;
  border-top: 1px solid var(--nf-border, #805500) !important;
  font-size: 12px !important;
}
#nixfox-overlay-root .nf-notice:not(:empty) { padding: 6px 14px !important; }
#nixfox-overlay-root .nf-footer {
  display: flex !important;
  flex-wrap: wrap !important;
  gap: 4px 16px !important;
  padding: 6px 12px !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) var(--nf-glass-pct-strong, 100%), transparent) !important;
  border-top: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: 11px !important;
  letter-spacing: 0.03em !important;
}
#nixfox-overlay-root .nf-footer b { color: var(--nf-fg-dim, #996600) !important; font-weight: bold !important; }
#nixfox-overlay-root .nf-footer-theme { margin-left: auto !important; color: var(--nf-fg-dim, #996600) !important; }

/* MRU HUD */
#nixfox-overlay-root .nf-mru {
  position: fixed !important;
  top: 12vh !important;
  left: 50% !important;
  transform: translateX(-50%) !important;
  width: min(680px, 86vw) !important;
  max-height: 70vh !important;
  display: flex !important;
  flex-direction: column !important;
  background: color-mix(in srgb, var(--nf-bg, #0a0a08) var(--nf-glass-pct-strong, 100%), transparent) !important;
  color: var(--nf-fg, #ffb000) !important;
  border: 1px solid var(--nf-border, #805500) !important;
  box-shadow:
    0 0 0 1px rgba(0,0,0,.9),
    0 0 calc(20px + var(--nf-bloom, .45) * 30px) var(--nf-glow, rgba(255,176,0,.55)),
    inset 0 0 30px rgba(0,0,0,.6) !important;
  pointer-events: auto !important;
  overflow: hidden !important;
  text-shadow: 0 0 calc(var(--nf-bloom, .45) * 6px) var(--nf-glow, rgba(255,176,0,.55)) !important;
}
#nixfox-overlay-root .nf-mru::after {
  content: "" !important;
  position: absolute !important;
  inset: 0 !important;
  pointer-events: none !important;
  background: repeating-linear-gradient(to bottom, rgba(0,0,0,0) 0px, rgba(0,0,0,0) 1px, var(--nf-scanline, rgba(0,0,0,.55)) 2px, rgba(0,0,0,0) 3px) !important;
  opacity: calc(var(--nf-scanlines, .45) * 0.45) !important;
}
#nixfox-overlay-root .nf-mru-title {
  padding: 6px 12px !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) var(--nf-glass-pct-strong, 100%), transparent) !important;
  border-bottom: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-accent, #ffbb00) !important;
  font-size: 12px !important;
  letter-spacing: .12em !important;
  text-transform: uppercase !important;
}
#nixfox-overlay-root .nf-mru-list {
  overflow-y: auto !important;
  padding: 6px 0 !important;
  scrollbar-width: thin !important;
  scrollbar-color: var(--nf-fg-muted, #805500) var(--nf-bg, #0a0a08) !important;
}
#nixfox-overlay-root .nf-mru-row {
  display: flex !important;
  align-items: baseline !important;
  gap: 10px !important;
  padding: 4px 14px !important;
  cursor: pointer !important;
  border-left: 2px solid transparent !important;
  color: var(--nf-fg, #ffb000) !important;
  user-select: none !important;
}
#nixfox-overlay-root .nf-mru-row.nf-selected {
  background: var(--nf-selection-bg, #2a1f00) !important;
  color: var(--nf-selection-fg, #ffdd00) !important;
  border-left-color: var(--nf-accent, #ffbb00) !important;
}
#nixfox-overlay-root .nf-mru-rank {
  color: var(--nf-fg-muted, #805500) !important;
  font-size: 11px !important;
  width: 2.2em !important;
  flex: 0 0 2.2em !important;
}
#nixfox-overlay-root .nf-mru-row.nf-selected .nf-mru-rank { color: var(--nf-selection-fg, #ffdd00) !important; opacity: .75 !important; }
#nixfox-overlay-root .nf-mru-titletext {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  white-space: nowrap !important;
}
#nixfox-overlay-root .nf-mru-host {
  flex: 0 1 35% !important;
  min-width: 0 !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  white-space: nowrap !important;
  color: var(--nf-fg-dim, #996600) !important;
  font-size: 12px !important;
  text-align: right !important;
}
#nixfox-overlay-root .nf-mru-row.nf-selected .nf-mru-host { color: var(--nf-selection-fg, #ffdd00) !important; opacity: .8 !important; }
#nixfox-overlay-root .nf-mru-foot {
  padding: 6px 12px !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) var(--nf-glass-pct-strong, 100%), transparent) !important;
  border-top: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: 11px !important;
  display: flex !important;
  gap: 14px !important;
  flex-wrap: wrap !important;
}
#nixfox-overlay-root .nf-mru-foot b { color: var(--nf-fg-dim, #996600) !important; }

/* GLASS transparency panel */
#nixfox-overlay-root .nf-glass-panel {
  position: fixed !important;
  top: 18vh !important;
  left: 50% !important;
  transform: translateX(-50%) !important;
  width: min(560px, 86vw) !important;
  display: flex !important;
  flex-direction: column !important;
  background: color-mix(in srgb, var(--nf-bg, #0a0a08) var(--nf-glass-pct-strong, 100%), transparent) !important;
  color: var(--nf-fg, #ffb000) !important;
  border: 1px solid var(--nf-border, #805500) !important;
  box-shadow:
    0 0 0 1px rgba(0,0,0,0.9),
    0 0 calc(20px + var(--nf-bloom, .45) * 34px) var(--nf-glow, rgba(255,176,0,.55)),
    inset 0 0 30px rgba(0,0,0,0.55) !important;
  pointer-events: auto !important;
  overflow: hidden !important;
  text-shadow: 0 0 calc(var(--nf-bloom, .45) * 6px) var(--nf-glow, rgba(255,176,0,.55)) !important;
}
#nixfox-overlay-root .nf-glass-panel::after {
  content: "" !important;
  position: absolute !important;
  inset: 0 !important;
  pointer-events: none !important;
  background: repeating-linear-gradient(to bottom, rgba(0,0,0,0) 0px, rgba(0,0,0,0) 1px, var(--nf-scanline, rgba(0,0,0,.55)) 2px, rgba(0,0,0,0) 3px) !important;
  opacity: calc(var(--nf-scanlines, .45) * 0.45) !important;
}
#nixfox-overlay-root .nf-glass-title {
  padding: 7px 12px !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) var(--nf-glass-pct-strong, 100%), transparent) !important;
  border-bottom: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-accent, #ffbb00) !important;
  font-size: 12px !important;
  letter-spacing: 0.1em !important;
  text-transform: uppercase !important;
}
#nixfox-overlay-root .nf-glass-body {
  padding: 14px 16px 12px 16px !important;
  display: flex !important;
  flex-direction: column !important;
  gap: 12px !important;
}
#nixfox-overlay-root .nf-glass-row {
  display: flex !important;
  align-items: center !important;
  gap: 12px !important;
}
#nixfox-overlay-root .nf-glass-label {
  width: 9.5em !important;
  flex: 0 0 9.5em !important;
  color: var(--nf-accent-alt, #ff8800) !important;
  font-size: 11px !important;
  letter-spacing: 0.08em !important;
  text-transform: uppercase !important;
}
#nixfox-overlay-root .nf-glass-toggle {
  appearance: none !important;
  background: transparent !important;
  border: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-fg-dim, #996600) !important;
  font-family: inherit !important;
  font-size: 12px !important;
  letter-spacing: 0.08em !important;
  padding: 3px 12px !important;
  cursor: pointer !important;
  min-width: 6.5em !important;
}
#nixfox-overlay-root .nf-glass-toggle.nf-on {
  background: var(--nf-selection-bg, #2a1f00) !important;
  color: var(--nf-fg-bright, #ffcc00) !important;
  border-color: var(--nf-accent, #ffbb00) !important;
  box-shadow: 0 0 calc(var(--nf-bloom, .45) * 10px) var(--nf-glow, rgba(255,176,0,.55)) !important;
}
#nixfox-overlay-root .nf-glass-toggle:hover,
#nixfox-overlay-root .nf-glass-presets button:hover {
  border-color: var(--nf-accent, #ffbb00) !important;
  color: var(--nf-fg-bright, #ffcc00) !important;
}
#nixfox-overlay-root .nf-glass-hint {
  color: var(--nf-fg-muted, #805500) !important;
  font-size: 10px !important;
  letter-spacing: 0.04em !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  white-space: nowrap !important;
}
#nixfox-overlay-root .nf-glass-range {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  height: 18px !important;
  accent-color: var(--nf-accent, #ffbb00) !important;
  cursor: pointer !important;
  background: transparent !important;
}
#nixfox-overlay-root .nf-glass-value {
  width: 3.5em !important;
  flex: 0 0 3.5em !important;
  text-align: right !important;
  color: var(--nf-fg-bright, #ffcc00) !important;
  font-size: 14px !important;
  font-weight: bold !important;
}
#nixfox-overlay-root .nf-glass-presets {
  display: flex !important;
  flex-wrap: wrap !important;
  gap: 6px !important;
  margin-left: calc(9.5em + 12px) !important;
}
#nixfox-overlay-root .nf-glass-presets button {
  appearance: none !important;
  background: transparent !important;
  border: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-fg-dim, #996600) !important;
  font-family: inherit !important;
  font-size: 11px !important;
  padding: 2px 8px !important;
  cursor: pointer !important;
}
#nixfox-overlay-root .nf-glass-note {
  border-top: 1px solid var(--nf-border, #805500) !important;
  padding-top: 8px !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: 10.5px !important;
  line-height: 1.5 !important;
}
#nixfox-overlay-root .nf-glass-foot {
  display: flex !important;
  flex-wrap: wrap !important;
  gap: 4px 14px !important;
  padding: 6px 12px !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) var(--nf-glass-pct-strong, 100%), transparent) !important;
  border-top: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: 10.5px !important;
}
#nixfox-overlay-root .nf-glass-foot b { color: var(--nf-fg-dim, #996600) !important; }
#nixfox-overlay-root .nf-glass-current { margin-left: auto !important; color: var(--nf-fg-dim, #996600) !important; }

#nixfox-overlay-root .nf-hidden.nf-hidden {
  display: none !important;
  visibility: hidden !important;
  pointer-events: none !important;
}

`;

  const HTML = `
<div class="nf-backdrop nf-hidden" data-nf-backdrop></div>
<div class="nf-palette nf-hidden" role="dialog" aria-label="NIXFOX command palette">
  <div class="nf-titlebar">
    <span class="nf-title">◈ NIXFOX://PALETTE</span>
    <span class="nf-state-label" data-nf-state-label></span>
  </div>
  <div class="nf-inputline">
    <span class="nf-prompt">&gt;</span>
    <input class="nf-input" type="text" spellcheck="false" autocomplete="off" autocapitalize="off"
           placeholder="type a command, tab, bookmark, URL or search…" />
  </div>
  <div class="nf-results" data-nf-results></div>
  <div class="nf-notice" data-nf-notice></div>
  <div class="nf-footer">
    <span><b>↑↓ / Tab</b> move</span>
    <span><b>Enter</b> run</span>
    <span><b>Esc</b> close</span>
    <span><b>j/k</b> move</span>
    <span class="nf-footer-theme" data-nf-footer-theme></span>
  </div>
</div>
<div class="nf-mru nf-hidden" role="dialog" aria-label="Recent tabs">
  <div class="nf-mru-title">◈ RECENT TABS // MRU STACK ◈</div>
  <div class="nf-mru-list" data-nf-mru-list></div>
  <div class="nf-mru-foot">
    <span><b>Tab</b> next</span>
    <span><b>Shift+Tab</b> prev</span>
    <span><b>Enter</b> go</span>
    <span><b>Esc</b> cancel</span>
    <span>click a tab to go</span>
  </div>
</div>
<div class="nf-glass-panel nf-hidden" role="dialog" aria-label="NIXFOX GLASS transparency">
  <div class="nf-glass-title">◈ NIXFOX://GLASS — WINDOW TRANSPARENCY ◈</div>
  <div class="nf-glass-body">
    <div class="nf-glass-row">
      <span class="nf-glass-label">MODE</span>
      <button type="button" class="nf-glass-toggle" data-nf-glass-toggle>[ OFF ]</button>
      <span class="nf-glass-hint" data-nf-glass-hint>window vibrancy on macOS</span>
    </div>
    <div class="nf-glass-row">
      <span class="nf-glass-label">TRANSPARENCY</span>
      <input type="range" class="nf-glass-range" data-nf-glass-range min="0" max="100" step="1" value="30" />
      <span class="nf-glass-value" data-nf-glass-value>30%</span>
    </div>
    <div class="nf-glass-presets">
      <button type="button" data-nf-glass-preset="0">opaque</button>
      <button type="button" data-nf-glass-preset="20">20%</button>
      <button type="button" data-nf-glass-preset="35">35%</button>
      <button type="button" data-nf-glass-preset="50">50%</button>
      <button type="button" data-nf-glass-preset="70">70%</button>
    </div>
    <div class="nf-glass-note">
      Chrome, sidebar, start page &amp; websites update live.<br/>
      Drag the slider — 0% is solid, 100% is fully see-through.
    </div>
  </div>
  <div class="nf-glass-foot">
    <span><b>Drag</b> slider</span>
    <span><b>Click</b> toggle</span>
    <span><b>Esc</b> close</span>
    <span class="nf-glass-current" data-nf-glass-current></span>
  </div>
</div>`;

  function ensureRoot() {
    if (rootEl && document.getElementById(ROOT_ID) === rootEl) return;
    rootEl = document.getElementById(ROOT_ID);
    if (!rootEl) {
      rootEl = document.createElement("div");
      rootEl.id = ROOT_ID;
      rootEl.setAttribute("data-nixfox", "overlay");
      rootEl.innerHTML = HTML;
      styleEl = document.getElementById(STYLE_ID);
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = STYLE_ID;
        styleEl.textContent = CSS;
        (document.head || document.documentElement).appendChild(styleEl);
      }
      document.documentElement.appendChild(rootEl);
    } else if (!styleEl) {
      styleEl = document.getElementById(STYLE_ID) || document.createElement("style");
      styleEl.id = STYLE_ID;
      styleEl.textContent = CSS;
      if (!styleEl.parentNode) (document.head || document.documentElement).appendChild(styleEl);
    }
    backdropEl = rootEl.querySelector("[data-nf-backdrop]");
    paletteEl = rootEl.querySelector(".nf-palette");
    mruEl = rootEl.querySelector(".nf-mru");
    glassPanelEl = rootEl.querySelector(".nf-glass-panel");
    glassToggleEl = rootEl.querySelector("[data-nf-glass-toggle]");
    glassRangeEl = rootEl.querySelector("[data-nf-glass-range]");
    glassValueEl = rootEl.querySelector("[data-nf-glass-value]");
    glassHintEl = rootEl.querySelector("[data-nf-glass-hint]");
    glassCurrentEl = rootEl.querySelector("[data-nf-glass-current]");
    paletteInput = rootEl.querySelector(".nf-input");
    resultsEl = rootEl.querySelector("[data-nf-results]");
    noticeEl = rootEl.querySelector("[data-nf-notice]");
    mruListEl = rootEl.querySelector("[data-nf-mru-list]");
    stateLabelEl = rootEl.querySelector("[data-nf-state-label]");
    footerThemeEl = rootEl.querySelector("[data-nf-footer-theme]");

    if (!current && window.__nixfoxCachedPayload) current = window.__nixfoxCachedPayload;
    applyTheme();

    backdropEl.addEventListener("click", () => {
      if (glassOpen) closeGlass();
      else if (paletteOpen) closePalette();
    }, true);
    paletteEl.addEventListener("mousedown", (e) => e.stopPropagation(), true);
    mruEl.addEventListener("mousedown", (e) => e.stopPropagation(), true);
    glassPanelEl.addEventListener("mousedown", (e) => e.stopPropagation(), true);
    glassToggleEl.addEventListener("click", () => {
      const knobs = (current && current.state && current.state.knobs) || {};
      commitTransparency(!knobs.transparency, Number(knobs.transparency_level) || 30);
    });
    glassRangeEl.addEventListener("input", () => {
      const level = Math.max(0, Math.min(100, Number(glassRangeEl.value) || 0));
      commitTransparency(true, level, 90);
    });
    glassRangeEl.addEventListener("change", () => {
      const level = Math.max(0, Math.min(100, Number(glassRangeEl.value) || 0));
      commitTransparency(true, level, 0);
    });
    glassPanelEl.querySelectorAll("[data-nf-glass-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const level = Number(btn.getAttribute("data-nf-glass-preset")) || 0;
        commitTransparency(true, level, 0);
      });
    });
    window.addEventListener("keydown", (e) => {
      if (!glassOpen) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeGlass();
      }
    }, true);

    paletteInput.addEventListener("keydown", onInputKeydown, true);
    paletteInput.addEventListener("focus", () => {
      if (!paletteOpen) return;
      if (paletteNormal) {
        paletteNormal = false;
        paletteJAt = 0;
      }
      notifyPaletteMode();
    });
    paletteInput.addEventListener("input", () => {
      paletteQuery = paletteInput.value;
      paletteSelected = 0;
      renderPaletteResults();
    });
    resultsEl.addEventListener("mousedown", (e) => {
      const row = e.target.closest(".nf-row[data-nf-index]");
      if (!row) return;
      e.preventDefault();
      paletteSelected = Number(row.getAttribute("data-nf-index"));
      executeSelected();
    });
    resultsEl.addEventListener("mousemove", (e) => {
      const row = e.target.closest(".nf-row[data-nf-index]");
      if (!row) return;
      const idx = Number(row.getAttribute("data-nf-index"));
      if (idx !== paletteSelected) {
        paletteSelected = idx;
        updatePaletteSelection();
      }
    });
    mruListEl.addEventListener("mousedown", (e) => {
      const row = e.target.closest(".nf-mru-row[data-nf-tab-id]");
      if (!row) return;
      e.preventDefault();
      const tabId = Number(row.getAttribute("data-nf-tab-id"));
      sendBackground({ type: "mruCommitTo", tabId });
      hideMru();
    });
  }

  function applyTheme() {
    if (!rootEl) return;
    const p = current;
    if (!p) {
      renderGlass();
      return;
    }
    if (Nixfox.applyTheme) {
      Nixfox.applyTheme(rootEl, p.theme, (p.state && p.state.knobs) || {});
      // On real web pages, also expose the CSS variables on :root so the
      // userContent.css CRT overlay updates live with theme/knob changes.
      const isExtensionPage =
        typeof location !== "undefined" && location.protocol === "moz-extension:";
      if (!isExtensionPage) {
        Nixfox.applyTheme(document.documentElement, p.theme, (p.state && p.state.knobs) || {});
      }
    }
    if (stateLabelEl) {
      const preset = p.state && p.state.knobs ? p.state.knobs.preset : "";
      stateLabelEl.textContent = (p.state ? p.state.theme : "") + (preset ? " · " + preset : "");
    }
    if (footerThemeEl) {
      footerThemeEl.textContent = "theme: " + (p.state ? p.state.theme : "");
    }
    renderGlass();
  }

  function sendBackground(message) {
    try {
      return browser.runtime.sendMessage(message).catch((err) => ({
        ok: false,
        error: String(err),
      }));
    } catch (err) {
      return Promise.resolve({ ok: false, error: String(err) });
    }
  }

  async function refreshState() {
    const res = await sendBackground({ type: "getState" });
    if (res && res.ok) {
      current = res;
      applyTheme();
    }
  }

  // -----------------------------------------------------------------------
  // Palette
  // -----------------------------------------------------------------------

  function buildPaletteItems(data) {
    const q = paletteQuery.trim();
    const items = [];
    if (q) {
      items.push({
        cat: "SEARCH",
        title: 'Search DuckDuckGo: "' + q + '"',
        subtitle: "duckduckgo.com",
        badge: "WEB",
        action: { type: "search", query: q },
        scoreSeed: 1000,
      });
      if (/^(https?:\/\/|localhost(:\d+)?(\/|$)|[\w-]+(\.[\w-]+)+(\/.*)?$)/i.test(q)) {
        const url = /^https?:\/\//i.test(q) ? q : "https://" + q;
        items.push({
          cat: "SEARCH",
          title: "Open URL: " + url,
          subtitle: Nixfox.shortUrl(url),
          badge: "URL",
          action: { type: "open-url", url },
          scoreSeed: 1100,
        });
      }
    }
    const terminalItems = [
      ["terminal-tab", "Open NIXFOX terminal tab", "embedded shell · PTY · tmux splits", ":terminal"],
      ["terminal-external", "Launch external terminal", "Terminal.app / default terminal", ":terminalapp"],
      ["terminal-ghostty", "Launch Ghostty window", "Ghostty on macOS/Linux", ":ghostty"],
    ].map(([id, title, subtitle, keyhint]) => ({
      cat: "TERMINAL",
      title,
      subtitle,
      badge: "TERM",
      keyhint,
      action: { type: "command", id },
    }));
    items.push(...terminalItems);

    const splitItems = [
      ["split-horizontal", "Split view horizontal (side by side)", "Space s"],
      ["split-vertical", "Split view vertical (top / bottom)", "Space v"],
      ["split-terminal-h", "Split with terminal (side by side)", "webpage + terminal"],
      ["split-terminal-v", "Split with terminal (top / bottom)", "webpage + terminal"],
      ["unsplit-view", "Unsplit current view", ""],
    ].map(([id, title, keyhint]) => ({
      cat: "SPLIT",
      title,
      subtitle: "native split view",
      badge: "SPLIT",
      keyhint,
      action: { type: "command", id },
    }));
    items.push(...splitItems);

    const recentTabs = data.recentTabs || [];
    recentTabs.forEach((tab, i) => {
      items.push({
        cat: "RECENT",
        title: tab.title || tab.url || "(untitled)",
        subtitle: Nixfox.shortUrl(tab.url || ""),
        badge: "TAB",
        keyhint: i === 0 ? "current" : "#" + (i + 1),
        action: { type: "activate-tab", tabId: tab.id, windowId: tab.windowId },
        order: i,
      });
    });
    (data.tabs || []).forEach((tab) => {
      if (recentTabs.some((r) => r.id === tab.id)) return;
      items.push({
        cat: "TABS",
        title: tab.title || tab.url || "(untitled)",
        subtitle: Nixfox.shortUrl(tab.url || "") + (tab.pinned ? " · pinned" : ""),
        badge: "TAB",
        action: { type: "activate-tab", tabId: tab.id, windowId: tab.windowId },
      });
    });

    const knobs = (current && current.state && current.state.knobs) || {};
    const onoff = (v) => (v ? "on" : "off");
    const commandItems = [
      ["new-tab", "New tab (start page)", "t"],
      ["new-window", "New window", ""],
      ["close-tab", "Close current tab", "x"],
      ["duplicate-tab", "Duplicate current tab", ""],
      ["reload", "Reload current tab", "r"],
      ["toggle-sidebar", "Toggle NIXFOX tab tree sidebar", "gB / Space e"],
      ["glass-panel", "Open GLASS transparency panel (slider)", "gC"],
      [
        "toggle-transparency",
        "Window transparency: " +
          onoff(knobs.transparency) +
          " (" +
          (knobs.transparency_level != null ? knobs.transparency_level : 30) +
          "%)",
        "live",
      ],
      ["mru-cycle", "Cycle recent tabs (MRU HUD)", "Tab"],
      ["toggle-overlay", "Page CRT overlay: " + onoff(knobs.overlay), "live"],
      ["toggle-flicker", "CRT flicker: " + onoff(knobs.flicker), "live"],
      ["toggle-curvature", "Curvature illusion: " + onoff(knobs.curvature), "live"],
      ["toggle-bezel", "Rounded bezel: " + onoff(knobs.bezel), "live"],
      ["toggle-power-on", "Start-page power-on: " + onoff(knobs.power_on), ""],
      ["preset-dim", "CRT preset: dim", "soft phosphor"],
      ["preset-standard", "CRT preset: standard", "nostalgic balanced"],
      ["preset-overdrive", "CRT preset: overdrive", "hard raster"],
      ["reset-crt", "Reset theme + CRT knobs to defaults", ""],
    ].map(([id, title, keyhint]) => ({
      cat: "COMMANDS",
      title,
      subtitle: "command",
      badge: "CMD",
      keyhint,
      action: id === "glass-panel" ? { type: "glass-panel" } : { type: "command", id },
    }));
    items.push(...commandItems);

    (data.themes || []).forEach((theme) => {
      const active = current && current.state && current.state.theme === theme.name;
      items.push({
        cat: "THEMES",
        title: "Theme: " + (theme.label || theme.name),
        subtitle: theme.name + (active ? " · active" : ""),
        badge: "THEME",
        action: { type: "set-theme", theme: theme.name },
        swatch: [theme.bg, theme.fg, theme.accent, theme.fg_dim],
      });
    });

    (data.bookmarks || []).forEach((bm) => {
      items.push({
        cat: "BOOKMARKS",
        title: bm.title || bm.url,
        subtitle: Nixfox.shortUrl(bm.url) + (bm.folder ? " · " + bm.folder : ""),
        badge: "BM",
        action: { type: "open-url", url: bm.url },
      });
    });
    (data.history || []).forEach((h) => {
      items.push({
        cat: "HISTORY",
        title: h.title || h.url,
        subtitle: Nixfox.shortUrl(h.url),
        badge: "HIST",
        action: { type: "open-url", url: h.url },
      });
    });
    (data.closed || []).forEach((c) => {
      items.push({
        cat: "CLOSED",
        title: c.title || c.url || "Closed tab",
        subtitle: (c.kind === "window" ? "window · " : "") + Nixfox.shortUrl(c.url || ""),
        badge: "UNDO",
        action: { type: "restore", sessionId: c.sessionId },
      });
    });
    (data.keymap || []).forEach((k) => {
      items.push({
        cat: "KEYS",
        title: k.key,
        subtitle: k.desc,
        badge: "KEY",
        action: { type: "noop", notice: k.key + " — " + k.desc },
      });
    });
    return items;
  }

  function renderPaletteResults() {
    if (!paletteEl) return;
    const data = paletteData || {};
    const q = paletteQuery.trim();
    const all = buildPaletteItems(data);
    const groups = new Map();
    for (const item of all) {
      let score = null;
      if (!q) {
        score = item.order != null ? 1000 - item.order : 1;
      } else {
        const candidates = [item.title, item.subtitle, item.badge, item.cat];
        let best = null;
        for (const text of candidates) {
          const s = Nixfox.fuzzyScore(q, text || "");
          if (s != null && (best == null || s > best)) best = s;
        }
        if (best == null) continue;
        score = best + (item.scoreSeed || 0);
        if (item.order != null) score += Math.max(0, 20 - item.order) * 0.5;
        if (item.title.toLowerCase().includes(q.toLowerCase())) score += 12;
      }
      if (!groups.has(item.cat)) groups.set(item.cat, []);
      groups.get(item.cat).push(Object.assign({ score }, item));
    }
    // Filter noise when the input is empty.
    if (!q) {
      for (const cat of ["SEARCH", "BOOKMARKS", "HISTORY", "CLOSED", "KEYS"]) groups.delete(cat);
      if (groups.has("RECENT")) groups.get("RECENT").splice(8);
      if (groups.has("TABS")) groups.get("TABS").splice(8);
    }
    const rows = [];
    let flatIndex = 0;
    for (const cat of CATEGORY_ORDER) {
      const items = groups.get(cat);
      if (!items || !items.length) continue;
      items.sort((a, b) => b.score - a.score || (a.order || 0) - (b.order || 0));
      const limit = q ? 14 : cat === "THEMES" ? 12 : 24;
      const sliced = items.slice(0, limit);
      rows.push({ kind: "header", label: cat });
      for (const item of sliced) {
        rows.push({ kind: "item", item, index: flatIndex });
        flatIndex += 1;
      }
    }
    paletteRows = rows;
    paletteItems = rows.filter((r) => r.kind === "item").map((r) => r.item);
    if (paletteSelected >= paletteItems.length) paletteSelected = Math.max(0, paletteItems.length - 1);
    renderPaletteRows();
  }

  function swatchSpan(colors) {
    if (!colors) return "";
    return (
      '<span style="display:inline-flex;gap:2px;margin-left:8px;vertical-align:middle;">' +
      colors
        .filter(Boolean)
        .map(
          (c) =>
            '<span style="display:inline-block;width:9px;height:9px;border:1px solid var(--nf-border);background:' +
            Nixfox.escapeHtml(c) +
            ';"></span>'
        )
        .join("") +
      "</span>"
    );
  }

  function renderPaletteRows() {
    if (!resultsEl) return;
    if (!paletteItems.length) {
      resultsEl.innerHTML = '<div class="nf-empty">no matches — try another query</div>';
      noticeEl.textContent = paletteNotice;
      return;
    }
    const html = [];
    for (const row of paletteRows) {
      if (row.kind === "header") {
        html.push('<div class="nf-cat">' + Nixfox.escapeHtml(row.label) + "</div>");
      } else {
        const item = row.item;
        const sel = row.index === paletteSelected ? " nf-selected" : "";
        html.push(
          '<div class="nf-row' +
            sel +
            '" data-nf-index="' +
            row.index +
            '">' +
            '<span class="nf-mark">' +
            (sel ? "▸" : " ") +
            "</span>" +
            '<span class="nf-badge">' +
            Nixfox.escapeHtml(item.badge || "") +
            "</span>" +
            '<span class="nf-titletext">' +
            Nixfox.escapeHtml(item.title || "") +
            swatchSpan(item.swatch) +
            "</span>" +
            '<span class="nf-sub">' +
            Nixfox.escapeHtml(item.subtitle || "") +
            "</span>" +
            (item.keyhint ? '<span class="nf-keyhint">' + Nixfox.escapeHtml(item.keyhint) + "</span>" : "") +
            "</div>"
        );
      }
    }
    resultsEl.innerHTML = html.join("");
    noticeEl.textContent = paletteNotice;
    const selectedRow = resultsEl.querySelector(".nf-row.nf-selected");
    if (selectedRow && selectedRow.scrollIntoView) {
      selectedRow.scrollIntoView({ block: "nearest" });
    }
  }

  function updatePaletteSelection() {
    if (!resultsEl) return;
    const rows = resultsEl.querySelectorAll(".nf-row[data-nf-index]");
    rows.forEach((row) => {
      const idx = Number(row.getAttribute("data-nf-index"));
      const selected = idx === paletteSelected;
      row.classList.toggle("nf-selected", selected);
      const mark = row.querySelector(".nf-mark");
      if (mark) mark.textContent = selected ? "▸" : " ";
    });
    const selectedRow = resultsEl.querySelector(".nf-row.nf-selected");
    if (selectedRow && selectedRow.scrollIntoView) selectedRow.scrollIntoView({ block: "nearest" });
  }

  function movePaletteSelection(delta) {
    if (!paletteItems.length) return;
    paletteSelected = (paletteSelected + delta + paletteItems.length) % paletteItems.length;
    updatePaletteSelection();
  }

  function openPalette() {
    ensureRoot();
    paletteNotice = "";
    paletteOpen = true;
    paletteNormal = false;
    paletteSavedCaret = null;
    paletteJAt = 0;
    glassOpen = false;
    backdropEl.classList.remove("nf-hidden");
    paletteEl.classList.remove("nf-hidden");
    mruEl.classList.add("nf-hidden");
    glassPanelEl.classList.add("nf-hidden");
    mruState = null;
    paletteInput.value = "";
    paletteQuery = "";
    paletteSelected = 0;
    paletteData = null;
    resultsEl.innerHTML = '<div class="nf-empty">loading…</div>';
    noticeEl.textContent = "";
    applyTheme();
    // Focus synchronously and guard against browser-command focus races by
    // re-asserting focus over the next few frames until the palette is normal.
    focusPaletteInput(false);
    schedulePaletteFocus();
    notifyPaletteMode();
    Promise.all([refreshState(), sendBackground({ type: "paletteData" })]).then(([stateRes, dataRes]) => {
      if (!paletteOpen) return;
      if (dataRes && dataRes.ok) paletteData = dataRes;
      if (dataRes && dataRes.payload && dataRes.payload.ok) current = dataRes.payload;
      applyTheme();
      renderPaletteResults();
      if (!paletteNormal) focusPaletteInput(false);
      notifyPaletteMode();
    });
  }

  function closePalette() {
    if (!paletteOpen) return;
    paletteOpen = false;
    paletteNormal = false;
    paletteSavedCaret = null;
    paletteJAt = 0;
    paletteNotice = "";
    if (paletteInput) paletteInput.blur();
    if (backdropEl) backdropEl.classList.add("nf-hidden");
    if (paletteEl) paletteEl.classList.add("nf-hidden");
    if (rootEl && !mruState) rootEl.style.pointerEvents = "none";
    notifyPaletteMode();
    try {
      window.dispatchEvent(new CustomEvent("nixfox-overlay-closed"));
    } catch (_e) {}
  }

  function togglePalette() {
    if (paletteOpen) closePalette();
    else openPalette();
  }

  // -----------------------------------------------------------------------
  // GLASS transparency panel
  // -----------------------------------------------------------------------

  function renderGlass() {
    if (!glassPanelEl || !glassToggleEl || !glassRangeEl) return;
    const p = current;
    if (!p) return;
    const knobs = (p && p.state && p.state.knobs) || {};
    const on = knobs.transparency !== false;
    const level = Math.max(0, Math.min(100, Number(knobs.transparency_level != null ? knobs.transparency_level : 30)));
    glassToggleEl.textContent = on ? "[ ON ]" : "[ OFF ]";
    glassToggleEl.classList.toggle("nf-on", on);
    glassRangeEl.value = String(level);
    glassRangeEl.disabled = false;
    if (glassValueEl) glassValueEl.textContent = level + "%";
    if (glassHintEl) {
      glassHintEl.textContent = on
        ? "true window transparency · " + level + "% see-through"
        : "solid surfaces";
    }
    if (glassCurrentEl) {
      glassCurrentEl.textContent = on ? "glass " + level + "%" : "glass off";
    }
  }

  function openGlass() {
    ensureRoot();
    if (paletteOpen) closePalette();
    if (mruState) hideMru();
    glassOpen = true;
    backdropEl.classList.remove("nf-hidden");
    paletteEl.classList.add("nf-hidden");
    mruEl.classList.add("nf-hidden");
    glassPanelEl.classList.remove("nf-hidden");
    applyTheme();
    renderGlass();
    refreshState();
  }

  function closeGlass() {
    if (!glassOpen) return;
    glassOpen = false;
    if (glassPanelEl) glassPanelEl.classList.add("nf-hidden");
    if (backdropEl && !paletteOpen && !mruState) backdropEl.classList.add("nf-hidden");
    if (rootEl && !paletteOpen && !mruState) rootEl.style.pointerEvents = "none";
    try {
      window.dispatchEvent(new CustomEvent("nixfox-overlay-closed"));
    } catch (_e) {}
  }

  function toggleGlass() {
    if (glassOpen) closeGlass();
    else openGlass();
  }

  function commitTransparency(enabled, level, delayMs) {
    const p = current;
    if (!p || !p.state) return;
    current = {
      ok: true,
      state: {
        theme: p.state.theme,
        knobs: Object.assign({}, p.state.knobs, {
          transparency: !!enabled,
          transparency_level: Math.max(0, Math.min(100, Number(level) || 0)),
        }),
      },
      theme: p.theme,
      themes: p.themes,
      defaults: p.defaults,
    };
    applyTheme();
    clearTimeout(glassSaveTimer);
    glassSaveTimer = setTimeout(async () => {
      const res = await sendBackground({
        type: "setTransparency",
        enabled: !!enabled,
        level: Math.max(0, Math.min(100, Number(level) || 0)),
      });
      if (res && res.ok) {
        current = res;
        applyTheme();
      }
    }, delayMs != null ? delayMs : 50);
  }

  function notifyPaletteMode() {
    try {
      window.dispatchEvent(new CustomEvent("nixfox-overlay-mode"));
    } catch (_e) {}
  }

  function consumePaletteEvent(e) {
    try {
      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    } catch (_e) {}
  }

  function canRemoveTypedPaletteJ() {
    if (!paletteInput) return false;
    try {
      const v = String(paletteInput.value || "");
      const start = paletteInput.selectionStart;
      const end = paletteInput.selectionEnd;
      return (
        typeof start === "number" &&
        typeof end === "number" &&
        start === end &&
        start > 0 &&
        v.charAt(start - 1) === "j"
      );
    } catch (_e) {
      return false;
    }
  }

  function removeTypedPaletteJ() {
    if (!paletteInput) return false;
    try {
      const el = paletteInput;
      const v = String(el.value || "");
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (
        typeof start !== "number" ||
        typeof end !== "number" ||
        start !== end ||
        start <= 0 ||
        v.charAt(start - 1) !== "j"
      ) {
        return false;
      }
      const next = v.slice(0, start - 1) + v.slice(start);
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      if (desc && desc.set) desc.set.call(el, next);
      else el.value = next;
      try {
        el.setSelectionRange(start - 1, start - 1);
      } catch (_e) {}
      try {
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            inputType: "deleteContentBackward",
            data: null,
          })
        );
      } catch (_e2) {
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return true;
    } catch (_e) {
      return false;
    }
  }

  function focusPaletteInput(restoreCaret) {
    if (!paletteInput) return false;
    try {
      paletteInput.focus({ preventScroll: true });
    } catch (_e) {
      try {
        paletteInput.focus();
      } catch (_e2) {
        return false;
      }
    }
    if (restoreCaret && paletteSavedCaret) {
      try {
        const len = String(paletteInput.value || "").length;
        let start = Math.max(0, Math.min(Number(paletteSavedCaret.start) || 0, len));
        let end = Math.max(start, Math.min(Number(paletteSavedCaret.end) || start, len));
        paletteInput.setSelectionRange(start, end, paletteSavedCaret.direction || "none");
      } catch (_e) {}
    }
    return document.activeElement === paletteInput;
  }

  function schedulePaletteFocus() {
    if (!paletteOpen || paletteNormal) return;
    focusPaletteInput(false);
    const retry = () => {
      if (paletteOpen && !paletteNormal) focusPaletteInput(false);
    };
    try {
      requestAnimationFrame(retry);
    } catch (_e) {}
    setTimeout(retry, 50);
    setTimeout(retry, 160);
  }

  function enterPaletteNormal() {
    if (!paletteOpen || !paletteInput) return;
    paletteNormal = true;
    paletteJAt = 0;
    try {
      paletteSavedCaret = {
        start: paletteInput.selectionStart,
        end: paletteInput.selectionEnd,
        direction: paletteInput.selectionDirection || "none",
      };
    } catch (_e) {
      paletteSavedCaret = null;
    }
    try {
      paletteInput.blur();
    } catch (_e) {}
    notifyPaletteMode();
  }

  function enterPaletteInsert() {
    if (!paletteOpen) return;
    paletteNormal = false;
    paletteJAt = 0;
    focusPaletteInput(true);
    notifyPaletteMode();
  }

  function setPaletteSelection(index) {
    if (!paletteItems.length) return;
    const n = paletteItems.length;
    paletteSelected = ((Number(index) || 0) % n + n) % n;
    updatePaletteSelection();
  }

  function insertPaletteText(text) {
    if (!paletteInput) return;
    try {
      const el = paletteInput;
      const v = String(el.value || "");
      let start = el.selectionStart;
      let end = el.selectionEnd;
      if (typeof start !== "number") start = v.length;
      if (typeof end !== "number") end = start;
      const next = v.slice(0, start) + text + v.slice(end);
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      if (desc && desc.set) desc.set.call(el, next);
      else el.value = next;
      const pos = start + text.length;
      try {
        el.setSelectionRange(pos, pos);
      } catch (_e) {}
      try {
        el.dispatchEvent(
          new InputEvent("input", { bubbles: true, inputType: "insertText", data: text })
        );
      } catch (_e2) {
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    } catch (_e) {}
  }

  function deletePaletteInputBackward() {
    if (!paletteInput) return;
    try {
      const el = paletteInput;
      const v = String(el.value || "");
      let start = el.selectionStart;
      let end = el.selectionEnd;
      if (typeof start !== "number") start = v.length;
      if (typeof end !== "number") end = start;
      let next;
      let pos;
      if (end > start) {
        next = v.slice(0, start) + v.slice(end);
        pos = start;
      } else {
        if (start <= 0) return;
        next = v.slice(0, start - 1) + v.slice(start);
        pos = start - 1;
      }
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      if (desc && desc.set) desc.set.call(el, next);
      else el.value = next;
      try {
        el.setSelectionRange(pos, pos);
      } catch (_e) {}
      try {
        el.dispatchEvent(
          new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: null })
        );
      } catch (_e2) {
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    } catch (_e) {}
  }

  function handlePaletteNormalKey(e) {
    const key = e.key;
    consumePaletteEvent(e);
    if (key === "Escape") {
      closePalette();
      return;
    }
    if (key === "Enter") {
      executeSelected();
      return;
    }
    if (
      key === "j" ||
      key === "ArrowDown" ||
      (key === "Tab" && !e.shiftKey) ||
      ((e.ctrlKey || e.metaKey) && !e.altKey && (key === "n" || key === "j"))
    ) {
      movePaletteSelection(1);
      return;
    }
    if (
      key === "k" ||
      key === "ArrowUp" ||
      (key === "Tab" && e.shiftKey) ||
      ((e.ctrlKey || e.metaKey) && !e.altKey && (key === "p" || key === "k"))
    ) {
      movePaletteSelection(-1);
      return;
    }
    if (key === "PageDown") {
      movePaletteSelection(8);
      return;
    }
    if (key === "PageUp") {
      movePaletteSelection(-8);
      return;
    }
    if (key === "Home" || (key === "g" && !e.shiftKey)) {
      setPaletteSelection(0);
      return;
    }
    if (key === "End" || (key === "g" && e.shiftKey) || key === "G") {
      setPaletteSelection(paletteItems.length ? paletteItems.length - 1 : 0);
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (key === "i" || key === "/")) {
      enterPaletteInsert();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && key === "u") {
      if (paletteInput) {
        paletteInput.value = "";
        paletteQuery = "";
        paletteSelected = 0;
        renderPaletteResults();
      }
      return;
    }
  }

  function onPaletteWindowKeydown(e) {
    if (!paletteOpen) return;
    if (paletteNormal) {
      handlePaletteNormalKey(e);
      return;
    }
    // Normally paletteInput receives keys directly. If a browser-command
    // focus race lets focus escape, keep the modal palette's input focused and
    // route the keystroke here instead of leaking it into the page.
    const target = e.target;
    if (target === paletteInput) return;
    if (rootEl && target && target.nodeType === 1 && rootEl.contains(target)) return;
    if (e.key === "Escape") {
      consumePaletteEvent(e);
      closePalette();
      return;
    }
    consumePaletteEvent(e);
    focusPaletteInput(false);
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === "u") {
        if (paletteInput) {
          paletteInput.value = "";
          paletteQuery = "";
          paletteSelected = 0;
          renderPaletteResults();
        }
      }
      return;
    }
    if (e.key === "Enter") {
      executeSelected();
      return;
    }
    if (e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey)) {
      movePaletteSelection(1);
      return;
    }
    if (e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey)) {
      movePaletteSelection(-1);
      return;
    }
    if (e.key === "PageDown") {
      movePaletteSelection(8);
      return;
    }
    if (e.key === "PageUp") {
      movePaletteSelection(-8);
      return;
    }
    if (e.key === "Backspace") {
      deletePaletteInputBackward();
      return;
    }
    if (typeof e.key === "string" && e.key.length === 1) {
      insertPaletteText(e.key);
    }
  }

  function onPaletteFocusIn(e) {
    if (!paletteOpen || paletteNormal) return;
    const t = e.target;
    if (!t || (rootEl && rootEl.contains(t))) return;
    setTimeout(() => {
      if (paletteOpen && !paletteNormal && document.activeElement !== paletteInput) {
        focusPaletteInput(false);
      }
    }, 0);
  }

  function onInputKeydown(e) {
    if (!paletteOpen) return;
    const key = e.key;
    const now = performance.now();
    const pendingJ = paletteJAt;
    if (
      key !== "j" ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.shiftKey ||
      e.repeat ||
      e.isComposing
    ) {
      paletteJAt = 0;
    }
    if (key === "Escape") {
      paletteJAt = 0;
      e.preventDefault();
      e.stopPropagation();
      closePalette();
      return;
    }
    if (
      key === "j" &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey &&
      !e.repeat &&
      !e.isComposing
    ) {
      paletteJAt = now;
      // Let the j insert normally; a following k within CHORD_MS removes it.
      e.stopPropagation();
      return;
    }
    if (
      key === "k" &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey &&
      !e.isComposing &&
      pendingJ &&
      now - pendingJ <= 200 &&
      canRemoveTypedPaletteJ()
    ) {
      paletteJAt = 0;
      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      if (removeTypedPaletteJ()) enterPaletteNormal();
      return;
    }
    if (key === "ArrowDown" || (key === "Tab" && !e.shiftKey) || (key === "n" && e.ctrlKey) || (key === "j" && e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      movePaletteSelection(1);
      return;
    }
    if (key === "ArrowUp" || (key === "Tab" && e.shiftKey) || (key === "p" && e.ctrlKey) || (key === "k" && e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      movePaletteSelection(-1);
      return;
    }
    if (key === "PageDown") {
      e.preventDefault();
      e.stopPropagation();
      movePaletteSelection(8);
      return;
    }
    if (key === "PageUp") {
      e.preventDefault();
      e.stopPropagation();
      movePaletteSelection(-8);
      return;
    }
    if (key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      executeSelected();
      return;
    }
    if (key === "u" && e.ctrlKey) {
      e.preventDefault();
      e.stopPropagation();
      paletteInput.value = "";
      paletteQuery = "";
      paletteSelected = 0;
      renderPaletteResults();
      return;
    }
    // Keep other keys in the input and away from page/global key handlers.
    e.stopPropagation();
  }

  async function executeSelected() {
    const item = paletteItems[paletteSelected];
    if (!item) return;
    const action = item.action || {};
    if (action.type === "noop") {
      paletteNotice = action.notice || "";
      renderPaletteRows();
      return;
    }
    if (action.type === "glass-panel") {
      closePalette();
      openGlass();
      return;
    }
    const sticky = action.type === "set-theme" || action.type === "command";
    if (!sticky) closePalette();
    const res = await sendBackground({ type: "runPaletteAction", action });
    if (!res || !res.ok) {
      paletteNotice = (res && res.error) || "command failed";
      if (paletteOpen) renderPaletteRows();
      return;
    }
    if (res.payload && res.payload.ok) {
      current = res.payload;
      applyTheme();
    }
    if (res.notice) {
      paletteNotice = res.notice;
    } else if (res.message) {
      paletteNotice = res.message;
    }
    // Tab/action commands (new tab, reload, split, …) close the palette; CRT
    // commands and theme switches return a notice and stay open to show it.
    if (paletteOpen && !res.notice && !res.message) {
      closePalette();
      return;
    }
    if (paletteOpen) {
      // Refresh data: tabs may have changed, active theme/knobs may differ.
      const dataRes = await sendBackground({ type: "paletteData" });
      if (dataRes && dataRes.ok) paletteData = dataRes;
      renderPaletteResults();
      if (!paletteNormal) focusPaletteInput(false);
      notifyPaletteMode();
    }
  }

  // -----------------------------------------------------------------------
  // MRU HUD
  // -----------------------------------------------------------------------

  function showMru(payload) {
    ensureRoot();
    mruState = payload;
    if (paletteOpen) closePalette();
    glassOpen = false;
    backdropEl.classList.remove("nf-hidden");
    paletteEl.classList.add("nf-hidden");
    glassPanelEl.classList.add("nf-hidden");
    mruEl.classList.remove("nf-hidden");
    applyTheme();
    renderMru();
  }

  function renderMru() {
    if (!mruState || !mruListEl) return;
    const items = mruState.items || [];
    const selected = Number.isFinite(mruState.selected) ? mruState.selected : 0;
    mruListEl.innerHTML = items
      .map((tab, i) => {
        const sel = i === selected ? " nf-selected" : "";
        return (
          '<div class="nf-mru-row' +
          sel +
          '" data-nf-tab-id="' +
          tab.id +
          '">' +
          '<span class="nf-mru-rank">' +
          (i === selected ? "▸" : " ") +
          String(i + 1).padStart(2, "0") +
          "</span>" +
          '<span class="nf-mru-titletext">' +
          Nixfox.escapeHtml(tab.title || tab.url || "(untitled)") +
          "</span>" +
          '<span class="nf-mru-host">' +
          Nixfox.escapeHtml(Nixfox.hostname(tab.url || "")) +
          "</span>" +
          "</div>"
        );
      })
      .join("");
    const selectedRow = mruListEl.querySelector(".nf-mru-row.nf-selected");
    if (selectedRow && selectedRow.scrollIntoView) selectedRow.scrollIntoView({ block: "nearest" });
  }

  function hideMru() {
    mruState = null;
    if (mruEl) mruEl.classList.add("nf-hidden");
    if (backdropEl && !paletteOpen && !glassOpen) backdropEl.classList.add("nf-hidden");
    if (rootEl && !paletteOpen && !glassOpen) rootEl.style.pointerEvents = "none";
    try {
      window.dispatchEvent(new CustomEvent("nixfox-overlay-closed"));
    } catch (_e) {}
  }

  // -----------------------------------------------------------------------
  // Message bridge
  // -----------------------------------------------------------------------

  function handleOverlayMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "stateChanged") {
      if (msg.payload && msg.payload.ok) {
        current = msg.payload;
        applyTheme();
        if (paletteOpen && paletteData) {
          paletteData.themes = msg.payload.themes || paletteData.themes;
          renderPaletteResults();
        }
      }
      return;
    }
    if (msg.type !== "overlay") return;
    const action = msg.action;
    if (action === "palette") togglePalette();
    else if (action === "palette-open") openPalette();
    else if (action === "palette-close") closePalette();
    else if (action === "mru") showMru(msg.payload);
    else if (action === "mru-hide") hideMru();
    else if (action === "glass") toggleGlass();
    else if (action === "glass-open") openGlass();
    else if (action === "glass-close") closeGlass();
    else if (action === "escape") {
      if (glassOpen) closeGlass();
      else if (paletteOpen) closePalette();
      else if (mruState) hideMru();
    }
  }

  if (typeof browser !== "undefined" && browser.runtime && browser.runtime.onMessage) {
    browser.runtime.onMessage.addListener((msg) => {
      handleOverlayMessage(msg);
    });
  }

  window.NixfoxOverlay = {
    ensureRoot,
    openPalette,
    closePalette,
    togglePalette,
    openGlass,
    closeGlass,
    toggleGlass,
    showMru,
    hideMru,
    handleMessage: handleOverlayMessage,
    handlePortMessage: handleOverlayMessage,
    isPaletteOpen: () => paletteOpen,
    isPaletteNormal: () => paletteNormal,
    getPaletteMode: () => (!paletteOpen ? null : paletteNormal ? "normal" : "insert"),
    isMruOpen: () => !!mruState,
    isGlassOpen: () => glassOpen,
  };

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    window.addEventListener("keydown", onPaletteWindowKeydown, true);
    document.addEventListener("focusin", onPaletteFocusIn, true);
  }

  function bootOverlay() {
    try {
      ensureRoot();
      refreshState();
    } catch (_e) {}
  }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bootOverlay, { once: true });
    } else {
      bootOverlay();
    }
  }
})();
