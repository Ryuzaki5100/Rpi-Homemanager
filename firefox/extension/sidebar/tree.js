/* NIXFOX tab tree sidebar: neo-tree-ish hierarchy from openerTabId. */
(function () {
  "use strict";

  const Nixfox = window.Nixfox || {};
  const $ = (sel) => document.querySelector(sel);

  let current = null;
  let windowId = null;
  let tabs = [];
  let otherWindows = [];
  let containers = new Map();
  let collapsed = new Set();
  let showOtherWindows = false;
  let filterText = "";
  let cursorId = null;
  let cursorOtherWindowId = null;
  let visibleRows = [];
  let dragTabId = null;
  let dragTarget = null;
  let mruHud = null;
  let hideDiscarded = false;
  let helpOpen = false;
  let throbberTimer = null;
  let spinnerIndex = 0;
  const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

  function sendBackground(message) {
    try {
      return browser.runtime.sendMessage(message).catch((err) => ({ ok: false, error: String(err) }));
    } catch (err) {
      return Promise.resolve({ ok: false, error: String(err) });
    }
  }

  function applyTheme(payload) {
    if (!payload || !payload.ok) return;
    current = payload;
    Nixfox.applyTheme(document.documentElement, payload.theme, payload.state.knobs);
    if (window.NixfoxBoot && window.NixfoxBoot.reveal) window.NixfoxBoot.reveal(payload);
  }

  async function refreshState() {
    const res = await sendBackground({ type: "getState" });
    if (res && res.ok) applyTheme(res);
  }

  // -----------------------------------------------------------------------
  // Model
  // -----------------------------------------------------------------------

  function containerLabel(cookieStoreId) {
    if (!cookieStoreId || cookieStoreId === "firefox-default") return "personal";
    if (cookieStoreId === "firefox-private") return "private";
    if (containers.has(cookieStoreId)) return containers.get(cookieStoreId);
    const match = /firefox-container-(\d+)/.exec(cookieStoreId);
    return match ? "container " + match[1] : cookieStoreId;
  }

  function buildForest(list) {
    const byId = new Map(list.map((t) => [t.id, t]));
    const children = new Map();
    const roots = [];
    for (const tab of list) {
      let parentId = tab.openerTabId;
      let valid = false;
      if (parentId != null && parentId !== tab.id && byId.has(parentId)) {
        // Reject cycles: walk up parent chain.
        const seen = new Set([tab.id]);
        let cur = byId.get(parentId);
        while (cur) {
          if (seen.has(cur.id)) {
            valid = false;
            break;
          }
          seen.add(cur.id);
          if (cur.openerTabId == null) {
            valid = true;
            break;
          }
          cur = byId.get(cur.openerTabId);
          if (!cur) {
            valid = true;
            break;
          }
        }
      }
      if (valid) {
        if (!children.has(parentId)) children.set(parentId, []);
        children.get(parentId).push(tab);
      } else {
        roots.push(tab);
      }
    }
    const sortByIndex = (a, b) => a.index - b.index;
    roots.sort(sortByIndex);
    for (const arr of children.values()) arr.sort(sortByIndex);
    return { roots, children };
  }

  function matchesFilter(tab) {
    if (!filterText) return true;
    const q = filterText.toLowerCase();
    return (
      (tab.title || "").toLowerCase().includes(q) ||
      (tab.url || "").toLowerCase().includes(q) ||
      (tab.cookieStoreId || "").toLowerCase().includes(q) ||
      containerLabel(tab.cookieStoreId).toLowerCase().includes(q)
    );
  }

  function markTitle(title) {
    const text = title || "(untitled)";
    if (!filterText) return Nixfox.escapeHtml(text);
    const idx = text.toLowerCase().indexOf(filterText.toLowerCase());
    if (idx < 0) return Nixfox.escapeHtml(text);
    return (
      Nixfox.escapeHtml(text.slice(0, idx)) +
      "<mark>" +
      Nixfox.escapeHtml(text.slice(idx, idx + filterText.length)) +
      "</mark>" +
      Nixfox.escapeHtml(text.slice(idx + filterText.length))
    );
  }

  function faviconHtml(tab) {
    const initial = Nixfox.hostname(tab.url || "").charAt(0).toUpperCase() || "◇";
    if (tab.favIconUrl && /^(https?:|data:)/i.test(tab.favIconUrl)) {
      return (
        '<span class="sb-favicon"><img src="' +
        Nixfox.escapeHtml(tab.favIconUrl) +
        '" alt="" loading="lazy"/><span class="sb-favicon-fallback" style="display:none">' +
        Nixfox.escapeHtml(initial) +
        "</span></span>"
      );
    }
    return '<span class="sb-favicon">' + Nixfox.escapeHtml(initial) + "</span>";
  }

  function rowHtml(tab, prefix, isLast, depth, hasChildren, isCollapsed) {
    const isActive = tab.active;
    const isCursor = cursorId === tab.id && cursorOtherWindowId == null;
    const foldGlyph = hasChildren ? (isCollapsed ? "▸" : "▾") : " ";
    const connector = depth === 0 ? "" : prefix + (isLast ? "└─" : "├─");
    const audio = tab.muted ? "✕♪" : tab.audible ? "♪" : "";
    // git-status-like markers (neo-tree): loading, audio, pinned, discarded.
    const marks =
      (tab.status === "loading" ? '<span class="mk mk-load" title="loading">◌</span>' : "") +
      (audio ? '<span class="mk mk-audio" title="audio">' + audio + "</span>" : "") +
      (tab.pinned ? '<span class="mk mk-pin" title="pinned">◆</span>' : "") +
      (tab.discarded ? '<span class="mk mk-disc" title="discarded (unloaded)">○</span>' : "");
    const classes = ["sb-row"];
    if (isActive) classes.push("active");
    if (isCursor) classes.push("cursor");
    if (tab.discarded) classes.push("discarded");
    if (tab.status === "loading") classes.push("loading");
    if (tab.pinned) classes.push("pinned");
    return (
      '<div class="' +
      classes.join(" ") +
      '" data-tab-id="' +
      tab.id +
      '" draggable="true" role="treeitem" aria-selected="' +
      (isActive ? "true" : "false") +
      '">' +
      '<span class="sb-fold' +
      (hasChildren ? "" : " leaf") +
      '" data-fold="' +
      tab.id +
      '">' +
      foldGlyph +
      "</span>" +
      '<span class="sb-connector">' +
      Nixfox.escapeHtml(connector) +
      "</span>" +
      (hasChildren ? '<span class="sb-icon folder">' + (isCollapsed ? "▤" : "▥") + "</span>" : "") +
      faviconHtml(tab) +
      '<span class="row-title">' +
      markTitle(tab.title || tab.url || "(untitled)") +
      "</span>" +
      '<span class="sb-marks">' +
      marks +
      "</span>" +
      '<button class="row-close" type="button" title="Close tab" data-close="' +
      tab.id +
      '">×</button>' +
      "</div>"
    );
  }

  function render() {
    const treeEl = $("#tree");
    if (!treeEl) return;
    const rows = [];
    visibleRows = [];
    const filterActive = filterText.length > 0;
    const all = tabs;
    const shown = hideDiscarded ? all.filter((t) => !t.discarded || t.active) : all;

    if (filterActive) {
      const matched = shown.filter(matchesFilter);
      rows.push('<div class="sb-section">MATCHES · ' + matched.length + "</div>");
      for (const tab of matched) {
        rows.push(rowHtml(tab, "", true, 0, false, false));
        visibleRows.push({ kind: "tab", id: tab.id, tab });
      }
      if (!matched.length) rows.push('<div class="sb-empty">no tabs match "' + Nixfox.escapeHtml(filterText) + '"</div>');
    } else {
      const pinned = shown.filter((t) => t.pinned).sort((a, b) => a.index - b.index);
      const unpinned = shown.filter((t) => !t.pinned);
      if (pinned.length) {
        rows.push('<div class="sb-section">◆ PINNED</div>');
        for (const tab of pinned) {
          rows.push(rowHtml(tab, "", true, 0, false, false));
          visibleRows.push({ kind: "tab", id: tab.id, tab });
        }
      }

      // Container sections when more than one container is in play.
      const storeIds = [];
      for (const tab of unpinned) {
        const id = tab.cookieStoreId || "firefox-default";
        if (!storeIds.includes(id)) storeIds.push(id);
      }
      const sections =
        storeIds.length > 1
          ? storeIds.map((id) => ({ id, label: containerLabel(id), tabs: unpinned.filter((t) => (t.cookieStoreId || "firefox-default") === id) }))
          : [{ id: null, label: null, tabs: unpinned }];

      for (const section of sections) {
        if (section.label) rows.push('<div class="sb-section">── ' + Nixfox.escapeHtml(section.label) + " ──</div>");
        const forest = buildForest(section.tabs);
        const renderNode = (node, ancestors, isLast, depth) => {
          const children = forest.children.get(node.id) || [];
          const isCollapsed = collapsed.has(node.id);
          const prefix = ancestors.map((a) => (a.isLast ? "   " : "│  ")).join("");
          rows.push(rowHtml(node, prefix, isLast, depth, children.length > 0, isCollapsed));
          visibleRows.push({ kind: "tab", id: node.id, tab: node });
          if (children.length && !isCollapsed) {
            children.forEach((child, i) => {
              renderNode(child, ancestors.concat([{ isLast }]), i === children.length - 1, depth + 1);
            });
          }
        };
        forest.roots.forEach((root, i) => {
          renderNode(root, [], i === forest.roots.length - 1, 0);
        });
        if (!section.tabs.length && sections.length > 1) {
          rows.push('<div class="sb-empty">empty container</div>');
        }
      }

      if (!shown.length) rows.push('<div class="sb-empty">no tabs in this window</div>');

      if (otherWindows.length) {
        rows.push(
          '<div class="sb-section clickable" data-toggle-windows="1"><span class="sec-fold">' +
            (showOtherWindows ? "▾" : "▸") +
            "</span> OTHER WINDOWS (" +
            otherWindows.length +
            ")</div>"
        );
        if (showOtherWindows) {
          for (const win of otherWindows) {
            const isCursor = cursorOtherWindowId === win.id;
            rows.push(
              '<div class="sb-row other-window-row' +
                (isCursor ? " cursor" : "") +
                '" data-window-id="' +
                win.id +
                '"><span class="sb-fold leaf"> </span><span class="sb-favicon">▭</span><span class="win-title">' +
                Nixfox.escapeHtml(win.title || "Window " + win.id) +
                "</span><span class=\"row-audio\">" +
                win.tabCount +
                " tab" +
                (win.tabCount === 1 ? "" : "s") +
                "</span></div>"
            );
            visibleRows.push({ kind: "window", id: win.id, window: win });
          }
        }
      }
    }
    treeEl.innerHTML = rows.join("");
    treeEl.querySelectorAll(".sb-favicon img").forEach((img) => {
      img.addEventListener("error", () => {
        img.style.display = "none";
        const fallback = img.nextElementSibling;
        if (fallback) fallback.style.display = "inline";
      });
    });
    const countEl = $("#tab-count");
    if (countEl) {
      countEl.textContent =
        shown.length + (shown.length === 1 ? " tab" : " tabs") + (all.length !== shown.length ? " (" + (all.length - shown.length) + " hidden)" : "");
    }
    updateThrobber();
  }

  function updateThrobber() {
    const active = tabs.find((t) => t.active);
    const loading = active && active.status === "loading";
    const el = $("#throbber");
    if (!el) return;
    if (loading) {
      el.hidden = false;
      if (!throbberTimer) {
        throbberTimer = setInterval(() => {
          spinnerIndex = (spinnerIndex + 1) % SPINNER.length;
          el.textContent = SPINNER[spinnerIndex];
        }, 110);
      }
    } else {
      el.hidden = true;
      if (throbberTimer) {
        clearInterval(throbberTimer);
        throbberTimer = null;
      }
    }
  }

  // -----------------------------------------------------------------------
  // Data loading
  // -----------------------------------------------------------------------

  async function refreshData() {
    try {
      const win = await browser.windows.getCurrent();
      windowId = win.id;
      const allTabs = await browser.tabs.query({ windowId });
      tabs = allTabs.sort((a, b) => a.index - b.index);
      if (cursorId == null || !tabs.some((t) => t.id === cursorId)) {
        const active = tabs.find((t) => t.active);
        cursorId = active ? active.id : tabs.length ? tabs[0].id : null;
      }
      const info = $("#window-info");
      if (info) {
        const active = tabs.find((t) => t.active);
        info.textContent = "WIN " + (win.id % 100) + " · " + tabs.length;
        info.title = win.title || "";
      }
      if (window.NixfoxVim && window.NixfoxVim.setContext) {
        window.NixfoxVim.setContext(
          "WIN " + (win.id % 100) + " · " + tabs.length + (tabs.length === 1 ? " tab" : " tabs")
        );
      }
      try {
        const windows = await browser.windows.getAll({ populate: true, windowTypes: ["normal"] });
        otherWindows = windows
          .filter((w) => w.id !== windowId)
          .map((w) => {
            const wTabs = w.tabs || [];
            const active = wTabs.find((t) => t.active) || wTabs[0];
            return {
              id: w.id,
              title: active ? active.title || active.url || "Window " + w.id : "Window " + w.id,
              tabCount: wTabs.length,
              activeTabId: active ? active.id : null,
            };
          });
      } catch (_e) {
        otherWindows = [];
      }
      render();
    } catch (err) {
      // Window closing or permission hiccup; ignore.
    }
  }

  const refreshDebounced = Nixfox.debounce ? Nixfox.debounce(refreshData, 60) : refreshData;

  // -----------------------------------------------------------------------
  // Actions
  // -----------------------------------------------------------------------

  async function activateTab(tabId) {
    try {
      await browser.tabs.update(tabId, { active: true });
      await browser.windows.update(windowId, { focused: true });
      // Opening a tab from the tree hands keyboard control to the page
      // (Neovim file-tree workflow: Enter opens, leader+h brings the tree back).
      sendBackground({ type: "focusContent" });
    } catch (_e) {}
  }

  async function closeTab(tabId) {
    try {
      await browser.tabs.remove(tabId);
    } catch (_e) {}
  }

  async function togglePin(tabId) {
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;
    try {
      await browser.tabs.update(tabId, { pinned: !tab.pinned });
    } catch (_e) {}
  }

  function toggleCollapse(tabId) {
    if (collapsed.has(tabId)) collapsed.delete(tabId);
    else collapsed.add(tabId);
    saveCollapsed();
    render();
  }

  function saveCollapsed() {
    try {
      browser.storage.local.set({ collapsed: Array.from(collapsed) }).catch(() => {});
    } catch (_e) {}
  }

  async function loadCollapsed() {
    try {
      const data = await browser.storage.local.get({ collapsed: [] });
      if (Array.isArray(data.collapsed)) collapsed = new Set(data.collapsed.map(Number));
    } catch (_e) {}
  }

  function selectedRow() {
    return visibleRows.find((r) =>
      cursorOtherWindowId != null ? r.kind === "window" && r.id === cursorOtherWindowId : r.kind === "tab" && r.id === cursorId
    );
  }

  function moveCursor(delta) {
    if (!visibleRows.length) return;
    let idx = visibleRows.findIndex((r) =>
      cursorOtherWindowId != null ? r.kind === "window" && r.id === cursorOtherWindowId : r.kind === "tab" && r.id === cursorId
    );
    if (idx < 0) idx = 0;
    else idx = (idx + delta + visibleRows.length) % visibleRows.length;
    const row = visibleRows[idx];
    if (row.kind === "tab") {
      cursorId = row.id;
      cursorOtherWindowId = null;
    } else {
      cursorOtherWindowId = row.id;
    }
    render();
    const el = document.querySelector(".sb-row.cursor");
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
  }

  async function activateCursor() {
    const row = selectedRow();
    if (!row) return;
    if (row.kind === "window") {
      const win = otherWindows.find((w) => w.id === row.id);
      if (win) {
        try {
          await browser.windows.update(win.id, { focused: true });
          if (win.activeTabId != null) await browser.tabs.update(win.activeTabId, { active: true });
          sendBackground({ type: "focusContent" });
        } catch (_e) {}
      }
    } else {
      await activateTab(row.id);
    }
  }

  // -----------------------------------------------------------------------
  // Events
  // -----------------------------------------------------------------------

  function isTypingTarget(target) {
    return target && (target.id === "filter" || target.tagName === "INPUT" || target.tagName === "TEXTAREA");
  }

  let pendingSpaceAt = 0;

  function onKeydown(e) {
    if (!e.isTrusted) return; // page-synthesized events never drive NIXFOX
    if (isTypingTarget(e.target)) {
      if (e.target.id === "filter") {
        if (e.key === "Escape") {
          e.preventDefault();
          clearFilter();
          $("#tree").focus();
        } else if (e.key === "Enter") {
          e.preventDefault();
          const first = visibleRows[0];
          if (first) {
            if (first.kind === "tab") activateTab(first.id);
          }
        }
      }
      return;
    }
    if (helpOpen) {
      // Any key closes the help float (? and Escape included).
      e.preventDefault();
      e.stopPropagation();
      toggleHelp(false);
      return;
    }
    if (e.key === ":" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (window.NixfoxVim && window.NixfoxVim.openCommandBar) {
        window.NixfoxVim.openCommandBar("");
      }
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      if (
        e.shiftKey &&
        (e.code === "KeyP" || String(e.key || "").toLowerCase() === "p")
      ) {
        e.preventDefault();
        sendBackground({ type: "palette" });
        return;
      }
      if (e.key === "l" || e.key === "L" || e.key === "ArrowRight" || e.code === "KeyL") {
        e.preventDefault();
        sendBackground({ type: "focusContent" });
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    // Space leader: Space Space opens the palette on the active tab,
    // Space e/h toggles the sidebar, Space t opens the embedded terminal.
    if (e.key === " ") {
      e.preventDefault();
      const now = Date.now();
      if (pendingSpaceAt && now - pendingSpaceAt <= 650) {
        pendingSpaceAt = 0;
        sendBackground({ type: "palette" });
        setTimeout(() => sendBackground({ type: "focusContent" }), 120);
        return;
      }
      pendingSpaceAt = now;
      return;
    }
    if (pendingSpaceAt) {
      const elapsed = Date.now() - pendingSpaceAt;
      pendingSpaceAt = 0;
      if (elapsed < 800) {
        const k = e.key.toLowerCase();
        if (k === "e") {
          e.preventDefault();
          sendBackground({ type: "toggleSidebar" });
          return;
        }
        if (k === "h") {
          e.preventDefault();
          sendBackground({ type: "focusSidebar" });
          return;
        }
        if (k === "t") {
          e.preventDefault();
          sendBackground({ type: "vimCommand", line: "terminal" });
          return;
        }
        if (k === "p") {
          e.preventDefault();
          sendBackground({ type: "palette" });
          setTimeout(() => sendBackground({ type: "focusContent" }), 120);
          return;
        }
      }
    }
    const key = e.key;
    if (key === "j" || key === "ArrowDown") {
      e.preventDefault();
      moveCursor(1);
    } else if (key === "k" || key === "ArrowUp") {
      e.preventDefault();
      moveCursor(-1);
    } else if (key === "g" || key === "Home") {
      e.preventDefault();
      if (visibleRows.length) {
        cursorOtherWindowId = null;
        cursorId = visibleRows[0].kind === "tab" ? visibleRows[0].id : null;
        moveCursor(0);
      }
    } else if (key === "G" || key === "End") {
      e.preventDefault();
      if (visibleRows.length) {
        const last = visibleRows[visibleRows.length - 1];
        cursorOtherWindowId = last.kind === "window" ? last.id : null;
        cursorId = last.kind === "tab" ? last.id : null;
        moveCursor(0);
      }
    } else if (key === "Enter") {
      e.preventDefault();
      activateCursor();
    } else if (key === "x") {
      e.preventDefault();
      const row = selectedRow();
      if (row && row.kind === "tab") closeTab(row.id);
    } else if (key === "p") {
      e.preventDefault();
      const row = selectedRow();
      if (row && row.kind === "tab") togglePin(row.id);
    } else if (key === "h" || key === "ArrowLeft") {
      // neo-tree: collapse an open node, otherwise jump to the parent.
      e.preventDefault();
      const row = selectedRow();
      if (row && row.kind === "tab") {
        const hasKids = tabs.some((t) => t.openerTabId === row.id && !t.pinned);
        if (hasKids && !collapsed.has(row.id)) {
          collapsed.add(row.id);
          saveCollapsed();
          render();
        } else if (row.tab.openerTabId != null && visibleRows.some((r) => r.kind === "tab" && r.id === row.tab.openerTabId)) {
          cursorId = row.tab.openerTabId;
          moveCursor(0);
        }
      }
    } else if (key === "l" || key === "ArrowRight") {
      // neo-tree: expand a closed node, otherwise open the tab.
      e.preventDefault();
      const row = selectedRow();
      if (row && row.kind === "tab" && collapsed.has(row.id)) {
        collapsed.delete(row.id);
        saveCollapsed();
        render();
      } else {
        activateCursor();
      }
    } else if (key === "a") {
      e.preventDefault();
      browser.tabs.create({}).catch(() => {});
    } else if (key === "d") {
      e.preventDefault();
      const row = selectedRow();
      if (row && row.kind === "tab") closeTab(row.id);
    } else if (key === "H") {
      e.preventDefault();
      hideDiscarded = !hideDiscarded;
      render();
    } else if (key === "R") {
      e.preventDefault();
      refreshData();
    } else if (key === "q") {
      e.preventDefault();
      sendBackground({ type: "toggleSidebar" });
    } else if (key === "z") {
      e.preventDefault();
      const row = selectedRow();
      if (row && row.kind === "tab") toggleCollapse(row.id);
    } else if (key === "/") {
      e.preventDefault();
      $("#filter").focus();
      $("#filter").select();
    } else if (key === "t") {
      e.preventDefault();
      browser.tabs.create({}).catch(() => {});
    } else if (key === "r") {
      e.preventDefault();
      refreshData();
    } else if (key === "Escape") {
      if (filterText) {
        e.preventDefault();
        clearFilter();
      } else {
        e.preventDefault();
        sendBackground({ type: "focusContent" });
      }
    } else if (key === "?") {
      e.preventDefault();
      toggleHelp();
    }
  }

  function toggleHelp(force) {
    const el = $("#sb-help");
    if (!el) return;
    helpOpen = typeof force === "boolean" ? force : !helpOpen;
    el.hidden = !helpOpen;
  }

  function clearFilter() {
    filterText = "";
    const input = $("#filter");
    input.value = "";
    $("#filter-clear").classList.remove("visible");
    render();
  }

  function setupTreeEvents() {
    const treeEl = $("#tree");
    window.addEventListener("focus", () => {
      sendBackground({ type: "sidebarFocus", focused: true });
    });
    window.addEventListener("blur", () => {
      sendBackground({ type: "sidebarFocus", focused: false });
    });

    treeEl.addEventListener("click", (e) => {
      const toggleWin = e.target.closest("[data-toggle-windows]");
      if (toggleWin) {
        showOtherWindows = !showOtherWindows;
        render();
        return;
      }
      const fold = e.target.closest("[data-fold]");
      if (fold && !fold.classList.contains("leaf")) {
        e.stopPropagation();
        const id = Number(fold.getAttribute("data-fold"));
        toggleCollapse(id);
        return;
      }
      const closeBtn = e.target.closest("[data-close]");
      if (closeBtn) {
        e.stopPropagation();
        closeTab(Number(closeBtn.getAttribute("data-close")));
        return;
      }
      const otherRow = e.target.closest("[data-window-id]");
      if (otherRow) {
        const id = Number(otherRow.getAttribute("data-window-id"));
        cursorOtherWindowId = id;
        activateCursor();
        render();
        return;
      }
      const row = e.target.closest(".sb-row[data-tab-id]");
      if (row) {
        const id = Number(row.getAttribute("data-tab-id"));
        cursorId = id;
        cursorOtherWindowId = null;
        activateTab(id);
        render();
      }
    });

    treeEl.addEventListener("auxclick", (e) => {
      if (e.button !== 1) return;
      const row = e.target.closest(".sb-row[data-tab-id]");
      if (row) {
        e.preventDefault();
        closeTab(Number(row.getAttribute("data-tab-id")));
      }
    });

    treeEl.addEventListener("contextmenu", (e) => {
      const row = e.target.closest(".sb-row[data-tab-id]");
      if (!row) return;
      const id = Number(row.getAttribute("data-tab-id"));
      cursorId = id;
      render();
    });

    // Drag reorder ---------------------------------------------------------
    treeEl.addEventListener("dragstart", (e) => {
      const row = e.target.closest(".sb-row[data-tab-id]");
      if (!row) return;
      dragTabId = Number(row.getAttribute("data-tab-id"));
      row.classList.add("dragging");
      try {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(dragTabId));
      } catch (_e2) {}
    });

    treeEl.addEventListener("dragend", () => {
      dragTabId = null;
      dragTarget = null;
      treeEl.querySelectorAll(".dragging,.drag-over-above,.drag-over-below").forEach((el) => {
        el.classList.remove("dragging", "drag-over-above", "drag-over-below");
      });
    });

    treeEl.addEventListener("dragover", (e) => {
      if (dragTabId == null) return;
      const row = e.target.closest(".sb-row[data-tab-id]");
      if (!row) return;
      const targetId = Number(row.getAttribute("data-tab-id"));
      if (targetId === dragTabId) return;
      const dragTab = tabs.find((t) => t.id === dragTabId);
      const targetTab = tabs.find((t) => t.id === targetId);
      if (!dragTab || !targetTab || dragTab.pinned !== targetTab.pinned) return;
      e.preventDefault();
      const rect = row.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;
      treeEl.querySelectorAll(".drag-over-above,.drag-over-below").forEach((el) => {
        el.classList.remove("drag-over-above", "drag-over-below");
      });
      row.classList.add(after ? "drag-over-below" : "drag-over-above");
      dragTarget = { id: targetId, after };
    });

    treeEl.addEventListener("drop", async (e) => {
      if (dragTabId == null || !dragTarget) return;
      e.preventDefault();
      const dragTab = tabs.find((t) => t.id === dragTabId);
      const targetTab = tabs.find((t) => t.id === dragTarget.id);
      const target = dragTarget;
      dragTabId = null;
      dragTarget = null;
      if (!dragTab || !targetTab || dragTab.id === targetTab.id) return;
      let newIndex = target.after ? targetTab.index + 1 : targetTab.index;
      // tabs.move index is interpreted against the list after removing the tab.
      if (dragTab.index < newIndex) newIndex -= 1;
      newIndex = Math.max(0, newIndex);
      try {
        await browser.tabs.move(dragTab.id, { index: newIndex });
      } catch (_e2) {}
      refreshData();
    });
  }

  function setupFilter() {
    const input = $("#filter");
    const clear = $("#filter-clear");
    if (window.NixfoxModes) {
      // Held-j chords (shared engine): jk -> leave the filter, jl -> ':' bar.
      window.NixfoxModes.attach(input, {
        onJK: () => $("#tree").focus(),
        onJL: () => {
          $("#tree").focus();
          if (window.NixfoxVim && window.NixfoxVim.openCommandBar) window.NixfoxVim.openCommandBar("");
        },
      });
    }
    input.addEventListener("input", () => {
      filterText = input.value;
      clear.classList.toggle("visible", filterText.length > 0);
      render();
    });
    clear.addEventListener("click", () => {
      clearFilter();
      input.focus();
    });
  }

  function setupToolbar() {
    $("#new-tab").addEventListener("click", () => {
      browser.tabs.create({}).catch(() => {});
    });
  }

  function setupTabsListeners() {
    const refreshSoft = () => refreshDebounced();
    browser.tabs.onCreated.addListener(refreshSoft);
    browser.tabs.onRemoved.addListener((tabId) => {
      if (cursorId === tabId) cursorId = null;
      refreshDebounced();
    });
    browser.tabs.onMoved.addListener(refreshSoft);
    browser.tabs.onActivated.addListener(({ tabId }) => {
      cursorId = tabId;
      cursorOtherWindowId = null;
      refreshDebounced();
    });
    browser.tabs.onAttached.addListener(refreshSoft);
    browser.tabs.onDetached.addListener(refreshSoft);
    browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (
        changeInfo.title !== undefined ||
        changeInfo.favIconUrl !== undefined ||
        changeInfo.status !== undefined ||
        changeInfo.audible !== undefined ||
        changeInfo.mutedInfo !== undefined ||
        changeInfo.pinned !== undefined ||
        changeInfo.url !== undefined
      ) {
        refreshDebounced();
      }
    });
    if (browser.windows && browser.windows.onFocusChanged) {
      browser.windows.onFocusChanged.addListener(refreshSoft);
    }
  }

  function setupPortAndState() {
    browser.runtime.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "stateChanged" && msg.payload && msg.payload.ok) applyTheme(msg.payload);
    });
    try {
      const port = browser.runtime.connect({ name: "sidebar" });
      port.onMessage.addListener((msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "focus-tree") {
          if (window.NixfoxVim && window.NixfoxVim.isCommandOpen && window.NixfoxVim.isCommandOpen()) {
            return;
          }
          const treeEl = $("#tree");
          if (treeEl) {
            try { window.focus(); } catch (_e) {}
            treeEl.focus();
          }
          return;
        }
        if (msg.type === "stateChanged" && msg.payload && msg.payload.ok) applyTheme(msg.payload);
        else if (msg.type === "overlay") {
          if (msg.action === "mru") {
            mruHud = msg.payload;
            renderMruHud();
          } else if (msg.action === "mru-hide") {
            mruHud = null;
            renderMruHud();
          }
        }
      });
    } catch (_e) {}
  }

  function renderMruHud() {
    const hud = $("#mru-hud");
    if (!hud) return;
    if (!mruHud || !Array.isArray(mruHud.items) || mruHud.items.length <= 1) {
      hud.hidden = true;
      hud.innerHTML = "";
      return;
    }
    hud.hidden = false;
    hud.innerHTML =
      '<div class="mru-title">◈ RECENT TABS // MRU ◈</div>' +
      mruHud.items
        .map((tab, i) => {
          const sel = i === mruHud.selected ? " sel" : "";
          return (
            '<div class="sb-mru-row' +
            sel +
            '" data-mru-tab-id="' +
            tab.id +
            '"><span class="mru-rank">' +
            (i === mruHud.selected ? "▸" : " ") +
            String(i + 1).padStart(2, "0") +
            '</span><span class="mru-text">' +
            Nixfox.escapeHtml(tab.title || tab.url || "(untitled)") +
            "</span></div>"
          );
        })
        .join("");
    hud.querySelectorAll("[data-mru-tab-id]").forEach((row) => {
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        const tabId = Number(row.getAttribute("data-mru-tab-id"));
        sendBackground({ type: "mruCommitTo", tabId });
      });
    });
  }

  async function loadContainers() {
    try {
      if (browser.contextualIdentities) {
        const list = await browser.contextualIdentities.query({});
        for (const item of list) containers.set(item.cookieStoreId, item.name);
      }
    } catch (_e) {}
  }

  async function init() {
    await Promise.all([loadCollapsed(), loadContainers(), refreshState()]);
    setupPortAndState();
    setupFilter();
    setupToolbar();
    setupTreeEvents();
    setupTabsListeners();
    document.addEventListener("keydown", onKeydown, true);
    await refreshData();
    $("#tree").focus();
  }

  init();
})();
