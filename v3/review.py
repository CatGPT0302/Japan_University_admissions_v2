"""python -m v3.review — confirm drafts against the source, one page and one cell at a time.

Enter  confirm     e  edit, then confirm     i  ask the university (needs a reason)
s      skip        o  open the page          u  undo the last decision     q  quit
"""

import argparse
import json
import os
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path
from typing import Any, Callable

from sqlmodel import Session, select

from .cells import EVENT_VALUE, Cell, load_cells
from .images import image_path
from .models import DEFAULT_DB, ReviewLog, SourceDocument, now, open_db
from .schema import EventItem, FactItem


def revalidate(cell: Cell, value: Any) -> None:
    """An edit goes through the same checks as an extraction."""
    f = cell.first
    base = {"scope": cell.slugs or "all", "page": f.page, "quote": f.quote}
    if cell.is_event:
        flat = {k: v for k, v in value.items() if k != "submission_rules"} | (value.get("submission_rules") or {})
        EventItem.model_validate(base | flat | {"kind": cell.name})
    else:
        FactItem.model_validate(base | {"field": cell.name, "value": value})


def decide(session: Session, cell: Cell, status: str, value: Any = None, note: str | None = None) -> None:
    """Apply one human decision to every row of the cell and log each change."""
    if status == "needs_inquiry" and not (note or "").strip():
        raise ValueError("a reason is required")
    if status == "edited":
        revalidate(cell, value)
    for row in cell.rows:
        before = row.model_dump()
        if status == "edited":
            if cell.is_event:
                for key in EVENT_VALUE:
                    setattr(row, key, value.get(key))
                row.all_day = "T" not in (row.starts_at or row.ends_at)
            else:
                row.value = value
        row.status, row.updated_at = status, now()
        row.note = note or row.note
        session.add(row)
        session.add(ReviewLog(target_table=row.__tablename__, target_id=row.id, action=status,
                              before=before, after=row.model_dump()))
    session.commit()


def undo(session: Session, cell: Cell) -> None:
    for row in cell.rows:
        last = session.exec(select(ReviewLog).where(ReviewLog.target_table == row.__tablename__,
                                                    ReviewLog.target_id == row.id)
                            .order_by(ReviewLog.id.desc())).first()
        after = row.model_dump()
        for key, v in last.before.items():
            setattr(row, key, v)
        session.add(row)
        session.add(ReviewLog(target_table=row.__tablename__, target_id=row.id, action="undo",
                              before=after, after=last.before))
    session.commit()


def progress(cells: list[Cell]) -> str:
    n = Counter(c.status for c in cells)
    return (f"共 {len(cells)} 格，已确认 {n['confirmed'] + n['edited']}，需向大学确认 {n['needs_inquiry']}，"
            f"原文没有 {n['missing']}，草稿 {n['draft']}")


def edit_value(value: Any) -> Any:
    with tempfile.NamedTemporaryFile("w+", suffix=".json", delete=False) as f:
        json.dump(value, f, ensure_ascii=False, indent=2)
    try:
        subprocess.run([*os.environ.get("EDITOR", "nano").split(), f.name], check=True)
        return json.loads(Path(f.name).read_text())
    finally:
        os.unlink(f.name)


def open_page(doc: SourceDocument, page: int) -> None:
    image = image_path(doc.sha256, page)
    target = str(image) if image.exists() else f"{doc.url}#page={page}"
    opener = {"darwin": "open", "win32": "explorer"}.get(sys.platform, "xdg-open")
    subprocess.run([opener, target], check=False)


def show(cell: Cell, i: int, total: int) -> None:
    print(f"\n[{i}/{total}] {cell.name}  （适用 {len(cell.slugs) or '全校'}：{', '.join(cell.slugs) or 'all'}）")
    print("  值   " + json.dumps(cell.value, ensure_ascii=False, indent=2).replace("\n", "\n       "))
    print(f"  原文 {cell.first.quote}")
    if cell.first.note:
        print(f"  备注 {cell.first.note}")
    if cell.is_event and cell.first.conflict:
        print("  ⚠ 原文疑似矛盾，确实矛盾就按 i")


def run(session: Session, doc: SourceDocument, ask: Callable[[str], str] = input) -> None:
    cells = load_cells(session, doc.university, doc.year)
    todo = [c for c in cells if c.status == "draft"]
    print(f"{doc.university_name} {doc.year}　{progress(cells)}")
    i, page = 0, None
    while i < len(todo):
        cell = todo[i]
        if cell.first.page != page:
            page = cell.first.page
            on_page = sum(c.first.page == page for c in todo)
            print(f"\n══ 原文第 {page} 页 · {on_page} 格 ══\n{image_path(doc.sha256, page)}\n{doc.url}#page={page}")
        show(cell, i + 1, len(todo))
        key = ask("Enter 确认 / e 修改 / i 问大学 / s 跳过 / o 打开原文 / u 撤销 / q 退出 > ").strip().lower()
        try:
            if key == "":
                decide(session, cell, "confirmed")
            elif key == "e":
                decide(session, cell, "edited", value=edit_value(cell.value))
            elif key == "i":
                decide(session, cell, "needs_inquiry", note=ask("原因 > "))
            elif key == "o":
                open_page(doc, page)
                continue
            elif key == "u":
                i = max(i - 1, 0)
                if todo[i].status != "draft":
                    undo(session, todo[i])
                continue
            elif key == "q":
                break
            elif key != "s":
                continue
        except (ValueError, subprocess.CalledProcessError) as e:
            print(f"  没有保存：{e}")
            continue
        i += 1
    print("\n" + progress(load_cells(session, doc.university, doc.year)))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--university")
    ap.add_argument("--year", type=int)
    ap.add_argument("--db", type=Path, default=DEFAULT_DB)
    args = ap.parse_args()
    with open_db(args.db) as session:
        docs = [d for d in session.exec(select(SourceDocument)).all()
                if args.university in (None, d.university) and args.year in (None, d.year)]
        if not docs:
            sys.exit("没有数据。先运行 python -m v3.ingest v3/data/meiji_2027.json")
        for doc in docs:
            run(session, doc)


if __name__ == "__main__":
    main()
