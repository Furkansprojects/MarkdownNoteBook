"""SQLite storage layer for Markdown Notebook.

Design notes
------------
* Every function opens and closes its own short-lived connection, so the module
  is thread-safe (FastAPI *sync* endpoints run in a worker threadpool).
* The database lives next to the code (see DB_PATH); tests can point it
  elsewhere with the NOTEBOOK_DB environment variable.
* Notes are **soft deleted**: `deleted_at` is set and the note waits in the
  trash until it is restored, purged by hand, or older than TRASH_TTL_DAYS.
* `note_tags` keeps tags in a separate table, which makes tag filtering and
  tag renaming cheap and exact.
* `note_versions` keeps a small history (last MAX_VERSIONS snapshots per note).
* `notes_fts` is an external-content FTS5 index: search understands word
  prefixes ("groc" -> "Groceries") and can return highlighted snippets.  If
  the local SQLite build has no FTS5, search silently falls back to LIKE.
* `archived_at` keeps a note out of the normal list without deleting it; the
  trash (`deleted_at`) still works exactly as before.
* `[[wiki links]]` are resolved on demand, so no extra table is needed.
"""

from __future__ import annotations

import difflib
import json
import math
import os
import re
import sqlite3
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("NOTEBOOK_DB", BASE_DIR / "notes.db"))

TAG_SEPARATOR = ","
MAX_TAG_LENGTH = 30
MAX_VERSIONS = 30        # snapshots kept per note
TRASH_TTL_DAYS = 30      # trashed notes older than this are purged on startup

SORT_OPTIONS = {
    "updated": "n.pinned DESC, n.updated_at DESC, n.id DESC",
    "created": "n.pinned DESC, n.created_at DESC, n.id DESC",
    "title": "n.pinned DESC, n.title COLLATE NOCASE ASC, n.id ASC",
}

SNIPPET_OPEN = "«"
SNIPPET_CLOSE = "»"

WIKI_LINK_RE = re.compile(r"\[\[([^\[\]\n]{1,200})\]\]")
TASK_RE = re.compile(r"^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](\s*)(.*)$")
WORD_RE = re.compile(r"[^\W\d_]{4,}", re.UNICODE)

# Snapshot safety copies kept inside the database file itself.
SNAPSHOT_KEEP = 10          # newest automatic snapshots
AUTO_SNAPSHOT_HOURS = 24    # take one at most once a day

STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "have", "has", "are",
    "was", "were", "you", "your", "not", "but", "all", "can", "will", "they",
    "bir", "bu", "ve", "ile", "için", "gibi", "daha", "çok", "ama", "her",
    "olan", "olarak", "sonra", "kadar", "şey", "yani", "veya", "hem", "de",
    "da", "ki", "mi", "ne", "o", "ben", "sen", "biz", "siz", "onlar",
}


# ---------------------------------------------------------------------------
# Connection helpers
# ---------------------------------------------------------------------------
def get_connection() -> sqlite3.Connection:
    """Return a connection with dict-like rows; commits are explicit."""
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def _now() -> str:
    # microseconds matter: they make the optimistic-locking check reliable when
    # two saves happen inside the same second.
    return datetime.now().isoformat(timespec="microseconds")


SCHEMA = """
CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    tags TEXT DEFAULT '',
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    archived_at TEXT
);
CREATE TABLE IF NOT EXISTS note_tags (
    note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    PRIMARY KEY (note_id, tag)
);
CREATE INDEX IF NOT EXISTS idx_note_tags_tag ON note_tags(tag);
CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(updated_at DESC);
CREATE TABLE IF NOT EXISTS note_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '',
    saved_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_versions_note ON note_versions(note_id, id DESC);
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'manual',
    note_count INTEGER NOT NULL,
    payload TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
    title, content, tags,
    content='notes', content_rowid='id',
    tokenize='unicode61'
);
CREATE TRIGGER IF NOT EXISTS notes_ai AFTER INSERT ON notes BEGIN
    INSERT INTO notes_fts(rowid, title, content, tags)
    VALUES (new.id, new.title, new.content, new.tags);
END;
CREATE TRIGGER IF NOT EXISTS notes_ad AFTER DELETE ON notes BEGIN
    INSERT INTO notes_fts(notes_fts, rowid, title, content, tags)
    VALUES ('delete', old.id, old.title, old.content, old.tags);
END;
CREATE TRIGGER IF NOT EXISTS notes_au AFTER UPDATE ON notes BEGIN
    INSERT INTO notes_fts(notes_fts, rowid, title, content, tags)
    VALUES ('delete', old.id, old.title, old.content, old.tags);
    INSERT INTO notes_fts(rowid, title, content, tags)
    VALUES (new.id, new.title, new.content, new.tags);
END;
"""


# ---------------------------------------------------------------------------
# Init + migrations
# ---------------------------------------------------------------------------
def _flag(conn: sqlite3.Connection, key: str) -> bool:
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row is not None


