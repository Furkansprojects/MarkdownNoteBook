"""Markdown Notebook - FastAPI backend.

Run with:  python main.py          (or: uvicorn main:app --reload)
Then open: http://127.0.0.1:8000

Route map
---------
GET    /                            single page app
GET    /health                      health check
GET    /notes                       list notes   (?q= &tag= &pinned= &sort= &archived=)
POST   /notes                       create a note (201)
GET    /notes/random                a random active note
GET    /notes/{id}                  read one note
POST   /notes/{id}/duplicate        copy a note
POST   /notes/{id}/archive          archive / unarchive   body: {"archived": true}
GET    /notes/{id}/similar          notes sharing tags
GET    /notes/{id}/links            [[wiki links]] + backlinks
GET    /stats                       counts for the statistics panel
GET    /graph                       wiki-link graph (nodes + edges)
GET    /links/broken                [[wiki links]] whose note does not exist
GET    /tasks                       checkbox lines across all notes
POST   /tasks/toggle                tick / untick a task in its note
GET    /notes/{id}/related          notes with overlapping wording
GET    /duplicates                  near-duplicate notes
GET    /activity                    per-day note counts (heat map)
GET    /suggest                     "did you mean …" for a misspelled query
GET    /ui/state                    first-run flags (tutorial 0/1)
PUT    /ui/tutorial                 remember the tour: body {"state": 0|1}
GET    /snapshots                   automatic / manual safety copies
POST   /snapshots                   take a snapshot now
POST   /snapshots/{id}/restore      restore a snapshot
GET    /export.zip                  one .md file per note inside a zip
POST   /import/zip                  import a zip of .md files
PUT    /notes/{id}                  update a note (partial updates allowed)
DELETE /notes/{id}                  move to trash            (?hard=true -> delete for good)
POST   /notes/{id}/pin              pin / unpin          body: {"pinned": true}
GET    /notes/{id}/versions         version history
POST   /notes/{id}/versions/{vid}/restore   roll back to a snapshot
GET    /trash                       trashed notes
POST   /trash/{id}/restore          undo a delete
DELETE /trash/{id}                  remove one note from the trash for good
DELETE /trash                       empty the trash
GET    /tags                        tags with usage counts
PUT    /tags/{tag}                  rename a tag
POST   /tags/{tag}/merge            merge other tags into this one
DELETE /tags/{tag}                  remove a tag from every note
POST   /bulk                        bulk delete / restore / pin / purge / tag
GET    /export.md                   all notes as one Markdown document
GET    /export.json                 full JSON backup
POST   /import                      import notes (JSON payload)
"""

from __future__ import annotations

import io
import json
import os
import re
import secrets
import zipfile
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse, Response as RawResponse
from fastapi.staticfiles import StaticFiles

import database
from models import (
    TokenIn,  # noqa: F401 - used by /login
    ArchiveIn,
    BulkIn,
    TaskToggleIn,
    ImportIn,
    ImportOut,
    NoteIn,
    NoteOut,
    NoteUpdate,
    PinIn,
    TagDeleteIn,
    TagOut,
    TagRenameIn,
    TutorialStateIn,
    VersionFullOut,
    VersionOut,
)

BASE_DIR = Path(__file__).resolve().parent
# Optional shared secret. Empty (the default) keeps the local-only behaviour.
# Set NOTEBOOK_TOKEN=... to require it for every API call.
ACCESS_TOKEN = os.environ.get("NOTEBOOK_TOKEN", "").strip()
TOKEN_COOKIE = "mn_token"
TOKEN_FREE_PATHS = {"/", "/health", "/login", "/auth/state", "/docs", "/openapi.json", "/redoc"}
# NOTEBOOK_STATIC is optional and only used by the frozen desktop build, where
# the frontend may sit outside the folder that holds the Python modules.
STATIC_DIR = Path(os.environ.get("NOTEBOOK_STATIC") or BASE_DIR / "static")
SORT_OPTIONS = {"updated", "created", "title"}

