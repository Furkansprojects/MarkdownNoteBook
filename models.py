from pydantic import BaseModel, Field


class NoteIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(max_length=100_000)
    tags: list[str] = Field(default_factory=list, max_length=20)


class NoteOut(BaseModel):
    id: int
    title: str
    content: str
    tags: str
    created_at: str
    updated_at: str