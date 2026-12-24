"""دستیار کارشناس — بک‌اند فاز A با گردش تأیید پرونده‌ها."""
import sqlite3, json, hashlib, os, time, secrets, asyncio, base64, urllib.request, urllib.error
from urllib.parse import urlsplit
from fastapi import FastAPI, HTTPException, Depends, Header, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import JSONResponse
from typing import Optional
from contextlib import asynccontextmanager
from pydantic import BaseModel, Field

BASE_DIR = os.path.dirname(__file__)
PUBLIC_DIR = os.path.join(BASE_DIR, "public")
DB = os.path.join(BASE_DIR, "server.db")
@asynccontextmanager
async def lifespan(app: FastAPI):
    setup_admin()
    yield


app = FastAPI(title="Dastyar Karshenas Backend", lifespan=lifespan)
CORS_ORIGINS = [x.strip() for x in os.getenv("DK_CORS_ORIGINS", "").split(",") if x.strip()]
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["GET", "POST", "DELETE", "OPTIONS"], allow_headers=["Authorization", "Content-Type"])

MAX_REQUEST_BODY_BYTES = max(1_000_000, min(int(os.getenv("DK_MAX_REQUEST_BODY_BYTES", "20000000")), 100_000_000))

class _RequestTooLarge(Exception):
    pass