# Markdown export uses a separator line that never occurs in normal text.
EXPORT_SEPARATOR = "\n\n---\n\n"


@asynccontextmanager
async def lifespan(_: FastAPI):
    database.init_db()
    yield


app = FastAPI(
    title="Markdown Notebook",
    description="A small notes API with Markdown-friendly storage.",
    version="2.6.0",
    lifespan=lifespan,
)


# ---------------------------------------------------------------------------
# Optional access token (NOTEBOOK_TOKEN)
# ---------------------------------------------------------------------------


@app.middleware("http")
async def require_token(request: Request, call_next):
    """Answer 401 for API calls unless the token cookie or header matches.

    The UI itself and the static files stay reachable so the browser can show
    the token prompt; nothing that touches notes is open without the token.
    """
    if not ACCESS_TOKEN:
        return await call_next(request)
    path = request.url.path
    if path in TOKEN_FREE_PATHS or path.startswith("/static"):
        return await call_next(request)
    supplied = (
        request.headers.get("x-notebook-token")
        or request.cookies.get(TOKEN_COOKIE)
        or request.query_params.get("token")
        or ""
    )
    if supplied and secrets.compare_digest(supplied, ACCESS_TOKEN):
        return await call_next(request)
    return JSONResponse({"detail": "Access token required"}, status_code=401)


@app.get("/auth/state", tags=["auth"])
def auth_state():
    """Lets the UI ask whether a token is needed at all."""
    return {"token_required": bool(ACCESS_TOKEN)}


@app.post("/login", tags=["auth"])
def login(payload: TokenIn, response: Response):
    if not ACCESS_TOKEN:
        return {"ok": True, "token_required": False}
    if not secrets.compare_digest(payload.token or "", ACCESS_TOKEN):
        raise HTTPException(status_code=401, detail="Wrong token")
    response.set_cookie(
        TOKEN_COOKIE,
        ACCESS_TOKEN,
        httponly=True,
        samesite="lax",
        max_age=60 * 60 * 24 * 30,
    )
    return {"ok": True, "token_required": True}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _check_sort(sort: str) -> str:
    if sort not in SORT_OPTIONS:
        raise HTTPException(
            status_code=422,
            detail=f"sort must be one of: {', '.join(sorted(SORT_OPTIONS))}",
        )
    return sort


def _clean_tag(tag: str) -> str:
    cleaned = database._split_tags(tag)
    if not cleaned:
        raise HTTPException(status_code=422, detail="Tag cannot be empty")
    return cleaned[0]


SEARCH_FILTER_RE = re.compile(
    r"\b(tag|pinned|archived|before|after):(?P<value>\"[^\"]*\"|\S+)", re.IGNORECASE
)
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def parse_search(q: str | None) -> dict:
    """Split a search box string into free text and structured filters.

    Supports `tag:plan`, `pinned:true`, `archived:true`, `before:2026-01-31`
    and `after:2026-01-01`; everything else stays plain search text.
    """
    raw = (q or "").strip()
    filters: dict = {}
    if not raw:
        return {"text": "", "filters": filters}

    def take(match: re.Match) -> str:
        key = match.group(1).lower()
        value = match.group("value").strip('"').strip()
        if key in ("pinned", "archived"):
            filters[key] = value.lower() in ("1", "true", "yes", "on")
        elif key in ("before", "after"):
            if not DATE_RE.match(value):
                raise HTTPException(
                    status_code=422, detail=f"{key}: expects a YYYY-MM-DD date"
                )
            filters[key] = value
        else:
            cleaned = database._split_tags(value)
            if not cleaned:
                raise HTTPException(status_code=422, detail="tag: cannot be empty")
            filters[key] = cleaned[0]
        return " "

    text = SEARCH_FILTER_RE.sub(take, raw)
    text = re.sub(r"\s+", " ", text).strip()
    return {"text": text, "filters": filters}


