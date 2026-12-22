"""Group database rows back into source cells.

Rows that were read from the same place and say the same thing are one cell: a
person confirms them together.
"""

import hashlib
import json
from dataclasses import dataclass

from sqlmodel import Session, select

from .models import Event, Fact, Program

EVENT_VALUE = ("starts_at", "ends_at", "venue", "submission_rules", "exception_note", "conflict")


@dataclass
class Cell:
    name: str  # fact field or event kind
    is_event: bool
    rows: list
    slugs: list[str]  # empty for facts that apply to the whole university
    source: tuple = ()  # (university, year)

    @property
    def first(self):
        return self.rows[0]

    @property
    def key(self) -> str:
        """The same cell has the same key in every database, before and after it is reviewed."""
        place = [*self.source, self.is_event, self.name, self.slugs, self.first.page, self.first.quote]
        return hashlib.sha1(json.dumps(place, ensure_ascii=False).encode()).hexdigest()[:12]

    @property
    def status(self) -> str:
        return self.first.status

    @property
    def value(self):
        if self.is_event:
            return {k: v for k in EVENT_VALUE if (v := getattr(self.first, k)) is not None}
        return self.first.value


def load_cells(session: Session, university: str, year: int) -> list[Cell]:
    """Cells in page order. Facts missing from the source have no page and come last."""
    programs = session.exec(select(Program).where(Program.university == university, Program.year == year)
                            .order_by(Program.id)).all()
    slug_of = {p.id: p.slug for p in programs}
    facts = session.exec(select(Fact).where(Fact.university == university, Fact.year == year).order_by(Fact.id)).all()
    events = session.exec(select(Event).where(Event.program_id.in_(slug_of)).order_by(Event.id)).all()
    groups: dict[str, Cell] = {}
    for row in [*facts, *events]:
        is_event = isinstance(row, Event)
        name = row.kind if is_event else row.field
        value = [getattr(row, k) for k in EVENT_VALUE] if is_event else row.value
        key = json.dumps([is_event, name, row.program_id is None, row.page, row.quote, row.status, value],
                         ensure_ascii=False, sort_keys=True)
        cell = groups.setdefault(key, Cell(name, is_event, [], [], (university, year)))
        cell.rows.append(row)
        if row.program_id:
            cell.slugs.append(slug_of[row.program_id])
    return sorted(groups.values(), key=lambda c: (c.first.page or 10_000, c.is_event, c.rows[0].id))


def cell_out(cell: Cell) -> dict:
    f = cell.first
    return {"key": cell.key, "name": cell.name, "is_event": cell.is_event, "scope": cell.slugs, "value": cell.value,
            "page": f.page, "quote": f.quote, "status": f.status, "note": f.note}


def document_out(session: Session, doc) -> dict:
    """Everything the review screen needs for one university."""
    programs = session.exec(select(Program).where(Program.university == doc.university, Program.year == doc.year)
                            .order_by(Program.id)).all()
    return {"id": f"{doc.university}-{doc.year}", "name": doc.university_name, "year": doc.year, "url": doc.url,
            "sha256": doc.sha256, "page_count": doc.page_count,
            "programs": {p.slug: {"faculty": p.faculty, "departments": p.departments, "route": p.route} for p in programs},
            "cells": [cell_out(c) for c in load_cells(session, doc.university, doc.year)]}
