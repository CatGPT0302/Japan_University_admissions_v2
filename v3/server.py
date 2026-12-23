"""python -m v3.server — the student site, the review desk and their API in one process.

ADMIN_PASSWORD  opens the review desk. Without it the server makes one up and prints it.
V3_LOCAL        where the database, PDFs and page images live (default v3/local).
LLM_*           see v3/extract.py. Optional: only needed for extraction by a model.
"""

import hashlib
import hmac
import json
import os
import secrets
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal, Optional
from urllib.parse import urlparse

import httpx
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel, ValidationError
from sqlmodel import select

from .cells import Cell, cell_out, document_out, load_cells
from .extract import ModelError, configured, extract
from .images import image_path, render
from .ingest import IngestError, ingest, problems_in, prompt_version
from .models import LOCAL, ROOT, Job, SourceDocument, now, open_db
from .publish import build
from .review import apply_decisions, decide, undo

WEB = ROOT / "web" / "dist"
PUBLISHED = LOCAL / "published.json"
MAX_PDF = 60 * 1024 * 1024
WEEK = 7 * 24 * 3600
PASSWORD = os.environ.get("ADMIN_PASSWORD") or secrets.token_urlsafe(9)
SECRET = hashlib.sha256(b"v3-session" + PASSWORD.encode()).digest()
failures: deque[float] = deque()  # times of recent wrong passwords
worker = ThreadPoolExecutor(1)  # jobs run one after another


@asynccontextmanager
async def lifespan(_: FastAPI):
    with open_db() as s:
        for job in s.exec(select(Job).where(Job.status.in_(["queued", "running"]))).all():
            job.status, job.message = "failed", "服务重启，任务中断了。请重新开始"
            s.add(job)
        s.commit()
        if not s.exec(select(SourceDocument)).first():
            for path in sorted((ROOT / "data").glob("*.json")):
                ingest(s, json.loads(path.read_text()), prompt_version())
    if not os.environ.get("ADMIN_PASSWORD"):
        print(f"审核台密码（本次有效）：{PASSWORD}", flush=True)
    yield


