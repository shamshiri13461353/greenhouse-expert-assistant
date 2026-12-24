import asyncio
import hashlib
import sqlite3
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest
from fastapi.testclient import TestClient

import server


@pytest.fixture
def app_client(tmp_path, monkeypatch):
    db_path = tmp_path / "test.db"
    monkeypatch.setattr(server, "DB", str(db_path))
    with server.db() as con:
        con.execute(
            "INSERT INTO users(username,pwhash,name,created,role) VALUES(?,?,?,?,?)",
            ("admin-test", server.hash_pw("admin-password"), "مدیر آزمون", 1, "admin"),
        )
        con.execute(
            "INSERT INTO users(username,pwhash,name,created,role) VALUES(?,?,?,?,?)",
            ("expert-test", server.hash_pw("expert-password"), "کارشناس آزمون", 1, "expert"),
        )
        now = time.time()
        con.execute("INSERT INTO sessions(token_hash,user_id,created,expires) VALUES(?,?,?,?)", (hashlib.sha256(b"admin-token").hexdigest(), 1, now, now + 3600))
        con.execute("INSERT INTO sessions(token_hash,user_id,created,expires) VALUES(?,?,?,?)", (hashlib.sha256(b"expert-token").hexdigest(), 2, now, now + 3600))
        con.commit()
    with TestClient(server.app) as client:
        yield client


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def submit_case(client, client_uid="case-001"):
    payload = [{
        "client_uid": client_uid,
        "crop": "tomato",
        "stage": "fruiting",
        "diagnosis": "کمبود پتاسیم",
        "note": "نمونه آزمون",
        "image": "data:image/jpeg;base64," + ("A" * 40),
        "raw_ai": {
            "provider": "gemini",
            "model": "test-model",
            "analysis": {
                "image_notes": "حاشیه‌سوزی برگ",
                "diagnoses": [{"name": "کمبود پتاسیم", "confidence": 82}],
            },
            "expert_confirmed_diagnosis": {"name": "کمبود پتاسیم"},
        },
    }]
    response = client.post("/api/cases/submit", json=payload, headers=auth("expert-token"))
    assert response.status_code == 200
    return response.json()


def test_expert_cannot_access_admin_queue(app_client):
    submit_case(app_client)
    response = app_client.get("/api/admin/cases/pending", headers=auth("expert-token"))
    assert response.status_code == 403


def test_admin_approval_preserves_raw_ai_in_dataset(app_client):
    submit_case(app_client)
    pending = app_client.get("/api/admin/cases/pending", headers=auth("admin-token"))
    assert pending.status_code == 200
    case_id = pending.json()[0]["id"]

    reviewed = app_client.post(
        f"/api/admin/cases/{case_id}/review",
        json={"action": "approve", "diagnosis": "کمبود پتاسیم تأییدشده", "note": "بررسی مدیر"},
        headers=auth("admin-token"),
    )
    assert reviewed.status_code == 200

    dataset = app_client.get("/api/dataset", headers=auth("expert-token"))
    assert dataset.status_code == 200
    assert len(dataset.json()) == 1
    assert dataset.json()[0]["diagnosis"] == "کمبود پتاسیم تأییدشده"
    assert dataset.json()[0]["raw_ai"]["provider"] == "gemini"
    assert dataset.json()[0]["raw_ai"]["analysis"]["image_notes"] == "حاشیه‌سوزی برگ"


def test_rejected_case_never_enters_dataset_and_cannot_be_reviewed_twice(app_client):
    submit_case(app_client)
    pending = app_client.get("/api/admin/cases/pending", headers=auth("admin-token"))
    case_id = pending.json()[0]["id"]

    rejected = app_client.post(
        f"/api/admin/cases/{case_id}/review",
        json={"action": "reject", "note": "شواهد کافی نیست"},
        headers=auth("admin-token"),
    )
    assert rejected.status_code == 200
    second_review = app_client.post(
        f"/api/admin/cases/{case_id}/review",
        json={"action": "approve"},
        headers=auth("admin-token"),
    )
    assert second_review.status_code == 409
    dataset = app_client.get("/api/dataset", headers=auth("expert-token"))
    assert dataset.status_code == 200
    assert dataset.json() == []


def test_existing_dataset_schema_is_migrated_additively(tmp_path, monkeypatch):
    db_path = tmp_path / "legacy.db"
    with sqlite3.connect(db_path) as con:
        con.execute(
            """CREATE TABLE dataset(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER, client_uid TEXT, crop TEXT, stage TEXT,
                diagnosis TEXT, note TEXT, image TEXT, created REAL, synced REAL,
                UNIQUE(user_id,client_uid)
            )"""
        )
    monkeypatch.setattr(server, "DB", str(db_path))
    with server.db() as con:
        columns = {row[1] for row in con.execute("PRAGMA table_info(dataset)")}
    assert "raw_ai" in columns


