"""The whole path over HTTP: sign in, extract with a (fake) model, review, publish."""

import io
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlmodel import SQLModel

from v3 import server
from v3.ingest import ingest
from v3.models import open_db


@pytest.fixture
def client():
    with open_db() as s:
        SQLModel.metadata.drop_all(s.get_bind())
        SQLModel.metadata.create_all(s.get_bind())
    server.PUBLISHED.unlink(missing_ok=True)
    server.failures.clear()
    return TestClient(server.app)  # used without `with`: the start-up import of real data stays out of tests


@pytest.fixture
def desk(client, payload):
    with open_db() as s:
        ingest(s, payload)
    assert client.post("/api/login", json={"password": "correct horse"}).status_code == 200
    return client


@pytest.fixture
def model(monkeypatch):
    """A stand-in for a model vendor. Tests queue the replies and can read what was sent."""
    replies, seen = [], []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            seen.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            reply = replies.pop(0)
            if isinstance(reply, int):
                self.send_response(reply)
                self.end_headers()
                return
            text = reply if isinstance(reply, str) else "```json\n" + json.dumps(reply, ensure_ascii=False) + "\n```"
            body = json.dumps({"choices": [{"finish_reason": "stop", "message": {"content": text}}]}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_):
            pass

    http = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=http.serve_forever, daemon=True).start()
    monkeypatch.setenv("LLM_BASE_URL", f"http://127.0.0.1:{http.server_port}/v1")
    monkeypatch.setenv("LLM_API_KEY", "k")
    monkeypatch.setenv("LLM_MODEL", "m")
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    yield replies, seen
    http.shutdown()


def pdf(pages=9) -> bytes:
    out = io.BytesIO()
    ims = [Image.new("RGB", (300, 420), "white") for _ in range(pages)]
    ims[0].save(out, "PDF", save_all=True, append_images=ims[1:])
    return out.getvalue()


def wait(client, job_id):
    for _ in range(200):
        job = client.get(f"/api/desk/jobs/{job_id}").json()
        if job["status"] not in ("queued", "running"):
            return job
        time.sleep(0.05)
    raise AssertionError("the job never finished")


def cells(client):
    return client.get("/api/desk").json()["documents"][0]["cells"]


def decide(client, cell, status, **k):
    return client.post("/api/desk/decide", json={"document": "sample-2030", "key": cell["key"], "status": status} | k)


@pytest.mark.parametrize("method, path", [("get", "/api/desk"), ("post", "/api/desk/decide"), ("post", "/api/desk/publish"),
                                          ("post", "/api/desk/import"), ("post", "/api/desk/jobs"), ("get", "/api/desk/jobs/1"),
                                          ("put", "/api/desk/jobs/1"), ("get", f"/api/desk/pages/{'0' * 64}/1")])
def test_every_desk_route_needs_a_login(client, method, path):
    client.cookies.set("v3", f"{int(time.time()) + 999}.forged")
    assert getattr(client, method)(path).status_code == 401


def test_every_desk_route_is_covered_above():
    routes = {r.path for r in server.app.routes if r.path.startswith("/api/desk")}
    assert all(any(d.dependency is server.reviewer for d in r.dependencies)
               for r in server.app.routes if r.path in routes)


def test_wrong_passwords_are_slowed_down(client):
    codes = [client.post("/api/login", json={"password": "x"}).status_code for _ in range(11)]
    assert codes == [401] * 10 + [429]


def test_nothing_reaches_students_before_a_person_publishes(desk):
    assert desk.get("/published.json").json()["universities"] == []
    for c in cells(desk):
        if c["status"] == "draft":
            assert decide(desk, c, "confirmed").json()["status"] == "confirmed"
    assert desk.get("/published.json").json()["universities"] == []
    assert desk.post("/api/desk/publish").json() == {"programs": 2, "held_back": 0}
    assert desk.get("/published.json").json()["universities"][0]["name"] == "見本大学"


def test_publishing_holds_back_what_is_still_draft(desk):
    assert desk.post("/api/desk/publish").json()["programs"] == 0


