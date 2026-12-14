# MarkdownNotebook

A small **Markdown notes** app: a Python/FastAPI backend and a plain HTML + CSS + JS
frontend. No build step, no framework, no external CDN — everything it needs is in
this folder: the Markdown preview is rendered by a small built-in renderer in
`static/app.js`, so the page also works completely offline.

## Features

**Interface** — dark and light themes, glass sidebar, keyboard-first: every key is
listed in `?` and can be re-bound in Settings. Turkish and English are both complete
(including tooltips and placeholders); the QA suite fails if English leaks into the
Turkish interface.

**Writing**
- Live Markdown preview rendered by a tiny built-in renderer (headings, lists,
  nested lists, task lists, tables, quotes, fenced code with syntax colours,
  bold / italic / strike / code / links, `[[wiki links]]`)
- Formatting toolbar (`B`, `I`, `H2`, quote, code, lists, task, link, rule, table)
  with `Ctrl+B` / `Ctrl+I` shortcuts
- **Split / Write / Read** view modes plus a distraction-free **focus mode**
- **Outline panel**: every heading in the note, click to jump; it also shows
  outgoing/back links and **similar notes** (shared tags)
- Line numbers, `Tab` / `Shift+Tab` indentation, list-aware `Enter`
  (continues `-`, `1.` and `- [ ]` items, numbering included)
- Word, character and reading-time counter, plus an optional **word goal**
  with a progress bar
- **Autosave** (about a second after you stop typing) plus `Ctrl+S`
- **Local draft recovery**: if the tab is closed before a save, the text is
  restored from the browser's local storage on the next open
- **English / Türkçe**: the whole interface — sidebar, toolbar, dialogs, tour,
  status line and counters — switches language from *Settings ▸ Appearance*
- **Language asked on the first launch**: the very first visit opens a small
  TR / EN chooser, and everything after that — tour, interface, dialogs — is in
  the chosen language
- **Guided tour on the very first launch**: ten short steps point at the search
  box, the editor, `[[` autocomplete, the view switch, the ⋯ menu and the smart
  views, then explain the safety features and the language switch. The "seen" flag lives in
  `notes.db` (so it follows the notebook, not the browser) and
  *Settings ▸ Help ▸ Show the tour again* brings it back

**Working with tasks**
- **Tasks view** collects every `- [ ]` / `- [x]` line from every note; ticking a
  box there edits the source note, and the note title jumps to it

**Organising**
- Tags on every note, a **tag cloud** with usage counts, click a tag (or a tag
  chip on a card) to filter; double-click a tag to rename it, with
  **autocomplete** while you type
- **Archive**: hide a note without deleting it, bring it back from the
  Archive view (separate from the trash)
- **Duplicate** a note, and **saved views** (a search + tag + sort combination
  stored in the browser as a chip)
- **Pin** notes to the top, choose the sort order (recently edited / newest /
  title)
- **Trash with undo**: deleting moves a note to the trash for 30 days, the toast
  offers a one-click *Undo*, and the Trash view can restore or delete forever
- **Bulk actions**: tick several notes to pin, unpin, tag, untag, delete,
  restore or purge them in one go
- **Version history**: every save that changes the text stores a snapshot (last
  30 per note); view an old version or restore it

**Finding**
- Fast search over title, content and tags (SQLite FTS5, prefix matching, so
  typing `groc` finds `Groceries`)
- **Search filters**: `tag:work`, `pinned:true`, `archived:true`,
  `before:2026-06-01`, `after:2026-01-01`, freely mixed with plain words
- **Highlighted matches** in the result list, plus a **search history**
- **Command palette** (`p`, or `Ctrl+K`): jump to any note or run an action
- **`[[` autocomplete**: type `[[` in the editor and a short list of note
  titles opens; keep typing to narrow it, `↑`/`↓` + `Enter` (or a click) writes
  `[[Note title]]`. If nothing matches, the menu offers to insert the new title
  as a link.
- **Smart views** above the list: *Untagged*, *No links*, *Stale* (untouched for
  30 days), *Empty* and *Broken* — one click each, all computed from the notes
  you already have
- **Broken wiki links**: the *Broken* chip carries a red counter; the dialog
  lists every `[[target]]` without a note and can create the missing note in one
  click
- **Typo tolerance**: when nothing matches, the app retries with a correction
  (“merhabe” → “merhaba”) and says which word it used
- **Find & replace** inside the note (`Ctrl+F`), with an optional regex mode
- **Word level diff**: comparing a version highlights the words that changed
  inside a line, not just whole lines (very long notes fall back to line mode)
