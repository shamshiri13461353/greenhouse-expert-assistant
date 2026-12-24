/* ============================================================
   اتصال به هوش مصنوعی — تحلیل تصویر + زمینه بازدید
   پشتیبانی: OpenAI (سازگار با ChatGPT)، Gemini،
             و هر سرویس سفارشی سازگار با OpenAI (مفید برای ایران)
   خروجی ساختارمند (JSON) + انتخاب تشخیص توسط کارشناس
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
    return `تو یک دستیار تشخیص افتراقی بسیار دقیق برای کارشناس گلخانه هستی. محصولات این برنامه: گوجه‌فرنگی، خیار، فلفل و بادمجان.

زمینه بازدید:
- محصول: ${c} | مرحله رشد: ${st}
- دمای روز/شب: ${e.tempDay || "نامشخص"} / ${e.tempNight || "نامشخص"} درجه سانتی‌گراد
- رطوبت نسبی: ${e.humidity || "نامشخص"}٪ | تهویه: ${({ok:"مطلوب",poor:"ضعیف",none:"ناکافی"})[e.ventilation] || "نامشخص"}
- EC و pH محلول غذایی ورودی: ${e.ec || "نامشخص"} dS/m و ${e.ph || "نامشخص"}
- EC و pH زه‌آب: ${e.ecDrain || "نامشخص"} dS/m و ${e.phDrain || "نامشخص"}
- EC آب خام: ${e.ecWater || "نامشخص"} dS/m
- درصد زه‌آب: ${e.drainagePct || "نامشخص"}٪ | تعداد نوبت آبیاری روزانه: ${e.irrigations || "نامشخص"}
- بستر کشت: ${({coco_perlite:"کوکوپیت/پرلیت",rockwool:"راک‌وول",soil:"خاک",other:"سایر"})[e.substrate] || "نامشخص"}
- علائم انتخاب‌شده توسط کارشناس: ${syms}

روش تحلیل الزامی:
1) ابتدا فقط مشاهدات عینی عکس را توصیف کن: سن برگ درگیر (جوان/میانی/پیر)، الگوی بین‌رگبرگی یا حاشیه‌ای، تقارن، شکل لکه‌ها، نکروز، پیچیدگی، موزاییک، وجود آفت/میسلیوم و محل شروع علائم. اگر این موارد در عکس قابل مشاهده نیستند، حدس نزن.
2) تشخیص افتراقی را بین کمبود یا سمیت عناصر، عدم تعادل یونی و شوری، اختلال جذب ناشی از pH، مشکل ریشه و آبیاری، آفت، بیماری قارچی/باکتریایی/ویروسی و تنش محیطی انجام بده.
3) کمبود عنصر را صرفاً از روی رنگ برگ قطعی اعلام نکن. تحرک عنصر و سن برگ درگیر را لحاظ کن؛ کمبودهای مشابه را از هم جدا کن و توضیح بده چه داده‌ای برای تفکیک لازم است.
4) اختلاف EC ورودی و زه‌آب را فقط نشانه احتمالی وضعیت ناحیه ریشه بدان؛ از یک اندازه‌گیری منفرد نتیجه قطعی نگیر. مقدارها را با نوع بستر، مرحله رشد و روش نمونه‌گیری تفسیر کن.
5) برای هر گزینه شواهد موافق و مخالف، درجه اطمینان واقع‌بینانه و آزمون/مشاهده بعدی را بنویس. اگر داده کافی نیست، به‌صراحت تشخیص را نامشخص نگه دار و سؤال‌های تکمیلی مشخص پیشنهاد کن.
6) توصیه اصلاحی باید مرحله‌ای و کم‌خطر باشد. بدون شواهد کافی نسخه کوددهی یا سم‌پاشی قطعی، دوز حدسی یا تغییر شدید EC پیشنهاد نکن. آزمایش آب، محلول غذایی، زه‌آب، بافت گیاه یا بررسی ریشه را در صورت نیاز مشخص کن.

حداکثر ۳ تشخیص افتراقی را به ترتیب احتمال ارائه کن. «مشاهده»، «فرضیه» و «اقدام پیشنهادی» را با هم مخلوط نکن.

فقط JSON معتبر و بدون متن بیرون از JSON برگردان:
{
  "sufficient_image": true یا false,
  "image_notes": "شرح مشاهدات قابل اتکا در عکس",
  "missing_data": ["اطلاعات ضروریِ ثبت‌نشده"],
  "diagnoses": [
    {
      "name": "نام تشخیص احتمالی",
      "category": "تغذیه‌ای/شوری/ریشه‌ای/آفت/بیماری/اقلیمی/نامشخص",
      "confidence": عدد 0 تا 100,
      "evidence": "شواهد موافق",
      "evidence_against": "شواهد مخالف یا محدودیت تشخیص",
      "next_checks": "مشاهده یا آزمایش بعدی برای تفکیک",
      "immediate": "اقدام فوری کم‌خطر",
      "solution": "اقدام اصلاحی مشروط و مرحله‌ای",
      "lab_warning": "آزمایش لازم یا رشته خالی"
    }
  ],
  "expert_note": "مهم‌ترین نکته برای کارشناس"
}`;
  },

  /* ---------- فراخوانی سرویس ---------- */
  async refreshServerStatus() {
    const base = typeof SYNC !== "undefined" ? SYNC.srvCfg().replace(/\/+$/, "") : "";
    const token = typeof SYNC !== "undefined" ? SYNC.token() : "";
    if (!base) {
      AI.serverStatus = { reachable: false, configured: false, message: "آدرس API پیکربندی نشده است. GitHub Pages فقط رابط کاربری را میزبانی می‌کند و سرور تحلیل باید جداگانه مستقر شود." };
      AI.renderStatus();
      const info = $("aiServerConfigStatus");
      if (info) info.textContent = AI.serverStatus.message;
      return AI.serverStatus;
    }
    try {
      const healthResponse = await fetch(`${base}/api/health`, { headers: { "Accept": "application/json" } });
      const health = await healthResponse.json().catch(() => ({}));
      if (!healthResponse.ok || health.ok !== true) {
        throw new Error(health.detail || `API در دسترس نیست (HTTP ${healthResponse.status}).`);
      }
      AI.serverStatus = {
        reachable: true,
        configured: !!health.ai_configured,
        provider: health.provider,
        model: health.model,
        message: health.ai_configured ? "" : "سرور در دسترس است، اما کلید و مدل هوش مصنوعی در محیط سرور تنظیم نشده‌اند.",
      };
      if (!health.ai_configured) {
        // Backend is alive, but no provider credentials are configured.
      } else if (!token) {
        AI.serverStatus.message = "سرور و سرویس هوش مصنوعی آماده‌اند؛ برای تحلیل عکس ابتدا وارد حساب کاربری شوید.";
      } else {
        const statusResponse = await fetch(`${base}/api/ai/status`, { headers: { Authorization: `Bearer ${token}` } });
        const status = await statusResponse.json().catch(() => ({}));
        if (!statusResponse.ok) throw new Error(status.detail || "نشست ورود معتبر نیست؛ دوباره وارد شوید.");
        AI.serverStatus = { ...AI.serverStatus, ...status, reachable: true };
      }
    } catch (err) {
      AI.serverStatus = { reachable: false, configured: false, message: err.message || "ارتباط با API برقرار نشد." };
    }
    AI.renderStatus();
    const info = $("aiServerConfigStatus");
    if (info) info.textContent = AI.serverStatus.reachable
      ? (AI.serverStatus.configured
        ? `سرور متصل است · ${AI.serverStatus.provider || "AI"} · مدل ${AI.serverStatus.model || "پیش‌فرض"}${token ? "" : " · ورود لازم است"}`
        : AI.serverStatus.message)
      : AI.serverStatus.message;
    return AI.serverStatus;
  },

  async call(images) {
    if (!images || !images.length || images.length > 3) throw new Error("برای تحلیل، یک تا سه تصویر انتخاب کنید.");
    const status = await AI.refreshServerStatus();
    if (!status.configured) throw new Error(status.message || "سرویس هوش مصنوعی روی سرور پیکربندی نشده است.");
    if (!SYNC.token()) throw new Error("برای تحلیل عکس ابتدا وارد حساب کاربری شوید.");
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
    const response = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(response.detail || `خطای سرور (${r.status})`);

    // Accept the documented PHP proxy response and common provider response
    // shapes, so a frontend/backend version mismatch produces a useful error.
    const output = typeof response.text === "string" ? response.text
      : typeof response.output_text === "string" ? response.output_text
      : typeof response.output === "string" ? response.output
      : typeof response.content === "string" ? response.content
      : response.candidates?.[0]?.content?.parts?.find(part => typeof part.text === "string")?.text
      ?? response.choices?.[0]?.message?.content;
    if (typeof output !== "string" || !output.trim()) {
      const fields = Object.keys(response || {}).join("، ") || "هیچ‌کدام";
      throw new Error(`سرور پاسخ متنی تحلیل را برنگرداند (فیلدهای پاسخ: ${fields}). احتمالاً فایل‌های رابط و API روی هاست هم‌نسخه نیستند.`);
    }
    const data = AI.parseJSON(output);
    AI.bumpUsage(b64List.length);
    return { ms: Date.now() - t0, data, provider: response.provider || status.provider, model: response.model || status.model || "" };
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


  parseJSON(text) {
    if (typeof text !== "string" || !text.trim()) {
      throw new Error("متن قابل‌خواندن از سرویس هوش مصنوعی دریافت نشد.");
    }
    try { return JSON.parse(text); }
    catch (e) {
      const m = text.match(/\\{[\\s\\S]*\\}/);
      if (m) return JSON.parse(m[0]);
      throw new Error("پاسخ سرویس هوش مصنوعی JSON معتبر نبود.");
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
        ${dg.evidence ? `<p><strong>شواهد موافق:</strong> ${escHTML(dg.evidence)}</p>` : ""}
        ${dg.evidence_against ? `<p><strong>شواهد مخالف / محدودیت:</strong> ${escHTML(dg.evidence_against)}</p>` : ""}
        ${dg.next_checks ? `<p><strong>بررسی بعدی:</strong> ${escHTML(dg.next_checks)}</p>` : ""}
        ${dg.immediate ? `<p><strong>فوری:</strong> ${escHTML(dg.immediate)}</p>` : ""}
        ${dg.solution ? `<p><strong>راه‌حل:</strong> ${escHTML(dg.solution)}</p>` : ""}
        ${dg.lab_warning ? `<p><strong class="rk-warn">آزمایشگاه:</strong> ${escHTML(dg.lab_warning)}</p>` : ""}
        <button class="btn ghost small ai-confirm" data-i="${i}">انتخاب این تشخیص</button>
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
          const saved = await AI.confirmExpert(dg);
          btn.textContent = saved.synced
            ? "✓ پرونده برای بررسی مدیر ارسال شد"
            : "✓ در صف محلی؛ با اتصال اینترنت همگام‌سازی خواهد شد";
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "انتخاب این تشخیص";
          alert("ثبت تشخیص منتخب ناموفق بود: " + err.message);
        }
      });
    });
  },

  async confirmExpert(dg) {
    // Save only after the expert explicitly confirms a diagnosis.
    const name = String(dg.name || "").trim();
    if (!name) throw new Error("نام تشخیص در پاسخ هوش مصنوعی خالی است.");
    if (!PHOTO.files.length) throw new Error("تصویر بازدید در دسترس نیست؛ لطفاً دوباره عکس را انتخاب کنید.");
    if (!SYNC.token()) throw new Error("برای ثبت پرونده در بانک مشترک ابتدا وارد حساب سرور شوید.");

    const imagePayloads = await Promise.all(PHOTO.files.slice(0, 3).map(pf => AI.toDataURL(pf.url)));
    const imageDataUrls = imagePayloads.map(value => "data:image/jpeg;base64," + value);
    const totalBytes = imagePayloads.reduce((sum, value) => sum + value.length, 0);
    if (imageDataUrls[0].length > 5_900_000) throw new Error("حجم تصویر اصلی برای ثبت پرونده بیش از حد مجاز است؛ لطفاً عکس را کوچک‌تر کنید.");
    if (totalBytes > 15_000_000) throw new Error("حجم مجموع تصاویر برای ارسال پرونده زیاد است؛ تعداد یا وضوح عکس‌ها را کاهش دهید.");

    const categoryMap = {
      "تغذیه‌ای": "تغذیه‌ای", "شوری": "تغذیه‌ای", "ریشه‌ای": "فیزیولوژیک",
      "آفت": "آفت", "بیماری": "بیماری", "اقلیمی": "اقلیمی",
    };
    const recs = {
      "شواهد موافق": dg.evidence || "",
      "شواهد مخالف / محدودیت": dg.evidence_against || "",
      "بررسی بعدی": dg.next_checks || "",
      "اقدام فوری": dg.immediate || "",
      "راه‌حل پیشنهادی": dg.solution || "",
      "هشدار آزمایشگاهی": dg.lab_warning || "",
    };
    const item = {
      dis: { id: null, name, cat: categoryMap[dg.category] || "هوش مصنوعی", recs },
      score: Number(dg.confidence) || 0,
      conf: Math.max(0, Math.min(100, Number(dg.confidence) || 0)),
      source: "ai",
    };
    const rawAI = {
      analysis: AI.currentResult?.data || {},
      selected_diagnosis: dg,
      provider: AI.currentResult?.provider || AI.serverStatus?.provider || "",
      model: AI.currentResult?.model || AI.serverStatus?.model || "",
      additional_images: imageDataUrls.slice(1),
    };
    const clientUid = "ai-" + Date.now() + "-" + Math.random().toString(36).slice(2, 9);
    SYNC.addCase({
      client_uid: clientUid,
      crop: state.crop,
      stage: state.stage || "",
      diagnosis: name,
      note: state.ghName ? "گلخانه: " + state.ghName : "",
      image: imageDataUrls[0],
      raw_ai: rawAI,
    });

    // Try immediate server submission after confirmation; preserve local queue on failure.
    let synced = false;
    try {
      await SYNC.push();
      synced = !SYNC.queue().cases.some(x => x.client_uid === clientUid);
    } catch (err) {
      console.warn("Confirmed case remains queued for sync:", err?.message || err);
    }

    state.aiConfirmed = state.aiConfirmed.filter(x => x.dis.name.trim().toLowerCase() !== name.toLowerCase());
    state.aiConfirmed.push(item);
    const labels = JSON.parse(localStorage.getItem("ai_labels") || "[]");
    labels.push({
      ts: new Date().toISOString(),
      crop: state.crop, stage: state.stage, env: state.env,
      image_count: PHOTO.files.length,
      ai_diagnosis: name,
      confirmed_by: "کارشناس",
      sync_status: synced ? "submitted" : "pending",
    });
    localStorage.setItem("ai_labels", JSON.stringify(labels.slice(-100)));
    return { synced };
  },
  renderStatus() {
    const el = $("aiStatus");
    if (!el) return;
    const u = AI.usage();
    const status = AI.serverStatus || {};
    const configured = !!status.configured;
    const loggedIn = typeof SYNC !== "undefined" && !!SYNC.token();
    if (!status.reachable || !configured || !loggedIn) {
      el.textContent = status.message || "برای تحلیل عکس، اتصال API و ورود به حساب لازم است.";
      el.className = "hint off";
    } else {
      const p = { openai: "OpenAI", gemini: "Gemini", custom: "سرویس سفارشی", gisoo: "گیسو" }[status.provider] || "هوش مصنوعی";
      el.textContent = `متصل و آماده · ${p} · مدل: ${status.model || "پیش‌فرض"} · کیفیت ${AI.cfg?.quality === "high" ? "دقیق" : "اقتصادی"} · ${fa(u.calls)} تحلیل در این دستگاه`;
      el.className = "hint on";
    }
    const btn = $("aiAnalyzeBtn");
    if (btn) btn.disabled = !configured || !loggedIn || !PHOTO.files.length;
  },
};