def test_edit_undo_and_bad_edit(desk):
    fee = next(c for c in cells(desk) if c["name"] == "fee")
    assert decide(desk, fee, "edited", value={"amount_jpy": "many"}).status_code == 422
    edited = decide(desk, fee, "edited", value={"amount_jpy": 35000}, page=4, quote="検定料 35,000円").json()
    assert (edited["value"], edited["page"], edited["status"]) == ({"amount_jpy": 35000}, 4, "edited")
    assert edited["key"] != fee["key"]
    back = decide(desk, edited, "undo").json()
    assert (back["key"], back["value"], back["status"]) == (fee["key"], fee["value"], "draft")
    assert decide(desk, back, "undo").status_code == 422
    assert decide(desk, back, "needs_inquiry").status_code == 422  # a reason is required


def test_decisions_from_a_phone_can_be_imported_once(desk):
    a, b = [c for c in cells(desk) if c["status"] == "draft"][:2]
    assert decide(desk, a, "confirmed").status_code == 200
    batch = {"decisions": [{"key": a["key"], "status": "needs_inquiry", "note": "x"}, {"key": b["key"], "status": "confirmed"},
                           {"key": "nope", "status": "confirmed"}]}
    assert desk.post("/api/desk/import", json=batch).json() == {"already_decided": 1, "applied": 1, "unknown": 1}
    assert next(c for c in cells(desk) if c["key"] == a["key"])["status"] == "confirmed"


def outline(payload):
    return {k: payload[k] for k in ("university", "university_name", "year", "programs")}


def test_extraction_with_a_model_ends_in_drafts(client, model, payload):
    replies, seen = model
    client.post("/api/login", json={"password": "correct horse"})
    missing = [f for f in payload["facts"] if f.get("missing")]
    printed = [f for f in payload["facts"] if not f.get("missing")]
    replies += [outline(payload), 503, {"facts": printed, "events": payload["events"]}, "Sorry, here: {\"facts\": []}",
                {"facts": [], "events": []}, {"add_facts": missing}]
    job = client.post("/api/desk/jobs", data={"kind": "extract", "url": "https://example.ac.jp/a.pdf"},
                      files={"pdf": ("a.pdf", pdf())}).json()
    job = wait(client, job["id"])
    assert job["status"] == "done", job
    assert not replies and len(seen) == 6
    assert "neither extracted nor marked missing" in str(seen[-1])
    assert {c["status"] for c in cells(client)} == {"draft", "missing"}
    sha = client.get("/api/desk").json()["documents"][0]["sha256"]
    assert client.get(f"/api/desk/pages/{sha}/1").headers["content-type"] == "image/webp"
    assert client.get(f"/api/desk/pages/{sha}/99").status_code == 404


def test_what_the_model_cannot_fix_waits_for_a_person(client, model, payload):
    replies, _ = model
    client.post("/api/login", json={"password": "correct horse"})
    replies += [outline(payload)] + [{"facts": [], "events": []}] * 3 + [{}] * 2
    job = wait(client, client.post("/api/desk/jobs", data={"kind": "extract"}, files={"pdf": ("a.pdf", pdf())}).json()["id"])
    assert job["status"] == "needs_fix" and job["problems"]
    assert client.get("/api/desk").json()["documents"] == []  # nothing was stored
    fixed = client.put(f"/api/desk/jobs/{job['id']}", json=payload).json()
    assert fixed["status"] == "done"
    assert client.put(f"/api/desk/jobs/{job['id']}", json=payload).status_code == 409


def test_a_new_extraction_never_overwrites_reviewed_cells(desk, model, payload):
    decide(desk, cells(desk)[0], "confirmed")
    replies, _ = model
    replies += [outline(payload), {"facts": payload["facts"], "events": payload["events"]}] + [{"facts": [], "events": []}] * 2
    job = wait(desk, desk.post("/api/desk/jobs", data={"kind": "extract"}, files={"pdf": ("a.pdf", pdf())}).json()["id"])
    assert job["status"] == "needs_fix" and "already reviewed" in job["problems"][0]
    assert cells(desk)[0]["status"] == "confirmed"


def test_a_different_pdf_cannot_pass_as_the_source(desk):
    job = desk.post("/api/desk/jobs", data={"kind": "pages", "document": "sample-2030"}, files={"pdf": ("a.pdf", pdf(2))}).json()
    assert "不是同一份" in wait(desk, job["id"])["message"]
    job = desk.post("/api/desk/jobs", data={"kind": "pages", "document": "sample-2030"}, files={"pdf": ("a.html", b"<html>")}).json()
    assert "不是 PDF" in wait(desk, job["id"])["message"]