def _not_found(note_id: int) -> HTTPException:
    return HTTPException(status_code=404, detail=f"Note {note_id} not found")


def slugify(value: str, fallback: str = "notes") -> str:
    """Turn a title into a safe file name (keeps unicode word characters)."""
    value = re.sub(r"[^\w\s.-]", "", value, flags=re.UNICODE).strip().strip(".")
    value = re.sub(r"[\s_]+", "-", value)
    value = re.sub(r"-{2,}", "-", value)
    return (value or fallback)[:80]


# ---------------------------------------------------------------------------
# Meta
# ---------------------------------------------------------------------------
@app.get("/health", tags=["meta"])
def health():
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Notes
# ---------------------------------------------------------------------------
@app.post("/notes", response_model=NoteOut, status_code=201, tags=["notes"])
def create_note(note: NoteIn):
    """Create a new note and return it."""
    return database.create_note(note.title, note.content, note.tags, pinned=note.pinned)


@app.get("/notes", response_model=list[NoteOut], tags=["notes"])
def list_notes(
    response: Response,
    q: str | None = Query(default=None, max_length=200),
    tag: str | None = Query(default=None, max_length=60),
    pinned: bool | None = Query(default=None),
    sort: str = Query(default="updated"),
    trashed: bool = Query(default=False),
    archived: bool | None = Query(default=False),
):
    """List notes (pinned first). With `q`, search and return highlights.

    `q` also understands `tag:`, `pinned:`, `archived:`, `before:` and
    `after:` filters, e.g. `meeting tag:work before:2026-06-01`.
    """
    _check_sort(sort)
    parsed = parse_search(q)
    filters = parsed["filters"]
    clean_tag = database._split_tags(tag)[0] if tag else filters.get("tag")
    pinned_value = pinned if pinned is not None else filters.get("pinned")
    archived_value = filters.get("archived", archived)
    before, after = filters.get("before"), filters.get("after")
    text = parsed["text"]
    if text:
        found = database.search_notes(
            text, tag=clean_tag, pinned=pinned_value, trashed=trashed,
            archived=archived_value, before=before, after=after,
        )
        if not found:
            # Typo tolerance: "toplanti" -> "toplantı", then search again and
            # tell the client what we assumed.
            fixed = database.suggest(text)
            if fixed and fixed.lower() != text.lower():
                found = database.search_notes(
                    fixed, tag=clean_tag, pinned=pinned_value, trashed=trashed,
                    archived=archived_value, before=before, after=after,
                )
                if found:
                    response.headers["X-Search-Suggestion"] = fixed
        return found
    return database.list_notes(
        sort=sort, tag=clean_tag, pinned=pinned_value, trashed=trashed,
        archived=archived_value, before=before, after=after,
    )


@app.get("/notes/random", response_model=NoteOut, tags=["notes"])
def random_note():
    """Return one random active note (404 when the notebook is empty)."""
    note = database.random_note()
    if note is None:
        raise HTTPException(status_code=404, detail="No notes yet")
    return note


@app.get("/notes/{note_id}", response_model=NoteOut, tags=["notes"])
def read_note(note_id: int):
    note = database.get_note(note_id)
    if note is None:
        raise _not_found(note_id)
    return note


@app.put("/notes/{note_id}", response_model=NoteOut, tags=["notes"])
def edit_note(note_id: int, note: NoteUpdate):
    """Update a note. Omitted fields keep their current value.

    When the body carries `base_updated_at` the write is rejected with 409 if
    somebody else saved the note in the meantime, so two tabs cannot silently
    overwrite each other. `force: true` skips that check.
    """
    current = database.get_note(note_id)
    if current is None:
        raise _not_found(note_id)
    if note.base_updated_at and not note.force and current["updated_at"] != note.base_updated_at:
        return JSONResponse(
            status_code=409,
            content={
                "detail": "This note was changed somewhere else",
                "current": {
                    "id": current["id"],
                    "title": current["title"],
                    "content": current["content"],
                    "tags": current["tags"],
                    "pinned": bool(current["pinned"]),
                    "created_at": current["created_at"],
                    "updated_at": current["updated_at"],
                },
            },
        )
    title = note.title if note.title is not None else current["title"]
    content = note.content if note.content is not None else current["content"]
    tags = note.tags if note.tags is not None else current["tags"]
    return database.update_note(note_id, title, content, tags, pinned=note.pinned)