- **Link graph**: the `[[wiki links]]` of the whole notebook drawn as a map,
  click a node to open that note
- **Keyboard navigation**: `j` / `k` move through the list, `x` selects,
  `e` archives, `Enter` opens, `/` jumps to search, `t` opens the tasks
- **Random note** ("surprise me") and **similar notes** by shared tags
- **Statistics** panel: note/word/tag counts, averages, most used tags
- Dark / light / **follow-system** theme, editor font and size, compact list,
  responsive layout (sidebar becomes a drawer on phones)

**Moving notes around**
- Export everything as one `.md` document (`/export.md`, honours the active tag
  filter) or as a full `.json` backup (`/export.json`)
- Import `.md` / `.txt` / `.json` files — pick them or drop them on the import
  zone; Markdown files are titled after their first heading
- **Templates** for new notes: blank, daily note, meeting notes, weekly review,
  idea
- **Smart paste**: a CSV/TSV block or an HTML table from a browser becomes a
  Markdown table automatically; copied rich text becomes Markdown
- **Slash commands**: type `/` at the start of a line for a menu of blocks
  (headings, task, table, code, date…)
- **Quick capture** (`c`): timestamped lines go straight into an
  “Inbox” note, no title needed
- **Clean up**: fixes trailing spaces, stray tabs, `#Heading`, mixed bullets and
  runaway blank lines in one click
- **Copy raw Markdown** of a note, and **print / save as PDF** with a clean
  print layout (only the rendered note goes on the page)
- **Backup reminder**: if no export has been taken for seven days the sidebar
  shows a "Back up" chip and the app offers to export
- **Zip export**: one `.md` file per note (with a front-matter header), and
  **zip import** for Obsidian / Notion / Evernote exports
- **Encrypted backup**: the same zip, encrypted in the browser (AES-GCM +
  PBKDF2) and saved as `markdown-notebook-YYYY-MM-DD.zip.enc`. Importing that
  file asks for the password and restores everything
- **Safety copies inside `notes.db`**: one automatic copy a day plus manual
  ones, restorable from the transfer dialog
- **Offline queue**: when the server is unreachable the change is kept in the
  browser and sent automatically once the connection is back
- **Conflict protection**: two tabs editing the same note can no longer
  overwrite each other silently — you get a “keep mine / keep the saved one”
  dialog
- **Per-note encryption** (optional, WebCrypto AES-GCM): the text is encrypted
  in the browser before it is stored, so the password never leaves your machine

## Run it

```bash
# 1. (optional) virtual environment
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate

# 2. dependencies
pip install -r requirements.txt

# 3. start the server
python main.py                   # or: uvicorn main:app --reload
```

Open <http://127.0.0.1:8000>. API docs: <http://127.0.0.1:8000/docs>.

### Access token (optional, recommended on a shared machine)

The server listens on `127.0.0.1` by default, so only this computer can reach it.
If you do expose it (a LAN, a tunnel), put a token in front of it:

```bash
NOTEBOOK_TOKEN=gizli-123 python main.py     # Windows: set NOTEBOOK_TOKEN=gizli-123 && python main.py
```

The browser then asks for the token once and keeps it in an `mn_token` cookie;
`GET /auth/state` tells the page whether a token is required, `POST /login`
verifies it. Everything else is refused with `401` until the token is right.
Set `HOST=0.0.0.0` to listen on every interface and `PORT=9000` to move the port.

Smoke test (uses a throwaway database, never touches `notes.db`):

```bash
python testdb.py
```

The full QA suite (browser checks, Turkish coverage, token, shortcuts) lives one
folder up in `qa/` and runs with a single command — it starts its own server on a
free port, runs nine suites and exits non-zero if anything fails:

```bash
python qa/run_all.py          # or: python qa/run_all.py --keep   (use the server on :8000)
```

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `n` | New note |
| `c` | Quick capture to the Inbox |
| `p` (or `Ctrl/Cmd + K`) | Command palette |
| `/` | Focus the search box |
| `i` | Import / export / templates |
| `o` | Outline panel |
| `r` | Random note |
| `z` | Focus mode |
| `t` | Tasks view |
| `j` / `k` / `Enter` | Move through the note list / open the highlighted note |
| `x` / `e` | Select / archive the highlighted note |
| `Ctrl/Cmd + S` | Save now |
| `Ctrl/Cmd + F` | Find & replace in the note |
| `Ctrl/Cmd + B` / `+ I` | Bold / italic (in the editor) |
| `Tab` / `Shift+Tab` | Indent / outdent (in the editor) |
| `?` | The full key list (generated from the code) |