app = FastAPI(title="admissions v3", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "same-origin"
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


# ── Signing in ──────────────────────────────────────────────

def sign(expires: int) -> str:
    return f"{expires}.{hmac.new(SECRET, str(expires).encode(), hashlib.sha256).hexdigest()}"


def reviewer(request: Request) -> None:
    token = request.cookies.get("v3", "")
    expires = token.split(".")[0]
    if not (expires.isdigit() and int(expires) > time.time() and hmac.compare_digest(token.encode(), sign(int(expires)).encode())):
        raise HTTPException(401, "请先登录")


class Login(BaseModel):
    password: str


@app.post("/api/login")
def login(body: Login, request: Request, response: Response) -> dict:
    while failures and failures[0] < time.time() - 600:
        failures.popleft()
    if len(failures) >= 10:
        raise HTTPException(429, "密码错误次数太多，10 分钟后再试")
    if not hmac.compare_digest(body.password.encode(), PASSWORD.encode()):
        failures.append(time.time())
        raise HTTPException(401, "密码不对")
    https = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
    response.set_cookie("v3", sign(int(time.time()) + WEEK), max_age=WEEK, httponly=True, samesite="strict", secure=https)
    return {"ok": True}


@app.post("/api/logout")
def logout(response: Response) -> dict:
    response.delete_cookie("v3")
    return {"ok": True}


# ── Public ──────────────────────────────────────────────────

@app.get("/api/health")
def health() -> dict:
    return {"ok": True}


@app.get("/published.json")
def published() -> Response:
    if PUBLISHED.exists():
        return FileResponse(PUBLISHED, media_type="application/json", headers={"Cache-Control": "no-cache"})
    return JSONResponse({"preview": False, "generated_at": now(), "universities": []})


# ── Reviewing ───────────────────────────────────────────────

desk = Depends(reviewer)


def job_out(job: Job) -> dict:
    return job.model_dump(exclude={"payload"})


@app.get("/api/desk", dependencies=[desk])
def overview() -> dict:
    with open_db() as s:
        documents = [document_out(s, d) for d in s.exec(select(SourceDocument).order_by(SourceDocument.university)).all()]
        for d in documents:
            d["pages_ready"] = image_path(d["sha256"], d["page_count"]).exists()
        jobs = [job_out(j) for j in s.exec(select(Job).order_by(Job.id.desc()).limit(10)).all()]
    live = json.loads(PUBLISHED.read_text()) if PUBLISHED.exists() else {"universities": [], "generated_at": None}
    return {"documents": documents, "jobs": jobs, "model": os.environ.get("LLM_MODEL") if configured() else None,
            "published": {"at": live["generated_at"], "programs": sum(len(u["programs"]) for u in live["universities"])}}


class Decision(BaseModel):
    document: str
    key: str
    status: Literal["confirmed", "edited", "needs_inquiry", "undo"]
    value: Any = None
    note: Optional[str] = None
    page: Optional[int] = None
    quote: Optional[str] = None


def find_cell(session, document: str, key: str) -> Cell:
    university, _, year = document.rpartition("-")
    for cell in load_cells(session, university, int(year) if year.isdigit() else 0):
        if cell.key == key:
            return cell
    raise HTTPException(404, "找不到这一格，可能已经在别处改过。请刷新")


def words(e: Exception) -> str:
    if isinstance(e, ValidationError):
        return "；".join(f"{'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors()[:4])
    return str(e)


@app.post("/api/desk/decide", dependencies=[desk])
def decide_cell(d: Decision) -> dict:
    with open_db() as s:
        cell = find_cell(s, d.document, d.key)
        row = (type(cell.first), cell.first.id)
        try:
            if d.status == "undo":
                if cell.status not in ("confirmed", "edited", "needs_inquiry"):
                    raise ValueError("这一格还没有决定过")
                undo(s, cell)
            elif cell.status == "missing" and d.status == "confirmed":
                raise ValueError("原文没有的内容不用确认。如果原文其实写了，请用修改")
            else:
                decide(s, cell, d.status, d.value, d.note, d.page, d.quote)
        except (ValueError, TypeError) as e:
            raise HTTPException(422, words(e)) from None
        university, year = cell.source
        # An edit can change the page or the quote, and with them the key.
        after = next(c for c in load_cells(s, university, year) if row in [(type(r), r.id) for r in c.rows])
        return cell_out(after)


class Decisions(BaseModel):
    decisions: list[dict]


@app.post("/api/desk/import", dependencies=[desk])
def import_decisions(body: Decisions) -> dict:
    with open_db() as s:
        try:
            return apply_decisions(s, body.decisions)
        except (ValueError, TypeError) as e:
            raise HTTPException(422, words(e)) from None


@app.post("/api/desk/publish", dependencies=[desk])
def publish() -> dict:
    with open_db() as s:
        data = build(s)
    held_back = data.pop("_held_back")
    temporary = PUBLISHED.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    temporary.replace(PUBLISHED)  # a student never sees a half-written file
    return {"programs": sum(len(u["programs"]) for u in data["universities"]), "held_back": len(held_back)}


@app.get("/api/desk/pages/{sha256}/{page}", dependencies=[desk])
def page_image(sha256: str, page: int) -> FileResponse:
    if not (len(sha256) == 64 and sha256.isalnum()):
        raise HTTPException(404)
    original = image_path(sha256, page)
    small = original.with_suffix(".webp")
    if not small.exists():
        if not original.exists():
            raise HTTPException(404, "还没有这一页的图像")
        with Image.open(original) as im:
            im = im.convert("RGB")
            im.thumbnail((1700, 3400))
            im.save(small, quality=80)
    return FileResponse(small, headers={"Cache-Control": "private, max-age=604800"})


# ── PDFs and extraction ─────────────────────────────────────

def update(job_id: int, **changes) -> None:
    with open_db() as s:
        job = s.get(Job, job_id)
        for k, v in changes.items():
            setattr(job, k, v)
        job.updated_at = now()
        s.add(job)
        s.commit()


def fetch(url: str) -> bytes:
    if urlparse(url).scheme != "https":
        raise ValueError("只能下载 https 开头的网址")
    data = bytearray()
    with httpx.stream("GET", url, follow_redirects=True, timeout=60, headers={"User-Agent": "Mozilla/5.0"}) as r:
        r.raise_for_status()
        for chunk in r.iter_bytes():
            data += chunk
            if len(data) > MAX_PDF:
                raise ValueError("文件超过 60 MB")
    return bytes(data)


def save_pdf(data: bytes) -> tuple[str, Path]:
    if not data.startswith(b"%PDF"):
        raise ValueError("这不是 PDF 文件。有些大学会挡住服务器下载，请自己下载后上传")
    sha = hashlib.sha256(data).hexdigest()
    path = LOCAL / "pdf" / f"{sha}.pdf"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return sha, path


def run_job(job_id: int, data: Optional[bytes], expected: str) -> None:
    try:
        with open_db() as s:
            job = s.get(Job, job_id)
            kind, url = job.kind, job.url
        update(job_id, status="running", message="下载 PDF" if data is None else "保存 PDF")
        sha, path = save_pdf(data if data is not None else fetch(url))
        if expected and sha != expected:
            raise ValueError("这份 PDF 和抽取时用的不是同一份。大学可能更新了要项，需要重新抽取")
        update(job_id, sha256=sha, message="把页面转成图像")
        pages = render(path)
        if kind == "pages":
            return update(job_id, status="done", message=f"{len(pages)} 页图像准备好了")
        source = {"url": url, "sha256": sha, "page_count": len(pages), "fetched_at": now()[:10]}
        payload, problems = extract(pages, source, lambda text: update(job_id, message=text))
        store(job_id, payload, problems)
    except httpx.HTTPError as e:
        update(job_id, status="failed", message=f"大学网站没有给出 PDF，请自己下载后上传（{type(e).__name__}: {e}）"[:500])
    except (ValueError, ModelError, IngestError) as e:
        update(job_id, status="failed", message=str(e)[:500])
    except Exception as e:  # a job must never stay "running"
        update(job_id, status="failed", message=f"程序出错：{type(e).__name__}: {e}"[:500])
        raise


def store(job_id: int, payload: dict, problems: list[str]) -> None:
    if not problems:
        try:
            with open_db() as s:
                counts = ingest(s, payload, prompt_version())
            return update(job_id, status="done", payload=payload, problems=[], title=payload["university_name"],
                          message=f"{counts['programs']} 个报考单位、{counts['cells']} 格草稿，等人复审")
        except IngestError as e:
            problems = str(e).splitlines()
    update(job_id, status="needs_fix", payload=payload, problems=problems, message=f"还有 {len(problems)} 个问题要人来改")


@app.post("/api/desk/jobs", dependencies=[desk])
def start_job(kind: Literal["pages", "extract"] = Form(), url: str = Form(""), document: str = Form(""),
              pdf: Optional[UploadFile] = File(None)) -> dict:
    expected, title = "", pdf.filename if pdf else url
    if kind == "pages":
        university, _, year = document.rpartition("-")
        with open_db() as s:
            doc = s.exec(select(SourceDocument).where(SourceDocument.university == university,
                                                      SourceDocument.year == int(year or 0))).first()
        if not doc:
            raise HTTPException(404, "没有这所大学")
        url, expected, title = doc.url, doc.sha256, f"{doc.university_name} 原文图像"
    elif not configured():
        raise HTTPException(409, "还没有设置模型。设置 LLM_BASE_URL、LLM_API_KEY、LLM_MODEL 后重启")
    if not pdf and not url:
        raise HTTPException(422, "给一个 PDF 文件或网址")
    data = pdf.file.read(MAX_PDF + 1) if pdf else None
    if data and len(data) > MAX_PDF:
        raise HTTPException(413, "文件超过 60 MB")
    with open_db() as s:
        job = Job(kind=kind, title=title or "", url=url, message="排队中")
        s.add(job)
        s.commit()
        s.refresh(job)
        out = job_out(job)
    worker.submit(run_job, out["id"], data, expected)
    return out


@app.get("/api/desk/jobs/{job_id}", dependencies=[desk])
def job_detail(job_id: int) -> dict:
    with open_db() as s:
        job = s.get(Job, job_id)
        if not job:
            raise HTTPException(404)
        return job.model_dump()


@app.put("/api/desk/jobs/{job_id}", dependencies=[desk])
def fix_job(job_id: int, payload: dict) -> dict:
    """Store an extraction after a person repaired what the model could not."""
    if job_detail(job_id)["status"] != "needs_fix":
        raise HTTPException(409, "这个任务不需要修改")
    store(job_id, payload, problems_in(payload))
    return {k: v for k, v in job_detail(job_id).items() if k != "payload"}


if WEB.exists():
    app.mount("/", StaticFiles(directory=WEB, html=True))


def main() -> None:
    import uvicorn

    uvicorn.run(app, host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 8000)))


if __name__ == "__main__":
    main()
