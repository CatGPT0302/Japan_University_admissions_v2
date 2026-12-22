"""python -m v3.ingest v3/data/meiji_2027.json — validate an extraction file and store it as drafts."""

import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

from pydantic import ValidationError
from sqlmodel import Session, select

from .models import DEFAULT_DB, HUMAN_STATUSES, Event, Fact, Program, ReviewLog, SourceDocument, open_db
from .schema import Extraction, rule_check

PROMPT = Path(__file__).parent / "prompts" / "extract.md"


class IngestError(Exception):
    pass


def prompt_version() -> str:
    """Short hash of the last commit that touched the prompt."""
    try:
        out = subprocess.run(["git", "log", "-1", "--format=%h", "--", str(PROMPT)],
                             cwd=PROMPT.parent, capture_output=True, text=True).stdout.strip()
    except FileNotFoundError:  # no git on a deployed server
        out = ""
    return out or "sha:" + hashlib.sha256(PROMPT.read_bytes()).hexdigest()[:7]


def ingest(session: Session, payload: dict, version: str = "test", replace: bool = False) -> dict[str, int]:
    x = Extraction.model_validate(payload)
    if problems := rule_check(x):
        raise IngestError("\n".join(problems))
    clear_previous(session, x, replace)

    doc = SourceDocument(university=x.university, university_name=x.university_name, year=x.year,
                         **x.source.model_dump())
    programs = {p.slug: Program(university=x.university, year=x.year, **p.model_dump()) for p in x.programs}
    session.add_all([doc, *programs.values()])
    session.flush()

    source = {"source_document_id": doc.id, "prompt_version": version}
    # The raw payload keeps dates as the strings that were extracted.
    for item, raw in zip(x.facts, payload["facts"]):
        targets = [None] if item.scope == "all" else [programs[s].id for s in item.scope]
        for program_id in targets:
            session.add(Fact(program_id=program_id, university=x.university, year=x.year, field=item.field,
                             value=raw.get("value"), page=item.page, quote=item.quote, note=item.note,
                             status="missing" if item.missing else "draft", **source))
    for item in x.events:
        slugs = list(programs) if item.scope == "all" else item.scope
        rules = {k: v for k in ("mail_from_japan", "mail_from_abroad") if (v := getattr(item, k))}
        for slug in slugs:
            session.add(Event(program_id=programs[slug].id, kind=item.kind, starts_at=item.starts_at,
                              ends_at=item.ends_at, all_day="T" not in (item.starts_at or item.ends_at),
                              venue=item.venue, submission_rules=rules or None, exception_note=item.exception_note,
                              conflict=item.conflict.model_dump() if item.conflict else None,
                              page=item.page, quote=item.quote, note=item.note, **source))
    session.commit()
    return {"programs": len(programs), "cells": len(x.facts) + len(x.events),
            "facts": len(session.exec(select(Fact).where(Fact.source_document_id == doc.id)).all()),
            "events": len(session.exec(select(Event).where(Event.source_document_id == doc.id)).all())}


def clear_previous(session: Session, x: Extraction, replace: bool) -> None:
    where = lambda t: (t.university == x.university, t.year == x.year)  # noqa: E731
    programs = session.exec(select(Program).where(*where(Program))).all()
    rows = list(session.exec(select(Fact).where(*where(Fact))).all())
    rows += session.exec(select(Event).where(Event.program_id.in_([p.id for p in programs]))).all()
    reviewed = [r for r in rows if r.status in HUMAN_STATUSES]
    if reviewed and not replace:
        raise IngestError(f"{len(reviewed)} rows were already reviewed by a person. "
                          "Use --replace to discard that work and start over.")
    for row in reviewed:
        session.add(ReviewLog(target_table=row.__tablename__, target_id=row.id, action="discarded",
                              before=row.model_dump()))
    for row in [*rows, *programs, *session.exec(select(SourceDocument).where(*where(SourceDocument))).all()]:
        session.delete(row)
    session.flush()


def problems_in(payload: dict) -> list[str]:
    """Every reason this extraction cannot be stored, in words a person or a model can act on."""
    try:
        return rule_check(Extraction.model_validate(payload))
    except ValidationError as e:
        return [f"{'.'.join(map(str, err['loc']))}: {err['msg']}" for err in e.errors()]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("file", type=Path)
    ap.add_argument("--db", type=Path, default=DEFAULT_DB)
    ap.add_argument("--replace", action="store_true", help="discard rows a person already reviewed")
    args = ap.parse_args()
    try:
        with open_db(args.db) as session:
            counts = ingest(session, json.loads(args.file.read_text()), prompt_version(), args.replace)
    except IngestError as e:
        sys.exit(f"Nothing was stored:\n{e}")
    print(", ".join(f"{v} {k}" for k, v in counts.items()))


if __name__ == "__main__":
    main()