def _set_flag(conn: sqlite3.Connection, key: str, value: str = "1") -> None:
    conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (key, value))


def init_db() -> None:
    """Create the schema, migrate older databases and do one-off backfills."""
    conn = get_connection()
    try:
        conn.executescript(SCHEMA)

        # --- migrations for databases created by older versions -----------
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(notes)")}
        if "pinned" not in columns:
            conn.execute("ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0")
        if "deleted_at" not in columns:
            conn.execute("ALTER TABLE notes ADD COLUMN deleted_at TEXT")
        if "archived_at" not in columns:
            conn.execute("ALTER TABLE notes ADD COLUMN archived_at TEXT")

        # --- one-off backfills --------------------------------------------
        if not _flag(conn, "tags_backfilled"):
            conn.execute("DELETE FROM note_tags")
            for row in conn.execute("SELECT id, tags FROM notes").fetchall():
                clean = _normalize_tags(row["tags"])
                for tag in _split_tags(clean):
                    conn.execute(
                        "INSERT OR IGNORE INTO note_tags (note_id, tag) VALUES (?, ?)",
                        (row["id"], tag),
                    )
                if clean != (row["tags"] or ""):
                    conn.execute("UPDATE notes SET tags = ? WHERE id = ?", (clean, row["id"]))
            _set_flag(conn, "tags_backfilled")

        if not _flag(conn, "fts_built"):
            # External-content FTS tables keep no rows of their own, so the
            # rebuild command is the way to index notes that existed before.
            conn.execute("INSERT INTO notes_fts(notes_fts) VALUES ('rebuild')")
            _set_flag(conn, "fts_built")

        conn.commit()
    finally:
        conn.close()
    purge_expired_trash()
    maybe_auto_snapshot()


# ---------------------------------------------------------------------------
# Tag helpers
# ---------------------------------------------------------------------------
def _split_tags(value) -> list[str]:
    """Normalise any tag input into a clean, unique, lower-case list."""
    if isinstance(value, str):
        raw_items = value.split(TAG_SEPARATOR)
    else:
        raw_items = list(value or [])
    tags: list[str] = []
    for raw in raw_items:
        tag = " ".join(str(raw).strip().lower().split())[:MAX_TAG_LENGTH]
        if tag and tag not in tags:
            tags.append(tag)
    return tags[:20]


def _normalize_tags(value) -> str:
    return TAG_SEPARATOR.join(_split_tags(value))


def _sync_tags(conn: sqlite3.Connection, note_id: int, tags_value) -> str:
    """Rewrite the note_tags rows and the denormalised notes.tags column."""
    tags = _split_tags(tags_value)
    conn.execute("DELETE FROM note_tags WHERE note_id = ?", (note_id,))
    conn.executemany(
        "INSERT OR IGNORE INTO note_tags (note_id, tag) VALUES (?, ?)",
        [(note_id, tag) for tag in tags],
    )
    joined = TAG_SEPARATOR.join(tags)
    conn.execute("UPDATE notes SET tags = ? WHERE id = ?", (joined, note_id))
    return joined


