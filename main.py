from fastapi import FastAPI, HTTPException

import database
from models import NoteIn, NoteOut

app = FastAPI(title="Markdown Notebook")

database.init_db()


@app.post("/notes", response_model=NoteOut)
def create_note(note: NoteIn):
    return database.create_note(note.title, note.content, note.tags)


@app.get("/notes", response_model=list[NoteOut])
def list_notes(q: str | None = None):
    if q:
        return database.search_notes(q)
    return database.get_all_notes()


@app.get("/notes/{note_id}", response_model=NoteOut)
def read_note(note_id: int):
    note = database.get_note(note_id)
    if note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return note