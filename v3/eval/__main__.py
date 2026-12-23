"""python -m v3.eval — compare the extraction file with the reviewed claims.

--sync first copies your decisions from v3.review into the claims file, so one
review serves both the site and the gold standard.
"""

import argparse
import json
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

from sqlmodel import Session

from ..cells import load_cells
from ..claims import extraction_claims, normalise, to_claims
from ..ingest import prompt_version
from ..models import DEFAULT_DB, ROOT, open_db

HERE = Path(__file__).parent


def read_claims(path: Path) -> list[dict]:
    if not path.exists():  # nothing reviewed yet; --sync creates the file
        return []
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def write_claims(path: Path, claims: list[dict]) -> None:
    path.write_text("".join(json.dumps(c, ensure_ascii=False) + "\n" for c in claims))


def compare(gold: list[dict], extracted: dict, status: str) -> dict:
    """Compare claims that have `status`, one (program, topic) at a time."""
    wanted = {(s, c["topic"]): c for c in gold if c["status"] == status for s in c["scopes"]}
    by_topic, wrong, missed = defaultdict(Counter), [], []
    for (scope, topic), c in wanted.items():
        group = topic.split(".")[0].split("[")[0]
        if (scope, topic) not in extracted:
            missed.append((scope, topic, c["value"], None))
            by_topic[group]["missed"] += 1
        elif normalise(extracted[scope, topic]) == normalise(c["value"]):
            by_topic[group]["right"] += 1
        else:
            wrong.append((scope, topic, c["value"], extracted[scope, topic]))
            by_topic[group]["wrong"] += 1
    known = {(s, c["topic"]) for c in gold for s in c["scopes"]}
    return {"total": len(wanted), "right": len(wanted) - len(wrong) - len(missed), "wrong": wrong, "missed": missed,
            "extra": sorted(set(extracted) - known), "by_topic": by_topic}


def sync(session: Session, payload: dict, gold: list[dict]) -> int:
    """Write reviewed cells into the claims. A person's value always wins over an unreviewed one."""
    everyone = [p["slug"] for p in payload["programs"]]
    decided = [c for c in load_cells(session, payload["university"], payload["year"])
               if c.status in ("confirmed", "edited")]
    next_id = max((int(c["id"].rsplit("c", 1)[1]) for c in gold), default=0) + 1
    n = 0
    for cell in decided:
        scopes = cell.slugs or ["all"]
        for topic in dict.fromkeys(t for _, t, _ in to_claims(cell.name, cell.is_event, cell.value, scopes)):
            value = next(v for _, t, v in to_claims(cell.name, cell.is_event, cell.value, scopes) if t == topic)
            for c in gold:  # these programs are now covered by the reviewed claim
                if c["topic"] == topic:
                    c["scopes"] = [s for s in c["scopes"] if s not in scopes]
            gold.append({"id": f"{payload['university']}-{payload['year']}-c{next_id:03}",
                         "scopes": [s for s in everyone if s in scopes] or scopes, "topic": topic, "value": value,
                         "page": cell.first.page, "quote": cell.first.quote, "status": "confirmed"})
            next_id += 1
            n += 1
    gold[:] = [c for c in gold if c["scopes"]]
    return n


def report(result: dict, label: str) -> str:
    if not result["total"]:
        return f"{label}：0 条，无法计算"
    pct = 100 * result["right"] / result["total"]
    lines = [f"{label}：{result['right']}/{result['total']}（{pct:.1f}%），错 {len(result['wrong'])}，"
             f"漏 {len(result['missed'])}"]
    lines += [f"  错 {s} {t}：标准 {json.dumps(a, ensure_ascii=False)}，抽取 {json.dumps(b, ensure_ascii=False)}"
              for s, t, a, b in result["wrong"]]
    lines += [f"  漏 {s} {t}：标准 {json.dumps(a, ensure_ascii=False)}" for s, t, a, _ in result["missed"]]
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--name", default="meiji_2027", help="file name in v3/data and v3/eval")
    ap.add_argument("--sync", action="store_true")
    ap.add_argument("--save", metavar="NOTE", help="append the result to HISTORY.md")
    ap.add_argument("--db", type=Path, default=DEFAULT_DB)
    args = ap.parse_args()
    payload = json.loads((ROOT / "data" / f"{args.name}.json").read_text())
    gold_path = HERE / f"{args.name}.claims.jsonl"
    gold = read_claims(gold_path)
    if args.sync:
        with open_db(args.db) as session:
            print(f"已同步 {sync(session, payload, gold)} 条复审结果")
        write_claims(gold_path, gold)
    extracted = extraction_claims(payload)
    confirmed, unreviewed = (compare(gold, extracted, s) for s in ("confirmed", "unreviewed"))
    text = "\n".join([
        f"提示词版本 {prompt_version()}",
        report(confirmed, "准确率（对照人工确认的断言）"),
        report(unreviewed, "两次读取一致率（对照未复审的断言，不是准确率）"),
        f"清单里没有的断言：{len(confirmed['extra'])} 条，涉及 "
        + ("、".join(sorted({t.split('[')[0] for _, t in confirmed['extra']})) or "无"),
    ])
    print(text)
    for topic, n in sorted(confirmed["by_topic"].items()):
        print(f"  {topic:<14} 对 {n['right']} 错 {n['wrong']} 漏 {n['missed']}")
    if args.save:
        with (HERE / "HISTORY.md").open("a") as f:
            f.write(f"\n## {date.today()} {args.name}：{args.save}\n\n```\n{text}\n```\n")


if __name__ == "__main__":
    main()
