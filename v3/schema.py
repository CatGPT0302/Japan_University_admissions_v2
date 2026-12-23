"""Shape of an extraction file, plus the rule checks that run before ingest.

One item = one cell (or sentence) of the source PDF. `scope` lists every program
that cell applies to, so a person reviews each cell once, not once per program.
"""

import re
import unicodedata
from datetime import date, datetime
from typing import Any, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field as PydField, field_validator, model_validator

PROGRAM_FIELDS = (
    "study_campus", "prefecture", "capacity", "eju", "english", "screening_method", "eligibility", "fee", "tuition",
)
COMMON_FIELDS = (
    "eligibility", "required_documents", "combination_rules", "refund_policy", "eju_submission",
    "english_submission", "payment", "enrollment_payment", "result_notice",
)
EVENT_KINDS = Literal[
    "eligibility_precheck", "mypage_open", "overseas_contact", "application", "fee_payment", "admission_ticket",
    "documents_due", "stage1_result", "stage2_application", "exam", "result", "enrollment", "refund_request",
]
# Order that must hold inside one program.
EVENT_ORDER = ["eligibility_precheck", "application", "documents_due", "stage1_result", "stage2_application", "exam",
               "result"]
MailRule = Literal["hikkyaku", "keshiin", "not_allowed", "unknown"]
Subject = Literal["japanese", "general", "math", "physics", "chemistry", "biology"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SubjectReq(Strict):
    subject: Subject
    course: Optional[list[Literal[1, 2]]] = None
    min: Optional[float] = None
    excludes_writing: Optional[bool] = None  # japanese only. False: the minimum counts the 50 writing points


class Choose(Strict):
    n: int
    from_: list[SubjectReq] = PydField(alias="from")


class CombinedMin(Strict):
    """A minimum for a sum: every required subject plus the best `choose` subject."""

    min: float
    includes_writing: bool = False


class JlptInstead(Strict):
    """JLPT may be submitted in place of EJU."""

    level: Literal["N1", "N2"]
    passed: bool  # False: sitting the test is enough
    taken_from: Optional[str] = None


class Eju(Strict):
    sessions: list[str]
    language: Optional[list[Literal["ja", "en"]]] = None  # None: the source does not say
    required: list[SubjectReq]
    choose: list[Choose] = []
    one_of: list[list[SubjectReq]] = []  # complete one of these sets, on top of `required`
    combined_min: Optional[CombinedMin] = None
    or_jlpt: Optional[JlptInstead] = None


class EnglishOption(Strict):
    test: str
    min: Optional[float] = None
    taken_on_or_before: Optional[date] = None
    taken_on_or_after: Optional[date] = None
    submission_required: bool = False
    also: Optional[str] = None  # something else that must come with this test

    @model_validator(mode="after")
    def no_minimum_must_be_explicit(self):
        if self.min is None and not self.submission_required:
            raise ValueError(f"{self.test}: min is empty; set submission_required if a score is still needed")
        return self


class English(Strict):
    not_required: bool = False
    any_of: list[EnglishOption] = []
    valid_from: Optional[date] = None
    valid_to: Optional[date] = None

    @model_validator(mode="after")
    def required_needs_options(self):
        if not self.not_required and not self.any_of:
            raise ValueError("English is required but any_of is empty")
        return self


class Capacity(Strict):
    total: Optional[int]  # None: the source only says 若干名
    approximate: bool = False
    shared_with: list[str] = []
    by_department: Optional[dict[str, int]] = None

    @model_validator(mode="after")
    def parts_add_up(self):
        if self.by_department and sum(self.by_department.values()) != self.total:
            raise ValueError("by_department does not add up to total")
        return self


class TuitionTier(Strict):
    departments: list[str] = []
    entrance_fee: int
    at_enrollment: int
    autumn: int
    first_year_total: int

    @model_validator(mode="after")
    def parts_add_up(self):
        if self.at_enrollment + self.autumn != self.first_year_total:
            raise ValueError("at_enrollment + autumn does not equal first_year_total")
        return self


class Tuition(Strict):
    reference_year: Optional[int] = None  # set when the source prints an earlier year's fees as a guide
    tiers: list[TuitionTier]


class Fee(Strict):
    amount_jpy: int
    handling_fee_jpy: Optional[int] = 0  # None: charged, but the amount is not printed
    stage2_amount_jpy: Optional[int] = None  # paid only after passing the first stage


class Residence(Strict):
    japan_residence_registration: Literal["must_not_have", "must_have"]
    period: Optional[tuple[date, date]] = None


class Combination(Strict):
    same_faculty_departments: bool
    other_faculties: bool = True
    routes: list[dict[str, Any]] = []


class Screening(Strict):
    stage1: str
    stage2: list[str] = []


TYPED = {
    "eju": Eju, "english": English, "capacity": Capacity, "tuition": Tuition, "fee": Fee,
    "screening_method": Screening, "combination_rules": Combination,
}


class Conflict(Strict):
    page: int
    quote: str
    explain: str


class Item(Strict):
    scope: Union[Literal["all"], list[str]]
    page: Optional[int] = None
    quote: Optional[str] = None
    note: Optional[str] = None


class FactItem(Item):
    field: str
    value: Any = None
    missing: bool = False

    @model_validator(mode="after")
    def check(self):
        allowed = COMMON_FIELDS if self.scope == "all" else PROGRAM_FIELDS
        if self.field not in allowed:
            raise ValueError(f"unknown field {self.field!r} for this scope")
        if self.missing:
            if self.value is not None:
                raise ValueError("a missing fact cannot carry a value")
            return self
        if self.value is None:
            raise ValueError(f"{self.field}: empty value must be marked missing")
        model = Residence if self.field == "eligibility" and self.scope != "all" else TYPED.get(self.field)
        if model:
            model.model_validate(self.value)
        require_source(self)
        return self


class EventItem(Item):
    kind: EVENT_KINDS
    starts_at: Optional[str] = None
    ends_at: Optional[str] = None
    venue: Optional[str] = None
    mail_from_japan: Optional[MailRule] = None
    mail_from_abroad: Optional[MailRule] = None
    exception_note: Optional[str] = None
    conflict: Optional[Conflict] = None

    @field_validator("starts_at", "ends_at")
    @classmethod
    def date_or_zoned_time(cls, v):
        if v is None or re.fullmatch(r"\d{4}-\d\d-\d\d", v):
            return v
        if datetime.fromisoformat(v).tzinfo is None:
            raise ValueError(f"{v}: a time needs a time zone")
        return v

    @model_validator(mode="after")
    def check(self):
        if not (self.starts_at or self.ends_at):
            raise ValueError("event has no date")
        if self.starts_at and self.ends_at and self.starts_at[:10] > self.ends_at[:10]:
            raise ValueError("event ends before it starts")
        require_source(self)
        return self


class ProgramItem(Strict):
    slug: str
    faculty: str
    departments: list[str]
    route: str
    term: Optional[str] = None


class Source(Strict):
    url: str
    sha256: str
    page_count: int
    fetched_at: str


class Extraction(Strict):
    university: str
    university_name: str
    year: int
    source: Source
    programs: list[ProgramItem]
    facts: list[FactItem]
    events: list[EventItem]


def require_source(item: Item) -> None:
    if item.page is None or not item.quote:
        raise ValueError("a value needs a page and a quote")
    if len(item.quote) < 5:
        raise ValueError(f"quote {item.quote!r} is too short to check against the source")


WEEKDAYS = "月火水木金土日"
DATE_IN_QUOTE = re.compile(r"(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日\(([月火水木金土日])\)")


def quote_dates(quote: str) -> list[tuple[date, str]]:
    """Dates printed with a weekday, as (date, printed weekday). A date without a year reuses the last one."""
    found, year = [], None
    for y, m, d, wd in DATE_IN_QUOTE.findall(unicodedata.normalize("NFKC", quote).replace(" ", "")):
        year = int(y) if y else year
        if year:
            found.append((date(year, int(m), int(d)), wd))
    return found


def rule_check(x: Extraction) -> list[str]:
    """Problems a schema cannot see. Any problem stops the ingest."""
    problems = []
    slugs = [p.slug for p in x.programs]
    if len(slugs) != len(set(slugs)):
        problems.append("duplicate program slug")
    seen = set()
    for item in [*x.facts, *x.events]:
        what = getattr(item, "field", None) or getattr(item, "kind", None)
        for slug in ["*"] if item.scope == "all" else item.scope:
            if slug != "*" and slug not in slugs:
                problems.append(f"{what}: unknown program {slug}")
            if isinstance(item, FactItem) and (slug, what) in seen:
                problems.append(f"{slug}.{what}: given twice")
            seen.add((slug, what))
        for page in [item.page, getattr(getattr(item, "conflict", None), "page", None)]:
            if page is not None and not 1 <= page <= x.source.page_count:
                problems.append(f"{what}: page {page} is outside the document")
        for day, printed in quote_dates(item.quote or ""):
            if WEEKDAYS[day.weekday()] != printed:
                problems.append(f"{what}: {day} is not a {printed}曜日 (misread date?)")
        if isinstance(item, EventItem):
            printed_days = {d for d, _ in quote_dates(item.quote or "")}
            for value in filter(None, [item.starts_at, item.ends_at]):
                if printed_days and date.fromisoformat(value[:10]) not in printed_days:
                    problems.append(f"{what}: {value} does not appear in its own quote")
    for slug in slugs:
        for field in PROGRAM_FIELDS:
            if (slug, field) not in seen and field != "eligibility":
                problems.append(f"{slug}.{field}: neither extracted nor marked missing")
        days = [(k, (e.starts_at or e.ends_at)[:10]) for k in EVENT_ORDER for e in x.events
                if e.kind == k and (e.scope == "all" or slug in e.scope)]
        for (k1, d1), (k2, d2) in zip(days, days[1:]):
            if d1 > d2:
                problems.append(f"{slug}: {k2} ({d2}) comes before {k1} ({d1})")
    return problems