@app.delete("/notes/{note_id}", tags=["notes"])
def remove_note(note_id: int, hard: bool = Query(default=False)):
    """Move a note to the trash. `?hard=true` deletes it permanently."""
    if database.get_note(note_id) is None:
        raise _not_found(note_id)
    database.delete_note(note_id, hard=hard)
    return {"deleted": True, "hard": hard}


@app.post("/notes/{note_id}/pin", response_model=NoteOut, tags=["notes"])
def pin_note(note_id: int, body: PinIn):
    note = database.set_pinned(note_id, body.pinned)
    if note is None:
        raise _not_found(note_id)
    return note


@app.post("/notes/{note_id}/archive", response_model=NoteOut, tags=["notes"])
def archive_note(note_id: int, body: ArchiveIn):
    """Hide a note from the normal list (or bring it back)."""
    note = database.set_archived(note_id, body.archived)
    if note is None:
        raise _not_found(note_id)
    return note


@app.post("/notes/{note_id}/duplicate", response_model=NoteOut, status_code=201,
          tags=["notes"])
def duplicate_note(note_id: int):
    note = database.duplicate_note(note_id)
    if note is None:
        raise _not_found(note_id)
    return note


@app.get("/notes/{note_id}/similar", response_model=list[NoteOut], tags=["notes"])
def similar_notes(note_id: int, limit: int = Query(default=5, ge=1, le=20)):
    if database.get_note(note_id) is None:
        raise _not_found(note_id)
    return database.similar_notes(note_id, limit=limit)


@app.get("/notes/{note_id}/links", tags=["notes"])
def note_links(note_id: int):
    """Outgoing [[wiki links]], backlinks and unresolved link targets."""
    links = database.note_links(note_id)
    return links


@app.get("/stats", tags=["meta"])
def stats():
    """Numbers for the statistics panel."""
    return database.stats()


# ---------------------------------------------------------------------------
# Trash
# ---------------------------------------------------------------------------
@app.get("/trash", response_model=list[NoteOut], tags=["trash"])
def trash_list():
    return database.list_notes(trashed=True, sort="updated")


@app.post("/trash/{note_id}/restore", response_model=NoteOut, tags=["trash"])
def trash_restore(note_id: int):
    note = database.restore_note(note_id)
    if note is None:
        raise HTTPException(status_code=404, detail="Note is not in the trash")
    return note


@app.delete("/trash/{note_id}", tags=["trash"])
def trash_purge_one(note_id: int):
    if not database.delete_note(note_id, hard=True, only_trashed=True):
        raise HTTPException(status_code=404, detail="Note is not in the trash")
    return {"deleted": True, "hard": True}


@app.delete("/trash", tags=["trash"])
def trash_empty():
    return {"purged": database.empty_trash()}


# ---------------------------------------------------------------------------
# Tags
# ---------------------------------------------------------------------------
@app.get("/tags", response_model=list[TagOut], tags=["tags"])
def tags_list():
    return database.list_tags()


@app.put("/tags/{tag}", response_model=list[TagOut], tags=["tags"])
def tag_rename(tag: str, body: TagRenameIn):
    """Rename a tag in every note."""
    old = _clean_tag(tag)
    new = _clean_tag(body.new)
    database.rename_tag(old, new)
    return database.list_tags()


@app.post("/tags/{tag}/merge", response_model=list[TagOut], tags=["tags"])
def tag_merge(tag: str, body: TagDeleteIn):
    """Merge every tag in `sources` into this tag."""
    target = _clean_tag(tag)
    database.merge_tags(target, body.sources)
    return database.list_tags()


