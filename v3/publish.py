"""python -m v3.publish — write the file the student site reads.

published.json holds only programs whose every row a person has decided on.
--preview writes preview.json with drafts included. It is for local viewing,
is ignored by git, and the site marks every page of it as unreviewed.
"""

import argparse
import json
from pathlib import Path

from sqlmodel import Session, select

from .cells import document_out
from .models import DEFAULT_DB, ROOT, Event, Fact, Program, SourceDocument, now, open_db

PUBLIC = ROOT / "web" / "public"


def fact_out(f: Fact) -> dict:
    return {"value": f.value, "page": f.page, "quote": f.quote, "status": f.status}


def event_out(e: Event) -> dict:
    keys = ("kind", "starts_at", "ends_at", "all_day", "venue", "submission_rules", "exception_note", "conflict",
            "page", "quote", "status")
    return {k: getattr(e, k) for k in keys}


def build(session: Session, preview: bool = False) -> dict:
    universities, held_back = [], []
    for doc in session.exec(select(SourceDocument).order_by(SourceDocument.university, SourceDocument.year)).all():
        common = session.exec(select(Fact).where(Fact.source_document_id == doc.id, Fact.program_id == None)).all()  # noqa: E711
        common_pending = [f for f in common if f.status == "draft"]
        programs = []
        for p in session.exec(select(Program).where(Program.university == doc.university, Program.year == doc.year)
                              .order_by(Program.id)).all():
            facts = session.exec(select(Fact).where(Fact.program_id == p.id)).all()
            events = session.exec(select(Event).where(Event.program_id == p.id)).all()
            drafts = sum(r.status == "draft" for r in [*facts, *events])
            if (drafts or common_pending) and not preview:
                held_back.append(f"{p.slug}: {drafts} rows still draft")
                continue
            if not preview and not p.published_at:
                p.published_at = now()
                session.add(p)
            programs.append({
                "id": f"{doc.university}-{doc.year}-{p.slug}", "slug": p.slug, "faculty": p.faculty,
                "departments": p.departments, "route": p.route, "term": p.term,
                "facts": {f.field: fact_out(f) for f in facts},
                "events": sorted(map(event_out, events), key=lambda e: e["ends_at"] or e["starts_at"]),
            })
        if programs:
            universities.append({
                "id": doc.university, "name": doc.university_name, "year": doc.year,
                "document": {"url": doc.url, "page_count": doc.page_count, "fetched_at": doc.fetched_at},
                "common": {f.field: fact_out(f) for f in common}, "programs": programs,
            })
    session.commit()
    return {"preview": preview, "generated_at": now(), "universities": universities, "_held_back": held_back}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", type=Path, default=DEFAULT_DB)
    ap.add_argument("--preview", action="store_true")
    args = ap.parse_args()
    PUBLIC.mkdir(parents=True, exist_ok=True)
    with open_db(args.db) as session:
        data = build(session, args.preview)
        if args.preview:  # lets the review page run as a trial without a server
            docs = session.exec(select(SourceDocument).order_by(SourceDocument.university)).all()
            (PUBLIC / "review.json").write_text(json.dumps([document_out(session, d) for d in docs], ensure_ascii=False))
    held_back = data.pop("_held_back")
    out = PUBLIC / ("preview.json" if args.preview else "published.json")
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{out.relative_to(ROOT.parent)}: {sum(len(u['programs']) for u in data['universities'])} programs")
    for line in held_back:
        print("  held back", line)


if __name__ == "__main__":
    main()