def list_tags() -> list[dict]:
    """All tags in active notes with their usage count, most used first."""
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT nt.tag AS tag, COUNT(*) AS count
            FROM note_tags nt
            JOIN notes n ON n.id = nt.note_id
            WHERE n.deleted_at IS NULL
            GROUP BY nt.tag
            ORDER BY count DESC, nt.tag ASC
            """
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def _rewrite_tag(conn: sqlite3.Connection, old: str, new: str | None) -> int:
    """Replace `old` with `new` (or drop it when new is None) everywhere."""
    old = _split_tags(old)[0] if _split_tags(old) else ""
    if not old:
        return 0
    note_ids = [
        r["note_id"]
        for r in conn.execute("SELECT note_id FROM note_tags WHERE tag = ?", (old,)).fetchall()
    ]
    for note_id in note_ids:
        current = [t for t in _split_tags(
            conn.execute("SELECT tags FROM notes WHERE id = ?", (note_id,)).fetchone()["tags"]
        ) if t != old]
        if new:
            current.append(new)
        _sync_tags(conn, note_id, current)
    changed = conn.total_changes
    return len(note_ids) if changed else 0


def rename_tag(old: str, new: str) -> int:
    """Rename a tag in every note. Returns how many notes were touched."""
    new_clean = _split_tags(new)
    if not new_clean:
        return 0
    conn = get_connection()
    try:
        touched = _rewrite_tag(conn, old, new_clean[0])
        conn.commit()
        return touched
    finally:
        conn.close()


def merge_tags(target: str, sources: list[str]) -> int:
    """Merge several tags into one. Returns how many notes were touched."""
    target_clean = _split_tags(target)
    if not target_clean:
        return 0
    target_tag = target_clean[0]
    conn = get_connection()
    try:
        touched = 0
        for source in sources:
            source_clean = _split_tags(source)
            if not source_clean or source_clean[0] == target_tag:
                continue
            touched += _rewrite_tag(conn, source_clean[0], target_tag)
        conn.commit()
        return touched
    finally:
        conn.close()


def delete_tag(tag: str) -> int:
    """Remove a tag from every note (the notes themselves are kept)."""
    conn = get_connection()
    try:
        touched = _rewrite_tag(conn, tag, None)
        conn.commit()
        return touched
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Notes: CRUD
# ---------------------------------------------------------------------------
def create_note(title: str, content: str, tags_value, pinned: bool = False) -> dict:
    now = _now()
    conn = get_connection()
    try:
        cur = conn.execute(
            "INSERT INTO notes (title, content, tags, pinned, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (title, content, "", 1 if pinned else 0, now, now),
        )
        note_id = cur.lastrowid
        _sync_tags(conn, note_id, tags_value)
        conn.commit()
    finally:
        conn.close()
    return get_note(note_id)


def get_note(note_id: int) -> dict | None:
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def update_note(note_id: int, title: str, content: str, tags_value,
                pinned: bool | None = None) -> dict | None:
    """Update a note, keeping a snapshot of the previous content as history."""
    conn = get_connection()
    try:
        old = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
        if old is None:
            return None

        tags_str = _normalize_tags(tags_value)
        changed = (old["title"], old["content"], old["tags"]) != (title, content, tags_str)
        if changed:
            _snapshot(conn, old)

        conn.execute(
            "UPDATE notes SET title = ?, content = ?, tags = ?, updated_at = ? WHERE id = ?",
            (title, content, tags_str, _now(), note_id),
        )
        _sync_tags(conn, note_id, tags_str)
        if pinned is not None:
            conn.execute(
                "UPDATE notes SET pinned = ? WHERE id = ?", (1 if pinned else 0, note_id)
            )
        conn.commit()
    finally:
        conn.close()
    return get_note(note_id)


def set_pinned(note_id: int, pinned: bool) -> dict | None:
    conn = get_connection()
    try:
        cur = conn.execute(
            "UPDATE notes SET pinned = ? WHERE id = ?", (1 if pinned else 0, note_id)
        )
        conn.commit()
        if cur.rowcount == 0:
            return None
    finally:
        conn.close()
    return get_note(note_id)


def set_archived(note_id: int, archived: bool) -> dict | None:
    """Move a note in or out of the archive (it stays searchable by id)."""
    conn = get_connection()
    try:
        cur = conn.execute(
            "UPDATE notes SET archived_at = ? WHERE id = ?",
            (_now() if archived else None, note_id),
        )
        conn.commit()
        if cur.rowcount == 0:
            return None
    finally:
        conn.close()
    return get_note(note_id)


def duplicate_note(note_id: int) -> dict | None:
    """Copy a note, appending " (copy)" to its title."""
    original = get_note(note_id)
    if original is None:
        return None
    title = f"{original['title']} (copy)"[:200]
    return create_note(title, original["content"], original["tags"],
                       pinned=bool(original["pinned"]))


def random_note() -> dict | None:
    """A random active note — the "surprise me" button."""
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM notes WHERE deleted_at IS NULL AND archived_at IS NULL "
            "ORDER BY RANDOM() LIMIT 1"
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def similar_notes(note_id: int, limit: int = 5) -> list[dict]:
    """Notes that share tags with this one, most shared tags first."""
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT n.*, COUNT(*) AS shared
            FROM note_tags mine
            JOIN note_tags other ON other.tag = mine.tag AND other.note_id != mine.note_id
            JOIN notes n ON n.id = other.note_id
            WHERE mine.note_id = ? AND n.deleted_at IS NULL AND n.archived_at IS NULL
            GROUP BY n.id
            ORDER BY shared DESC, n.updated_at DESC
            LIMIT ?
            """,
            (note_id, limit),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def _wiki_titles(content: str) -> list[str]:
    """Unique [[link]] targets inside a note, in order of appearance.

    Code spans and fenced blocks are stripped first so that documentation like
    "write `[[Note]]`" does not create a link.
    """
    text = re.sub(r"```.*?```", " ", content or "", flags=re.DOTALL)
    text = re.sub(r"`[^`\n]*`", " ", text)
    seen: list[str] = []
    for match in WIKI_LINK_RE.finditer(text):
        title = match.group(1).strip()
        if title and title.lower() not in [s.lower() for s in seen]:
            seen.append(title)
    return seen