**Every key above can be changed.** Settings → *Keyboard shortcuts* lists all of
them; click a key, press the one you want, and it is saved in this browser
(`localStorage`). A key already in use is refused, and so is any combination the
browser owns (`Ctrl+N`, `Ctrl+T`…). *Reset to defaults* puts the table above back.

### Why plain letters instead of Ctrl combinations

A page opened in a browser **cannot** intercept the keys the browser owns:
`Ctrl+N` (new window/tab), `Ctrl+T`, `Ctrl+W`, `Ctrl+L`, `Ctrl+E`, `Ctrl+P`,
`Ctrl+1…9`, `F5`. Binding them opens a browser window *and* loses the app
action, so the app uses plain letters — active only while the cursor is **not**
in a text field — plus the three Ctrl combinations a page may safely take over:
`Ctrl+S`, `Ctrl+F`, `Ctrl+K`. The same rule is printed inside `?`.

## Project layout

```
main.py           FastAPI app: routes, export/import, static files
database.py       SQLite layer: notes, tags, trash, history, FTS5 search
models.py         Pydantic request/response models
static/index.html single page UI
static/style.css  theme tokens + layout (dark/light, responsive)
static/app.js     frontend logic (vanilla JS, built-in markdown renderer)
requirements.txt
testdb.py         smoke test for the API
notes.db          your notes (created/migrated automatically)
```

## API

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Health check |
| `GET` | `/notes` | List notes. Query: `q` (also `tag:`, `pinned:`, `archived:`, `before:`, `after:`), `tag`, `pinned`, `sort=updated\|created\|title`, `trashed=true`, `archived=true` |
| `GET` | `/notes/random` | One random active note |
| `POST` | `/notes` | Create a note (`201`) |
| `GET` | `/notes/{id}` | Read one note |
| `PUT` | `/notes/{id}` | Update a note. Send `base_updated_at` for conflict detection (`409`), `force: true` to overwrite |
| `DELETE` | `/notes/{id}` | Move to trash (`?hard=true` deletes for good) |
| `POST` | `/notes/{id}/pin` | Pin / unpin — body `{"pinned": true}` |
| `POST` | `/notes/{id}/archive` | Archive / unarchive — body `{"archived": true}` |
| `POST` | `/notes/{id}/duplicate` | Copy a note (`201`) |
| `GET` | `/notes/{id}/similar` | Notes sharing tags (`?limit=5`) |
| `GET` | `/notes/{id}/links` | Outgoing `[[wiki links]]`, backlinks, missing targets |
| `GET` | `/stats` | Counts for the statistics panel |
| `GET` | `/tasks` | Every checkbox line (`?include_done=false`) |
| `POST` | `/tasks/toggle` | Tick a task in its note — body `{"note_id":1,"line":3,"done":true}` |
| `GET` | `/notes/{id}/related` | Notes with overlapping wording |
| `GET` | `/graph` | Wiki-link graph (nodes + edges) |
| `GET` | `/links/broken` | Every `[[wiki link]]` whose note does not exist |
| `GET` | `/duplicates` | Near-duplicate notes |
| `GET` | `/activity` | Per-day note counts for the heat map |
| `GET` | `/suggest` | “Did you mean …” for a misspelled query |
| `GET` | `/ui/state` | First-run flags, e.g. `{"tutorial": 0, "show_tutorial": true}` |
| `PUT` | `/ui/tutorial` | Remember the tour — body `{"state": 1}` (done) or `{"state": 0}` (show again) |
| `GET` | `/snapshots` | Safety copies stored in the database |
| `POST` | `/snapshots` | Take a copy now |
| `POST` | `/snapshots/{id}/restore` | Restore a copy |
| `DELETE` | `/snapshots/{id}` | Drop a copy |
| `GET` | `/export.zip` | One `.md` file per note inside a zip |
| `POST` | `/import/zip` | Import a zip of `.md` / `.json` files (raw body) |
| `GET` | `/notes/{id}/versions` | Version history |
| `GET` | `/notes/{id}/versions/{vid}` | One old version, full text |
| `POST` | `/notes/{id}/versions/{vid}/restore` | Roll back to a version |
| `GET` | `/trash` | Notes in the trash |
| `POST` | `/trash/{id}/restore` | Undo a delete |
| `DELETE` | `/trash/{id}` | Delete one trashed note forever |
| `DELETE` | `/trash` | Empty the trash |
| `GET` | `/tags` | Tags with usage counts |
| `PUT` | `/tags/{tag}` | Rename a tag — body `{"new": "..."}` |
| `POST` | `/tags/{tag}/merge` | Merge tags into this one — body `{"sources": [...]}` |
| `DELETE` | `/tags/{tag}` | Remove a tag from every note |
| `POST` | `/bulk` | Bulk action — body `{"ids": [...], "action": "delete\|restore\|pin\|unpin\|purge\|archive\|unarchive\|add_tag\|remove_tag", "tag": "..."}` |
| `GET` | `/export.md` | All notes as one Markdown file (`?tag=` to filter) |
| `GET` | `/export.json` | Full JSON backup (`?include_trashed=true` to include the trash) |
| `POST` | `/import` | Import one note or a list of notes |
| `POST` | `/import/json` | Import a `.json` backup |

