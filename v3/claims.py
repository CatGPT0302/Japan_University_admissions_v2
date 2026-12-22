"""Turn extracted cells into schema-independent claims (SPEC section 8).

This is the only file that has to change when the schema changes. The gold
standard in v3/eval/*.claims.jsonl does not.
"""

import re
import unicodedata
from typing import Any, Iterable, Iterator

Claim = tuple[str, str, Any]  # scope, topic, value
NOT_IN_DOCUMENT = "not_in_document"
EVENT_TOPIC = {"eligibility_precheck": "precheck.deadline", "application": "application.period",
               "enrollment": "enrollment.period", "refund_request": "refund.request_deadline",
               "mypage_open": "mypage_open"}


def subject_code(s: dict) -> str:
    code = s["subject"]
    if s.get("course"):
        code += ":course" + "/".join(map(str, sorted(s["course"])))
    if s.get("min") is not None:
        code += f">={s['min']:g}"
    return code


def eju(v: dict) -> Iterator[tuple[str, Any]]:
    yield "eju.required", [subject_code(s) for s in v["required"]]
    for i, c in enumerate(v.get("choose", [])):
        yield f"eju.choose[{i}]", {"n": c["n"], "from": [subject_code(s) for s in c["from"]]}
    for i, option in enumerate(v.get("one_of", [])):
        yield f"eju.one_of[{i}]", [subject_code(s) for s in option]
    for key in ("combined_min", "or_jlpt"):
        if v.get(key):
            yield f"eju.{key}", v[key]
    yield "eju.sessions", v["sessions"]
    if v.get("language"):
        yield "eju.language", v["language"]


def english(v: dict) -> Iterator[tuple[str, Any]]:
    yield "english.required", not v.get("not_required", False)
    for o in v.get("any_of", []):
        when = (f"<={o['taken_on_or_before']}" if o.get("taken_on_or_before")
                else f">={o['taken_on_or_after']}" if o.get("taken_on_or_after") else "any")
        yield f"english.min[{o['test']}|{when}]", o.get("min")
        if o.get("also"):
            yield f"english.also[{o['test']}]", o["also"]
    if v.get("valid_from"):
        yield "english.valid_period", [v["valid_from"], v.get("valid_to")]


def tuition(v: dict) -> Iterator[tuple[str, Any]]:
    if v.get("reference_year"):
        yield "tuition.reference_year", v["reference_year"]
    for t in v["tiers"]:
        who = f"[{'+'.join(t['departments'])}]" if t.get("departments") else ""
        for key in ("at_enrollment", "first_year_total"):
            yield f"tuition.{key}{who}", t[key]


def screening(v: dict) -> Iterator[tuple[str, Any]]:
    yield "screening.stage1", v["stage1"]
    if v["stage2"]:
        yield "screening.stage2", v["stage2"]


def capacity(v: dict) -> Iterator[tuple[str, Any]]:
    yield "capacity.total", v["total"]
    for name, n in (v.get("by_department") or {}).items():
        yield f"capacity[{name}]", n


def eligibility(v: dict) -> Iterator[tuple[str, Any]]:
    if "japan_residence_registration" in v:
        which = "no_" if v["japan_residence_registration"] == "must_not_have" else ""
        yield f"eligibility.{which}residence_registration_period", v["period"]
    else:
        yield "eligibility.common", v["items"]


def combination(v: dict) -> Iterator[tuple[str, Any]]:
    yield "combine.multiple_departments_same_faculty", v["same_faculty_departments"]
    if "other_faculties" in v:
        yield "combine.other_faculties", v["other_faculties"]
    for r in v.get("routes", []):
        yield f"combine[{'+'.join(r['programs'])}]", r["allowed"]


def flat(prefix: str):
    return lambda v: ((f"{prefix}.{k}", x) for k, x in v.items())


FACTS = {
    "eju": eju, "english": english, "tuition": tuition, "screening_method": screening, "capacity": capacity,
    "eligibility": eligibility, "combination_rules": combination, "refund_policy": flat("refund"),
    "eju_submission": flat("eju"), "english_submission": flat("english_submission"), "payment": flat("payment"),
    "enrollment_payment": flat("enrollment"),
    "result_notice": flat("result"),
    "fee": lambda v: [(f"fee.{k.replace('handling_fee', 'handling')}", x) for k, x in v.items()],
    "required_documents": lambda v: [("required_documents", [d["name"] for d in v["items"]])],
}


def event_claims(kind: str, v: dict) -> Iterator[tuple[str, Any]]:
    start, end = v.get("starts_at"), v.get("ends_at")
    # A single day is compared as a day; the printed time is a separate claim.
    if kind in EVENT_TOPIC:
        yield EVENT_TOPIC[kind], [start, end] if start and end else start or end
    else:
        yield f"{kind}.date", (start or end)[:10]
        if "T" in (start or end):
            yield f"{kind}.time", (start or end)[11:16]
    if v.get("venue"):
        yield f"{kind}.venue", v["venue"]
    rules = v.get("submission_rules") or v
    for origin in ("japan", "abroad"):
        if rule := rules.get(f"mail_from_{origin}"):
            yield f"mail_rule.{kind}.from_{origin}", rule
    if v.get("conflict"):
        yield f"conflict.{kind}", True


def to_claims(name: str, is_event: bool, value: Any, scopes: Iterable[str]) -> Iterator[Claim]:
    if value is None:
        pairs = [(name, NOT_IN_DOCUMENT)]
    else:
        pairs = event_claims(name, value) if is_event else FACTS.get(name, lambda v: [(name, v)])(value)
    scopes = list(scopes) or ["all"]
    for topic, claimed in pairs:
        for scope in scopes:
            yield scope, topic, claimed


def extraction_claims(payload: dict) -> dict[tuple[str, str], Any]:
    """Claims made by an extraction file, keyed by (program, topic)."""
    everyone = [p["slug"] for p in payload["programs"]]
    out = {}
    for items, is_event in ((payload["facts"], False), (payload["events"], True)):
        for item in items:
            name = item["kind"] if is_event else item["field"]
            scopes = item["scope"]
            if scopes == "all":
                scopes = everyone if is_event else ["all"]
            for scope, topic, value in to_claims(name, is_event, item if is_event else item.get("value"), scopes):
                out[scope, topic] = value
    return out


def normalise(v: Any) -> Any:
    if isinstance(v, str):
        return re.sub(r"\s", "", unicodedata.normalize("NFKC", v))
    if isinstance(v, bool) or v is None:
        return v
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, dict):
        return {k: normalise(x) for k, x in v.items()}
    return sorted((normalise(x) for x in v), key=str)
