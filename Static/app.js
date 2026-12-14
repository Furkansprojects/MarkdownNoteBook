/* ─────────────────────────────────────────────────────────────
   Markdown Notebook — app.js (v2)
   Plain JavaScript, no build step, no framework.

   What lives in this file
   -----------------------
   · tiny markdown renderer + sanitiser + syntax highlighting
   · autosave / draft recovery / undo-delete toast
   · note list, tag filter, tag cloud, trash, bulk actions
   · search highlighting (« » markers from the API -> <mark>)
   · import (.md / .json), export links, templates
   · version history dialog
   ───────────────────────────────────────────────────────────── */

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const el = {
    app: $("app"),
    search: $("search"),
    newBtn: $("new-btn"),
    themeBtn: $("theme-btn"),
    menuBtn: $("menu-btn"),
    viewBtns: document.querySelectorAll(".view-btn"),
    trashCount: $("trash-count"),
    listCount: $("list-count"),
    sort: $("sort"),
    tagFilterBar: $("tag-filter-bar"),
    tagFilterChip: $("tag-filter-chip"),
    clearTag: $("clear-tag"),
    noteList: $("note-list"),
    tagsPanel: $("tags-panel"),
    tagCloud: $("tag-cloud"),
    tagsSummaryCount: $("tags-summary-count"),
    connDot: $("conn-dot"),
    connText: $("conn-text"),
    docHeading: $("doc-heading"),
    meta: $("meta"),
    pinBtn: $("pin-btn"),
    historyBtn: $("history-btn"),
    deleteBtn: $("delete-btn"),
    saveBtn: $("save-btn"),
    status: $("status"),
    dirtyFlag: $("dirty-flag"),
    stats: $("stats"),
    panes: $("panes"),
    title: $("title"),
    tags: $("tags"),
    content: $("content"),
    preview: $("preview"),
    bulkBar: $("bulk-bar"),
    bulkCount: $("bulk-count"),
    bulkTag: $("bulk-tag"),
    toast: $("toast"),
    toastText: $("toast-text"),
    toastAction: $("toast-action"),
    transferDialog: $("transfer-dialog"),
    historyDialog: $("history-dialog"),
    historyList: $("history-list"),
    titleDialog: $("title-dialog"),
    titleDialogInput: $("title-dialog-input"),
    titleDialogOk: $("title-dialog-ok"),
    dropzone: $("dropzone"),
    importFiles: $("import-files"),
    pickFiles: $("pick-files"),
    importSummary: $("import-summary"),
    templateList: $("template-list"),
    exportMd: $("export-md"),
    exportJson: $("export-json"),
    bulkDelete: $("bulk-delete"),
    bulkPurge: $("bulk-purge"),
    bulkRestore: $("bulk-restore"),
    bulkClear: $("bulk-clear"),
    // v2.1 additions
    tocBtn: $("toc-btn"),
    tocPanel: $("toc-panel"),
    tocClose: $("toc-close"),
    tocList: $("toc-list"),
    linksList: $("links-list"),
    similarList: $("similar-list"),
    moreBtn: $("more-btn"),
    moreMenu: $("more-menu"),
    gutter: $("gutter"),
    goalWrap: $("goal-wrap"),
    goalFill: $("goal-fill"),
    goalText: $("goal-text"),
    tagSuggest: $("tag-suggest"),
    searchHistory: $("search-history"),
    searchHelp: $("search-help"),
    savedViews: $("saved-views"),
    archiveCount: $("archive-count"),
    backupChip: $("backup-chip"),
    paletteDialog: $("palette-dialog"),
    paletteInput: $("palette-input"),
    paletteResults: $("palette-results"),
    settingsDialog: $("settings-dialog"),
    prefTheme: $("pref-theme"),
    prefLang: $("pref-lang"),
    prefFont: $("pref-font"),
    prefSize: $("pref-size"),
    prefSizeLabel: $("pref-size-label"),
    prefCompact: $("pref-compact"),
    prefSpellcheck: $("pref-spellcheck"),
    prefGutter: $("pref-gutter"),
    prefGoal: $("pref-goal"),
    statsDialog: $("stats-dialog"),
    statsBody: $("stats-body"),
    shortcutsDialog: $("shortcuts-dialog"),
  };

  const state = {
    currentId: null,
    currentNote: null,       // last saved copy of the note in the editor
    notes: [],               // what the sidebar currently shows
    view: "notes",           // "notes" | "trash" | "archive"
    query: "",
    tagFilter: null,
    sort: "updated",
    dirty: false,
    saving: false,
    selected: new Set(),     // ids ticked for bulk actions
    tags: [],                // [{tag, count}]
    templates: [],
    smart: "all",            // active smart view chip
    linkDegrees: null,       // id -> link count, filled on demand
    smartNotes: [],          // notes as loaded, before the smart filter
  };

  const LS = {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v === null ? fallback : v; }
      catch (_) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, value); } catch (_) { /* private mode */ }
    },
    remove(key) { try { localStorage.removeItem(key); } catch (_) { /* ignore */ } },
  };

  const draftKey = (id) => (id ? `mn-draft-${id}` : "mn-draft-new");

  /* ───────── Utilities ───────── */

  const escapeHtml = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  function toast(message, { type = "info", actionLabel = null, action = null, ms = 2600 } = {}) {
    message = trText(message);
    el.toastText.textContent = message;
    el.toast.className = `toast show${type === "error" ? " error" : ""}`;
    clearTimeout(toast._t);
    if (actionLabel && action) {
      el.toastAction.hidden = false;
      el.toastAction.textContent = actionLabel;
      el.toastAction.onclick = () => { el.toast.classList.remove("show"); action(); };
      toast._t = setTimeout(() => el.toast.classList.remove("show"), Math.max(ms, 6000));
    } else {
      el.toastAction.hidden = true;
      el.toastAction.onclick = null;
      toast._t = setTimeout(() => el.toast.classList.remove("show"), ms);
    }
  }

  function setStatus(message, type = "ok") {
    el.status.textContent = message;
    el.status.className = `status${type === "error" ? " error" : type === "warn" ? " warn" : ""}`;
  }

  function relativeTime(iso) {
    if (!iso) return "";
    const then = new Date(iso);
    if (Number.isNaN(then.getTime())) return "";
    const diff = (Date.now() - then.getTime()) / 1000;
    if (diff < 45) return t("rel.now");
    if (diff < 3600) return t("rel.min", { n: Math.round(diff / 60) });
    if (diff < 86400) return t("rel.h", { n: Math.round(diff / 3600) });
    if (diff < 86400 * 7) return t("rel.d", { n: Math.round(diff / 86400) });
    return then.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  function fullDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString(undefined, {
      year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
    });
  }

  function splitTags(raw) {
    return String(raw || "")
      .split(",")
      .map((t) => t.trim().toLowerCase().split(/\s+/).filter(Boolean).join(" "))
      .filter(Boolean)
      .filter((t, i, arr) => arr.indexOf(t) === i);
  }

  function snippetOf(markdown) {
    return String(markdown || "")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/[#>*_`~\-\[\]()!]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 90);
  }

  function wordStats(text) {
    const words = (String(text || "").match(/[\p{L}\p{N}'’_-]+/gu) || []).length;
    const chars = String(text || "").length;
    const minutes = Math.max(1, Math.round(words / 200));
    return { words, chars, minutes };
  }

  /* ───────── Tiny markdown renderer ─────────
     Deliberately small: headings, fenced code, lists, tasks, quotes,
     tables, rules, bold/italic/strike/code/links.  Everything is escaped
     first, so no HTML from a note can ever reach the page.
     Links are rendered as plain text (with the URL shown); the "Open"
     button in the editor opens them in a new tab on request. */

  const SAFE_URL = /^(https?:|mailto:)/i;

  function safeUrl(url) {
    const cleaned = String(url || "").trim().replace(/^<|>$/g, "");
    return SAFE_URL.test(cleaned) ? cleaned : null;
  }

  function inlineMarkdown(raw) {
    const stash = [];
    const keep = (html) => `\u0000${stash.push(html) - 1}\u0000`;

    let s = escapeHtml(raw);

    // inline code first so nothing inside it is reformatted
    s = s.replace(/`([^`]+)`/g, (_, code) => keep(`<code>${code}</code>`));

    // wiki links: [[Another note]]
    s = s.replace(/\[\[([^\[\]\n]{1,200})\]\]/g, (_, target) => {
      const title = target.trim();
      return keep(`<a href="#" class="wiki" data-wiki="${escapeHtml(title)}">${escapeHtml(title)}</a>`);
    });

    // links: [text](url)
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, text, url) => {
      const decoded = url.replace(/&amp;/g, "&");
      const safe = safeUrl(decoded);
      if (!safe) return `${text} <span class="link-url">(${url})</span>`;
      return keep(
        `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${text}</a>`
        + `<button type="button" class="link-open" data-url="${escapeHtml(safe)}" title="Open in a new tab">↗</button>`
      );
    });

    // images: ![alt](url) -> link (never auto-loads a remote picture)
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => {
      const safe = safeUrl(url.replace(/&amp;/g, "&"));
      return safe
        ? keep(`<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">🖼 ${alt || "image"}</a>`)
        : `🖼 ${alt || "image"}`;
    });

    // bold, italic, strike
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    s = s.replace(/(^|[\s(])_([^_\n]+)_/g, "$1<em>$2</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");

    // <https://autolink>
    s = s.replace(/&lt;((?:https?:|mailto:)[^&\s]+)&gt;/g, (match, url) => {
      const safe = safeUrl(url);
      return safe
        ? keep(`<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safe)}</a>`)
        : match;
    });

    // restore protected fragments
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[Number(i)]);
    return s;
  }

  const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const TASK_RE = /^\[([ xX])\]\s+(.*)$/;

  function listToHtml(lines) {
    // Build a (possibly nested) list from consecutive list lines.
    const root = { indent: 0, ordered: false, items: [] };
    const stack = [root];
    let base = null;

    for (const line of lines) {
      const m = line.match(LIST_RE);
      if (!m) {
        // continuation line: glue it onto the previous item
        const top = stack[stack.length - 1];
        const last = top.items[top.items.length - 1];
        if (last) last.text += "\n" + line.trim();
        continue;
      }
      const indent = m[1].length;
      const ordered = /\d/.test(m[2]);
      const text = m[3];
      if (base === null) base = indent;
      const rel = Math.max(0, indent - base);

      while (stack.length > 1 && rel <= stack[stack.length - 1].indent) stack.pop();
      let top = stack[stack.length - 1];

      if (rel > top.indent) {
        // this line opens a nested list under the previous item
        const parentItem = top.items[top.items.length - 1];
        if (parentItem) {
          const nested = { indent: rel, ordered, items: [] };
          parentItem.children.push(nested);
          stack.push(nested);
          top = nested;
        }
      }
      top.items.push({ text, children: [] });
    }

    const render = (list) => {
      const tag = list.ordered ? "ol" : "ul";
      const parts = list.items.map((item) => {
        const task = item.text.match(TASK_RE);
        if (task) {
          const checked = task[1].toLowerCase() === "x" ? " checked" : "";
          return `<li class="task-list-item"><input type="checkbox" disabled${checked}> ${inlineMarkdown(task[2])}${item.children.map(render).join("")}</li>`;
        }
        const inner = inlineMarkdown(item.text).replace(/\n/g, "<br>");
        return `<li>${inner}${item.children.map(render).join("")}</li>`;
      });
      return `<${tag}>${parts.join("")}</${tag}>`;
    };
    return render(root);
  }

  function isTableSeparator(line) {
    return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
  }

  function splitRow(line) {
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim());
  }

  function highlight(code, lang) {
    let s = escapeHtml(code);
    const keywords = /\b(function|const|let|var|return|if|else|elif|for|while|in|def|class|import|from|as|try|except|finally|with|pass|raise|True|False|None|null|true|false|undefined|new|this|async|await|export|default|not|and|or|is|lambda|print|yield|switch|case|break|continue|typeof|instanceof)\b/g;
    // comments first, so keywords inside them are not touched
    s = s.replace(/(#[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g, (m) => `\u0001${btoa(unescape(encodeURIComponent(m)))}\u0001`);
    s = s.replace(/(&quot;.*?&quot;|&#39;.*?&#39;|`[^`]*`)/g, (m) => `\u0002${btoa(unescape(encodeURIComponent(m)))}\u0002`);
    s = s.replace(keywords, "<span class=\"tk-k\">$1</span>");
    s = s.replace(/\b(\d+(?:\.\d+)?)\b/g, "<span class=\"tk-n\">$1</span>");
    s = s.replace(/\u0002([A-Za-z0-9+/=]+)\u0002/g, (_, b) => `<span class="tk-s">${decodeURIComponent(escape(atob(b)))}</span>`);
    s = s.replace(/\u0001([A-Za-z0-9+/=]+)\u0001/g, (_, b) => `<span class="tk-c">${decodeURIComponent(escape(atob(b)))}</span>`);
    const label = lang ? `<span class="code-lang">${escapeHtml(lang)}</span>` : "";
    return `<pre class="code-block">${label}<button type="button" class="code-copy" title="Copy code">Copy</button><code>${s}</code></pre>`;
  }

  const headingSlugs = new Map();

  function headingId(text) {
    const base = "h-" + String(text).toLowerCase()
      .normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "")
      .slice(0, 60) || "section";
    const seen = headingSlugs.get(base) || 0;
    headingSlugs.set(base, seen + 1);
    return seen ? `${base}-${seen}` : base;
  }

  function markdownToHtml(source) {
    const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // fenced code
      const fence = line.match(/^\s*```(\S*)\s*$/);
      if (fence) {
        const lang = fence[1] || "";
        const buf = [];
        i += 1;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { buf.push(lines[i]); i += 1; }
        i += 1; // closing fence (or end of document)
        out.push(highlight(buf.join("\n"), lang));
        continue;
      }

      if (!line.trim()) { i += 1; continue; }

      // horizontal rule
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push("<hr>"); i += 1; continue; }

      // heading
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        const level = heading[1].length;
        const raw = heading[2].replace(/\s+#+\s*$/, "");
        out.push(
          `<h${level} id="${headingId(raw)}">${inlineMarkdown(raw)}</h${level}>`
        );
        i += 1;
        continue;
      }

      // blockquote (consecutive lines)
      if (/^\s*>\s?/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, "")); i += 1; }
        out.push(`<blockquote>${markdownToHtml(buf.join("\n"))}</blockquote>`);
        continue;
      }

      // table
      if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
        const header = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) { rows.push(splitRow(lines[i])); i += 1; }
        const head = `<tr>${header.map((c) => `<th>${inlineMarkdown(c)}</th>`).join("")}</tr>`;
        const body = rows.map((r) => `<tr>${header.map((_, idx) => `<td>${inlineMarkdown(r[idx] || "")}</td>`).join("")}</tr>`).join("");
        out.push(`<table><thead>${head}</thead><tbody>${body}</tbody></table>`);
        continue;
      }

      // list (consecutive list lines, optionally with indented continuations)
      if (LIST_RE.test(line)) {
        const buf = [];
        while (i < lines.length && (LIST_RE.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && buf.length && !/^\s*```/.test(lines[i])))) {
          buf.push(lines[i]);
          i += 1;
        }
        out.push(listToHtml(buf));
        continue;
      }

      // paragraph: collect until a block-level construct starts
      const buf = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^\s*```/.test(lines[i]) &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !LIST_RE.test(lines[i]) &&
        !/^\s*([-*_])(\s*\1){2,}\s*$/.test(lines[i]) &&
        !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) { buf.push(lines[i]); i += 1; }
      out.push(`<p>${inlineMarkdown(buf.join("\n")).replace(/\n/g, "<br>")}</p>`);
    }
    return out.join("\n");
  }

  /* ───────── Preview ───────── */

  function renderPreview() {
    const source = el.content.value;
    headingSlugs.clear();
    if (!source.trim()) {
      el.preview.innerHTML = '<p class="empty-preview">Nothing to preview yet — start typing on the left.</p>';
      renderOutline();
      return;
    }
    el.preview.innerHTML = markdownToHtml(source);
    renderOutline();
  }

  /* ───────── Theme + view mode ───────── */

  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

  function resolveTheme(mode) {
    if (mode === "auto") return systemDark.matches ? "dark" : "light";
    return mode === "light" ? "light" : "dark";
  }

  function applyTheme(theme) {
    prefs.theme = ["dark", "light", "auto"].includes(theme) ? theme : "dark";
    const resolved = resolveTheme(prefs.theme);
    document.documentElement.setAttribute("data-theme", resolved);
    LS.set("mn-theme", resolved);
    LS.set("mn-theme-mode", prefs.theme);
  }

  function initTheme() {
    applyTheme(prefs.theme);
    const onChange = () => {
      if (prefs.theme === "auto") {
        document.documentElement.setAttribute("data-theme", resolveTheme("auto"));
      }
    };
    if (systemDark.addEventListener) systemDark.addEventListener("change", onChange);
    else if (systemDark.addListener) systemDark.addListener(onChange);
  }

  el.themeBtn.addEventListener("click", () => {
    if (typeof cycleTheme === "function") cycleTheme();
    else applyTheme(document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light");
  });
  el.themeBtn.title = "Theme: dark → light → follow system";

  function applyMode(mode) {
    el.panes.dataset.mode = mode;
    document.querySelectorAll(".seg-btn").forEach((b) => {
      const active = b.dataset.mode === mode;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    LS.set("mn-mode", mode);
  }
  function initMode() {
    const saved = LS.get("mn-mode", "write");
    applyMode(["write", "edit", "read"].includes(saved) ? saved : "write");
    document.querySelectorAll(".seg-btn").forEach((b) => {
      b.addEventListener("click", () => applyMode(b.dataset.mode));
    });
  }

  /* ───────── Sidebar (mobile) ───────── */

  function toggleSidebar(open) {
    el.app.classList.toggle("sidebar-open", open);
    const scrim = document.querySelector(".scrim");
    if (scrim) scrim.classList.toggle("show", open);
  }
  if (el.menuBtn) el.menuBtn.addEventListener("click", () => toggleSidebar(true));

  /* ───────── Network ───────── */

  function setConnection(ok) {
    el.connDot.dataset.state = ok ? "ok" : "off";
    el.connText.textContent = ok ? t("footer.saved") : t("footer.offline");
  }

  async function api(path, options = {}) {
    let res;
    const token = LS.get("mn-token", "");
    const request = token
      ? { ...options, headers: { ...(options.headers || {}), "X-Notebook-Token": token } }
      : options;
    try {
      res = await fetch(path, request);
    } catch (err) {
      setConnection(false);
      const offline = new Error("Network error — is the server running?");
      offline.network = true;
      throw offline;
    }
    setConnection(true);
    if (res.status === 401 && !path.startsWith("/login")) {
      const unlocked = await askToken();
      if (unlocked) {
        const retryHeaders = { ...(request.headers || {}), "X-Notebook-Token": LS.get("mn-token", "") };
        res = await fetch(path, { ...request, headers: retryHeaders });
      }
    }
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      let payload = null;
      try {
        payload = await res.json();
        if (typeof payload.detail === "string") detail = payload.detail;
        else if (Array.isArray(payload.detail) && payload.detail[0]) {
          detail = (payload.detail[0].msg || "Invalid input").replace(/^Value error,\s*/i, "");
        }
      } catch (_) { /* body was not JSON */ }
      const error = new Error(detail);
      error.status = res.status;
      error.payload = payload;
      throw error;
    }
    if (res.status === 204) return null;
    const data = await res.json();
    const suggestion = res.headers.get("X-Search-Suggestion");
    if (suggestion && Array.isArray(data)) data.suggestion = suggestion;
    return data;
  }

  const jsonPost = (path, body, method = "POST") =>
    api(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  /* ───────── Note list ───────── */

  function renderHighlighted(target, text, openMark, closeMark) {
    target.textContent = "";
    const parts = String(text || "").split(openMark);
    parts.forEach((part, idx) => {
      if (idx > 0) {
        const [marked, ...rest] = part.split(closeMark);
        const mark = document.createElement("mark");
        mark.textContent = marked;
        target.appendChild(mark);
        target.append(rest.join(closeMark));
      } else {
        target.append(part);
      }
    });
  }

  function noteItemElement(note) {
    const li = document.createElement("li");
    li.className = "note-item" + (note.id === state.currentId ? " active" : "");
    if (state.selected.has(note.id)) li.classList.add("checked");
    li.dataset.id = String(note.id);

    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "note-check";
    check.checked = state.selected.has(note.id);
    check.setAttribute("aria-label", `Select ${note.title}`);
    check.addEventListener("click", (e) => e.stopPropagation());
    check.addEventListener("change", () => {
      if (check.checked) state.selected.add(note.id); else state.selected.delete(note.id);
      renderList(state.notes);
      updateBulkBar();
    });

    const body = document.createElement("div");
    body.className = "note-body";

    const title = document.createElement("span");
    title.className = "n-title";
    if (note.pinned) {
      const pin = document.createElement("span");
      pin.className = "pin-ico";
      pin.textContent = "★";
      pin.title = t("list.pinned");
      title.appendChild(pin);
    }
    const titleText = document.createElement("span");
    titleText.className = "t";
    if (note.snippet) renderHighlighted(titleText, note.title, "«", "»"); // FTS puts « » around matches
    else titleText.textContent = note.title || "Untitled";
    title.appendChild(titleText);

    const snippet = document.createElement("span");
    snippet.className = "n-snippet";
    if (note.snippet) {
      // snippet() marks matches with « »  →  <mark>
      renderHighlighted(snippet, snippetOf(note.snippet), "«", "»");
    } else {
      snippet.textContent = snippetOf(note.content) || t("note.empty");
    }

    const meta = document.createElement("span");
    meta.className = "n-meta";
    const when = document.createElement("time");
    if (note.deleted_at) {
      when.className = "del-badge";
      when.textContent = `deleted ${relativeTime(note.deleted_at)}`;
      when.title = `Deleted: ${fullDate(note.deleted_at)}`;
    } else {
      when.dateTime = note.updated_at;
      when.textContent = relativeTime(note.updated_at);
      when.title = `Edited: ${fullDate(note.updated_at)}`;
    }
    meta.appendChild(when);
    splitTags(note.tags).slice(0, 3).forEach((tag) => {
      const chip = document.createElement("span");
      chip.className = "tag-chip";
      chip.textContent = `#${tag}`;
      chip.title = t("title.filterTag", { tag });
      chip.addEventListener("click", (e) => { e.stopPropagation(); setTagFilter(tag); });
      meta.appendChild(chip);
    });

    body.append(title, snippet, meta);
    li.append(check, body);

    li.addEventListener("click", () => {
      if (state.view === "trash") return; // trashed notes are managed from the bulk bar
      openNote(note.id);
    });
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (state.view === "notes") openNote(note.id);
      }
    });
    li.tabIndex = 0;
    return li;
  }

  function smartFiltered(notes) {
    const view = state.smart || "all";
    if (view === "all") return notes;
    if (view === "untagged") return notes.filter((note) => !(note.tags || "").trim());
    if (view === "empty") return notes.filter((note) => !(note.content || "").trim());
    if (view === "stale") {
      const limit = Date.now() - 30 * 24 * 3600 * 1000;
      return notes.filter((note) => {
        const when = Date.parse(note.updated_at || "") || 0;
        return when && when < limit;
      });
    }
    if (view === "orphans") {
      if (!state.linkDegrees) return notes;
      return notes.filter((note) => !state.linkDegrees[note.id]);
    }
    return notes;
  }

  function renderList(allNotes) {
    el.noteList.innerHTML = "";
    const inTrash = state.view === "trash";
    const inArchive = state.view === "archive";
    const notes = inTrash || inArchive ? allNotes : smartFiltered(allNotes);
    const count = notes.length;
    const smartLabel = ((el.smartViews && el.smartViews.querySelector(".smart-chip.active")) || {}).textContent || "";
    if (state.smart && state.smart !== "all" && !state.query) {
      el.listCount.textContent = `${count} · ${t(`smart.${state.smart}.full`)}`;
    } else {
      el.listCount.textContent = state.query
        ? (count === 1 ? t("list.oneResult") : t("list.results", { n: count }))
        : inTrash
          ? t("list.trash", { n: count })
          : inArchive
            ? t("list.archived", { n: count })
            : (count === 1 ? t("list.note") : t("list.notes", { n: count }));
    }

    if (!count) {
      const empty = document.createElement("li");
      empty.className = "empty-list";
      empty.textContent = inTrash
        ? t("empty.trash")
        : inArchive
          ? t("empty.archive")
          : state.query
          ? t("empty.query", { q: state.query })
          : state.tagFilter
            ? t("empty.tag", { t: state.tagFilter })
            : state.smart && state.smart !== "all"
              ? t("empty.smart")
              : t("empty.all");
      el.noteList.appendChild(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    notes.forEach((n) => frag.appendChild(noteItemElement(n)));
    el.noteList.appendChild(frag);
  }

  function listParams() {
    const params = new URLSearchParams();
    if (state.query) params.set("q", state.query);
    if (state.tagFilter) params.set("tag", state.tagFilter);
    if (state.view === "trash") params.set("trashed", "true");
    else if (state.view === "archive") params.set("archived", "true");
    if (state.view !== "trash" && state.sort) params.set("sort", state.sort);
    const qs = params.toString();
    return qs ? `/notes?${qs}` : "/notes";
  }

  async function loadNotes() {
    try {
      const notes = await api(listParams());
      state.notes = notes;
      renderList(notes);
      if (notes.suggestion) {
        setStatus(`No exact match — showing results for “${notes.suggestion}”`, "warn");
      }
      if (state.view === "trash") refreshTrashCount(notes.length);
    } catch (err) {
      console.error("loadNotes failed:", err);
      setStatus(err.message, "error");
      renderList([]);
    }
  }

  async function refreshTrashCount(known) {
    try {
      const count = known !== undefined ? known : (await api("/trash")).length;
      el.trashCount.textContent = count ? `(${count})` : "";
    } catch (_) { /* ignore */ }
  }

  async function loadTags() {
    try {
      state.tags = await api("/tags");
      renderTagCloud();
    } catch (_) { /* ignore */ }
  }

  function renderTagCloud() {
    el.tagCloud.innerHTML = "";
    el.tagsSummaryCount.textContent = state.tags.length ? `${state.tags.length}` : "";
    if (!state.tags.length) {
      const p = document.createElement("span");
      p.className = "muted";
      p.textContent = "No tags yet — add some in the editor.";
      el.tagCloud.appendChild(p);
      return;
    }
    state.tags.forEach(({ tag, count }) => {
      const chip = document.createElement("span");
      chip.className = "tag-chip" + (state.tagFilter === tag ? " active-tag" : "");
      chip.textContent = `#${tag} ${count}`;
      chip.title = t("title.tagChip");
      chip.addEventListener("click", () => setTagFilter(state.tagFilter === tag ? null : tag));
      chip.addEventListener("dblclick", async (e) => {
        e.preventDefault();
        const next = window.prompt(`Rename tag “#${tag}” to:`, tag);
        if (!next || next.trim() === tag) return;
        try {
          await jsonPost(`/tags/${encodeURIComponent(tag)}`, { new: next.trim().toLowerCase() }, "PUT");
          await Promise.all([loadTags(), loadNotes(), refreshCurrentNote()]);
          toast("Tag renamed");
        } catch (err) { toast(err.message, "error"); }
      });
      el.tagCloud.appendChild(chip);
    });
  }

  function setTagFilter(tag) {
    state.tagFilter = tag || null;
    if (state.tagFilter) {
      el.tagFilterBar.hidden = false;
      el.tagFilterChip.textContent = `#${state.tagFilter}`;
      el.tagsPanel.open = true;
    } else {
      el.tagFilterBar.hidden = true;
    }
    renderTagCloud();
    loadNotes();
  }
  el.clearTag.addEventListener("click", () => setTagFilter(null));

  /* ───────── Editor ───────── */

  function updateDocHeader(note) {
    const title = el.title.value.trim();
    el.docHeading.textContent = title || t(state.currentId ? "meta.untitled" : "meta.new");
    if (note && note.updated_at) {
      el.meta.textContent = t("meta.edited", { time: relativeTime(note.updated_at) });
      el.meta.title = `${t("meta.saved")} · ${fullDate(note.updated_at)}`;
    } else {
      el.meta.textContent = t(state.currentId ? "meta.saved" : "meta.notSaved");
      el.meta.title = "";
    }
    if (state.encrypted) el.meta.textContent = `${el.meta.textContent}${t("meta.encSuffix")}`;
  }

  function updateStats() {
    const { words, chars, minutes } = wordStats(el.content.value);
    el.stats.textContent = t("stats.line", { w: words, c: chars, m: minutes });
    updateGoal();
    updateGutter();
  }

  function setDirty(dirty) {
    state.dirty = dirty;
    el.dirtyFlag.hidden = !dirty;
    document.title = dirty ? "● Markdown Notebook" : "Markdown Notebook";
  }

  function fillEditor(note) {
    state.currentId = note ? note.id : null;
    state.currentNote = note || null;
    el.title.value = note ? note.title : "";
    el.tags.value = note ? note.tags || "" : "";

    state.encrypted = Boolean(note && isEncrypted(note.content));
    state.locked = state.encrypted;
    state.encPass = null;
    el.content.readOnly = state.encrypted;
    el.content.value = note && !state.encrypted ? note.content : "";

    updateDocHeader(note);
    updateStats();
    renderPreview();
    setDirty(false);
    const has = Boolean(note);
    el.deleteBtn.hidden = !has;
    el.historyBtn.hidden = !has;
    el.pinBtn.hidden = !has;
    el.pinBtn.setAttribute("aria-pressed", String(Boolean(note && note.pinned)));
    el.pinBtn.title = t(note && note.pinned ? "title.unpin" : "title.pin");
    updateEncryptLabel();
    if (state.encrypted) {
      el.preview.innerHTML = '<p class="empty-preview">🔒 This note is encrypted. Unlock it to read the text.</p>';
      setStatus(t("status.locked"), "warn");
      toast("Encrypted note", { actionLabel: "Unlock", action: unlockCurrent, ms: 9000 });
    }
    renderOutline();
    scheduleSideData();
    if (note && note.id && !state.encrypted) pushRecent(note);
    // keep the "active" highlight in the sidebar in sync with the editor
    if (state.notes.length) renderList(state.notes);
  }

  async function openNote(id) {
    if (id === state.currentId) return;
    if (state.dirty) {
      await saveNote({ silent: true, fromSwitch: true });
    }
    try {
      const note = applyFrontMatter(await api(`/notes/${id}`));
      fillEditor(note);
      pushRecent(note);
      state.selected.clear();
      updateBulkBar();
      toggleSidebar(false);
      // apply a stored draft if the browser crashed before autosave ran
      applyDraftIfAny();
      renderList(state.notes);
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function refreshCurrentNote() {
    if (!state.currentId) return;
    try {
      const note = await api(`/notes/${state.currentId}`);
      if (!state.dirty || (note.title === el.title.value && note.content === el.content.value)) {
        state.currentNote = note;
        el.tags.value = note.tags || "";
        updateDocHeader(note);
        el.pinBtn.setAttribute("aria-pressed", String(Boolean(note.pinned)));
      }
    } catch (_) { /* note may have been deleted */ }
  }

  function newNote() {
    if (state.dirty) saveNote({ silent: true, fromSwitch: true });
    fillEditor(null);
    state.selected.clear();
    updateBulkBar();
    el.title.focus();
    toggleSidebar(false);
  }

  /* ───────── Autosave + drafts ───────── */

  let autosaveTimer = null;

  function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      // Existing notes autosave on every pause.  A brand-new note is saved as
      // soon as it has a title (otherwise there is nothing to name it after);
      // until then the text lives safely in the local draft.
      const ready = state.currentId !== null || el.title.value.trim().length > 0;
      if (state.dirty && ready) saveNote({ silent: true });
    }, 1200);
  }

  function saveLocalDraft() {
    const payload = JSON.stringify({
      title: el.title.value,
      tags: el.tags.value,
      content: el.content.value,
      savedAt: Date.now(),
    });
    LS.set(draftKey(state.currentId), payload);
  }

  function clearLocalDraft(id) { LS.remove(draftKey(id)); }

  function applyDraftIfAny() {
    const raw = LS.get(draftKey(state.currentId), null);
    if (!raw) return;
    try {
      const draft = JSON.parse(raw);
      const base = state.currentNote;
      const sameTitle = base && draft.title === base.title;
      const sameTags = base && draft.tags === (base.tags || "");
      const sameContent = base && draft.content === base.content;
      const blankNew = !base && !draft.title.trim() && !draft.content.trim() && !draft.tags.trim();
      if (!blankNew && !(sameTitle && sameTags && sameContent)) {
        el.title.value = draft.title;
        el.tags.value = draft.tags;
        el.content.value = draft.content;
        updateDocHeader(base);
        updateStats();
        renderPreview();
        setDirty(true);
        setStatus("Draft restored", "warn");
      }
    } catch (_) { /* corrupted draft: ignore */ }
  }

  /* ───────── Saving ───────── */

  async function askForTitle() {
    const firstLine = el.content.value.split("\n").find((l) => l.trim()) || "";
    el.titleDialogInput.value = firstLine.replace(/^#+\s*/, "").trim().slice(0, 200);
    el.titleDialog.showModal();
    el.titleDialogInput.focus();
    el.titleDialogInput.select();
    return new Promise((resolve) => {
      const finish = (value) => {
        el.titleDialogOk.onclick = null;
        el.titleDialogInput.onkeydown = null;
        el.titleDialog.onclose = null;
        if (el.titleDialog.open) el.titleDialog.close();
        resolve(value);
      };
      el.titleDialogOk.onclick = () => finish(el.titleDialogInput.value.trim());
      el.titleDialogInput.onkeydown = (e) => {
        if (e.key === "Enter") { e.preventDefault(); finish(el.titleDialogInput.value.trim()); }
      };
      el.titleDialog.onclose = () => finish("");
    });
  }

  async function saveNote({ silent = false, fromSwitch = false, force = false } = {}) {
    if (state.saving || conflictOpen) return false;
    let title = el.title.value.trim();
    if (!title) {
      if (silent) return false;                       // never block autosave on a title
      title = await askForTitle();
      if (!title) { toast("A note needs a title to be saved", "error"); return false; }
      el.title.value = title;
    }
    const content = el.content.value;
    const tags = splitTags(el.tags.value);

    state.saving = true;
    if (!silent) { el.saveBtn.disabled = true; setStatus(t("status.saving")); }
    const isNew = !state.currentId;

    // an encrypted note is stored as ciphertext; the editor keeps the plain text
    let outgoing = content;
    if (state.encrypted) {
      if (state.locked || !state.encPass) {
        setStatus("Encrypted · unlock to save", "warn");
        state.saving = false;
        el.saveBtn.disabled = false;
        return false;
      }
      try {
        outgoing = await encryptText(content, state.encPass);
      } catch (_) {
        setStatus("Could not encrypt this note", "error");
        state.saving = false;
        el.saveBtn.disabled = false;
        return false;
      }
    }

    const baseUpdated = !isNew && state.currentNote ? state.currentNote.updated_at : null;
    try {
      const saved = await api(isNew ? "/notes" : `/notes/${state.currentId}`, {
        method: isNew ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title, content: outgoing, tags, base_updated_at: baseUpdated, force,
        }),
      });
      if (isNew) clearLocalDraft(null);
      state.currentId = saved.id;
      state.currentNote = saved;
      clearLocalDraft(saved.id);
      updateDocHeader(saved);
      el.deleteBtn.hidden = false;
      el.historyBtn.hidden = false;
      el.pinBtn.hidden = false;
      setDirty(false);
      if (!silent) { setStatus(t("status.saved")); toast(t("toast.saved")); }
      else if (!fromSwitch) setStatus(t("status.saved"));
      renderOutline();
      scheduleSideData();
      await Promise.all([loadNotes(), loadTags()]);
      return true;
    } catch (err) {
      if (err.status === 409 && err.payload && err.payload.current) {
        state.saving = false;
        el.saveBtn.disabled = false;
        setStatus("Someone else saved this note", "warn");
        handleConflict(err.payload.current);
        return false;
      }
      if (err.network) {
        if (state.currentId && !state.encrypted) {
          queueSave({ id: state.currentId, body: { title, content, tags } });
        } else {
          saveLocalDraft();
          setStatus("Offline · kept as a local draft", "warn");
        }
        if (!silent) toast("Offline — the change is queued", "error");
        return false;
      }
      setStatus(err.message, "error");
      if (!silent) toast(err.message, "error");
      return false;
    } finally {
      state.saving = false;
      el.saveBtn.disabled = false;
    }
  }

  async function deleteNote() {
    if (!state.currentId) return;
    const id = state.currentId;
    const label = el.title.value.trim() || "this note";
    try {
      await api(`/notes/${id}`);
    } catch (_) { /* fall through: the DELETE will report it */ }
    try {
      await api(`/notes/${id}`, { method: "DELETE" });
      clearLocalDraft(id);
      forgetRecent(id);
      state.currentId = null;
      state.currentNote = null;
      setDirty(false);
      await Promise.all([loadNotes(), loadTags(), refreshTrashCount(), refreshArchiveCount()]);
      const next = state.notes[0];
      if (next) await openNote(next.id); else fillEditor(null);
      toast(t("toast.trashed", { title: label }), {
        actionLabel: "Undo",
        action: () => restoreFromTrash(id),
        ms: 7000,
      });
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function restoreFromTrash(id) {
    try {
      await api(`/trash/${id}/restore`, { method: "POST" });
      await Promise.all([loadNotes(), loadTags(), refreshTrashCount(), refreshArchiveCount()]);
      toast(t("toast.restored"));
      await openNote(id);
    } catch (err) { toast(err.message, "error"); }
  }

  async function togglePin() {
    if (!state.currentId) return;
    const next = !(state.currentNote && state.currentNote.pinned);
    try {
      const note = await api(`/notes/${state.currentId}/pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: next }),
      });
      state.currentNote = note;
      el.pinBtn.setAttribute("aria-pressed", String(next));
      el.pinBtn.title = t(next ? "title.unpin" : "title.pin");
      await loadNotes();
      toast(next ? "Pinned to the top" : "Unpinned");
    } catch (err) { toast(err.message, "error"); }
  }

  /* ───────── Bulk actions ───────── */

  function updateBulkBar() {
    const count = state.selected.size;
    el.bulkBar.hidden = count === 0;
    el.app.classList.toggle("selecting", count > 0);
    if (!count) return;
    el.bulkCount.textContent = `${count} selected`;
    const inTrash = state.view === "trash";
    el.bulkDelete.hidden = inTrash;
    el.bulkPurge.hidden = !inTrash;
    el.bulkRestore.hidden = !inTrash;
    el.bulkBar.querySelectorAll('[data-bulk="pin"],[data-bulk="unpin"]').forEach((b) => { b.hidden = inTrash; });
    el.bulkTag.hidden = inTrash;
    el.bulkBar.querySelectorAll('[data-bulk="add_tag"],[data-bulk="remove_tag"]').forEach((b) => { b.hidden = inTrash; });
    const inArchive = state.view === "archive";
    if (el.bulkArchive) el.bulkArchive.hidden = inTrash || inArchive;
    if (el.bulkUnarchive) el.bulkUnarchive.hidden = !inArchive;
    el.bulkBar.querySelector('[data-bulk="pin"]').hidden = inTrash || inArchive;
    el.bulkBar.querySelector('[data-bulk="unpin"]').hidden = inTrash || inArchive;
    el.bulkDelete.hidden = inTrash || inArchive;
  }

  async function runBulk(action, tag) {
    const ids = [...state.selected];
    if (!ids.length) return;
    if ((action === "delete" || action === "purge") && !window.confirm(
      action === "purge"
        ? `Permanently delete ${ids.length} note(s)? This cannot be undone.`
        : `Move ${ids.length} note(s) to the trash?`
    )) return;
    try {
      const res = await jsonPost("/bulk", { ids, action, tag: tag || null });
      state.selected.clear();
      if (state.currentId && ids.includes(state.currentId) && action === "delete") {
        state.currentId = null;
        fillEditor(null);
      }
      await Promise.all([loadNotes(), loadTags(), refreshTrashCount(), refreshArchiveCount()]);
      const label = { delete: "moved to trash", restore: "restored", purge: "deleted forever", pin: "pinned", unpin: "unpinned", add_tag: "tagged", remove_tag: "untagged" }[action];
      toast(`${res.affected} note(s) ${label}`);
      updateBulkBar();
    } catch (err) { toast(err.message, "error"); }
  }

  /* ───────── Formatting toolbar ───────── */

  function applyFormat(kind) {
    const ta = el.content;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const value = ta.value;
    const selected = value.slice(start, end);

    const wrap = (before, after = before, placeholder = "") => {
      const text = selected || placeholder;
      ta.setRangeText(before + text + after, start, end, "end");
      if (!selected) ta.setSelectionRange(start + before.length, start + before.length + text.length);
    };
    const prefixLines = (prefix, numbered = false) => {
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      const lineEnd = value.indexOf("\n", end);
      const block = value.slice(lineStart, lineEnd === -1 ? value.length : lineEnd);
      const updated = block.split("\n").map((line, idx) => {
        const clean = line.replace(/^\s*([-*+]|\d+[.)])\s+/, "");
        return (numbered ? `${idx + 1}. ` : prefix) + clean;
      }).join("\n");
      ta.setRangeText(updated, lineStart, lineEnd === -1 ? value.length : lineEnd, "end");
    };

    switch (kind) {
      case "bold": wrap("**", "**", "bold text"); break;
      case "italic": wrap("*", "*", "italic text"); break;
      case "code": wrap("`", "`", "code"); break;
      case "codeblock": wrap("\n```\n", "\n```\n", selected || "code here"); break;
      case "quote": prefixLines("> "); break;
      case "ul": prefixLines("- "); break;
      case "ol": prefixLines("", true); break;
      case "task": prefixLines("- [ ] "); break;
      case "h2": {
        const lineStart = value.lastIndexOf("\n", start - 1) + 1;
        ta.setRangeText("## ", lineStart, lineStart, "end");
        break;
      }
      case "hr": ta.setRangeText("\n---\n", start, end, "end"); break;
      case "link": wrap("[", "](https://)", selected || "link text"); break;
      case "table": ta.setRangeText("\n| Column A | Column B |\n|---|---|\n| value | value |\n", start, end, "end"); break;
      default: break;
    }
    ta.focus();
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }

  /* ───────── Import / export ───────── */

  async function readFileText(file) {
    if (file.text) return file.text();
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ""));
      fr.onerror = () => reject(fr.error);
      fr.readAsText(file);
    });
  }

  function titleFromMarkdown(text, fileName) {
    const heading = text.split("\n").find((l) => /^#\s+\S/.test(l));
    if (heading) return heading.replace(/^#\s+/, "").trim().slice(0, 200);
    const firstLine = text.split("\n").find((l) => l.trim());
    if (firstLine) return firstLine.replace(/^#+\s*/, "").trim().slice(0, 200);
    return (fileName || "Imported note").replace(/\.[^.]+$/, "");
  }

  async function importFiles(fileList) {
    const files = [...fileList];
    if (!files.length) return;
    let created = 0;
    let failed = 0;
    const imported = [];
    let firstError = "";
    for (const file of files) {
      try {
        const text = await readFileText(file);
        const isJson = /\.json$/i.test(file.name) || file.type === "application/json";
        if (isJson) {
          const res = await api("/import/json", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: text,
          });
          created += res.created;
          imported.push(...res.notes);
        } else {
          const title = titleFromMarkdown(text, file.name);
          const res = await jsonPost("/import", { title, content: text, tags: [] });
          created += res.created;
          imported.push(...res.notes);
        }
      } catch (err) {
        failed += 1;
        firstError = firstError || `${file.name}: ${err.message}`;
        console.error("Import failed for", file.name, err);
      }
    }
    el.importSummary.textContent = `Imported ${created} note${created === 1 ? "" : "s"}` +
      (failed ? ` · ${failed} file(s) failed (${firstError})` : "");
    toast(`Imported ${created} note${created === 1 ? "" : "s"}`, failed ? { type: "error" } : {});
    await Promise.all([loadNotes(), loadTags()]);
    if (imported.length) {
      state.view = "notes";
      syncViewButtons();
      await openNote(imported[imported.length - 1].id);
    }
    el.importFiles.value = "";
  }

  function openTransferDialog() {
    initTransfer();
    if (!el.transferDialog.open) el.transferDialog.showModal();
  }

  function initTransfer() {
    el.exportMd.href = "/export.md" + (state.tagFilter ? `?tag=${encodeURIComponent(state.tagFilter)}` : "");
    el.exportJson.href = "/export.json";
    el.exportZip.href = "/export.zip" + (state.tagFilter ? `?tag=${encodeURIComponent(state.tagFilter)}` : "");
    el.pickFiles.addEventListener("click", (e) => { e.stopPropagation(); el.importFiles.click(); });
    el.dropzone.addEventListener("click", () => el.importFiles.click());
    el.dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); el.importFiles.click(); }
    });
    el.importFiles.addEventListener("change", (e) => importFiles(e.target.files));
    ["dragenter", "dragover"].forEach((ev) => el.dropzone.addEventListener(ev, (e) => {
      e.preventDefault(); el.dropzone.classList.add("drag");
    }));
    ["dragleave", "drop"].forEach((ev) => el.dropzone.addEventListener(ev, (e) => {
      e.preventDefault(); el.dropzone.classList.remove("drag");
    }));
    el.dropzone.addEventListener("drop", (e) => importFiles(e.dataTransfer.files));

    // templates
    if (el.templateList.childElementCount) return; // already filled in
    state.templates = [
      { name: "📝 Blank", title: "", content: "" },
      { name: "📅 Daily note", title: () => `Daily note — ${new Date().toLocaleDateString()}`, content:
        "## {{date}} · {{weekday}}\n\n## Today\n\n- [ ] \n\n## Notes\n\n" },
      { name: "🗓 Meeting notes", title: "Meeting notes", content:
        "# Meeting notes\n\n**Date:** \n**Attendees:** \n\n## Agenda\n\n1. \n2. \n\n## Decisions\n\n- \n\n## Action items\n\n- [ ] \n" },
      { name: "🧹 Weekly review", title: "Weekly review", content:
        "# Weekly review\n\n## Done\n\n- \n\n## Next week\n\n- [ ] \n\n## Blockers\n\n- \n" },
      { name: "💡 Idea / brainstorm", title: "Idea", content:
        "# Idea\n\n**Problem:** \n\n**Idea:** \n\n## Why it could work\n\n- \n\n## Next step\n\n- [ ] \n" },
    ];
    el.templateList.innerHTML = "";
    state.templates.forEach((tpl) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "template-btn";
      btn.textContent = tpl.name;
      btn.addEventListener("click", () => {
        el.transferDialog.close();
        applyTemplate(tpl);
      });
      el.templateList.appendChild(btn);
    });
  }

  function applyTemplate(tpl) {
    if (state.dirty) saveNote({ silent: true, fromSwitch: true });
    fillEditor(null);
    const title = typeof tpl.title === "function" ? tpl.title() : tpl.title;
    el.title.value = title;
    el.content.value = tpl.content;
    updateStats();
    renderPreview();
    updateDocHeader(null);
    setDirty(Boolean(title || tpl.content));
    el.title.focus();
    toggleSidebar(false);
  }

  /* ───────── Version history ───────── */

  async function openHistory() {
    if (!state.currentId) return;
    el.historyList.innerHTML = '<li class="history-item muted">Loading…</li>';
    el.historyDialog.showModal();
    try {
      const versions = await api(`/notes/${state.currentId}/versions`);
      el.historyList.innerHTML = "";
      if (!versions.length) {
        const li = document.createElement("li");
        li.className = "history-item muted";
        li.textContent = "No history yet — it appears after the second save with different text.";
        el.historyList.appendChild(li);
        return;
      }
      versions.forEach((v) => {
        const li = document.createElement("li");
        li.className = "history-item";
        const main = document.createElement("div");
        main.className = "hi-main";
        const title = document.createElement("span");
        title.className = "hi-title";
        title.textContent = v.title;
        const sub = document.createElement("span");
        sub.className = "hi-sub";
        sub.textContent = `${fullDate(v.saved_at)} · ${v.chars || 0} chars` + (v.tags ? ` · ${v.tags}` : "");
        main.append(title, sub);

        const viewBtn = document.createElement("button");
        viewBtn.type = "button";
        viewBtn.className = "btn small ghost";
        viewBtn.textContent = "View";
        viewBtn.addEventListener("click", async () => {
          const full = await api(`/notes/${state.currentId}/versions/${v.id}`);
          el.content.value = full.content;
          el.title.value = full.title;
          el.tags.value = full.tags || "";
          updateStats();
          renderPreview();
          updateDocHeader(state.currentNote);
          setDirty(true);
          el.historyDialog.close();
          setStatus("Previewing an old version — save to keep it", "warn");
        });

        const restoreBtn = document.createElement("button");
        restoreBtn.type = "button";
        restoreBtn.className = "btn small primary";
        restoreBtn.textContent = "Restore";
        restoreBtn.addEventListener("click", async () => {
          if (!window.confirm("Restore this version? The current text is kept in history.")) return;
          try {
            const note = await api(`/notes/${state.currentId}/versions/${v.id}/restore`, { method: "POST" });
            fillEditor(note);
            await Promise.all([loadNotes(), loadTags()]);
            el.historyDialog.close();
            toast(t("toast.versionRestored"));
          } catch (err) { toast(err.message, "error"); }
        });

        const diffBtn = document.createElement("button");
        diffBtn.type = "button";
        diffBtn.className = "btn small ghost";
        diffBtn.textContent = "Compare";
        diffBtn.addEventListener("click", () => {
          el.historyDialog.close();
          openDiff(v.id, fullDate(v.saved_at));
        });

        li.append(main, diffBtn, viewBtn, restoreBtn);
        el.historyList.appendChild(li);
      });
    } catch (err) {
      el.historyList.innerHTML = `<li class="history-item muted">${escapeHtml(err.message)}</li>`;
    }
  }

  /* ───────── Views (notes / trash) ───────── */

  function syncViewButtons() {
    el.viewBtns.forEach((b) => {
      const active = b.dataset.view === state.view;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    state.selected.clear();
    updateBulkBar();
  }

  function setView(view) {
    if (state.view === view) return;
    state.view = view;
    syncViewButtons();
    loadNotes();
  }
  el.viewBtns.forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));

  /* ═══════════════════════════════════════════════════════════════════
     Extras (v2.1) — all of it lives here so the rest of the file stays
     readable: outline + wiki links, command palette, settings, stats,
     search history & syntax, saved views, archive, word goal, line
     numbers, focus mode, print, backup reminder.
     ═══════════════════════════════════════════════════════════════════ */

  const prefs = {
    theme: LS.get("mn-theme-mode", LS.get("mn-theme", "dark")),
    font: LS.get("mn-font", "mono"),
    size: Number(LS.get("mn-size", 15)) || 15,
    compact: LS.get("mn-compact", "0") === "1",
    spellcheck: LS.get("mn-spellcheck", "1") === "1",
    gutter: LS.get("mn-gutter", "1") === "1",
    goal: Number(LS.get("mn-goal", 0)) || 0,
    // first visit: follow the browser language, then remember the choice
    lang: (() => {
      const saved = LS.get("mn-lang", null);
      if (saved === "tr" || saved === "en") return saved;
      return String(navigator.language || "").toLowerCase().startsWith("tr") ? "tr" : "en";
    })(),
  };

  const savePrefs = () => {
    LS.set("mn-theme-mode", prefs.theme);
    LS.set("mn-font", prefs.font);
    LS.set("mn-size", String(prefs.size));
    LS.set("mn-compact", prefs.compact ? "1" : "0");
    LS.set("mn-spellcheck", prefs.spellcheck ? "1" : "0");
    LS.set("mn-gutter", prefs.gutter ? "1" : "0");
    LS.set("mn-goal", String(prefs.goal));
  };

  /* ───────── Line numbers ───────── */

  function updateGutter() {
    if (!prefs.gutter) { el.gutter.hidden = true; return; }
    el.gutter.hidden = false;
    const value = el.content.value;
    const total = value.split("\n").length;
    const caret = value.slice(0, el.content.selectionStart).split("\n").length;
    const rows = [];
    for (let i = 1; i <= total; i += 1) rows.push(i === caret ? `<b>${i}</b>` : `<span>${i}</span>`);
    el.gutter.innerHTML = rows.join("");
    el.gutter.scrollTop = el.content.scrollTop;
  }

  /* ───────── Word goal ───────── */

  let goalReached = false;
  function updateGoal() {
    const goal = prefs.goal;
    if (!goal) { el.goalWrap.hidden = true; goalReached = false; return; }
    const { words } = wordStats(el.content.value);
    el.goalWrap.hidden = false;
    const pct = Math.min(100, Math.round((words / goal) * 100));
    el.goalFill.style.width = `${pct}%`;
    el.goalText.textContent = `${words}/${goal} words · ${pct}%`;
    const done = words >= goal;
    el.goalWrap.classList.toggle("done", done);
    if (done && !goalReached) { goalReached = true; toast("Word goal reached 🎉"); }
    if (!done) goalReached = false;
  }

  /* ───────── Outline, links, similar notes ───────── */

  function renderOutline() {
    const heads = [...el.preview.querySelectorAll("h1,h2,h3,h4,h5,h6")];
    el.tocList.innerHTML = "";
    if (!heads.length) {
      const p = document.createElement("span");
      p.className = "muted small";
      p.textContent = "No headings yet — start a line with #.";
      el.tocList.appendChild(p);
      return;
    }
    heads.forEach((h) => {
      const a = document.createElement("a");
      a.href = "#";
      a.className = `toc-item toc-l${h.tagName[1]}`;
      a.textContent = h.textContent.trim() || "(untitled)";
      a.addEventListener("click", (e) => {
        e.preventDefault();
        if (el.panes.dataset.mode === "edit") applyMode("write");
        const target = document.getElementById(h.id);
        if (!target) return;
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        target.classList.remove("flash");
        void target.offsetWidth;
        target.classList.add("flash");
        setTimeout(() => target.classList.remove("flash"), 1200);
      });
      el.tocList.appendChild(a);
    });
  }

  async function loadLinks() {
    if (!state.currentId) {
      el.linksList.innerHTML = '<span class="muted small">Save the note to see its links.</span>';
      return;
    }
    try {
      const { outgoing, backlinks, missing } = await api(`/notes/${state.currentId}/links`);
      el.linksList.innerHTML = "";
      const addRow = (label, items, cls, onClick) => {
        if (!items.length) return;
        const wrap = document.createElement("div");
        wrap.className = "link-group";
        const head = document.createElement("span");
        head.className = `link-group-label ${cls}`;
        head.textContent = label;
        wrap.appendChild(head);
        items.forEach((item) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = `link-chip ${cls}`;
          chip.textContent = typeof item === "string" ? item : item.title;
          chip.addEventListener("click", () => onClick(item));
          wrap.appendChild(chip);
        });
        el.linksList.appendChild(wrap);
      };
      addRow("Links to", outgoing, "out", (item) => openNote(item.id));
      addRow("Linked from", backlinks, "back", (item) => openNote(item.id));
      addRow("Not created yet", missing, "missing", (title) => createLinkedNote(title));
      if (!el.linksList.childElementCount) {
        el.linksList.innerHTML = '<span class="muted small">No links yet — write [[Another note]] anywhere.</span>';
      }
    } catch (_) { /* panel is optional */ }
  }

  async function loadSimilar() {
    if (!state.currentId) {
      el.similarList.innerHTML = '<span class="muted small">Nothing similar yet.</span>';
      return;
    }
    try {
      const notes = await api(`/notes/${state.currentId}/similar?limit=5`);
      el.similarList.innerHTML = "";
      if (!notes.length) {
        el.similarList.innerHTML = '<span class="muted small">Add tags to find related notes.</span>';
        return;
      }
      notes.forEach((n) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "link-chip similar";
        chip.textContent = n.title;
        chip.addEventListener("click", () => openNote(n.id));
        el.similarList.appendChild(chip);
      });
    } catch (_) { /* optional */ }
  }

  let linksTimer = null;
  function scheduleSideData() {
    clearTimeout(linksTimer);
    linksTimer = setTimeout(() => { loadLinks(); loadSimilar(); }, 600);
  }

  async function createLinkedNote(title) {
    try {
      const note = await jsonPost("/notes", { title, content: `# ${title}\n\n`, tags: [] });
      await Promise.all([loadNotes(), loadTags()]);
      toast(`Created “${title}”`);
      await openNote(note.id);
    } catch (err) { toast(err.message, "error"); }
  }

  function openWiki(title) {
    const clean = String(title || "").trim();
    if (!clean) return;
    const known = state.notes.find((n) => n.title.toLowerCase() === clean.toLowerCase());
    if (known) { openNote(known.id); return; }
    toast(`No note called “${clean}” yet`, {
      actionLabel: "Create",
      action: () => createLinkedNote(clean),
      ms: 7000,
    });
  }

  function toggleOutline(force) {
    const next = force === undefined ? el.tocPanel.hidden : force;
    el.tocPanel.hidden = !next;
    el.tocBtn.setAttribute("aria-pressed", String(next));
    if (next) { renderOutline(); loadLinks(); loadSimilar(); }
  }

  /* ───────── Focus mode, print, clipboard ───────── */

  function toggleFocus(force) {
    const on = force === undefined ? !el.app.classList.contains("focus-mode") : force;
    el.app.classList.toggle("focus-mode", on);
    if (on && el.panes.dataset.mode === "write") applyMode("edit");
    toast(on ? "Focus mode on · press z to leave" : "Focus mode off");
  }

  function printNote() {
    if (el.panes.dataset.mode === "edit") applyMode("write");
    renderPreview();
    document.body.classList.add("printing");
    window.print();
    setTimeout(() => document.body.classList.remove("printing"), 600);
  }

  async function copyRawMarkdown() {
    const text = `${el.title.value.trim()}\n\n${el.content.value}`.trim();
    try {
      await navigator.clipboard.writeText(text);
      toast(t("toast.copied"));
    } catch (_) {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      try { document.execCommand("copy"); toast("Raw Markdown copied"); }
      catch (err) { toast("Clipboard is not available", "error"); }
      area.remove();
    }
  }

  /* ───────── Archive + duplicate + random ───────── */

  async function toggleArchive() {
    if (!state.currentId) { toast("Open a note first", "error"); return; }
    const archived = Boolean(state.currentNote && state.currentNote.archived_at);
    try {
      await jsonPost(`/notes/${state.currentId}/archive`, { archived: !archived }, "POST");
      await Promise.all([loadNotes(), loadTags(), refreshArchiveCount()]);
      toast(archived ? "Note restored from the archive" : "Note archived");
      if (!archived) {
        const next = state.notes[0];
        if (next) await openNote(next.id); else fillEditor(null);
      } else {
        await refreshCurrentNote();
      }
    } catch (err) { toast(err.message, "error"); }
  }

  async function duplicateCurrent() {
    if (!state.currentId) { toast("Open a note first", "error"); return; }
    try {
      const copy = await jsonPost(`/notes/${state.currentId}/duplicate`, {});
      await Promise.all([loadNotes(), loadTags()]);
      toast(`Copied as “${copy.title}”`);
      await openNote(copy.id);
    } catch (err) { toast(err.message, "error"); }
  }

  async function openRandomNote() {
    try {
      const note = await api("/notes/random");
      await openNote(note.id);
      toast(`Random note: ${note.title}`);
    } catch (err) { toast(err.message, "error"); }
  }

  async function refreshArchiveCount() {
    try {
      const notes = await api("/notes?archived=true");
      el.archiveCount.textContent = notes.length ? `(${notes.length})` : "";
    } catch (_) { /* ignore */ }
  }

  /* ───────── Search history + syntax help ───────── */

  const HISTORY_KEY = "mn-search-history";
  function searchHistory() {
    try { return JSON.parse(LS.get(HISTORY_KEY, "[]")) || []; } catch (_) { return []; }
  }
  function pushSearchHistory(query) {
    const q = query.trim();
    if (!q) return;
    const list = [q, ...searchHistory().filter((item) => item !== q)].slice(0, 8);
    LS.set(HISTORY_KEY, JSON.stringify(list));
  }
  function renderSearchHistory(mode = "history") {
    el.searchHistory.innerHTML = "";
    el.searchHistory.dataset.mode = mode;
    if (mode === "syntax") {
      const rows = [
        ["tag:work", "only notes tagged #work"],
        ["pinned:true", "only pinned notes"],
        ["before:2026-06-01", "edited before that day"],
        ["after:2026-01-01", "edited on or after that day"],
        ["meeting tag:work", "free text + filters together"],
      ];
      rows.forEach(([code, text]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "history-row";
        b.innerHTML = `<code></code><span></span>`;
        b.querySelector("code").textContent = code;
        b.querySelector("span").textContent = text;
        b.addEventListener("click", () => {
          el.search.value = code;
          state.query = code;
          el.searchHistory.hidden = true;
          loadNotes();
        });
        el.searchHistory.appendChild(b);
      });
      el.searchHistory.hidden = false;
      return;
    }
    const list = searchHistory();
    if (!list.length) { el.searchHistory.hidden = true; return; }
    const head = document.createElement("div");
    head.className = "history-head";
    head.innerHTML = "<span>Recent searches</span>";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "link-btn";
    clear.textContent = "clear";
    clear.addEventListener("click", () => {
      LS.remove(HISTORY_KEY);
      el.searchHistory.hidden = true;
    });
    head.appendChild(clear);
    el.searchHistory.appendChild(head);
    list.forEach((q) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "history-row";
      b.textContent = q;
      b.addEventListener("click", () => {
        el.search.value = q;
        state.query = q;
        el.searchHistory.hidden = true;
        loadNotes();
      });
      el.searchHistory.appendChild(b);
    });
    el.searchHistory.hidden = false;
  }

  /* ───────── Saved views ───────── */

  const VIEWS_KEY = "mn-saved-views";
  function savedViews() {
    try { return JSON.parse(LS.get(VIEWS_KEY, "[]")) || []; } catch (_) { return []; }
  }
  function renderSavedViews() {
    const views = savedViews();
    el.savedViews.innerHTML = "";
    el.savedViews.hidden = !views.length;
    views.forEach((view, index) => {
      const chip = document.createElement("span");
      chip.className = "saved-view";
      const label = document.createElement("button");
      label.type = "button";
      label.className = "saved-view-label";
      label.textContent = view.name;
      label.title = `${view.view}${view.tag ? ` · #${view.tag}` : ""}${view.query ? ` · “${view.query}”` : ""}`;
      label.addEventListener("click", () => applySavedView(view));
      const del = document.createElement("button");
      del.type = "button";
      del.className = "saved-view-del";
      del.textContent = "×";
      del.setAttribute("aria-label", `Delete view ${view.name}`);
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        const next = savedViews().filter((_, i) => i !== index);
        LS.set(VIEWS_KEY, JSON.stringify(next));
        renderSavedViews();
      });
      chip.append(label, del);
      el.savedViews.appendChild(chip);
    });
  }
  function applySavedView(view) {
    state.view = view.view || "notes";
    state.query = view.query || "";
    state.tagFilter = view.tag || null;
    state.sort = view.sort || "updated";
    el.search.value = state.query;
    el.sort.value = state.sort;
    el.tagFilterBar.hidden = !state.tagFilter;
    if (state.tagFilter) el.tagFilterChip.textContent = `#${state.tagFilter}`;
    syncViewButtons();
    renderTagCloud();
    loadNotes();
    toast(`View “${view.name}” applied`);
  }
  function saveCurrentView() {
    const suggested = state.tagFilter
      ? `#${state.tagFilter}`
      : state.query || (state.view === "archive" ? "Archive" : "My view");
    const name = window.prompt("Name this view:", suggested);
    if (!name || !name.trim()) return;
    const views = savedViews();
    views.push({
      name: name.trim().slice(0, 40),
      view: state.view,
      query: state.query,
      tag: state.tagFilter,
      sort: state.sort,
    });
    LS.set(VIEWS_KEY, JSON.stringify(views.slice(-8)));
    renderSavedViews();
    toast(t("toast.viewSaved"));
  }

  /* ───────── Tag autocomplete ───────── */

  function updateTagSuggest() {
    const raw = el.tags.value;
    const comma = raw.lastIndexOf(",");
    const fragment = raw.slice(comma + 1).trim().toLowerCase();
    const chosen = splitTags(raw.slice(0, comma + 1));
    const matches = state.tags
      .map((t) => t.tag)
      .filter((tag) => !chosen.includes(tag) && (!fragment || tag.includes(fragment)))
      .slice(0, 8);
    if (!fragment && !matches.length) { el.tagSuggest.hidden = true; return; }
    el.tagSuggest.innerHTML = "";
    matches.forEach((tag) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tag-suggest-item";
      b.textContent = `#${tag}`;
      b.addEventListener("mousedown", (e) => {
        e.preventDefault();
        const head = comma >= 0 ? raw.slice(0, comma + 1) : "";
        el.tags.value = `${head}${head ? " " : ""}${tag}, `;
        el.tags.focus();
        el.tagSuggest.hidden = true;
        if (!state.dirty) setDirty(true);
        scheduleAutosave();
      });
      el.tagSuggest.appendChild(b);
    });
    el.tagSuggest.hidden = el.tagSuggest.childElementCount === 0;
  }

  /* ───────── Command palette ───────── */

  const COMMANDS = [
    { id: "new", label: "New note", hint: "n", run: () => newNote() },
    { id: "palette", label: "Command palette", hint: "p", run: () => openPalette() },
    { id: "capture", label: "Quick capture to the Inbox", hint: "c", run: () => openCapture() },
    { id: "copy-md", label: "Copy raw Markdown", run: () => copyRawMarkdown() },
    { id: "print", label: "Print / save as PDF", hint: "", run: () => printNote() },
    { id: "focus", label: "Toggle focus mode", hint: "z", run: () => toggleFocus() },
    { id: "toc", label: "Toggle outline panel", hint: "o", run: () => toggleOutline() },
    { id: "duplicate", label: "Duplicate this note", run: () => duplicateCurrent() },
    { id: "archive", label: "Archive / unarchive this note", run: () => toggleArchive() },
    { id: "random", label: "Open a random note", hint: "r", run: () => openRandomNote() },
    { id: "transfer", label: "Import, export & templates", hint: "i", run: () => openTransferDialog() },
    { id: "save-view", label: "Save the current view", run: () => saveCurrentView() },
    { id: "stats", label: "Show statistics", run: () => openStats() },
    { id: "settings", label: "Open settings", run: () => openSettings() },
    { id: "shortcuts", label: "Keyboard shortcuts", hint: "?", run: () => el.shortcutsDialog.showModal() },
    { id: "theme", label: "Cycle theme (dark → light → system)", run: () => cycleTheme() },
  ];

  function paletteItems(query) {
    const q = query.trim().toLowerCase();
    const cmds = COMMANDS.filter((c) => !q || c.label.toLowerCase().includes(q));
    return cmds.map((c) => ({ type: "command", label: c.label, hint: c.hint, run: c.run }));
  }

  let paletteSelection = 0;
  let paletteNotes = [];
  let paletteQuery = "";

  function renderPalette() {
    const q = paletteQuery.trim().toLowerCase();
    const items = [
      ...paletteItems(paletteQuery),
      ...paletteNotes
        .filter((n) => !q || n.title.toLowerCase().includes(q))
        .map((n) => ({
          type: "note",
          label: n.title,
          hint: n.pinned ? "pinned" : "",
          run: () => openNote(n.id),
        })),
    ].slice(0, 12);
    paletteSelection = Math.min(paletteSelection, Math.max(0, items.length - 1));
    el.paletteResults.innerHTML = "";
    if (!items.length) {
      const li = document.createElement("li");
      li.className = "palette-item muted";
      li.textContent = t("pal.none");
      el.paletteResults.appendChild(li);
      return;
    }
    items.forEach((item, index) => {
      const li = document.createElement("li");
      li.className = `palette-item${index === paletteSelection ? " active" : ""}`;
      li.setAttribute("role", "option");
      const main = document.createElement("span");
      main.textContent = trText(item.label);
      const meta = document.createElement("span");
      meta.className = "palette-meta";
      meta.textContent = item.type === "note" ? (item.hint || t("pal.note")) : (item.hint || t("pal.command"));
      li.append(main, meta);
      li.addEventListener("mouseenter", () => { paletteSelection = index; renderPalette(); });
      li.addEventListener("click", () => {
        el.paletteDialog.close();
        item.run();
      });
      el.paletteResults.appendChild(li);
    });
    el.paletteResults.dataset.count = String(items.length);
  }

  async function refreshPaletteNotes(query) {
    try {
      const qs = query ? `/notes?q=${encodeURIComponent(query)}` : "/notes";
      paletteNotes = await api(qs);
    } catch (_) { paletteNotes = state.notes; }
    renderPalette();
  }

  function openPalette() {
    paletteQuery = "";
    paletteSelection = 0;
    el.paletteInput.value = "";
    paletteNotes = state.notes;
    renderPalette();
    if (!el.paletteDialog.open) el.paletteDialog.showModal();
    el.paletteInput.focus();
  }

  function movePalette(delta) {
    const count = Number(el.paletteResults.dataset.count || 0);
    if (!count) return;
    paletteSelection = (paletteSelection + delta + count) % count;
    renderPalette();
    const active = el.paletteResults.querySelector(".palette-item.active");
    if (active) active.scrollIntoView({ block: "nearest" });
  }

  function runPaletteSelection() {
    const active = el.paletteResults.querySelector(".palette-item.active");
    if (active) active.click();
  }

  /* ───────── Settings, stats, theme cycling ───────── */

  function syncSettings() {
    if (el.prefLang) el.prefLang.value = prefs.lang;
    el.prefTheme.value = prefs.theme;
    el.prefFont.value = prefs.font;
    el.prefSize.value = String(prefs.size);
    el.prefSizeLabel.textContent = `${prefs.size}px`;
    el.prefCompact.checked = prefs.compact;
    el.prefSpellcheck.checked = prefs.spellcheck;
    el.prefGutter.checked = prefs.gutter;
    el.prefGoal.value = String(prefs.goal);
  }

  function openSettings() {
    syncSettings();
    if (!el.settingsDialog.open) el.settingsDialog.showModal();
  }

  function applyPrefs() {
    document.documentElement.dataset.font = prefs.font;
    document.documentElement.style.setProperty("--editor-size", `${prefs.size}px`);
    el.app.classList.toggle("compact", prefs.compact);
    el.content.spellcheck = prefs.spellcheck;
    updateGutter();
    updateGoal();
  }

  async function openStats() {
    el.statsBody.innerHTML = '<p class="muted small">Loading…</p>';
    if (!el.statsDialog.open) el.statsDialog.showModal();
    try {
      const s = await api("/stats");
      const rows = [
        [t("stat.notes"), s.notes],
        [t("stat.pinned"), s.pinned],
        [t("stat.archived"), s.archived],
        [t("stat.trashed"), s.trashed],
        [t("stat.words"), s.words],
        [t("stat.chars"), s.characters],
        [t("stat.average"), t("stat.averageValue", { n: s.average_words })],
        [t("stat.tags"), s.tags],
        [t("stat.versions"), s.versions],
      ];
      const grid = document.createElement("div");
      grid.className = "stats-grid";
      rows.forEach(([label, value]) => {
        const cell = document.createElement("div");
        cell.className = "stat-cell";
        const v = document.createElement("strong");
        v.textContent = String(value);
        const l = document.createElement("span");
        l.textContent = label;
        cell.append(v, l);
        grid.appendChild(cell);
      });
      el.statsBody.innerHTML = "";
      el.statsBody.appendChild(grid);
      if (s.top_tags && s.top_tags.length) {
        const head = document.createElement("h3");
        head.textContent = t("stat.mostTags");
        const cloud = document.createElement("div");
        cloud.className = "tag-cloud";
        s.top_tags.forEach(({ tag, count }) => {
          const chip = document.createElement("span");
          chip.className = "tag-chip";
          chip.textContent = `#${tag} ${count}`;
          chip.addEventListener("click", () => {
            el.statsDialog.close();
            setTagFilter(tag);
          });
          cloud.appendChild(chip);
        });
        el.statsBody.append(head, cloud);
      }
      if (s.longest) {
        const longest = document.createElement("p");
        longest.className = "muted small";
        longest.textContent = t("stat.longest", { title: s.longest.title, n: s.longest.words });
        el.statsBody.appendChild(longest);
      }
      loadHeatmap();
      loadDuplicates();
    } catch (err) {
      el.statsBody.innerHTML = "";
      const p = document.createElement("p");
      p.className = "muted small";
      p.textContent = err.message;
      el.statsBody.appendChild(p);
    }
  }

  function cycleTheme() {
    const order = ["dark", "light", "auto"];
    const next = order[(order.indexOf(prefs.theme) + 1) % order.length];
    applyTheme(next);
    applyPrefs();
    if (el.settingsDialog.open) syncSettings();
    toast(next === "auto" ? t("toast.themeAuto") : t(`toast.theme.${next}`));
  }

  /* ───────── Backup reminder ───────── */

  const BACKUP_KEY = "mn-last-backup";
  const BACKUP_DAYS = 7;

  function backupAge() {
    const last = Number(LS.get(BACKUP_KEY, 0));
    if (!last) return null;
    return (Date.now() - last) / 86_400_000;
  }

  function checkBackupReminder() {
    const age = backupAge();
    const due = age === null || age >= BACKUP_DAYS;
    el.backupChip.hidden = !due;
    if (!due) return;
    el.backupChip.textContent = age === null ? t("backup") : `${t("backup")} · ${Math.floor(age)}d`;
    setTimeout(() => {
      toast(
        age === null
          ? t("toast.noBackup")
          : t("toast.lastBackup", { n: Math.floor(age) }),
        { actionLabel: t("btn.export"), action: () => openTransferDialog(), ms: 9000 }
      );
    }, 1500);
  }

  function markBackupDone() {
    LS.set(BACKUP_KEY, String(Date.now()));
    el.backupChip.hidden = true;
    toast(t("toast.backupDone"));
  }

  /* ───────── Command wiring ───────── */

  function closeMoreMenu() {
    el.moreMenu.hidden = true;
    el.moreBtn.setAttribute("aria-expanded", "false");
  }

  function runCommand(cmd) {
    closeMoreMenu();
    switch (cmd) {
      case "palette": openPalette(); break;
      case "copy-md": copyRawMarkdown(); break;
      case "print": printNote(); break;
      case "focus": toggleFocus(); break;
      case "outline": toggleOutline(); break;
      case "duplicate": duplicateCurrent(); break;
      case "archive": toggleArchive(); break;
      case "random": openRandomNote(); break;
      case "save-view": saveCurrentView(); break;
      case "stats": openStats(); break;
      case "settings": openSettings(); break;
      case "shortcuts": el.shortcutsDialog.showModal(); break;
      case "transfer": openTransferDialog(); break;
      case "tasks": openTasks(); break;
      case "graph": openGraph(); break;
      case "find": openFindBar(); break;
      case "cleanup": openCleanup(); break;
      case "capture": openCapture(); break;
      case "encrypt": toggleEncryption(); break;
      default: break;
    }
  }

  function initExtras() {
    applyPrefs();

    /* outline panel */
    el.tocBtn.addEventListener("click", () => toggleOutline());
    el.tocClose.addEventListener("click", () => toggleOutline(false));

    /* more menu */
    el.moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = el.moreMenu.hidden;
      el.moreMenu.hidden = !open;
      el.moreBtn.setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("click", (e) => {
      if (!el.moreMenu.hidden && !e.target.closest(".more-wrap")) closeMoreMenu();
    });
    el.moreMenu.querySelectorAll("[data-cmd]").forEach((b) => {
      b.addEventListener("click", () => runCommand(b.dataset.cmd));
    });

    /* command palette */
    el.paletteInput.addEventListener("input", () => {
      paletteQuery = el.paletteInput.value;
      paletteSelection = 0;
      renderPalette();
      clearTimeout(el.paletteInput._t);
      el.paletteInput._t = setTimeout(() => refreshPaletteNotes(paletteQuery), 120);
    });
    el.paletteInput.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); movePalette(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); movePalette(-1); }
      else if (e.key === "Enter") { e.preventDefault(); runPaletteSelection(); }
    });

    /* settings */
    el.prefTheme.addEventListener("change", () => {
      applyTheme(el.prefTheme.value);
      applyPrefs();
    });
    if (el.prefLang) {
      el.prefLang.addEventListener("change", () => setLanguage(el.prefLang.value));
    }
    el.prefFont.addEventListener("change", () => {
      prefs.font = el.prefFont.value; savePrefs(); applyPrefs();
    });
    el.prefSize.addEventListener("input", () => {
      prefs.size = Number(el.prefSize.value);
      el.prefSizeLabel.textContent = `${prefs.size}px`;
      savePrefs(); applyPrefs();
    });
    el.prefCompact.addEventListener("change", () => {
      prefs.compact = el.prefCompact.checked; savePrefs(); applyPrefs();
    });
    el.prefSpellcheck.addEventListener("change", () => {
      prefs.spellcheck = el.prefSpellcheck.checked; savePrefs(); applyPrefs();
    });
    el.prefGutter.addEventListener("change", () => {
      prefs.gutter = el.prefGutter.checked; savePrefs(); applyPrefs();
    });
    el.prefGoal.addEventListener("change", () => {
      prefs.goal = Math.max(0, Number(el.prefGoal.value) || 0);
      savePrefs(); updateGoal();
    });

    /* search history + syntax */
    const showHistory = () => {
      if (!el.search.value.trim()) renderSearchHistory("history");
      else el.searchHistory.hidden = true;
    };
    el.search.addEventListener("focus", showHistory);
    el.search.addEventListener("click", showHistory);
    el.search.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        pushSearchHistory(el.search.value);
        state.query = el.search.value.trim();
        el.searchHistory.hidden = true;
        loadNotes();
      } else if (e.key === "Escape") {
        el.searchHistory.hidden = true;
      }
    });
    el.search.addEventListener("blur", () => {
      setTimeout(() => { el.searchHistory.hidden = true; }, 150);
    });
    el.searchHelp.addEventListener("click", (e) => {
      e.stopPropagation();
      const alreadySyntax = !el.searchHistory.hidden
        && el.searchHistory.dataset.mode === "syntax";
      if (alreadySyntax) { el.searchHistory.hidden = true; return; }
      renderSearchHistory("syntax");
    });
    el.searchHistory.addEventListener("mousedown", (e) => e.preventDefault());
    document.addEventListener("click", (e) => {
      // any click outside the search box closes the history / syntax popover
      if (!e.target.closest(".search-box")) el.searchHistory.hidden = true;
    });

    /* tag autocomplete */
    el.tags.addEventListener("input", updateTagSuggest);
    el.tags.addEventListener("blur", () => setTimeout(() => { el.tagSuggest.hidden = true; }, 120));
    el.tags.addEventListener("keydown", (e) => {
      if (e.key === "Escape") el.tagSuggest.hidden = true;
    });

    /* saved views */
    renderSavedViews();

    /* backup reminder */
    el.backupChip.addEventListener("click", () => openTransferDialog());
    el.exportJson.addEventListener("click", () => markBackupDone());
    checkBackupReminder();

    /* preview: wiki links + heading flash */
    el.preview.addEventListener("click", (e) => {
      const wiki = e.target.closest(".wiki");
      if (wiki) {
        e.preventDefault();
        openWiki(wiki.dataset.wiki);
      }
    });

    /* editor: line numbers, caret tracking, smart enter, auto pairs */
    el.content.addEventListener("input", () => {
      updateGutter();
      scheduleSideData();
    });
    ["click", "keyup", "scroll"].forEach((ev) => {
      el.content.addEventListener(ev, () => {
        updateGutter();
        if (ev === "scroll") el.gutter.scrollTop = el.content.scrollTop;
      });
    });

    el.content.addEventListener("keydown", (e) => {
      if (e.key === "Tab" && e.shiftKey) {
        e.preventDefault();
        const start = el.content.selectionStart;
        const lineStart = el.content.value.lastIndexOf("\n", start - 1) + 1;
        if (el.content.value.slice(lineStart, lineStart + 2) === "  ") {
          el.content.setRangeText("", lineStart, lineStart + 2, "end");
          el.content.dispatchEvent(new Event("input", { bubbles: true }));
        }
        return;
      }
      if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey) return;
      const pos = el.content.selectionStart;
      if (pos !== el.content.selectionEnd) return;
      const before = el.content.value.slice(0, pos);
      const line = before.slice(before.lastIndexOf("\n") + 1);
      const match = line.match(/^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/);
      if (!match) return;
      e.preventDefault();
      const [, indent, marker, task] = match;
      const body = line.slice(match[0].length);
      if (!body.trim()) {
        el.content.setRangeText("", pos - line.length, pos, "end");
      } else {
        const next = task
          ? `${indent}${marker} [ ] `
          : /^\d/.test(marker)
            ? `${indent}${Number.parseInt(marker, 10) + 1}. `
            : `${indent}${marker} `;
        el.content.setRangeText(`\n${next}`, pos, pos, "end");
      }
      el.content.dispatchEvent(new Event("input", { bubbles: true }));
    });

    el.content.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const pairs = { "*": "**", "_": "__", "`": "`", "[": "[[ ]]", "(": ")" };
      const start = el.content.selectionStart;
      const end = el.content.selectionEnd;
      if (start === end) return;
      if (e.key === "*" || e.key === "_") {
        e.preventDefault();
        const selected = el.content.value.slice(start, end);
        const mark = e.key === "*" ? "**" : "__";
        el.content.setRangeText(`${mark}${selected}${mark}`, start, end, "end");
        el.content.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });

    /* Every global key is defined once, in initShortcuts() near the
       bottom of this file — nothing else may bind keydown. */
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeMoreMenu();
    });

    /* bulk archive / unarchive buttons */
    const mkBulk = (action, label) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn small";
      b.dataset.bulkExtra = action;
      b.textContent = label;
      b.addEventListener("click", () => runBulk(action));
      el.bulkBar.appendChild(b);
      return b;
    };
    el.bulkArchive = mkBulk("archive", "Archive");
    el.bulkUnarchive = mkBulk("unarchive", "Unarchive");
  }

  /* ═══════════════════════════════════════════════════════════════════
     v2.2 extras — tasks, link graph, diff, find & replace, slash
     commands, cleanup, quick capture, heat map, duplicates, recent
     notes, keyboard navigation, offline queue, conflict handling and
     per-note encryption.
     ═══════════════════════════════════════════════════════════════════ */

  Object.assign(el, {
    recentPanel: $("recent-panel"),
    recentList: $("recent-list"),
    recentCount: $("recent-count"),
    findBar: $("find-bar"),
    findInput: $("find-input"),
    findReplace: $("find-replace"),
    findRegex: $("find-regex"),
    findPrev: $("find-prev"),
    findNext: $("find-next"),
    findReplaceOne: $("find-replace-one"),
    findReplaceAll: $("find-replace-all"),
    findCount: $("find-count"),
    findClose: $("find-close"),
    slashMenu: $("slash-menu"),
    tasksDialog: $("tasks-dialog"),
    tasksList: $("tasks-list"),
    tasksSummary: $("tasks-summary"),
    tasksShowDone: $("tasks-show-done"),
    graphDialog: $("graph-dialog"),
    graphCanvas: $("graph-canvas"),
    graphSummary: $("graph-summary"),
    diffDialog: $("diff-dialog"),
    diffTitle: $("diff-title"),
    diffOld: $("diff-old"),
    diffNew: $("diff-new"),
    diffSummary: $("diff-summary"),
    cleanupDialog: $("cleanup-dialog"),
    cleanupList: $("cleanup-list"),
    cleanupApply: $("cleanup-apply"),
    captureDialog: $("capture-dialog"),
    captureText: $("capture-text"),
    captureSave: $("capture-save"),
    conflictDialog: $("conflict-dialog"),
    conflictPreview: $("conflict-preview"),
    conflictMine: $("conflict-mine"),
    conflictTheirs: $("conflict-theirs"),
    cryptoDialog: $("crypto-dialog"),
    cryptoTitle: $("crypto-title"),
    cryptoHint: $("crypto-hint"),
    cryptoPass: $("crypto-pass"),
    cryptoPass2: $("crypto-pass2"),
    cryptoOk: $("crypto-ok"),
    encryptLabel: $("encrypt-label"),
    heatmap: $("heatmap"),
    duplicatesList: $("duplicates-list"),
    smartViews: $("smart-views"),
    brokenCount: $("broken-count"),
    brokenDialog: $("broken-dialog"),
    brokenList: $("broken-list"),
    brokenSummary: $("broken-summary"),
    brokenRefresh: $("broken-refresh"),
    exportZip: $("export-zip"),
    backupPass: $("backup-pass"),
    pickBackupZip: $("pick-backup-zip"),
    importZip: $("import-zip"),
    pickZip: $("pick-zip"),
    snapshotNow: $("snapshot-now"),
    snapshotList: $("snapshot-list"),
  });

  /* ───────── Recently opened notes ───────── */

  const RECENT_KEY = "mn-recent";

  function recentNotes() {
    try { return JSON.parse(LS.get(RECENT_KEY, "[]")) || []; } catch (_) { return []; }
  }

  function pushRecent(note) {
    if (!note || !note.id) return;
    const list = recentNotes().filter((item) => item.id !== note.id);
    list.unshift({ id: note.id, title: note.title });
    LS.set(RECENT_KEY, JSON.stringify(list.slice(0, 8)));
    renderRecent();
  }

  function renderRecent() {
    const list = recentNotes();
    el.recentCount.textContent = list.length ? String(list.length) : "";
    el.recentList.innerHTML = "";
    if (!list.length) {
      el.recentList.innerHTML = '<span class="muted small">Open a few notes and they show up here.</span>';
      return;
    }
    list.forEach((item) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "recent-item";
      b.textContent = item.title;
      b.title = item.title;
      b.addEventListener("click", () => openNote(item.id));
      el.recentList.appendChild(b);
    });
  }

  function forgetRecent(noteId) {
    const list = recentNotes().filter((item) => item.id !== noteId);
    LS.set(RECENT_KEY, JSON.stringify(list));
    renderRecent();
  }

  /* ───────── Find & replace ───────── */

  const findState = { matches: [], index: 0 };

  function openFindBar() {
    el.findBar.hidden = false;
    el.findInput.focus();
    el.findInput.select();
    refreshFind();
  }

  function closeFindBar() {
    el.findBar.hidden = true;
    el.content.focus();
  }

  function matchesOf(text, needle, regex) {
    const out = [];
    if (!needle) return out;
    if (regex) {
      let re;
      try { re = new RegExp(needle, "gi"); } catch (_) { return out; }
      let m;
      let guard = 0;
      while ((m = re.exec(text)) && guard < 5000) {
        guard += 1;
        if (!m[0].length) { re.lastIndex += 1; continue; }
        out.push([m.index, m.index + m[0].length]);
      }
      return out;
    }
    const haystack = text.toLowerCase();
    const lower = needle.toLowerCase();
    let from = 0;
    let idx = haystack.indexOf(lower, from);
    while (idx >= 0 && out.length < 5000) {
      out.push([idx, idx + needle.length]);
      from = idx + Math.max(1, needle.length);
      idx = haystack.indexOf(lower, from);
    }
    return out;
  }

  function refreshFind() {
    const needle = el.findInput.value;
    findState.matches = matchesOf(el.content.value, needle, el.findRegex.checked);
    if (!findState.matches.length) {
      el.findCount.textContent = needle ? "no matches" : "";
      return;
    }
    const caret = el.content.selectionStart;
    const near = findState.matches.findIndex(([start, end]) => caret >= start && caret <= end);
    findState.index = near >= 0 ? near : findState.matches.findIndex(([start]) => start >= caret);
    if (findState.index < 0) findState.index = 0;
    el.findCount.textContent = `${findState.index + 1}/${findState.matches.length}`;
  }

  function selectMatch(index) {
    const match = findState.matches[index];
    if (!match) return;
    el.content.focus();
    el.content.setSelectionRange(match[0], match[1]);
    const before = el.content.value.slice(0, match[0]);
    const line = before.split("\n").length;
    const lineHeight = parseFloat(getComputedStyle(el.content).lineHeight) || 22;
    el.content.scrollTop = Math.max(0, (line - 3) * lineHeight);
  }

  function findStep(delta) {
    if (!findState.matches.length) { refreshFind(); return; }
    findState.index = (findState.index + delta + findState.matches.length) % findState.matches.length;
    el.findCount.textContent = `${findState.index + 1}/${findState.matches.length}`;
    selectMatch(findState.index);
  }

  function replaceCurrentMatch() {
    if (!findState.matches.length) return;
    const [start, end] = findState.matches[findState.index];
    const replacement = el.findReplace.value;
    el.content.setRangeText(replacement, start, end, "end");
    el.content.dispatchEvent(new Event("input", { bubbles: true }));
    refreshFind();
    selectMatch(findState.index);
  }

  function replaceEveryMatch() {
    const needle = el.findInput.value;
    if (!needle) return;
    const before = el.content.value;
    let after;
    if (el.findRegex.checked) {
      try {
        after = before.replace(new RegExp(needle, "gi"), el.findReplace.value);
      } catch (_) {
        toast("That regular expression is not valid", "error");
        return;
      }
    } else {
      after = before.split(needle).join(el.findReplace.value);
    }
    const count = findState.matches.length || matchesOf(before, needle, el.findRegex.checked).length;
    if (after === before) { toast("Nothing to replace"); return; }
    el.content.value = after;
    el.content.dispatchEvent(new Event("input", { bubbles: true }));
    refreshFind();
    toast(`Replaced ${count} occurrence${count === 1 ? "" : "s"}`);
  }

  /* ───────── Slash commands ───────── */

  const todayLabel = () => new Date().toLocaleDateString("tr-TR", {
    day: "2-digit", month: "long", year: "numeric",
  });
  const timeLabel = () => new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

  const SLASH_COMMANDS = [
    { key: "h1", label: "# Heading 1", text: "# " },
    { key: "h2", label: "## Heading 2", text: "## " },
    { key: "h3", label: "### Heading 3", text: "### " },
    { key: "task", label: "☑ Task", text: "- [ ] " },
    { key: "list", label: "• Bullet list", text: "- " },
    { key: "num", label: "1. Numbered list", text: "1. " },
    { key: "quote", label: "❝ Quote", text: "> " },
    { key: "code", label: "``` Code block", text: "```\n\n```\n" },
    { key: "table", label: "▦ Table", text: "| Column A | Column B |\n|---|---|\n| value | value |\n" },
    { key: "hr", label: "― Divider", text: "\n---\n" },
    { key: "link", label: "↗ Link", text: "[text](https://)" },
    { key: "wiki", label: "[[ Wiki link", text: "[[]]" },
    { key: "date", label: "📅 Today's date", text: () => todayLabel() },
    { key: "time", label: "🕒 Current time", text: () => timeLabel() },
    { key: "check", label: "✔ Today's daily heading", text: () => `## ${todayLabel()}\n\n` },
  ];

  const slashState = { active: false, start: 0, query: "", items: [], index: 0 };

  function lineBeforeCaret() {
    const pos = el.content.selectionStart;
    const before = el.content.value.slice(0, pos);
    return { pos, line: before.slice(before.lastIndexOf("\n") + 1) };
  }

  function openSlashMenu() {
    const { pos, line } = lineBeforeCaret();
    const match = line.match(/^\/([\p{L}\d-]*)$/u);
    if (!match) { closeSlashMenu(); return; }
    const query = match[1].toLowerCase();
    const items = SLASH_COMMANDS.filter((c) => !query || c.key.startsWith(query) || c.label.toLowerCase().includes(query));
    if (!items.length) { closeSlashMenu(); return; }
    slashState.active = true;
    slashState.start = pos - line.length;
    slashState.query = query;
    slashState.items = items;
    slashState.index = 0;
    renderSlashMenu();
  }

  function renderSlashMenu() {
    el.slashMenu.innerHTML = "";
    slashState.items.forEach((cmd, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `slash-item${index === slashState.index ? " active" : ""}`;
      const label = document.createElement("span");
      label.textContent = cmd.label;
      const key = document.createElement("kbd");
      key.textContent = `/${cmd.key}`;
      button.append(label, key);
      button.addEventListener("mousedown", (e) => {
        e.preventDefault();
        applySlashCommand(cmd);
      });
      el.slashMenu.appendChild(button);
    });
    el.slashMenu.hidden = false;
  }

  function closeSlashMenu() {
    slashState.active = false;
    el.slashMenu.hidden = true;
  }

  function applySlashCommand(cmd) {
    if (!cmd) return;
    const text = typeof cmd.text === "function" ? cmd.text() : cmd.text;
    const caret = el.content.selectionStart;
    el.content.setRangeText(text, slashState.start, caret, "end");
    closeSlashMenu();
    el.content.dispatchEvent(new Event("input", { bubbles: true }));
    el.content.focus();
  }

  /* ───────── Tasks across notes ───────── */

  async function loadTasks() {
    el.tasksList.innerHTML = '<li class="muted small">Loading…</li>';
    try {
      const data = await api(`/tasks?include_done=${el.tasksShowDone.checked}`);
      el.tasksSummary.textContent = t("tasks.summary", { open: data.open, total: data.total });
      el.tasksList.innerHTML = "";
      if (!data.tasks.length) {
        el.tasksList.innerHTML = '<li class="muted small">No tasks yet — write <code>- [ ] something</code> in any note.</li>';
        return;
      }
      const groups = new Map();
      data.tasks.forEach((task) => {
        if (!groups.has(task.note_id)) groups.set(task.note_id, { title: task.note_title, tasks: [] });
        groups.get(task.note_id).tasks.push(task);
      });
      groups.forEach((group, noteId) => {
        const head = document.createElement("li");
        head.className = "task-group";
        const link = document.createElement("button");
        link.type = "button";
        link.className = "task-note";
        link.textContent = group.title;
        link.addEventListener("click", () => { el.tasksDialog.close(); openNote(noteId); });
        head.appendChild(link);
        el.tasksList.appendChild(head);

        group.tasks.forEach((task) => {
          const li = document.createElement("li");
          li.className = "task-row" + (task.done ? " done" : "");
          const box = document.createElement("input");
          box.type = "checkbox";
          box.checked = task.done;
          box.setAttribute("aria-label", task.text);
          box.addEventListener("change", async () => {
            try {
              await jsonPost("/tasks/toggle", { note_id: task.note_id, line: task.line, done: box.checked });
              task.done = box.checked;
              li.classList.toggle("done", box.checked);
              await loadTasks();
              if (state.currentId === task.note_id) await refreshCurrentNote();
            } catch (err) { toast(err.message, "error"); box.checked = !box.checked; }
          });
          const text = document.createElement("span");
          text.textContent = task.text;
          li.append(box, text);
          el.tasksList.appendChild(li);
        });
      });
    } catch (err) {
      el.tasksList.innerHTML = "";
      const li = document.createElement("li");
      li.className = "muted small";
      li.textContent = err.message;
      el.tasksList.appendChild(li);
    }
  }

  function openTasks() {
    if (!el.tasksDialog.open) el.tasksDialog.showModal();
    loadTasks();
  }

  /* ───────── Link graph ───────── */

  let graphData = null;
  let graphNodes = [];

  async function openGraph() {
    if (!el.graphDialog.open) el.graphDialog.showModal();
    try {
      graphData = await api("/graph");
      const linked = graphData.nodes.filter((n) => n.degree > 0).length;
      el.graphSummary.textContent = t("graph.summary", {
        notes: graphData.nodes.length, links: graphData.edges.length, connected: linked,
      });
      drawGraph();
    } catch (err) {
      el.graphSummary.textContent = err.message;
    }
  }

  function layoutGraph(width, height) {
    if (!graphData) return;
    const nodes = graphData.nodes.map((node, index) => {
      const angle = (index / Math.max(1, graphData.nodes.length)) * Math.PI * 2;
      const radius = Math.min(width, height) * 0.34;
      return {
        ...node,
        x: width / 2 + Math.cos(angle) * radius,
        y: height / 2 + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      };
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const links = graphData.edges
      .map((edge) => ({ s: byId.get(edge.source), t: byId.get(edge.target) }))
      .filter((link) => link.s && link.t);

    for (let step = 0; step < 220; step += 1) {
      // repulsion
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i];
          const b = nodes[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let dist = Math.hypot(dx, dy) || 0.01;
          const force = 2600 / (dist * dist);
          dx = (dx / dist) * force;
          dy = (dy / dist) * force;
          a.vx += dx; a.vy += dy;
          b.vx -= dx; b.vy -= dy;
        }
      }
      // springs
      links.forEach(({ s, t }) => {
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const force = (dist - 110) * 0.012;
        s.vx += (dx / dist) * force;
        s.vy += (dy / dist) * force;
        t.vx -= (dx / dist) * force;
        t.vy -= (dy / dist) * force;
      });
      // gravity to the middle + clamp
      nodes.forEach((node) => {
        node.vx += (width / 2 - node.x) * 0.0009;
        node.vy += (height / 2 - node.y) * 0.0009;
        node.x = Math.min(width - 40, Math.max(40, node.x + node.vx * 0.5));
        node.y = Math.min(height - 30, Math.max(30, node.y + node.vy * 0.5));
        node.vx *= 0.6;
        node.vy *= 0.6;
      });
    }
    graphNodes = nodes;
    graphLinks = links;
  }

  let graphLinks = [];

  function drawGraph() {
    const canvas = el.graphCanvas;
    const cssWidth = 820;
    const cssHeight = 460;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = cssWidth * dpr;
    canvas.height = cssHeight * dpr;
    canvas.style.maxWidth = "100%";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const styles = getComputedStyle(document.documentElement);
    const accent = styles.getPropertyValue("--accent").trim() || "#6c8cff";
    const border = styles.getPropertyValue("--border-strong").trim() || "#444";
    const text = styles.getPropertyValue("--text").trim() || "#eee";
    const faint = styles.getPropertyValue("--text-faint").trim() || "#888";

    layoutGraph(cssWidth, cssHeight);

    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    graphLinks.forEach(({ s, t }) => {
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(t.x, t.y);
      ctx.stroke();
    });

    graphNodes.forEach((node) => {
      const radius = 6 + Math.min(10, node.degree * 2);
      ctx.beginPath();
      ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = node.degree ? accent : faint;
      ctx.globalAlpha = node.archived ? 0.35 : 1;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
      ctx.fillStyle = text;
      const label = node.title.length > 22 ? `${node.title.slice(0, 21)}…` : node.title;
      const width = ctx.measureText(label).width;
      ctx.fillText(label, node.x - width / 2, node.y + radius + 13);
    });
  }

  function graphClick(event) {
    const rect = el.graphCanvas.getBoundingClientRect();
    const scaleX = 820 / rect.width;
    const scaleY = 460 / rect.height;
    const x = (event.clientX - rect.left) * scaleX;
    const y = (event.clientY - rect.top) * scaleY;
    let best = null;
    let bestDist = 26;
    graphNodes.forEach((node) => {
      const dist = Math.hypot(node.x - x, node.y - y);
      if (dist < bestDist) { best = node; bestDist = dist; }
    });
    if (best) {
      el.graphDialog.close();
      openNote(best.id);
    }
  }

  /* ───────── Version diff ───────── */

  function lineDiff(oldText, newText) {
    const A = oldText.split("\n");
    const B = newText.split("\n");
    if (A.length > 1200 || B.length > 1200) {
      return { ops: [...A.map((l) => ["del", l]), ...B.map((l) => ["add", l])], trimmed: true };
    }
    const n = A.length;
    const m = B.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { ops.push(["eq", A[i]]); i += 1; j += 1; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push(["del", A[i]]); i += 1; }
      else { ops.push(["add", B[j]]); j += 1; }
    }
    while (i < n) { ops.push(["del", A[i]]); i += 1; }
    while (j < m) { ops.push(["add", B[j]]); j += 1; }
    return { ops, trimmed: false };
  }

  /* Word level diff: what actually changed inside the lines */
  function wordDiff(oldText, newText) {
    const A = oldText.split(/(\s+)/).filter((t) => t !== "");
    const B = newText.split(/(\s+)/).filter((t) => t !== "");
    if (A.length > 2500 || B.length > 2500) return null;
    const n = A.length;
    const m = B.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let k = m - 1; k >= 0; k -= 1) {
        dp[i][k] = A[i] === B[k] ? dp[i + 1][k + 1] + 1 : Math.max(dp[i + 1][k], dp[i][k + 1]);
      }
    }
    const ops = [];
    let i = 0;
    let k = 0;
    while (i < n && k < m) {
      if (A[i] === B[k]) { ops.push(["eq", A[i]]); i += 1; k += 1; }
      else if (dp[i + 1][k] >= dp[i][k + 1]) { ops.push(["del", A[i]]); i += 1; }
      else { ops.push(["add", B[k]]); k += 1; }
    }
    while (i < n) { ops.push(["del", A[i]]); i += 1; }
    while (k < m) { ops.push(["add", B[k]]); k += 1; }
    return ops;
  }

  function renderWordDiff(target, ops, side) {
    target.innerHTML = "";
    const frag = document.createDocumentFragment();
    let current = null;
    let currentKind = null;
    ops.forEach(([kind, text]) => {
      const relevant = kind === "eq" || (side === "old" ? kind === "del" : kind === "add");
      if (!relevant) return;
      if (kind === "eq") {
        current = null;
        currentKind = null;
        frag.appendChild(document.createTextNode(text));
        return;
      }
      if (currentKind !== kind || !current) {
        const span = document.createElement("span");
        span.className = kind === "del" ? "wd-del" : "wd-ins";
        frag.appendChild(span);
        current = span;
        currentKind = kind;
      }
      current.appendChild(document.createTextNode(text));
    });
    target.appendChild(frag);
  }

  async function openDiff(versionId, label) {
    if (!state.currentId) return;
    try {
      const version = await api(`/notes/${state.currentId}/versions/${versionId}`);
      const oldText = version.content || "";
      const newText = el.content.value;
      el.diffTitle.textContent = label || version.saved_at;

      const words = wordDiff(oldText, newText);
      if (words) {
        const added = words.filter((op) => op[0] === "add" && op[1].trim()).length;
        const removed = words.filter((op) => op[0] === "del" && op[1].trim()).length;
        el.diffSummary.textContent = `+${added} word${added === 1 ? "" : "s"} added · −${removed} removed`;
        renderWordDiff(el.diffOld, words, "old");
        renderWordDiff(el.diffNew, words, "new");
      } else {
        // very long notes: fall back to the fast line comparison
        const { ops, trimmed } = lineDiff(oldText, newText);
        const added = ops.filter((op) => op[0] === "add").length;
        const removed = ops.filter((op) => op[0] === "del").length;
        el.diffSummary.textContent = `${added} added · ${removed} removed${trimmed ? " · very long note, line by line" : ""}`;
        const render = (target, keep) => {
          target.innerHTML = "";
          ops.forEach(([kind, text]) => {
            if (kind === "add" && keep === "old") return;
            if (kind === "del" && keep === "new") return;
            const row = document.createElement("div");
            row.className = `diff-line ${kind === "eq" ? "" : kind}`;
            row.textContent = text || " ";
            target.appendChild(row);
          });
        };
        render(el.diffOld, "old");
        render(el.diffNew, "new");
      }
      if (!el.diffDialog.open) el.diffDialog.showModal();
    } catch (err) {
      toast(err.message, "error");
    }
  }

  /* ───────── Clean up (Markdown tidy) ───────── */

  function analyzeMarkdown(text) {
    const issues = [];
    const trailing = (text.match(/[ \t]+$/gm) || []).length;
    if (trailing) {
      issues.push({
        label: `Trailing spaces on ${trailing} line${trailing === 1 ? "" : "s"}`,
        fix: (value) => value.replace(/[ \t]+$/gm, ""),
      });
    }
    const blankRuns = (text.match(/\n{3,}/g) || []).length;
    if (blankRuns) {
      issues.push({
        label: `${blankRuns} run(s) of 3+ blank lines`,
        fix: (value) => value.replace(/\n{3,}/g, "\n\n"),
      });
    }
    const tabs = (text.match(/\t/g) || []).length;
    if (tabs) {
      issues.push({ label: `${tabs} tab character(s) in the indentation`, fix: (value) => value.replace(/\t/g, "  ") });
    }
    const headings = (text.match(/^#{1,6}[^#\s]/gm) || []).length;
    if (headings) {
      issues.push({
        label: `${headings} heading(s) missing the space after #`,
        fix: (value) => value.replace(/^(#{1,6})([^#\s])/gm, "$1 $2"),
      });
    }
    const bullets = (text.match(/^\s*[*+]\s/gm) || []).length;
    if (bullets) {
      issues.push({
        label: `${bullets} bullet(s) using * or + instead of -`,
        fix: (value) => value.replace(/^(\s*)[*+]\s/gm, "$1- "),
      });
    }
    const odd = (text.match(/^\s*-\s{2,}/gm) || []).length;
    if (odd) {
      issues.push({ label: `${odd} bullet(s) with extra spaces`, fix: (value) => value.replace(/^(\s*)-\s{2,}/gm, "$1- ") });
    }
    const fence = (text.match(/^\s*```/gm) || []).length;
    if (fence % 2 === 1) {
      issues.push({ label: "An unclosed ``` code block", fix: (value) => `${value.replace(/\s+$/, "")}\n\`\`\`\n` });
    }
    return issues;
  }

  function openCleanup() {
    const issues = analyzeMarkdown(el.content.value);
    el.cleanupList.innerHTML = "";
    if (!issues.length) {
      el.cleanupList.innerHTML = '<li class="muted small">Nothing to fix — this note is already tidy.</li>';
      el.cleanupApply.disabled = true;
    } else {
      el.cleanupApply.disabled = false;
      issues.forEach((issue) => {
        const li = document.createElement("li");
        li.textContent = issue.label;
        el.cleanupList.appendChild(li);
      });
    }
    el.cleanupList.dataset.issues = String(issues.length);
    if (!el.cleanupDialog.open) el.cleanupDialog.showModal();
    el.cleanupApply.onclick = () => {
      let text = el.content.value;
      analyzeMarkdown(text).forEach((issue) => { text = issue.fix(text); });
      el.content.value = text;
      el.content.dispatchEvent(new Event("input", { bubbles: true }));
      el.cleanupDialog.close();
      toast(t("toast.tidied"));
    };
  }

  /* ───────── Quick capture ───────── */

  function openCapture() {
    el.captureText.value = "";
    if (!el.captureDialog.open) el.captureDialog.showModal();
    el.captureText.focus();
  }

  async function saveCapture() {
    const text = el.captureText.value.trim();
    if (!text) { el.captureDialog.close(); return; }
    try {
      const notes = await api("/notes?q=Inbox");
      let inbox = notes.find((n) => n.title.toLowerCase() === "inbox");
      const entry = `- **${todayLabel()} ${timeLabel()}** — ${text.replace(/\n+/g, " ")}`;
      if (inbox) {
        const full = await api(`/notes/${inbox.id}`);
        const content = `${(full.content || "").replace(/\s+$/, "")}\n${entry}\n`;
        await jsonPost(`/notes/${full.id}`, {
          title: full.title,
          content,
          tags: splitTags(full.tags),
          force: true,
        }, "PUT");
      } else {
        inbox = await jsonPost("/notes", {
          title: "Inbox",
          content: `# Inbox\n\n${entry}\n`,
          tags: ["inbox"],
        });
      }
      el.captureDialog.close();
      await Promise.all([loadNotes(), loadTags()]);
      toast(t("toast.captured"), { actionLabel: t("btn.open2"), action: () => openNote(inbox.id), ms: 6000 });
    } catch (err) { toast(err.message, "error"); }
  }

  /* ───────── Heat map + duplicates (inside the stats dialog) ───────── */

  async function loadHeatmap() {
    try {
      const { activity } = await api("/activity?days=182");
      const counts = new Map(activity.map((row) => [row.date, row.created + row.updated]));
      const cells = [];
      const today = new Date();
      const start = new Date(today);
      start.setDate(start.getDate() - 181);
      // align to Monday
      const shift = (start.getDay() + 6) % 7;
      start.setDate(start.getDate() - shift);
      const end = new Date(today);
      end.setHours(23, 59, 59, 999);
      for (let day = new Date(start); day <= end; day.setDate(day.getDate() + 1)) {
        // local date, not toISOString(): that one shifts a day east of UTC
        const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
        const value = counts.get(key) || 0;
        const level = value === 0 ? 0 : value === 1 ? 1 : value <= 3 ? 2 : value <= 6 ? 3 : 4;
        cells.push({ key, value, level, future: false });
      }
      el.heatmap.innerHTML = "";
      cells.forEach((cell) => {
        const box = document.createElement("span");
        box.className = `heat-cell lvl-${cell.level}${cell.future ? " future" : ""}`;
        box.title = `${cell.key}: ${cell.value} change${cell.value === 1 ? "" : "s"}`;
        el.heatmap.appendChild(box);
      });
    } catch (_) {
      el.heatmap.innerHTML = '<span class="muted small">Activity is not available right now.</span>';
    }
  }

  async function loadDuplicates() {
    try {
      const { pairs } = await api("/duplicates");
      el.duplicatesList.innerHTML = "";
      if (!pairs.length) {
        el.duplicatesList.innerHTML = `<span class="muted small">${t("stat.noDuplicates")}</span>`;
        return;
      }
      pairs.slice(0, 6).forEach((pair) => {
        const row = document.createElement("div");
        row.className = "dup-row";
        const a = document.createElement("button");
        a.type = "button";
        a.className = "link-chip";
        a.textContent = pair.a.title;
        a.addEventListener("click", () => { el.statsDialog.close(); openNote(pair.a.id); });
        const b = document.createElement("button");
        b.type = "button";
        b.className = "link-chip";
        b.textContent = pair.b.title;
        b.addEventListener("click", () => { el.statsDialog.close(); openNote(pair.b.id); });
        const meta = document.createElement("span");
        meta.className = "muted small";
        meta.textContent = `${Math.round(pair.similarity * 100)}% similar`;
        row.append(a, b, meta);
        el.duplicatesList.appendChild(row);
      });
    } catch (_) {
      el.duplicatesList.innerHTML = '<span class="muted small">Could not check for duplicates.</span>';
    }
  }

  /* ───────── Conflicts, offline queue ───────── */

  const QUEUE_KEY = "mn-offline-queue";

  function readQueue() {
    try { return JSON.parse(LS.get(QUEUE_KEY, "[]")) || []; } catch (_) { return []; }
  }

  function writeQueue(items) { LS.set(QUEUE_KEY, JSON.stringify(items.slice(-25))); }

  function queueSave(payload) {
    const items = readQueue().filter((item) => item.id !== payload.id);
    items.push(payload);
    writeQueue(items);
    setStatus(t("status.queued"), "warn");
  }

  async function flushQueue() {
    const items = readQueue();
    if (!items.length) return;
    const rest = [];
    for (const item of items) {
      try {
        const saved = await api(`/notes/${item.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...item.body, force: true }),
        });
        // keep our idea of the server version fresh, otherwise the next
        // autosave would look like a conflict to the optimistic lock
        if (state.currentId === item.id && saved) {
          state.currentNote = saved;
          setDirty(false);
        }
      } catch (_) {
        rest.push(item);
      }
    }
    writeQueue(rest);
    if (items.length !== rest.length) {
      setStatus(t("status.queuedSent"));
      toast(`Sent ${items.length - rest.length} queued change(s)`);
      await Promise.all([loadNotes(), loadTags()]);
    }
  }

  let pendingConflict = null;
  let conflictOpen = false;

  async function forceSave() {
    for (let attempt = 0; attempt < 50 && state.saving; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return saveNote({ silent: true, force: true });
  }

  function handleConflict(serverNote) {
    const base = state.currentNote;
    // Nothing was actually overwritten (the server copy is what we started
    // from): just retry with the force flag.
    // only the text matters here: if the server text is still what we started
    // from, nobody else edited it and we can simply force our version through
    if (base && serverNote.content === base.content) {
      return saveNote({ silent: true, force: true });
    }
    pendingConflict = serverNote;
    conflictOpen = true;
    el.conflictPreview.textContent =
      `Saved version (${serverNote.updated_at}):\n${(serverNote.content || "").slice(0, 400)}`;
    if (!el.conflictDialog.open) el.conflictDialog.showModal();
  }

  /* ───────── Encryption (WebCrypto, key never leaves the browser) ───────── */

  const ENC_PREFIX = "ENCv1:";
  const encCache = { pass: null, noteId: null };

  const b64 = {
    encode(bytes) {
      let binary = "";
      bytes.forEach((b) => { binary += String.fromCharCode(b); });
      return btoa(binary);
    },
    decode(text) {
      const binary = atob(text);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return bytes;
    },
  };

  async function deriveKey(password, salt) {
    const base = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: 150000, hash: "SHA-256" },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function encryptText(text, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt);
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(text));
    return `${ENC_PREFIX}${b64.encode(salt)}:${b64.encode(iv)}:${b64.encode(new Uint8Array(data))}`;
  }

  async function decryptText(payload, password) {
    const [saltPart, ivPart, dataPart] = payload.slice(ENC_PREFIX.length).split(":");
    if (!saltPart || !ivPart || !dataPart) throw new Error("Broken encrypted note");
    const key = await deriveKey(password, b64.decode(saltPart));
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64.decode(ivPart) }, key, b64.decode(dataPart)
    );
    return new TextDecoder().decode(plain);
  }

  const isEncrypted = (content) => typeof content === "string" && content.startsWith(ENC_PREFIX);

  function askPassword({ title, hint, confirm = false }) {
    el.cryptoTitle.textContent = title;
    el.cryptoHint.textContent = hint;
    el.cryptoPass.value = "";
    el.cryptoPass2.value = "";
    el.cryptoPass2.hidden = !confirm;
    if (!el.cryptoDialog.open) el.cryptoDialog.showModal();
    el.cryptoPass.focus();
    return new Promise((resolve) => {
      const finish = (value) => {
        el.cryptoOk.onclick = null;
        el.cryptoDialog.onclose = null;
        el.cryptoPass.onkeydown = null;
        el.cryptoPass2.onkeydown = null;
        if (el.cryptoDialog.open) el.cryptoDialog.close();
        resolve(value);
      };
      el.cryptoOk.onclick = () => {
        const pass = el.cryptoPass.value;
        if (!pass) { toast("A password is required", "error"); return; }
        if (confirm && pass !== el.cryptoPass2.value) { toast("The passwords do not match", "error"); return; }
        finish(pass);
      };
      const enter = (e) => { if (e.key === "Enter") { e.preventDefault(); el.cryptoOk.click(); } };
      el.cryptoPass.onkeydown = enter;
      el.cryptoPass2.onkeydown = enter;
      el.cryptoDialog.onclose = () => resolve(null);
    });
  }

  async function unlockCurrent() {
    if (!state.currentId || !state.encrypted) return;
    const pass = await askPassword({
      title: "Unlock note",
      hint: "This note is encrypted. The password never leaves your browser.",
    });
    if (!pass) return;
    try {
      const note = await api(`/notes/${state.currentId}`);
      const plain = await decryptText(note.content, pass);
      encCache.pass = pass;
      encCache.noteId = note.id;
      state.locked = false;
      state.encPass = pass;
      el.content.readOnly = false;
      el.content.value = plain;
      updateStats();
      renderPreview();
      setStatus("Unlocked");
      toast(t("toast.unlocked"));
    } catch (_) {
      toast("Wrong password", "error");
    }
  }

  async function toggleEncryption() {
    if (!state.currentId) { toast("Open a note first", "error"); return; }
    if (state.encrypted && state.locked) return unlockCurrent();
    if (state.encrypted) {
      const pass = await askPassword({
        title: "Remove encryption",
        hint: "Enter the current password to store this note as plain text again.",
      });
      if (!pass) return;
      try {
        const note = await api(`/notes/${state.currentId}`);
        const plain = await decryptText(note.content, pass);
        await jsonPost(`/notes/${state.currentId}`, {
          title: note.title, content: plain, tags: splitTags(note.tags), force: true,
        }, "PUT");
        state.encrypted = false;
        state.locked = false;
        state.encPass = null;
        el.content.readOnly = false;
        el.content.value = plain;
        updateStats();
        renderPreview();
        updateEncryptLabel();
        await loadNotes();
        toast(t("toast.encRemoved"));
      } catch (_) {
        toast("Wrong password", "error");
      }
      return;
    }
    const pass = await askPassword({
      title: "Encrypt this note",
      hint: "The text is encrypted in the browser. If you forget the password the text is gone — there is no recovery.",
      confirm: true,
    });
    if (!pass) return;
    try {
      const payload = await encryptText(el.content.value, pass);
      const note = await jsonPost(`/notes/${state.currentId}`, {
        title: el.title.value.trim(),
        content: payload,
        tags: splitTags(el.tags.value),
        force: true,
      }, "PUT");
      state.currentNote = note;
      state.encrypted = true;
      state.locked = false;
      state.encPass = pass;
      updateEncryptLabel();
      setDirty(false);
      await loadNotes();
      toast(t("toast.encrypted"));
    } catch (err) { toast(err.message, "error"); }
  }

  function updateEncryptLabel() {
    if (el.encryptLabel) {
      el.encryptLabel.textContent = state.encrypted
        ? (state.locked ? "Unlock this note" : "Remove encryption")
        : "Encrypt this note";
    }
    el.meta.title = state.encrypted ? t("title.encrypted") : "";
  }

  /* ───────── Keyboard navigation in the note list ───────── */

  let cursorIndex = -1;

  function dialogsOpen() {
    return [...document.querySelectorAll("dialog")].some((d) => d.open)
      || !el.moreMenu.hidden;
  }

  function moveCursor(delta) {
    if (!state.notes.length) return;
    cursorIndex = Math.max(0, Math.min(state.notes.length - 1, cursorIndex + delta));
    const items = el.noteList.querySelectorAll(".note-item");
    items.forEach((item) => item.classList.remove("cursor"));
    const current = items[cursorIndex];
    if (current) {
      current.classList.add("cursor");
      current.scrollIntoView({ block: "nearest" });
    }
  }

  function cursorNote() {
    return state.notes[cursorIndex] || null;
  }


  /* ───────── Smart paste: CSV/TSV and HTML become Markdown ───────── */

  function detectDelimiter(text) {
    const lines = text.trim().split(/\r?\n/).filter((line) => line.trim());
    if (lines.length < 2) return null;
    const candidates = ["\t", ";", ","];
    for (const delimiter of candidates) {
      const counts = lines.map((line) => line.split(delimiter).length);
      const columns = counts[0];
      if (columns >= 2 && counts.every((count) => count === columns)) {
        if (delimiter === "," && lines.some((line) => /\d,\d/.test(line))) continue;
        return delimiter;
      }
    }
    return null;
  }

  function csvToMarkdownTable(text) {
    const delimiter = detectDelimiter(text);
    if (!delimiter) return null;
    const rows = text.trim().split(/\r?\n/).map((line) => line.split(delimiter).map((cell) => cell.trim()));
    if (rows.length < 2) return null;
    const width = rows[0].length;
    const pad = (row) => {
      const copy = row.slice(0, width);
      while (copy.length < width) copy.push("");
      return copy;
    };
    const escape = (cell) => cell.replace(/\|/g, "\\|") || " ";
    const header = `| ${pad(rows[0]).map(escape).join(" | ")} |`;
    const divider = `| ${Array(width).fill("---").join(" | ")} |`;
    const body = rows.slice(1).map((row) => `| ${pad(row).map(escape).join(" | ")} |`);
    return [header, divider, ...body].join("\n") + "\n";
  }

  function htmlTableToMarkdown(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const table = doc.querySelector("table");
    if (!table) return null;
    const rows = [...table.querySelectorAll("tr")].map((tr) =>
      [...tr.querySelectorAll("th,td")].map((cell) => cell.textContent.replace(/\s+/g, " ").trim())
    ).filter((row) => row.length);
    if (rows.length < 2) return null;
    const width = Math.max(...rows.map((row) => row.length));
    const pad = (row) => [...row, ...Array(width - row.length).fill("")];
    const escape = (cell) => (cell || " ").replace(/\|/g, "\\|");
    return [
      `| ${pad(rows[0]).map(escape).join(" | ")} |`,
      `| ${Array(width).fill("---").join(" | ")} |`,
      ...rows.slice(1).map((row) => `| ${pad(row).map(escape).join(" | ")} |`),
    ].join("\n") + "\n";
  }

  function htmlToMarkdown(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const walk = (node) => {
      let out = "";
      node.childNodes.forEach((child) => {
        if (child.nodeType === 3) { out += child.textContent; return; }
        if (child.nodeType !== 1) return;
        const tag = child.tagName.toLowerCase();
        const inner = walk(child);
        switch (tag) {
          case "h1": case "h2": case "h3": case "h4": case "h5": case "h6":
            out += `\n${"#".repeat(Number(tag[1]))} ${inner.trim()}\n\n`;
            break;
          case "p": case "div": case "section": case "article":
            out += `\n${inner.trim()}\n\n`;
            break;
          case "br": out += "\n"; break;
          case "strong": case "b": out += `**${inner.trim()}**`; break;
          case "em": case "i": out += `*${inner.trim()}*`; break;
          case "code": out += `\`${inner.trim()}\``; break;
          case "pre": out += `\n\`\`\`\n${child.textContent.trim()}\n\`\`\`\n\n`; break;
          case "a": {
            const href = child.getAttribute("href") || "";
            out += href && !href.startsWith("#") ? `[${inner.trim()}](${href})` : inner;
            break;
          }
          case "li": out += `- ${inner.trim()}\n`; break;
          case "ul": case "ol": out += `\n${inner}\n`; break;
          case "blockquote": out += `\n> ${inner.trim().replace(/\n/g, "\n> ")}\n\n`; break;
          case "table": out += `\n${htmlTableToMarkdown(child.outerHTML) || ""}\n`; break;
          case "img": break;
          default: out += inner;
        }
      });
      return out;
    };
    const markdown = walk(doc.body).replace(/\n{3,}/g, "\n\n").trim();
    return markdown || null;
  }

  function handleSmartPaste(event) {
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const text = clipboard.getData("text/plain") || "";
    const html = clipboard.getData("text/html") || "";
    let converted = null;
    let what = "";

    if (html && /<table[\s>]/i.test(html)) {
      converted = htmlTableToMarkdown(html);
      what = "table";
    }
    if (!converted && detectDelimiter(text)) {
      converted = csvToMarkdownTable(text);
      what = "table";
    }
    if (!converted && html && /<(p|div|h[1-6]|ul|ol|strong|b|em|a)\b/i.test(html)) {
      const looksMarkdown = /^\s*(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```)/m.test(text)
        || /\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)/.test(text);
      if (!looksMarkdown) {
        converted = htmlToMarkdown(html);
        what = "rich text";
      }
    }
    if (!converted) return;
    event.preventDefault();
    el.content.setRangeText(converted, el.content.selectionStart, el.content.selectionEnd, "end");
    el.content.dispatchEvent(new Event("input", { bubbles: true }));
    toast(`Pasted as a Markdown ${what}`);
  }

  /* ───────── Wiring ───────── */

  function initExtras2() {
    renderRecent();

    /* smart paste (CSV / TSV / HTML tables -> Markdown) */
    el.content.addEventListener("paste", handleSmartPaste);

    /* find & replace */
    el.findInput.addEventListener("input", refreshFind);
    el.findRegex.addEventListener("change", refreshFind);
    el.findNext.addEventListener("click", () => findStep(1));
    el.findPrev.addEventListener("click", () => findStep(-1));
    el.findReplaceOne.addEventListener("click", replaceCurrentMatch);
    el.findReplaceAll.addEventListener("click", replaceEveryMatch);
    el.findClose.addEventListener("click", closeFindBar);
    el.findInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
      else if (e.key === "Escape") { e.preventDefault(); closeFindBar(); }
    });

    /* slash menu */
    el.content.addEventListener("input", openSlashMenu);
    el.content.addEventListener("blur", () => setTimeout(closeSlashMenu, 120));
    el.content.addEventListener("keydown", (e) => {
      if (!slashState.active) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        slashState.index = (slashState.index + 1) % slashState.items.length;
        renderSlashMenu();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        slashState.index = (slashState.index - 1 + slashState.items.length) % slashState.items.length;
        renderSlashMenu();
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        applySlashCommand(slashState.items[slashState.index]);
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeSlashMenu();
      }
    });

    /* tasks */
    el.tasksShowDone.addEventListener("change", loadTasks);

    /* graph */
    el.graphCanvas.addEventListener("click", graphClick);
    el.graphDialog.addEventListener("click", (e) => {
      if (e.target === el.graphDialog) el.graphDialog.close();
    });

    /* capture */
    el.captureSave.addEventListener("click", saveCapture);
    el.captureText.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveCapture(); }
    });

    /* conflict dialog */
    el.conflictMine.addEventListener("click", () => {
      el.conflictDialog.close();
      conflictOpen = false;
      forceSave();
    });
    el.conflictTheirs.addEventListener("click", async () => {
      el.conflictDialog.close();
      conflictOpen = false;
      if (pendingConflict) {
        fillEditor(pendingConflict);
        pendingConflict = null;
        await Promise.all([loadNotes(), loadTags()]);
        toast("Loaded the saved version");
      }
    });

    /* zip export / import */
    el.exportZip.addEventListener("click", () => {
      LS.set("mn-last-backup", String(Date.now()));
      el.backupChip.hidden = true;
    });
    el.pickZip.addEventListener("click", () => el.importZip.click());
    el.importZip.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        let buffer = await file.arrayBuffer();
        const head = new TextDecoder().decode(new Uint8Array(buffer.slice(0, BACKUP_MAGIC.length)));
        if (head === BACKUP_MAGIC || /\.enc$/i.test(file.name)) {
          const password = await askPassword({
            title: "Password for this backup",
            hint: `Decrypting “${file.name}” in the browser — the password is not sent anywhere.`,
          });
          if (!password) { el.importZip.value = ""; return; }
          buffer = await decryptBuffer(new Uint8Array(buffer), password);
        }
        const res = await api("/import/zip", {
          method: "POST",
          headers: { "Content-Type": "application/zip" },
          body: buffer,
        });
        el.importSummary.textContent = `Imported ${res.created} note(s) from the zip`;
        toast(`Imported ${res.created} note(s)`);
        await Promise.all([loadNotes(), loadTags()]);
      } catch (err) {
        el.importSummary.textContent = err.message;
        toast(err.message, "error");
      }
      el.importZip.value = "";
    });

    /* snapshots */
    el.snapshotNow.addEventListener("click", async () => {
      try {
        await api("/snapshots", { method: "POST" });
        await loadSnapshots();
        toast(t("toast.snapshot"));
      } catch (err) { toast(err.message, "error"); }
    });

    /* offline queue */
    window.addEventListener("online", () => { flushQueue(); });
    if (readQueue().length) setTimeout(flushQueue, 1500);

    /* Keyboard navigation and every global key are handled in initShortcuts(). */

    /* template variables + front-matter on open */
    const originalApplyTemplate = applyTemplate;
    applyTemplate = function patchedApplyTemplate(tpl) {   // eslint-disable-line no-func-assign
      const withVars = { ...tpl };
      if (typeof withVars.content === "string") {
        withVars.content = withVars.content
          .replace(/\{\{\s*date\s*\}\}/gi, todayLabel())
          .replace(/\{\{\s*time\s*\}\}/gi, timeLabel())
          .replace(/\{\{\s*weekday\s*\}\}/gi, new Date().toLocaleDateString("tr-TR", { weekday: "long" }))
          .replace(/\{\{\s*title\s*\}\}/gi, "");
      }
      originalApplyTemplate(withVars);
    };

    loadSnapshots();
  }

  function applyFrontMatter(note) {
    // A "---" header may carry tags; merge them so the tag field stays honest.
    const match = (note.content || "").match(/^---\n([\s\S]*?)\n---\n?/);
    if (!match) return note;
    const tags = [];
    match[1].split("\n").forEach((line) => {
      if (/^tags\s*:/i.test(line)) {
        const raw = line.split(":").slice(1).join(":").replace(/[\[\]]/g, " ");
        raw.split(/[,\s]+/).filter(Boolean).forEach((tag) => tags.push(tag));
      }
    });
    if (!tags.length) return note;
    const current = splitTags(note.tags || "");
    const merged = [...new Set([...current, ...tags.map((t) => t.trim().toLowerCase())])];
    return { ...note, tags: merged.join(",") };
  }

  async function loadSnapshots() {
    if (!el.snapshotList) return;
    try {
      const { snapshots } = await api("/snapshots");
      el.snapshotList.innerHTML = "";
      if (!snapshots.length) {
        el.snapshotList.innerHTML = '<li class="history-item muted">No copies yet.</li>';
        return;
      }
      snapshots.slice(0, 8).forEach((item) => {
        const li = document.createElement("li");
        li.className = "history-item";
        const main = document.createElement("div");
        main.className = "hi-main";
        const title = document.createElement("span");
        title.className = "hi-title";
        title.textContent = t(item.kind === "auto" ? "snap.auto" : "snap.manual", { n: item.note_count });
        const meta = document.createElement("span");
        meta.className = "hi-meta";
        meta.textContent = `${new Date(item.created_at).toLocaleString("tr-TR")} · ${Math.round(item.bytes / 1024)} KB`;
        main.append(title, meta);
        const restore = document.createElement("button");
        restore.type = "button";
        restore.className = "btn small";
        restore.textContent = t("snap.restore");
        restore.addEventListener("click", async () => {
          if (!window.confirm(t("snap.confirm", { n: item.note_count }))) return;
          try {
            await api(`/snapshots/${item.id}/restore`, { method: "POST" });
            toast(t("toast.snapshotRestored"));
            await Promise.all([loadNotes(), loadTags(), refreshTrashCount(), refreshArchiveCount()]);
            fillEditor(null);
          } catch (err) { toast(err.message, "error"); }
        });
        li.append(main, restore);
        el.snapshotList.appendChild(li);
      });
    } catch (_) { /* the panel is optional */ }
  }

  /* ───────── Wiring ───────── */

  let previewRaf = null;
  function schedulePreview() {
    if (previewRaf) return;
    previewRaf = requestAnimationFrame(() => {
      previewRaf = null;
      renderPreview();
    });
  }

  let searchTimer = null;

  function initEvents() {
    el.content.addEventListener("input", () => {
      schedulePreview();
      updateStats();
      if (!state.dirty) setDirty(true);
      saveLocalDraft();
      scheduleAutosave();
    });
    el.title.addEventListener("input", () => {
      if (!state.dirty) setDirty(true);
      el.docHeading.textContent = el.title.value.trim() || (state.currentId ? "Untitled" : "New note");
      saveLocalDraft();
      scheduleAutosave();
    });
    el.tags.addEventListener("input", () => {
      if (!state.dirty) setDirty(true);
      saveLocalDraft();
      scheduleAutosave();
    });

    el.search.addEventListener("input", (e) => {
      state.query = e.target.value.trim();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadNotes, 180);
    });

    el.sort.addEventListener("change", () => { state.sort = el.sort.value; loadNotes(); });

    el.newBtn.addEventListener("click", newNote);
    el.saveBtn.addEventListener("click", () => saveNote());
    el.deleteBtn.addEventListener("click", deleteNote);
    el.pinBtn.addEventListener("click", togglePin);
    el.historyBtn.addEventListener("click", openHistory);
    el.titleDialogInput.addEventListener("keydown", (e) => e.stopPropagation());

    // toolbar button that opens the transfer dialog: reuse the brand mark? no —
    // the "New note" area has no room, so the dialog is opened from the tag
    // button state: we add a small icon button in the toolbar dynamically.
    document.querySelectorAll(".fmt").forEach((b) => b.addEventListener("click", () => applyFormat(b.dataset.fmt)));

    el.preview.addEventListener("click", (e) => {
      const copyBtn = e.target.closest(".code-copy");
      if (copyBtn) {
        const code = copyBtn.parentElement.querySelector("code");
        const text = code ? code.innerText : "";
        navigator.clipboard?.writeText(text).then(
          () => { copyBtn.textContent = "Copied"; setTimeout(() => { copyBtn.textContent = "Copy"; }, 1200); },
          () => toast("Clipboard is not available", "error")
        );
        return;
      }
      const openBtn = e.target.closest(".link-open");
      if (openBtn) {
        const url = openBtn.dataset.url || "";
        const safe = safeUrl(url);
        if (safe) window.open(safe, "_blank", "noopener,noreferrer");
        return;
      }
      const checkbox = e.target.closest('input[type="checkbox"]');
      if (checkbox) {
        // Toggling a checkbox inside the preview edits the source text so the
        // note stays the single source of truth.
        toast("Tick boxes in the editor text — the preview is read-only");
      }
    });

    // dialogs: close buttons
    document.querySelectorAll("[data-close-dialog]").forEach((b) => {
      b.addEventListener("click", () => $(b.dataset.closeDialog).close());
    });

    // bulk bar
    el.bulkClear.addEventListener("click", () => {
      state.selected.clear();
      renderList(state.notes);
      updateBulkBar();
    });
    el.bulkDelete.addEventListener("click", () => runBulk("delete"));
    el.bulkPurge.addEventListener("click", () => runBulk("purge"));
    el.bulkRestore.addEventListener("click", () => runBulk("restore"));
    el.bulkBar.querySelectorAll("[data-bulk]").forEach((b) => {
      b.addEventListener("click", () => runBulk(b.dataset.bulk, el.bulkTag.value.trim()));
    });

    // Keyboard shortcuts are bound in one place — see initShortcuts().

    el.content.addEventListener("keydown", (e) => {
      if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        const start = el.content.selectionStart;
        const end = el.content.selectionEnd;
        el.content.setRangeText("  ", start, end, "end");
        el.content.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });

    window.addEventListener("beforeunload", (e) => {
      if (state.dirty) { saveLocalDraft(); e.preventDefault(); e.returnValue = ""; }
    });
  }

  function initLayoutHelpers() {
    const scrim = document.createElement("div");
    scrim.className = "scrim";
    scrim.addEventListener("click", () => toggleSidebar(false));
    document.body.appendChild(scrim);

    // A "transfer" button in the toolbar, built here so index.html stays tidy.
    const transferBtn = document.createElement("button");
    transferBtn.type = "button";
    transferBtn.id = "transfer-btn";
    transferBtn.className = "icon-btn";
    transferBtn.title = "Import, export & templates (I)";
    transferBtn.setAttribute("aria-label", "Import, export and templates");
    transferBtn.innerHTML =
      '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>';
    transferBtn.addEventListener("click", () => {
      initTransfer();
      openTransferDialog();
    });
    el.historyBtn.parentElement.insertBefore(transferBtn, el.historyBtn);

    const isMac = /Mac|iPhone|iPad/.test(navigator.platform || "");
    if (isMac) {
      document.querySelectorAll("kbd").forEach((k) => { k.textContent = k.textContent.replace("Ctrl", "⌘"); });
    }
  }

  /* ───────── Language: English / Türkçe ───────── */

  const I18N = {
    en: {
      "app.tagline": "your notes, in plain text",
      "search.placeholder": "Search notes…",
      "search.title": "Try tag:work pinned:true before:2026-01-31 after:2026-01-01",
      "new": "New note",
      "views.notes": "Notes", "views.trash": "Trash", "views.archive": "Archive",
      "sort.updated": "Recently edited", "sort.created": "Newest first", "sort.title": "Title A → Z",
      "tag.label": "Tag", "tag.clear": "clear",
      "panel.recent": "Recent", "panel.tags": "Tags",
      "tags.hint": "Click a tag to filter. Double-click to rename.",
      "footer.saved": "Local · saved on your machine",
      "footer.offline": "Offline · changes are queued",
      "footer.connecting": "Reconnecting…",
      "backup": "Back up",
      "smart.all": "All", "smart.untagged": "Untagged", "smart.orphans": "No links",
      "smart.stale": "Stale", "smart.empty": "Empty", "smart.broken": "Broken",
      "smart.untagged.full": "Untagged", "smart.orphans.full": "No links",
      "smart.stale.full": "Stale (30d+)", "smart.empty.full": "Empty notes",
      "smart.broken.full": "Broken links",
      "mode.write": "Split", "mode.edit": "Write", "mode.read": "Read",
      "save": "Save", "delete": "Delete", "title.save": "Save now (Ctrl+S)",
      "title.new": "New note (N)", "title.toc": "Outline, links & similar notes (O)",
      "title.more": "More actions", "title.pin": "Pin this note", "title.unpin": "Unpin this note",
      "title.history": "Version history", "title.transfer": "Import, export & templates (I)",
      "title.theme": "Switch theme", "title.delete": "Move this note to the trash",
      "meta.untitled": "Untitled", "meta.new": "New note", "meta.notSaved": "Not saved yet",
      "meta.saved": "Saved", "meta.edited": "Edited {time}", "meta.encSuffix": " · 🔒 encrypted",
      "status.saving": "Saving…", "status.saved": "Autosaved", "status.queued": "Offline · change queued",
      "status.queuedSent": "Queued change sent", "status.locked": "Encrypted · locked",
      "rel.now": "just now", "rel.min": "{n} min ago", "rel.h": "{n} h ago", "rel.d": "{n} d ago",
      "stats.line": "{w} words · {c} characters · {m} min read",
      "list.notes": "{n} notes", "list.note": "1 note", "list.results": "{n} results",
      "list.oneResult": "1 result", "list.trash": "{n} in trash", "list.archived": "{n} archived",
      "empty.trash": "Trash is empty. Deleted notes stay here for 30 days.",
      "empty.archive": "Nothing archived yet. Use ⋯ → Move to archive to hide a note.",
      "empty.query": "No notes match “{q}”.",
      "empty.tag": "No notes tagged #{t}.",
      "empty.smart": "Nothing here — this smart view is empty. Good sign.",
      "empty.all": "No notes yet — click “New note” to write your first one.",
      "d.tasks": "Tasks", "d.graph": "Link graph", "d.diff": "Compare with",
      "d.cleanup": "Clean up this note", "d.capture": "Quick capture",
      "d.settings": "Settings", "d.stats": "Statistics", "d.shortcuts": "Keyboard shortcuts",
      "d.transfer": "Import, export & templates", "d.broken": "Broken wiki links",
      "d.conflict": "This note changed elsewhere", "d.crypto": "Password",
      "btn.cancel": "Cancel", "btn.close": "Close", "btn.apply": "Apply", "btn.next": "Next",
      "btn.back": "Back", "btn.done": "Done", "btn.refresh": "Refresh", "btn.create": "Create note",
      "btn.open": "Open note", "btn.export": "Export",
      "cap.hint": "Goes straight into the “Inbox” note with a timestamp — no title needed.",
      "cap.save": "Capture",
      "graph.hint": "Click a node to open that note. Lines are [[wiki links]].",
      "broken.hint": "These [[links]] point at notes that do not exist yet. Create the note and the link starts working.",
      "tour.skip": "Skip the tour", "tour.start": "Start writing",
      "tour.welcome.title": "Welcome to Markdown Notebook",
      "tour.welcome.text": "Your notes are plain Markdown, stored in one small database file and saved as you type. This short tour points out where everything lives — 20 seconds, then you can write.",
      "tour.search.title": "Search and the note list",
      "tour.search.text": "Search titles, text and tags from here. j / k walk through the list, x selects, e archives, Enter opens a note. Filters such as tag:plan or before:2026-06-01 work in the box too.",
      "tour.editor.title": "The editor",
      "tour.editor.text": "Write Markdown here — autosave fires about a second after you stop typing, Ctrl+S saves right away. Type / at the start of a line for blocks, Ctrl+F to find and replace.",
      "tour.modes.title": "Split, Write and Read",
      "tour.modes.text": "Choose editor + preview, editor only, or a clean reading view. The outline button next to it shows headings, wiki links and similar notes (press O).",
      "tour.more.title": "The ⋯ menu",
      "tour.more.text": "Tasks across every note, the link graph, clean-up, encryption, statistics and settings all live behind this button. P (or Ctrl+K) opens the command palette.",
      "tour.links.title": "Wiki links write themselves",
      "tour.links.text": "Type [[ inside a note and a list of note titles opens — keep typing to narrow it, ↑ ↓ + Enter (or a click) finishes the link. A missing title is offered as a new link, and the Broken view can create that note for you.",
      "tour.smart.title": "Smart views",
      "tour.smart.text": "One click narrows the list: Untagged, No links, Stale (untouched for 30 days), Empty, and Broken — the red counter shows how many [[links]] point at notes that do not exist yet.",
      "tour.data.title": "Your notes stay yours",
      "tour.data.text": "Everything lives in notes.db on your machine: encrypted notes (AES-GCM in the browser), an encrypted .zip.enc backup you can restore with the same password, daily safety copies, an offline queue and protection against two tabs overwriting each other.",
      "tour.language.title": "Language & help",
      "tour.language.text": "The interface speaks Turkish and English — Settings ▸ Appearance ▸ Language. The same dialog replays this tour, and ? lists every keyboard shortcut.",
      "tour.done.title": "You are ready",
      "tour.done.text": "Press ? at any time to see every shortcut. Create a note with the New note button or just start typing. Settings ▸ Help ▸ “Show the tour again” brings this back.",
      "tour.step": "{a} / {b}",
      "set.appearance": "Appearance", "set.theme": "Theme", "set.font": "Editor font",
      "set.size": "Editor text size", "set.compact": "Compact note list",
      "set.spellcheck": "Spell check in the editor", "set.writing": "Writing",
      "set.goal": "Word goal (0 = off)", "set.gutter": "Line numbers", "set.help": "Help",
      "set.tour": "Guided tour", "set.tourBtn": "Show the tour again", "set.language": "Language",
      "theme.dark": "Dark", "theme.light": "Light", "theme.auto": "Follow system",
      "font.mono": "Monospace", "font.sans": "Sans-serif", "font.serif": "Serif",
      "conflict.mine": "Keep my text", "conflict.theirs": "Keep the saved one",
      "crypto.ok": "OK", "btn.open2": "Open",
      "toast.noBackup": "No backup yet — export a .json copy of your notes",
      "toast.lastBackup": "Last backup was {n} days ago",
      "toast.trashed": "“{title}” moved to trash",
      "toast.saved": "Note saved", "toast.restored": "Note restored",
      "toast.versionRestored": "Version restored", "toast.viewSaved": "View saved",
      "toast.backupDone": "Backup downloaded — reminder reset",
      "toast.copied": "Raw Markdown copied", "toast.tidied": "Note tidied up",
      "toast.captured": "Captured to Inbox", "toast.unlocked": "Note unlocked",
      "toast.encRemoved": "Encryption removed", "toast.encrypted": "Note encrypted",
      "toast.snapshot": "Safety copy taken", "toast.snapshotRestored": "Snapshot restored",
      "toast.encBackupDownloaded": "Encrypted backup downloaded",
      "toast.tourDone": "Tour finished — ? shows all shortcuts",
      "toast.themeAuto": "Theme follows the system", "toast.theme.dark": "Dark theme",
      "toast.theme.light": "Light theme",
      /* — istatistik, görev, grafik, palet, anlık görüntü — */
      "stat.notes": "Notes", "stat.pinned": "Pinned", "stat.archived": "Archived",
      "stat.trashed": "In trash", "stat.words": "Words in total", "stat.chars": "Characters",
      "stat.average": "Average note", "stat.averageValue": "{n} words", "stat.tags": "Tags",
      "stat.versions": "Saved versions", "stat.mostTags": "Most used tags",
      "stat.longest": "Longest note: “{title}” ({n} words)",
      "stat.legend": "Each square is a day; darker means more notes touched that day.",
      "stat.noDuplicates": "No near-duplicate notes found.",
      "tasks.summary": "{open} open · {total} total", "tasks.showDone": "Show completed",
      "graph.summary": "{notes} notes · {links} links · {connected} connected",
      "pal.note": "note", "pal.command": "command", "pal.none": "Nothing matches.",
      "snap.auto": "Automatic · {n} notes", "snap.manual": "Manual · {n} notes",
      "snap.restore": "Restore",
      "snap.confirm": "Restore {n} notes from this copy?\n\nThe current notes are replaced.",
      "sec.history": "Version history",
      "tr.histNote": "A snapshot is kept every time a note is saved with different text (last 30 per note).",
      "tr.titleHint": "The first line of your text is used as the suggestion.",
      "tr.titleSave": "Save note", "tr.drop": "Drop files or browse",
      "tr.dropText": "Drop files or", "tr.browse": "browse",
      "cl.hint": "Fixes messy Markdown without touching your words.",
      "cl.fix": "Fix everything", "d.title": "Give your note a title",
      "tr.exportNote": "Your notes leave the browser as normal files — nothing is uploaded anywhere.",
      "tr.expMd": "⬇ All notes as Markdown (.md)", "tr.expJson": "⬇ Full backup (.json)",
      "tr.expZip": "⬇ One .md per note (.zip)", "tr.expEnc": "⬇ Encrypted backup (.zip.enc)",
      "tr.dropHint": "Drop .md or backup .json files here, or pick them. Markdown files become notes titled after their first heading.",
      "tr.importZip": "⬆ Import a zip archive or encrypted backup",
      "tr.snapNote": "Kept inside notes.db — one automatic copy a day, plus any you take by hand.",
      "tr.snapTake": "Take a copy now",
      "d.palette": "Command palette", "note.empty": "No content yet",
      "pal.placeholder": "Jump to a note or run a command…",
      "pal.foot": "↑ ↓ to move · Enter to run · Esc to close",
      "title.theme": "Theme: dark → light → follow system", "title.pin": "Pin this note",
      "title.unpin": "Unpin this note", "title.encrypted": "Encrypted note",
      "title.filterTag": "Filter by #{tag}", "title.tagChip": "Click to filter · double-click to rename",
      "title.transfer": "Import, export & templates (I)", "list.pinned": "Pinned",
      "note.titlePlaceholder": "Give your note a title…",
      "tr.encNote": "The archive is encrypted in the browser (AES-GCM, PBKDF2) before it is written to disk, so the password never leaves this page. Import the same file here to restore it — the app asks for the password again.",
      "tr.zipNote": "A .zip of Markdown files (Obsidian, Notion, Evernote export) is imported in one go.",
    },
    tr: {
      "app.tagline": "notların, düz metin olarak",
      "search.placeholder": "Notlarda ara…",
      "search.title": "Dene: tag:iş pinned:true before:2026-01-31 after:2026-01-01",
      "new": "Yeni not",
      "views.notes": "Notlar", "views.trash": "Çöp", "views.archive": "Arşiv",
      "sort.updated": "Son düzenlenen", "sort.created": "En yeni", "sort.title": "Başlık A → Z",
      "tag.label": "Etiket", "tag.clear": "temizle",
      "panel.recent": "Son görüntülenen", "panel.tags": "Etiketler",
      "tags.hint": "Filtrelemek için etikete tıkla. Yeniden adlandırmak için çift tıkla.",
      "footer.saved": "Yerel · bilgisayarında kayıtlı",
      "footer.offline": "Çevrimdışı · değişiklikler kuyrukta",
      "footer.connecting": "Yeniden bağlanıyor…",
      "backup": "Yedekle",
      "smart.all": "Tümü", "smart.untagged": "Etiketsiz", "smart.orphans": "Linksiz",
      "smart.stale": "Eski", "smart.empty": "Boş", "smart.broken": "Kırık",
      "smart.untagged.full": "Etiketsiz notlar", "smart.orphans.full": "Linksiz notlar",
      "smart.stale.full": "30+ gündür dokunulmayan", "smart.empty.full": "Boş notlar",
      "smart.broken.full": "Kırık linkler",
      "mode.write": "Bölünmüş", "mode.edit": "Yaz", "mode.read": "Oku",
      "save": "Kaydet", "delete": "Sil", "title.save": "Şimdi kaydet (Ctrl+S)",
      "title.new": "Yeni not (N)", "title.toc": "İçindekiler, bağlar ve benzer notlar (O)",
      "title.more": "Diğer işlemler", "title.pin": "Notu sabitle", "title.unpin": "Sabitlemeyi kaldır",
      "title.history": "Sürüm geçmişi", "title.transfer": "İçe/dışa aktarma ve şablonlar (I)",
      "title.theme": "Tema değiştir", "title.delete": "Notu çöpe taşı",
      "meta.untitled": "Başlıksız", "meta.new": "Yeni not", "meta.notSaved": "Henüz kaydedilmedi",
      "meta.saved": "Kaydedildi", "meta.edited": "{time} düzenlendi", "meta.encSuffix": " · 🔒 şifreli",
      "status.saving": "Kaydediliyor…", "status.saved": "Otomatik kaydedildi",
      "status.queued": "Çevrimdışı · değişiklik kuyruğa alındı",
      "status.queuedSent": "Kuyruktaki değişiklik gönderildi",
      "status.locked": "Şifreli · kilitli",
      "rel.now": "az önce", "rel.min": "{n} dk önce", "rel.h": "{n} sa önce", "rel.d": "{n} gün önce",
      "stats.line": "{w} kelime · {c} karakter · {m} dk okuma",
      "list.notes": "{n} not", "list.note": "1 not", "list.results": "{n} sonuç",
      "list.oneResult": "1 sonuç", "list.trash": "çöpte {n}", "list.archived": "{n} arşivde",
      "empty.trash": "Çöp boş. Silinen notlar 30 gün burada kalır.",
      "empty.archive": "Henüz arşivde not yok. ⋯ → Arşivle ile bir notu gizleyebilirsin.",
      "empty.query": "“{q}” ile eşleşen not yok.",
      "empty.tag": "#{t} etiketli not yok.",
      "empty.smart": "Burası boş — bu akıllı görünümde not yok. İyi işaret.",
      "empty.all": "Henüz not yok — “Yeni not” ile ilk notunu yaz.",
      "d.tasks": "Görevler", "d.graph": "Bağlantı haritası", "d.diff": "Şununla karşılaştır",
      "d.cleanup": "Bu notu temizle", "d.capture": "Hızlı yakalama",
      "d.settings": "Ayarlar", "d.stats": "İstatistikler", "d.shortcuts": "Klavye kısayolları",
      "d.transfer": "İçe/dışa aktarma ve şablonlar", "d.broken": "Kırık wiki linkleri",
      "d.conflict": "Bu not başka yerde değişti", "d.crypto": "Şifre",
      "btn.cancel": "Vazgeç", "btn.close": "Kapat", "btn.apply": "Uygula", "btn.next": "İleri",
      "btn.back": "Geri", "btn.done": "Bitti", "btn.refresh": "Yenile", "btn.create": "Not oluştur",
      "btn.open": "Notu aç", "btn.export": "Dışa aktar",
      "cap.hint": "Saat damgasıyla doğrudan “Inbox” notuna gider — başlık gerekmez.",
      "cap.save": "Yakala",
      "graph.hint": "Bir düğüme tıkla, o not açılır. Çizgiler [[wiki link]]leridir.",
      "broken.hint": "Bu [[link]]ler henüz var olmayan notları gösteriyor. Notu oluşturunca link çalışır.",
      "tour.skip": "Turu atla", "tour.start": "Yazmaya başla",
      "tour.welcome.title": "Markdown Notebook'a hoş geldin",
      "tour.welcome.text": "Notların düz Markdown; tek bir küçük veritabanı dosyasında durur ve sen yazdıkça kaydedilir. Bu kısa tur her şeyin nerede olduğunu gösterir — 20 saniye, sonra yazmaya başla.",
      "tour.search.title": "Arama ve not listesi",
      "tour.search.text": "Başlık, metin ve etiketleri buradan ara. j / k listeyi gezer, x seçer, e arşivler, Enter notu açar. tag:plan veya before:2026-06-01 gibi süzgeçler de bu kutuda çalışır.",
      "tour.editor.title": "Editör",
      "tour.editor.text": "Markdown'ı burada yaz — yazmayı bıraktıktan yaklaşık bir saniye sonra otomatik kaydedilir, Ctrl+S hemen kaydeder. Satır başında / blok menüsünü, Ctrl+F bul-değiştir'i açar.",
      "tour.modes.title": "Bölünmüş, Yaz, Oku",
      "tour.modes.text": "Editör + önizleme, sadece editör veya temiz bir okuma görünümü seç. Yanındaki içindekiler düğmesi başlıkları, wiki linklerini ve benzer notları gösterir (O tuşu)).",
      "tour.more.title": "⋯ menüsü",
      "tour.more.text": "Bütün notlardaki görevler, bağlantı haritası, temizleme, şifreleme, istatistikler ve ayarlar bu düğmenin arkasında. P (veya Ctrl+K) komut paletini açar.",
      "tour.links.title": "Wiki linkleri kendini yazıyor",
      "tour.links.text": "Bir notta [[ yazınca not başlıkları listelenir — yazdıkça süzülür, ↑ ↓ + Enter (ya da tıkla) linki tamamlar. Olmayan başlık “yeni link” olarak önerilir; Kırık görünümü o notu senin için oluşturabilir.",
      "tour.smart.title": "Akıllı görünümler",
      "tour.smart.text": "Tek tıkla liste daralır: Etiketsiz, Linksiz, Eski (30 gündür dokunulmayan), Boş ve Kırık — kırmızı sayaç, var olmayan notlara giden [[link]] sayısını gösterir.",
      "tour.data.title": "Notların sende kalır",
      "tour.data.text": "Her şey bilgisayarındaki notes.db içinde: şifreli notlar (tarayıcıda AES-GCM), aynı parolayla geri yüklenen şifreli .zip.enc yedeği, günlük güvenlik kopyaları, çevrimdışı kuyruk ve iki sekmenin birbirini ezmesini engelleyen çakışma koruması.",
      "tour.language.title": "Dil ve yardım",
      "tour.language.text": "Arayüz Türkçe ve İngilizce — Ayarlar ▸ Görünüm ▸ Dil. Aynı diyalogdan bu turu tekrar izleyebilir, ? tuşuyla tüm kısayolları görebilirsin.",
      "tour.done.title": "Hazırsın",
      "tour.done.text": "İstediğin an ? tuşuyla tüm kısayolları gör. “Yeni not” ile bir not aç ya da doğrudan yazmaya başla. Ayarlar ▸ Yardım ▸ “Turu tekrar göster” turu geri getirir.",
      "tour.step": "{a} / {b}",
      "set.appearance": "Görünüm", "set.theme": "Tema", "set.font": "Editör yazı tipi",
      "set.size": "Editör yazı boyutu", "set.compact": "Sıkı not listesi",
      "set.spellcheck": "Editörde yazım denetimi", "set.writing": "Yazma",
      "set.goal": "Kelime hedefi (0 = kapalı)", "set.gutter": "Satır numaraları",
      "set.help": "Yardım", "set.language.en": "English", "set.language.tr": "Türkçe", "set.tour": "Rehber tur",
      "set.writing": "Yazma", "set.appearance": "Görünüm",
      "sec.links": "Bağlar", "sec.similar": "Benzer notlar", "sec.export": "Dışa aktarma",
      "sec.import": "İçe aktarma", "sec.snapshots": "Güvenlik kopyaları", "sec.templates": "Şablonlar",
      "sec.activity": "Etkinlik", "sec.duplicates": "Olası kopyalar",
      "sec.oldVersion": "Kayıtlı sürüm", "sec.currentText": "Şimdiki metin",
      "set.tourNote": "Tur yalnızca ilk açılışta bir kez görünür. Bu bilgi tarayıcıda değil, sunucudaki notes.db içinde tutulur; yani notlarınla birlikte taşınır.",
      "set.foot": "Ayarlar yalnızca bu tarayıcıda tutulur; notların notes.db içinde kalır.", "set.tourBtn": "Turu tekrar göster",
      "set.language": "Dil",
      "theme.dark": "Koyu", "theme.light": "Açık", "theme.auto": "Sistemi izle",
      "font.mono": "Eş aralıklı", "font.sans": "Sans-serif", "font.serif": "Serif",
      "conflict.mine": "Benim metnim kalsın", "conflict.theirs": "Kayıtlı olan kalsın",
      "crypto.ok": "Tamam", "btn.open2": "Aç",
      "toast.noBackup": "Henüz yedek yok — notlarının bir .json kopyasını çıkar",
      "toast.lastBackup": "Son yedek {n} gün önce alınmış",
      "toast.trashed": "“{title}” çöpe taşındı",
      "toast.saved": "Not kaydedildi", "toast.restored": "Not geri getirildi",
      "toast.versionRestored": "Sürüm geri yüklendi", "toast.viewSaved": "Görünüm kaydedildi",
      "toast.backupDone": "Yedek indirildi — hatırlatıcı sıfırlandı",
      "toast.copied": "Ham Markdown kopyalandı", "toast.tidied": "Not temizlendi",
      "toast.captured": "Inbox'a eklendi", "toast.unlocked": "Notun kilidi açıldı",
      "toast.encRemoved": "Şifreleme kaldırıldı", "toast.encrypted": "Not şifrelendi",
      "toast.snapshot": "Güvenlik kopyası alındı", "toast.snapshotRestored": "Kopya geri yüklendi",
      "toast.encBackupDownloaded": "Şifreli yedek indirildi",
      "toast.tourDone": "Tur bitti — tüm kısayollar için ? tuşu",
      "toast.themeAuto": "Tema sistemi izliyor", "toast.theme.dark": "Koyu tema",
      "toast.theme.light": "Açık tema",
      /* — istatistik, görev, grafik, palet, anlık görüntü — */
      "stat.notes": "Not", "stat.pinned": "Sabitlenen", "stat.archived": "Arşivde",
      "stat.trashed": "Çöpte", "stat.words": "Toplam kelime", "stat.chars": "Karakter",
      "stat.average": "Not ortalaması", "stat.averageValue": "{n} kelime", "stat.tags": "Etiket",
      "stat.versions": "Kayıtlı sürüm", "stat.mostTags": "En çok kullanılan etiketler",
      "stat.longest": "En uzun not: “{title}” ({n} kelime)",
      "stat.legend": "Her kare bir gün; koyulaştıkça o gün daha çok nota dokunulmuş demektir.",
      "stat.noDuplicates": "Birbirine çok yakın not bulunamadı.",
      "tasks.summary": "{open} açık · {total} toplam", "tasks.showDone": "Tamamlananları göster",
      "graph.summary": "{notes} not · {links} bağlantı · {connected} bağlı",
      "pal.note": "not", "pal.command": "komut", "pal.none": "Eşleşen yok.",
      "snap.auto": "Otomatik · {n} not", "snap.manual": "Elle · {n} not",
      "snap.restore": "Geri yükle",
      "snap.confirm": "Bu kopyadan {n} not geri yüklensin mi?\n\nŞu anki notların yerine geçer.",
      "sec.history": "Sürüm geçmişi",
      "tr.histNote": "Not her farklı metinle kaydedildiğinde bir anlık görüntü saklanır (not başına son 30).",
      "tr.titleHint": "Öneri olarak metninin ilk satırı kullanılır.",
      "tr.titleSave": "Notu kaydet", "tr.drop": "Dosyaları bırak ya da göz at",
      "tr.dropText": "Dosyaları bırak ya da", "tr.browse": "göz at",
      "cl.hint": "Dağınık Markdown'ı düzeltir, kelimelerine dokunmaz.",
      "cl.fix": "Hepsini düzelt", "d.title": "Notuna bir başlık ver",
      "tr.exportNote": "Notların tarayıcıdan normal dosya olarak çıkar — hiçbir yere yüklenmez.",
      "tr.expMd": "⬇ Tüm notlar Markdown olarak (.md)", "tr.expJson": "⬇ Tam yedek (.json)",
      "tr.expZip": "⬇ Her not için bir .md (.zip)", "tr.expEnc": "⬇ Şifreli yedek (.zip.enc)",
      "tr.dropHint": ".md ya da yedek .json dosyalarını buraya bırak veya seç. Markdown dosyaları ilk başlıklarından isim alan notlara dönüşür.",
      "tr.importZip": "⬆ Zip arşivi ya da şifreli yedeği içe aktar",
      "tr.snapNote": "notes.db içinde tutulur — günde bir otomatik kopya, bir de elle aldıkların.",
      "tr.snapTake": "Şimdi bir kopya al",
      "d.palette": "Komut paleti", "note.empty": "Henüz içerik yok",
      "pal.placeholder": "Bir nota git ya da komut çalıştır…",
      "pal.foot": "↑ ↓ gezin · Enter çalıştır · Esc kapat",
      "title.theme": "Tema: koyu → açık → sistemi izle", "title.pin": "Bu notu sabitle",
      "title.unpin": "Sabitlemeyi kaldır", "title.encrypted": "Şifreli not",
      "title.filterTag": "#{tag} ile filtrele", "title.tagChip": "Filtrelemek için tıkla · yeniden adlandırmak için çift tıkla",
      "title.transfer": "İçe/dışa aktarma ve şablonlar (I)", "list.pinned": "Sabitlendi",
      "note.titlePlaceholder": "Notuna bir başlık ver…",
      "tr.encNote": "Arşiv diske yazılmadan önce tarayıcıda şifrelenir (AES-GCM, PBKDF2); parola bu sayfadan hiç çıkmaz. Geri yüklemek için aynı dosyayı buraya aktar — uygulama parolayı yeniden sorar.",
      "tr.zipNote": "Markdown dosyalarından oluşan bir .zip (Obsidian, Notion, Evernote dışa aktarımı) tek seferde içe aktarılır.",
    },
  };

  /* Shortcut labels live next to the table they describe */
  Object.assign(I18N.en, {
    "key.singleTitle": "One key — works whenever you are not typing",
    "key.modTitle": "With Ctrl / Cmd",
    "key.new": "New note",
    "key.capture": "Quick capture to the Inbox",
    "key.palette": "Command palette",
    "key.search": "Search notes",
    "key.transfer": "Import / export / templates",
    "key.outline": "Outline panel",
    "key.random": "Random note",
    "key.focus": "Focus mode",
    "key.tasks": "Tasks across notes",
    "key.archive": "Archive the highlighted note",
    "key.select": "Select the highlighted note",
    "key.next": "Next note",
    "key.prev": "Previous note",
    "key.open": "Open the highlighted note",
    "key.save": "Save now",
    "key.find": "Find & replace in the note",
    "key.bold": "Bold (in the editor)",
    "key.italic": "Italic (in the editor)",
    "key.help": "This key list",
    "key.indent": "In the editor: Tab indents, Shift+Tab outdents.",
    "key.browserText": "These belong to the browser and cannot be intercepted by a web page, so the app never uses them:",
    "set.keys": "Keyboard shortcuts",
    "set.keysNote": "Click a key to change it. Combinations the browser owns (Ctrl+N, Ctrl+T, Ctrl+W, Ctrl+P…) are refused on purpose.",
    "set.keysChange": "Change",
    "set.keysPress": "Press a key…",
    "set.keysReset": "Reset to defaults",
    "set.keysResetDone": "Shortcuts are back to their defaults",
    "set.keysSaved": "Shortcut saved",
    "set.keysBrowser": "That combination belongs to the browser — it cannot be used",
    "set.keysTaken": "Already used by “{key}”",
    "d.token": "Access token",
    "token.hint": "This server was started with NOTEBOOK_TOKEN, so the notebook asks for the token once. It is kept in this browser.",
    "token.placeholder": "token",
    "token.save": "Unlock",
    "token.wrong": "That token was not accepted",
    "tour.keys.title": "Keys that never fight the browser",
    "tour.keys.text": "A web page cannot take Ctrl+N away from the browser — that is why New note is simply N. With the cursor outside a text field: N new note, C quick capture, P command palette, / search, I import-export, O outline, R random note, Z focus mode, T tasks, J/K move, Enter opens, ? lists every key.",
  });

  Object.assign(I18N.tr, {
    "key.singleTitle": "Tek tuş — yazı yazmıyorken çalışır",
    "key.modTitle": "Ctrl / Cmd ile",
    "key.new": "Yeni not",
    "key.capture": "Inbox'a hızlı yakalama",
    "key.palette": "Komut paleti",
    "key.search": "Notlarda ara",
    "key.transfer": "İçe/dışa aktarma ve şablonlar",
    "key.outline": "İçindekiler paneli",
    "key.random": "Rastgele not",
    "key.focus": "Odak modu",
    "key.tasks": "Tüm notlardaki görevler",
    "key.archive": "Seçili notu arşivle",
    "key.select": "Seçili notu işaretle",
    "key.next": "Sonraki not",
    "key.prev": "Önceki not",
    "key.open": "Seçili notu aç",
    "key.save": "Şimdi kaydet",
    "key.find": "Notta bul ve değiştir",
    "key.bold": "Kalın (düzenleyicide)",
    "key.italic": "İtalik (düzenleyicide)",
    "key.help": "Bu tuş listesi",
    "key.indent": "Düzenleyicide: Tab girintiler, Shift+Tab geri alır.",
    "key.browserText": "Bu tuşlar tarayıcıya aittir, bir web sayfası onları engelleyemez; uygulama hiç kullanmaz:",
    "set.keys": "Klavye kısayolları",
    "set.keysNote": "Değiştirmek için tuşa tıkla. Tarayıcıya ait kombinasyonlar (Ctrl+N, Ctrl+T, Ctrl+W, Ctrl+P…) bilerek reddedilir.",
    "set.keysChange": "Değiştir",
    "set.keysPress": "Bir tuşa bas…",
    "set.keysReset": "Varsayılanlara dön",
    "set.keysResetDone": "Kısayollar varsayılana döndü",
    "set.keysSaved": "Kısayol kaydedildi",
    "set.keysBrowser": "Bu kombinasyon tarayıcıya ait — kullanılamaz",
    "set.keysTaken": "“{key}” tarafından kullanılıyor",
    "d.token": "Erişim anahtarı",
    "token.hint": "Bu sunucu NOTEBOOK_TOKEN ile başlatıldı, bu yüzden not defteri anahtarı bir kez soruyor. Tarayıcıda saklanır.",
    "token.placeholder": "anahtar",
    "token.save": "Kilidi aç",
    "token.wrong": "Bu anahtar kabul edilmedi",
    "tour.keys.title": "Tarayıcıyla çakışmayan tuşlar",
    "tour.keys.text": "Bir web sayfası Ctrl+N'i tarayıcıdan alamaz — bu yüzden yeni not sadece N. İmleç metin alanında değilken: N yeni not, C hızlı yakalama, P komut paleti, / arama, I içe-dışa aktarma, O içindekiler, R rastgele not, Z odak modu, T görevler, J/K gezinme, Enter açar, ? tüm tuşları listeler.",
  });

  /* ───────── Kısa yol sözlüğü ─────────
     Kodun içinde kalan İngilizce metinler (bildirimler, palet komutları,
     dinamik etiketler) buradan geçer; anahtar yoksa metin olduğu gibi kalır. */
  const GLOSSARY_TR = {
    "New note": "Yeni not",
    "Command palette": "Komut paleti",
    "Quick capture to the Inbox": "Inbox'a hızlı yakalama",
    "Copy raw Markdown": "Ham Markdown'ı kopyala",
    "Print / save as PDF": "Yazdır / PDF olarak kaydet",
    "Toggle focus mode": "Odak modunu aç/kapat",
    "Toggle outline panel": "İçindekiler panelini aç/kapat",
    "Duplicate this note": "Bu notu çoğalt",
    "Archive / unarchive this note": "Notu arşivle / arşivden çıkar",
    "Open a random note": "Rastgele not aç",
    "Import, export & templates": "İçe/dışa aktarma ve şablonlar",
    "Save the current view": "Bu görünümü kaydet",
    "Show statistics": "İstatistikleri göster",
    "Open settings": "Ayarları aç",
    "Keyboard shortcuts": "Klavye kısayolları",
    "Cycle theme (dark → light → system)": "Temayı değiştir (koyu → açık → sistem)",
    "command": "komut",
    "note": "not",
    "pinned": "sabitlendi",
    "Nothing matches.": "Eşleşen yok.",
    "No content yet": "Henüz içerik yok",
    "No notes yet": "Henüz not yok",
    "Nothing similar yet.": "Henüz benzer not yok.",
    "No links in this note.": "Bu notta bağlantı yok.",
    "Saved": "Kaydedildi",
    "Note saved": "Not kaydedildi",
    "Note deleted": "Not silindi",
    "Note restored": "Not geri yüklendi",
    "Note archived": "Not arşivlendi",
    "Note restored from the archive": "Not arşivden geri alındı",
    "Unarchived": "Arşivden çıkarıldı",
    "Archived": "Arşivlendi",
    "Copied": "Kopyalandı",
    "Copied to the clipboard": "Panoya kopyalandı",
    "Nothing to copy": "Kopyalanacak bir şey yok",
    "Open a note first": "Önce bir not aç",
    "Focus mode on · press z to leave": "Odak modu açık · çıkmak için z",
    "Focus mode off": "Odak modu kapalı",
    "Shortcut saved": "Kısayol kaydedildi",
    "That token was not accepted": "Bu anahtar kabul edilmedi",
  };

  function trText(text) {
    if (prefs.lang !== "tr" || typeof text !== "string") return text;
    return GLOSSARY_TR[text] || text;
  }

  /* Statik araç ipuçları (title) — iki yönlü sözlük: EN→TR ve TR→EN. */
  const TITLES = {
    "Bold (Ctrl+B)": "Kalın (Ctrl+B)",
    "Italic (Ctrl+I)": "İtalik (Ctrl+I)",
    "Heading": "Başlık",
    "Quote": "Alıntı",
    "Bullet list": "Madde listesi",
    "Numbered list": "Numaralı liste",
    "Task list": "Görev listesi",
    "Link": "Bağlantı",
    "Inline code": "Satır içi kod",
    "Code block": "Kod bloğu",
    "Table": "Tablo",
    "Horizontal rule": "Yatay çizgi",
    "Editor only": "Yalnızca düzenleyici",
    "Editor + preview": "Düzenleyici + önizleme",
    "Preview only": "Yalnızca önizleme",
    "More actions": "Diğer işlemler",
    "Notes list": "Not listesi",
    "Sort notes": "Notları sırala",
    "Search syntax and history": "Arama sözdizimi ve geçmiş",
    "Try tag:work pinned:true before:2026-01-31 after:2026-01-01":
      "Dene: tag:iş pinned:true before:2026-01-31 after:2026-01-01",
    "Outline, links & similar notes (O)": "İçindekiler, bağlantılar ve benzer notlar (O)",
    "Toggle light / dark theme": "Açık / koyu temayı değiştir",
    "Version history": "Sürüm geçmişi",
    "Pin this note": "Bu notu sabitle",
    "Unpin this note": "Sabitlemeyi kaldır",
    "Wiki links pointing at notes that do not exist": "Var olmayan notlara işaret eden [[bağlantılar]]",
    "Word goal": "Kelime hedefi",
    "Next match": "Sonraki eşleşme",
    "Previous match": "Önceki eşleşme",
    "Theme: dark → light → follow system": "Tema: koyu → açık → sistemi izle",
    "Import, export & templates (I)": "İçe/dışa aktarma ve şablonlar (I)",
    "Encrypted note": "Şifreli not",
    "Click to filter · double-click to rename": "Filtrelemek için tıkla · yeniden adlandırmak için çift tıkla",
  };
  const TITLES_BACK = Object.fromEntries(Object.entries(TITLES).map(([en, tr]) => [tr, en]));

  function applyTitles() {
    const forward = prefs.lang === "tr";
    document.querySelectorAll("[title]").forEach((node) => {
      const current = node.getAttribute("title");
      if (!current) return;
      const next = forward ? TITLES[current] : TITLES_BACK[current];
      if (next) node.setAttribute("title", next);
    });
  }

  const i18nText = (...args) => t(...args);

  function t(key, vars) {
    const table = I18N[prefs.lang] || I18N.en;
    let text = table[key];
    if (text === undefined) text = I18N.en[key];
    if (text === undefined) return key;
    if (vars) {
      Object.keys(vars).forEach((name) => {
        text = text.split(`{${name}}`).join(String(vars[name]));
      });
    }
    return text;
  }

  // selector → [how, key]:  text | placeholder | title | value(option text)
  const L10N_TARGETS = [
    [".brand .tagline", "text", "app.tagline"],
    ["#search", "placeholder", "search.placeholder"],
    ["#palette-input", "placeholder", "pal.placeholder"],
    ["#title", "placeholder", "note.titlePlaceholder"],
    ["#search", "title", "search.title"],
    ["#new-btn .new-label", "text", "new"],
    ["#new-btn", "title", "title.new"],
    ['[data-view="notes"]', "text", "views.notes"],
    ['[data-view="trash"]', "prefix", "views.trash"],
    ['[data-view="archive"]', "prefix", "views.archive"],
    ['#sort option[value="updated"]', "text", "sort.updated"],
    ['#sort option[value="created"]', "text", "sort.created"],
    ['#sort option[value="title"]', "text", "sort.title"],
    [".tag-filter-bar .tf-label", "text", "tag.label"],
    ["#clear-tag", "text", "tag.clear"],
    ["#recent-panel summary span:first-child", "text", "panel.recent"],
    ["#tags-panel summary span:first-child", "text", "panel.tags"],
    ["#tags-hint", "text", "tags.hint"],
    ["#conn-text", "text", "footer.saved"],
    ["#backup-chip", "text", "backup"],
    ['[data-smart="all"]', "head", "smart.all"],
    ['[data-smart="untagged"]', "head", "smart.untagged"],
    ['[data-smart="orphans"]', "head", "smart.orphans"],
    ['[data-smart="stale"]', "head", "smart.stale"],
    ['[data-smart="empty"]', "head", "smart.empty"],
    ['[data-smart="broken"]', "head", "smart.broken"],
    ['[data-mode="write"]', "text", "mode.write"],
    ['[data-mode="edit"]', "text", "mode.edit"],
    ['[data-mode="read"]', "text", "mode.read"],
    ["#save-btn .btn-label", "text", "save"],
    ["#save-btn", "title", "title.save"],
    ["#delete-btn .btn-label", "text", "delete"],
    ["#delete-btn", "title", "title.delete"],
    ["#toc-btn", "title", "title.toc"],
    ["#more-btn", "title", "title.more"],
    ["#transfer-btn", "title", "title.transfer"],
    ["#theme-btn", "title", "title.theme"],
    ['#pref-theme option[value="dark"]', "text", "theme.dark"],
    ['#pref-theme option[value="light"]', "text", "theme.light"],
    ['#pref-theme option[value="auto"]', "text", "theme.auto"],
    ['#pref-font option[value="mono"]', "text", "font.mono"],
    ['#pref-font option[value="sans"]', "text", "font.sans"],
    ['#pref-font option[value="serif"]', "text", "font.serif"],
    ['#pref-lang option[value="en"]', "text", "set.language.en"],
    ['#pref-lang option[value="tr"]', "text", "set.language.tr"],
    ["#settings-dialog h2", "text", "d.settings"],
    ["#stats-dialog h2", "text", "d.stats"],
    ["#shortcuts-dialog h2", "text", "d.shortcuts"],
    ["#transfer-dialog h2", "text", "d.transfer"],
    ["#cleanup-dialog h2", "text", "d.cleanup"],
    ["#capture-dialog h2", "text", "d.capture"],
    ["#broken-dialog h2", "text", "d.broken"],
    ["#capture-dialog .muted.small", "text", "cap.hint"],
    ["#capture-save", "text", "cap.save"],
    ["#graph-dialog .muted.small", "text", "graph.hint"],
    ["#broken-dialog .muted.small", "text", "broken.hint"],
    ["#tutorial-skip", "text", "tour.skip"],
    ["#conflict-mine", "text", "conflict.mine"],
    ["#conflict-theirs", "text", "conflict.theirs"],
    ["#crypto-ok", "text", "crypto.ok"],
    ["#broken-refresh", "text", "btn.refresh"],
  ];

  function applyLanguage() {
    document.documentElement.lang = prefs.lang === "tr" ? "tr" : "en";
    applyTitles();
    L10N_TARGETS.forEach(([selector, how, key]) => {
      const node = document.querySelector(selector);
      if (!node) return;
      const value = t(key);
      if (how === "text") node.textContent = value;
      else if (how === "placeholder") node.setAttribute("placeholder", value);
      else if (how === "title") { node.title = value; if (node.hasAttribute("aria-label")) node.setAttribute("aria-label", value); }
      else if (how === "prefix") {
        const count = node.querySelector("span");
        node.textContent = `${value} `;
        if (count) node.appendChild(count);
      } else if (how === "head") {
        const pill = node.querySelector(".count-pill");
        node.textContent = value;
        if (pill) node.appendChild(pill);
      }
    });
    document.querySelectorAll("[data-i18n]").forEach((node) => {
      const key = node.dataset.i18n;
      const value = t(key);
      if (value !== key) node.textContent = value;
    });
    document.querySelectorAll("[data-i18n-ph]").forEach((node) => {
      const value = t(node.dataset.i18nPh);
      if (value !== node.dataset.i18nPh) node.setAttribute("placeholder", value);
    });
    if (state.notes.length && el.noteList) renderList(state.notes);
    updateDocHeader(state.currentNote);
    updateStats();
    renderRecent();
    renderTagCloud();
    updateEncryptLabel();
    if (tutorial.open) renderTutorial();
    renderShortcutHelp();
    if (el.prefLang) el.prefLang.value = prefs.lang;
  }

  function setLanguage(lang) {
    prefs.lang = lang === "tr" ? "tr" : "en";
    LS.set("mn-lang", prefs.lang);
    if (el.toast) el.toast.classList.remove("show");
    applyLanguage();
  }

  /* ───────── Encrypted backup (.zip.enc) ───────── */

  const BACKUP_MAGIC = "MNBK1";
  const BACKUP_SALT = 16;
  const BACKUP_IV = 12;

  async function encryptBuffer(buffer, password) {
    const salt = crypto.getRandomValues(new Uint8Array(BACKUP_SALT));
    const iv = crypto.getRandomValues(new Uint8Array(BACKUP_IV));
    const key = await deriveKey(password, salt);
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, buffer);
    const magic = new TextEncoder().encode(BACKUP_MAGIC);
    const out = new Uint8Array(magic.length + BACKUP_SALT + BACKUP_IV + data.byteLength);
    out.set(magic, 0);
    out.set(salt, magic.length);
    out.set(iv, magic.length + BACKUP_SALT);
    out.set(new Uint8Array(data), magic.length + BACKUP_SALT + BACKUP_IV);
    return out;
  }

  async function decryptBuffer(bytes, password) {
    const magicLen = BACKUP_MAGIC.length;
    const magic = new TextDecoder().decode(bytes.slice(0, magicLen));
    if (magic !== BACKUP_MAGIC) throw new Error("This file is not an encrypted backup");
    const salt = bytes.slice(magicLen, magicLen + BACKUP_SALT);
    const iv = bytes.slice(magicLen + BACKUP_SALT, magicLen + BACKUP_SALT + BACKUP_IV);
    const data = bytes.slice(magicLen + BACKUP_SALT + BACKUP_IV);
    const key = await deriveKey(password, salt);
    try {
      return await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
    } catch (_) {
      throw new Error("Wrong password for this backup");
    }
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  const dateStamp = () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  };

  async function downloadEncryptedBackup() {
    const password = (el.backupPass && el.backupPass.value || "").trim();
    if (password.length < 6) {
      toast("Use a password of at least 6 characters", "error");
      return;
    }
    try {
      const response = await fetch("/export.zip");
      if (!response.ok) throw new Error(`Export failed (${response.status})`);
      const buffer = await response.arrayBuffer();
      const encrypted = await encryptBuffer(buffer, password);
      downloadBlob(new Blob([encrypted], { type: "application/octet-stream" }), `markdown-notebook-${dateStamp()}.zip.enc`);
      LS.set("mn-last-backup", String(Date.now()));
      if (el.backupChip) el.backupChip.hidden = true;
      toast(t("toast.encBackupDownloaded"));
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function initEncryptedBackup() {
    if (!el.pickBackupZip) return;
    el.pickBackupZip.addEventListener("click", () => downloadEncryptedBackup());
    if (el.backupPass) {
      el.backupPass.addEventListener("keydown", (event) => {
        if (event.key === "Enter") { event.preventDefault(); downloadEncryptedBackup(); }
      });
    }
  }

  /* ───────── Smart views + broken wiki links ───────── */

  async function ensureLinkDegrees() {
    if (state.linkDegrees) return state.linkDegrees;
    try {
      const graph = await api("/graph");
      const degrees = {};
      graph.nodes.forEach((node) => { degrees[node.id] = node.degree || 0; });
      state.linkDegrees = degrees;
    } catch (_) {
      state.linkDegrees = {};
    }
    return state.linkDegrees;
  }

  function selectSmartView(view) {
    state.smart = view;
    if (el.smartViews) {
      el.smartViews.querySelectorAll(".smart-chip").forEach((chip) => {
        const active = chip.dataset.smart === view;
        chip.classList.toggle("active", active);
        chip.setAttribute("aria-selected", active ? "true" : "false");
      });
    }
  }

  async function refreshBrokenCount() {
    try {
      const { count } = await api("/links/broken");
      if (!el.brokenCount) return count;
      el.brokenCount.textContent = String(count);
      el.brokenCount.hidden = count === 0;
      return count;
    } catch (_) { return 0; }
  }

  function renderBrokenList(items) {
    if (!el.brokenList) return;
    el.brokenList.innerHTML = "";
    if (!items.length) {
      el.brokenList.innerHTML = '<p class="muted small">No broken links — every [[link]] has a note behind it. 🎉</p>';
      return;
    }
    items.forEach((item) => {
      const row = document.createElement("div");
      row.className = "broken-row";
      const text = document.createElement("div");
      text.className = "broken-text";
      text.innerHTML = `<span class="broken-target">[[${escapeHtml(item.target)}]]</span>
        <span class="muted small">in “${escapeHtml(item.note_title)}” · line ${item.line}</span>`;
      const open = document.createElement("button");
      open.type = "button";
      open.className = "btn small ghost";
      open.textContent = "Open note";
      open.addEventListener("click", async () => {
        el.brokenDialog.close();
        await openNote(item.note_id);
      });
      const create = document.createElement("button");
      create.type = "button";
      create.className = "btn small primary";
      create.textContent = "Create note";
      create.addEventListener("click", async () => {
        try {
          const note = await api("/notes", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: item.target, content: `# ${item.target}\n\n` }),
          });
          toast(`Created “${note.title}”`);
          await Promise.all([loadNotes(), loadTags(), refreshBrokenCount()]);
          state.linkDegrees = null;
          await loadBrokenLinks();
        } catch (err) { toast(err.message, "error"); }
      });
      row.append(text, open, create);
      el.brokenList.appendChild(row);
    });
  }

  async function loadBrokenLinks() {
    if (!el.brokenList) return;
    el.brokenList.innerHTML = '<p class="muted small">Checking…</p>';
    try {
      const { count, links } = await api("/links/broken");
      if (el.brokenSummary) el.brokenSummary.textContent = `${count} broken link${count === 1 ? "" : "s"}`;
      if (el.brokenCount) {
        el.brokenCount.textContent = String(count);
        el.brokenCount.hidden = count === 0;
      }
      renderBrokenList(links);
    } catch (err) {
      el.brokenList.innerHTML = `<p class="muted small">${escapeHtml(err.message)}</p>`;
    }
  }

  async function openBrokenDialog() {
    if (!el.brokenDialog.open) el.brokenDialog.showModal();
    await loadBrokenLinks();
  }

  function initSmartViews() {
    if (!el.smartViews) return;
    el.smartViews.addEventListener("click", async (event) => {
      const chip = event.target.closest(".smart-chip");
      if (!chip) return;
      const view = chip.dataset.smart;
      if (view === "broken") {
        selectSmartView("broken");
        await openBrokenDialog();
        return;
      }
      if (view === "orphans") await ensureLinkDegrees();
      selectSmartView(view);
      renderList(state.notes);
    });
    if (el.brokenRefresh) el.brokenRefresh.addEventListener("click", () => loadBrokenLinks());
    refreshBrokenCount();
  }

  /* ───────── [[wiki link]] autocomplete in the editor ───────── */

  const wiki = { open: false, items: [], index: 0, start: 0, query: "" };

  function wikiMenuEl() {
    return document.getElementById("wiki-menu");
  }

  function caretPoint(textarea) {
    const cs = window.getComputedStyle(textarea);
    const mirror = document.createElement("div");
    ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing",
      "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderWidth", "boxSizing"].forEach((prop) => {
      mirror.style[prop] = cs[prop];
    });
    mirror.style.position = "absolute";
    mirror.style.top = "0";
    mirror.style.left = "-9999px";
    mirror.style.whiteSpace = "pre-wrap";
    mirror.style.wordWrap = "break-word";
    mirror.style.width = `${textarea.clientWidth}px`;
    mirror.textContent = textarea.value.slice(0, textarea.selectionStart);
    const marker = document.createElement("span");
    marker.textContent = "\u200b";
    mirror.appendChild(marker);
    document.body.appendChild(mirror);
    const rect = textarea.getBoundingClientRect();
    const x = rect.left + marker.offsetLeft - textarea.scrollLeft;
    const y = rect.top + marker.offsetTop - textarea.scrollTop + (parseFloat(cs.lineHeight) || 20);
    document.body.removeChild(mirror);
    return { x, y };
  }

  function wikiContext() {
    const value = el.content.value;
    const pos = el.content.selectionStart;
    const before = value.slice(0, pos);
    const open = before.lastIndexOf("[[");
    if (open === -1) return null;
    const between = before.slice(open + 2);
    if (between.includes("]]") || between.includes("\n") || between.length > 60) return null;
    return { start: open, query: between };
  }

  function hideWikiMenu() {
    wiki.open = false;
    const menu = wikiMenuEl();
    if (menu) menu.hidden = true;
  }

  function renderWikiMenu() {
    const menu = wikiMenuEl();
    if (!menu) return;
    const context = wikiContext();
    if (!context) { hideWikiMenu(); return; }
    const needle = context.query.trim().toLowerCase();
    const titles = state.notes
      .filter((note) => note.id !== state.currentId)
      .map((note) => note.title)
      .filter((title) => !needle || title.toLowerCase().includes(needle));
    titles.sort((a, b) => {
      const ap = needle && a.toLowerCase().startsWith(needle) ? 0 : 1;
      const bp = needle && b.toLowerCase().startsWith(needle) ? 0 : 1;
      return ap - bp || a.localeCompare(b, "tr");
    });
    const items = titles.slice(0, 8).map((title) => ({ title, create: false }));
    if (!items.length && context.query.trim()) {
      items.push({ title: context.query.trim(), create: true });
    }
    if (!items.length) { hideWikiMenu(); return; }

    wiki.open = true;
    wiki.items = items;
    wiki.start = context.start;
    wiki.query = context.query;
    wiki.index = Math.min(wiki.index, items.length - 1);
    if (wiki.index < 0) wiki.index = 0;

    menu.innerHTML = "";
    items.forEach((item, index) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = `wiki-item${index === wiki.index ? " active" : ""}`;
      row.setAttribute("role", "option");
      row.innerHTML = item.create
        ? `<span class="wiki-new">+ Create “${escapeHtml(item.title)}”</span>`
        : `<span class="wiki-title">${escapeHtml(item.title)}</span><span class="wiki-hint">link</span>`;
      row.addEventListener("mousedown", (event) => {
        event.preventDefault();
        insertWikiLink(index);
      });
      menu.appendChild(row);
    });

    const point = caretPoint(el.content);
    const width = 280;
    menu.style.left = `${Math.min(point.x, window.innerWidth - width - 12)}px`;
    menu.style.top = `${Math.min(point.y, window.innerHeight - 220)}px`;
    menu.hidden = false;
  }

  function insertWikiLink(index) {
    const item = wiki.items[index];
    if (!item) return;
    const value = el.content.value;
    const caret = el.content.selectionStart;
    const text = `[[${item.title}]]`;
    el.content.value = value.slice(0, wiki.start) + text + value.slice(caret);
    const next = wiki.start + text.length;
    el.content.setSelectionRange(next, next);
    hideWikiMenu();
    el.content.dispatchEvent(new Event("input", { bubbles: true }));
    el.content.focus();
  }

  function initWikiAutocomplete() {
    el.content.addEventListener("input", () => {
      wiki.index = 0;
      renderWikiMenu();
    });
    el.content.addEventListener("blur", () => setTimeout(hideWikiMenu, 120));
    el.content.addEventListener("click", () => hideWikiMenu());
    el.content.addEventListener("keydown", (event) => {
      if (!wiki.open) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        wiki.index = (wiki.index + delta + wiki.items.length) % wiki.items.length;
        renderWikiMenu();
      } else if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        insertWikiLink(wiki.index);
      } else if (event.key === "Escape") {
        event.preventDefault();
        hideWikiMenu();
      }
    }, true);
  }

  /* ───────── Access token prompt ─────────
     Only shown when the server answers 401 (NOTEBOOK_TOKEN is set). */
  let tokenPrompt = null;

  function askToken() {
    if (tokenPrompt) return tokenPrompt;
    const dialog = document.getElementById("token-dialog");
    const input = document.getElementById("token-input");
    const save = document.getElementById("token-save");
    if (!dialog || !input || !save) return Promise.resolve(false);
    if (input) input.value = LS.get("mn-token", "");
    if (!dialog.open) dialog.showModal();
    setTimeout(() => input.focus(), 60);

    tokenPrompt = new Promise((resolve) => {
      const finish = (value) => {
        tokenPrompt = null;
        save.onclick = null;
        input.onkeydown = null;
        dialog.onclose = null;
        if (dialog.open) dialog.close();
        resolve(value);
      };
      save.onclick = async () => {
        const value = input.value.trim();
        try {
          const res = await fetch("/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: value }),
          });
          if (!res.ok) { toast(t("token.wrong"), { type: "error" }); return; }
          LS.set("mn-token", value);
          finish(true);
        } catch (_) {
          toast(t("token.wrong"), { type: "error" });
        }
      };
      input.onkeydown = (event) => {
        if (event.key === "Enter") { event.preventDefault(); save.click(); }
      };
      dialog.onclose = () => finish(false);
    });
    return tokenPrompt;
  }

  /* ───────── Keyboard shortcuts ─────────
     Everything the app binds lives in this one table, and one keydown handler
     dispatches it. The help dialog is rendered from the same table, so the UI
     and the behaviour can never drift apart.

     Rule: never bind a key the browser owns. A web page cannot take Ctrl+N
     (new window), Ctrl+T, Ctrl+W, Ctrl+L, Ctrl+E, Ctrl+P, Ctrl+1…9 or F5 away
     from the browser — it opens its own window *and* you lose the app action.
     Single keys and the three interceptable Ctrl combinations (S, F, K) are
     safe, so the app uses those. */
  const SHORTCUTS = {
    single: [
      { id: "new", keys: ["n"], labelKey: "key.new", run: () => newNote() },
      { id: "capture", keys: ["c"], labelKey: "key.capture", run: () => openCapture() },
      { id: "palette", keys: ["p", "mod+k"], labelKey: "key.palette", run: () => openPalette() },
      { id: "search", keys: ["/"], labelKey: "key.search", run: () => el.search.focus() },
      { id: "transfer", keys: ["i"], labelKey: "key.transfer", run: () => { initTransfer(); openTransferDialog(); } },
      { id: "outline", keys: ["o"], labelKey: "key.outline", run: () => toggleOutline() },
      { id: "random", keys: ["r"], labelKey: "key.random", run: () => openRandomNote() },
      { id: "focus", keys: ["z"], labelKey: "key.focus", run: () => toggleFocus() },
      { id: "tasks", keys: ["t"], labelKey: "key.tasks", run: () => openTasks() },
      { id: "archive", keys: ["e"], labelKey: "key.archive", run: () => archiveCursorNote(), listOnly: true },
      { id: "select", keys: ["x"], labelKey: "key.select", run: () => toggleCursorSelection(), listOnly: true },
      { id: "next", keys: ["j"], labelKey: "key.next", run: () => moveCursor(1), needsNotes: true },
      { id: "prev", keys: ["k"], labelKey: "key.prev", run: () => moveCursor(-1), needsNotes: true },
      { id: "open", keys: ["Enter"], labelKey: "key.open", run: () => openCursorNote(), listOnly: true },
      { id: "help", keys: ["?"], labelKey: "key.help", run: () => el.shortcutsDialog.showModal() },
    ],
    mod: [
      { id: "save", keys: ["mod+s"], labelKey: "key.save", run: () => saveNote() },
      { id: "find", keys: ["mod+f"], labelKey: "key.find", run: () => openFindBar() },
      { id: "bold", keys: ["mod+b"], labelKey: "key.bold", run: () => applyFormat("bold"), editorOnly: true },
      { id: "italic", keys: ["mod+i"], labelKey: "key.italic", run: () => applyFormat("italic"), editorOnly: true },
    ],
  };

  // Owned by the browser: shown in the help dialog so nobody wonders why.
  const RESERVED_KEYS = ["Ctrl+N", "Ctrl+T", "Ctrl+W", "Ctrl+L", "Ctrl+E", "Ctrl+P", "Ctrl+1…9", "F5"];

  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || "");

  function shortcutMaps() {
    const single = new Map();
    const mod = new Map();
    SHORTCUTS.single.forEach((item) => item.keys.forEach((key) => single.set(key, item)));
    SHORTCUTS.mod.forEach((item) => item.keys.forEach((key) => mod.set(key, item)));
    return { single, mod };
  }

  let KEY_MAPS = shortcutMaps();

  /* Kullanıcı atamaları: { actionId: "combo" } — Ayarlar ▸ Kısayollar */
  const KEY_OVERRIDES = "mn-keys";
  const DEFAULT_COMBOS = new Map();
  SHORTCUTS.single.concat(SHORTCUTS.mod).forEach((item) => DEFAULT_COMBOS.set(item.id, item.keys[0]));

  /* Tarayıcının sahip olduğu kombinasyonlar: atanamaz */
  const BROWSER_OWNED = ["mod+n", "mod+t", "mod+w", "mod+l", "mod+e", "mod+p", "mod+shift+n",
    "mod+shift+t", "mod+shift+w", "mod+r", "f5"];

  function shortcutOverrides() {
    // LS is a plain string store, so the map travels as JSON text.
    try {
      const parsed = JSON.parse(LS.get(KEY_OVERRIDES, "{}"));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) { return {}; }
  }

  function effectiveKeys(item, overrides) {
    const custom = (overrides || shortcutOverrides())[item.id];
    return custom ? [custom] : item.keys;
  }

  function rebuildShortcutMaps() {
    const overrides = shortcutOverrides();
    SHORTCUTS.single.concat(SHORTCUTS.mod).forEach((item) => { item.keys = effectiveKeys(item, overrides); });
    KEY_MAPS = shortcutMaps();
  }

  /* event → "n", "?", "Enter", "mod+s", "mod+shift+n" … */
  function comboOf(event) {
    const mod = event.ctrlKey || event.metaKey;
    const key = typeof event.key === "string" ? event.key : "";
    const printable = key.length === 1;
    const alnum = printable && /[a-z0-9]/i.test(key);
    const parts = [];
    if (mod) parts.push("mod");
    if (event.altKey) parts.push("alt");
    // Shift is only part of the signature when it does not just produce the
    // character itself, so "?" stays "?" on every layout.
    if (event.shiftKey && (!printable || alnum)) parts.push("shift");
    parts.push(alnum ? key.toLowerCase() : key);
    return parts.join("+");
  }

  function isTypingTarget() {
    const active = document.activeElement;
    if (!active) return false;
    const tag = active.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || active.isContentEditable;
  }

  async function archiveCursorNote() {
    const note = cursorNote();
    if (!note) return;
    try {
      await jsonPost(`/notes/${note.id}/archive`, { archived: !note.archived_at });
      await Promise.all([loadNotes(), refreshArchiveCount()]);
      toast(note.archived_at ? "Unarchived" : "Archived");
    } catch (err) { toast(err.message, "error"); }
  }

  function toggleCursorSelection() {
    const note = cursorNote();
    if (!note) return;
    if (state.selected.has(note.id)) state.selected.delete(note.id);
    else state.selected.add(note.id);
    renderList(state.notes);
    updateBulkBar();
  }

  function openCursorNote() {
    const note = cursorNote();
    if (note) openNote(note.id);
  }

  function chipsFor(keys) {
    const labels = keys.map((combo) => {
      if (combo.startsWith("mod+")) {
        const rest = combo.slice(4).split("+").map((part) => part.toUpperCase()).join(" + ");
        return `${IS_MAC ? "⌘" : "Ctrl"} ${rest}`;
      }
      if (combo === "Enter") return "Enter";
      return combo;
    });
    return labels.map((label) => `<kbd>${label}</kbd>`).join(" ");
  }

  /* The help dialog is generated from SHORTCUTS, never hand-written */
  function renderShortcutHelp() {
    const grid = document.getElementById("shortcut-grid");
    if (!grid) return;
    grid.innerHTML = "";

    const addRow = (html, cls) => {
      const row = document.createElement("div");
      row.className = cls;
      row.innerHTML = html;
      grid.appendChild(row);
    };

    [["key.singleTitle", SHORTCUTS.single], ["key.modTitle", SHORTCUTS.mod]].forEach(([titleKey, items]) => {
      addRow(`<h3>${t(titleKey)}</h3>`, "shortcut-head");
      items.forEach((item) => {
        const span = document.createElement("span");
        span.textContent = t(item.labelKey);
        const row = document.createElement("div");
        row.className = "shortcut-row";
        row.innerHTML = `<span class="shortcut-keys">${chipsFor(effectiveKeys(item))}</span>`;
        row.appendChild(span);
        grid.appendChild(row);
      });
    });

    addRow(`<span>${t("key.indent")}</span>`, "shortcut-note");
    addRow(`<span>${t("key.browserText")} <b>${RESERVED_KEYS.join(" · ")}</b></span>`, "shortcut-note");
  }

  /* Ayarlar ▸ Kısayollar: tıkla, yeni tuşa bas, kaydet */
  function renderKeysEditor() {
    const host = document.getElementById("keys-editor");
    if (!host) return;
    host.innerHTML = "";
    SHORTCUTS.single.concat(SHORTCUTS.mod).forEach((item) => {
      const row = document.createElement("div");
      row.className = "keys-row";

      const label = document.createElement("span");
      label.className = "keys-label";
      label.textContent = t(item.labelKey);

      const current = document.createElement("span");
      current.className = "shortcut-keys";
      current.innerHTML = chipsFor(effectiveKeys(item));

      const change = document.createElement("button");
      change.type = "button";
      change.className = "btn small ghost";
      change.textContent = t("set.keysChange");
      change.addEventListener("click", () => {
        change.textContent = t("set.keysPress");
        change.disabled = true;
        current.classList.add("waiting");
        const capture = (event) => {
          // Ctrl/Shift/Alt tek başına tuş değil: yakalamayı sürdür
          if (["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock"].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          window.removeEventListener("keydown", capture, true);
          change.disabled = false;
          current.classList.remove("waiting");
          change.textContent = t("set.keysChange");
          if (event.key === "Escape") { renderKeysEditor(); return; }
          assignShortcut(item, comboOf(event));
        };
        window.addEventListener("keydown", capture, true);
      });

      row.append(label, current, change);
      host.appendChild(row);
    });
  }

  function assignShortcut(item, combo) {
    if (!combo) return;
    if (BROWSER_OWNED.includes(combo)) { toast(t("set.keysBrowser"), { type: "error" }); renderKeysEditor(); return; }
    const taken = SHORTCUTS.single.concat(SHORTCUTS.mod)
      .filter((other) => other.id !== item.id)
      .find((other) => effectiveKeys(other).includes(combo));
    if (taken) {
      toast(t("set.keysTaken", { key: t(taken.labelKey) }), { type: "error" });
      renderKeysEditor();
      return;
    }
    const overrides = shortcutOverrides();
    if (combo === DEFAULT_COMBOS.get(item.id)) delete overrides[item.id];
    else overrides[item.id] = combo;
    LS.set(KEY_OVERRIDES, JSON.stringify(overrides));
    rebuildShortcutMaps();
    renderShortcutHelp();
    renderKeysEditor();
    toast(t("set.keysSaved"));
  }

  function initShortcuts() {
    rebuildShortcutMaps();
    renderShortcutHelp();
    renderKeysEditor();
    const reset = document.getElementById("keys-reset");
    if (reset) {
      reset.addEventListener("click", () => {
        LS.remove(KEY_OVERRIDES);
        rebuildShortcutMaps();
        renderShortcutHelp();
        renderKeysEditor();
        toast(t("set.keysResetDone"));
      });
    }
    document.addEventListener("keydown", (event) => {
      if (event.defaultPrevented) return;
      const combo = comboOf(event);

      if (event.ctrlKey || event.metaKey) {
        // A Ctrl alias may sit in either table (the palette answers to p and Ctrl+K)
        const action = KEY_MAPS.mod.get(combo) || KEY_MAPS.single.get(combo);
        if (!action) return;
        if (action.editorOnly && document.activeElement !== el.content) return;
        event.preventDefault();
        action.run();
        return;
      }
      if (event.altKey) return;

      const action = KEY_MAPS.single.get(combo);
      if (!action) return;
      if (combo !== "?" && (isTypingTarget() || dialogsOpen())) return;
      // listOnly needs a highlighted row; needsNotes only needs a non-empty list
      if (action.needsNotes && !state.notes.length) return;
      if (action.listOnly && !cursorNote()) return;
      event.preventDefault();
      action.run();
    });
  }

  /* ───────── First-run guided tour (flag lives in notes.db) ───────── */

  const TUTORIAL_STEPS = [
    { key: "welcome", target: null },
    { key: "search", target: "#search" },
    { key: "editor", target: "#content" },
    { key: "modes", target: ".segmented" },
    { key: "links", target: "#content" },
    { key: "more", target: "#more-btn" },
    { key: "keys", target: "#new-btn" },
    { key: "smart", target: "#smart-views" },
    { key: "data", target: null },
    { key: "language", target: "#more-btn" },
    { key: "done", target: null },
  ];

  const tutorial = { step: 0, open: false };

  function tutorialElements() {
    return {
      root: document.getElementById("tutorial"),
      card: document.getElementById("tutorial-card"),
      ring: document.getElementById("tutorial-ring"),
      title: document.getElementById("tutorial-title"),
      text: document.getElementById("tutorial-text"),
      no: document.getElementById("tutorial-step-no"),
      dots: document.getElementById("tutorial-dots"),
      next: document.getElementById("tutorial-next"),
      prev: document.getElementById("tutorial-prev"),
      skip: document.getElementById("tutorial-skip"),
      masks: Array.from(document.querySelectorAll("#tutorial .tutorial-mask")),
    };
  }

  function placeTutorial(rect) {
    const t = tutorialElements();
    if (!t.root || !t.card) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if (!rect) {
      // one full-screen panel only, otherwise the dimming stacks up four times
      t.masks.forEach((m, i) => {
        m.style.display = i === 0 ? "block" : "none";
        m.style.cssText = i === 0 ? "inset:0;" : "";
      });
      if (t.ring) t.ring.hidden = true;
      t.card.classList.add("centered");
      t.card.style.left = "";
      t.card.style.top = "";
      return;
    }

    t.card.classList.remove("centered");
    const pad = 6;
    const top = Math.max(0, rect.top - pad);
    const left = Math.max(0, rect.left - pad);
    const right = Math.min(vw, rect.right + pad);
    const bottom = Math.min(vh, rect.bottom + pad);

    // four dimming panels around the highlighted element (no clipping surprises)
    t.masks.forEach((m) => { m.style.display = "block"; });
    t.masks[0].style.cssText = `left:0;top:0;width:${vw}px;height:${top}px;`;
    t.masks[1].style.cssText = `left:0;top:${bottom}px;width:${vw}px;height:${Math.max(0, vh - bottom)}px;`;
    t.masks[2].style.cssText = `left:0;top:${top}px;width:${left}px;height:${Math.max(0, bottom - top)}px;`;
    t.masks[3].style.cssText = `left:${right}px;top:${top}px;width:${Math.max(0, vw - right)}px;height:${Math.max(0, bottom - top)}px;`;

    if (t.ring) {
      t.ring.hidden = false;
      t.ring.style.left = `${left}px`;
      t.ring.style.top = `${top}px`;
      t.ring.style.width = `${right - left}px`;
      t.ring.style.height = `${bottom - top}px`;
    }

    const cw = t.card.offsetWidth || 340;
    const ch = t.card.offsetHeight || 190;
    let x = left + (right - left) / 2 - cw / 2;
    let y = bottom + 14;
    if (y + ch > vh - 12) y = top - ch - 14;
    // targets in the narrow left column: sit next to them instead of on top
    if (right < vw * 0.38 && vw - right > cw + 60) {
      x = right + 18;
      y = top + (bottom - top) / 2 - ch / 2;
    }
    x = Math.min(Math.max(12, x), Math.max(12, vw - cw - 12));
    y = Math.min(Math.max(12, y), Math.max(12, vh - ch - 12));
    t.card.style.left = `${x}px`;
    t.card.style.top = `${y}px`;
  }

  function renderTutorial() {
    const t = tutorialElements();
    if (!t.root) return;
    const step = TUTORIAL_STEPS[tutorial.step];
    t.no.textContent = i18nText("tour.step", { a: tutorial.step + 1, b: TUTORIAL_STEPS.length });
    t.title.textContent = i18nText(`tour.${step.key}.title`);
    t.text.textContent = i18nText(`tour.${step.key}.text`);
    t.dots.innerHTML = "";
    TUTORIAL_STEPS.forEach((_, i) => {
      const dot = document.createElement("span");
      dot.className = `tutorial-dot${i === tutorial.step ? " active" : ""}`;
      t.dots.appendChild(dot);
    });
    t.prev.disabled = tutorial.step === 0;
    t.prev.textContent = i18nText("btn.back");
    t.next.textContent = tutorial.step === TUTORIAL_STEPS.length - 1
      ? i18nText("tour.start")
      : i18nText("btn.next");

    let rect = null;
    if (step.target) {
      const target = document.querySelector(step.target);
      if (target && target.getClientRects().length) {
        const box = target.getBoundingClientRect();
        if (box.width > 1 && box.height > 1) rect = box;
      }
    }
    placeTutorial(rect);
  }

  async function rememberTutorial(state) {
    try {
      await api("/ui/tutorial", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state }),
      });
    } catch (_) {
      // server unreachable: the tour simply shows up once more next time
    }
  }

  async function closeTutorial(markSeen = true) {
    const t = tutorialElements();
    tutorial.open = false;
    if (t.root) t.root.hidden = true;
    if (markSeen) await rememberTutorial(1);
  }

  function openTutorial(step = 0) {
    const t = tutorialElements();
    if (!t.root) return;
    tutorial.step = Math.min(Math.max(0, step), TUTORIAL_STEPS.length - 1);
    tutorial.open = true;
    t.root.hidden = false;
    renderTutorial();
    t.next.focus();
  }

  async function stepTutorial(delta) {
    const next = tutorial.step + delta;
    if (next < 0) return;
    if (next >= TUTORIAL_STEPS.length) {
      await closeTutorial(true);
      toast(t("toast.tourDone"));
      return;
    }
    tutorial.step = next;
    renderTutorial();
  }

  function initTutorial() {
    const t = tutorialElements();
    if (!t.root) return;
    t.next.addEventListener("click", () => stepTutorial(1));
    t.prev.addEventListener("click", () => stepTutorial(-1));
    t.skip.addEventListener("click", () => closeTutorial(true));
    document.addEventListener("keydown", (event) => {
      if (!tutorial.open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeTutorial(true);
      } else if (event.key === "ArrowRight" || event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        stepTutorial(1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopPropagation();
        stepTutorial(-1);
      }
    }, true);
    window.addEventListener("resize", () => { if (tutorial.open) renderTutorial(); });

    const reset = document.getElementById("tutorial-reset");
    if (reset) {
      reset.addEventListener("click", async () => {
        await rememberTutorial(0);
        if (el.settingsDialog && el.settingsDialog.open) el.settingsDialog.close();
        openTutorial(0);
      });
    }
  }

  /* Language is asked once per browser, before the tour */
  function askLanguageGate() {
    const dialog = document.getElementById("lang-dialog");
    if (!dialog) return Promise.resolve(null);
    const stored = LS.get("mn-lang", null);
    if (stored === "tr" || stored === "en") return Promise.resolve(stored);
    if (!dialog.open) dialog.showModal();
    return new Promise((resolve) => {
      const finish = (lang) => {
        dialog.querySelectorAll(".lang-btn").forEach((button) => { button.onclick = null; });
        dialog.onclose = null;
        if (dialog.open) dialog.close();
        if (lang) setLanguage(lang);
        resolve(lang);
      };
      dialog.querySelectorAll(".lang-btn").forEach((button) => {
        button.onclick = () => finish(button.dataset.lang);
      });
      dialog.onclose = () => resolve(LS.get("mn-lang", null));
    });
  }

  async function maybeShowTutorial() {
    let show = false;
    try {
      const ui = await api("/ui/state");
      show = Boolean(ui && ui.show_tutorial);
    } catch (_) { /* older server without /ui/state: stay quiet */ }
    if (!show) return;
    // The very first launch asks for the language once per browser, then the tour
    // starts in that language. Later launches skip both.
    await askLanguageGate();
    openTutorial(0);
  }

  async function start() {
    initTheme();
    initMode();
    initLayoutHelpers();
    initEvents();
    initExtras();
    initExtras2();
    initShortcuts();
    initWikiAutocomplete();
    initSmartViews();
    initEncryptedBackup();
    initTutorial();
    el.sort.value = state.sort;
    fillEditor(null);
    await Promise.all([loadNotes(), loadTags(), refreshTrashCount(), refreshArchiveCount()]);
    if (state.notes.length) {
      const first = state.notes[0];
      try {
        const note = await api(`/notes/${first.id}`);
        fillEditor(note);
        applyDraftIfAny();
      } catch (_) { /* stay on the blank editor */ }
    } else {
      applyDraftIfAny();
    }
    applyLanguage();
    await maybeShowTutorial();
  }

  document.addEventListener("DOMContentLoaded", start);
})();
