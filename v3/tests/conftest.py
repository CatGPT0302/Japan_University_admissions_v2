import os
import tempfile

import pytest

# Set before anything imports v3.models: tests never touch the real database.
os.environ["V3_LOCAL"] = tempfile.mkdtemp(prefix="v3-test-")
os.environ["ADMIN_PASSWORD"] = "correct horse"
os.environ["LLM_RETRY_SECONDS"] = "0"

ROW = {"scope": ["law"], "page": 3}


@pytest.fixture
def payload():
    """A made-up university, so nothing here depends on one real school."""
    fact = lambda field, value, quote="原文の該当箇所": ROW | {"field": field, "value": value, "quote": quote}  # noqa: E731
    event = lambda kind, quote, **k: ROW | {"kind": kind, "quote": quote} | k  # noqa: E731
    return {
        "university": "sample", "university_name": "見本大学", "year": 2030,
        "source": {"url": "https://example.ac.jp/a.pdf", "sha256": "0" * 64, "page_count": 9,
                   "fetched_at": "2029-05-01"},
        "programs": [{"slug": "law", "faculty": "法学部", "departments": ["法律学科"], "route": "一般"},
                     {"slug": "art", "faculty": "文学部", "departments": ["文学科"], "route": "一般"}],
        "facts": [f | {"scope": ["law", "art"]} for f in [
            fact("eju", {"sessions": ["2029-1"], "language": ["ja"], "required": [{"subject": "japanese"}],
                         "choose": [{"n": 1, "from": [{"subject": "general"}, {"subject": "math", "course": [1]}]}]}),
            fact("english", {"any_of": [{"test": "IELTS", "min": 5}], "valid_from": "2028-04-01",
                             "valid_to": "2029-07-31"}),
            fact("screening_method", {"stage1": "書類選考", "stage2": ["面接"]}),
            fact("fee", {"amount_jpy": 30000, "handling_fee_jpy": 500}),
            fact("capacity", {"total": 5, "shared_with": ["law", "art"]}),
            fact("tuition", {"tiers": [{"entrance_fee": 1, "at_enrollment": 10, "autumn": 5, "first_year_total": 15}]}),
            {"scope": ["law"], "field": "study_campus", "missing": True},
            {"scope": ["law"], "field": "prefecture", "missing": True},
        ]] + [{"scope": "all", "field": "payment", "value": {"days_after_application": 4}, "page": 3,
               "quote": "申込日から4日間"}],
        "events": [e | {"scope": ["law", "art"]} for e in [
            event("application", "2029年9月3日(月)〜9月7日(金)", starts_at="2029-09-03", ends_at="2029-09-07",
                  mail_from_japan="keshiin", mail_from_abroad="hikkyaku"),
            event("exam", "2029年11月10日(土)", starts_at="2029-11-10T10:00+09:00", venue="本部"),
        ]],
    }
