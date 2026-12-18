/* NIXFOX settings page: TUI-style editor for every customisable option.
 * Keys: j/k move, Tab/H switch column, h/l or arrows adjust, Enter/Space edit,
 * / search (jk or Esc back to normal), R reset row, ? help, q/Esc close.
 * Mouse: click categories/rows/toggles, drag sliders. Only TRUSTED events act.
 * All text is placed with textContent (no innerHTML), values are validated by
 * the schema here, by the background (sender-checked) and by the native host.
 */
(function () {
  "use strict";

  const Nixfox = window.Nixfox;
  const SS = window.NixfoxSettingsSchema;
  const Modes = window.NixfoxModes;
  const $ = (sel) => document.querySelector(sel);

  const st = {
    ci: 0, // category index
    ri: 0, // row cursor (in the visible list)
    col: "rows", // "cats" | "rows"
    mode: "normal", // normal | search | edit | key | list | menu | help
    query: "",
    values: {},
    defaults: {},
    savedMap: {},
    savedPath: "",
    saveError: "",
    themes: [],
    engines: [],
    unsaved: new Set(),
    rowErr: {},
    msg: "",
    msgBad: false,
    pinned: new Set(),
    edit: null, // {id}
    capture: null, // id
    list: null, // {id, idx, adding}
    popup: null, // {id|null, title, items, idx, filter, onPick}
    pendingD: 0,
  };

  const collapsedKey = "nixfoxSettingsPos";
  const cats = SS.categories;

  // ---------------------------------------------------------------- helpers
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === "class") n.className = v;
        else if (k === "text") n.textContent = v;
        else if (k.startsWith("data-")) n.setAttribute(k, String(v));
        else n[k] = v;
      }
    }
    for (const kid of kids) if (kid != null) n.append(kid);
    return n;
  }

  function send(message) {
    try {
      return browser.runtime.sendMessage(message).catch((e) => ({ ok: false, error: String(e) }));
    } catch (e) {
      return Promise.resolve({ ok: false, error: String(e) });
    }
  }

  function same(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function isChanged(s) {
    if (s.type === "action" || s.type === "layouts" || s.type === "hostmap") return false;
    return !same(st.values[s.id], st.defaults[s.id]);
  }

  function setMsg(text, bad) {
    st.msg = text;
    st.msgBad = !!bad;
    renderStatus();
  }

  function fmtValue(s, v) {
    if (s.type === "bool") return v ? "on" : "off";
    if (s.type === "enum") {
      const list = optionsOf(s);
      const hit = list.find((o) => o.value === v);
      return hit ? hit.label : String(v == null ? "" : v);
    }
    if (s.type === "float") return String(Math.round(Number(v) * 100) / 100);
    if (s.type === "key") return v === " " ? "SPC" : String(v);
    return String(v == null ? "" : v);
  }

  function optionsOf(s) {
    if (s.apply === "theme") return st.themes;
    if (s.apply === "engine") return st.engines.map((n) => ({ value: n, label: n }));
    return s.options || [];
  }

  // ------------------------------------------------------------------- rows
  function visibleRows() {
    if (st.query.trim()) {
      const scored = [];
      for (const s of SS.settings) {
        const sc = Nixfox.fuzzyScore(st.query, s.label + " " + s.cat + " " + s.id);
        if (sc != null) scored.push([sc, s]);
      }
      scored.sort((a, b) => b[0] - a[0]);
      return scored.map((x) => x[1]);
    }
    return SS.settings.filter((s) => s.cat === cats[st.ci]);
  }

  function curRow() {
    const rows = visibleRows();
    return rows[Math.min(st.ri, rows.length - 1)] || null;
  }

  // ------------------------------------------------------------------ apply
  function pinnedMsg(s) {
    setMsg(s.label + ": pinned in .nix — edit the .nix file", true);
    return false;
  }

  // Prefs / search engine are applied by THIS page through browser.nixfox (the
  // experiment refuses every other caller); the background only persists them.
  async function commit(s, value) {
    if (s.apply === "pref" || s.apply === "engine") {
      let r;
      try {
        r = s.apply === "pref" ? await browser.nixfox.prefSet(s.pref, value) : await browser.nixfox.setDefaultEngine(String(value));
      } catch (e) {
        return { ok: false, error: String(e) };
      }
      if (!r || !r.ok) return { ok: false, error: (r && r.error) || "refused" };
      return await send({ type: "settingsPersist", id: s.id, value });
    }
    return await send({ type: "settingsApply", id: s.id, value });
  }

  async function apply(s, value) {
    if (st.pinned.has(s.id)) return pinnedMsg(s);
    const prev = st.values[s.id];
    const chk = s.apply === "engine"
      ? (st.engines.includes(value) ? { ok: true, value } : { ok: false, error: "unknown engine" })
      : SS.check(s.id, value);
    if (!chk.ok) {
      st.rowErr[s.id] = chk.error;
      setMsg(s.label + ": " + chk.error, true);
      render();
      return false;
    }
    st.values[s.id] = chk.value;
    delete st.rowErr[s.id];
    render();
    const res = await commit(s, chk.value);
    if (!res || !res.ok) {
      st.values[s.id] = prev;
      st.rowErr[s.id] = (res && res.error) || "refused";
      setMsg(s.label + ": " + st.rowErr[s.id], true);
      render();
      return false;
    }
    afterSave(s, res);
    render();
    return true;
  }

  function afterSave(s, res) {
    if (res.saved) {
      st.unsaved.delete(s.id);
      if (res.path) st.savedPath = res.path;
      setMsg(savedText(), false);
    } else if (res.skipped) {
      setMsg("applied live (not persisted to Nix)", false);
    } else {
      st.unsaved.add(s.id);
      setMsg("applied live, NOT saved: " + (res.saveError || "native host unavailable"), true);
    }
  }

  function savedText() {
    const p = (st.savedPath || "~/dotfiles/firefox/settings.json").replace(/^\/Users\/[^/]+\//, "~/").replace(/^\/home\/[^/]+\//, "~/");
    return "saved to " + p + " — commit & switch to make permanent";
  }

  async function reset(s) {
    if (s.type === "action") return;
    if (st.pinned.has(s.id)) return pinnedMsg(s);
    let res;
    if (s.apply === "pref" || s.apply === "engine") {
      let r = null;
      try {
        r = s.apply === "pref" ? await browser.nixfox.prefClear(s.pref)
          : (st.engines.includes(st.defaults[s.id]) ? await browser.nixfox.setDefaultEngine(st.defaults[s.id]) : { ok: true });
      } catch (e) {
        r = { ok: false, error: String(e) };
      }
      res = r && r.ok ? await send({ type: "settingsPersist", id: s.id, clear: true }) : { ok: false, error: (r && r.error) || "refused" };
    } else {
      res = await send({ type: "settingsReset", id: s.id });
    }
    if (!res || !res.ok) {
      st.rowErr[s.id] = (res && res.error) || "reset failed";
      setMsg(s.label + ": " + st.rowErr[s.id], true);
      render();
      return;
    }
    delete st.rowErr[s.id];
    await reloadValues(s.id);
    afterSave(s, res);
    render();
  }

  async function reloadValues(onlyId) {
    const res = await send({ type: "settingsLoad" });
    if (!res || !res.ok) return;
    if (onlyId) {
      st.values[onlyId] = res.values[onlyId];
    } else {
      st.values = res.values;
    }
    st.defaults = res.defaults;
    st.pinned = new Set(res.pinned || []);
    st.savedMap = res.saved || {};
    st.themes = res.themes || st.themes;
    st.engines = res.engines || st.engines;
    st.savedPath = res.savedPath || st.savedPath;
    st.saveError = res.saveError || "";
  }

  // --------------------------------------------------------------- adjusting
  function step(s, dir) {
    const v = st.values[s.id];
    if (s.type === "bool") return apply(s, !v);
    if (s.type === "int" || s.type === "float") {
      const stp = s.step || 1;
      let n = Number(v) + dir * stp;
      n = Math.min(s.max, Math.max(s.min, Math.round(n * 1000) / 1000));
      return apply(s, n);
    }
    if (s.type === "enum") {
      const list = optionsOf(s);
      if (!list.length) return null;
      let i = list.findIndex((o) => o.value === v);
      i = (i + dir + list.length) % list.length;
      return apply(s, list[i].value);
    }
    return null;
  }

  function adjustable(s) {
    return ["bool", "int", "float", "enum"].includes(s.type);
  }

  function activate(s) {
    if (st.pinned.has(s.id) && s.type !== "action") return pinnedMsg(s);
    switch (s.type) {
      case "bool":
        return apply(s, !st.values[s.id]);
      case "int":
      case "float":
        return step(s, 1);
      case "enum":
        return openEnum(s);
      case "text":
        st.mode = "edit";
        st.edit = { id: s.id };
        return render();
      case "key":
        st.mode = "key";
        st.capture = s.id;
        setMsg("press the new key for “" + s.label + "” (Esc cancels)", false);
        return render();
      case "list-enum":
      case "list-text":
      case "layouts":
      case "hostmap":
        st.mode = "list";
        st.list = { id: s.id, idx: 0, adding: false };
        return render();
      case "action":
        return runAction(s);
      default:
        return null;
    }
  }

  async function runAction(s) {
    if (s.id === "action.extensions") {
      const res = await send({ type: "settingsAction", action: "extensions" });
      setMsg(res && res.ok ? "extension manager opened in the page" : "extensions: " + ((res && res.error) || "failed"), !(res && res.ok));
    }
  }

  // ----------------------------------------------------------------- popups
  function openEnum(s) {
    const items = optionsOf(s);
    const cur = items.findIndex((o) => o.value === st.values[s.id]);
    openPopup({ title: s.label, items, idx: Math.max(0, cur), cur: st.values[s.id], onPick: (o) => apply(s, o.value) });
  }

  function openPopup(p) {
    st.popup = Object.assign({ filter: "", typing: false }, p);
    st.mode = "menu";
    render();
  }

  function closePopup() {
    st.popup = null;
    st.mode = st.list ? "list" : "normal";
    render();
  }

  function popupItems() {
    const p = st.popup;
    if (!p.filter) return p.items;
    return p.items
      .map((o) => [Nixfox.fuzzyScore(p.filter, o.label), o])
      .filter((x) => x[0] != null)
      .sort((a, b) => b[0] - a[0])
      .map((x) => x[1]);
  }

  // ------------------------------------------------------------------ lists
  function listItems(s) {
    const v = st.values[s.id];
    return Array.isArray(v) ? v : [];
  }

  function listLabel(s, item) {
    if (s.type === "list-enum") {
      const o = (s.options || []).find((x) => x.value === item);
      return o ? o.label : String(item);
    }
    return String(item);
  }

  async function listDelete(s) {
    const items = listItems(s).slice();
    const i = st.list.idx;
    if (i < 0 || i >= items.length) return;
    if (s.type === "layouts") {
      const res = await browser.nixfox.tileDeleteLayout(items[i]).catch((e) => ({ ok: false, error: String(e) }));
      if (res && res.ok) { await reloadValues(s.id); setMsg("layout deleted", false); } else setMsg((res && res.error) || "delete failed", true);
    } else if (s.type === "hostmap") {
      const res = await send({ type: "settingsAction", action: "hostRemove", host: items[i] });
      if (res && res.ok) { await reloadValues(s.id); setMsg("host removed", false); } else setMsg((res && res.error) || "remove failed", true);
    } else {
      items.splice(i, 1);
      await apply(s, items);
    }
    st.list.idx = Math.max(0, Math.min(st.list.idx, listItems(s).length - 1));
    render();
  }

  async function listMove(s, dir) {
    if (s.type !== "list-enum" && s.type !== "list-text") return;
    const items = listItems(s).slice();
    const i = st.list.idx;
    const j = i + dir;
    if (j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j], items[i]];
    st.list.idx = j;
    await apply(s, items);
  }

  function listAdd(s) {
    if (s.type === "list-enum") {
      const have = new Set(listItems(s));
      const items = (s.options || []).filter((o) => !have.has(o.value));
      if (!items.length) return setMsg("nothing left to add", true);
      openPopup({ title: "add to " + s.label, items, idx: 0, onPick: (o) => apply(s, listItems(s).concat([o.value])) });
    } else if (s.type === "list-text") {
      st.list.adding = true;
      render();
    }
  }

  // ----------------------------------------------------------------- render
  function render() {
    renderCats();
    renderRows();
    renderPopup();
    renderHelpline();
    renderStatus();
    const main = $("#main");
    main.className = st.col === "cats" ? "col-cats" : "col-rows";
  }

  function changedIn(cat) {
    return SS.settings.filter((s) => s.cat === cat && isChanged(s)).length;
  }

  function renderCats() {
    const box = $("#cats");
    box.textContent = "";
    cats.forEach((c, i) => {
      if (c.startsWith("Firefox: ") && !cats[i - 1].startsWith("Firefox: ")) box.append(el("div", { class: "catgap" }));
      const n = changedIn(c);
      const row = el("div", { class: "cat" + (i === st.ci && !st.query ? " sel" : ""), "data-cat": i },
        el("span", { text: c }), el("span", { class: "n", text: n ? "●" + n : "" }));
      box.append(row);
    });
  }

  function renderRows() {
    const box = $("#rows");
    const keepTop = box.scrollTop;
    box.textContent = "";
    const rows = visibleRows();
    st.ri = Math.max(0, Math.min(st.ri, rows.length - 1));
    if (!rows.length) box.append(el("div", { class: "row" }, el("span"), el("span", { class: "dim", text: "no matching settings" })));
    rows.forEach((s, i) => box.append(buildRow(s, i === st.ri)));
    box.scrollTop = keepTop;
    const sel = box.querySelector(".row.sel");
    if (sel) sel.scrollIntoView({ block: "nearest" });
    const input = box.querySelector("input.inline");
    if (input) {
      input.focus();
      if (st.edit) input.select();
    }
  }

  function buildRow(s, selected) {
    const changed = isChanged(s);
    const row = el("div", { class: "row" + (selected ? " sel" : "") + (changed ? " changed" : "") + (st.pinned.has(s.id) ? " pinned" : ""), "data-id": s.id });
    row.append(el("span", { class: "mark", text: changed ? "●" : "", title: changed ? "changed from the Nix default — click to reset" : "", "data-act": "reset" }));
    const lab = el("span", { class: "lab", text: s.label });
    row.append(lab);
    const ctl = el("span", { class: "ctl" });
    const v = st.values[s.id];
    if (st.query.trim()) ctl.append(el("span", { class: "catname", text: s.cat + " ·" }));
    switch (s.type) {
      case "bool":
        ctl.append(el("span", { class: "toggle" + (v ? " on" : ""), text: v ? " ON " : " off", "data-act": "toggle" }));
        break;
      case "int":
      case "float": {
        const frac = Math.max(0, Math.min(1, (Number(v) - s.min) / (s.max - s.min || 1)));
        const track = el("span", { class: "slider", "data-act": "slider", "data-min": s.min, "data-max": s.max, "data-step": s.step || 1 },
          el("span", { class: "fill" }));
        track.firstChild.style.width = (frac * 100).toFixed(1) + "%";
        ctl.append(track, el("span", { class: "slider-val val", text: fmtValue(s, v) }));
        break;
      }
      case "enum":
        ctl.append(el("span", { class: "arrow", text: "‹", "data-act": "prev" }),
          el("span", { class: "enum val", text: fmtValue(s, v), "data-act": "enum" }),
          el("span", { class: "arrow", text: "›", "data-act": "next" }));
        break;
      case "text":
        if (st.edit && st.edit.id === s.id) {
          const inp = el("input", { class: "inline", type: "text", value: String(v == null ? "" : v), spellcheck: false });
          inp.setAttribute("autocomplete", "off");
          inp.addEventListener("keydown", onEditKey);
          ctl.append(inp);
        } else {
          ctl.append(el("span", { class: "val", text: String(v) === "" ? "(empty)" : String(v), "data-act": "edit" }));
        }
        break;
      case "key":
        ctl.append(el("span", { class: "key" + (st.capture === s.id ? " capturing" : ""), text: st.capture === s.id ? "press a key…" : fmtValue(s, v), "data-act": "key" }));
        break;
      case "action":
        ctl.append(el("span", { class: "toggle", text: "[ " + (s.actionLabel || "run") + " ]", "data-act": "action" }));
        break;
      default:
        ctl.append(el("span", { class: "dim", text: Array.isArray(v) ? v.length + " item" + (v.length === 1 ? "" : "s") : "", "data-act": "list" }));
    }
    row.append(ctl);
    row.append(el("span"));
    if (["list-enum", "list-text", "layouts", "hostmap"].includes(s.type)) row.append(buildItems(s, selected));
    if (st.pinned.has(s.id)) row.append(el("span", { class: "err", text: "pinned in .nix — edit the .nix file" }));
    if (st.rowErr[s.id]) row.append(el("span", { class: "err", text: "! " + st.rowErr[s.id] }));
    return row;
  }

  function buildItems(s, rowSelected) {
    const wrap = el("div", { class: "items" });
    const items = listItems(s);
    const inList = st.list && st.list.id === s.id;
    items.forEach((it, i) => {
      const line = el("div", { class: "item" + (inList && st.list.idx === i ? " sel" : ""), "data-idx": i },
        el("span", { text: (i + 1) + ". " + listLabel(s, it) }), el("span", { class: "del", text: "✕", "data-act": "del" }));
      wrap.append(line);
    });
    if (!items.length) wrap.append(el("div", { class: "empty", text: "(empty)" }));
    if (inList && st.list.adding) {
      const inp = el("input", { class: "inline", type: "text", placeholder: "new entry, Enter adds", spellcheck: false });
      inp.addEventListener("keydown", onAddKey);
      wrap.append(inp);
      setTimeout(() => inp.focus(), 0);
    }
    return wrap;
  }

  function renderPopup() {
    const box = $("#popup");
    box.textContent = "";
    if (!st.popup) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const p = st.popup;
    const list = popupItems();
    p.idx = Math.max(0, Math.min(p.idx, list.length - 1));
    const inp = el("input", { type: "text", placeholder: "/ to filter", spellcheck: false, value: p.filter });
    inp.addEventListener("input", () => { p.filter = inp.value; p.idx = 0; renderPopupList(); });
    inp.addEventListener("keydown", onPopupInputKey);
    if (Modes) Modes.attach(inp, { onJK: () => { inp.blur(); p.typing = false; renderStatus(); } });
    inp.addEventListener("focus", () => { p.typing = true; renderStatus(); });
    inp.addEventListener("blur", () => { p.typing = false; renderStatus(); });
    const ul = el("div", { class: "list", id: "popup-list" });
    box.append(el("div", { class: "box" }, el("h3", { text: p.title }), inp, ul));
    renderPopupList();
    if (p.typing) inp.focus();
  }

  function renderPopupList() {
    const p = st.popup;
    const ul = $("#popup-list");
    if (!p || !ul) return;
    ul.textContent = "";
    const list = popupItems();
    p.idx = Math.max(0, Math.min(p.idx, list.length - 1));
    list.forEach((o, i) => {
      ul.append(el("div", { class: "opt" + (i === p.idx ? " sel" : "") + (p.cur !== undefined && o.value === p.cur ? " cur" : ""), text: o.label, "data-i": i }));
    });
    const sel = ul.querySelector(".sel");
    if (sel) sel.scrollIntoView({ block: "nearest" });
  }

  function modeLabel() {
    if (st.popup) return st.popup.typing ? "INSERT" : "MENU";
    return { normal: "NORMAL", search: "INSERT", edit: "INSERT", key: "KEY", list: "LIST", help: "HELP" }[st.mode] || "NORMAL";
  }

  function renderStatus() {
    const bar = $("#status");
    bar.textContent = "";
    const label = modeLabel();
    const changed = SS.settings.filter(isChanged).length;
    bar.append(
      el("span", { class: "mode" + (label === "INSERT" ? " insert" : ""), text: " " + label + " " }),
      el("span", { text: st.query.trim() ? "search: " + st.query : cats[st.ci] }),
      el("span", { class: "legend", text: "● = differs from Nix default" }),
      el("span", { class: "cnt", text: changed + " changed" + (st.unsaved.size ? " · " + st.unsaved.size + " unsaved" : "") }),
      el("span", { class: "msg" + (st.msgBad ? " bad" : ""), id: "status-msg", text: st.msg || (st.saveError ? "settings.json unavailable: " + st.saveError : "j/k move · h/l adjust · Enter edit · / search · R reset · ? help · q close") })
    );
  }

  function renderHelpline() {
    const s = curRow();
    $("#helpline").textContent = s ? (s.help || "") + (s.id ? "   [" + s.id + "]" : "") : "";
  }

  function renderHelp() {
    const box = $("#help");
    box.textContent = "";
    if (st.mode !== "help") {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const lines = [
      ["j / k  ↓ ↑", "move row (or category)"],
      ["Tab / H / l", "switch between categories and settings"],
      ["h / l  ← →", "adjust slider, toggle, cycle enum"],
      ["Enter / Space", "edit: toggle, open list, type text, record key"],
      ["/", "search all settings (jk or Esc back to normal)"],
      ["R", "reset the row to its Nix default"],
      ["gg / G", "first / last row"],
      ["lists", "a add · dd delete · J/K reorder · Esc done"],
      ["keys", "Enter, press the new key, Esc cancels"],
      ["?", "this help"],
      ["q / Esc", "close (Esc first leaves popups and search)"],
      ["mouse", "click rows/toggles/categories, drag sliders, ● resets"],
    ];
    box.append(el("div", { class: "box" }, el("h3", { text: "NIXFOX settings keys" }),
      ...lines.map(([k, d]) => el("div", { class: "line" }, el("b", { text: k }), el("span", { text: d })))));
  }

  // ------------------------------------------------------------------- keys
  function moveRow(delta) {
    const rows = visibleRows();
    st.ri = Math.max(0, Math.min(rows.length - 1, st.ri + delta));
    render();
  }

  function selectCat(i) {
    st.ci = Math.max(0, Math.min(cats.length - 1, i));
    st.ri = 0;
    st.query = "";
    $("#search").value = "";
    try { browser.storage.local.set({ [collapsedKey]: st.ci }); } catch (_e) {}
    render();
  }

  function enterSearch() {
    st.mode = "search";
    renderStatus();
    $("#search").focus();
  }

  function leaveSearch() {
    $("#search").blur();
    st.mode = "normal";
    st.col = "rows";
    st.ri = 0;
    render();
  }

  function closePage() {
    send({ type: "settingsClose" }).then((res) => {
      if (!res || !res.ok) window.close();
    });
  }

  function onEditKey(e) {
    if (!e.isTrusted) return;
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const s = SS.byId[st.edit.id];
      const value = e.target.value;
      st.edit = null;
      st.mode = "normal";
      apply(s, value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      st.edit = null;
      st.mode = "normal";
      render();
    }
  }

  function onAddKey(e) {
    if (!e.isTrusted) return;
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const s = SS.byId[st.list.id];
      const value = e.target.value.trim();
      st.list.adding = false;
      if (value) apply(s, listItems(s).concat([value]));
      else render();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      st.list.adding = false;
      render();
    }
  }

  function onPopupInputKey(e) {
    if (!e.isTrusted) return;
    const p = st.popup;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (p.filter) { p.filter = ""; e.target.value = ""; p.idx = 0; renderPopupList(); }
      e.target.blur();
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      popupPick();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      p.idx += e.key === "ArrowDown" ? 1 : -1;
      renderPopupList();
    }
  }

  function popupPick() {
    const p = st.popup;
    const list = popupItems();
    const o = list[p.idx];
    closePopup();
    if (o) p.onPick(o);
  }

  function onSearchKey(e) {
    if (!e.isTrusted) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      leaveSearch();
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      leaveSearch();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveRow(e.key === "ArrowDown" ? 1 : -1);
    }
  }

  function onKey(e) {
    if (!e.isTrusted) return;
    const t = e.target;
    if (t && t.tagName === "INPUT") return; // inputs own their keys
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key;
    if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta") return;

    if (st.mode === "key") {
      e.preventDefault();
      e.stopPropagation();
      const id = st.capture;
      st.capture = null;
      st.mode = "normal";
      if (key === "Escape") {
        setMsg("cancelled", false);
        return render();
      }
      apply(SS.byId[id], key);
      return;
    }

    if (st.mode === "help") {
      e.preventDefault();
      if (key === "Escape" || key === "?" || key === "q") { st.mode = "normal"; renderHelp(); renderStatus(); }
      return;
    }

    if (st.mode === "menu" && st.popup) {
      e.preventDefault();
      e.stopPropagation();
      const p = st.popup;
      if (key === "Escape" || key === "q") return closePopup();
      if (key === "j" || key === "ArrowDown") { p.idx += 1; return renderPopupList(); }
      if (key === "k" || key === "ArrowUp") { p.idx -= 1; return renderPopupList(); }
      if (key === "g") { p.idx = 0; return renderPopupList(); }
      if (key === "G") { p.idx = 1e9; return renderPopupList(); }
      if (key === "Enter" || key === " ") return popupPick();
      if (key === "/" || key === "i") { p.typing = true; const inp = $("#popup input"); if (inp) inp.focus(); return; }
      return;
    }

    if (st.mode === "list" && st.list) {
      const s = SS.byId[st.list.id];
      const items = listItems(s);
      e.preventDefault();
      e.stopPropagation();
      if (key === "Escape" || key === "h" || key === "q") { st.mode = "normal"; st.list = null; return render(); }
      if (key === "j" || key === "ArrowDown") { st.list.idx = Math.min(items.length - 1, st.list.idx + 1); return render(); }
      if (key === "k" || key === "ArrowUp") { st.list.idx = Math.max(0, st.list.idx - 1); return render(); }
      if (key === "J") return listMove(s, 1);
      if (key === "K") return listMove(s, -1);
      if (key === "a" || key === "o") return listAdd(s);
      if (key === "x" || key === "Delete") return listDelete(s);
      if (key === "d") {
        const now = performance.now();
        if (st.pendingD && now - st.pendingD < 800) { st.pendingD = 0; return listDelete(s); }
        st.pendingD = now;
      }
      return;
    }

    // ---- normal mode
    const s = curRow();
    const consume = () => { e.preventDefault(); e.stopPropagation(); };
    switch (key) {
      case "Escape":
        consume();
        if (st.query) { st.query = ""; $("#search").value = ""; st.ri = 0; return render(); }
        return closePage();
      case "q":
        consume();
        return closePage();
      case "?":
        consume();
        st.mode = "help";
        renderHelp();
        return renderStatus();
      case "/":
        consume();
        return enterSearch();
      case "Tab":
        consume();
        st.col = st.col === "rows" ? "cats" : "rows";
        return render();
      case "H":
        consume();
        st.col = "cats";
        return render();
      case "j":
      case "ArrowDown":
        consume();
        if (st.col === "cats" && !st.query) return selectCat(st.ci + 1);
        return moveRow(1);
      case "k":
      case "ArrowUp":
        consume();
        if (st.col === "cats" && !st.query) return selectCat(st.ci - 1);
        return moveRow(-1);
      case "g":
        consume();
        if (st.pendingG && performance.now() - st.pendingG < 800) {
          st.pendingG = 0;
          if (st.col === "cats" && !st.query) return selectCat(0);
          st.ri = 0;
          return render();
        }
        st.pendingG = performance.now();
        return;
      case "G":
        consume();
        if (st.col === "cats" && !st.query) return selectCat(cats.length - 1);
        st.ri = 1e9;
        return render();
      case "h":
      case "ArrowLeft":
        consume();
        if (st.col === "rows" && s && adjustable(s)) return step(s, -1);
        st.col = "cats";
        return render();
      case "l":
      case "ArrowRight":
        consume();
        if (st.col === "cats") { st.col = "rows"; return render(); }
        if (s && adjustable(s)) return step(s, 1);
        return s ? activate(s) : null;
      case "Enter":
      case " ":
        consume();
        if (st.col === "cats") { st.col = "rows"; return render(); }
        return s ? activate(s) : null;
      case "R":
        consume();
        return s ? reset(s) : null;
      default:
    }
  }

  // ------------------------------------------------------------------ mouse
  function rowOf(node) {
    const r = node.closest && node.closest(".row[data-id]");
    return r ? SS.byId[r.getAttribute("data-id")] : null;
  }

  function selectRowById(id) {
    const i = visibleRows().findIndex((s) => s.id === id);
    if (i >= 0) st.ri = i;
    st.col = "rows";
  }

  function onClick(e) {
    if (!e.isTrusted) return;
    const t = e.target;
    if (st.popup) {
      const opt = t.closest && t.closest(".opt");
      if (opt) { st.popup.idx = Number(opt.getAttribute("data-i")); return popupPick(); }
      if (t.id === "popup") return closePopup();
      return;
    }
    if (st.mode === "help") { st.mode = "normal"; renderHelp(); return renderStatus(); }
    if (t.id === "btn-close") return closePage();
    if (t.id === "btn-help") { st.mode = "help"; renderHelp(); return renderStatus(); }
    const cat = t.closest && t.closest(".cat");
    if (cat) { st.col = "cats"; return selectCat(Number(cat.getAttribute("data-cat"))); }
    const s = rowOf(t);
    if (!s) return;
    const act = t.getAttribute && t.getAttribute("data-act");
    const wasSel = visibleRows()[st.ri] === s;
    selectRowById(s.id);
    if (st.mode === "list") { st.mode = "normal"; st.list = null; }
    const item = t.closest(".item");
    if (item && ["list-enum", "list-text", "layouts", "hostmap"].includes(s.type)) {
      st.mode = "list";
      st.list = { id: s.id, idx: Number(item.getAttribute("data-idx")), adding: false };
      if (act === "del") return listDelete(s);
      return render();
    }
    switch (act) {
      case "reset": return reset(s);
      case "toggle": return apply(s, !st.values[s.id]);
      case "prev": return step(s, -1);
      case "next": return step(s, 1);
      case "enum": return openEnum(s);
      case "edit": return activate(s);
      case "key": return activate(s);
      case "action": return activate(s);
      case "list": return activate(s);
      case "slider": return; // handled on pointerdown
      default:
        if (!wasSel) return render();
        return null;
    }
  }

  function sliderValue(track, clientX) {
    const r = track.getBoundingClientRect();
    const min = Number(track.getAttribute("data-min"));
    const max = Number(track.getAttribute("data-max"));
    const stp = Number(track.getAttribute("data-step")) || 1;
    const frac = Math.max(0, Math.min(1, (clientX - r.left) / (r.width || 1)));
    let v = min + frac * (max - min);
    v = Math.round(v / stp) * stp;
    return Math.min(max, Math.max(min, Math.round(v * 1000) / 1000));
  }

  function onPointerDown(e) {
    if (!e.isTrusted || e.button !== 0) return;
    const track = e.target.closest && e.target.closest(".slider");
    if (!track) return;
    const s = rowOf(track);
    if (!s) return;
    e.preventDefault();
    selectRowById(s.id);
    const fill = track.firstChild;
    const val = track.parentNode.querySelector(".slider-val");
    let latest = sliderValue(track, e.clientX);
    const show = (v) => {
      fill.style.width = (((v - s.min) / (s.max - s.min)) * 100).toFixed(1) + "%";
      val.textContent = fmtValue(s, v);
    };
    show(latest);
    try { track.setPointerCapture(e.pointerId); } catch (_e) {}
    const move = (ev) => {
      if (!ev.isTrusted) return;
      latest = sliderValue(track, ev.clientX);
      show(latest);
    };
    const up = (ev) => {
      track.removeEventListener("pointermove", move);
      track.removeEventListener("pointerup", up);
      track.removeEventListener("pointercancel", up);
      if (!ev.isTrusted) return;
      apply(s, latest);
    };
    track.addEventListener("pointermove", move);
    track.addEventListener("pointerup", up);
    track.addEventListener("pointercancel", up);
  }

  // ------------------------------------------------------------------- init
  function applyPayload(payload) {
    if (!payload || !payload.ok) return;
    if (Nixfox.applyTheme) Nixfox.applyTheme(document.documentElement, payload.theme, payload.state && payload.state.knobs);
    if (payload.state && payload.state.knobs) {
      for (const s of SS.settings) {
        if (s.apply === "knob" && payload.state.knobs[s.knob] !== undefined) st.values[s.id] = payload.state.knobs[s.knob];
        if (s.apply === "preset") st.values[s.id] = payload.state.knobs.preset;
      }
      if (payload.state.theme) st.values.theme = payload.state.theme;
    }
  }

  async function init() {
    const search = $("#search");
    search.addEventListener("input", () => {
      st.query = search.value;
      st.ri = 0;
      render();
    });
    search.addEventListener("keydown", onSearchKey);
    search.addEventListener("focus", () => { st.mode = "search"; renderStatus(); });
    if (Modes) Modes.attach(search, { onJK: () => leaveSearch() });
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    try {
      browser.runtime.onMessage.addListener((msg) => {
        if (msg && msg.type === "stateChanged") { applyPayload(msg.payload); render(); }
      });
    } catch (_e) {}

    let payload = null;
    try { payload = await send({ type: "getState" }); } catch (_e) {}
    if (window.NixfoxBoot) window.NixfoxBoot.reveal(payload && payload.ok ? payload : null);
    await reloadValues();
    const stored = await browser.storage.local.get(collapsedKey).catch(() => ({}));
    if (stored && Number.isInteger(stored[collapsedKey]) && stored[collapsedKey] < cats.length) st.ci = stored[collapsedKey];
    render();
    document.documentElement.setAttribute("data-settings-ready", "1");
  }

  init();
})();