def note_links(note_id: int) -> dict:
    """Outgoing [[wiki links]] and the notes that link back to this one."""
    note = get_note(note_id)
    if note is None:
        return {"outgoing": [], "backlinks": [], "missing": []}

    conn = get_connection()
    try:
        by_title = {
            row["title"].lower(): dict(row)
            for row in conn.execute(
                "SELECT id, title, archived_at FROM notes WHERE deleted_at IS NULL"
            ).fetchall()
        }
        outgoing: list[dict] = []
        missing: list[str] = []
        for title in _wiki_titles(note["content"]):
            found = by_title.get(title.lower())
            if found:
                outgoing.append({
                    "id": found["id"], "title": found["title"],
                    "archived": bool(found["archived_at"]),
                })
            else:
                missing.append(title)

        needle = f"%[[{note['title'].lower()}]]%"
        backlinks = []
        for row in conn.execute(
            "SELECT id, title FROM notes WHERE deleted_at IS NULL AND id != ? "
            "AND lower(content) LIKE ? ORDER BY updated_at DESC LIMIT 50",
            (note_id, needle),
        ).fetchall():
            backlinks.append({"id": row["id"], "title": row["title"]})
    finally:
        conn.close()
    return {"outgoing": outgoing, "backlinks": backlinks, "missing": missing}


def stats() -> dict:
    """Counts and averages used by the statistics panel."""
    conn = get_connection()
    try:
        notes = conn.execute(
            "SELECT title, content, created_at, updated_at, length(content) AS chars "
            "FROM notes WHERE deleted_at IS NULL AND archived_at IS NULL"
        ).fetchall()
        trashed = conn.execute(
            "SELECT COUNT(*) AS c FROM notes WHERE deleted_at IS NOT NULL"
        ).fetchone()["c"]
        archived = conn.execute(
            "SELECT COUNT(*) AS c FROM notes WHERE archived_at IS NOT NULL "
            "AND deleted_at IS NULL"
        ).fetchone()["c"]
        versions = conn.execute("SELECT COUNT(*) AS c FROM note_versions").fetchone()["c"]
        tags = conn.execute(
            """
            SELECT nt.tag AS tag, COUNT(*) AS count
            FROM note_tags nt JOIN notes n ON n.id = nt.note_id
            WHERE n.deleted_at IS NULL AND n.archived_at IS NULL
            GROUP BY nt.tag ORDER BY count DESC, nt.tag ASC
            """
        ).fetchall()
        pinned = conn.execute(
            "SELECT COUNT(*) AS c FROM notes WHERE pinned = 1 AND deleted_at IS NULL "
            "AND archived_at IS NULL"
        ).fetchone()["c"]
    finally:
        conn.close()

    words = 0
    for row in notes:
        words += len((row["content"] or "").split())
    dates = [row["created_at"] for row in notes if row["created_at"]]
    return {
        "notes": len(notes),
        "pinned": pinned,
        "archived": archived,
        "trashed": trashed,
        "versions": versions,
        "tags": len(tags),
        "words": words,
        "characters": sum(row["chars"] or 0 for row in notes),
        "average_words": round(words / len(notes)) if notes else 0,
        "longest": max(({"title": r["title"], "words": len((r["content"] or "").split())}
                        for r in notes), key=lambda r: r["words"], default=None),
        "newest": max(notes, key=lambda r: r["created_at"])["title"] if notes else None,
        "oldest": min(notes, key=lambda r: r["created_at"])["title"] if notes else None,
        "since": min(dates) if dates else None,
        "top_tags": [dict(r) for r in tags[:8]],
    }



# ---------------------------------------------------------------------------
# Snapshots (whole-notebook safety copies, stored inside notes.db)
# ---------------------------------------------------------------------------
def create_snapshot(kind: str = "manual") -> dict:
    """Store a full copy of the active notes as JSON inside the database."""
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT title, content, tags, pinned, created_at, updated_at, archived_at "
            "FROM notes WHERE deleted_at IS NULL ORDER BY id"
        ).fetchall()
        payload = json.dumps([dict(r) for r in rows], ensure_ascii=False)
        now = _now()
        cur = conn.execute(
            "INSERT INTO snapshots (created_at, kind, note_count, payload) "
            "VALUES (?, ?, ?, ?)",
            (now, kind, len(rows), payload),
        )
        # keep the newest N automatic copies (manual ones are never pruned here)
        conn.execute(
            "DELETE FROM snapshots WHERE kind = 'auto' AND id NOT IN "
            "(SELECT id FROM snapshots WHERE kind = 'auto' ORDER BY id DESC LIMIT ?)",
            (SNAPSHOT_KEEP,),
        )
        conn.commit()
        return {"id": cur.lastrowid, "created_at": now, "kind": kind,
                "note_count": len(rows), "bytes": len(payload.encode("utf-8"))}
    finally:
        conn.close()


