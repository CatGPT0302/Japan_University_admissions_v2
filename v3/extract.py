"""Turn page images into an extraction file with a vision model.

Speaks the OpenAI-compatible chat API, which most vendors offer, so the model is a setting and not a dependency:
LLM_BASE_URL, LLM_API_KEY, LLM_MODEL. The result is only ever a draft: it goes through the same checks as a
hand-made file and a person still confirms every cell.
"""

import base64
import io
import json
import os
import re
import time
from pathlib import Path
from typing import Callable

import httpx
from PIL import Image

from .ingest import PROMPT, problems_in
from .schema import EventItem, FactItem

PAGES_PER_CALL = 4
REPAIR_ROUNDS = 2


class ModelError(Exception):
    pass


def configured() -> bool:
    return all(os.environ.get(k) for k in ("LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"))


def picture(path: Path, width: int) -> dict:
    with Image.open(path) as im:
        im = im.convert("RGB")
        im.thumbnail((width, width * 2))
        out = io.BytesIO()
        im.save(out, "JPEG", quality=82)
    return {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()}}


def parse_json(text: str):
    """The JSON in a reply, with or without a code fence or a sentence around it."""
    text = re.sub(r"^```\w*\n|\n```$", "", text.strip())
    start = min((i for i in (text.find("{"), text.find("[")) if i >= 0), default=-1)
    if start < 0:
        raise ModelError("the model did not return JSON")
    try:
        return json.JSONDecoder().raw_decode(text[start:])[0]
    except json.JSONDecodeError as e:
        raise ModelError(f"the model returned broken JSON: {e}") from None


def ask(content: list[dict], retries: int = 3) -> dict:
    """One call. Network trouble, rate limits and broken JSON are retried."""
    error = ""
    for attempt in range(retries):
        if attempt:
            time.sleep(float(os.environ.get("LLM_RETRY_SECONDS", 8)) * attempt)
        try:
            r = httpx.post(os.environ["LLM_BASE_URL"].rstrip("/") + "/chat/completions", timeout=600,
                           headers={"Authorization": f"Bearer {os.environ['LLM_API_KEY']}"},
                           json={"model": os.environ["LLM_MODEL"], "messages": [{"role": "user", "content": content}]})
            if r.status_code in (400, 401, 403, 404):
                raise ModelError(f"the model API refused the request ({r.status_code}): {r.text[:300]}")
            r.raise_for_status()
            choice = r.json()["choices"][0]
        except (httpx.HTTPError, KeyError, IndexError, ValueError) as e:
            error = f"连不上模型服务，或它的回答格式不对（{type(e).__name__}: {e}）"
            continue
        if choice.get("finish_reason") == "length":
            raise ModelError("the reply was cut off: the model's output limit is too small for these pages")
        try:
            return parse_json(choice["message"]["content"] or "")
        except ModelError as e:
            error = str(e)
    raise ModelError(error)


def schema_text() -> str:
    parts = {"fact": FactItem.model_json_schema(), "event": EventItem.model_json_schema()}
    values = Path(__file__).with_name("schema.py").read_text()
    return ("JSON Schema of one fact and one event:\n" + json.dumps(parts, ensure_ascii=False)
            + "\n\nThe checks your output has to pass, including the shape of each `value`:\n" + values)


def extract(pages: list[Path], source: dict, report: Callable[[str], None] = print) -> tuple[dict, list[str]]:
    """Return (payload, problems). An empty problem list means the payload can be stored."""
    rules = {"type": "text", "text": PROMPT.read_text() + "\n\n" + schema_text()}
    report(f"通读 {len(pages)} 页，列出报考单位")
    outline = ask([rules, {"type": "text", "text": (
        "All pages follow in order. List the programs only. Reply with JSON: {university (short ascii id), "
        "university_name, year (of entry), programs: [{slug, faculty, departments, route, term}]}")},
        *[p for i, path in enumerate(pages, 1) for p in ({"type": "text", "text": f"page {i}"}, picture(path, 900))]])
    payload = {k: outline.get(k) for k in ("university", "university_name", "year", "programs")}
    payload |= {"source": source, "facts": [], "events": []}
    programs = json.dumps(payload["programs"], ensure_ascii=False)

    for at in range(0, len(pages), PAGES_PER_CALL):
        chunk = list(enumerate(pages, 1))[at:at + PAGES_PER_CALL]
        report(f"读第 {chunk[0][0]}–{chunk[-1][0]} 页，共 {len(pages)} 页")
        found = ask([rules, {"type": "text", "text": (
            f"Programs of this document: {programs}\nExtract every fact and event printed on the pages below, and "
            "nothing you cannot see on them. Do not mark anything missing yet. Reply with JSON: {facts: [], events: []}")},
            *[p for i, path in chunk for p in ({"type": "text", "text": f"page {i}"}, picture(path, 1600))]])
        for part in ("facts", "events"):
            payload[part] += [x for x in found.get(part) or [] if isinstance(x, dict)]

    problems = problems_in(payload)
    for n in range(REPAIR_ROUNDS):
        if not problems:
            break
        report(f"第 {n + 1} 次修正：{len(problems)} 个问题")
        cited = sorted({x["page"] for part in ("facts", "events") for i, x in enumerate(payload[part])
                        if isinstance(x.get("page"), int) and 1 <= x["page"] <= len(pages)
                        and any(p.startswith(f"{part}.{i}.") or str(x.get("field") or x.get("kind")) in p for p in problems)})
        numbered = {part: dict(enumerate(payload[part])) for part in ("facts", "events")}
        fix = ask([rules, {"type": "text", "text": (
            f"Programs: {programs}\nCurrent items by index:\n{json.dumps(numbered, ensure_ascii=False)}\n\nProblems:\n"
            + "\n".join(problems[:80]) + "\n\nLook at the pages again and fix the cause. Never change a value only to pass "
            "a check. Mark a field missing only if no page prints it. Reply with JSON: {remove_facts: [index], "
            "remove_events: [index], add_facts: [], add_events: []}")},
            *[p for i in cited[:12] for p in ({"type": "text", "text": f"page {i}"}, picture(pages[i - 1], 1600))]])
        for part in ("facts", "events"):
            gone = set(fix.get(f"remove_{part}") or [])
            payload[part] = [x for i, x in enumerate(payload[part]) if i not in gone] + (fix.get(f"add_{part}") or [])
        problems = problems_in(payload)
    return payload, problems


