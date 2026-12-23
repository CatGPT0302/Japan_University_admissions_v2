import json
from pathlib import Path

import pytest
from pydantic import ValidationError
from sqlmodel import select

from v3.cells import load_cells
from v3.claims import extraction_claims, normalise
from v3.eval.__main__ import compare, sync
from v3.ingest import IngestError, ingest
from v3.models import ROOT, Event, Fact, ReviewLog, SourceDocument, open_db
from v3.publish import build
from v3.review import decide, run, undo
from v3.schema import EnglishOption, quote_dates

@pytest.fixture
def db(payload):
    with open_db(":memory:") as session:
        ingest(session, payload)
        yield session


def test_everything_from_ai_is_draft_or_missing(db):
    rows = [*db.exec(select(Fact)).all(), *db.exec(select(Event)).all()]
    assert {r.status for r in rows} == {"draft", "missing"}
    assert all(r.page and r.quote for r in rows if r.status == "draft")


def test_payload_cannot_claim_to_be_confirmed(payload):
    payload["facts"][0]["status"] = "confirmed"
    with pytest.raises(ValidationError):
        ingest(open_db(":memory:"), payload)


@pytest.mark.parametrize("change, message", [
    (lambda p: p["events"][1].update(quote="2029年11月10日(金)"), "not a 金曜日"),
    (lambda p: p["events"][1].update(starts_at="2029-11-11"), "does not appear in its own quote"),
    (lambda p: p["events"][1].update(starts_at="2029-08-11", quote="8月の第2土曜日"), "comes before"),
    (lambda p: p["facts"][0].update(page=10), "outside the document"),
    (lambda p: p["facts"].pop(3), "neither extracted nor marked missing"),
    (lambda p: p["facts"].append(p["facts"][0]), "given twice"),
])
def test_rule_checks_stop_the_ingest(payload, change, message):
    change(payload)
    with pytest.raises(IngestError, match=message):
        ingest(open_db(":memory:"), payload)


@pytest.mark.parametrize("change", [
    lambda p: p["facts"][0].update(quote="科目"),
    lambda p: p["facts"][0].update(page=None),
    lambda p: p["events"][1].update(starts_at="2029-11-10T10:00"),
    lambda p: p["facts"][5]["value"]["tiers"][0].update(first_year_total=99),
])
def test_schema_rejects(payload, change):
    change(payload)
    with pytest.raises(ValidationError):
        ingest(open_db(":memory:"), payload)


def test_no_minimum_differs_from_not_required():
    with pytest.raises(ValidationError):
        EnglishOption(test="IELTS")
    assert EnglishOption(test="IELTS", submission_required=True).min is None


def test_quote_dates_reuse_the_year():
    assert [str(d) for d, _ in quote_dates("２０２７年１月１４日（木）〜1月29日（金）")] == ["2027-01-14", "2027-01-29"]


def test_one_decision_covers_the_whole_cell(db):
    cell = next(c for c in load_cells(db, "sample", 2030) if c.name == "fee")
    assert cell.slugs == ["law", "art"]
    decide(db, cell, "confirmed")
    assert {f.status for f in db.exec(select(Fact).where(Fact.field == "fee"))} == {"confirmed"}
    assert len(db.exec(select(ReviewLog)).all()) == 2


def test_edit_is_validated_and_can_be_undone(db):
    cell = next(c for c in load_cells(db, "sample", 2030) if c.name == "exam")
    with pytest.raises(ValueError):
        decide(db, cell, "edited", value={"starts_at": "2029-11-10T10:00"})
    decide(db, cell, "edited", value={"starts_at": "2029-11-17"})
    assert cell.first.all_day and cell.first.venue is None
    undo(db, cell)
    assert (cell.first.starts_at, cell.first.status) == ("2029-11-10T10:00+09:00", "draft")


def test_asking_the_university_needs_a_reason(db):
    with pytest.raises(ValueError):
        decide(db, load_cells(db, "sample", 2030)[0], "needs_inquiry", note=" ")


def test_reviewed_rows_survive_a_second_ingest(db, payload):
    decide(db, load_cells(db, "sample", 2030)[0], "confirmed")
    with pytest.raises(IngestError, match="already reviewed"):
        ingest(db, payload)
    ingest(db, payload, replace=True)
    assert db.exec(select(ReviewLog).where(ReviewLog.action == "discarded")).all()


def test_only_fully_reviewed_programs_are_published(db):
    assert build(db)["universities"] == []
    assert len(build(db, preview=True)["universities"][0]["programs"]) == 2
    run(db, db.exec(select(SourceDocument)).one(), ask=lambda _: "")  # Enter on every cell
    data = build(db)
    assert len(data["universities"][0]["programs"]) == 2
    assert not data["preview"]


def test_claims_use_program_and_topic(payload):
    claims = extraction_claims(payload)
    assert claims["law", "eju.choose[0]"] == {"n": 1, "from": ["general", "math:course1"]}
    assert claims["art", "application.period"] == ["2029-09-03", "2029-09-07"]
    assert claims["law", "mail_rule.application.from_abroad"] == "hikkyaku"
    assert claims["law", "study_campus"] == "not_in_document"


def test_eval_only_scores_reviewed_claims(db, payload):
    gold = [{"id": "sample-2030-c001", "scopes": ["law"], "topic": "fee.amount_jpy", "value": 99, "status": "unreviewed"}]
    extracted = extraction_claims(payload)
    assert compare(gold, extracted, "confirmed")["total"] == 0
    decide(db, next(c for c in load_cells(db, "sample", 2030) if c.name == "fee"), "edited",
           value={"amount_jpy": 31000, "handling_fee_jpy": 500})
    sync(db, payload, gold)
    result = compare(gold, extracted, "confirmed")
    # The extraction said 30000; the person corrected it, so it must count as wrong.
    assert (result["total"], result["right"], len(result["wrong"])) == (4, 2, 2)


def test_normalise_ignores_width_spaces_and_order():
    assert normalise(["Ｂ 1", "a"]) == normalise(["a", "B1"])
    assert normalise(4) == normalise(4.0) != normalise(True)


@pytest.mark.parametrize("path", sorted((ROOT / "data").glob("*.json")), ids=lambda p: p.stem)
def test_every_committed_extraction_is_valid(path):
    with open_db(":memory:") as session:
        ingest(session, json.loads(path.read_text()))


def test_no_school_or_year_in_the_code():
    code = "\n".join(p.read_text() for p in Path(ROOT).glob("*.py"))
    code = "\n".join(line for line in code.splitlines() if "python -m" not in line)
    for word in ("meiji", "明治", "2027"):
        assert word not in code
