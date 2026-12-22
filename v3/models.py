"""SQLite tables (SPEC section 5)."""

import os
from functools import lru_cache
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from sqlalchemy import JSON, Column
from sqlmodel import Field, Session, SQLModel, create_engine

ROOT = Path(__file__).parent
LOCAL = Path(os.environ.get("V3_LOCAL", ROOT / "local"))  # database, PDFs and page images: never committed
DEFAULT_DB = LOCAL / "v3.sqlite3"

# Only a person may move a row into one of these.
HUMAN_STATUSES = {"confirmed", "edited", "needs_inquiry"}
# Rows in these statuses may back a definite eligibility judgement.
TRUSTED_STATUSES = {"confirmed", "edited"}


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class SourceDocument(SQLModel, table=True):
    __tablename__ = "source_document"
    id: Optional[int] = Field(default=None, primary_key=True)
    university: str = Field(index=True)
    university_name: str
    year: int
    url: str
    sha256: str
    page_count: int
    fetched_at: str


class Program(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    university: str = Field(index=True)
    year: int
    slug: str
    faculty: str
    departments: list[str] = Field(sa_column=Column(JSON))
    route: str
    term: Optional[str] = None
    published_at: Optional[str] = None


class Fact(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    program_id: Optional[int] = Field(default=None, foreign_key="program.id", index=True)
    university: str
    year: int
    field: str
    value: Any = Field(default=None, sa_column=Column(JSON))
    source_document_id: int = Field(foreign_key="source_document.id")
    page: Optional[int] = None
    quote: Optional[str] = None
    status: str = "draft"
    prompt_version: str = ""
    note: Optional[str] = None
    updated_at: str = Field(default_factory=now)


class Event(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    program_id: int = Field(foreign_key="program.id", index=True)
    kind: str
    starts_at: Optional[str] = None
    ends_at: Optional[str] = None
    all_day: bool = False
    venue: Optional[str] = None
    submission_rules: Any = Field(default=None, sa_column=Column(JSON))
    exception_note: Optional[str] = None
    conflict: Any = Field(default=None, sa_column=Column(JSON))
    source_document_id: int = Field(foreign_key="source_document.id")
    page: Optional[int] = None
    quote: Optional[str] = None
    status: str = "draft"
    prompt_version: str = ""
    note: Optional[str] = None
    updated_at: str = Field(default_factory=now)


class ReviewLog(SQLModel, table=True):
    __tablename__ = "review_log"
    id: Optional[int] = Field(default=None, primary_key=True)
    target_table: str
    target_id: int
    action: str
    before: Any = Field(default=None, sa_column=Column(JSON))
    after: Any = Field(default=None, sa_column=Column(JSON))
    at: str = Field(default_factory=now)


class Job(SQLModel, table=True):
    """Work the server does in the background: fetching a PDF, or extracting one with a model."""

    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str  # pages | extract
    status: str = "queued"  # queued | running | needs_fix | done | failed
    title: str = ""
    message: str = ""
    url: str = ""
    sha256: str = ""
    payload: Any = Field(default=None, sa_column=Column(JSON))
    problems: Any = Field(default=None, sa_column=Column(JSON))
    updated_at: str = Field(default_factory=now)


def make_engine(path: str):
    engine = create_engine(f"sqlite:///{path}")
    SQLModel.metadata.create_all(engine)
    return engine


@lru_cache
def file_engine(path: str):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    return make_engine(path)


def open_db(path: Path | str = DEFAULT_DB) -> Session:
    return Session(make_engine(":memory:") if str(path) == ":memory:" else file_engine(str(path)))