@app.delete("/tags/{tag}", response_model=list[TagOut], tags=["tags"])
def tag_delete(tag: str):
    database.delete_tag(_clean_tag(tag))
    return database.list_tags()


# ---------------------------------------------------------------------------
# Bulk actions
# ---------------------------------------------------------------------------
@app.post("/bulk", tags=["notes"])
def bulk(body: BulkIn):
    """Apply an action to several notes at once."""
    done = 0
    tag = _clean_tag(body.tag) if body.tag else None
    for note_id in body.ids:
        note = database.get_note(note_id)
        if note is None:
            continue
        if body.action == "delete":
            database.delete_note(note_id)
            done += 1
        elif body.action == "restore":
            if database.restore_note(note_id):
                done += 1
        elif body.action == "purge":
            if database.delete_note(note_id, hard=True, only_trashed=True):
                done += 1
        elif body.action in ("archive", "unarchive"):
            database.set_archived(note_id, body.action == "archive")
            done += 1
        elif body.action in ("pin", "unpin"):
            database.set_pinned(note_id, body.action == "pin")
            done += 1
        elif body.action in ("add_tag", "remove_tag"):
            if tag is None:
                raise HTTPException(status_code=422, detail="`tag` is required for tag actions")
            current = [t for t in database._split_tags(note["tags"])]
            if body.action == "add_tag":
                if tag not in current:
                    current.append(tag)
            else:
                current = [t for t in current if t != tag]
            database.update_note(note_id, note["title"], note["content"], current)
            done += 1
    return {"action": body.action, "affected": done}


# ---------------------------------------------------------------------------
# Version history
# ---------------------------------------------------------------------------
@app.get("/notes/{note_id}/versions", response_model=list[VersionOut], tags=["history"])
def versions_list(note_id: int):
    if database.get_note(note_id) is None:
        raise _not_found(note_id)
    return database.list_versions(note_id)


@app.get("/notes/{note_id}/versions/{version_id}", response_model=VersionFullOut, tags=["history"])
def version_read(note_id: int, version_id: int):
    version = database.get_version(note_id, version_id)
    if version is None:
        raise HTTPException(status_code=404, detail="Version not found")
    return version


@app.post("/notes/{note_id}/versions/{version_id}/restore", response_model=NoteOut, tags=["history"])
def version_restore(note_id: int, version_id: int):
    """Roll the note back to this snapshot (current text is kept in history)."""
    note = database.restore_version(note_id, version_id)
    if note is None:
        raise HTTPException(status_code=404, detail="Note or version not found")
    return note


# ---------------------------------------------------------------------------
# Tasks, graph, related notes, duplicates, activity
# ---------------------------------------------------------------------------
@app.get("/tasks", tags=["extras"])
def tasks(include_done: bool = Query(default=True), limit: int = Query(default=800, ge=1, le=2000)):
    """Every checkbox line in the notebook, so tasks can be tracked in one place."""
    items = database.all_tasks(include_done=include_done, limit=limit)
    return {"open": sum(1 for t in items if not t["done"]), "total": len(items), "tasks": items}


@app.post("/tasks/toggle", tags=["extras"])
def task_toggle(body: TaskToggleIn):
    """Tick a task from the aggregated list; the source note is rewritten."""
    result = database.toggle_task(body.note_id, body.line, body.done)
    if result is None:
        raise HTTPException(status_code=404, detail="Task line not found")
    return result


@app.get("/notes/{note_id}/related", response_model=list[NoteOut], tags=["extras"])
def related(note_id: int, limit: int = Query(default=5, ge=1, le=20)):
    if database.get_note(note_id) is None:
        raise _not_found(note_id)
    return database.related_notes(note_id, limit=limit)


@app.get("/links/broken", tags=["extras"])
def links_broken(limit: int = Query(default=200, ge=1, le=1000)):
    """Wiki links pointing at notes that do not exist (for the tidy-up view)."""
    items = database.broken_links(limit=limit)
    return {"count": len(items), "links": items}