def list_snapshots() -> list[dict]:
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT id, created_at, kind, note_count, length(payload) AS bytes "
            "FROM snapshots ORDER BY id DESC"
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get_snapshot(snapshot_id: int) -> dict | None:
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM snapshots WHERE id = ?", (snapshot_id,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def restore_snapshot(snapshot_id: int) -> int | None:
    """Replace every note with the contents of a snapshot (trash is emptied)."""
    snapshot = get_snapshot(snapshot_id)
    if snapshot is None:
        return None
    notes = json.loads(snapshot["payload"])
    conn = get_connection()
    try:
        conn.execute("DELETE FROM notes")
        for note in notes:
            cur = conn.execute(
                "INSERT INTO notes (title, content, tags, pinned, created_at, updated_at, "
                "deleted_at, archived_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)",
                (
                    note.get("title") or "Untitled",
                    note.get("content") or "",
                    _normalize_tags(note.get("tags") or ""),
                    1 if note.get("pinned") else 0,
                    note.get("created_at") or _now(),
                    note.get("updated_at") or _now(),
                    note.get("archived_at"),
                ),
            )
            _sync_tags(conn, cur.lastrowid, note.get("tags") or "")
        conn.execute("INSERT INTO notes_fts(notes_fts) VALUES ('rebuild')")
        conn.commit()
    finally:
        conn.close()
    return len(notes)


def delete_snapshot(snapshot_id: int, only_auto: bool = False) -> bool:
    conn = get_connection()
    try:
        sql = "DELETE FROM snapshots WHERE id = ?"
        if only_auto:
            sql += " AND kind = 'auto'"
        cur = conn.execute(sql, (snapshot_id,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def maybe_auto_snapshot() -> dict | None:
    """Take a daily snapshot, but only when notes exist and the last is old."""
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT created_at FROM snapshots WHERE kind = 'auto' ORDER BY id DESC LIMIT 1"
        ).fetchone()
        count = conn.execute(
            "SELECT COUNT(*) AS c FROM notes WHERE deleted_at IS NULL"
        ).fetchone()["c"]
    finally:
        conn.close()
    if not count:
        return None
    if row is not None:
        try:
            last = datetime.fromisoformat(row["created_at"])
        except ValueError:
            last = None
        if last and (datetime.now() - last) < timedelta(hours=AUTO_SNAPSHOT_HOURS):
            return None
    return create_snapshot("auto")


# ---------------------------------------------------------------------------
# Tasks (checkbox lines collected from every note)
# ---------------------------------------------------------------------------
def all_tasks(include_done: bool = True, limit: int = 800) -> list[dict]:
    """Every `- [ ]` / `- [x]` line in the active notes, newest notes first."""
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT id, title, content, tags, updated_at FROM notes "
            "WHERE deleted_at IS NULL ORDER BY updated_at DESC"
        ).fetchall()
    finally:
        conn.close()

    tasks: list[dict] = []
    for row in rows:
        for index, line in enumerate((row["content"] or "").split("\n")):
            match = TASK_RE.match(line)
            if not match:
                continue
            done = match.group(2).lower() == "x"
            text = match.group(4).strip()
            if not text or (done and not include_done):
                continue
            tasks.append({
                "note_id": row["id"],
                "note_title": row["title"],
                "line": index,
                "text": text,
                "done": done,
                "tags": _split_tags(row["tags"]),
            })
            if len(tasks) >= limit:
                return tasks
    return tasks


def toggle_task(note_id: int, line_index: int, done: bool) -> dict | None:
    """Tick or untick a task inside its note (the note stays the source of truth)."""
    note = get_note(note_id)
    if note is None:
        return None
    lines = (note["content"] or "").split("\n")
    if not 0 <= line_index < len(lines):
        return None
    match = TASK_RE.match(lines[line_index])
    if not match:
        return None
    mark = "x" if done else " "
    spacing = match.group(3) or ""
    lines[line_index] = f"{match.group(1)}[{mark}]{spacing}{match.group(4)}"
    updated = update_note(note_id, note["title"], "\n".join(lines), note["tags"])
    return {"note": updated, "line": line_index, "done": done}


# ---------------------------------------------------------------------------
# Wiki-link graph
# ---------------------------------------------------------------------------
def graph() -> dict:
    """Nodes = active notes, edges = [[wiki links]] between them."""
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT id, title, content, tags, pinned, archived_at FROM notes "
            "WHERE deleted_at IS NULL ORDER BY id"
        ).fetchall()
    finally:
        conn.close()

    by_title = {row["title"].lower(): row["id"] for row in rows}
    nodes = []
    edges = []
    for row in rows:
        nodes.append({
            "id": row["id"],
            "title": row["title"],
            "pinned": bool(row["pinned"]),
            "archived": bool(row["archived_at"]),
            "tags": _split_tags(row["tags"]),
            "degree": 0,
        })
        for target in _wiki_titles(row["content"]):
            other = by_title.get(target.lower())
            if other and other != row["id"]:
                edges.append({"source": row["id"], "target": other})

    degree: dict[int, int] = defaultdict(int)
    for edge in edges:
        degree[edge["source"]] += 1
        degree[edge["target"]] += 1
    for node in nodes:
        node["degree"] = degree.get(node["id"], 0)
    return {"nodes": nodes, "edges": edges}


# ---------------------------------------------------------------------------
# Word-similarity related notes + near duplicates
# ---------------------------------------------------------------------------
def _word_set(text: str) -> set[str]:
    return {w for w in WORD_RE.findall((text or "").lower()) if w not in STOPWORDS}