def test_logout_revokes_persistent_session(app_client):
    response = app_client.post("/api/logout", headers=auth("expert-token"))
    assert response.status_code == 200
    after_logout = app_client.get("/api/visits", headers=auth("expert-token"))
    assert after_logout.status_code == 401


def test_cors_does_not_allow_arbitrary_origins_by_default(app_client):
    response = app_client.options(
        "/api/login",
        headers={
            "Origin": "https://untrusted.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert "access-control-allow-origin" not in response.headers


def test_public_health_reports_backend_and_ai_readiness_without_secrets(app_client, monkeypatch):
    monkeypatch.setenv("DK_AI_PROVIDER", "openai")
    monkeypatch.setenv("DK_AI_API_KEY", "health-secret-key")
    monkeypatch.setenv("DK_AI_MODEL", "gpt-health-test")
    response = app_client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {
        "ok": True,
        "service": "greenhouse-diagnostic-assistant",
        "ai_configured": True,
        "provider": "openai",
        "model": "gpt-health-test",
    }
    assert "health-secret-key" not in response.text


def test_ai_proxy_uses_server_key_and_returns_only_provider_metadata(app_client, monkeypatch):
    monkeypatch.setenv("DK_AI_PROVIDER", "openai")
    monkeypatch.setenv("DK_AI_API_KEY", "server-secret-test-key")
    monkeypatch.setenv("DK_AI_MODEL", "gpt-test-model")
    captured = {}

    async def fake_generate(url, headers, payload):
        captured.update(url=url, headers=headers, payload=payload)
        return {"choices": [{"message": {"content": '{"diagnoses": []}'}}]}

    monkeypatch.setattr(server, "_ai_generate", fake_generate)
    status = app_client.get("/api/ai/status", headers=auth("expert-token"))
    assert status.status_code == 200
    assert status.json() == {"configured": True, "provider": "openai", "model": "gpt-test-model"}
    assert "key" not in status.text and "server-secret-test-key" not in status.text

    response = app_client.post(
        "/api/ai/analyze",
        json={"prompt": "لطفاً تصویر گیاه را با توجه به زمینه گلخانه تحلیل کن.", "images": ["A" * 64], "detail": "high"},
        headers=auth("expert-token"),
    )
    assert response.status_code == 200
    assert response.json()["text"] == '{"diagnoses": []}'
    assert captured["headers"]["Authorization"] == "Bearer server-secret-test-key"
    assert captured["payload"]["model"] == "gpt-test-model"
    assert "server-secret-test-key" not in response.text


def test_ai_proxy_requires_login_and_rejects_oversized_images(app_client, monkeypatch):
    monkeypatch.setenv("DK_AI_PROVIDER", "openai")
    monkeypatch.setenv("DK_AI_API_KEY", "server-secret-test-key")
    unauth = app_client.post(
        "/api/ai/analyze",
        json={"prompt": "لطفاً تصویر گیاه را با توجه به زمینه گلخانه تحلیل کن.", "images": ["A" * 64]},
    )
    assert unauth.status_code == 401
    oversized = app_client.post(
        "/api/ai/analyze",
        json={"prompt": "لطفاً تصویر گیاه را با توجه به زمینه گلخانه تحلیل کن.", "images": ["A" * 5_500_001]},
        headers=auth("expert-token"),
    )
    assert oversized.status_code == 413


def test_admin_bootstrap_requires_complete_environment_credentials(tmp_path, monkeypatch):
    db_path = tmp_path / "admin-bootstrap.db"
    monkeypatch.setattr(server, "DB", str(db_path))
    monkeypatch.setenv("DK_ADMIN_USERNAME", "initial-admin")
    monkeypatch.setenv("DK_ADMIN_PASSWORD", "strong-admin-password")
    server.setup_admin()
    with server.db() as con:
        row = con.execute("SELECT role FROM users WHERE username=?", ("initial-admin",)).fetchone()
    assert row["role"] == "admin"

    monkeypatch.delenv("DK_ADMIN_PASSWORD")
    with pytest.raises(RuntimeError):
        server.setup_admin()


def test_registration_rejects_oversized_display_name(app_client):
    response = app_client.post(
        "/api/register",
        json={"username": "bounded-name", "password": "secure-password", "name": "x" * 121},
    )
    assert response.status_code == 422


def test_public_registration_is_throttled_per_source_ip(app_client):
    for index in range(5):
        response = app_client.post(
            "/api/register",
            json={"username": f"new-expert-{index}", "password": "secure-password", "name": "کارشناس"},
        )
        assert response.status_code == 200
        assert response.json()["role"] == "expert"
    blocked = app_client.post(
        "/api/register",
        json={"username": "another-expert", "password": "secure-password", "name": "کارشناس"},
    )
    assert blocked.status_code == 429


def test_login_normalizes_username_whitespace(app_client):
    response = app_client.post(
        "/api/login",
        json={"username": " expert-test ", "password": "expert-password"},
    )
    assert response.status_code == 200
    assert response.json()["role"] == "expert"


def test_login_is_throttled_after_repeated_failures(app_client):
    for _ in range(10):
        response = app_client.post("/api/login", json={"username": "missing-user", "password": "wrong-password"})
        assert response.status_code == 401
    blocked = app_client.post("/api/login", json={"username": "missing-user", "password": "wrong-password"})
    assert blocked.status_code == 429


def test_gemini_proxy_uses_google_key_header(app_client, monkeypatch):
    monkeypatch.setenv("DK_AI_PROVIDER", "gemini")
    monkeypatch.setenv("DK_AI_API_KEY", "google-server-secret")
    monkeypatch.delenv("DK_AI_MODEL", raising=False)
    captured = {}

    async def fake_generate(url, headers, payload):
        captured.update(url=url, headers=headers, payload=payload)
        return {"candidates": [{"content": {"parts": [{"text": '{"diagnoses": []}'}]}}]}

    monkeypatch.setattr(server, "_ai_generate", fake_generate)
    response = app_client.post(
        "/api/ai/analyze",
        json={"prompt": "لطفاً تصویر گیاه را با توجه به زمینه گلخانه تحلیل کن.", "images": ["B" * 64]},
        headers=auth("expert-token"),
    )
    assert response.status_code == 200
    assert response.json()["model"] == "gemini-2.5-flash"
    assert captured["headers"]["x-goog-api-key"] == "google-server-secret"
    assert "key=" not in captured["url"]


def test_ai_proxy_enforces_per_user_hourly_quota(app_client, monkeypatch):
    monkeypatch.setenv("DK_AI_PROVIDER", "openai")
    monkeypatch.setenv("DK_AI_API_KEY", "quota-test-key")
    monkeypatch.setenv("DK_AI_MAX_CALLS_PER_HOUR", "1")

    async def fake_generate(url, headers, payload):
        return {"choices": [{"message": {"content": '{"diagnoses": []}'}}]}

    monkeypatch.setattr(server, "_ai_generate", fake_generate)
    request = {
        "prompt": "لطفاً تصویر گیاه را با توجه به زمینه گلخانه تحلیل کن.",
        "images": ["C" * 64],
    }
    first = app_client.post("/api/ai/analyze", json=request, headers=auth("expert-token"))
    second = app_client.post("/api/ai/analyze", json=request, headers=auth("expert-token"))
    assert first.status_code == 200
    assert second.status_code == 429


def test_custom_ai_provider_rejects_plain_http_remote_hosts(monkeypatch):
    monkeypatch.setenv("DK_AI_PROVIDER", "custom")
    monkeypatch.setenv("DK_AI_API_KEY", "custom-secret")
    monkeypatch.setenv("DK_AI_MODEL", "vision-model")
    monkeypatch.setenv("DK_AI_BASE_URL", "http://169.254.169.254/latest")
    assert server.ai_server_config() is None


def test_custom_ai_provider_accepts_allowlisted_https_endpoint(monkeypatch):
    monkeypatch.setenv("DK_AI_PROVIDER", "custom")
    monkeypatch.setenv("DK_AI_API_KEY", "custom-secret")
    monkeypatch.setenv("DK_AI_MODEL", "vision-model")
    monkeypatch.setenv("DK_AI_BASE_URL", "https://api.example.test/v1")
    monkeypatch.setenv("DK_AI_ALLOWED_HOSTS", "api.example.test")
    cfg = server.ai_server_config()
    assert cfg["base_url"] == "https://api.example.test/v1"
    assert cfg["key"] == "custom-secret"


def test_custom_ai_provider_rejects_unallowlisted_https_endpoint(monkeypatch):
    monkeypatch.setenv("DK_AI_PROVIDER", "custom")
    monkeypatch.setenv("DK_AI_API_KEY", "custom-secret")
    monkeypatch.setenv("DK_AI_MODEL", "vision-model")
    monkeypatch.setenv("DK_AI_BASE_URL", "https://169.254.169.254/latest")
    monkeypatch.delenv("DK_AI_ALLOWED_HOSTS", raising=False)
    assert server.ai_server_config() is None


def test_custom_ai_provider_rejects_query_string_in_base_url(monkeypatch):
    monkeypatch.setenv("DK_AI_PROVIDER", "custom")
    monkeypatch.setenv("DK_AI_API_KEY", "custom-secret")
    monkeypatch.setenv("DK_AI_MODEL", "vision-model")
    monkeypatch.setenv("DK_AI_BASE_URL", "https://api.example.test/v1?key=leaked")
    monkeypatch.setenv("DK_AI_ALLOWED_HOSTS", "api.example.test")
    assert server.ai_server_config() is None


def test_public_assets_are_served_without_exposing_backend_files(app_client):
    index = app_client.get("/")
    assert index.status_code == 200
    assert "دستیار" in index.text
    assert app_client.get("/script.js").status_code == 200
    assert app_client.get("/server.py").status_code == 404
    assert app_client.get("/server.db").status_code == 404


def test_a2wsgi_adapter_exposes_asgi_app_as_wsgi():
    from a2wsgi import ASGIMiddleware
    from wsgiref.util import setup_testing_defaults
    from io import BytesIO

    async def tiny_asgi(scope, receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": [(b"content-type", b"text/plain")]})
        await send({"type": "http.response.body", "body": b"passenger-ok"})

    environ = {}
    setup_testing_defaults(environ)
    environ["PATH_INFO"] = "/"
    environ["REQUEST_METHOD"] = "GET"
    environ["wsgi.input"] = BytesIO(b"")
    result = {}
    def start_response(status, headers, exc_info=None):
        result["status"] = status
        result["headers"] = headers
    body = b"".join(ASGIMiddleware(tiny_asgi)(environ, start_response))
    assert result["status"].startswith("200")
    assert body == b"passenger-ok"


def test_global_request_body_limit_returns_413(app_client, monkeypatch):
    monkeypatch.setattr(server, "MAX_REQUEST_BODY_BYTES", 100)
    response = app_client.post("/api/login", content=b"x" * 101, headers={"content-type": "application/json"})
    assert response.status_code == 413


def test_global_request_body_limit_also_covers_chunked_requests(monkeypatch):
    monkeypatch.setattr(server, "MAX_REQUEST_BODY_BYTES", 100)
    received = iter([
        {"type": "http.request", "body": b"x" * 60, "more_body": True},
        {"type": "http.request", "body": b"x" * 60, "more_body": False},
    ])
    sent = []

    async def receive():
        return next(received)

    async def send(message):
        sent.append(message)

    async def app(scope, receive, send):
        while True:
            message = await receive()
            if not message.get("more_body"):
                break
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    scope = {"type": "http", "headers": [(b"content-type", b"application/json")]}
    asyncio.run(server.RequestSizeLimitMiddleware(app)(scope, receive, send))
    assert sent[0]["status"] == 413
    assert b"413" not in sent[1].get("body", b"")  # JSON error body is emitted by middleware


def test_ai_provider_response_body_is_size_limited(monkeypatch):
    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self, size=-1):
            assert size == 17
            return b"x" * size

    class FakeOpener:
        def open(self, request, timeout):
            assert timeout == 90
            return FakeResponse()

    monkeypatch.setattr(server, "MAX_AI_PROVIDER_RESPONSE_BYTES", 16)
    monkeypatch.setattr(server.urllib.request, "build_opener", lambda *_: FakeOpener())

    with pytest.raises(server.HTTPException) as exc:
        server._ai_http_post("https://provider.example/v1/chat/completions", {}, {})
    assert exc.value.status_code == 502


def test_admin_bootstrap_rotates_existing_admin_password(monkeypatch, app_client):
    monkeypatch.setenv("DK_ADMIN_USERNAME", "initial-admin")
    monkeypatch.setenv("DK_ADMIN_PASSWORD", "first-secure-password")
    server.setup_admin()
    monkeypatch.setenv("DK_ADMIN_PASSWORD", "second-secure-password")
    server.setup_admin()

    new_login = app_client.post(
        "/api/login",
        json={"username": "initial-admin", "password": "second-secure-password"},
    )
    old_login = app_client.post(
        "/api/login",
        json={"username": "initial-admin", "password": "first-secure-password"},
    )
    assert new_login.status_code == 200
    assert old_login.status_code == 401

