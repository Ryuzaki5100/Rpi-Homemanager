/* NIXFOX native Vim layer: normal/insert modes, fast jk/jl chords,
 * smooth hjkl scrolling, leader keys, hints, command bar and mode badge.
 *
 * Runs as a content script on web pages and is included by the NIXFOX
 * extension pages (start, sidebar, terminal). Surfaces:
 *   page     - normal Vim behavior + leader keys + command bar.
 *   start    - same leader/command behavior on the NIXFOX start page.
 *   sidebar  - exposes openCommandBar() for tree.js (`:`), no global keys.
 *   terminal - only Ctrl+Shift+; opens the command bar; raw shell keys stay.
 */
(function () {
  "use strict";
  if (window.NixfoxVim && window.NixfoxVim._loaded) return;

  const CHORD_MS = 200;
  const SMOOTH_MS = 220;
  const LINE_PX = 72;
  const COL_PX = 72;

  function detectSurface() {
    try {
      if (
        location.protocol === "http:" ||
        location.protocol === "https:" ||
        location.protocol === "file:"
      ) {
        return "page";
      }
      const bodyAttr =
        document.body && document.body.getAttribute("data-nixfox-surface");
      if (bodyAttr) return bodyAttr;
      const rootAttr =
        document.documentElement &&
        document.documentElement.getAttribute("data-nixfox-surface");
      return rootAttr || "extension";
    } catch (_e) {
      return "page";
    }
  }

  const surface = detectSurface();
  if (document.documentElement) {
    document.documentElement.setAttribute("data-nixfox-surface", surface);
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

  function getOverlay() {
    return window.NixfoxOverlay || null;
  }

  // -----------------------------------------------------------------------
  // DOM / editable helpers
  // -----------------------------------------------------------------------

  function deepActiveElement() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) {
      el = el.shadowRoot.activeElement;
    }
    return el;
  }

  function isEditableElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.tagName || "").toLowerCase();
    if (tag === "textarea") return !el.disabled && !el.readOnly;
    if (tag === "input") {
      const type = String(el.type || "text").toLowerCase();
      if (
        /^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(
          type
        )
      ) {
        return false;
      }
      return !el.disabled && !el.readOnly;
    }
    if (el.isContentEditable) return true;
    return false;
  }

  function isVimUiNode(node) {
    if (!node) return false;
    if (node.nodeType !== 1) node = node.parentElement;
    if (!node || !node.closest) return false;
    return !!node.closest("#nixfox-overlay-root, #nixfox-vim-root");
  }

  function eventIsUiTarget(e) {
    if (isVimUiNode(e.target)) return true;
    const path = e.composedPath ? e.composedPath() : [];
    for (const node of path) {
      if (node && node.id && (node.id === "nixfox-overlay-root" || node.id === "nixfox-vim-root")) {
        return true;
      }
    }
    return false;
  }

  function consume(e) {
    try {
      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    } catch (_e) {}
  }

  // -----------------------------------------------------------------------
  // UI: mode badge, command bar, hints, toast
  // -----------------------------------------------------------------------

  let rootEl = null;
  let modeEl = null;
  let cmdWrapEl = null;
  let cmdInputEl = null;
  let cmdStatusEl = null;
  let compEl = null;
  let hintsEl = null;
  let toastEl = null;
  let toastTimer = 0;

  let commandOpen = false;
  let hintState = null;
  let compItems = [];
  let compSelected = 0;

  function ensureUi() {
    if (rootEl && rootEl.isConnected) return rootEl;
    const parent = document.documentElement;
    if (!parent) return null;
    rootEl = document.createElement("div");
    rootEl.id = "nixfox-vim-root";
    rootEl.setAttribute("data-nixfox-ui", "1");
    rootEl.innerHTML =
      '<div class="nf-vim-mode" id="nf-vim-mode" data-mode="normal">NORMAL</div>' +
      '<div class="nf-vim-hints nf-vim-hidden" id="nf-vim-hints"></div>' +
      '<div class="nf-vim-toast nf-vim-hidden" id="nf-vim-toast"></div>' +
      '<div class="nf-vim-cmdwrap nf-vim-hidden" id="nf-vim-cmdwrap">' +
      '<div class="nf-vim-completions nf-vim-hidden" id="nf-vim-completions"></div>' +
      '<div class="nf-vim-cmdline">' +
      '<span class="nf-vim-prompt">:</span>' +
      '<input class="nf-vim-cmdinput" id="nf-vim-cmdinput" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="NIXFOX command" />' +
      '<span class="nf-vim-cmdstatus" id="nf-vim-cmdstatus"></span>' +
      "</div>" +
      "</div>";
    parent.appendChild(rootEl);
    modeEl = rootEl.querySelector("#nf-vim-mode");
    cmdWrapEl = rootEl.querySelector("#nf-vim-cmdwrap");
    cmdInputEl = rootEl.querySelector("#nf-vim-cmdinput");
    cmdStatusEl = rootEl.querySelector("#nf-vim-cmdstatus");
    compEl = rootEl.querySelector("#nf-vim-completions");
    hintsEl = rootEl.querySelector("#nf-vim-hints");
    toastEl = rootEl.querySelector("#nf-vim-toast");
    if (cmdInputEl) {
      cmdInputEl.addEventListener("keydown", onCmdInputKeydown, true);
      cmdInputEl.addEventListener("input", () => {
        compSelected = 0;
        renderCompletions();
      });
      cmdInputEl.addEventListener("blur", () => {
        // Clicking elsewhere should dismiss the bar if focus really moved out.
        setTimeout(() => {
          if (commandOpen && document.activeElement !== cmdInputEl) {
            const active = deepActiveElement();
            if (!active || active === document.body || active === document.documentElement) {
              closeCommandBar();
            }
          }
        }, 0);
      });
    }
    setModeBadge(computeMode());
    return rootEl;
  }

  function computeMode() {
    if (commandOpen) return "command";
    if (hintState) return "hint";
    const active = deepActiveElement();
    if (isEditableElement(active) && !isVimUiNode(active)) return "insert";
    return "normal";
  }

  function setModeBadge(mode) {
    if (!modeEl) return;
    const text =
      mode === "insert"
        ? "INSERT"
        : mode === "command"
          ? "COMMAND"
          : mode === "hint"
            ? "HINT"
            : "NORMAL";
    modeEl.textContent = text;
    modeEl.setAttribute("data-mode", mode);
  }

  function updateMode() {
    if (surface === "sidebar" || surface === "terminal") {
      // hidden by CSS on these surfaces; still keep state accurate.
    }
    setModeBadge(computeMode());
  }

  function showToast(text, isError, ms) {
    if (!text) return;
    ensureUi();
    if (!toastEl) return;
    toastEl.textContent = String(text);
    toastEl.classList.toggle("error", !!isError);
    toastEl.classList.remove("nf-vim-hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.classList.add("nf-vim-hidden");
    }, ms || 2400);
  }

  // -----------------------------------------------------------------------
  // Commands / completions
  // -----------------------------------------------------------------------

  const COMMANDS = [
    { name: "terminal", desc: "Open embedded NIXFOX terminal tab" },
    { name: "terminalapp", desc: "Open Terminal.app (macOS) / default terminal (Linux)" },
    { name: "ghostty", desc: "Open external Ghostty (macOS/Linux)" },
    { name: "palette", desc: "Open the NIXFOX command palette" },
    { name: "sidebar", desc: "Focus/open or hide the tab-tree sidebar" },
    { name: "glass", desc: "Open the GLASS transparency panel" },
    { name: "theme", desc: "Switch palette: theme <name>" },
    { name: "crt", desc: "CRT controls: crt preset|set|toggle|transparency|reset" },
    { name: "open", desc: "Open URL in current tab: open <url>" },
    { name: "tabopen", desc: "Open URL in new tab: tabopen <url>" },
    { name: "search", desc: "DuckDuckGo search: search <query>" },
    { name: "reload", desc: "Reload current tab" },
    { name: "tabclose", desc: "Close current tab" },
    { name: "mru", desc: "Open the recent-tab MRU HUD" },
    { name: "reset", desc: "Reset theme + CRT knobs" },
    { name: "help", desc: "Show available commands" },
  ];
  const COMMAND_NAMES = COMMANDS.map((c) => c.name);
  const CRT_KNOBS = [
    "scanlines",
    "bloom",
    "vignette",
    "overlay_strength",
    "transparency_level",
    "bezel",
    "power_on",
    "overlay",
    "flicker",
    "curvature",
    "transparency",
  ];

  function themeNames() {
    const order = window.NIXFOX_THEME_ORDER;
    if (Array.isArray(order) && order.length) return order;
    return Object.keys(window.NIXFOX_THEMES || {});
  }

  function buildCompletions(text) {
    const raw = String(text || "");
    const trimmed = raw.trim();
    const parts = trimmed.split(/\s+/).filter(Boolean);
    const out = [];
    if (parts.length === 0) {
      for (const c of COMMANDS.slice(0, 10)) {
        out.push({ value: c.name + " ", label: c.name, desc: c.desc });
      }
      return out;
    }
    const first = parts[0].toLowerCase();
    if (parts.length === 1) {
      const q = first;
      const matches = COMMANDS.filter((c) => c.name.startsWith(q)).map((c) => ({
        value: c.name + " ",
        label: c.name,
        desc: c.desc,
      }));
      matches.sort((a, b) => a.label.length - b.label.length || a.label.localeCompare(b.label));
      return matches.slice(0, 10);
    }
    if (first === "theme") {
      const q = parts.slice(1).join(" ").toLowerCase();
      return themeNames()
        .filter((name) => !q || name.toLowerCase().includes(q) || name.toLowerCase().startsWith(q))
        .slice(0, 10)
        .map((name) => ({
          value: "theme " + name,
          label: name,
          desc: "palette",
        }));
    }
    if (first === "crt") {
      const sub = parts[1] ? parts[1].toLowerCase() : "";
      const rest = parts.slice(2).join(" ").toLowerCase();
      const subs = [
        ["preset", "dim | standard | overdrive"],
        ["set", "<knob> <value>"],
        ["toggle", "<knob>"],
        ["transparency", "on | off | 0-100"],
        ["reset", "defaults"],
      ];
      if (parts.length === 2 && !parts[1].includes(" ")) {
        const hits = subs.filter(([name]) => name.startsWith(sub)).map(([name, desc]) => ({
          value: "crt " + name + " ",
          label: name,
          desc: desc,
        }));
        if (hits.length) return hits.slice(0, 10);
      }
      if (sub === "preset") {
        return ["dim", "standard", "overdrive"]
          .filter((p) => !rest || p.startsWith(rest))
          .map((p) => ({ value: "crt preset " + p, label: p, desc: "CRT preset" }));
      }
      if (sub === "set" || sub === "toggle") {
        const knobQuery = parts[2] ? parts[2].toLowerCase() : "";
        return CRT_KNOBS.filter((k) => !knobQuery || k.startsWith(knobQuery))
          .slice(0, 10)
          .map((k) => ({
            value: "crt " + sub + " " + k + (sub === "set" ? " " : ""),
            label: k,
            desc: sub === "set" ? "knob value" : "toggle knob",
          }));
      }
    }
    if (first === "open" || first === "tabopen" || first === "search") {
      return [];
    }
    return out;
  }

  function renderCompletions() {
    if (!compEl || !cmdInputEl) return;
    const text = cmdInputEl.value;
    compItems = buildCompletions(text);
    if (compSelected >= compItems.length) compSelected = 0;
    if (!compItems.length) {
      compEl.classList.add("nf-vim-hidden");
      compEl.innerHTML = "";
      return;
    }
    compEl.classList.remove("nf-vim-hidden");
    compEl.innerHTML = compItems
      .map(
        (item, i) =>
          '<div class="nf-vim-completion' +
          (i === compSelected ? " selected" : "") +
          '" data-nf-comp-index="' +
          i +
          '"><b>' +
          String(item.label || "").replace(/[<>&]/g, "") +
          "</b><span>" +
          String(item.desc || "").replace(/[<>&]/g, "") +
          "</span></div>"
      )
      .join("");
  }

  function setCompSelected(idx) {
    if (!compItems.length) return;
    compSelected = (idx + compItems.length) % compItems.length;
    if (compEl) {
      compEl.querySelectorAll(".nf-vim-completion").forEach((row, i) => {
        row.classList.toggle("selected", i === compSelected);
      });
    }
  }

  function onCmdInputKeydown(e) {
    e.stopPropagation();
    if (e.key === "Escape") {
      consume(e);
      closeCommandBar();
      return;
    }
    if (e.key === "ArrowDown") {
      consume(e);
      setCompSelected(compSelected + 1);
      return;
    }
    if (e.key === "ArrowUp") {
      consume(e);
      setCompSelected(compSelected - 1);
      return;
    }
    if (e.key === "Tab") {
      consume(e);
      if (compItems.length) {
        const item = compItems[compSelected] || compItems[0];
        if (item && item.value) {
          cmdInputEl.value = item.value;
          compSelected = 0;
          renderCompletions();
        }
      }
      return;
    }
    if (e.key === "Enter") {
      consume(e);
      const line = cmdInputEl.value.trim();
      if (!line) {
        closeCommandBar();
        return;
      }
      executeCommand(line);
      return;
    }
  }

  function openCommandBar(initial) {
    if (commandOpen) {
      if (cmdInputEl) cmdInputEl.focus({ preventScroll: true });
      return;
    }
    cancelHints();
    ensureUi();
    if (!cmdInputEl) return;
    commandOpen = true;
    cmdInputEl.value = initial || "";
    if (cmdStatusEl) {
      cmdStatusEl.textContent = "";
      cmdStatusEl.classList.remove("error");
    }
    if (cmdWrapEl) cmdWrapEl.classList.remove("nf-vim-hidden");
    setModeBadge("command");
    compSelected = 0;
    renderCompletions();
    const focusInput = () => {
      if (!commandOpen || !cmdInputEl) return;
      try {
        cmdInputEl.focus({ preventScroll: true });
        cmdInputEl.setSelectionRange(cmdInputEl.value.length, cmdInputEl.value.length);
      } catch (_e) {}
    };
    focusInput();
    setTimeout(focusInput, 0);
  }

  function closeCommandBar() {
    if (!commandOpen) return;
    commandOpen = false;
    if (cmdWrapEl) cmdWrapEl.classList.add("nf-vim-hidden");
    if (cmdInputEl) {
      const val = cmdInputEl.value;
      cmdInputEl.blur();
      cmdInputEl.value = "";
    }
    if (compEl) {
      compEl.classList.add("nf-vim-hidden");
      compEl.innerHTML = "";
    }
    setModeBadge(computeMode());
    try {
      window.dispatchEvent(new CustomEvent("nixfox-vim-command-closed"));
    } catch (_e) {}
  }

  async function executeCommand(line) {
    if (!line) return;
    if (cmdStatusEl) {
      cmdStatusEl.textContent = "running…";
      cmdStatusEl.classList.remove("error");
    }
    const res = await sendBackground({ type: "vimCommand", line });
    if (res && res.ok) {
      closeCommandBar();
      if (res.notice) showToast(res.notice, false);
      return;
    }
    const err = (res && res.error) || "command failed";
    if (cmdStatusEl) {
      cmdStatusEl.textContent = err;
      cmdStatusEl.classList.add("error");
    }
    showToast(err, true);
    if (cmdInputEl) cmdInputEl.focus({ preventScroll: true });
  }

  // -----------------------------------------------------------------------
  // Palette / glass / sidebar / terminal helpers
  // -----------------------------------------------------------------------

  function openPalette() {
    const overlay = getOverlay();
    if (overlay && overlay.openPalette) {
      overlay.openPalette();
      return;
    }
    sendBackground({ type: "palette" });
  }

  function openGlassPanel() {
    const overlay = getOverlay();
    if (overlay && overlay.openGlass) {
      overlay.openGlass();
      return;
    }
    sendBackground({ type: "glass" });
  }

  function toggleSidebar() {
    sendBackground({ type: "toggleSidebar" });
  }

  function focusSidebar() {
    sendBackground({ type: "focusSidebar" });
  }

  function focusContent() {
    sendBackground({ type: "focusContent" });
  }

  function openTerminalTab() {
    sendBackground({ type: "vimCommand", line: "terminal" });
  }

  function runCommandLine(line) {
    const res = sendBackground({ type: "vimCommand", line });
    res.then((r) => {
      if (r && r.ok && r.notice) showToast(r.notice, false);
      else if (r && !r.ok) showToast((r && r.error) || "command failed", true);
    });
    return res;
  }

  // -----------------------------------------------------------------------
  // Smooth scrolling
  // -----------------------------------------------------------------------

  let mouseX = 0;
  let mouseY = 0;
  let mouseSeen = false;
  const scrollStates = new Map();

  function canScroll(el, vertical) {
    if (!el || el.nodeType !== 1) return false;
    if (el === document.body || el === document.documentElement) return false;
    if (isVimUiNode(el)) return false;
    const st = getComputedStyle(el);
    if (vertical) {
      if (!/(auto|scroll|overlay)/.test(st.overflowY)) return false;
      return el.scrollHeight > el.clientHeight + 2;
    }
    if (!/(auto|scroll|overlay)/.test(st.overflowX)) return false;
    return el.scrollWidth > el.clientWidth + 2;
  }

  function scrollTargetFor(vertical) {
    let node = null;
    if (mouseSeen) {
      try {
        node = document.elementFromPoint(mouseX, mouseY);
      } catch (_e) {
        node = null;
      }
    }
    while (node && node !== document.documentElement) {
      if (canScroll(node, vertical)) return { el: node, prop: vertical ? "scrollTop" : "scrollLeft" };
      node = node.parentElement;
    }
    const doc = document.scrollingElement || document.documentElement;
    return { el: doc, prop: vertical ? "scrollTop" : "scrollLeft" };
  }

  function animateAxis(el, prop, delta) {
    if (!el) return;
    let states = scrollStates.get(el);
    if (!states) {
      states = {};
      scrollStates.set(el, states);
    }
    const now = performance.now();
    const max = Math.max(
      0,
      prop === "scrollTop" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
    );
    let st = states[prop];
    if (!st || now - st.lastInput > 500) {
      st = {
        from: el[prop],
        to: el[prop] + delta,
        startTime: now,
        lastInput: now,
        raf: 0,
      };
      states[prop] = st;
    } else {
      st.from = el[prop];
      st.to = st.to + delta;
      st.startTime = now;
      st.lastInput = now;
    }
    st.to = Math.max(0, Math.min(max, st.to));
    if (st.raf) cancelAnimationFrame(st.raf);
    const tick = (t) => {
      const k = Math.max(0, Math.min(1, (t - st.startTime) / SMOOTH_MS));
      const eased = 1 - Math.pow(1 - k, 3);
      const next = st.from + (st.to - st.from) * eased;
      if (prop === "scrollTop") el.scrollTop = next;
      else el.scrollLeft = next;
      if (k < 1) {
        st.raf = requestAnimationFrame(tick);
      } else {
        st.raf = 0;
        st.from = st.to;
      }
    };
    st.raf = requestAnimationFrame(tick);
  }

  function smoothScrollBy(dx, dy) {
    if (dy) {
      const t = scrollTargetFor(true);
      animateAxis(t.el, t.prop, dy);
    }
    if (dx) {
      const t = scrollTargetFor(false);
      animateAxis(t.el, t.prop, dx);
    }
  }

  function smoothScrollTo(edge) {
    const t = scrollTargetFor(true);
    const el = t.el;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    const current = el.scrollTop;
    const target = edge === "top" ? 0 : max;
    animateAxis(el, "scrollTop", target - current);
  }

  // -----------------------------------------------------------------------
  // Focus first input
  // -----------------------------------------------------------------------

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const st = getComputedStyle(el);
    return st.visibility !== "hidden" && st.display !== "none" && Number(st.opacity) !== 0;
  }

  function focusFirstInput() {
    const candidates = Array.from(
      document.querySelectorAll(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""]'
      )
    );
    for (const el of candidates) {
      if (el.disabled || el.readOnly) continue;
      if (el.tagName === "INPUT") {
        const type = String(el.type || "text").toLowerCase();
        if (/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(type)) continue;
      }
      if (isVimUiNode(el) || !isVisible(el)) continue;
      if (el.getAttribute && el.getAttribute("aria-hidden") === "true") continue;
      try {
        el.focus({ preventScroll: false });
        if (el.select && /^(text|search|url|tel|password|email|number)$/i.test(String(el.type || "text"))) {
          try { el.select(); } catch (_e) {}
        }
      } catch (_e) {
        try { el.focus(); } catch (_e2) {}
      }
      updateMode();
      return true;
    }
    showToast("no input on page", true, 1400);
    return false;
  }

  // -----------------------------------------------------------------------
  // Hints
  // -----------------------------------------------------------------------

  const HINT_CHARS = "asdfghjklqwertyuiopzxcvbnm";

  function makeHintLabel(index, count) {
    const width = count <= HINT_CHARS.length ? 1 : count <= HINT_CHARS.length * HINT_CHARS.length ? 2 : 3;
    let n = index;
    let label = "";
    for (let i = 0; i < width; i++) {
      label = HINT_CHARS[n % HINT_CHARS.length] + label;
      n = Math.floor(n / HINT_CHARS.length);
    }
    return label;
  }

  function hintCandidates() {
    const selector =
      'a[href], button, input:not([type="hidden"]), textarea, select, summary, [role="button"], [role="link"], [onclick], [tabindex]:not([tabindex="-1"]), [contenteditable="true"], [contenteditable=""]';
    const seen = new Set();
    const out = [];
    for (const el of Array.from(document.querySelectorAll(selector))) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (el.disabled) continue;
      if (isVimUiNode(el)) continue;
      if (!isVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      if (
        rect.bottom < 0 ||
        rect.right < 0 ||
        rect.top > window.innerHeight ||
        rect.left > window.innerWidth
      ) {
        continue;
      }
      if (el.tagName === "A" && !el.getAttribute("href")) continue;
      out.push(el);
    }
    out.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return Math.abs(ra.top - rb.top) > 6 ? ra.top - rb.top : ra.left - rb.left;
    });
    return out;
  }

  function startHints(newTab) {
    cancelHints();
    ensureUi();
    if (!hintsEl) return;
    const els = hintCandidates();
    if (!els.length) {
      showToast("no hints on screen", true, 1400);
      return;
    }
    const entries = [];
    const fragment = document.createDocumentFragment();
    els.forEach((el, idx) => {
      const label = makeHintLabel(idx, els.length);
      if (entries.some((entry) => entry.label === label)) return;
      const rect = el.getBoundingClientRect();
      const tag = document.createElement("div");
      tag.className = "nf-vim-hint";
      tag.textContent = label;
      tag.style.left = Math.max(6, Math.min(window.innerWidth - 6, rect.left + rect.width / 2)) + "px";
      tag.style.top = Math.max(6, Math.min(window.innerHeight - 6, rect.top + rect.height / 2)) + "px";
      fragment.appendChild(tag);
      entries.push({ label, el, tag });
    });
    hintsEl.innerHTML = "";
    hintsEl.appendChild(fragment);
    hintsEl.classList.remove("nf-vim-hidden");
    hintState = { entries, buffer: "", newTab: !!newTab };
    setModeBadge("hint");
  }

  function updateHintMatches() {
    if (!hintState) return;
    const buf = hintState.buffer;
    for (const entry of hintState.entries) {
      const matches = !buf || entry.label.startsWith(buf);
      entry.tag.classList.toggle("matched", !!buf && matches);
      entry.tag.style.opacity = matches ? "1" : "0.25";
    }
  }

  function cancelHints() {
    if (!hintState && !hintsEl) return;
    hintState = null;
    if (hintsEl) {
      hintsEl.innerHTML = "";
      hintsEl.classList.add("nf-vim-hidden");
    }
    setModeBadge(computeMode());
  }

  function handleHintKey(e) {
    if (!hintState) return;
    if (e.isComposing) return;
    if (e.key === "Escape") {
      consume(e);
      cancelHints();
      return;
    }
    if (e.key === "Backspace") {
      consume(e);
      if (hintState.buffer) {
        hintState.buffer = hintState.buffer.slice(0, -1);
        updateHintMatches();
      } else {
        cancelHints();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (typeof e.key !== "string" || e.key.length !== 1) return;
    consume(e);
    const ch = e.key.toLowerCase();
    const next = hintState.buffer + ch;
    const matches = hintState.entries.filter((entry) => entry.label.startsWith(next));
    if (!matches.length) {
      hintState.buffer = "";
      updateHintMatches();
      return;
    }
    const maxWidth = hintState.entries[0] ? hintState.entries[0].label.length : 1;
    if (next.length >= maxWidth) {
      const exact = matches.find((entry) => entry.label === next);
      if (exact) {
        const { el, newTab } = { el: exact.el, newTab: hintState.newTab };
        cancelHints();
        activateHintTarget(el, newTab);
        return;
      }
      hintState.buffer = "";
      updateHintMatches();
      return;
    }
    hintState.buffer = next;
    updateHintMatches();
  }

  function activateHintTarget(el, newTab) {
    if (!el) return;
    const isLink = el.tagName === "A" && el.href;
    if (isLink && newTab) {
      sendBackground({
        type: "runPaletteAction",
        action: { type: "open-url", url: el.href },
      });
      return;
    }
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable) {
      try {
        el.focus({ preventScroll: false });
      } catch (_e) {}
      updateMode();
      return;
    }
    try {
      el.click();
    } catch (_e) {
      try {
        el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
      } catch (_e2) {}
    }
    updateMode();
  }

  // -----------------------------------------------------------------------
  // Insert-mode fast chords
  // -----------------------------------------------------------------------

  let jPendingAt = 0;
  let jPendingEl = null;

  function removeTypedJ(target) {
    if (!target || target.nodeType !== 1) return;
    const tag = String(target.tagName || "").toLowerCase();
    try {
      if (tag === "input" || tag === "textarea") {
        const start = target.selectionStart;
        const end = target.selectionEnd;
        if (
          typeof start === "number" &&
          start === end &&
          start > 0 &&
          typeof target.value === "string" &&
          target.value.charAt(start - 1) === "j"
        ) {
          const next = target.value.slice(0, start - 1) + target.value.slice(start);
          const proto =
            tag === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, "value");
          if (desc && desc.set) desc.set.call(target, next);
          else target.value = next;
          try {
            target.setSelectionRange(start - 1, start - 1);
          } catch (_e) {}
          try {
            target.dispatchEvent(
              new InputEvent("input", {
                bubbles: true,
                inputType: "deleteContentBackward",
                data: null,
              })
            );
          } catch (_e2) {}
        }
        return;
      }
      if (target.isContentEditable) {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        if (
          range.collapsed &&
          range.startContainer &&
          range.startContainer.nodeType === Node.TEXT_NODE &&
          range.startOffset > 0 &&
          range.startContainer.textContent &&
          range.startContainer.textContent.charAt(range.startOffset - 1) === "j"
        ) {
          range.setStart(range.startContainer, range.startOffset - 1);
          range.deleteContents();
          sel.removeAllRanges();
          sel.addRange(range);
          try {
            target.dispatchEvent(
              new InputEvent("input", {
                bubbles: true,
                inputType: "deleteContentBackward",
                data: null,
              })
            );
          } catch (_e3) {}
        } else {
          try {
            sel.modify("extend", "backward", "character");
            if (!sel.isCollapsed) document.execCommand("delete");
          } catch (_e4) {}
        }
      }
    } catch (_e) {}
  }

  function handleInsertKeydown(e, target) {
    if (e.isComposing) return;
    if (
      e.key === "Escape" ||
      (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.key === "[")
    ) {
      consume(e);
      jPendingAt = 0;
      jPendingEl = null;
      const overlay = getOverlay();
      if (overlay && overlay.handleMessage) {
        try {
          overlay.handleMessage({ type: "overlay", action: "escape" });
        } catch (_e) {}
      }
      try {
        target.blur();
      } catch (_e) {}
      updateMode();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) {
      jPendingAt = 0;
      jPendingEl = null;
      return;
    }
    if (e.shiftKey || e.repeat) {
      if (!(e.key === "j" && e.repeat)) {
        jPendingAt = 0;
        jPendingEl = null;
      }
      return;
    }
    if (e.key === "j") {
      jPendingAt = performance.now();
      jPendingEl = target;
      return;
    }
    if (e.key === "k" || e.key === "l") {
      const now = performance.now();
      const dt = now - jPendingAt;
      const prevEl = jPendingEl;
      const hadJ = jPendingAt > 0 && dt <= CHORD_MS;
      jPendingAt = 0;
      jPendingEl = null;
      if (!hadJ) return;
      const currentEl = deepActiveElement();
      consume(e);
      removeTypedJ(currentEl || prevEl || target);
      try {
        (currentEl || prevEl || target).blur();
      } catch (_e) {}
      if (e.key === "k") {
        const overlay = getOverlay();
        if (overlay && overlay.handleMessage) {
          try {
            overlay.handleMessage({ type: "overlay", action: "escape" });
          } catch (_e2) {}
        }
        updateMode();
      } else {
        // jl -> leave insert mode and open the ':' command line.
        updateMode();
        openCommandBar("");
      }
      return;
    }
    jPendingAt = 0;
    jPendingEl = null;
  }

  // -----------------------------------------------------------------------
  // Normal-mode keys
  // -----------------------------------------------------------------------

  let pendingSpaceAt = 0;
  let pendingGAt = 0;

  function clearPrefixes() {
    pendingSpaceAt = 0;
    pendingGAt = 0;
  }

  function handleMruKey(e) {
    const key = e.key;
    let handled = true;
    if (key === "Tab") {
      sendBackground({ type: "mruStep", dir: e.shiftKey ? -1 : 1 });
    } else if (key === "Enter") {
      sendBackground({ type: "mruCommit" });
    } else if (key === "Escape") {
      sendBackground({ type: "mruCancel" });
    } else if (key === "j" || key === "ArrowDown") {
      sendBackground({ type: "mruStep", dir: 1 });
    } else if (key === "k" || key === "ArrowUp") {
      sendBackground({ type: "mruStep", dir: -1 });
    } else {
      handled = false;
    }
    if (handled) consume(e);
  }

  function isAltOnly(e) {
    return e.altKey && !e.ctrlKey && !e.metaKey;
  }

  function isModOnly(e) {
    return (e.ctrlKey || e.metaKey) && !e.altKey;
  }

  function handleNormalKeydown(e) {
    const key = e.key;
    const code = e.code || "";
    const now = performance.now();

    if (isAltOnly(e)) {
      if (code === "KeyH" || key === "h" || key === "H" || key === "ArrowLeft") {
        consume(e);
        focusSidebar();
        return;
      }
      if (code === "KeyL" || key === "l" || key === "L" || key === "ArrowRight") {
        consume(e);
        focusContent();
        return;
      }
      clearPrefixes();
      return;
    }

    if (isModOnly(e)) {
      if (!e.altKey && key && key.toLowerCase() === "p") {
        consume(e);
        clearPrefixes();
        openPalette();
        return;
      }
      clearPrefixes();
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) {
      clearPrefixes();
      return;
    }

    if (key === "Tab") {
      consume(e);
      clearPrefixes();
      sendBackground({ type: "mruStep", dir: e.shiftKey ? -1 : 1 });
      return;
    }

    if (pendingGAt && now - pendingGAt <= 800) {
      const k = key.toLowerCase();
      pendingGAt = 0;
      if (key === "g") {
        consume(e);
        smoothScrollTo("top");
        return;
      }
      if (k === "b") {
        consume(e);
        toggleSidebar();
        return;
      }
      if (k === "c") {
        consume(e);
        openGlassPanel();
        return;
      }
      if (k === "t") {
        consume(e);
        openTerminalTab();
        return;
      }
      if (k === "i") {
        consume(e);
        focusFirstInput();
        return;
      }
      // fall through: treat this key normally after an unmatched g prefix.
    }

    if (key === "g" && !e.shiftKey) {
      consume(e);
      pendingGAt = now;
      pendingSpaceAt = 0;
      return;
    }

    if (key === " ") {
      consume(e);
      pendingGAt = 0;
      if (pendingSpaceAt && now - pendingSpaceAt <= 700) {
        pendingSpaceAt = 0;
        openPalette();
        return;
      }
      pendingSpaceAt = now;
      return;
    }

    if (pendingSpaceAt && now - pendingSpaceAt <= 800) {
      const k = key.toLowerCase();
      pendingSpaceAt = 0;
      if (k === "e" || k === "h") {
        consume(e);
        toggleSidebar();
        return;
      }
      if (k === "t") {
        consume(e);
        openTerminalTab();
        return;
      }
      if (k === "p") {
        consume(e);
        openPalette();
        return;
      }
    } else {
      pendingSpaceAt = 0;
    }

    switch (key) {
      case ":":
        consume(e);
        openCommandBar("");
        return;
      case "i":
        if (!e.shiftKey) {
          consume(e);
          focusFirstInput();
          return;
        }
        break;
      case "f":
        consume(e);
        startHints(false);
        return;
      case "F":
        consume(e);
        startHints(true);
        return;
      case "j":
        consume(e);
        smoothScrollBy(0, LINE_PX);
        return;
      case "k":
        consume(e);
        smoothScrollBy(0, -LINE_PX);
        return;
      case "h":
        consume(e);
        smoothScrollBy(-COL_PX, 0);
        return;
      case "l":
        consume(e);
        smoothScrollBy(COL_PX, 0);
        return;
      case "d":
        consume(e);
        smoothScrollBy(0, Math.round(window.innerHeight * 0.5));
        return;
      case "u":
        consume(e);
        smoothScrollBy(0, -Math.round(window.innerHeight * 0.5));
        return;
      case "G":
        consume(e);
        smoothScrollTo("bottom");
        return;
      case "r":
        consume(e);
        runCommandLine("reload");
        return;
      case "Escape": {
        clearPrefixes();
        const overlay = getOverlay();
        if (overlay) {
          if (overlay.isMruOpen && overlay.isMruOpen()) {
            consume(e);
            sendBackground({ type: "mruCancel" });
            return;
          }
          if (overlay.isGlassOpen && overlay.isGlassOpen()) {
            consume(e);
            if (overlay.closeGlass) overlay.closeGlass();
            else sendBackground({ type: "overlay-escape" });
            return;
          }
          if (overlay.isPaletteOpen && overlay.isPaletteOpen()) {
            consume(e);
            if (overlay.closePalette) overlay.closePalette();
            return;
          }
        }
        return;
      }
      default:
        break;
    }
    clearPrefixes();
  }

  function handleTerminalCommandKey(e) {
    if (
      e.ctrlKey &&
      e.shiftKey &&
      !e.altKey &&
      !e.metaKey &&
      (e.key === ":" || e.code === "Semicolon")
    ) {
      consume(e);
      openCommandBar("");
      return;
    }
    if (
      e.altKey &&
      e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      (e.code === "KeyP" || String(e.key || "").toLowerCase() === "p")
    ) {
      consume(e);
      openPalette();
    }
  }

  function onKeydown(e) {
    if (eventIsUiTarget(e)) return;
    const overlay = getOverlay();
    if (overlay) {
      if (overlay.isPaletteOpen && overlay.isPaletteOpen()) return;
      if (overlay.isMruOpen && overlay.isMruOpen()) {
        handleMruKey(e);
        return;
      }
      if (overlay.isGlassOpen && overlay.isGlassOpen()) {
        return;
      }
    }
    if (surface === "terminal") {
      handleTerminalCommandKey(e);
      return;
    }
    if (surface === "sidebar") return;
    if (commandOpen) return;
    if (hintState) {
      handleHintKey(e);
      return;
    }
    if (e.isComposing) return;
    const active = deepActiveElement();
    const editable = isEditableElement(active) && !isVimUiNode(active);
    if (editable) {
      handleInsertKeydown(e, active);
      return;
    }
    handleNormalKeydown(e);
  }

  function onMouseMove(e) {
    mouseX = e.clientX;
    mouseY = e.clientY;
    mouseSeen = true;
  }

  function initPage() {
    if (surface === "sidebar" || surface === "terminal") return;
    ensureUi();
    updateMode();
  }

  // -----------------------------------------------------------------------
  // Boot
  // -----------------------------------------------------------------------

  if (surface === "page" || surface === "start" || surface === "extension") {
    window.addEventListener("keydown", onKeydown, true);
  } else if (surface === "terminal") {
    window.addEventListener("keydown", onKeydown, true);
  }

  document.addEventListener(
    "focusin",
    () => {
      updateMode();
    },
    true
  );
  document.addEventListener(
    "focusout",
    () => {
      setTimeout(updateMode, 0);
    },
    true
  );
  window.addEventListener("mousemove", onMouseMove, { passive: true, capture: true });
  window.addEventListener("scroll", () => {
    if (hintState) cancelHints();
  }, true);
  window.addEventListener("resize", () => {
    if (hintState) cancelHints();
  });
  window.addEventListener("blur", () => {
    if (commandOpen) closeCommandBar();
    if (hintState) cancelHints();
  });

  if (document.readyState === "complete") {
    initPage();
  } else {
    window.addEventListener(
      "load",
      () => {
        initPage();
      },
      { once: true }
    );
  }

  window.NixfoxVim = {
    _loaded: true,
    surface,
    openCommandBar,
    closeCommandBar,
    openPalette,
    openGlass: openGlassPanel,
    toggleSidebar,
    focusSidebar,
    focusContent,
    openTerminalTab,
    runCommandLine,
    focusFirstInput,
    startHints,
    isCommandOpen: () => commandOpen,
    updateMode,
  };
})();