def related_notes(note_id: int, limit: int = 5) -> list[dict]:
    """Notes whose wording overlaps this one (tags are not required)."""
    note = get_note(note_id)
    if note is None:
        return []
    base = _word_set(f"{note['title']} {note['content']}")
    if not base:
        return []
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT id, title, content, tags, pinned, created_at, updated_at, "
            "deleted_at, archived_at FROM notes WHERE id != ? AND deleted_at IS NULL",
            (note_id,),
        ).fetchall()
    finally:
        conn.close()

    scored = []
    for row in rows:
        words = _word_set(f"{row['title']} {row['content']}")
        if not words:
            continue
        score = len(base & words) / math.sqrt(len(base) * len(words))
        if score > 0.06:
            item = dict(row)
            item["score"] = round(score, 3)
            scored.append(item)
    scored.sort(key=lambda r: (-r["score"], r["updated_at"]))
    return scored[:limit]


def _norm_text(value: str) -> str:
    return re.sub(r"[^\w]+", " ", (value or "").lower()).strip()


def duplicate_pairs(threshold: float = 0.88, limit: int = 20) -> list[dict]:
    """Pairs of notes with near-identical titles or the same opening text."""
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT id, title, content, updated_at FROM notes WHERE deleted_at IS NULL"
        ).fetchall()
    finally:
        conn.close()

    pairs: list[dict] = []
    items = [dict(r) for r in rows]
    for i, a in enumerate(items):
        for b in items[i + 1:]:
            ta, tb = _norm_text(a["title"]), _norm_text(b["title"])
            if not ta or not tb:
                continue
            ratio = difflib.SequenceMatcher(None, ta, tb).ratio()
            same_body = (
                _norm_text(a["content"])[:280] != ""
                and _norm_text(a["content"])[:280] == _norm_text(b["content"])[:280]
            )
            if ratio >= threshold or same_body:
                pairs.append({
                    "a": {"id": a["id"], "title": a["title"]},
                    "b": {"id": b["id"], "title": b["title"]},
                    "similarity": round(ratio, 3),
                    "same_body": same_body,
                })
                if len(pairs) >= limit:
                    return pairs
    return pairs


# ---------------------------------------------------------------------------
# Activity (per-day counters for the heat map)
# ---------------------------------------------------------------------------
def activity(days: int = 182) -> list[dict]:
    """How many notes were created / edited per day."""
    since = (datetime.now() - timedelta(days=days)).date().isoformat()
    conn = get_connection()
    try:
        created = conn.execute(
            "SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS c FROM notes "
            "WHERE deleted_at IS NULL AND created_at >= ? GROUP BY day",
            (since,),
        ).fetchall()
        updated = conn.execute(
            "SELECT substr(updated_at, 1, 10) AS day, COUNT(*) AS c FROM notes "
            "WHERE deleted_at IS NULL AND updated_at >= ? GROUP BY day",
            (since,),
        ).fetchall()
    finally:
        conn.close()

    data: dict[str, dict] = defaultdict(lambda: {"created": 0, "updated": 0})
    for row in created:
        data[row["day"]]["created"] = row["c"]
    for row in updated:
        data[row["day"]]["updated"] = row["c"]
    return [{"date": day, **values} for day, values in sorted(data.items())]


# ---------------------------------------------------------------------------
# Broken wiki links ([[target]] without a note of that title)
# ---------------------------------------------------------------------------
def broken_links(limit: int = 200) -> list[dict]:
    """Every [[wiki link]] that points at a note which does not exist."""
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT id, title, content FROM notes WHERE deleted_at IS NULL"
        ).fetchall()
    finally:
        conn.close()

    titles = {row["title"].strip().lower() for row in rows}
    found: list[dict] = []
    for row in rows:
        for match in WIKI_LINK_RE.finditer(row["content"] or ""):
            target = match.group(1).split("|")[0].strip()
            if not target or target.lower() in titles:
                continue
            found.append(
                {
                    "note_id": row["id"],
                    "note_title": row["title"],
                    "target": target,
                    "line": (row["content"] or "")[: match.start()].count("\n") + 1,
                }
            )
            if len(found) >= limit:
                return found
    return found


# ---------------------------------------------------------------------------
# UI state — the first-run tour ("0" = show it, "1" = never again)
# ---------------------------------------------------------------------------
TUTORIAL_KEY = "tutorial_seen"


def get_ui_state() -> dict:
    """What the interface needs to know before the very first paint."""
    conn = get_connection()
    try:
        row = conn.execute("SELECT value FROM meta WHERE key = ?", (TUTORIAL_KEY,)).fetchone()
    finally:
        conn.close()
    raw = (row["value"] if row else "0") or "0"
    try:
        state = int(raw)
    except (TypeError, ValueError):
        state = 1 if raw.strip() else 0
    state = 1 if state else 0
    return {"tutorial": state, "show_tutorial": state == 0}


