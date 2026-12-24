/* ============================================================
   همگام‌سازی با سرور (فاز A)
   صف محلی + همگام‌سازی سوابق بازدید + دریافت تاریخچه
   آفلاین دوست: تا اینترنت نباشد، در صف می‌ماند و بعداً می‌رود.
   ============================================================ */

const SYNC = {
  KEY: "sync_queue",
  srvCfg: () => localStorage.getItem("srv_url") || (["localhost","127.0.0.1"].includes(window.location.hostname) ? window.location.origin : ""),  // Pages is static; never assume it hosts the API
  token: () => localStorage.getItem("srv_token") || "",
  user: () => localStorage.getItem("srv_user") || "",

  /* ---------- صف ---------- */
  queue() { try { return JSON.parse(localStorage.getItem(SYNC.KEY) || '{"visits":[],"cases":[]}'); } catch (e) { return { visits: [], cases: [] }; } },
  saveQueue(q) { localStorage.setItem(SYNC.KEY, JSON.stringify(q)); },
  role: () => localStorage.getItem("srv_role") || "expert",
  migrateQueue() {
    const q = SYNC.queue();
    if (!Array.isArray(q.visits)) q.visits = [];
    if (!Array.isArray(q.cases)) q.cases = [];
    SYNC.saveQueue(q);
    return q;
  },

  addVisit(rec) {
    const q = SYNC.queue();
    q.visits.push(rec);
    SYNC.saveQueue(q);
    SYNC.renderStatus();
  },
  addCase(rec) {
    const q = SYNC.queue();
    if (!Array.isArray(q.cases)) q.cases = [];
    q.cases.push(rec);
    SYNC.saveQueue(q);
    SYNC.renderStatus();
  },

  /* ---------- ارسال ---------- */
  async push() {
    const base = SYNC.srvCfg().replace(/\/+$/, "");
    if (!base || !SYNC.token()) throw new Error("آدرس سرور یا نشست ورود تنظیم نیست.");
    const q = SYNC.migrateQueue();
    let pushedV = 0, pushedCases = 0;
    if (q.visits.length) {
      const r = await fetch(`${base}/api/visits/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${SYNC.token()}` },
        body: JSON.stringify(q.visits),
      });
      if (!r.ok) throw new Error("ارسال بازدیدها ناموفق (" + r.status + ")");
      const j = await r.json();
      pushedV = j.added + j.updated;
      q.visits = [];
    }
    for (let i = 0; i < q.cases.length;) {
      const r = await fetch(`${base}/api/cases/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${SYNC.token()}` },
        body: JSON.stringify([q.cases[i]]),
      });
      const response = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(response.detail || "ارسال پرونده برای بررسی مدیر ناموفق (" + r.status + ")");
      pushedCases += Number(response.submitted || 0);
      q.cases.splice(i, 1);
    }
    SYNC.saveQueue(q);
    return { pushedV, pushedCases };
  },

  /* ---------- دریافت ---------- */
  async fetchVisits(limit = 100) {
    const base = SYNC.srvCfg().replace(/\/+$/, "");
    const r = await fetch(`${base}/api/visits?limit=${limit}`, {
      headers: { Authorization: `Bearer ${SYNC.token()}` },
    });
    if (!r.ok) throw new Error("دریافت بازدیدها ناموفق (" + r.status + ")");
    return await r.json();
  },
  async fetchStats() {
    const base = SYNC.srvCfg().replace(/\/+$/, "");
    const r = await fetch(`${base}/api/dataset/stats`, {
      headers: { Authorization: `Bearer ${SYNC.token()}` },
    });
    if (!r.ok) throw new Error("دریافت آمار ناموفق (" + r.status + ")");
    return await r.json();
  },
  async pendingCases() {
    const base = SYNC.srvCfg().replace(/\/+$/, "");
    const r = await fetch(`${base}/api/admin/cases/pending`, { headers: { Authorization: `Bearer ${SYNC.token()}` } });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.detail || "دریافت پرونده‌های در انتظار ناموفق");
    return data;
  },
  async reviewCase(id, action, diagnosis, note) {
    const base = SYNC.srvCfg().replace(/\/+$/, "");
    const r = await fetch(`${base}/api/admin/cases/${encodeURIComponent(id)}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SYNC.token()}` },
      body: JSON.stringify({ action, diagnosis, note }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.detail || "ثبت نتیجه بررسی ناموفق");
    return data;
  },

  async pendingCases() {
    const base = SYNC.srvCfg().replace(/\/+$/, "");
    const r = await fetch(`${base}/api/admin/cases/pending`, { headers: { Authorization: `Bearer ${SYNC.token()}` } });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.detail || "دریافت پرونده‌های در انتظار ناموفق");
    return data;
  },
  async reviewCase(id, action, diagnosis, note) {
    const base = SYNC.srvCfg().replace(/\/+$/, "");
    const r = await fetch(`${base}/api/admin/cases/${encodeURIComponent(id)}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SYNC.token()}` },
      body: JSON.stringify({ action, diagnosis, note }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.detail || "ثبت نتیجه بررسی ناموفق");
    return data;
  },

  /* ---------- حساب ---------- */
  async register(username, password, name) {
    const base = SYNC.srvCfg().replace(/\/+$/, "");
    const r = await fetch(`${base}/api/register`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, name }),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "ثبت‌نام ناموفق");
    return true;
  },
  async login(username, password) {
    const base = SYNC.srvCfg().replace(/\/+$/, "");
    const r = await fetch(`${base}/api/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "ورود ناموفق");
    const j = await r.json();
    localStorage.setItem("srv_token", j.token);
    localStorage.setItem("srv_user", j.name || username);
    localStorage.setItem("srv_role", j.role || "expert");
    SYNC.renderStatus();
    return j;
  },
  async logout() {
    const base = SYNC.srvCfg().replace(/\/+$/, "");
    const token = SYNC.token();
    if (base && token) {
      try {
        await fetch(`${base}/api/logout`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch (_) {
        // خروج محلی حتی در حالت آفلاین انجام می‌شود؛ نشست سرور تا پایان اعتبار باقی می‌ماند.
      }
    }
    localStorage.removeItem("srv_token");
    localStorage.removeItem("srv_user");
    localStorage.removeItem("srv_role");
    SYNC.renderStatus();
  },

  /* ---------- رابط ---------- */
  renderStatus() {
    const el = $("syncStatus");
    if (!el) return;
    const q = SYNC.migrateQueue();
    const base = SYNC.srvCfg();
    if (!base || !SYNC.token()) {
      el.textContent = q.visits.length
        ? "برای همگام‌سازی " + fa(q.visits.length) + " مورد در صف، حساب سرور را تنظیم کنید."
        : "همگام‌سازی غیرفعال — حساب سرور تنظیم نشده (داده‌ها فقط روی این گوشی ذخیره می‌شوند).";
      el.className = "hint off";
    } else {
      el.textContent = `متصل: ${SYNC.user()} — ${fa(q.visits.length)} مورد در صف ارسال`;
      el.className = "hint on";
    }
    const btn = $("syncBtn");
    if (btn) btn.disabled = !base || !SYNC.token();
  },

  /* پایان بازدید: ثبت در صف */
  queueCurrentVisit() {
    const d = state.confirmed.map(s => ({
      name: s.dis.name, cat: s.dis.cat, confidence: s.conf,
      recs: Object.entries(s.dis.recs).filter(([k, v]) => v && v !== "—"),
    }));
    SYNC.addVisit({
      client_uid: "v" + Date.now(),
      gh_name: state.ghName || "",
      crop: state.crop, stage: state.stage,
      env: state.env, symptoms: [...state.symptoms],
      diagnoses: d,
      ai_labels: JSON.parse(localStorage.getItem("ai_labels") || "[]").slice(-5),
    });
  },
};