Note shape:

```json
{
  "id": 1,
  "title": "Hello",
  "content": "# Hi\nSome **bold** text",
  "tags": "test,python",
  "pinned": false,
  "created_at": "2026-12-14T15:53:49",
  "updated_at": "2026-12-14T15:53:49",
  "deleted_at": null,
  "archived_at": null,
  "snippet": "…only on search results…"
}
```

`tags` is accepted as a list of strings and stored as a lower-case, comma
separated string. Older `notes.db` files are migrated automatically on start-up
(new columns `pinned`, `deleted_at`, `archived_at`, the tag index and the search
index), so an old database keeps working without any manual step.

## First launch, in order

1. **TR / EN chooser** — only when the browser has never picked a language.
2. **The tour** — 10 steps (search, editor, `[[` links, view modes, ⋯ menu,
   smart views, data safety, language/help). `←` `→` `Enter` walk it, `Esc` or
   *Skip the tour* finishes it, and finishing writes `tutorial_seen = 1` into
   `notes.db`.
3. **Your notes** — autosave starts as soon as you type.

## Language

Everything the interface says lives in one dictionary in `static/app.js`
(`I18N.en` / `I18N.tr`); `t("key")` looks a string up and `applyLanguage()`
re-writes the visible labels, placeholders and tooltips without a reload. The
choice is remembered in the browser (`mn-lang`) and switched from
*Settings ▸ Appearance ▸ Language*. Adding a third language means adding one more
block to that dictionary — no other file changes.

## The first-run tour

`GET /ui/state` returns a single byte-like flag kept in the `meta` table of
`notes.db`:

| `tutorial` | meaning |
|---|---|
| `0` | the tour is shown on the next page load (default for a fresh database) |
| `1` | the tour was finished or skipped — it never opens by itself again |

Finishing, skipping or pressing `Esc` stores `1`. *Settings ▸ Help ▸ “Show the
tour”* sets it back to `0` and reopens the tour immediately, so the tour can be
replayed at any time. Nothing about the tour is kept in the browser, so a second
browser profile sees exactly the same state.

## How the safety features work

- **Conflicts**: `PUT /notes/{id}` accepts `base_updated_at`. If the note was
  saved somewhere else in the meantime the API answers `409` with the current
  version, and the UI asks which one to keep.
- **Offline queue**: failed saves are stored in the browser
  (`localStorage.mn-offline-queue`) and pushed with `force: true` when the
  connection returns.
- **Encrypted backup**: `MNBK1` + 16-byte salt + 12-byte IV + AES-GCM ciphertext
  of the whole zip archive. Without the password the file is unreadable, so keep
  it somewhere safe.
- **Note encryption**: the content column holds `ENCv1:<salt>:<iv>:<ciphertext>`.
  The title and tags stay readable so the note can still be found; the text is
  only available after entering the password. There is no recovery — that is
  the point of the feature.
- **Snapshots**: a `snapshots` table inside `notes.db` keeps the last ten
  automatic copies (one per day) plus any manual ones.

## Notes on the extras

- The **outline, word goal, saved views, search history and settings** are
  frontend-only and live in the browser's local storage; the notes stay in
  `notes.db`.
- `[[wiki links]]` are resolved by title when you open a note; a link to a note
  that does not exist yet offers to create it.
- A **service worker / PWA** is deliberately *not* included: it would need an
  extra file. The app itself already works with no network dependency (no CDN,
  no external fonts), so it only needs the server for storage.

## Ideas for later

- User accounts + sync between devices
- Share a read-only note by link
- Image paste / attachments
- Mermaid diagrams and KaTeX math
- Offline-first PWA (would add `sw.js` + a manifest)