@app.get("/graph", tags=["extras"])
def graph():
    """Nodes and [[wiki-link]] edges for the link map."""
    return database.graph()


@app.get("/duplicates", tags=["extras"])
def duplicates(threshold: float = Query(default=0.88, gt=0.5, le=1.0),
               limit: int = Query(default=20, ge=1, le=100)):
    return {"pairs": database.duplicate_pairs(threshold=threshold, limit=limit)}


@app.get("/ui/state", tags=["ui"])
def ui_state():
    """Small bits of state the interface asks for once, on start up."""
    return database.get_ui_state()


@app.put("/ui/tutorial", tags=["ui"])
def set_tutorial(payload: TutorialStateIn):
    """Remember that the guided tour was shown (1) or ask for it again (0)."""
    return database.set_ui_state(payload.state)


@app.get("/activity", tags=["extras"])
def activity(days: int = Query(default=182, ge=7, le=730)):
    return {"days": days, "activity": database.activity(days=days)}


@app.get("/suggest", tags=["extras"])
def suggest(q: str = Query(min_length=1, max_length=200)):
    return {"query": q, "suggestion": database.suggest(q)}


# ---------------------------------------------------------------------------
# Snapshots
# ---------------------------------------------------------------------------
@app.get("/snapshots", tags=["extras"])
def snapshots_list():
    # opening the backups panel is a good moment to take the daily copy
    database.maybe_auto_snapshot()
    return {"snapshots": database.list_snapshots()}


@app.post("/snapshots", status_code=201, tags=["extras"])
def snapshot_create(kind: str = Query(default="manual", pattern="^(manual|auto)$")):
    return database.create_snapshot(kind)


@app.post("/snapshots/{snapshot_id}/restore", tags=["extras"])
def snapshot_restore(snapshot_id: int):
    count = database.restore_snapshot(snapshot_id)
    if count is None:
        raise HTTPException(status_code=404, detail="Snapshot not found")
    return {"restored": count}


@app.delete("/snapshots/{snapshot_id}", tags=["extras"])
def snapshot_delete(snapshot_id: int):
    if not database.delete_snapshot(snapshot_id):
        raise HTTPException(status_code=404, detail="Snapshot not found")
    return {"deleted": True}


# ---------------------------------------------------------------------------
# Export / import
# ---------------------------------------------------------------------------
def _export_notes(tag: str | None, include_trashed: bool) -> list[dict]:
    # archived=None keeps archived notes in the export: a backup must not
    # silently lose notes the user hid from the list.
    notes = database.list_notes(
        sort="created", tag=tag, trashed=include_trashed, archived=None
    )
    return notes


