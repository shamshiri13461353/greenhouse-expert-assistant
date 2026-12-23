/* ============================================================
   اتصال به هوش مصنوعی — تحلیل تصویر + زمینه بازدید
   پشتیبانی: OpenAI (سازگار با ChatGPT)، Gemini،
             و هر سرویس سفارشی سازگار با OpenAI (مفید برای ایران)
   خروجی ساختارمند (JSON) + تأیید کارشناس + ذخیره برچسب
   ============================================================ */

const AI = {
  cfg: null,
  currentResult: null,
  serverStatus: null,

  load() {
    try { AI.cfg = JSON.parse(localStorage.getItem("ai_cfg") || "null"); } catch (e) { AI.cfg = null; }
    if (AI.cfg) AI.renderStatus();
  },
  save(cfg) {
    AI.cfg = cfg;
    localStorage.setItem("ai_cfg", JSON.stringify(cfg));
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
    const base = typeof SYNC !== "undefined" ? SYNC.srvCfg().replace(/\\/+$/, "") : "";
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
    const base = SYNC.srvCfg().replace(/\\/+$/, "");
    const r = await fetch(`${base}/api/ai/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SYNC.token()}` },
      body: JSON.stringify({ prompt, images: b64List, detail }),
    });
    const response = await r.json();
    if (!r.ok) throw new Error(response.detail || `خطای سرور (${r.status})`);
    AI.bumpUsage(b64List.length);
    return { ms: Date.now() - t0, data: AI.parseJSON(response.text) };
  },

  async toDataURL(url) {
    const blob = await fetch(url).then(r => r.blob());
    return await new Promise(res => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result.split(",")[1]);
      fr.readAsDataURL(blob);
    });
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

  async callOpenAI(prompt, b64s, detail) {
    const base = AI.cfg.provider === "custom" ? (AI.cfg.baseUrl || "").replace(/\/+$/, "") : "https://api.openai.com/v1";
    const model = AI.cfg.model || (AI.cfg.provider === "custom" ? "" : "gpt-4o-mini");
    const content = [{ type: "text", text: prompt }];
    b64s.forEach(b => content.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${b}`, detail } }));
    const r = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${AI.cfg.key}` },
      body: JSON.stringify({ model, messages: [{ role: "user", content }], temperature: 0.2, response_format: { type: "json_object" } }),
    });
    if (!r.ok) throw new Error(`خطای سرویس (${r.status}): ${await r.text().then(t => t.slice(0, 200))}`);
    const j = await r.json();
    return j.choices[0].message.content;
  },

  async callGemini(prompt, b64s, detail) {
    // کلیدهای جدید گوگل (AQ. — auth keys) فقط با هدر x-goog-api-key کار می‌کنند؛
    // کلیدهای قدیمی AIza با هر دو روش. نام مدل نامشخص → چند مدل به‌ترتیب امتحان می‌شود.
    const isAuth = AI.cfg.key.startsWith("AQ.");
    const candidates = (AI.cfg.model ? [AI.cfg.model] : [])
      .concat(isAuth
        ? ["gemini-flash-latest", "gemini-3.8-flash", "gemini-3.5-flash-lite"]
        : ["gemini-flash-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite"]);
    const parts = [{ text: prompt }];
    b64s.forEach(b => parts.push({ inline_data: { mime_type: "image/jpeg", data: b } }));
    let lastErr = null;
    for (const model of [...new Set(candidates)]) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const headers = { "Content-Type": "application/json" };
      if (isAuth) headers["x-goog-api-key"] = AI.cfg.key;
      else url += `?key=${encodeURIComponent(AI.cfg.key)}`;
      let r = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0.2, responseMimeType: "application/json" } }),
      });
      if (r.ok) {
        const j = await r.json();
        return j.candidates[0].content.parts[0].text;
      }
      const body = await r.text().then(t => t.slice(0, 150));
      lastErr = new Error(`خطای سرویس (${r.status}) با مدل ${model}: ${body}`);
      if (r.status === 503) {
        // 503 = سرور گوگل موقتاً شلوغ/در دسترس نیست؛ دو بار با فاصله تلاش کن، بعد مدل بعدی
        for (let retry = 0; retry < 2 && r.status === 503; retry++) {
          await new Promise(res => setTimeout(res, 2500 * (retry + 1)));
          const r2 = await fetch(url, {
            method: "POST", headers,
            body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0.2, responseMimeType: "application/json" } }),
          });
          if (r2.ok) { const j2 = await r2.json(); return j2.candidates[0].content.parts[0].text; }
          r = r2;
        }
        continue;  // مدل بعدی
      }
      if (r.status === 429) continue;  // سهمیه این مدل پر شده → مدل بعدی (سهمیه‌ی مدل‌های lite جدا است)
      if (r.status !== 404 && r.status !== 401) throw lastErr;  // بقیه خطاها واقعی‌اند
    }
    if (lastErr && lastErr.message.includes("429")) {
      throw new Error("سهمیه‌ی رایگان امروز تمام شده است. فردا دوباره امتحان کنید (سهمیه‌ی رایگان روزانه‌ی گوگل به‌طور خودکار بازنشانی می‌شود)، یا در Google AI Studio طرح پرداختی را فعال کنید.");
    }
    throw lastErr || new Error("هیچ مدل پاسخ نداد.");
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
          <h4>${i === 0 ? "🤖 " : ""}${dg.name}</h4>
          <span class="conf">${fa(dg.confidence || 0)}٪</span>
        </div>
        <div class="bar"><div class="bar-fill" style="width:${Math.min(100, dg.confidence || 0)}%"></div></div>
        ${dg.evidence ? `<p><strong>شواهد:</strong> ${dg.evidence}</p>` : ""}
        ${dg.immediate ? `<p><strong>فوری:</strong> ${dg.immediate}</p>` : ""}
        ${dg.solution ? `<p><strong>راه‌حل:</strong> ${dg.solution}</p>` : ""}
        ${dg.lab_warning ? `<p><strong class="rk-warn">آزمایشگاه:</strong> ${dg.lab_warning}</p>` : ""}
        <button class="btn ghost small ai-confirm" data-i="${i}">تأیید و افزودن به تشخیص‌های من</button>
      </div>`).join("");
    el.innerHTML = `
      <div class="ai-meta">${d.sufficient_image === false ? "⚠️ عکس برای تشخیص قطعی کافی نیست. " : ""}تحلیل در ${fa(Math.round(result.ms / 100) / 10)} ثانیه — نسخه‌ی هوش مصنوعی، تصمیم نهایی با کارشناس.</div>
      ${d.image_notes ? `<p class="hint">👁 ${d.image_notes}</p>` : ""}
      ${cards || `<p class="hint">تشخیصی ارائه نشد.</p>`}
      ${d.expert_note ? `<p class="hint"><strong>نکته:</strong> ${d.expert_note}</p>` : ""}`;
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
          provider: AI.cfg?.provider || "unknown",
          model: AI.cfg?.model || "",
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
