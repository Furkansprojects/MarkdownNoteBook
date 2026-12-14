"""Pydantic models that describe the public API contract."""

from __future__ import annotations

from pydantic import BaseModel, Field, field_validator

MAX_TITLE = 200
MAX_CONTENT = 200_000
MAX_TAGS = 20


def _clean_tags(value: list[str]) -> list[str]:
    cleaned: list[str] = []
    for raw in value:
        tag = " ".join(str(raw).strip().lower().split())[:30]
        if tag and tag not in cleaned:
            cleaned.append(tag)
    return cleaned[:MAX_TAGS]


class NoteIn(BaseModel):
    """Payload accepted when creating a note (POST /notes)."""

    title: str = Field(min_length=1, max_length=MAX_TITLE)
    content: str = Field(default="", max_length=MAX_CONTENT)
    tags: list[str] = Field(default_factory=list, max_length=MAX_TAGS)
    pinned: bool = False

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Title cannot be empty")
        return cleaned

    @field_validator("tags")
    @classmethod
    def clean_tags(cls, value: list[str]) -> list[str]:
        return _clean_tags(value)


class TokenIn(BaseModel):
    """Body of POST /login — only used when NOTEBOOK_TOKEN is set."""

    token: str = ""


class TutorialStateIn(BaseModel):
    """Body of PUT /ui/tutorial.

    0 = show the guided tour on the next launch (used by "show the tour again"),
    1 = the tour was finished or skipped, never show it by itself again.
    """

    state: int = Field(ge=0, le=1)


class TaskToggleIn(BaseModel):
    """Body of POST /tasks/toggle."""

    note_id: int
    line: int = Field(ge=0)
    done: bool


class NoteUpdate(BaseModel):
    """Payload accepted when updating a note (PUT /notes/{id}).

    Fields left out keep their current value, so partial updates work and the
    pin endpoint / pin button never clobber the text.
    """

    title: str | None = Field(default=None, min_length=1, max_length=MAX_TITLE)
    content: str | None = Field(default=None, max_length=MAX_CONTENT)
    tags: list[str] | None = Field(default=None, max_length=MAX_TAGS)
    pinned: bool | None = None
    # optimistic locking: the updated_at the client started from, and an
    # explicit "overwrite anyway" switch for the conflict dialog.
    base_updated_at: str | None = Field(default=None, max_length=40)
    force: bool = False

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Title cannot be empty")
        return cleaned

    @field_validator("tags")
    @classmethod
    def clean_tags(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else _clean_tags(value)


class PinIn(BaseModel):
    """Body of POST /notes/{id}/pin."""

    pinned: bool


class ArchiveIn(BaseModel):
    """Body of POST /notes/{id}/archive."""

    archived: bool = True


class NoteOut(BaseModel):
    """Note as returned by the API."""

    id: int
    title: str
    content: str
    tags: str
    pinned: bool = False
    created_at: str
    updated_at: str
    deleted_at: str | None = None
    archived_at: str | None = None
    snippet: str | None = None  # only filled in by search results


class TagOut(BaseModel):
    tag: str
    count: int


class TagRenameIn(BaseModel):
    new: str = Field(min_length=1, max_length=30)


class TagDeleteIn(BaseModel):
    """Rename one tag, or merge several tags into one target."""

    new: str | None = Field(default=None, max_length=30)
    sources: list[str] = Field(default_factory=list, max_length=50)


class BulkIn(BaseModel):
    """Body for bulk actions: ids plus the action-specific fields."""

    ids: list[int] = Field(min_length=1, max_length=500)
    action: str = Field(
        pattern="^(delete|restore|pin|unpin|purge|add_tag|remove_tag|archive|unarchive)$"
    )
    tag: str | None = Field(default=None, max_length=30)


class VersionOut(BaseModel):
    id: int
    note_id: int
    title: str
    tags: str
    saved_at: str
    chars: int | None = None


class VersionFullOut(BaseModel):
    id: int
    note_id: int
    title: str
    content: str
    tags: str
    saved_at: str


class ImportIn(BaseModel):
    """One note to import, e.g. from a .md file or a JSON backup."""

    title: str | None = None
    content: str = Field(default="", max_length=MAX_CONTENT)
    tags: list[str] = Field(default_factory=list, max_length=MAX_TAGS)
    pinned: bool = False


class ImportOut(BaseModel):
    created: int
    notes: list[NoteOut]
