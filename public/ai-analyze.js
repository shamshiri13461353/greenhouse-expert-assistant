/* ============================================================
   اتصال به هوش مصنوعی — تحلیل تصویر + زمینه بازدید
   پشتیبانی: OpenAI (سازگار با ChatGPT)، Gemini،
             و هر سرویس سفارشی سازگار با OpenAI (مفید برای ایران)
   خروجی ساختارمند (JSON) + تأیید کارشناس + ذخیره برچسب
   ============================================================ */

const escHTML = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[ch]));

const AI = {
  cfg: null,
  currentResult: null,
  serverStatus: null,

  load() {
    try { AI.cfg = JSON.parse(localStorage.getItem("ai_cfg") || "null"); } catch (e) { AI.cfg = null; }
    // مهاجرت تنظیمات قدیمی: هیچ کلید API در مرورگر باقی نمی‌ماند.
    if (AI.cfg && AI.cfg.key) {
      AI.cfg = { quality: AI.cfg.quality === "high" ? "high" : "low" };
      localStorage.setItem("ai_cfg", JSON.stringify(AI.cfg));
    }
    if (AI.cfg) AI.renderStatus();
  },
  save(cfg) {
    AI.cfg = { quality: cfg.quality === "high" ? "high" : "low" };
    localStorage.setItem("ai_cfg", JSON.stringify(AI.cfg));
    AI.renderStatus();
  },
  usage() { return JSON.parse(localStorage.getItem("ai_usage") || '{"calls":0,"images":0}'); },
  bumpUsage(nImg) {
    const u = AI.usage(); u.calls++; u.images += nImg;
    localStorage.setItem("ai_usage", JSON.stringify(u));
    AI.renderStatus();
  },

  /* ---------- پرامپت تخصصی ---------- */
  buildPrompt() {
    const e = state.env, c = CROPS[state.crop], st = STAGES[state.stage];
    const syms = [...state.symptoms].map(s => s.split("|")[1]).join("؛ ") || "علامتی تیک نخورده";
    return `تو کارشناس گیاه‌پزشکی گلخانه‌ای هستی که فقط با این چهار محصول کار می‌کند: گوجه‌فرنگی، خیار، فلفل، بادمجان.

مشخصات این بازدید:
- محصول: ${c}
- مرحله رشد: ${st}
- دمای روز: ${e.tempDay || "؟"} °C | دمای شب: ${e.tempNight || "؟"} °C
- رطوبت نسبی: ${e.humidity || "؟"}٪
- EC: ${e.ec || "؟"} | pH: ${e.ph || "؟"}
- تهویه: ${({ok:"مطلوب",poor:"ضعیف",none:"ناکافی"})[e.ventilation] || "؟"}
- علائمی که کارشناس در میدان تیک زده: ${syms}

تصویر(های) پیوسته از بوته/برگ این گلخانه است.
وظیفه: حداکثر ۳ تشخیص محتمل را به‌تفکیک رتبه‌بندی کن. برای هر تشخیص شواهد دیداری در عکس، اقدام فوری، راه‌حل تغذیه‌ای/اقلیمی، و اگر تشخیص قطعی نیاز به آزمایشگاه دارد هشدار بده. اگر عکس برای تشخیص کافی نیست، صادقانه بگو.

فقط و فقط JSON معتبر برگردان، بدون هیچ متن اضافه، با این ساختار:
{
  "sufficient_image": true یا false,
  "image_notes": "توضیح یک‌جمله‌ای آنچه در عکس می‌بینی",
  "diagnoses": [
    {"name": "نام عارضه", "confidence": عدد 0 تا 100,
     "evidence": "شواهد در عکس", "immediate": "اقدام فوری",
     "solution": "راه‌حل تغذیه‌ای/اقلیمی", "lab_warning": "هشدار آزمایشگاهی یا خالی"}
  ],
  "expert_note": "یک نکته‌ی مهم برای کارشناس"
}`;
  },

  /* ---------- فراخوانی سرویس ---------- */
  async refreshServerStatus() {
    const base = typeof SYNC !== "undefined" ? SYNC.srvCfg().replace(/\/+$/, "") : "";
    const token = typeof SYNC !== "undefined" ? SYNC.token() : "";
    if (!base || !token) {
      AI.serverStatus = { configured: false, message: "ابتدا به حساب سرور وارد شوید." };
      AI.renderStatus();
      return AI.serverStatus;
    }
    try {
      const r = await fetch(`${base}/api/ai/status`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await r.json();
      if (!r.ok) throw new Error(data.detail || "وضعیت سرویس قابل دریافت نیست.");
      AI.serverStatus = data;
    } catch (err) {
      AI.serverStatus = { configured: false, message: err.message };
    }
    AI.renderStatus();
    const info = $("aiServerConfigStatus");
    if (info) info.textContent = AI.serverStatus.configured
      ? `سرویس آماده است: ${AI.serverStatus.provider} · مدل: ${AI.serverStatus.model || "پیش‌فرض"}`
      : (AI.serverStatus.message || "سرویس هوش مصنوعی روی سرور تنظیم نشده است.");
    return AI.serverStatus;
  },

  async call(images) {
    if (!images || !images.length || images.length > 3) throw new Error("برای تحلیل، یک تا سه تصویر انتخاب کنید.");
    const status = await AI.refreshServerStatus();
    if (!status.configured) throw new Error(status.message || "سرویس هوش مصنوعی روی سرور پیکربندی نشده است.");
    const prompt = AI.buildPrompt();
    const detail = AI.cfg?.quality === "high" ? "high" : "low";
    const b64List = await Promise.all(images.map(pf => AI.toDataURL(pf.url)));
    const t0 = Date.now();
    const base = typeof SYNC !== "undefined" ? SYNC.srvCfg().replace(/\/+$/, "") : "";
    const r = await fetch(`${base}/api/ai/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SYNC.token()}` },
      body: JSON.stringify({ prompt, images: b64List, detail }),
    });
    const response = await r.json();
    if (!r.ok) throw new Error(response.detail || `خطای سرور (${r.status})`);
    AI.bumpUsage(b64List.length);
    return { ms: Date.now() - t0, data: AI.parseJSON(response.text), provider: response.provider || status.provider, model: response.model || status.model || "" };
  },

  async toDataURL(url) {
    const blob = await fetch(url).then(r => {
      if (!r.ok) throw new Error("بارگذاری تصویر برای تحلیل ناموفق بود.");
      return r.blob();
    });
    if (!blob.type.startsWith("image/")) throw new Error("فایل انتخاب‌شده تصویر معتبر نیست.");
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = objectUrl;
      });
      // Normalize every supported image to JPEG because the server AI proxy
      // sends image/jpeg to providers. Resize to keep payloads within limits.
      const scale = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("پردازش تصویر در این مرورگر پشتیبانی نمی‌شود.");
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.86).split(",")[1];
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  },

  // تصویر را پیش از قرارگرفتن در صف سرور به JPEG کم‌حجم تبدیل می‌کند.
  async submissionImage(url) {
    const blob = await fetch(url).then(r => r.blob());
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = objectUrl;
      });
      const scale = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.72);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  },

  parseJSON(text) {
    try { return JSON.parse(text); }
    catch (e) {
      const m = text.match(/\{[\s\S]*\}/);
      if (m) return JSON.parse(m[0]);
      throw new Error("پاسخ سرویس JSON نبود.");
    }
  },

  /* ---------- رابط نتیجه + تأیید کارشناس ---------- */
  render(result) {
    const el = $("aiResult");
    AI.currentResult = result;
    const d = result.data;
    const cards = (d.diagnoses || []).map((dg, i) => `
      <div class="ai-diag">
        <div class="result-head">
          <h4>${i === 0 ? "🤖 " : ""}${escHTML(dg.name)}</h4>
          <span class="conf">${fa(dg.confidence || 0)}٪</span>
        </div>
        <div class="bar"><div class="bar-fill" style="width:${Math.min(100, dg.confidence || 0)}%"></div></div>
        ${dg.evidence ? `<p><strong>شواهد:</strong> ${escHTML(dg.evidence)}</p>` : ""}
        ${dg.immediate ? `<p><strong>فوری:</strong> ${escHTML(dg.immediate)}</p>` : ""}
        ${dg.solution ? `<p><strong>راه‌حل:</strong> ${escHTML(dg.solution)}</p>` : ""}
        ${dg.lab_warning ? `<p><strong class="rk-warn">آزمایشگاه:</strong> ${escHTML(dg.lab_warning)}</p>` : ""}
        <button class="btn ghost small ai-confirm" data-i="${i}">تأیید و افزودن به تشخیص‌های من</button>
      </div>`).join("");
    el.innerHTML = `
      <div class="ai-meta">${d.sufficient_image === false ? "⚠️ عکس برای تشخیص قطعی کافی نیست. " : ""}تحلیل در ${fa(Math.round(result.ms / 100) / 10)} ثانیه — نسخه‌ی هوش مصنوعی، تصمیم نهایی با کارشناس.</div>
      ${d.image_notes ? `<p class="hint">👁 ${escHTML(d.image_notes)}</p>` : ""}
      ${cards || `<p class="hint">تشخیصی ارائه نشد.</p>`}
      ${d.expert_note ? `<p class="hint"><strong>نکته:</strong> ${escHTML(d.expert_note)}</p>` : ""}`;
    el.querySelectorAll(".ai-confirm").forEach(btn => {
      btn.addEventListener("click", async () => {
        const dg = d.diagnoses[+btn.dataset.i];
        btn.disabled = true;
        btn.textContent = "در حال ثبت...";
        try {
          await AI.confirmExpert(dg);
          btn.textContent = "✓ تأیید شد و در صف بررسی مدیر قرار گرفت";
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "تأیید و افزودن به تشخیص‌های من";
          alert("ثبت پرونده ناموفق بود: " + err.message);
        }
      });
    });
  },

  async confirmExpert(dg) {
    // ۱) افزودن علامت شاخص نزدیک‌ترین عارضه‌ی پایگاه دانش (اگر بود)
    const match = KB_ALL.find(x => dg.name && (x.name.includes(dg.name) || dg.name.includes(x.name.split("(")[0].trim())));
    if (match && match.crops.includes(state.crop)) {
      const firstSym = Object.keys(match.symptoms)[0];
      state.symptoms.add(match.id + "|" + firstSym);
      const cb = document.querySelector(`.sym input[data-dis="${match.id}"][value="${CSS.escape(firstSym)}"]`);
      if (cb) cb.checked = true;
    }
    // ۲) ذخیره برچسب برای دیتاست فاز ۲ (عکس + تشخیص تأییدشده‌ی کارشناس)
    const labels = JSON.parse(localStorage.getItem("ai_labels") || "[]");
    labels.push({
      ts: new Date().toISOString(),
      crop: state.crop, stage: state.stage, env: state.env,
      image_count: PHOTO.files.length,
      ai_diagnosis: dg.name,
      confirmed_by: "کارشناس",
    });
    localStorage.setItem("ai_labels", JSON.stringify(labels));

    // تحلیل کامل و تصویر فشرده‌شده فقط پس از تأیید صریح کارشناس وارد صف مدیر می‌شوند.
    if (typeof SYNC !== "undefined" && PHOTO.files.length) {
      const image = await AI.submissionImage(PHOTO.files[0].url);
      const analysis = AI.currentResult ? AI.currentResult.data : {};
      SYNC.addDataset({
        client_uid: "ai-" + Date.now() + "-" + Math.floor(Math.random() * 100000),
        crop: state.crop || "unknown",
        stage: state.stage || "",
        diagnosis: dg.name,
        note: "تشخیص هوش مصنوعی پس از بررسی کارشناس تأیید شد.",
        image,
        raw_ai: {
          provider: AI.currentResult?.provider || AI.serverStatus?.provider || "unknown",
          model: AI.currentResult?.model || AI.serverStatus?.model || "",
          analysis,
          expert_confirmed_diagnosis: dg,
          expert_confirmed_at: new Date().toISOString(),
          context: {
            crop: state.crop, stage: state.stage, env: state.env,
            symptoms: [...state.symptoms],
          },
        },
      });
    }
  },

  renderStatus() {
    const el = $("aiStatus");
    if (!el) return;
    const u = AI.usage();
    const configured = !!(AI.serverStatus && AI.serverStatus.configured);
    if (!configured) {
      el.textContent = (AI.serverStatus && AI.serverStatus.message) || "هوش مصنوعی روی سرور پیکربندی نشده است؛ ابتدا به حساب سرور وارد شوید.";
      el.className = "hint off";
    } else {
      const p = { openai: "OpenAI", gemini: "Gemini", custom: "سرویس سفارشی" }[AI.serverStatus.provider] || "هوش مصنوعی";
      el.textContent = `فعال روی سرور: ${p} · مدل: ${AI.serverStatus.model || "پیش‌فرض"} · کیفیت ${AI.cfg?.quality === "high" ? "دقیق" : "اقتصادی"} · تاکنون ${fa(u.calls)} تحلیل (${fa(u.images)} عکس)`;
      el.className = "hint on";
    }
    const btn = $("aiAnalyzeBtn");
    if (btn) btn.disabled = !configured || !PHOTO.files.length;
  },
};