class RequestSizeLimitMiddleware:
    """Enforce the request-body cap even when Content-Length is absent/chunked."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        raw_length = next(
            (value.decode("latin-1") for key, value in scope.get("headers", []) if key.lower() == b"content-length"),
            None,
        )
        if raw_length is not None:
            try:
                content_length = int(raw_length)
            except ValueError:
                await self._reject(send, 400, "هدر اندازه درخواست نامعتبر است.")
                return
            if content_length < 0 or content_length > MAX_REQUEST_BODY_BYTES:
                await self._reject(send, 413, "حجم درخواست از سقف مجاز بیشتر است.")
                return

        received = 0
        response_started = False

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > MAX_REQUEST_BODY_BYTES:
                    raise _RequestTooLarge()
            return message

        async def tracked_send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except _RequestTooLarge:
            if not response_started:
                await self._reject(send, 413, "حجم درخواست از سقف مجاز بیشتر است.")

    @staticmethod
    async def _reject(send, status, detail):
        body = json.dumps({"detail": detail}, ensure_ascii=False).encode("utf-8")
        await send({
            "type": "http.response.start",
            "status": status,
            "headers": [(b"content-type", b"application/json; charset=utf-8"), (b"content-length", str(len(body)).encode("ascii"))],
        })
        await send({"type": "http.response.body", "body": body})



app.add_middleware(RequestSizeLimitMiddleware)


def db():
    c = sqlite3.connect(DB)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON")
    c.execute("""CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, pwhash TEXT, name TEXT, created REAL)""")
    cols = {r[1] for r in c.execute("PRAGMA table_info(users)")}
    if "role" not in cols: c.execute("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'expert'")
    c.execute("""CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL,created REAL NOT NULL,expires REAL NOT NULL,revoked REAL,FOREIGN KEY(user_id) REFERENCES users(id))""")
    c.execute("CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires)")
    c.execute("""CREATE TABLE IF NOT EXISTS login_attempts(identity TEXT PRIMARY KEY,attempts INTEGER NOT NULL,window_start REAL NOT NULL,locked_until REAL NOT NULL DEFAULT 0)""")
    c.execute("""CREATE TABLE IF NOT EXISTS ai_usage_limits(user_id INTEGER PRIMARY KEY,window_start REAL NOT NULL,calls INTEGER NOT NULL,images INTEGER NOT NULL,FOREIGN KEY(user_id) REFERENCES users(id))""")
    c.execute("""CREATE TABLE IF NOT EXISTS visits(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,client_uid TEXT,gh_name TEXT,crop TEXT,stage TEXT,env TEXT,symptoms TEXT,diagnoses TEXT,ai_labels TEXT,created REAL,synced REAL,UNIQUE(user_id,client_uid))""")
    c.execute("""CREATE TABLE IF NOT EXISTS dataset(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,client_uid TEXT,crop TEXT,stage TEXT,diagnosis TEXT,note TEXT,image TEXT,raw_ai TEXT NOT NULL DEFAULT '{}',created REAL,synced REAL,UNIQUE(user_id,client_uid))""")
    dataset_cols = {r[1] for r in c.execute("PRAGMA table_info(dataset)")}
    if "raw_ai" not in dataset_cols:
        c.execute("ALTER TABLE dataset ADD COLUMN raw_ai TEXT NOT NULL DEFAULT '{}'")
    c.execute("""CREATE TABLE IF NOT EXISTS case_submissions(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,client_uid TEXT NOT NULL,crop TEXT NOT NULL,stage TEXT DEFAULT '',diagnosis TEXT NOT NULL,note TEXT DEFAULT '',image TEXT NOT NULL,raw_ai TEXT DEFAULT '{}',status TEXT NOT NULL DEFAULT 'pending',reviewer_id INTEGER,reviewed_at REAL,review_note TEXT DEFAULT '',created REAL NOT NULL,UNIQUE(user_id,client_uid))""")
    c.execute("CREATE INDEX IF NOT EXISTS idx_cases_status_created ON case_submissions(status,created)")
    c.commit()
    return c

def hash_pw(pw: str) -> str:
    salt = secrets.token_bytes(16)
    rounds = 310000
    digest = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, rounds)
    return f"pbkdf2${rounds}${salt.hex()}${digest.hex()}"

def verify_pw(pw: str, stored: str) -> bool:
    # پشتیبانی از هش SHA256 نسخه قبلی و ارتقای خودکار آن پس از ورود موفق.
    if stored.startswith("pbkdf2$"):
        try:
            _, rounds, salt_hex, digest_hex = stored.split("$", 3)
            digest = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt_hex), int(rounds)).hex()
            return secrets.compare_digest(digest, digest_hex)
        except Exception:
            return False
    legacy = hashlib.sha256(("dk-salt-" + pw).encode()).hexdigest()
    return secrets.compare_digest(legacy, stored)

def auth(authorization: str = Header(default="")):
    scheme, _, tok = authorization.partition(" ")
    if scheme.lower() != "bearer" or not tok.strip():
        raise HTTPException(401, "توکن نامعتبر یا منقضی است — دوباره وارد شوید.")
    token_hash = hashlib.sha256(tok.strip().encode()).hexdigest()
    with db() as con:
        row = con.execute(
            """SELECT u.id,u.role FROM sessions s
               JOIN users u ON u.id=s.user_id
               WHERE s.token_hash=? AND s.revoked IS NULL AND s.expires>?""",
            (token_hash, time.time()),
        ).fetchone()
    if not row: raise HTTPException(401, "توکن نامعتبر یا منقضی است — دوباره وارد شوید.")
    return dict(row)

def admin(user=Depends(auth)):
    if user["role"] != "admin": raise HTTPException(403, "این بخش فقط برای مدیر سامانه قابل دسترسی است.")
    return user

class Cred(BaseModel):
    username: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=200)
    name: str = Field(default="", max_length=120)
class VisitIn(BaseModel):
    client_uid: str = Field(min_length=1, max_length=120)
    gh_name: str = Field(default="", max_length=120)
    crop: str = Field(min_length=1, max_length=80)
    stage: str = Field(default="", max_length=80)
    env: dict = Field(default_factory=dict)
    symptoms: list = Field(default_factory=list)
    diagnoses: list = Field(default_factory=list)
    ai_labels: list = Field(default_factory=list)
class CaseIn(BaseModel):
    client_uid: str = Field(min_length=1, max_length=120)
    crop: str = Field(min_length=1, max_length=80)
    stage: str = Field(default="", max_length=80)
    diagnosis: str = Field(min_length=1, max_length=300)
    note: str = Field(default="", max_length=2000)
    image: str = Field(min_length=20, max_length=6000000)
    raw_ai: dict = Field(default_factory=dict)
class AIAnalyzeIn(BaseModel):
    prompt: str = Field(min_length=30, max_length=20000)
    images: list[str] = Field(min_length=1, max_length=3)
    detail: str = "low"

class ReviewIn(BaseModel):
    action: str = Field(min_length=1, max_length=10)
    diagnosis: Optional[str] = Field(default=None, max_length=300)
    note: str = Field(default="", max_length=2000)

def setup_admin():
    username, password = os.getenv("DK_ADMIN_USERNAME", "").strip(), os.getenv("DK_ADMIN_PASSWORD", "")
    if bool(username) != bool(password):
        raise RuntimeError("برای ساخت مدیر، هر دو متغیر DK_ADMIN_USERNAME و DK_ADMIN_PASSWORD باید تنظیم شوند.")
    if not username:
        return
    if len(username) < 3 or len(username) > 80 or len(password) < 8 or len(password) > 200:
        raise RuntimeError("مشخصات مدیر اولیه خارج از محدوده مجاز است.")
    with db() as con:
        row = con.execute("SELECT id,pwhash FROM users WHERE username=?", (username,)).fetchone()
        if row:
            if not verify_pw(password, row["pwhash"] or ""):
                con.execute("UPDATE users SET role='admin',pwhash=?,name='مدیر سامانه' WHERE id=?", (hash_pw(password), row["id"]))
            else:
                con.execute("UPDATE users SET role='admin' WHERE id=?", (row["id"],))
        else:
            con.execute("INSERT INTO users(username,pwhash,name,created,role) VALUES(?,?,?,?, 'admin')", (username, hash_pw(password), "مدیر سامانه", time.time()))
        con.commit()

@app.post("/api/register")
def register(c: Cred, request: Request):
    username = c.username.strip()
    if len(username) < 3 or len(c.password) < 8: raise HTTPException(400, "نام کاربری حداقل ۳ و گذرواژه حداقل ۸ نویسه باشد.")
    now = time.time()
    client_ip = request.client.host if request.client else "unknown"
    identity = hashlib.sha256(("register|" + client_ip).encode()).hexdigest()
    with db() as con:
        attempt = con.execute("SELECT * FROM login_attempts WHERE identity=?", (identity,)).fetchone()
        if attempt and attempt["locked_until"] > now:
            raise HTTPException(429, "تعداد ثبت‌نام از این اتصال بیش از حد بوده است؛ یک ساعت دیگر دوباره امتحان کنید.")
        if attempt and now - attempt["window_start"] > 3600:
            con.execute("DELETE FROM login_attempts WHERE identity=?", (identity,))
            attempt = None
        count = (attempt["attempts"] if attempt else 0) + 1
        locked_until = now + 3600 if count >= 5 else 0
        con.execute(
            "INSERT INTO login_attempts(identity,attempts,window_start,locked_until) VALUES(?,?,?,?) ON CONFLICT(identity) DO UPDATE SET attempts=excluded.attempts,window_start=excluded.window_start,locked_until=excluded.locked_until",
            (identity, count, attempt["window_start"] if attempt else now, locked_until),
        )
        try:
            con.execute("INSERT INTO users(username,pwhash,name,created,role) VALUES(?,?,?,?, 'expert')", (username, hash_pw(c.password), c.name or username, now))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "این نام کاربری قبلاً ثبت شده است.")
        con.commit()
    return {"ok": True, "role": "expert", "message": "حساب کارشناس ایجاد شد."}

@app.post("/api/login")
def login(c: Cred, request: Request):
    now = time.time()
    username = c.username.strip()
    client_ip = request.client.host if request.client else "unknown"
    identity = hashlib.sha256((username.casefold() + "|" + client_ip).encode()).hexdigest()
    with db() as con:
        attempt = con.execute("SELECT * FROM login_attempts WHERE identity=?", (identity,)).fetchone()
        if attempt and attempt["locked_until"] > now:
            raise HTTPException(429, "تلاش‌های ورود بیش از حد بوده است؛ ۱۵ دقیقه دیگر دوباره امتحان کنید.")
        if attempt and now - attempt["window_start"] > 900:
            con.execute("DELETE FROM login_attempts WHERE identity=?", (identity,))
            attempt = None
        row = con.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if not row or not verify_pw(c.password, row["pwhash"] or ""):
            count = (attempt["attempts"] if attempt else 0) + 1
            start = attempt["window_start"] if attempt else now
            locked_until = now + 900 if count >= 10 else 0
            con.execute(
                "INSERT INTO login_attempts(identity,attempts,window_start,locked_until) VALUES(?,?,?,?) ON CONFLICT(identity) DO UPDATE SET attempts=excluded.attempts,window_start=excluded.window_start,locked_until=excluded.locked_until",
                (identity, count, start, locked_until),
            )
            con.commit()
            raise HTTPException(401, "نام کاربری یا گذرواژه اشتباه است.")
        con.execute("DELETE FROM login_attempts WHERE identity=?", (identity,))
        if not (row["pwhash"] or "").startswith("pbkdf2$"):
            con.execute("UPDATE users SET pwhash=? WHERE id=?", (hash_pw(c.password), row["id"]))
            con.commit()
    tok = secrets.token_urlsafe(32)
    now = time.time()
    ttl = max(3600, min(int(os.getenv("DK_SESSION_TTL_SECONDS", str(30 * 24 * 3600))), 90 * 24 * 3600))
    token_hash = hashlib.sha256(tok.encode()).hexdigest()
    with db() as con:
        con.execute("DELETE FROM sessions WHERE expires<=? OR revoked IS NOT NULL", (now,))
        con.execute("INSERT INTO sessions(token_hash,user_id,created,expires) VALUES(?,?,?,?)", (token_hash, row["id"], now, now + ttl))
        con.commit()
    return {"token": tok, "name": row["name"], "role": row["role"] or "expert", "expires_at": now + ttl}

@app.post("/api/logout")
def logout(authorization: str = Header(default=""), user=Depends(auth)):
    tok = authorization.partition(" ")[2].strip()
    token_hash = hashlib.sha256(tok.encode()).hexdigest()
    with db() as con:
        con.execute("UPDATE sessions SET revoked=? WHERE token_hash=? AND user_id=? AND revoked IS NULL", (time.time(), token_hash, user["id"]))
        con.commit()
    return {"ok": True}



def ai_server_config():
    provider = os.getenv("DK_AI_PROVIDER", "").strip().lower()
    key = os.getenv("DK_AI_API_KEY", "").strip()
    model = os.getenv("DK_AI_MODEL", "").strip()
    base = os.getenv("DK_AI_BASE_URL", "").strip().rstrip("/")
    if provider not in ("openai", "gemini", "custom") or not key:
        return None
    if provider == "custom":
        parsed = urlsplit(base)
        host = (parsed.hostname or "").lower().rstrip(".")
        local_http = parsed.scheme == "http" and host in ("127.0.0.1", "localhost")
        allowed_hosts = {
            item.strip().lower().rstrip(".")
            for item in os.getenv("DK_AI_ALLOWED_HOSTS", "").split(",")
            if item.strip()
        }
        # A custom endpoint is an outbound-request capability. Require an explicit
        # administrator allowlist so user-controlled configuration cannot target
        # arbitrary internal services or cloud metadata endpoints.
        if (parsed.scheme != "https" and not local_http) or not host or parsed.username or parsed.password or parsed.fragment or parsed.query:
            return None
        if parsed.scheme == "https" and host not in allowed_hosts:
            return None
        if not model:
            return None
    return {"provider": provider, "model": model, "base_url": base, "key": key}

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Do not let an allowed provider redirect a credential-bearing request
        # to a different host (including a private or metadata address).
        return None


MAX_AI_PROVIDER_RESPONSE_BYTES = 2_000_000


def _ai_http_post(url, headers, payload):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        opener = urllib.request.build_opener(_NoRedirect)
        with opener.open(req, timeout=90) as response:
            raw = response.read(MAX_AI_PROVIDER_RESPONSE_BYTES + 1)
            if len(raw) > MAX_AI_PROVIDER_RESPONSE_BYTES:
                raise HTTPException(502, "پاسخ سرویس هوش مصنوعی بیش از حد مجاز است.")
            return json.loads(raw.decode("utf-8"))
    except urllib.error.HTTPError as exc:
        # کلید و بدنه کامل پاسخ سرویس در لاگ یا پاسخ کاربر افشا نمی‌شود.
        detail = exc.read(500).decode("utf-8", "replace")
        raise HTTPException(502, f"سرویس هوش مصنوعی پاسخ خطا داد ({exc.code}): {detail[:300]}")
    except (urllib.error.URLError, TimeoutError) as exc:
        raise HTTPException(502, "ارتباط با سرویس هوش مصنوعی برقرار نشد؛ تنظیمات شبکه سرور را بررسی کنید.")

async def _ai_generate(url, headers, payload):
    return await asyncio.to_thread(_ai_http_post, url, headers, payload)

@app.get("/api/health")
def health():
    cfg = ai_server_config()
    return {
        "ok": True,
        "service": "greenhouse-diagnostic-assistant",
        "ai_configured": bool(cfg),
        "provider": cfg["provider"] if cfg else None,
        "model": cfg["model"] if cfg else None,
    }


@app.get("/api/ai/status")
def ai_status(user=Depends(auth)):
    cfg = ai_server_config()
    return {"configured": bool(cfg), "provider": cfg["provider"] if cfg else None,
            "model": cfg["model"] if cfg else None}

@app.post("/api/ai/analyze")
async def ai_analyze(req: AIAnalyzeIn, user=Depends(auth)):
    cfg = ai_server_config()
    if not cfg:
        raise HTTPException(503, "سرویس هوش مصنوعی روی سرور پیکربندی نشده است.")
    if req.detail not in ("low", "high"):
        raise HTTPException(400, "کیفیت تصویر نامعتبر است.")
    for image in req.images:
        if len(image) > 5_500_000 or not image:
            raise HTTPException(413, "حجم یا قالب تصویر نامعتبر است.")
        try:
            base64.b64decode(image, validate=True)
        except (ValueError, base64.binascii.Error):
            raise HTTPException(400, "قالب داده تصویر معتبر نیست.")
    call_limit = max(1, min(int(os.getenv("DK_AI_MAX_CALLS_PER_HOUR", "20")), 1000))
    image_limit = max(1, min(int(os.getenv("DK_AI_MAX_IMAGES_PER_HOUR", "60")), 3000))
    now = time.time()
    with db() as con:
        con.execute("BEGIN IMMEDIATE")
        usage = con.execute("SELECT * FROM ai_usage_limits WHERE user_id=?", (user["id"],)).fetchone()
        if not usage or now - usage["window_start"] >= 3600:
            calls, image_count, window_start = 0, 0, now
        else:
            calls, image_count, window_start = usage["calls"], usage["images"], usage["window_start"]
        over_limit = calls >= call_limit or image_count + len(req.images) > image_limit
        if not over_limit:
            con.execute(
                "INSERT INTO ai_usage_limits(user_id,window_start,calls,images) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET window_start=excluded.window_start,calls=excluded.calls,images=excluded.images",
                (user["id"], window_start, calls + 1, image_count + len(req.images)),
            )
            con.commit()
    if over_limit:
        raise HTTPException(429, "سقف تحلیل هوش مصنوعی این حساب در یک ساعت گذشته تکمیل شده است.")
    provider, model = cfg["provider"], cfg["model"]
    if provider == "gemini":
        model = model or "gemini-2.5-flash"
        parts = [{"text": req.prompt}]
        parts.extend({"inline_data": {"mime_type": "image/jpeg", "data": item}} for item in req.images)
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        headers = {"Content-Type": "application/json", "x-goog-api-key": cfg["key"]}
        payload = {"contents": [{"parts": parts}], "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"}}
    else:
        model = model or "gpt-4o-mini"
        base = "https://api.openai.com/v1" if provider == "openai" else cfg["base_url"]
        content = [{"type": "text", "text": req.prompt}]
        content.extend({"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + item, "detail": req.detail}} for item in req.images)
        url = base + "/chat/completions"
        headers = {"Content-Type": "application/json", "Authorization": "Bearer " + cfg["key"]}
        payload = {"model": model, "messages": [{"role": "user", "content": content}], "temperature": 0.2, "response_format": {"type": "json_object"}}
    result = await _ai_generate(url, headers, payload)
    try:
        if provider == "gemini":
            output = result["candidates"][0]["content"]["parts"][0]["text"]
        else:
            output = result["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        raise HTTPException(502, "پاسخ سرویس هوش مصنوعی ساختار مورد انتظار را نداشت.")
    return {"text": output, "provider": provider, "model": model}

@app.post("/api/visits/sync")
def sync_visits(visits: list[VisitIn], user=Depends(auth)):
    added = updated = 0
    with db() as con:
        for v in visits:
            cur = con.execute("""INSERT INTO visits(user_id,client_uid,gh_name,crop,stage,env,symptoms,diagnoses,ai_labels,created,synced) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,client_uid) DO UPDATE SET gh_name=excluded.gh_name,env=excluded.env,symptoms=excluded.symptoms,diagnoses=excluded.diagnoses,ai_labels=excluded.ai_labels,synced=excluded.synced""", (user["id"],v.client_uid,v.gh_name,v.crop,v.stage,json.dumps(v.env,ensure_ascii=False),json.dumps(v.symptoms,ensure_ascii=False),json.dumps(v.diagnoses,ensure_ascii=False),json.dumps(v.ai_labels,ensure_ascii=False),time.time(),time.time()))
            if cur.rowcount > 0: added += 1
            else: updated += 1
        con.commit()
    return {"ok":True,"added":added,"updated":updated}

@app.get("/api/visits")
def list_visits(limit: int=50, user=Depends(auth)):
    with db() as con: rows=con.execute("SELECT * FROM visits WHERE user_id=? ORDER BY created DESC LIMIT ?",(user["id"],max(1,min(limit,200)))).fetchall()
    return [{"id":r["id"],"gh_name":r["gh_name"],"crop":r["crop"],"stage":r["stage"],"env":json.loads(r["env"] or "{}"),"diagnoses":json.loads(r["diagnoses"] or "[]"),"created":r["created"]} for r in rows]

@app.post("/api/cases/submit")
def submit_cases(items: list[CaseIn], user=Depends(auth)):
    added=0
    with db() as con:
        for item in items:
            cur=con.execute("""INSERT OR IGNORE INTO case_submissions(user_id,client_uid,crop,stage,diagnosis,note,image,raw_ai,status,created) VALUES(?,?,?,?,?,?,?,?, 'pending', ?)""",(user["id"],item.client_uid,item.crop,item.stage,item.diagnosis,item.note,item.image,json.dumps(item.raw_ai,ensure_ascii=False),time.time()))
            added += cur.rowcount
        con.commit()
    return {"ok":True,"submitted":added,"status":"pending"}

@app.get("/api/admin/cases/pending")
def pending_cases(user=Depends(admin)):
    with db() as con:
        rows=con.execute("""SELECT c.*,u.name AS submitter_name,u.username AS submitter_username FROM case_submissions c JOIN users u ON u.id=c.user_id WHERE c.status='pending' ORDER BY c.created ASC""").fetchall()
    return [dict(r) for r in rows]

@app.post("/api/admin/cases/{case_id}/review")
def review_case(case_id: int, review: ReviewIn, user=Depends(admin)):
    if review.action not in ("approve","reject"): raise HTTPException(400,"عملیات نامعتبر است.")
    with db() as con:
        # قفل نوشتن SQLite از رقابت دو درخواست بازبینی جلوگیری می‌کند.
        con.execute("BEGIN IMMEDIATE")
        row=con.execute("SELECT * FROM case_submissions WHERE id=?",(case_id,)).fetchone()
        if not row: raise HTTPException(404,"پرونده پیدا نشد.")
        if row["status"] != "pending": raise HTTPException(409,"این پرونده قبلاً بررسی شده است.")
        now=time.time()
        if review.action == "approve":
            diagnosis=(review.diagnosis or row["diagnosis"]).strip()
            if not diagnosis: raise HTTPException(400,"تشخیص نهایی الزامی است.")
            con.execute("INSERT OR IGNORE INTO dataset(user_id,client_uid,crop,stage,diagnosis,note,image,raw_ai,created,synced) VALUES(?,?,?,?,?,?,?,?,?,?)",(row["user_id"],f"approved-{case_id}",row["crop"],row["stage"],diagnosis,row["note"],row["image"],row["raw_ai"] or "{}",now,now))
            cur=con.execute("UPDATE case_submissions SET status='approved',diagnosis=?,reviewer_id=?,reviewed_at=?,review_note=? WHERE id=? AND status='pending'",(diagnosis,user["id"],now,review.note,case_id))
        else:
            cur=con.execute("UPDATE case_submissions SET status='rejected',reviewer_id=?,reviewed_at=?,review_note=? WHERE id=? AND status='pending'",(user["id"],now,review.note,case_id))
        if cur.rowcount != 1:
            raise HTTPException(409,"وضعیت پرونده هم‌زمان تغییر کرده است؛ فهرست را تازه‌سازی کنید.")
        con.commit()
    return {"ok":True,"status":review.action}

@app.post("/api/dataset/sync")
def blocked_legacy_dataset(items: list[dict], user=Depends(auth)):
    raise HTTPException(403,"ثبت مستقیم دیتاست غیرفعال است؛ پرونده باید برای تأیید مدیر ارسال شود.")

@app.get("/api/dataset/stats")
def ds_stats(user=Depends(auth)):
    with db() as con:
        total=con.execute("SELECT COUNT(*) n FROM dataset").fetchone()["n"]
        by_crop=con.execute("SELECT crop,COUNT(*) n FROM dataset GROUP BY crop").fetchall()
        pending=con.execute("SELECT COUNT(*) n FROM case_submissions WHERE status='pending'").fetchone()["n"] if user["role"]=="admin" else 0
    return {"total":total,"by_crop":{r["crop"]:r["n"] for r in by_crop},"pending":pending}

@app.get("/api/dataset")
def approved_dataset(limit: int=100, user=Depends(auth)):
    with db() as con: rows=con.execute("SELECT id,crop,stage,diagnosis,note,image,raw_ai,created FROM dataset ORDER BY created DESC LIMIT ?",(max(1,min(limit,500)),)).fetchall()
    result=[]
    for r in rows:
        item=dict(r)
        try: item["raw_ai"]=json.loads(item.get("raw_ai") or "{}")
        except (TypeError, ValueError): item["raw_ai"]={}
        result.append(item)
    return result

@app.delete("/api/dataset/{uid}")
def ds_delete(uid: str, user=Depends(admin)):
    with db() as con: con.execute("DELETE FROM dataset WHERE client_uid=?",(uid,)); con.commit()
    return {"ok":True}

@app.get("/healthz")
def health(): return {"status":"ok","users_db":os.path.exists(DB)}

app.mount("/", StaticFiles(directory=PUBLIC_DIR,html=True),name="root")
