import { createClient } from "npm:@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const corsFor = (req: Request) => {
  const origin = req.headers.get("origin") || "";
  const allowed = (Deno.env.get("DK_CORS_ORIGINS") || "")
    .split(",").map(x => x.trim()).filter(Boolean);
  return {
    ...(origin && allowed.includes(origin) ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : {}),
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Content-Type": "application/json; charset=utf-8",
  };
};
const json = (req: Request, data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: corsFor(req) });
const err = (req: Request, status: number, detail: string) => json(req, { detail }, status);
const now = () => Date.now() / 1000;
const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => new Uint8Array((s.match(/.{2}/g) || []).map(x => parseInt(x, 16)));
const sha = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
async function pwHash(pw: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 310000 }, key, 256));
  return `pbkdf2$310000$${hex(salt)}$${hex(bits)}`;
}
let adminBootstrap: Promise<void> | null = null;
async function ensureAdminAccount() {
  const username = (Deno.env.get("DK_ADMIN_USERNAME") || "").trim();
  const password = Deno.env.get("DK_ADMIN_PASSWORD") || "";
  if (!username && !password) return;
  if (username.length < 3 || username.length > 80 || password.length < 8 || password.length > 200) {
    throw new Error("DK_ADMIN_USERNAME و DK_ADMIN_PASSWORD باید معتبر و در محیط سرور تنظیم شوند.");
  }
  if (!adminBootstrap) {
    adminBootstrap = (async () => {
      const { data: existing, error: lookupError } = await db.from("app_users")
        .select("id,password_hash,role").eq("username", username).maybeSingle();
      if (lookupError) throw new Error("بررسی حساب مدیر اولیه ناموفق بود.");
      if (!existing) {
        const { error: insertError } = await db.from("app_users").upsert({
          username,
          password_hash: await pwHash(password),
          display_name: "مدیر سامانه",
          role: "admin",
        }, { onConflict: "username", ignoreDuplicates: true });
        if (insertError) throw new Error("ایجاد حساب مدیر اولیه ناموفق بود.");
      }
      const { data: current, error: currentError } = await db.from("app_users")
        .select("id,password_hash,role").eq("username", username).maybeSingle();
      if (currentError || !current) throw new Error("دریافت حساب مدیر اولیه ناموفق بود.");
      const updates: Record<string, string> = {};
      if (!(await verifyPw(password, current.password_hash))) updates.password_hash = await pwHash(password);
      if (current.role !== "admin") updates.role = "admin";
      if (Object.keys(updates).length) {
        const { error: updateError } = await db.from("app_users").update(updates).eq("id", current.id);
        if (updateError) throw new Error("به‌روزرسانی حساب مدیر اولیه ناموفق بود.");
      }
    })().catch(error => {
      adminBootstrap = null;
      throw error;
    });
  }
  await adminBootstrap;
}
async function verifyPw(pw: string, stored: string) {
  if (stored.startsWith("pbkdf2$")) {
    try {
      const [, rounds, salt, digest] = stored.split("$");
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
      const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unhex(salt), iterations: Number(rounds) }, key, 256));
      return hex(bits) === digest;
    } catch { return false; }
  }
  return (await sha("dk-salt-" + pw)) === stored;
}
function bodyLimit(req: Request) {
  const n = Number(req.headers.get("content-length") || 0);
  return !Number.isFinite(n) || n < 0 || n > 20_000_000;
}
async function readJson(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new Error("درخواست JSON معتبر نیست.");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 20_000_000) {
        await reader.cancel();
        throw Object.assign(new Error("حجم درخواست از سقف مجاز بیشتر است."), { status: 413 });
      }
      chunks.push(value);
    }
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(body));
  } catch (e) {
    if ((e as {status?: number}).status === 413) throw e;
    throw new Error("درخواست JSON معتبر نیست.");
  }
}
async function auth(req: Request, admin = false) {
  const raw = req.headers.get("authorization") || "";
  const token = raw.toLowerCase().startsWith("bearer ") ? raw.slice(7).trim() : "";
  if (!token) throw Object.assign(new Error("توکن نامعتبر یا منقضی است — دوباره وارد شوید."), { status: 401 });
  const tokenHash = await sha(token);
  const { data: session } = await db.from("app_sessions").select("user_id,expires_at,revoked_at").eq("token_hash", tokenHash).maybeSingle();
  if (!session || session.revoked_at || new Date(session.expires_at).getTime() <= Date.now()) throw Object.assign(new Error("توکن نامعتبر یا منقضی است — دوباره وارد شوید."), { status: 401 });
  const { data: user } = await db.from("app_users").select("id,username,display_name,role").eq("id", session.user_id).maybeSingle();
  if (!user) throw Object.assign(new Error("حساب کاربری پیدا نشد."), { status: 401 });
  if (admin && user.role !== "admin") throw Object.assign(new Error("این بخش فقط برای مدیر سامانه قابل دسترسی است."), { status: 403 });
  return user;
}
const ts = (v: string | null | undefined) => v ? new Date(v).getTime() / 1000 : now();
function pathOf(req: Request) {
  const p = new URL(req.url).pathname;
  const marker = "/functions/v1/api";
  return p.startsWith(marker) ? (p.slice(marker.length) || "/") : p;
}
const MAX_AI_PROVIDER_RESPONSE_BYTES = 2_000_000;