def set_ui_state(tutorial: int) -> dict:
    """Store the tour flag: 0 = show on the next launch, 1 = done, never again."""
    value = "1" if int(tutorial) else "0"
    conn = get_connection()
    try:
        conn.execute(
            "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (TUTORIAL_KEY, value)
        )
        conn.commit()
    finally:
        conn.close()
    return get_ui_state()


# ---------------------------------------------------------------------------
# Typo tolerance
# ---------------------------------------------------------------------------
def suggest(query: str) -> str | None:
    """Suggest a corrected query when words are probably misspelled."""
    words = [w for w in re.split(r"\s+", (query or "").strip()) if w]
    if not words:
        return None
    conn = get_connection()
    try:
        rows = conn.execute("SELECT title, content FROM notes WHERE deleted_at IS NULL").fetchall()
    finally:
        conn.close()

    vocab: set[str] = set()
    for row in rows:
        vocab.update(w.lower() for w in WORD_RE.findall(row["title"] or ""))
        vocab.update(w.lower() for w in WORD_RE.findall((row["content"] or "")[:4000]))
    if not vocab:
        return None

    changed = False
    fixed: list[str] = []
    for word in words:
        low = word.lower()
        if len(low) < 4 or low in vocab:
            fixed.append(word)
            continue
        match = difflib.get_close_matches(low, vocab, n=1, cutoff=0.75)
        if match:
            fixed.append(match[0])
            changed = True
        else:
            fixed.append(word)
    return " ".join(fixed) if changed else None


def _where(trashed: bool | None, tag: str | None, pinned: bool | None,
           archived: bool | None = False, before: str | None = None,
           after: str | None = None) -> tuple[str, list]:
    """Build the WHERE clause shared by listing and searching."""
    clauses: list[str] = []
    params: list = []
    if trashed is True:
        clauses.append("n.deleted_at IS NOT NULL")
    elif trashed is False:
        clauses.append("n.deleted_at IS NULL")
        # Archived notes are hidden from the normal list, but never from the
        # trash: deleting an archived note must still work.
        if archived is True:
            clauses.append("n.archived_at IS NOT NULL")
        elif archived is False:
            clauses.append("n.archived_at IS NULL")
    if pinned is not None:
        clauses.append("n.pinned = ?")
        params.append(1 if pinned else 0)
    if tag:
        clauses.append("EXISTS (SELECT 1 FROM note_tags nt WHERE nt.note_id = n.id AND nt.tag = ?)")
        params.append(_split_tags(tag)[0])
    if before:
        clauses.append("n.updated_at < ?")
        params.append(before)
    if after:
        clauses.append("n.updated_at >= ?")
        params.append(after)
    return (" WHERE " + " AND ".join(clauses)) if clauses else "", params