@app.get("/export.md", tags=["transfer"])
def export_markdown(tag: str | None = Query(default=None, max_length=60)):
    """Download every active note as one Markdown document."""
    notes = _export_notes(tag, include_trashed=False)
    stamp = datetime.now().strftime("%Y-%m-%d")
    parts: list[str] = []
    for note in notes:
        body = (note["content"] or "").strip()
        header = f"# {note['title']}"
        if note["tags"]:
            header += f"\n\n`{'` `'.join('#' + t for t in database._split_tags(note['tags']))}`"
        parts.append(header + ("\n\n" + body if body else ""))
    document = EXPORT_SEPARATOR.join(parts) if parts else "_(no notes)_"
    filename = f"markdown-notebook-{stamp}.md"
    return Response(
        content=document,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/export.json", tags=["transfer"])
def export_json(include_trashed: bool = Query(default=False)):
    """Full JSON backup: notes (active, optionally trashed), tags and versions."""
    notes = _export_notes(None, include_trashed=include_trashed)
    payload = {
        "format": "markdown-notebook-backup",
        "version": 2,
        "exported_at": datetime.now().isoformat(timespec="seconds"),
        "count": len(notes),
        "tags": database.list_tags(),
        "notes": [
            {
                "title": n["title"],
                "content": n["content"],
                "tags": database._split_tags(n["tags"]),
                "pinned": bool(n["pinned"]),
                "created_at": n["created_at"],
                "updated_at": n["updated_at"],
            }
            for n in notes
        ],
    }
    stamp = datetime.now().strftime("%Y-%m-%d")
    return JSONResponse(
        content=payload,
        headers={
            "Content-Disposition": f'attachment; filename="markdown-notebook-{stamp}.json"'
        },
    )


@app.post("/import", response_model=ImportOut, status_code=201, tags=["transfer"])
def import_notes(request: Request, payload: ImportIn | list[ImportIn] | None = None):
    """Import notes.

    Accepts either a single note object, a list of notes, or the JSON body of
    a backup ({ "notes": [...] }).  Notes with an empty title get a fallback
    name built from the first line of their content.
    """
    items: list[ImportIn] = []

    if isinstance(payload, ImportIn):
        items = [payload]
    elif isinstance(payload, list):
        items = [p if isinstance(p, ImportIn) else ImportIn(**p) for p in payload]
    else:
        # Either a backup file posted raw or {"notes": [...]} in the body.
        raise HTTPException(
            status_code=422,
            detail="Send a note object, a list of notes, or POST a backup file to /import/json",
        )

    if not items:
        raise HTTPException(status_code=422, detail="Nothing to import")

    created = []
    for item in items:
        title = (item.title or "").strip()
        content = item.content or ""
        if not title:
            first_line = next((ln.strip(" #") for ln in content.splitlines() if ln.strip()), "")
            title = (first_line or "Imported note")[:200]
        created.append(
            database.create_note(title, content, item.tags, pinned=item.pinned)
        )
    return {"created": len(created), "notes": created}


@app.post("/import/json", response_model=ImportOut, status_code=201, tags=["transfer"])
async def import_backup_file(request: Request):
    """Import a .json backup previously produced by GET /export.json."""
    try:
        data = await request.json()
    except Exception as exc:  # noqa: BLE001 - any parse failure means bad input
        raise HTTPException(status_code=422, detail="Invalid JSON body") from exc

    raw_notes = data.get("notes") if isinstance(data, dict) else data
    if not isinstance(raw_notes, list):
        raise HTTPException(status_code=422, detail="Backup must contain a `notes` list")

    items: list[ImportIn] = []
    for raw in raw_notes:
        if not isinstance(raw, dict):
            continue
        tags = raw.get("tags") or []
        if isinstance(tags, str):
            tags = tags.split(",")
        items.append(
            ImportIn(
                title=str(raw.get("title") or ""),
                content=str(raw.get("content") or ""),
                tags=[str(t) for t in tags],
                pinned=bool(raw.get("pinned", False)),
            )
        )
    if not items:
        raise HTTPException(status_code=422, detail="Backup contains no importable notes")
    return import_notes(request, items)


# ---------------------------------------------------------------------------
# Zip export / import (one .md per note)
# ---------------------------------------------------------------------------
def _note_markdown(note: dict) -> str:
    tags = database._split_tags(note["tags"])
    front = ["---"]
    front.append(f"title: {note['title']}")
    if tags:
        front.append("tags: [" + ", ".join(tags) + "]")
    front.append(f"created: {note['created_at']}")
    front.append(f"updated: {note['updated_at']}")
    front.append("---")
    body = (note["content"] or "").strip()
    return "\n".join(front) + "\n\n" + (body if body else f"# {note['title']}") + "\n"


@app.get("/export.zip", tags=["transfer"])
def export_zip(tag: str | None = Query(default=None, max_length=60)):
    """Download the notebook as a zip with one Markdown file per note."""
    notes = _export_notes(tag, include_trashed=False)
    buffer = io.BytesIO()
    used: set[str] = set()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for note in notes:
            base = slugify(note["title"], "note")
            name = f"{base}.md"
            counter = 2
            while name.lower() in used:
                name = f"{base}-{counter}.md"
                counter += 1
            used.add(name.lower())
            archive.writestr(name, _note_markdown(note))
        archive.writestr(
            "README.txt",
            "Markdown Notebook export\n"
            "Each .md file is one note. The header block (---) carries the title\n"
            "and tags so the files can be imported again.\n",
        )
    stamp = datetime.now().strftime("%Y-%m-%d")
    return RawResponse(
        content=buffer.getvalue(),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="markdown-notebook-{stamp}.zip"'
        },
    )