async function readProviderJson(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw Object.assign(new Error("پاسخ سرویس هوش مصنوعی خالی است."), { status: 502 });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_AI_PROVIDER_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw Object.assign(new Error("پاسخ سرویس هوش مصنوعی بیش از حد مجاز است."), { status: 502 });
      }
      chunks.push(value);
    }
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(body));
  } catch (error) {
    if ((error as {status?: number}).status === 502) throw error;
    throw Object.assign(new Error("پاسخ سرویس هوش مصنوعی ساختار JSON معتبر ندارد."), { status: 502 });
  }
}

async function handle(req: Request) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsFor(req) });
  if (bodyLimit(req)) return err(req,413, "حجم درخواست از سقف مجاز بیشتر است.");
  const path = pathOf(req), method = req.method;
  if (method === "GET" && path === "/api/healthz") return json(req, { status: "ok", database: "supabase" });
  if (method === "POST" && path === "/api/register") {
    const b = await readJson(req);
    const username = String(b.username || "").trim(), password = String(b.password || "");
    const displayName = String(b.name || username);
    if (username.length < 3 || username.length > 80 || password.length < 8 || password.length > 200 || displayName.length > 120) return err(req, 400, "نام کاربری یا مشخصات حساب از محدوده مجاز خارج است.");
    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    const identity = await sha("register|" + ip);
    const { data: registrationAllowed, error: rateError } = await db.rpc("consume_registration_attempt", {
      p_identity_hash: identity,
      p_limit: 5,
    });
    if (rateError) return err(req, 500, "کنترل محدودیت ثبت‌نام ناموفق بود.");
    if (!registrationAllowed) return err(req, 429, "تعداد ثبت‌نام از این اتصال بیش از حد بوده است؛ یک ساعت دیگر دوباره امتحان کنید.");
    const { data: role, error } = await db.rpc("register_app_user", {
      p_username: username,
      p_password_hash: await pwHash(password),
      p_display_name: displayName,
    });
    if (error) {
      if (error.code === "23505") return err(req, 409, "این نام کاربری قبلاً ثبت شده است.");
      return err(req, 500, "ثبت حساب کاربری انجام نشد.");
    }
    return json(req, { ok: true, role, message: role === "admin" ? "حساب مدیر اولیه ایجاد شد." : "حساب کارشناس ایجاد شد." });
  }
  if (method === "POST" && path === "/api/login") {
    const b = await readJson(req), username = String(b.username || "").trim(), password = String(b.password || "");
    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    const identity = await sha(username.toLocaleLowerCase() + "|" + ip);
    const { data: attempt } = await db.from("login_attempts").select("*").eq("identity_hash", identity).maybeSingle();
    if (attempt?.locked_until && new Date(attempt.locked_until).getTime() > Date.now()) return err(req, 429, "تلاش‌های ورود بیش از حد بوده است؛ ۱۵ دقیقه دیگر دوباره امتحان کنید.");
    let current = attempt;
    if (current && now() - ts(current.window_start) > 900) {
      await db.from("login_attempts").delete().eq("identity_hash", identity); current = null;
    }
    const { data: user } = await db.from("app_users").select("*").eq("username", username).maybeSingle();
    if (!user || !(await verifyPw(password, user.password_hash))) {
      const { error: failureError } = await db.rpc("record_login_failure", {
        p_identity_hash: identity,
        p_limit: 10,
      });
      if (failureError) return err(req, 500, "ثبت تلاش ناموفق ورود انجام نشد.");
      return err(req, 401, "نام کاربری یا گذرواژه اشتباه است.");
    }
    await db.from("login_attempts").delete().eq("identity_hash", identity);
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const expires = new Date(Date.now() + 30 * 86400000).toISOString();
    await db.from("app_sessions").insert({ token_hash: await sha(token), user_id: user.id, expires_at: expires });
    return json(req, { token, name: user.display_name, role: user.role, expires_at: ts(expires) });
  }
  if (method === "POST" && path === "/api/logout") {
    const user = await auth(req);
    const token = (req.headers.get("authorization") || "").slice(7).trim();
    await db.from("app_sessions").update({ revoked_at: new Date().toISOString() }).eq("token_hash", await sha(token)).eq("user_id", user.id).is("revoked_at", null);
    return json(req, { ok: true });
  }
  if (path === "/api/ai/status" && method === "GET") {
    await auth(req);
    const provider = Deno.env.get("DK_AI_PROVIDER") || "";
    const key = Deno.env.get("DK_AI_API_KEY") || "";
    return json(req, { configured: ["gemini", "openai", "custom"].includes(provider) && !!key, provider: key ? provider : null, model: Deno.env.get("DK_AI_MODEL") || null });
  }
  if (path === "/api/ai/analyze" && method === "POST") {
    const user = await auth(req);
    const b = await readJson(req), prompt = String(b.prompt || ""), images = b.images || [], detail = b.detail || "low";
    if (prompt.length < 30 || prompt.length > 20000 || !Array.isArray(images) || images.length < 1 || images.length > 3 || !["low", "high"].includes(detail)) return err(req, 400, "اطلاعات تحلیل نامعتبر است.");
    if (images.some((x: unknown) => typeof x !== "string" || !x || x.length > 5500000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(x))) return err(req, 413, "حجم یا قالب تصویر نامعتبر است.");
    const provider = Deno.env.get("DK_AI_PROVIDER") || "", key = Deno.env.get("DK_AI_API_KEY") || "", modelEnv = Deno.env.get("DK_AI_MODEL") || "";
    if (!key || !["gemini", "openai", "custom"].includes(provider)) return err(req, 503, "سرویس هوش مصنوعی روی سرور پیکربندی نشده است.");
    const { data: quotaAllowed, error: quotaError } = await db.rpc("consume_ai_usage", {
      p_user_id: user.id,
      p_image_count: images.length,
      p_call_limit: 20,
      p_image_limit: 60,
    });
    if (quotaError) return err(req, 500, "ثبت سهمیه تحلیل هوش مصنوعی ناموفق بود.");
    if (!quotaAllowed) return err(req, 429, "سقف تحلیل هوش مصنوعی این حساب در یک ساعت گذشته تکمیل شده است.");
    let endpoint: string, headers: Record<string,string>, payload: unknown, model: string;
    if (provider === "gemini") {
      model = modelEnv || "gemini-2.5-flash";
      endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      headers = { "Content-Type": "application/json", "x-goog-api-key": key };
      payload = { contents: [{ parts: [{ text: prompt }, ...images.map((data: string) => ({ inline_data: { mime_type: "image/jpeg", data } }))] }], generationConfig: { temperature: 0.2, responseMimeType: "application/json" } };
    } else {
      model = modelEnv || "gpt-4o-mini";
      const base = provider === "openai" ? "https://api.openai.com/v1" : (Deno.env.get("DK_AI_BASE_URL") || "").replace(/\/$/, "");
      if (provider === "custom") {
        let parsed: URL;
        try { parsed = new URL(base); } catch { return err(req, 503, "آدرس سرویس سفارشی معتبر نیست."); }
        const allowedHosts = (Deno.env.get("DK_AI_ALLOWED_HOSTS") || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
        if (parsed.protocol !== "https:" || !allowedHosts.includes(parsed.hostname.toLowerCase()) || parsed.username || parsed.password || parsed.search || parsed.hash) {
          return err(req, 503, "میزبان سرویس سفارشی در فهرست مجاز نیست.");
        }
      }
      endpoint = base + "/chat/completions"; headers = { "Content-Type": "application/json", Authorization: "Bearer " + key };
      payload = { model, messages: [{ role: "user", content: [{ type: "text", text: prompt }, ...images.map((data: string) => ({ type: "image_url", image_url: { url: "data:image/jpeg;base64," + data, detail } }))] }], temperature: 0.2, response_format: { type: "json_object" } };
    }
    const response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(payload), redirect: "error", signal: AbortSignal.timeout(90000) });
    if (!response.ok) return err(req, 502, `سرویس هوش مصنوعی پاسخ خطا داد (${response.status}).`);
    const result = await readProviderJson(response);
    const output = provider === "gemini" ? result?.candidates?.[0]?.content?.parts?.[0]?.text : result?.choices?.[0]?.message?.content;
    if (!output) return err(req, 502, "پاسخ سرویس هوش مصنوعی ساختار مورد انتظار را نداشت.");
    return json(req, { text: output, provider, model });
  }
  if (method === "POST" && path === "/api/visits/sync") {
    const user = await auth(req), rows = await readJson(req);
    if (!Array.isArray(rows) || rows.length > 300) return err(req, 400, "فهرست بازدیدها نامعتبر است.");
    let added = 0, updated = 0;
    for (const v of rows) {
      const { data: old } = await db.from("visits").select("id").eq("user_id", user.id).eq("client_uid", v.client_uid).maybeSingle();
      const record = { user_id: user.id, client_uid: v.client_uid, gh_name: v.gh_name || "", crop: v.crop, stage: v.stage || "", env: v.env || {}, symptoms: v.symptoms || [], diagnoses: v.diagnoses || [], ai_labels: v.ai_labels || [], synced_at: new Date().toISOString() };
      const result = old ? await db.from("visits").update(record).eq("id", old.id) : await db.from("visits").insert(record);
      if (result.error) return err(req, 500, "ذخیره بازدید انجام نشد.");
      old ? updated++ : added++;
    }
    return json(req, { ok: true, added, updated });
  }
  if (method === "GET" && path === "/api/visits") {
    const user = await auth(req), limit = Math.max(1, Math.min(Number(new URL(req.url).searchParams.get("limit") || 50), 200));
    const { data, error } = await db.from("visits").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(limit);
    if (error) return err(req, 500, "دریافت بازدیدها انجام نشد.");
    return json(req, (data || []).map(v => ({ id: v.id, gh_name: v.gh_name, crop: v.crop, stage: v.stage, env: v.env, diagnoses: v.diagnoses, created: ts(v.created_at) })));
  }
  if (method === "POST" && path === "/api/cases/submit") {
    const user = await auth(req), rows = await readJson(req);
    if (!Array.isArray(rows) || rows.length > 20) return err(req, 400, "فهرست پرونده‌ها نامعتبر است.");
    let submitted = 0;
    for (const v of rows) {
      if (typeof v.client_uid !== "string" || !v.client_uid || v.client_uid.length > 120 ||
          typeof v.crop !== "string" || !v.crop || v.crop.length > 80 ||
          typeof v.stage !== "undefined" && String(v.stage).length > 80 ||
          typeof v.diagnosis !== "string" || !v.diagnosis || v.diagnosis.length > 300 ||
          typeof v.note !== "undefined" && String(v.note).length > 2000 ||
          typeof v.image !== "string" || v.image.length > 6000000) return err(req, 400, "اطلاعات پرونده نامعتبر است.");
      const { error } = await db.from("case_submissions").upsert({ user_id: user.id, client_uid: v.client_uid, crop: v.crop, stage: v.stage || "", diagnosis: v.diagnosis, note: v.note || "", image: v.image, raw_ai: v.raw_ai || {}, status: "pending" }, { onConflict: "user_id,client_uid", ignoreDuplicates: true });
      if (!error) submitted++;
    }
    return json(req, { ok: true, submitted, status: "pending" });
  }
  if (method === "GET" && path === "/api/admin/cases/pending") {
    await auth(req, true);
    const { data, error } = await db.from("case_submissions").select("*,app_users!case_submissions_user_id_fkey(display_name,username)").eq("status", "pending").order("created_at");
    if (error) return err(req, 500, "دریافت پرونده‌ها انجام نشد.");
    return json(req, (data || []).map(c => ({ ...c, created: ts(c.created_at), submitter_name: c.app_users?.display_name, submitter_username: c.app_users?.username })));
  }
  const review = path.match(/^\/api\/admin\/cases\/(\d+)\/review$/);
  if (method === "POST" && review) {
    const user = await auth(req, true), id = Number(review[1]), b = await readJson(req);
    if (!["approve", "reject"].includes(b.action)) return err(req, 400, "عملیات نامعتبر است.");
    const { data, error } = await db.rpc("review_case_atomic", {
      p_case_id: id,
      p_reviewer_id: user.id,
      p_action: b.action,
      p_diagnosis: b.diagnosis || null,
      p_note: b.note || "",
    });
    if (error) {
      if (error.code === "P0002") return err(req, 404, "پرونده پیدا نشد.");
      if (error.code === "P0001") return err(req, 409, "این پرونده قبلاً بررسی شده است.");
      if (error.code === "22023") return err(req, 400, "عملیات یا تشخیص نهایی معتبر نیست.");
      return err(req, 500, "ثبت نتیجه بررسی ناموفق بود.");
    }
    return json(req, data || { ok: true, status: b.action });
  }
  if (method === "POST" && path === "/api/dataset/sync") return err(req, 403, "ثبت مستقیم دیتاست غیرفعال است؛ پرونده باید برای تأیید مدیر ارسال شود.");
  if (method === "GET" && path === "/api/dataset/stats") {
    const user = await auth(req);
    const { count } = await db.from("dataset").select("*", { count: "exact", head: true });
    const { data } = await db.from("dataset").select("crop");
    const by_crop: Record<string, number> = {};
    for (const x of data || []) by_crop[x.crop] = (by_crop[x.crop] || 0) + 1;
    const { count: pending } = user.role === "admin" ? await db.from("case_submissions").select("*", { count: "exact", head: true }).eq("status", "pending") : { count: 0 };
    return json(req, { total: count || 0, by_crop, pending: pending || 0 });
  }
  if (method === "GET" && path === "/api/dataset") {
    await auth(req);
    const limit = Math.max(1, Math.min(Number(new URL(req.url).searchParams.get("limit") || 100), 500));
    const { data, error } = await db.from("dataset").select("id,crop,stage,diagnosis,note,image,raw_ai,created_at").order("created_at", { ascending: false }).limit(limit);
    if (error) return err(req, 500, "دریافت دیتاست انجام نشد.");
    return json(req, (data || []).map(x => ({ ...x, created: ts(x.created_at) })));
  }
  const del = path.match(/^\/api\/dataset\/(.+)$/);
  if (method === "DELETE" && del) {
    await auth(req, true);
    const { error } = await db.from("dataset").delete().eq("client_uid", decodeURIComponent(del[1]));
    if (error) return err(req, 500, "حذف رکورد انجام نشد.");
    return json(req, { ok: true });
  }
  return err(req, 404, "مسیر درخواست پیدا نشد.");
}
Deno.serve(async (req: Request) => {
  try { await ensureAdminAccount(); return await handle(req); }
  catch (e) {
    const status = (e as {status?: number}).status || 500;
    return err(req, status, status === 500 ? "خطای داخلی سرور رخ داد." : (e as Error).message);
  }
});
