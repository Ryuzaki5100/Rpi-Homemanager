/* NIXFOX help page. Content comes from the bundled markdown (topics.js, generated from
 * docs/*.md). The markdown subset (headings, paragraphs, lists, tables, `code`) is turned
 * into DOM nodes with createElement/textContent only: no innerHTML anywhere.
 * Keys (trusted events only): j/k scroll, d/u half page, gg/G, i index, q/Esc close.
 */
(function () {
  "use strict";

  const TOPICS = (self.NIXFOX_HELP && typeof self.NIXFOX_HELP === "object") ? self.NIXFOX_HELP : {};
  const doc = document.getElementById("doc");
  const topicEl = document.getElementById("topic");

  const COMMANDS = [
    ["settings", "open the settings page"], ["terminal", "in-browser terminal tab"], ["palette", "command palette"],
    ["split / vsplit [url|terminal|start]", "tile a new pane"], ["only", "leave tiling"],
    ["layout save|load <name>", "save or load a tiling layout"], ["unsplit", "collapse back to one pane (same as :only)"],
    ["theme <name>", "switch palette"], ["crt preset|set|toggle|reset", "CRT knobs"],
    ["open / tabopen <url>", "navigate"], ["search <q>", "web search"], ["help [topic]", "this help"],
  ];

  function el(tag, text, cls) {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }

  const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\([^)\s]+\))/;

  function safeHref(u) {
    return /^https?:\/\//i.test(u) || /^(?:#|\.{0,2}\/)[\w./#%-]*$/.test(u);
  }

  function inline(parent, text) {
    for (const p of String(text).split(INLINE)) {
      if (!p) continue;
      let m;
      if (p.length > 2 && p[0] === "`" && p[p.length - 1] === "`") parent.appendChild(el("code", p.slice(1, -1)));
      else if (p.length > 4 && p.startsWith("**") && p.endsWith("**")) inline(parent.appendChild(el("strong")), p.slice(2, -2));
      else if (p.length > 2 && p[0] === "*" && p[p.length - 1] === "*") inline(parent.appendChild(el("em")), p.slice(1, -1));
      else if ((m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(p)) && safeHref(m[2])) {
        const a = el("a");
        a.setAttribute("href", m[2]);
        a.setAttribute("rel", "noopener noreferrer");
        if (/^https?:/i.test(m[2])) a.setAttribute("target", "_blank");
        inline(a, m[1]);
        parent.appendChild(a);
      } else parent.appendChild(document.createTextNode(p));
    }
  }

  function cells(line) {
    // split on unescaped pipes; "\|" is a literal pipe inside a cell
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
  }

  function renderMarkdown(md, into) {
    const lines = String(md).split("\n");
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      let m;
      if (!line.trim()) { i++; continue; }
      if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) {
        inline(into.appendChild(el("h" + m[1].length)), m[2]);
        i++;
      } else if (/^\|/.test(line)) {
        const rows = [];
        while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
        const table = el("table");
        const head = el("thead").appendChild(el("tr"));
        for (const c of cells(rows[0])) inline(head.appendChild(el("th")), c);
        table.appendChild(head.parentNode);
        const body = el("tbody");
        for (const r of rows.slice(2)) {
          const tr = body.appendChild(el("tr"));
          for (const c of cells(r)) inline(tr.appendChild(el("td")), c);
        }
        table.appendChild(body);
        into.appendChild(table);
      } else if ((m = /^(?:(-)|\d+\.)\s+/.exec(line))) {
        const list = el(m[1] ? "ul" : "ol");
        while (i < lines.length && /^(?:-|\d+\.)\s+/.test(lines[i])) {
          inline(list.appendChild(el("li")), lines[i].replace(/^(?:-|\d+\.)\s+/, ""));
          i++;
        }
        into.appendChild(list);
      } else {
        const buf = [];
        while (i < lines.length && lines[i].trim() && !/^(#|\||-\s|\d+\.\s)/.test(lines[i])) buf.push(lines[i++]);
        inline(into.appendChild(el("p")), buf.join(" "));
      }
    }
  }

  function renderIndex() {
    doc.appendChild(el("h1", "NIXFOX help"));
    doc.appendChild(el("p", "Open a topic with :help <topic>, or press its number."));
    const list = el("ol");
    Object.keys(TOPICS).forEach((name) => {
      const li = el("li");
      const a = el("span", name, "topic");
      a.setAttribute("data-topic", name);
      a.addEventListener("click", (ev) => { if (ev.isTrusted) go(name); });
      li.appendChild(a);
      list.appendChild(li);
    });
    doc.appendChild(list);
    doc.appendChild(el("h2", "Ex commands"));
    const table = el("table");
    const body = el("tbody");
    for (const [name, desc] of COMMANDS) {
      const tr = body.appendChild(el("tr"));
      tr.appendChild(el("td")).appendChild(el("code", ":" + name));
      tr.appendChild(el("td", desc));
    }
    table.appendChild(body);
    doc.appendChild(table);
  }

  function go(name) {
    if (location.hash !== "#" + name) location.hash = name;
    else render();
  }

  function render() {
    const name = decodeURIComponent(location.hash.replace(/^#/, "")) || "index";
    doc.textContent = "";
    if (name !== "index" && Object.prototype.hasOwnProperty.call(TOPICS, name)) {
      topicEl.textContent = name;
      renderMarkdown(TOPICS[name], doc);
    } else {
      topicEl.textContent = "index";
      renderIndex();
    }
    doc.scrollTop = 0;
    document.documentElement.setAttribute("data-help-topic", topicEl.textContent);
  }

  function closeSelf() {
    try {
      browser.tabs.getCurrent().then((t) => (t ? browser.tabs.remove(t.id) : window.close())).catch(() => window.close());
    } catch (_e) { window.close(); }
  }

  let pendingG = 0;
  document.addEventListener("keydown", (e) => {
    if (!e.isTrusted || e.metaKey || e.ctrlKey || e.altKey) return;
    const step = Math.max(24, Math.round(parseFloat(getComputedStyle(doc).fontSize) * 1.5));
    const half = Math.round(doc.clientHeight / 2);
    const k = e.key;
    let handled = true;
    if (k === "j" || k === "ArrowDown") doc.scrollTop += step;
    else if (k === "k" || k === "ArrowUp") doc.scrollTop -= step;
    else if (k === "d") doc.scrollTop += half;
    else if (k === "u") doc.scrollTop -= half;
    else if (k === "G") doc.scrollTop = doc.scrollHeight;
    else if (k === "g") {
      const now = Date.now();
      if (pendingG && now - pendingG < 800) { doc.scrollTop = 0; pendingG = 0; } else pendingG = now;
    } else if (k === "i") go("index");
    else if (/^[1-9]$/.test(k) && topicEl.textContent === "index" && Object.keys(TOPICS)[Number(k) - 1]) go(Object.keys(TOPICS)[Number(k) - 1]);
    else if (k === "q" || k === "Escape") closeSelf();
    else handled = false;
    if (k !== "g") pendingG = 0;
    if (handled) e.preventDefault();
  }, true);

  window.addEventListener("hashchange", render);
  render();
  document.documentElement.setAttribute("data-help-ready", "1");
})();