def _title_from_markdown(text: str, fallback: str) -> str:
    front = re.match(r"^---\n(.*?)\n---\n?", text, re.DOTALL)
    if front:
        for line in front.group(1).splitlines():
            if line.lower().startswith("title:"):
                value = line.split(":", 1)[1].strip().strip('"\'')
                if value:
                    return value[:200]
    heading = next((ln for ln in text.splitlines() if re.match(r"^#\s+\S", ln)), "")
    if heading:
        return heading.lstrip("# ").strip()[:200]
    first = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
    return (first[:200] if first else fallback)


def _tags_from_markdown(text: str) -> list[str]:
    front = re.match(r"^---\n(.*?)\n---\n?", text, re.DOTALL)
    if not front:
        return []
    for line in front.group(1).splitlines():
        if line.lower().startswith("tags:"):
            raw = line.split(":", 1)[1].strip().strip("[]")
            return database._split_tags(raw.replace(",", " ") if " " in raw and "," not in raw else raw)
    return []


@app.post("/import/zip", response_model=ImportOut, status_code=201, tags=["transfer"])
async def import_zip(request: Request):
    """Import a zip archive of Markdown files (Obsidian / Notion / Evernote exports).

    Send the raw bytes with `Content-Type: application/zip`; multipart is not
    needed, which keeps the dependency list short.
    """
    data = await request.body()
    if not data:
        raise HTTPException(status_code=422, detail="Empty body — send the zip file itself")
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise HTTPException(status_code=422, detail="That file is not a zip archive") from exc

    created: list[dict] = []
    for name in archive.namelist():
        if name.endswith("/") or name.startswith("__MACOSX"):
            continue
        if os.path.basename(name).lower().startswith(("readme", "license", ".ds_store")):
            continue
        lower = name.lower()
        try:
            if lower.endswith((".md", ".markdown", ".txt")):
                text = archive.read(name).decode("utf-8", "replace")
                fallback = os.path.basename(name).rsplit(".", 1)[0]
                created.append(database.create_note(
                    _title_from_markdown(text, fallback), text, _tags_from_markdown(text)
                ))
            elif lower.endswith(".json"):
                payload = json.loads(archive.read(name).decode("utf-8", "replace"))
                raw_notes = payload.get("notes") if isinstance(payload, dict) else payload
                if isinstance(raw_notes, list):
                    for raw in raw_notes:
                        if not isinstance(raw, dict):
                            continue
                        tags = raw.get("tags") or []
                        if isinstance(tags, str):
                            tags = tags.split(",")
                        created.append(database.create_note(
                            str(raw.get("title") or "Imported note"),
                            str(raw.get("content") or ""),
                            [str(t) for t in tags],
                            pinned=bool(raw.get("pinned")),
                        ))
        except Exception:  # noqa: BLE001 - one broken file must not stop the import
            continue
    if not created:
        raise HTTPException(status_code=422, detail="No .md or .json files found in the archive")
    return {"created": len(created), "notes": created}


# ---------------------------------------------------------------------------
# Static files and the single-page frontend
# ---------------------------------------------------------------------------
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/", include_in_schema=False)
def home():
    return FileResponse(STATIC_DIR / "index.html")


if __name__ == "__main__":  # pragma: no cover - convenience for `python main.py`
    import uvicorn

    uvicorn.run(
        "main:app",
        # 127.0.0.1 keeps a local notebook local; use HOST=0.0.0.0 on purpose.
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8000")),
        reload=False,
    )