def list_notes(sort: str = "updated", tag: str | None = None,
               pinned: bool | None = None, trashed: bool = False,
               archived: bool | None = False, before: str | None = None,
               after: str | None = None) -> list[dict]:
    """List notes, pinned ones first. `trashed=True` lists the trash instead.

    `archived=True` lists only archived notes, `archived=None` lists both.
    """
    order = SORT_OPTIONS.get(sort, SORT_OPTIONS["updated"])
    if trashed:
        order = "n.deleted_at DESC, n.id DESC" if sort == "updated" else order
    where, params = _where(trashed, tag, pinned, archived, before, after)
    conn = get_connection()
    try:
        rows = conn.execute(
            f"SELECT n.* FROM notes n{where} ORDER BY {order}", params
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Trash (soft delete + undo)
# ---------------------------------------------------------------------------
def delete_note(note_id: int, hard: bool = False, only_trashed: bool = False) -> bool:
    """Soft delete by default (moves the note to the trash).

    hard=True removes the row for good; only_trashed=True refuses to touch a
    note that is not already in the trash (used by the trash endpoints).
    """
    conn = get_connection()
    try:
        row = conn.execute("SELECT id, deleted_at FROM notes WHERE id = ?", (note_id,)).fetchone()
        if row is None or (only_trashed and row["deleted_at"] is None):
            return False
        if hard:
            conn.execute("DELETE FROM notes WHERE id = ?", (note_id,))
        elif row["deleted_at"] is None:
            conn.execute("UPDATE notes SET deleted_at = ? WHERE id = ?", (_now(), note_id))
        conn.commit()
        return True
    finally:
        conn.close()


def restore_note(note_id: int) -> dict | None:
    conn = get_connection()
    try:
        cur = conn.execute(
            "UPDATE notes SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL",
            (note_id,),
        )
        conn.commit()
        if cur.rowcount == 0:
            return None
    finally:
        conn.close()
    return get_note(note_id)


def empty_trash() -> int:
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM notes WHERE deleted_at IS NOT NULL")
        conn.commit()
        return cur.rowcount
    finally:
        conn.close()


def purge_expired_trash(days: int = TRASH_TTL_DAYS) -> int:
    cutoff = (datetime.now() - timedelta(days=days)).isoformat(timespec="seconds")
    conn = get_connection()
    try:
        cur = conn.execute(
            "DELETE FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?", (cutoff,)
        )
        conn.commit()
        return cur.rowcount
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Search
# ---------------------------------------------------------------------------
def _fts_match(query: str) -> str:
    """Free text -> forgiving FTS5 query: every word becomes a prefix term."""
    words = [w.strip('"*') for w in query.split() if w.strip('"*')]
    return " AND ".join(f'"{w}"*' for w in words)


def _like_snippet(text: str, terms: list[str], radius: int = 45) -> str:
    lower = text.lower()
    positions = [lower.find(t.lower()) for t in terms if t]
    positions = [p for p in positions if p >= 0]
    if not positions:
        return text[: 2 * radius].strip()
    pos = min(positions)
    start = max(0, pos - radius)
    end = min(len(text), pos + radius)
    chunk = text[start:end]
    for term in sorted(set(terms), key=len, reverse=True):
        if not term:
            continue
        idx = chunk.lower().find(term.lower())
        if idx >= 0:
            chunk = (
                chunk[:idx] + SNIPPET_OPEN + chunk[idx: idx + len(term)]
                + SNIPPET_CLOSE + chunk[idx + len(term):]
            )
    return ("…" if start else "") + chunk + ("…" if end < len(text) else "")


def search_notes(query: str, tag: str | None = None, pinned: bool | None = None,
                 trashed: bool = False, archived: bool | None = False,
                 before: str | None = None, after: str | None = None) -> list[dict]:
    """Search active notes; returns results with a highlighted snippet.

    The snippet marks matching words with « » so the frontend can turn them
    into <mark> tags after escaping the text.
    """
    query = query.strip()
    if not query:
        return list_notes(tag=tag, pinned=pinned, trashed=trashed,
                          archived=archived, before=before, after=after)

    where, params = _where(trashed, tag, pinned, archived, before, after)
    conn = get_connection()
    try:
        try:
            rows = conn.execute(
                f"""
                SELECT n.*,
                       snippet(notes_fts, -1, ?, ?, '…', 14) AS snippet,
                       bm25(notes_fts) AS rank
                FROM notes_fts
                JOIN notes n ON n.id = notes_fts.rowid
                {where + (' AND ' if where else ' WHERE ')}notes_fts MATCH ?
                ORDER BY n.pinned DESC, rank, n.updated_at DESC
                """,
                [SNIPPET_OPEN, SNIPPET_CLOSE, *params, _fts_match(query)],
            ).fetchall()
            return [dict(r) for r in rows]
        except sqlite3.OperationalError:
            # No FTS5 module or an odd query: fall back to LIKE with our own
            # snippet builder so the response shape stays the same.
            like = f"%{query}%"
            extra = " AND " if where else " WHERE "
            rows = conn.execute(
                f"SELECT n.* FROM notes n{where}{extra}"
                "(n.title LIKE ? OR n.content LIKE ? OR n.tags LIKE ?) "
                "ORDER BY n.pinned DESC, n.updated_at DESC",
                [*params, like, like, like],
            ).fetchall()
            terms = query.split()
            results = []
            for row in rows:
                item = dict(row)
                item["snippet"] = _like_snippet(item["content"] or item["title"], terms)
                results.append(item)
            return results
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Version history
# ---------------------------------------------------------------------------
def _snapshot(conn: sqlite3.Connection, row: sqlite3.Row) -> None:
    conn.execute(
        "INSERT INTO note_versions (note_id, title, content, tags, saved_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (row["id"], row["title"], row["content"], row["tags"], _now()),
    )
    conn.execute(
        "DELETE FROM note_versions WHERE note_id = ? AND id NOT IN "
        "(SELECT id FROM note_versions WHERE note_id = ? ORDER BY id DESC LIMIT ?)",
        (row["id"], row["id"], MAX_VERSIONS),
    )


def list_versions(note_id: int) -> list[dict]:
    """History for a note, newest first (without the full content)."""
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT id, note_id, title, tags, saved_at, length(content) AS chars "
            "FROM note_versions WHERE note_id = ? ORDER BY id DESC",
            (note_id,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get_version(note_id: int, version_id: int) -> dict | None:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM note_versions WHERE note_id = ? AND id = ?",
            (note_id, version_id),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def restore_version(note_id: int, version_id: int) -> dict | None:
    """Roll a note back to an old snapshot (the current text is saved first)."""
    conn = get_connection()
    try:
        note = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
        version = conn.execute(
            "SELECT * FROM note_versions WHERE note_id = ? AND id = ?",
            (note_id, version_id),
        ).fetchone()
        if note is None or version is None:
            return None
        _snapshot(conn, note)
        conn.execute(
            "UPDATE notes SET title = ?, content = ?, tags = ?, updated_at = ? WHERE id = ?",
            (version["title"], version["content"], version["tags"], _now(), note_id),
        )
        _sync_tags(conn, note_id, version["tags"])
        conn.commit()
    finally:
        conn.close()
    return get_note(note_id)
