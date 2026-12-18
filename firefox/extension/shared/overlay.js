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
  let fontRangeEl = null;
  let fontValueEl = null;
  let fontSaveTimer = 0;
  let glassValueEl = null;
  let glassHintEl = null;
  let glassCurrentEl = null;
  let pickerEl = null;
  let pickerListEl = null;
  let pickerFilterEl = null;
  let pickerPreviewEl = null;
  let pickerCountEl = null;
  let pickerCurrentEl = null;
  let pickerSourceEl = null;
  let extEl = null;
  let extInputEl = null;
  let extListEl = null;
  let extDetailEl = null;
  let extMsgEl = null;
  let extCountEl = null;
  let paletteInput = null;
  let resultsEl = null;
  let noticeEl = null;
  let mruListEl = null;
  let stateLabelEl = null;
  let footerThemeEl = null;
  let current = null;

  let paletteOpen = false;
  let paletteData = null;
  let paletteRenderRaf = 0;
  let paletteQuery = "";
  let paletteItems = []; // flattened actionable items
  let paletteRows = []; // headers + items for rendering
  let paletteSelected = 0;
  let paletteNotice = "";
  let paletteNormal = false;
  let paletteSavedCaret = null;
  let mruState = null;
  let glassOpen = false;
  let pickerOpen = false;
  let pickerThemes = [];
  let pickerFiltered = [];
  let pickerSelected = 0;
  let pickerFilter = "";
  const Modes = window.NixfoxModes || null;
  const paletteChord = Modes
    ? Modes.createChord({ onJK: () => enterPaletteNormal() })
    : null;
  const pickerChord = Modes
    ? Modes.createChord({ onJK: () => focusPickerRoot() })
    : null;
  let pickerPreviewTheme = null;
  let pickerChromeTimer = 0;
  let pickerHeartbeat = 0;
  let pickerLastPreviewSent = 0;
  let pickerApplyRaf = 0;
  let pickerCommitting = false;
  let pickerNotice = "";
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 1.167) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 1.333) !important;
}
#nixfox-overlay-root .nf-prompt {
  color: var(--nf-accent, #ffbb00) !important;
  font-weight: bold !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 1.417) !important;
}
#nixfox-overlay-root .nf-mode-tag {
  flex: 0 0 auto !important;
  margin-left: 8px !important;
  padding: 0 6px !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important;
  letter-spacing: 0.12em !important;
  color: var(--nf-bg, #0a0a08) !important;
  background: var(--nf-fg-bright, #ffcc00) !important;
}
#nixfox-overlay-root .nf-mode-tag[data-mode="normal"] {
  background: var(--nf-accent, #ffbb00) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 1.333) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.833) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 1.167) !important;
}
#nixfox-overlay-root .nf-sub {
  flex: 0 1 38% !important;
  min-width: 0 !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  white-space: nowrap !important;
  color: var(--nf-fg-dim, #996600) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important;
  text-align: right !important;
}
#nixfox-overlay-root .nf-row.nf-selected .nf-sub { color: var(--nf-selection-fg, #ffdd00) !important; opacity: .8 !important; }
#nixfox-overlay-root .nf-keyhint {
  flex: 0 0 auto !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important;
  margin-left: 4px !important;
}
#nixfox-overlay-root .nf-row.nf-selected .nf-keyhint { color: var(--nf-selection-fg, #ffdd00) !important; opacity: .75 !important; }
#nixfox-overlay-root .nf-empty {
  padding: 18px 14px !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 1.083) !important;
}
#nixfox-overlay-root .nf-notice {
  min-height: 0 !important;
  padding: 0 14px !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) var(--nf-glass-pct-strong, 100%), transparent) !important;
  color: var(--nf-accent, #ffbb00) !important;
  border-top: 1px solid var(--nf-border, #805500) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important;
  text-align: right !important;
}
#nixfox-overlay-root .nf-mru-row.nf-selected .nf-mru-host { color: var(--nf-selection-fg, #ffdd00) !important; opacity: .8 !important; }
#nixfox-overlay-root .nf-mru-foot {
  padding: 6px 12px !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) var(--nf-glass-pct-strong, 100%), transparent) !important;
  border-top: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important;
  letter-spacing: 0.08em !important;
  text-transform: uppercase !important;
}
#nixfox-overlay-root .nf-glass-toggle {
  appearance: none !important;
  background: transparent !important;
  border: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-fg-dim, #996600) !important;
  font-family: inherit !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.833) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 1.167) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important;
  padding: 2px 8px !important;
  cursor: pointer !important;
}
#nixfox-overlay-root .nf-glass-note {
  border-top: 1px solid var(--nf-border, #805500) !important;
  padding-top: 8px !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.875) !important;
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
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.875) !important;
}
#nixfox-overlay-root .nf-glass-foot b { color: var(--nf-fg-dim, #996600) !important; }
#nixfox-overlay-root .nf-glass-current { margin-left: auto !important; color: var(--nf-fg-dim, #996600) !important; }

/* Colorscheme picker GUI */
#nixfox-overlay-root .nf-cs-picker {
  position: fixed !important;
  top: 5vh !important;
  left: 50% !important;
  transform: translateX(-50%) !important;
  width: min(1180px, 90vw) !important;
  height: min(740px, 84vh) !important;
  display: flex !important;
  flex-direction: column !important;
  background: color-mix(in srgb, var(--nf-bg, #0a0a08) var(--nf-glass-pct-strong, 100%), transparent) !important;
  color: var(--nf-fg, #ffb000) !important;
  border: 1px solid var(--nf-border, #805500) !important;
  box-shadow:
    0 0 0 1px rgba(0,0,0,0.9),
    0 0 calc(24px + var(--nf-bloom, .45) * 36px) var(--nf-glow, rgba(255,176,0,.55)),
    inset 0 0 40px rgba(0,0,0,0.5) !important;
  pointer-events: auto !important;
  overflow: hidden !important;
  outline: none !important;
  text-shadow: 0 0 calc(var(--nf-bloom, .45) * 5px) var(--nf-glow, rgba(255,176,0,.55)) !important;
}
#nixfox-overlay-root .nf-cs-picker::after {
  content: "" !important;
  position: absolute !important;
  inset: 0 !important;
  pointer-events: none !important;
  z-index: 8 !important;
  background: repeating-linear-gradient(to bottom, rgba(0,0,0,0) 0px, rgba(0,0,0,0) 1px, var(--nf-scanline, rgba(0,0,0,.55)) 2px, rgba(0,0,0,0) 3px) !important;
  opacity: calc(var(--nf-scanlines, .45) * 0.35) !important;
}
#nixfox-overlay-root .nf-cs-head {
  flex: 0 0 auto !important;
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 12px !important;
  padding: 8px 12px !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) var(--nf-glass-pct-strong, 100%), transparent) !important;
  border-bottom: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-accent, #ffbb00) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important;
  letter-spacing: 0.1em !important;
  text-transform: uppercase !important;
}
#nixfox-overlay-root .nf-cs-title { color: var(--nf-accent, #ffbb00) !important; font-weight: bold !important; }
#nixfox-overlay-root .nf-cs-count { color: var(--nf-fg-dim, #996600) !important; font-size: calc(var(--nf-ui-font-size, 14px) * 0.875) !important; letter-spacing: 0.04em !important; }
#nixfox-overlay-root .nf-cs-filterbar {
  flex: 0 0 auto !important;
  display: flex !important;
  align-items: center !important;
  gap: 8px !important;
  padding: 8px 12px !important;
  background: color-mix(in srgb, var(--nf-bg, #0a0a08) var(--nf-glass-pct-strong, 100%), transparent) !important;
  border-bottom: 1px solid var(--nf-border, #805500) !important;
}
#nixfox-overlay-root .nf-cs-filterprompt { color: var(--nf-accent, #ffbb00) !important; font-weight: bold !important; font-size: calc(var(--nf-ui-font-size, 14px) * 1.333) !important; }
#nixfox-overlay-root .nf-cs-filter {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  height: 24px !important;
  background: transparent !important;
  border: 0 !important;
  outline: 0 !important;
  padding: 0 !important;
  margin: 0 !important;
  color: var(--nf-fg-bright, #ffcc00) !important;
  font-family: inherit !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 1.167) !important;
  caret-color: var(--nf-fg-bright, #ffcc00) !important;
}
#nixfox-overlay-root .nf-cs-filter::placeholder { color: var(--nf-fg-muted, #805500) !important; }
#nixfox-overlay-root .nf-cs-current {
  flex: 0 1 38% !important;
  min-width: 0 !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  white-space: nowrap !important;
  text-align: right !important;
  color: var(--nf-accent, #ffbb00) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important;
}
#nixfox-overlay-root .nf-cs-body {
  flex: 1 1 auto !important;
  min-height: 0 !important;
  display: flex !important;
}
#nixfox-overlay-root .nf-cs-preview {
  flex: 0 0 282px !important;
  width: 282px !important;
  overflow-y: auto !important;
  padding: 12px !important;
  display: flex !important;
  flex-direction: column !important;
  gap: 9px !important;
  border-right: 1px solid var(--nf-border, #805500) !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) 78%, transparent) !important;
  scrollbar-width: thin !important;
  scrollbar-color: var(--nf-fg-muted, #805500) var(--nf-bg, #0a0a08) !important;
}
#nixfox-overlay-root .nf-cs-preview-kicker {
  color: var(--nf-fg-muted, #805500) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.833) !important;
  letter-spacing: 0.14em !important;
}
#nixfox-overlay-root .nf-cs-preview-name {
  color: var(--nf-accent, #ffbb00) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 1.5) !important;
  font-weight: bold !important;
  line-height: 1.2 !important;
  overflow-wrap: anywhere !important;
}
#nixfox-overlay-root .nf-cs-preview-id { color: var(--nf-fg-dim, #996600) !important; font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important; overflow-wrap: anywhere !important; }
#nixfox-overlay-root .nf-cs-preview-kind { color: var(--nf-fg-muted, #805500) !important; font-size: calc(var(--nf-ui-font-size, 14px) * 0.833) !important; letter-spacing: 0.06em !important; }
#nixfox-overlay-root .nf-cs-preview-swatches {
  display: grid !important;
  grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  gap: 5px !important;
}
#nixfox-overlay-root .nf-cs-swatch { display: flex !important; align-items: center !important; gap: 6px !important; min-width: 0 !important; }
#nixfox-overlay-root .nf-cs-swatch-color {
  flex: 0 0 26px !important;
  width: 26px !important;
  height: 26px !important;
  border: 1px solid rgba(255,255,255,0.18) !important;
  border-radius: 2px !important;
  box-shadow: inset 0 0 0 1px rgba(0,0,0,0.35) !important;
}
#nixfox-overlay-root .nf-cs-swatch-text { display: flex !important; flex-direction: column !important; min-width: 0 !important; }
#nixfox-overlay-root .nf-cs-swatch-key { color: var(--nf-fg-dim, #996600) !important; font-size: calc(var(--nf-ui-font-size, 14px) * 0.75) !important; text-transform: uppercase !important; letter-spacing: 0.06em !important; }
#nixfox-overlay-root .nf-cs-swatch-val { color: var(--nf-fg, #ffb000) !important; font-size: calc(var(--nf-ui-font-size, 14px) * 0.833) !important; }
#nixfox-overlay-root .nf-cs-mock {
  border: 1px solid !important;
  border-radius: 3px !important;
  overflow: hidden !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important;
  line-height: 1.45 !important;
  text-shadow: none !important;
}
#nixfox-overlay-root .nf-cs-mock-bar { padding: 3px 7px !important; font-weight: bold !important; font-size: calc(var(--nf-ui-font-size, 14px) * 0.833) !important; letter-spacing: 0.08em !important; }
#nixfox-overlay-root .nf-cs-mock-body { padding: 8px !important; white-space: normal !important; }
#nixfox-overlay-root .nf-cs-list {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  overflow-y: auto !important;
  padding: 10px !important;
  display: grid !important;
  grid-template-columns: repeat(auto-fill, minmax(176px, 1fr)) !important;
  gap: 6px !important;
  align-content: start !important;
  scrollbar-width: thin !important;
  scrollbar-color: var(--nf-fg-muted, #805500) var(--nf-bg, #0a0a08) !important;
  background: color-mix(in srgb, var(--nf-bg, #0a0a08) 62%, transparent) !important;
}
#nixfox-overlay-root .nf-cs-card {
  display: flex !important;
  flex-direction: column !important;
  gap: 4px !important;
  min-width: 0 !important;
  padding: 6px 7px !important;
  border: 1px solid !important;
  border-radius: 3px !important;
  cursor: pointer !important;
  user-select: none !important;
  opacity: 0.95 !important;
  text-shadow: none !important;
}
#nixfox-overlay-root .nf-cs-card.nf-cs-selected {
  outline: 2px solid var(--nf-accent, #ffbb00) !important;
  outline-offset: -1px !important;
  box-shadow: 0 0 14px var(--nf-glow, rgba(255,176,0,.55)) !important;
  opacity: 1 !important;
}
#nixfox-overlay-root .nf-cs-card-top { display: flex !important; align-items: center !important; justify-content: space-between !important; gap: 4px !important; }
#nixfox-overlay-root .nf-cs-swatches { display: flex !important; gap: 2px !important; }
#nixfox-overlay-root .nf-cs-swatches i { display: block !important; width: 10px !important; height: 10px !important; border-radius: 1px !important; border: 1px solid rgba(0,0,0,0.35) !important; }
#nixfox-overlay-root .nf-cs-card-label { font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important; font-weight: bold !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; }
#nixfox-overlay-root .nf-cs-card-name { font-size: calc(var(--nf-ui-font-size, 14px) * 0.833) !important; opacity: 0.72 !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; }
#nixfox-overlay-root .nf-cs-card-badge { flex: 0 0 auto !important; font-size: calc(var(--nf-ui-font-size, 14px) * 0.708) !important; line-height: 1.5 !important; padding: 0 3px !important; border: 1px solid currentColor !important; border-radius: 2px !important; opacity: 0.85 !important; }
#nixfox-overlay-root .nf-cs-empty { grid-column: 1 / -1 !important; padding: 24px !important; text-align: center !important; color: var(--nf-fg-muted, #805500) !important; font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important; }
#nixfox-overlay-root .nf-cs-foot {
  flex: 0 0 auto !important;
  display: flex !important;
  flex-wrap: wrap !important;
  align-items: center !important;
  gap: 4px 14px !important;
  padding: 6px 12px !important;
  background: color-mix(in srgb, var(--nf-bg-alt, #12100c) var(--nf-glass-pct-strong, 100%), transparent) !important;
  border-top: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-fg-muted, #805500) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.875) !important;
}
#nixfox-overlay-root .nf-cs-foot b { color: var(--nf-fg-dim, #996600) !important; }
#nixfox-overlay-root .nf-cs-source { margin-left: auto !important; color: var(--nf-accent-alt, #ff8800) !important; }

/* Extension manager (reuses the picker frame) */
#nixfox-overlay-root .nf-ext-tabs {
  flex: 0 0 auto !important;
  display: flex !important;
  gap: 14px !important;
  padding: 5px 12px 0 !important;
  border-bottom: 1px solid var(--nf-border, #805500) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important;
}
#nixfox-overlay-root .nf-ext-tab {
  padding: 2px 4px 4px !important;
  color: var(--nf-fg-muted, #805500) !important;
  cursor: pointer !important;
  user-select: none !important;
}
#nixfox-overlay-root .nf-ext-tab.nf-ext-tab-on {
  color: var(--nf-accent, #ffbb00) !important;
  font-weight: bold !important;
  border-bottom: 2px solid var(--nf-accent, #ffbb00) !important;
}
#nixfox-overlay-root .nf-ext-body { flex: 1 1 auto !important; min-height: 0 !important; display: flex !important; }
#nixfox-overlay-root .nf-ext-list {
  flex: 0 0 42% !important;
  min-width: 0 !important;
  overflow-y: auto !important;
  border-right: 1px solid var(--nf-border, #805500) !important;
  background: color-mix(in srgb, var(--nf-bg, #0a0a08) 62%, transparent) !important;
  scrollbar-width: thin !important;
  scrollbar-color: var(--nf-fg-muted, #805500) var(--nf-bg, #0a0a08) !important;
}
#nixfox-overlay-root .nf-ext-row {
  padding: 5px 10px !important;
  border-left: 3px solid transparent !important;
  cursor: pointer !important;
  user-select: none !important;
}
#nixfox-overlay-root .nf-ext-row.nf-ext-selected {
  border-left-color: var(--nf-accent, #ffbb00) !important;
  background: color-mix(in srgb, var(--nf-accent, #ffbb00) 14%, transparent) !important;
}
#nixfox-overlay-root .nf-ext-row-top { display: flex !important; justify-content: space-between !important; gap: 8px !important; font-size: calc(var(--nf-ui-font-size, 14px) * 1.042) !important; }
#nixfox-overlay-root .nf-ext-row-top b { overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; color: var(--nf-fg-bright, #ffcc00) !important; }
#nixfox-overlay-root .nf-ext-row-top span { flex: 0 0 auto !important; color: var(--nf-fg-dim, #996600) !important; font-size: calc(var(--nf-ui-font-size, 14px) * 0.875) !important; }
#nixfox-overlay-root .nf-ext-row-sub { font-size: calc(var(--nf-ui-font-size, 14px) * 0.875) !important; color: var(--nf-fg-muted, #805500) !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; }
#nixfox-overlay-root .nf-ext-off b { opacity: 0.5 !important; text-decoration: line-through !important; }
#nixfox-overlay-root .nf-ext-detail {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  overflow-y: auto !important;
  padding: 12px 14px !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 1) !important;
  line-height: 1.5 !important;
  scrollbar-width: thin !important;
  scrollbar-color: var(--nf-fg-muted, #805500) var(--nf-bg, #0a0a08) !important;
}
#nixfox-overlay-root .nf-ext-name { color: var(--nf-accent, #ffbb00) !important; font-size: calc(var(--nf-ui-font-size, 14px) * 1.5) !important; font-weight: bold !important; overflow-wrap: anywhere !important; }
#nixfox-overlay-root .nf-ext-dim { color: var(--nf-fg-dim, #996600) !important; }
#nixfox-overlay-root .nf-ext-kick { margin-top: 10px !important; color: var(--nf-fg-muted, #805500) !important; font-size: calc(var(--nf-ui-font-size, 14px) * 0.833) !important; letter-spacing: 0.14em !important; text-transform: uppercase !important; }
#nixfox-overlay-root .nf-ext-stars { color: var(--nf-accent, #ffbb00) !important; letter-spacing: 1px !important; }
#nixfox-overlay-root .nf-ext-bar { color: var(--nf-fg, #ffb000) !important; }
#nixfox-overlay-root .nf-ext-review { margin: 4px 0 !important; overflow-wrap: anywhere !important; }
#nixfox-overlay-root .nf-ext-msg {
  flex: 0 0 auto !important;
  min-height: 1.5em !important;
  padding: 3px 12px !important;
  border-top: 1px solid var(--nf-border, #805500) !important;
  color: var(--nf-accent-alt, #ff8800) !important;
  font-size: calc(var(--nf-ui-font-size, 14px) * 0.917) !important;
}
#nixfox-overlay-root .nf-ext-msg.nf-ext-confirm { color: var(--nf-fg-bright, #ffcc00) !important; font-weight: bold !important; }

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
    <span class="nf-mode-tag" data-nf-mode-tag>INSERT</span>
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
    <div class="nf-glass-row">
      <span class="nf-glass-label">UI FONT SIZE</span>
      <input type="range" class="nf-glass-range" data-nf-font-range min="11" max="20" step="1" value="14" aria-label="UI font size" />
      <span class="nf-glass-value" data-nf-font-value>14px</span>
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
</div>
<div class="nf-cs-picker nf-hidden" role="dialog" aria-label="NIXFOX colorscheme picker" tabindex="-1" data-nf-cs-picker>
  <div class="nf-cs-head">
    <span class="nf-cs-title">◈ NIXFOX://COLORSCHEME PICKER</span>
    <span class="nf-cs-count" data-nf-cs-count></span>
  </div>
  <div class="nf-cs-filterbar">
    <span class="nf-cs-filterprompt">/</span>
    <input class="nf-cs-filter" data-nf-cs-filter type="text" spellcheck="false" autocomplete="off" placeholder="filter colorschemes (base16, gruvbox, nord, …)" aria-label="Filter colorschemes" />
    <span class="nf-mode-tag" data-nf-cs-mode-tag>INSERT</span>
    <span class="nf-cs-current" data-nf-cs-current></span>
  </div>
  <div class="nf-cs-body">
    <aside class="nf-cs-preview" data-nf-cs-preview></aside>
    <div class="nf-cs-list" data-nf-cs-list role="listbox" aria-label="Colorschemes"></div>
  </div>
  <div class="nf-cs-foot">
    <span><b>j/k ↑↓</b> preview</span>
    <span><b>Enter</b> choose</span>
    <span><b>Esc</b> cancel</span>
    <span><b>/</b> filter</span>
    <span><b>g/G</b> first/last</span>
    <span class="nf-cs-source" data-nf-cs-source></span>
  </div>
</div>
<div class="nf-cs-picker nf-ext nf-hidden" role="dialog" aria-label="NIXFOX extension manager" tabindex="-1" data-nf-ext>
  <div class="nf-cs-head">
    <span class="nf-cs-title">◈ NIXFOX://EXTENSIONS</span>
    <span class="nf-cs-count" data-nf-ext-count></span>
  </div>
  <div class="nf-ext-tabs">
    <span class="nf-ext-tab" data-nf-ext-tab="installed">[installed]</span>
    <span class="nf-ext-tab" data-nf-ext-tab="search">[search]</span>
  </div>
  <div class="nf-cs-filterbar">
    <span class="nf-cs-filterprompt">/</span>
    <input class="nf-cs-filter" data-nf-ext-input type="text" spellcheck="false" autocomplete="off" placeholder="filter installed" aria-label="Extension filter or search" />
    <span class="nf-mode-tag" data-nf-ext-mode-tag>INSERT</span>
  </div>
  <div class="nf-ext-body">
    <div class="nf-ext-list" data-nf-ext-list role="listbox" aria-label="Extensions"></div>
    <aside class="nf-ext-detail" data-nf-ext-detail></aside>
  </div>
  <div class="nf-ext-msg" data-nf-ext-msg></div>
  <div class="nf-cs-foot">
    <span><b>Tab [ ]</b> installed/search</span>
    <span><b>j/k</b> move</span>
    <span><b>Enter/i</b> install</span>
    <span><b>dd</b> remove</span>
    <span><b>e</b> on/off</span>
    <span><b>r</b> reload</span>
    <span><b>o</b> AMO page</span>
    <span><b>?</b> help</span>
    <span><b>Esc</b> close</span>
  </div>
</div>`;

  // The whole overlay lives in a CLOSED shadow root on an opaque host: page
  // scripts cannot query, observe, click or type into it (and every handler
  // additionally ignores !isTrusted events). The host carries the root id so
  // page-level code that skips NIXFOX UI by id keeps working.
  let hostEl = null;
  let shadowRoot = null;
  // document_start gate (overlay-gate.js) keeps page scripts from seeing/eating overlay keys.
  const G = window.NixfoxGate || { on: (t, type, fn, c) => t.addEventListener(type, fn, c), setHost() {} };

  function evTarget(e) {
    // Window/document-level listeners see the host for events from inside.
    if (e && hostEl && e.target === hostEl && shadowRoot && shadowRoot.activeElement) {
      return shadowRoot.activeElement;
    }
    return e && e.target;
  }

  function inOverlay(node) {
    return !!(node && (node === hostEl || (rootEl && rootEl.contains(node))));
  }

  function innerActive() {
    return shadowRoot ? shadowRoot.activeElement : null;
  }

  function ensureRoot() {
    if (rootEl && hostEl && hostEl.isConnected) return;
    hostEl = document.createElement("div");
    hostEl.id = ROOT_ID;
    hostEl.setAttribute("data-nixfox", "overlay");
    hostEl.style.cssText = "all: initial !important;";
    shadowRoot = hostEl.attachShadow({ mode: "closed" });
    rootEl = document.createElement("div");
    rootEl.id = ROOT_ID;
    rootEl.setAttribute("data-nixfox", "overlay");
    rootEl.innerHTML = HTML;
    styleEl = document.createElement("style");
    styleEl.id = STYLE_ID;
    styleEl.textContent = CSS;
    shadowRoot.appendChild(styleEl);
    shadowRoot.appendChild(rootEl);
    document.documentElement.appendChild(hostEl);
    G.setHost(hostEl, shadowRoot);
    backdropEl = rootEl.querySelector("[data-nf-backdrop]");
    paletteEl = rootEl.querySelector(".nf-palette");
    mruEl = rootEl.querySelector(".nf-mru");
    glassPanelEl = rootEl.querySelector(".nf-glass-panel");
    glassToggleEl = rootEl.querySelector("[data-nf-glass-toggle]");
    glassRangeEl = rootEl.querySelector("[data-nf-glass-range]");
    glassValueEl = rootEl.querySelector("[data-nf-glass-value]");
    fontRangeEl = rootEl.querySelector("[data-nf-font-range]");
    fontValueEl = rootEl.querySelector("[data-nf-font-value]");
    glassHintEl = rootEl.querySelector("[data-nf-glass-hint]");
    glassCurrentEl = rootEl.querySelector("[data-nf-glass-current]");
    pickerEl = rootEl.querySelector("[data-nf-cs-picker]");
    pickerListEl = rootEl.querySelector("[data-nf-cs-list]");
    pickerFilterEl = rootEl.querySelector("[data-nf-cs-filter]");
    pickerPreviewEl = rootEl.querySelector("[data-nf-cs-preview]");
    pickerCountEl = rootEl.querySelector("[data-nf-cs-count]");
    pickerCurrentEl = rootEl.querySelector("[data-nf-cs-current]");
    pickerSourceEl = rootEl.querySelector("[data-nf-cs-source]");
    extEl = rootEl.querySelector("[data-nf-ext]");
    extInputEl = rootEl.querySelector("[data-nf-ext-input]");
    extListEl = rootEl.querySelector("[data-nf-ext-list]");
    extDetailEl = rootEl.querySelector("[data-nf-ext-detail]");
    extMsgEl = rootEl.querySelector("[data-nf-ext-msg]");
    extCountEl = rootEl.querySelector("[data-nf-ext-count]");
    paletteInput = rootEl.querySelector(".nf-input");
    resultsEl = rootEl.querySelector("[data-nf-results]");
    noticeEl = rootEl.querySelector("[data-nf-notice]");
    mruListEl = rootEl.querySelector("[data-nf-mru-list]");
    stateLabelEl = rootEl.querySelector("[data-nf-state-label]");
    footerThemeEl = rootEl.querySelector("[data-nf-footer-theme]");

    if (!current && window.__nixfoxCachedPayload) current = window.__nixfoxCachedPayload;
    applyTheme();

    backdropEl.addEventListener("click", (e) => {
      if (!e.isTrusted) return;
      if (glassOpen) closeGlass();
      else if (pickerOpen) closeColorschemePicker(true);
      else if (extOpen) closeExtensions();
      else if (paletteOpen) closePalette();
    }, true);
    paletteEl.addEventListener("mousedown", (e) => e.stopPropagation(), true);
    mruEl.addEventListener("mousedown", (e) => e.stopPropagation(), true);
    glassPanelEl.addEventListener("mousedown", (e) => e.stopPropagation(), true);
    glassToggleEl.addEventListener("click", (e) => {
      if (!e.isTrusted) return;
      const knobs = (current && current.state && current.state.knobs) || {};
      commitTransparency(!knobs.transparency, Number(knobs.transparency_level) || 30);
    });
    G.on(glassRangeEl, "input", (e) => {
      if (!e.isTrusted) return;
      const level = Math.max(0, Math.min(100, Number(glassRangeEl.value) || 0));
      commitTransparency(true, level, 90);
    });
    glassRangeEl.addEventListener("change", (e) => {
      if (!e.isTrusted) return;
      const level = Math.max(0, Math.min(100, Number(glassRangeEl.value) || 0));
      commitTransparency(true, level, 0);
    });
    if (fontRangeEl) {
      G.on(fontRangeEl, "input", (e) => {
        if (!e.isTrusted) return;
        commitUiFont(Number(fontRangeEl.value), 90);
      });
      fontRangeEl.addEventListener("change", (e) => {
        if (!e.isTrusted) return;
        commitUiFont(Number(fontRangeEl.value), 0);
      });
    }
    glassPanelEl.querySelectorAll("[data-nf-glass-preset]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        if (!e.isTrusted) return;
        const level = Number(btn.getAttribute("data-nf-glass-preset")) || 0;
        commitTransparency(true, level, 0);
      });
    });
    G.on(window, "keydown", (e) => {
      if (!e.isTrusted || !glassOpen) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeGlass();
        return;
      }
      // Normal-mode style adjust: h/l (or arrows when no slider has focus) step the UI font size.
      const onRange = innerActive() && innerActive().type === "range";
      const step = e.key === "h" || (!onRange && e.key === "ArrowLeft") ? -1
        : e.key === "l" || (!onRange && e.key === "ArrowRight") ? 1 : 0;
      if (step && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const cur = Number(fontRangeEl && fontRangeEl.value) || 14;
        commitUiFont(cur + step, 60);
      }
    }, true);

    if (pickerFilterEl) {
      G.on(pickerFilterEl, "input", () => {
        if (!pickerOpen) return;
        pickerFilter = pickerFilterEl.value;
        refreshPickerForFilter();
      });
      pickerFilterEl.addEventListener("focus", () => notifyPaletteMode());
      pickerFilterEl.addEventListener("blur", () => setTimeout(notifyPaletteMode, 0));
    }
    if (pickerListEl) {
      pickerListEl.addEventListener("mousemove", onPickerListHover);
      pickerListEl.addEventListener("mousedown", onPickerListMouseDown);
      pickerListEl.addEventListener("dblclick", onPickerListDblClick);
    }
    if (extInputEl) {
      G.on(extInputEl, "input", onExtInput);
      extInputEl.addEventListener("focus", () => notifyPaletteMode());
      extInputEl.addEventListener("blur", () => setTimeout(notifyPaletteMode, 0));
    }
    if (extEl) {
      extEl.addEventListener("mousedown", (e) => {
        if (!e.isTrusted) return;
        onExtListMouseDown(e);
        e.stopPropagation();
      }, true);
      extEl.addEventListener("click", (e) => {
        if (!e.isTrusted) return;
        const t = e.target && e.target.closest && e.target.closest("[data-nf-ext-tab]");
        if (t) setExtTab(t.getAttribute("data-nf-ext-tab"));
      });
    }
    if (pickerEl) {
      pickerEl.addEventListener("mousedown", (e) => e.stopPropagation(), true);
    }
    G.on(paletteInput, "keydown", onInputKeydown, true);
    paletteInput.addEventListener("focus", () => {
      if (!paletteOpen) return;
      if (paletteNormal) {
        paletteNormal = false;
      }
      notifyPaletteMode();
    });
    G.on(paletteInput, "input", () => {
      paletteQuery = paletteInput.value;
      paletteSelected = 0;
      if (paletteRenderRaf) return;
      paletteRenderRaf = requestAnimationFrame(() => {
        paletteRenderRaf = 0;
        if (paletteOpen) renderPaletteResults();
      });
    });
    resultsEl.addEventListener("mousedown", (e) => {
      if (!e.isTrusted) return;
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
      if (!e.isTrusted) return;
      const row = e.target.closest(".nf-mru-row[data-nf-tab-id]");
      if (!row) return;
      e.preventDefault();
      const tabId = Number(row.getAttribute("data-nf-tab-id"));
      sendBackground({ type: "mruCommitTo", tabId });
      hideMru();
    });
  }

  const appliedVars = new WeakMap();
  function applyThemeDiff(el, theme, knobs) {
    if (!el) return;
    if (!Nixfox.cssVars) {
      Nixfox.applyTheme(el, theme, knobs);
      return;
    }
    const vars = Nixfox.cssVars(theme, knobs);
    let prev = appliedVars.get(el);
    if (!prev) {
      prev = Object.create(null);
      appliedVars.set(el, prev);
    }
    for (const key in prev) {
      if (!(key in vars)) {
        el.style.removeProperty(key);
        delete prev[key];
      }
    }
    for (const key in vars) {
      const value = vars[key];
      if (prev[key] === value && el.style.getPropertyValue(key) === String(value)) continue;
      el.style.setProperty(key, value);
      prev[key] = value;
    }
  }

  function applyTheme() {
    if (!rootEl) return;
    const p = current || window.__nixfoxCachedPayload || null;
    if (!p) {
      renderGlass();
      return;
    }
    const preview = pickerOpen && pickerPreviewTheme ? pickerPreviewTheme : null;
    const theme = preview || p.theme;
    const knobs = (p.state && p.state.knobs) || {};
    if (Nixfox.applyTheme && theme) {
      applyThemeDiff(rootEl, theme, knobs);
      // Keep :root in sync on every surface so website CRT/glass and
      // extension pages preview/restore the palette immediately.
      applyThemeDiff(document.documentElement, theme, knobs);
    }
    const themeName = preview
      ? preview.name
      : p.state
        ? p.state.theme
        : "";
    if (stateLabelEl) {
      const preset = p.state && p.state.knobs ? p.state.knobs.preset : "";
      stateLabelEl.textContent = themeName + (preset ? " · " + preset : "");
    }
    if (footerThemeEl) {
      footerThemeEl.textContent = "theme: " + themeName + (preview ? " (preview)" : "");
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

  let paletteBaseCache = null;
  function buildPaletteItems(data) {
    const q = paletteQuery.trim();
    if (
      !paletteBaseCache ||
      paletteBaseCache.data !== data ||
      paletteBaseCache.current !== current
    ) {
      paletteBaseCache = { data, current, items: buildPaletteBaseItems(data), norm: new WeakMap() };
    }
    const base = paletteBaseCache.items;
    return q ? buildPaletteQueryItems(q).concat(base) : base.slice();
  }

  function buildPaletteQueryItems(q) {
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
    return items;
  }

  function buildPaletteBaseItems(data) {
    const items = [];
    const terminalItems = [
      ["terminal-tab", "Open NIXFOX terminal tab", "embedded shell · PTY · tmux splits", ":terminal"],
      ["terminal-external", "Launch external terminal", "Terminal.app / default terminal", ":terminalapp"],
      ["terminal-ghostty", "Launch Ghostty window", "Ghostty on macOS/Linux", ":ghostty"],
      ["terminal-default", "Terminal: toggle default", "Ghostty (nvim) or in-browser, per nixfox.terminal", "Space t"],
      ["terminal-float", "Terminal: toggle float", "Centered in-browser terminal window", "Alt+x"],
      ["terminal-bottom", "Terminal: toggle bottom", "Terminal below the browser", "Alt+b"],
      ["terminal-side", "Terminal: toggle side", "Terminal beside the browser", "Alt+s"],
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
      ["ui-font-size", "UI font size… (" + (Number(knobs.ui_font_size) || 14) + "px slider)", "h / l"],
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
      action: id === "glass-panel" || id === "ui-font-size" ? { type: "glass-panel", focus: id === "ui-font-size" ? "font" : "" } : { type: "command", id },
    }));
    items.push(...commandItems);

    items.push({
      cat: "COMMANDS",
      title: "Passthrough: toggle for this site",
      subtitle: "saved per site · Shift+Esc toggles this page only (not saved)",
      badge: "KEYS",
      keyhint: "Shift+Esc",
      action: { type: "passthrough-toggle" },
      order: 5,
    });

    items.push({
      cat: "THEMES",
      title: "Colorscheme picker",
      subtitle: "GUI preview · every base16 + phosphor colorscheme",
      badge: "GUI",
      keyhint: "preview · Enter",
      action: { type: "colorscheme-picker" },
      order: -100,
      scoreSeed: 300,
    });

    items.push({
      cat: "COMMANDS",
      title: "Settings",
      subtitle: "customise NIXFOX and Firefox · float / side / bottom / tab",
      badge: "GUI",
      keyhint: ":settings · Space ,",
      action: { type: "command", id: "settings" },
      order: 5,
    });

    items.push({
      cat: "COMMANDS",
      title: "Extensions: manage",
      subtitle: "search addons.mozilla.org · install · remove · enable/disable",
      badge: "GUI",
      keyhint: ":ext",
      action: { type: "extensions-view" },
      order: 6,
    });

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
    const ql = q.toLowerCase();
    const all = buildPaletteItems(data);
    const groups = new Map();
    for (const item of all) {
      let score = null;
      if (!q) {
        score = item.order != null ? 1000 - item.order : 1;
      } else {
        let norm = paletteBaseCache && paletteBaseCache.norm.get(item);
        if (!norm) {
          norm = {
            title: String(item.title || "").toLowerCase(),
            all: [item.title, item.subtitle, item.badge, item.cat].map((t) => String(t || "").toLowerCase()).join("\u0000"),
          };
          if (paletteBaseCache) paletteBaseCache.norm.set(item, norm);
        }
        // Cheap reject: the query's characters must all appear in some field.
        // (subsequence match is per-field, so test with fuzzyScore only when
        // the first/last query chars exist in the combined string.)
        if (norm.all.indexOf(ql[0]) < 0 || norm.all.indexOf(ql[ql.length - 1]) < 0) continue;
        const candidates = [item.title, item.subtitle, item.badge, item.cat];
        let best = null;
        for (const text of candidates) {
          const s = Nixfox.fuzzyScore(q, text || "");
          if (s != null && (best == null || s > best)) best = s;
        }
        if (best == null) continue;
        score = best + (item.scoreSeed || 0);
        if (item.order != null) score += Math.max(0, 20 - item.order) * 0.5;
        if (norm.title.includes(ql)) score += 12;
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
    if (pickerOpen) closeColorschemePicker(true);
    if (extOpen) closeExtensions();
    paletteNotice = "";
    paletteOpen = true;
    paletteNormal = false;
    paletteSavedCaret = null;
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
    const fs = Math.max(11, Math.min(20, Math.round(Number(knobs.ui_font_size) || 14)));
    if (fontRangeEl) fontRangeEl.value = String(fs);
    if (fontValueEl) fontValueEl.textContent = fs + "px";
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
    if (pickerOpen) closeColorschemePicker(true);
    if (extOpen) closeExtensions();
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

  function commitUiFont(size, delayMs) {
    const p = current;
    if (!p || !p.state) return;
    const px = Math.max(11, Math.min(20, Math.round(Number(size) || 14)));
    current = Object.assign({}, p, {
      state: Object.assign({}, p.state, { knobs: Object.assign({}, p.state.knobs, { ui_font_size: px }) }),
    });
    applyTheme();
    renderGlass();
    clearTimeout(fontSaveTimer);
    fontSaveTimer = setTimeout(async () => {
      // Live preview already applied; a missing/old native host keeps the local value.
      await sendBackground({ type: "setUiFontSize", size: px });
    }, delayMs != null ? delayMs : 50);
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

  function updateModeTags() {
    if (!rootEl) return;
    const pt = rootEl.querySelector("[data-nf-mode-tag]");
    if (pt) {
      const m = paletteNormal ? "normal" : "insert";
      pt.textContent = m.toUpperCase();
      pt.setAttribute("data-mode", m);
    }
    const et = rootEl.querySelector("[data-nf-ext-mode-tag]");
    if (et) {
      const m = extInputEl && innerActive() === extInputEl ? "insert" : "normal";
      et.textContent = m.toUpperCase();
      et.setAttribute("data-mode", m);
      if (extEl) extEl.setAttribute("data-mode", m);
    }
    const ct = rootEl.querySelector("[data-nf-cs-mode-tag]");
    if (ct) {
      const m = pickerFilterEl && innerActive() === pickerFilterEl ? "insert" : "normal";
      ct.textContent = m.toUpperCase();
      ct.setAttribute("data-mode", m);
    }
  }

  function notifyPaletteMode() {
    updateModeTags();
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
    return innerActive() === paletteInput;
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
    if (e.metaKey) return; // Cmd is never ours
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
      (e.ctrlKey && !e.altKey && (key === "n" || key === "j"))
    ) {
      movePaletteSelection(1);
      return;
    }
    if (
      key === "k" ||
      key === "ArrowUp" ||
      (key === "Tab" && e.shiftKey) ||
      (e.ctrlKey && !e.altKey && (key === "p" || key === "k"))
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
    if (e.ctrlKey && !e.altKey && key === "u") {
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
    if (!e.isTrusted) return; // page-synthesized events never drive NIXFOX
    if (extOpen) {
      onExtWindowKeydown(e);
      return;
    }
    if (pickerOpen) {
      onPickerWindowKeydown(e);
      return;
    }
    if (!paletteOpen) return;
    if (paletteNormal) {
      handlePaletteNormalKey(e);
      return;
    }
    // Normally paletteInput receives keys directly. If a browser-command
    // focus race lets focus escape, keep the modal palette's input focused and
    // route the keystroke here instead of leaking it into the page.
    const target = evTarget(e);
    if (target === paletteInput) return;
    if (target && target.nodeType === 1 && inOverlay(target)) return;
    if (e.metaKey) return;
    if (e.key === "Escape") {
      consumePaletteEvent(e);
      closePalette();
      return;
    }
    consumePaletteEvent(e);
    focusPaletteInput(false);
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (e.ctrlKey && !e.altKey && e.key === "u") {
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
    if (!t || inOverlay(t)) return;
    setTimeout(() => {
      if (paletteOpen && !paletteNormal && innerActive() !== paletteInput) {
        focusPaletteInput(false);
      }
    }, 0);
  }

  function onInputKeydown(e) {
    if (!e.isTrusted) return; // page-synthesized events never drive NIXFOX
    if (!paletteOpen) return;
    const key = e.key;
    // Held-j chord (shared engine): jk -> palette NORMAL, nothing typed-then-deleted.
    if (paletteChord && paletteChord.handle(e, paletteInput)) return;
    if (key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closePalette();
      return;
    }
    if (e.metaKey) {
      // Cmd is never ours.
      e.stopPropagation();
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
    if (paletteRenderRaf) {
      cancelAnimationFrame(paletteRenderRaf);
      paletteRenderRaf = 0;
      renderPaletteResults();
    }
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
      if (action.focus === "font" && fontRangeEl) fontRangeEl.focus({ preventScroll: true });
      return;
    }
    if (action.type === "passthrough-toggle") {
      closePalette();
      if (window.NixfoxVim && window.NixfoxVim.togglePassthroughSite) {
        window.NixfoxVim.togglePassthroughSite();
      }
      return;
    }
    if (action.type === "colorscheme-picker") {
      closePalette();
      openColorschemePicker();
      return;
    }
    if (action.type === "extensions-view") {
      closePalette();
      openExtensions();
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
  // Colorscheme picker (separate live-preview GUI)
  // -----------------------------------------------------------------------

  function notifyThemePreview(theme) {
    try {
      window.dispatchEvent(
        new CustomEvent("nixfox-theme-preview", {
          detail: { theme: theme || null },
        })
      );
    } catch (_e) {}
  }

  function fallbackThemeList() {
    const themes = window.NIXFOX_THEMES || {};
    const order = Array.isArray(window.NIXFOX_THEME_ORDER)
      ? window.NIXFOX_THEME_ORDER
      : Object.keys(themes);
    const out = [];
    for (const name of order) {
      const theme = themes[name];
      if (theme && typeof theme === "object") {
        out.push(Object.assign({ name }, theme));
      }
    }
    if (!out.length) {
      for (const [name, theme] of Object.entries(themes)) {
        if (theme && typeof theme === "object") out.push(Object.assign({ name }, theme));
      }
    }
    return out;
  }

  function pickerKindOf(theme) {
    return theme && String(theme.name || "").startsWith("base16-") ? "BASE16" : "PHOSPHOR";
  }

  function pickerSwatchChip(color, label) {
    const safe = Nixfox.escapeHtml(color || "#000000");
    return (
      '<div class="nf-cs-swatch">' +
      '<span class="nf-cs-swatch-color" style="background:' + safe + ';"></span>' +
      '<span class="nf-cs-swatch-text">' +
      '<span class="nf-cs-swatch-key">' + Nixfox.escapeHtml(label) + "</span>" +
      '<span class="nf-cs-swatch-val">' + safe + "</span>" +
      "</span></div>"
    );
  }

  function renderPickerPreview(theme) {
    if (!pickerPreviewEl) return;
    if (!theme) {
      pickerPreviewEl.innerHTML = '<div class="nf-cs-empty">no matching colorscheme</div>';
      if (pickerCurrentEl) pickerCurrentEl.textContent = "no matches";
      if (pickerSourceEl) pickerSourceEl.textContent = "no matches";
      return;
    }
    const activeName = (current && current.state && current.state.theme) || "";
    const active = theme.name === activeName;
    const kind = pickerKindOf(theme);
    const swatches = [
      ["bg", "bg"],
      ["bg_alt", "bg alt"],
      ["fg", "fg"],
      ["fg_dim", "fg dim"],
      ["accent", "accent"],
      ["accent_alt", "accent alt"],
      ["warn", "warn"],
      ["error", "error"],
    ]
      .map(([key, label]) => pickerSwatchChip(theme[key], label))
      .join("");
    const bg = Nixfox.escapeHtml(theme.bg || "#000000");
    const fg = Nixfox.escapeHtml(theme.fg || "#ffffff");
    const fgBright = Nixfox.escapeHtml(theme.fg_bright || theme.fg || "#ffffff");
    const accent = Nixfox.escapeHtml(theme.accent || "#ffffff");
    const accentAlt = Nixfox.escapeHtml(theme.accent_alt || theme.accent || "#ffffff");
    const warn = Nixfox.escapeHtml(theme.warn || theme.accent || "#ffffff");
    const error = Nixfox.escapeHtml(theme.error || theme.accent || "#ffffff");
    const border = Nixfox.escapeHtml(theme.border || theme.bg_alt || "#000000");
    pickerPreviewEl.innerHTML =
      '<div class="nf-cs-preview-kicker">◈ LIVE PREVIEW</div>' +
      '<div class="nf-cs-preview-name">' + Nixfox.escapeHtml(theme.label || theme.name) + "</div>" +
      '<div class="nf-cs-preview-id">' + Nixfox.escapeHtml(theme.name) + "</div>" +
      '<div class="nf-cs-preview-kind">' + kind + " · " + (active ? "currently active" : "Enter to apply") + "</div>" +
      '<div class="nf-cs-preview-swatches">' + swatches + "</div>" +
      '<div class="nf-cs-mock" style="background:' + bg + ' !important;color:' + fg + ' !important;border-color:' + border + ' !important;">' +
      '<div class="nf-cs-mock-bar" style="background:' + accent + ' !important;color:' + bg + ' !important;">NORMAL  ' +
      Nixfox.escapeHtml(String(theme.name || "").slice(0, 26)) + "</div>" +
      '<div class="nf-cs-mock-body">' +
      '<span style="color:' + accent + ' !important;">fn</span> ' +
      '<span style="color:' + accentAlt + ' !important;">nixfox</span>() {<br/>' +
      '&nbsp;&nbsp;<span style="color:' + warn + ' !important;">// colorscheme preview</span><br/>' +
      '&nbsp;&nbsp;<span style="color:' + error + ' !important;">error</span> · ' +
      '<span style="color:' + fgBright + ' !important;">ready</span><br/>' +
      "}</div></div>";
    if (pickerCurrentEl) {
      pickerCurrentEl.textContent = "preview: " + theme.name + (active ? " · active" : "");
    }
    if (pickerSourceEl) {
      pickerSourceEl.textContent = kind + (active ? " · active" : " · preview");
    }
  }

  function pickerCardHtml(theme, index, activeName) {
    const active = activeName && theme.name === activeName;
    const swatches = ["bg", "fg", "accent", "accent_alt", "warn", "error"]
      .map((key) => '<i style="background:' + Nixfox.escapeHtml(theme[key] || "#000000") + ';"></i>')
      .join("");
    const bg = Nixfox.escapeHtml(theme.bg || "#000000");
    const fg = Nixfox.escapeHtml(theme.fg || "#ffffff");
    const border = Nixfox.escapeHtml(theme.border || theme.bg_alt || bg);
    return (
      '<div class="nf-cs-card' + (index === pickerSelected ? " nf-cs-selected" : "") +
      '" role="option" aria-selected="' + (index === pickerSelected ? "true" : "false") +
      '" data-nf-cs-index="' + index + '" data-nf-theme-name="' + Nixfox.escapeHtml(theme.name || "") +
      '" style="background:' + bg + ' !important;color:' + fg + ' !important;border-color:' + border + ' !important;">' +
      '<div class="nf-cs-card-top"><span class="nf-cs-swatches">' + swatches + "</span>" +
      (active ? '<span class="nf-cs-card-badge">active</span>' : "") +
      "</div>" +
      '<div class="nf-cs-card-label">' + Nixfox.escapeHtml(theme.label || theme.name) + "</div>" +
      '<div class="nf-cs-card-name">' + Nixfox.escapeHtml(theme.name) + "</div>" +
      "</div>"
    );
  }

  function updatePickerSelection(scrollToSelected) {
    if (!pickerListEl) return;
    const prev = pickerListEl.querySelectorAll(".nf-cs-card.nf-cs-selected");
    for (const card of prev) {
      if (Number(card.getAttribute("data-nf-cs-index")) === pickerSelected) continue;
      card.classList.remove("nf-cs-selected");
      card.setAttribute("aria-selected", "false");
    }
    const card = pickerListEl.querySelector(
      '.nf-cs-card[data-nf-cs-index="' + pickerSelected + '"]'
    );
    if (!card) return;
    card.classList.add("nf-cs-selected");
    card.setAttribute("aria-selected", "true");
    if (scrollToSelected && card.scrollIntoView) {
      try {
        card.scrollIntoView({ block: "nearest", inline: "nearest" });
      } catch (_e) {}
    }
  }

  function renderPickerListDom() {
    if (!pickerListEl) return;
    const activeName = (current && current.state && current.state.theme) || "";
    if (pickerCountEl) {
      pickerCountEl.textContent =
        pickerFiltered.length + " / " + pickerThemes.length + " themes";
    }
    if (!pickerFiltered.length) {
      pickerListEl.innerHTML =
        '<div class="nf-cs-empty">no colorschemes match “' +
        Nixfox.escapeHtml(pickerFilter) +
        "”</div>";
      return;
    }
    pickerListEl.innerHTML = pickerFiltered
      .map((theme, idx) => pickerCardHtml(theme, idx, activeName))
      .join("");
  }

  function filterPickerThemes() {
    const tokens = pickerFilter
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!tokens.length) return pickerThemes.slice();
    return pickerThemes.filter((theme) => {
      const hay = ((theme.name || "") + " " + (theme.label || "")).toLowerCase();
      return tokens.every((token) => hay.includes(token));
    });
  }

  function refreshPickerForFilter() {
    if (!pickerOpen) return;
    const prevName =
      pickerFiltered[pickerSelected] && pickerFiltered[pickerSelected].name;
    pickerFiltered = filterPickerThemes();
    let next = prevName
      ? pickerFiltered.findIndex((theme) => theme.name === prevName)
      : -1;
    if (next < 0) {
      const activeName = (current && current.state && current.state.theme) || "";
      next = pickerFiltered.findIndex((theme) => theme.name === activeName);
    }
    if (next < 0) next = 0;
    pickerSelected = Math.max(0, next);
    renderPickerListDom();
    updatePickerSelection(true);
    if (pickerFiltered.length) {
      applyPickerPreview(pickerFiltered[pickerSelected]);
    } else {
      renderPickerPreview(null);
    }
  }

  function selectPickerIndex(index, opts) {
    if (!pickerFiltered.length) return;
    const n = pickerFiltered.length;
    const options = opts || {};
    pickerSelected = (((Number(index) || 0) % n) + n) % n;
    updatePickerSelection(options.scroll !== false);
    const theme = pickerFiltered[pickerSelected];
    if (theme) applyPickerPreview(theme);
  }

  function sendChromePreview(theme) {
    if (!theme) {
      sendBackground({ type: "previewTheme", clear: true });
      return;
    }
    pickerLastPreviewSent = Date.now();
    sendBackground({ type: "previewTheme", theme: theme.name });
  }

  function scheduleChromePreview() {
    if (pickerChromeTimer) clearTimeout(pickerChromeTimer);
    pickerChromeTimer = setTimeout(() => {
      pickerChromeTimer = 0;
      if (!pickerOpen || !pickerPreviewTheme) return;
      sendChromePreview(pickerPreviewTheme);
    }, 35);
  }

  function stopPickerChromePreview(clear) {
    if (pickerChromeTimer) {
      clearTimeout(pickerChromeTimer);
      pickerChromeTimer = 0;
    }
    if (pickerHeartbeat) {
      clearInterval(pickerHeartbeat);
      pickerHeartbeat = 0;
    }
    if (clear) sendChromePreview(null);
  }

  function startPickerHeartbeat() {
    if (pickerHeartbeat) clearInterval(pickerHeartbeat);
    pickerHeartbeat = setInterval(() => {
      // Only keep-alive when nothing was sent recently (idle picker).
      if (pickerOpen && pickerPreviewTheme && Date.now() - pickerLastPreviewSent > 3000) {
        pickerLastPreviewSent = Date.now();
        sendBackground({ type: "previewTheme", theme: pickerPreviewTheme.name });
      }
    }, 1500);
  }

  function applyPickerPreview(theme) {
    if (!theme) return;
    pickerPreviewTheme = theme;
    if (pickerApplyRaf) return;
    pickerApplyRaf = requestAnimationFrame(() => {
      pickerApplyRaf = 0;
      const t = pickerPreviewTheme;
      if (!t) return;
      renderPickerPreview(t);
      applyTheme();
      notifyThemePreview(t);
      notifyPaletteMode();
    });
    scheduleChromePreview();
  }

  function focusPickerRoot() {
    if (!pickerEl) return;
    try {
      pickerEl.focus({ preventScroll: true });
    } catch (_e) {
      try {
        pickerEl.focus();
      } catch (_e2) {}
    }
  }

  function focusPickerFilter() {
    if (!pickerFilterEl) return;
    try {
      pickerFilterEl.focus({ preventScroll: true });
      pickerFilterEl.select();
    } catch (_e) {
      try {
        pickerFilterEl.focus();
      } catch (_e2) {}
    }
    notifyPaletteMode();
  }

  function openColorschemePicker() {
    ensureRoot();
    if (glassOpen) closeGlass();
    if (mruState) hideMru();
    if (paletteOpen) closePalette();
    if (extOpen) closeExtensions();
    if (!pickerEl) return;
    const data = paletteData && Array.isArray(paletteData.themes) && paletteData.themes.length
      ? paletteData.themes
      : fallbackThemeList();
    pickerThemes = data
      .filter((theme) => theme && typeof theme === "object" && theme.name)
      .map((theme) => Object.assign({}, theme));
    if (!pickerThemes.length) return;
    pickerFilter = "";
    pickerNotice = "";
    pickerCommitting = false;
    if (pickerFilterEl) pickerFilterEl.value = "";
    const activeName =
      (current && current.state && current.state.theme) ||
      (window.__nixfoxCachedPayload && window.__nixfoxCachedPayload.state &&
        window.__nixfoxCachedPayload.state.theme) ||
      "";
    let idx = pickerThemes.findIndex((theme) => theme.name === activeName);
    if (idx < 0) idx = 0;
    pickerSelected = idx;
    pickerFiltered = pickerThemes.slice();
    pickerOpen = true;
    backdropEl.classList.remove("nf-hidden");
    paletteEl.classList.add("nf-hidden");
    glassPanelEl.classList.add("nf-hidden");
    mruEl.classList.add("nf-hidden");
    pickerEl.classList.remove("nf-hidden");
    renderPickerListDom();
    updatePickerSelection(true);
    applyPickerPreview(pickerThemes[pickerSelected]);
    focusPickerFilter();
    startPickerHeartbeat();
    notifyPaletteMode();
  }

  function finishColorschemePicker() {
    pickerOpen = false;
    pickerPreviewTheme = null;
    pickerFilter = "";
    pickerCommitting = false;
    if (pickerFilterEl) {
      try {
        pickerFilterEl.blur();
      } catch (_e) {}
      pickerFilterEl.value = "";
    }
    if (pickerEl) pickerEl.classList.add("nf-hidden");
    stopPickerChromePreview(true);
    if (backdropEl && !paletteOpen && !glassOpen && !mruState) {
      backdropEl.classList.add("nf-hidden");
    }
    if (rootEl && !paletteOpen && !glassOpen && !mruState) {
      rootEl.style.pointerEvents = "none";
    }
  }

  function closeColorschemePicker(cancel) {
    if (!pickerOpen) return;
    finishColorschemePicker();
    applyTheme();
    notifyThemePreview(null);
    notifyPaletteMode();
    try {
      window.dispatchEvent(new CustomEvent("nixfox-overlay-closed"));
    } catch (_e) {}
  }

  async function commitPickerSelection() {
    if (!pickerOpen || pickerCommitting || !pickerFiltered.length) return;
    const theme = pickerFiltered[pickerSelected];
    if (!theme) return;
    pickerCommitting = true;
    let res = null;
    try {
      res = await sendBackground({
        type: "runPaletteAction",
        action: { type: "set-theme", theme: theme.name },
      });
    } catch (_e) {
      res = { ok: false, error: String(_e) };
    }
    if (!pickerOpen) return;
    if (!res || !res.ok) {
      pickerCommitting = false;
      pickerNotice = (res && res.error) || "theme switch failed";
      if (pickerCurrentEl) pickerCurrentEl.textContent = "choose failed: " + pickerNotice;
      return;
    }
    current = Object.assign({}, current || {}, res, { ok: true });
    finishColorschemePicker();
    applyTheme();
    notifyThemePreview(null);
    notifyPaletteMode();
    try {
      window.dispatchEvent(new CustomEvent("nixfox-overlay-closed"));
    } catch (_e) {}
  }

  function pickerCardIndexFromEvent(e) {
    const target = e.target;
    if (!target || !target.closest) return -1;
    const card = target.closest(".nf-cs-card[data-nf-cs-index]");
    if (!card || !pickerListEl || !pickerListEl.contains(card)) return -1;
    const idx = Number(card.getAttribute("data-nf-cs-index"));
    return Number.isFinite(idx) ? idx : -1;
  }

  function onPickerListHover(e) {
    if (!pickerOpen || pickerCommitting) return;
    const idx = pickerCardIndexFromEvent(e);
    if (idx >= 0 && idx !== pickerSelected) {
      selectPickerIndex(idx, { scroll: false });
    }
  }

  function onPickerListMouseDown(e) {
    if (!e.isTrusted) return; // page-synthesized events never drive NIXFOX
    if (!pickerOpen || pickerCommitting) return;
    const idx = pickerCardIndexFromEvent(e);
    if (idx < 0) return;
    e.preventDefault();
    e.stopPropagation();
    selectPickerIndex(idx, { scroll: false });
    focusPickerRoot();
  }

  function onPickerListDblClick(e) {
    if (!e.isTrusted) return;
    if (!pickerOpen || pickerCommitting) return;
    const idx = pickerCardIndexFromEvent(e);
    if (idx < 0) return;
    e.preventDefault();
    selectPickerIndex(idx, { scroll: false });
    commitPickerSelection();
  }

  function onPickerWindowKeydown(e) {
    // Any key (Cmd, commit...) writes a held j/k first.
    if (pickerChord && evTarget(e) === pickerFilterEl && !pickerCommitting) {
      if (pickerChord.handle(e, pickerFilterEl)) return;
    } else if (pickerChord) {
      pickerChord.flush();
    }
    if (e.metaKey) return; // Cmd is never ours
    if (pickerCommitting) {
      consumePaletteEvent(e);
      return;
    }
    const target = evTarget(e);
    if (target === pickerFilterEl) {
      if (e.key === "Escape") {
        consumePaletteEvent(e);
        closeColorschemePicker(true);
        return;
      }
      if (e.key === "Enter") {
        consumePaletteEvent(e);
        commitPickerSelection();
        return;
      }
      if (e.key === "Tab") {
        consumePaletteEvent(e);
        focusPickerRoot();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "PageDown" || e.key === "PageUp") {
        consumePaletteEvent(e);
        const delta =
          e.key === "ArrowDown"
            ? 1
            : e.key === "ArrowUp"
              ? -1
              : e.key === "PageDown"
                ? 8
                : -8;
        selectPickerIndex(pickerSelected + delta, { scroll: true });
        return;
      }
      // Let normal typing/backspace edit the filter input; vim/terminal
      // global handlers already ignore events from inside the overlay.
      return;
    }
    consumePaletteEvent(e);
    const key = e.key;
    if (key === "Escape") {
      closeColorschemePicker(true);
      return;
    }
    if (key === "Enter") {
      commitPickerSelection();
      return;
    }
    if (
      key === "j" ||
      key === "ArrowDown" ||
      (key === "Tab" && !e.shiftKey)
    ) {
      selectPickerIndex(pickerSelected + 1, { scroll: true });
      return;
    }
    if (
      key === "k" ||
      key === "ArrowUp" ||
      (key === "Tab" && e.shiftKey)
    ) {
      selectPickerIndex(pickerSelected - 1, { scroll: true });
      return;
    }
    if (key === "PageDown") {
      selectPickerIndex(pickerSelected + 8, { scroll: true });
      return;
    }
    if (key === "PageUp") {
      selectPickerIndex(pickerSelected - 8, { scroll: true });
      return;
    }
    if (key === "Home" || (key === "g" && !e.shiftKey)) {
      selectPickerIndex(0, { scroll: true });
      return;
    }
    if (key === "End" || key === "G" || (key === "g" && e.shiftKey)) {
      selectPickerIndex(pickerFiltered.length ? pickerFiltered.length - 1 : 0, { scroll: true });
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (key === "/" || key === "i" || key === "f")) {
      consumePaletteEvent(e);
      focusPickerFilter();
      return;
    }
  }

  function onPickerFocusIn(e) {
    if (!pickerOpen) return;
    const t = e.target;
    if (!t || inOverlay(t)) return;
    setTimeout(() => {
      if (pickerOpen && !(rootEl && inOverlay(document.activeElement))) {
        focusPickerRoot();
      }
    }, 0);
  }

  // -----------------------------------------------------------------------
  // Extension manager (AMO search / install / remove / toggle)
  // -----------------------------------------------------------------------

  const EXT_MAX_ROWS = 200;
  const EXT_RECORDED = "recorded in ~/dotfiles/firefox/extensions.json — commit & home-manager switch to make it permanent";
  const extChord = Modes ? Modes.createChord({ onJK: () => focusExtRoot() }) : null;
  const extDetailCache = new Map();
  const extReviewCache = new Map();
  let extOpen = false;
  let extTab = "installed";
  let extInstalledList = [];
  let extResults = [];
  let extFilter = "";
  let extQuery = "";
  let extSelected = 0;
  let extStatus = "";
  let extNotice = "";
  let extConfirm = null;
  let extBusy = false;
  let extHelp = false;
  let extDdAt = 0;
  let extRaf = 0;
  let extSearchTimer = 0;
  let extDetailTimer = 0;
  let extSearchSeq = 0;
  let extDotPath = "";

  function extStars(score) {
    const n = Math.max(0, Math.min(5, Math.round(Number(score) || 0)));
    return "★".repeat(n) + "☆".repeat(5 - n);
  }

  function extBar(score) {
    const n = Math.max(0, Math.min(10, Math.round((Number(score) || 0) * 2)));
    return "[" + "█".repeat(n) + "░".repeat(10 - n) + "]";
  }

  function extFmtUsers(n) {
    n = Number(n) || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
    return String(n);
  }

  function extItems() {
    if (extTab === "installed") {
      const q = extFilter.trim().toLowerCase();
      if (!q) return extInstalledList;
      return extInstalledList.filter((a) => (a.name + " " + a.id).toLowerCase().indexOf(q) >= 0);
    }
    return extResults;
  }

  function extCurrent() {
    return extItems()[extSelected] || null;
  }

  function extInstalledFor(item) {
    if (!item) return null;
    if (item.inDotfiles !== undefined) return item;
    const key = item.guid || "";
    return extInstalledList.find((a) => a.id === key) || null;
  }

  function extKeyOf(item) {
    return extTab === "installed" ? item.id : item.slug || item.guid;
  }

  function extSetNotice(text) {
    extNotice = text || "";
    scheduleExtRender();
  }

  function scheduleExtRender() {
    if (extRaf || !extOpen) return;
    extRaf = requestAnimationFrame(() => {
      extRaf = 0;
      renderExt();
    });
  }

  function renderExt() {
    if (!extOpen || !extEl) return;
    const items = extItems();
    if (extSelected >= items.length) extSelected = Math.max(0, items.length - 1);
    extEl.setAttribute("data-tab", extTab);
    extEl.querySelectorAll("[data-nf-ext-tab]").forEach((t) => {
      t.classList.toggle("nf-ext-tab-on", t.getAttribute("data-nf-ext-tab") === extTab);
    });
    if (extCountEl) {
      extCountEl.textContent = extTab === "installed"
        ? items.length + " / " + extInstalledList.length + " installed"
        : extResults.length + " results";
    }
    extInputEl.placeholder = extTab === "installed" ? "filter installed" : "search addons.mozilla.org";
    // Windowed rendering: never more than EXT_MAX_ROWS rows, kept around the selection.
    let from = 0;
    if (items.length > EXT_MAX_ROWS) from = Math.max(0, Math.min(items.length - EXT_MAX_ROWS, extSelected - (EXT_MAX_ROWS >> 1)));
    const slice = items.slice(from, from + EXT_MAX_ROWS);
    if (!items.length) {
      extListEl.innerHTML = '<div class="nf-cs-empty">' + Nixfox.escapeHtml(
        extStatus || (extTab === "installed" ? "no installed extensions" : (extQuery ? "no results" : "type to search addons.mozilla.org"))
      ) + "</div>";
    } else {
      extListEl.innerHTML = slice.map((a, i) => {
        const idx = from + i;
        const sel = idx === extSelected ? " nf-ext-selected" : "";
        let top;
        let sub;
        let off = "";
        if (extTab === "installed") {
          top = "v" + (a.version || "?") + " · " + (a.enabled ? "on" : "off");
          sub = a.inDotfiles ? "● in dotfiles" : "○ not in dotfiles";
          if (!a.enabled) off = " nf-ext-off";
        } else {
          top = "★" + (Number(a.rating) || 0).toFixed(1) + " · " + extFmtUsers(a.users) + " users";
          sub = (extInstalledFor(a) ? "✓ installed · " : "") + (a.summary || "");
        }
        return '<div class="nf-ext-row' + sel + off + '" role="option" data-nf-ext-index="' + idx + '">' +
          '<div class="nf-ext-row-top"><b>' + Nixfox.escapeHtml(a.name || a.id || a.slug) + "</b><span>" +
          Nixfox.escapeHtml(top) + '</span></div><div class="nf-ext-row-sub">' + Nixfox.escapeHtml(sub) + "</div></div>";
      }).join("");
      const row = extListEl.querySelector(".nf-ext-selected");
      if (row && row.scrollIntoView) row.scrollIntoView({ block: "nearest" });
    }
    renderExtDetail();
    if (extMsgEl) {
      extMsgEl.classList.toggle("nf-ext-confirm", !!extConfirm);
      extMsgEl.textContent = extConfirm
        ? extConfirm.kind + " " + extConfirm.name + "? y/n"
        : extNotice || (extBusy ? "working…" : "");
    }
    updateModeTags();
  }

  function extHelpHtml() {
    return '<div class="nf-ext-name">help</div><div class="nf-ext-dim">' + [
      "Tab / [ ]  installed ⇄ search",
      "j k  ↑ ↓  move · g G  first/last",
      "Enter / i  install the selected search result (y/n)",
      "dd  remove the selected add-on (y/n)",
      "e  enable / disable · r  reload · o  open AMO page",
      "/  focus the input · jk or Tab leaves it · Esc  close",
      "Installs and removals are recorded in ~/dotfiles/firefox/extensions.json.",
    ].map((l) => Nixfox.escapeHtml(l)).join("<br/>") + "</div>";
  }

  function renderExtDetail() {
    if (!extDetailEl) return;
    if (extHelp) {
      extDetailEl.innerHTML = extHelpHtml();
      return;
    }
    const item = extCurrent();
    if (!item) {
      extDetailEl.innerHTML = '<div class="nf-ext-dim">' + Nixfox.escapeHtml(extStatus || "nothing selected") + "</div>";
      return;
    }
    const key = extKeyOf(item);
    const fetched = extDetailCache.get(key) || null;
    const d = Object.assign({}, item, fetched || {});
    const inst = extInstalledFor(item);
    const lines = [];
    lines.push('<div class="nf-ext-name">' + Nixfox.escapeHtml(d.name || d.id) + "</div>");
    lines.push('<div class="nf-ext-dim">' + (d.author ? "by " + Nixfox.escapeHtml(d.author) + " · " : "") +
      "v" + Nixfox.escapeHtml(d.version || "?") + "</div>");
    if (fetched || extTab === "search") {
      lines.push('<div><span class="nf-ext-stars">' + extStars(d.rating) + '</span> <span class="nf-ext-bar">' +
        extBar(d.rating) + "</span> " + (Number(d.rating) || 0).toFixed(1) + " (" + (Number(d.ratingCount) || 0) +
        ") · " + extFmtUsers(d.users) + " users</div>");
    }
    if (inst) {
      lines.push("<div>" + (inst.enabled ? "enabled" : "disabled") + " · " +
        (inst.inDotfiles ? "● in dotfiles" : "○ not in dotfiles") + "</div>");
    }
    const summary = d.summary || d.description || "";
    if (summary) lines.push('<div style="margin-top:8px">' + Nixfox.escapeHtml(summary) + "</div>");
    const perms = d.permissions || [];
    lines.push('<div class="nf-ext-kick">permissions</div><div>' +
      (perms.length ? Nixfox.escapeHtml(perms.slice(0, 14).join(", ") + (perms.length > 14 ? " … +" + (perms.length - 14) : "")) : "none declared") + "</div>");
    const revs = extReviewCache.get(key);
    lines.push('<div class="nf-ext-kick">reviews</div>');
    if (!revs) {
      lines.push('<div class="nf-ext-dim">' + (extTab === "installed" && !fetched ? "not on AMO or loading…" : "loading…") + "</div>");
    } else if (!revs.length) {
      lines.push('<div class="nf-ext-dim">no reviews</div>');
    } else {
      revs.slice(0, 5).forEach((r) => {
        const body = (r.title ? r.title + " — " : "") + r.body;
        lines.push('<div class="nf-ext-review"><span class="nf-ext-stars">' + extStars(r.score) + "</span> " +
          '<span class="nf-ext-dim">' + Nixfox.escapeHtml(r.user) + "</span> " +
          Nixfox.escapeHtml(body.length > 220 ? body.slice(0, 219) + "…" : body) + "</div>");
      });
    }
    extDetailEl.innerHTML = lines.join("");
  }

  function scheduleExtDetail() {
    if (extDetailTimer) clearTimeout(extDetailTimer);
    extDetailTimer = setTimeout(async () => {
      extDetailTimer = 0;
      const item = extCurrent();
      if (!extOpen || !item) return;
      const key = extKeyOf(item);
      if (extDetailCache.has(key) && extReviewCache.has(key)) return;
      if (!extDetailCache.has(key)) {
        const res = await sendBackground({ type: "extDetail", slug: key });
        if (res && res.ok && res.addon) extDetailCache.set(key, res.addon);
        else extDetailCache.set(key, { _missing: true });
        scheduleExtRender();
      }
      const found = extDetailCache.get(key);
      if (!extReviewCache.has(key)) {
        if (found && !found._missing) {
          const rev = await sendBackground({ type: "extReviews", id: found.guid || found.slug || key });
          extReviewCache.set(key, rev && rev.ok ? rev.reviews || [] : []);
        } else {
          extReviewCache.set(key, []);
        }
        scheduleExtRender();
      }
    }, 120);
  }

  function selectExt(index, scroll) {
    const n = extItems().length;
    if (!n) return;
    extSelected = (((Number(index) || 0) % n) + n) % n;
    extHelp = false;
    scheduleExtRender();
    scheduleExtDetail();
  }

  async function extLoadInstalled() {
    const res = await sendBackground({ type: "extInstalled" });
    if (!extOpen) return;
    if (res && res.ok) {
      extInstalledList = res.extensions || [];
      extDotPath = res.dotfilesPath || "";
      if (res.dotfilesError && !extNotice) extNotice = "dotfiles: " + res.dotfilesError;
      if (extTab === "installed") extStatus = "";
    } else {
      extStatus = (res && res.error) || "could not list extensions";
    }
    scheduleExtRender();
    scheduleExtDetail();
  }

  async function extRunSearch() {
    if (extSearchTimer) {
      clearTimeout(extSearchTimer);
      extSearchTimer = 0;
    }
    const q = extQuery.trim();
    const seq = ++extSearchSeq;
    if (!q) {
      extResults = [];
      extStatus = "";
      scheduleExtRender();
      return;
    }
    extStatus = "searching…";
    scheduleExtRender();
    const res = await sendBackground({ type: "extSearch", q });
    if (!extOpen || seq !== extSearchSeq) return;
    if (res && res.ok) {
      extResults = res.results || [];
      extStatus = extResults.length ? "" : "no results for “" + q + "”";
      extSelected = 0;
    } else {
      extResults = [];
      extStatus = "search failed: " + ((res && res.error) || "unknown");
    }
    scheduleExtRender();
    scheduleExtDetail();
  }

  function onExtInput() {
    if (!extOpen) return;
    if (extTab === "installed") {
      extFilter = extInputEl.value;
      extSelected = 0;
      scheduleExtRender();
      scheduleExtDetail();
      return;
    }
    extQuery = extInputEl.value;
    if (extSearchTimer) clearTimeout(extSearchTimer);
    extSearchTimer = setTimeout(extRunSearch, 250);
  }

  function setExtTab(tab) {
    if (tab !== "installed" && tab !== "search") return;
    if (tab === extTab) return;
    if (extTab === "installed") extFilter = extInputEl.value;
    else extQuery = extInputEl.value;
    extTab = tab;
    extInputEl.value = tab === "installed" ? extFilter : extQuery;
    extSelected = 0;
    extHelp = false;
    extConfirm = null;
    scheduleExtRender();
    scheduleExtDetail();
  }

  function focusExtRoot() {
    if (!extEl) return;
    try {
      extEl.focus({ preventScroll: true });
    } catch (_e) {
      extEl.focus();
    }
    notifyPaletteMode();
    updateModeTags();
  }

  function focusExtInput() {
    if (!extInputEl) return;
    try {
      extInputEl.focus({ preventScroll: true });
      extInputEl.select();
    } catch (_e) {
      extInputEl.focus();
    }
    notifyPaletteMode();
    updateModeTags();
  }

  function openExtensions() {
    ensureRoot();
    if (glassOpen) closeGlass();
    if (mruState) hideMru();
    if (paletteOpen) closePalette();
    if (pickerOpen) closeColorschemePicker(true);
    if (!extEl) return;
    extOpen = true;
    extTab = "installed";
    extFilter = "";
    extQuery = "";
    extResults = [];
    extSelected = 0;
    extStatus = "loading…";
    extNotice = "";
    extConfirm = null;
    extBusy = false;
    extHelp = false;
    extInputEl.value = "";
    backdropEl.classList.remove("nf-hidden");
    paletteEl.classList.add("nf-hidden");
    glassPanelEl.classList.add("nf-hidden");
    mruEl.classList.add("nf-hidden");
    if (pickerEl) pickerEl.classList.add("nf-hidden");
    extEl.classList.remove("nf-hidden");
    if (rootEl) rootEl.style.pointerEvents = "";
    renderExt();
    focusExtInput();
    extLoadInstalled();
    notifyPaletteMode();
  }

  function closeExtensions() {
    if (!extOpen) return;
    extOpen = false;
    extConfirm = null;
    if (extSearchTimer) clearTimeout(extSearchTimer);
    if (extDetailTimer) clearTimeout(extDetailTimer);
    extSearchTimer = extDetailTimer = 0;
    extSearchSeq++;
    if (extInputEl) {
      try { extInputEl.blur(); } catch (_e) {}
    }
    if (extEl) extEl.classList.add("nf-hidden");
    if (backdropEl && !paletteOpen && !glassOpen && !mruState && !pickerOpen) backdropEl.classList.add("nf-hidden");
    if (rootEl && !paletteOpen && !glassOpen && !mruState && !pickerOpen) rootEl.style.pointerEvents = "none";
    notifyPaletteMode();
    try {
      window.dispatchEvent(new CustomEvent("nixfox-overlay-closed"));
    } catch (_e) {}
  }

  function extAfterChange(res, verb, name) {
    if (!res || !res.ok) return "failed: " + ((res && res.error) || "unknown error");
    if (res.recorded === false) return verb + " " + name + " — NOT recorded in dotfiles: " + res.recordError;
    return verb + " " + name + " — " + EXT_RECORDED;
  }

  async function extDoInstall(item) {
    extBusy = true;
    extSetNotice("installing " + item.name + "…");
    const res = await sendBackground({ type: "extInstall", slug: item.slug });
    extBusy = false;
    if (!extOpen) return;
    extSetNotice(extAfterChange(res, "installed", item.name));
    await extLoadInstalled();
  }

  async function extDoRemove(inst) {
    extBusy = true;
    extSetNotice("removing " + inst.name + "…");
    const res = await sendBackground({ type: "extRemove", id: inst.id });
    extBusy = false;
    if (!extOpen) return;
    extSetNotice(extAfterChange(res, "removed", inst.name));
    await extLoadInstalled();
  }

  async function extDoToggle(inst) {
    const res = await sendBackground({ type: "extToggle", id: inst.id, enabled: !inst.enabled });
    if (!extOpen) return;
    if (res && res.ok) {
      inst.enabled = !inst.enabled;
      extSetNotice((inst.enabled ? "enabled " : "disabled ") + inst.name);
    } else {
      extSetNotice("toggle failed: " + ((res && res.error) || "unknown"));
    }
  }

  function extAskInstall() {
    const item = extCurrent();
    if (!item) return;
    if (extTab !== "search") {
      extSetNotice("already installed (Tab → search to find more)");
      return;
    }
    if (extInstalledFor(item)) {
      extSetNotice(item.name + " is already installed");
      return;
    }
    extConfirm = { kind: "install", name: item.name, item };
    scheduleExtRender();
  }

  function extAskRemove() {
    const item = extCurrent();
    const inst = extInstalledFor(item);
    if (!inst) {
      extSetNotice("not installed");
      return;
    }
    extConfirm = { kind: "remove", name: inst.name, item: inst };
    scheduleExtRender();
  }

  function extRunConfirm() {
    const c = extConfirm;
    extConfirm = null;
    if (!c) return;
    if (c.kind === "install") extDoInstall(c.item);
    else extDoRemove(c.item);
  }

  function onExtListMouseDown(e) {
    if (!e.isTrusted) return; // page-synthesized events never drive NIXFOX
    const row = e.target && e.target.closest && e.target.closest("[data-nf-ext-index]");
    if (!row) return;
    e.preventDefault();
    e.stopPropagation();
    selectExt(Number(row.getAttribute("data-nf-ext-index")));
    focusExtRoot();
  }

  function onExtWindowKeydown(e) {
    if (extChord && evTarget(e) === extInputEl && !extBusy) {
      if (extChord.handle(e, extInputEl)) return;
    } else if (extChord) {
      extChord.flush();
    }
    if (e.metaKey) return;
    const key = e.key;
    if (extConfirm) {
      consumePaletteEvent(e);
      if (key === "y" || key === "Y" || key === "Enter") extRunConfirm();
      else if (key === "n" || key === "N" || key === "Escape") {
        extConfirm = null;
        scheduleExtRender();
      }
      return;
    }
    if (evTarget(e) === extInputEl) {
      if (key === "Escape") {
        consumePaletteEvent(e);
        closeExtensions();
        return;
      }
      if (key === "Enter") {
        consumePaletteEvent(e);
        if (extTab === "search") extRunSearch();
        focusExtRoot();
        return;
      }
      if (key === "Tab") {
        consumePaletteEvent(e);
        setExtTab(extTab === "installed" ? "search" : "installed");
        return;
      }
      if (key === "ArrowDown" || key === "ArrowUp") {
        consumePaletteEvent(e);
        selectExt(extSelected + (key === "ArrowDown" ? 1 : -1));
        return;
      }
      return;
    }
    consumePaletteEvent(e);
    if (key !== "d") extDdAt = 0;
    if (key === "Escape") {
      closeExtensions();
      return;
    }
    if (extBusy) return;
    const plain = !e.ctrlKey && !e.altKey;
    if (key === "j" || key === "ArrowDown") return selectExt(extSelected + 1);
    if (key === "k" || key === "ArrowUp") return selectExt(extSelected - 1);
    if (key === "PageDown") return selectExt(extSelected + 8);
    if (key === "PageUp") return selectExt(extSelected - 8);
    if (key === "Home" || (key === "g" && !e.shiftKey)) return selectExt(0);
    if (key === "End" || key === "G") return selectExt(extItems().length - 1);
    if (key === "Tab" || key === "[" || key === "]") {
      setExtTab(extTab === "installed" ? "search" : "installed");
      return;
    }
    if (!plain) return;
    if (key === "/" || key === "f") {
      focusExtInput();
      return;
    }
    if (key === "Enter" || key === "i") {
      extAskInstall();
      return;
    }
    if (key === "d") {
      const now = Date.now();
      if (extDdAt && now - extDdAt < 700) {
        extDdAt = 0;
        extAskRemove();
      } else {
        extDdAt = now;
      }
      return;
    }
    if (key === "e") {
      const inst = extInstalledFor(extCurrent());
      if (inst) extDoToggle(inst);
      else extSetNotice("not installed");
      return;
    }
    if (key === "r") {
      extDetailCache.clear();
      extReviewCache.clear();
      extNotice = "";
      extLoadInstalled();
      if (extTab === "search") extRunSearch();
      return;
    }
    if (key === "o") {
      const item = extCurrent();
      const slug = item && (extTab === "search" ? item.slug : (extDetailCache.get(item.id) || {}).slug);
      if (slug) sendBackground({ type: "extOpen", slug });
      else extSetNotice("no AMO page known for this add-on");
      return;
    }
    if (key === "?") {
      extHelp = !extHelp;
      scheduleExtRender();
    }
  }

  function onExtFocusIn(e) {
    if (!extOpen) return;
    const t = e.target;
    if (!t || inOverlay(t)) return;
    setTimeout(() => {
      if (extOpen && !(rootEl && inOverlay(document.activeElement))) focusExtRoot();
    }, 0);
  }

  // -----------------------------------------------------------------------
  // MRU HUD
  // -----------------------------------------------------------------------

  function showMru(payload) {
    ensureRoot();
    if (pickerOpen) closeColorschemePicker(true);
    if (extOpen) closeExtensions();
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
    else if (
      action === "colorscheme-picker" ||
      action === "colorscheme" ||
      action === "theme-picker"
    ) {
      openColorschemePicker();
    } else if (action === "extensions" || action === "extensions-open") {
      openExtensions();
    } else if (action === "extensions-close") {
      closeExtensions();
    } else if (action === "colorscheme-picker-close") {
      closeColorschemePicker(true);
    } else if (action === "escape") {
      if (pickerOpen) closeColorschemePicker(true);
    if (extOpen) closeExtensions();
      else if (glassOpen) closeGlass();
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
    openColorschemePicker,
    closeColorschemePicker,
    // vim.js treats these as "a modal list owns the keyboard"; the extension
    // manager is one, so it piggybacks on the picker predicates.
    isColorschemePickerOpen: () => pickerOpen || extOpen,
    openExtensions,
    closeExtensions,
    isExtensionsOpen: () => extOpen,
    getColorschemePreviewName: () =>
      pickerOpen && pickerPreviewTheme ? pickerPreviewTheme.name : null,
    isColorschemeFilterFocused: () =>
      (pickerOpen && !!pickerFilterEl && innerActive() === pickerFilterEl) ||
      (extOpen && !!extInputEl && innerActive() === extInputEl),
  };

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    G.on(window, "keydown", onPaletteWindowKeydown, true);
    document.addEventListener("focusin", onPaletteFocusIn, true);
    document.addEventListener("focusin", onPickerFocusIn, true);
    document.addEventListener("focusin", onExtFocusIn, true);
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
