/* ============================================================
   دستیار کارشناس — منطق برنامه (نسخه محصول‌محور)
   جریان: انتخاب محصول ← مشخصات ← محیط ← علائم ← تشخیص ← گزارش
   ============================================================ */

const KB_ALL = [...KB, ...KB_EXTRA, ...KB_PESTS, ...KB_DISEASES];
/* عارضه‌هایی که عکس مرجع دارند (فایل در img/) */
const IMG_MAP = {
  mg_def:1, fe_def:1, ca_def:1, salt_stress:1, powdery_mildew:1, botrytis:1,
  whitefly:1, red_spider:1, leafminer:1, virus_tylcv:1, thrips:1, aphids:1,
  nematode:1, heliothis:1, fusarium_wilt:1, cmv:1, bacterial_spot:1,
};
/* عکس اختصاصی محصول: اگر فایل «شناسه_محصول» وجود داشته باشد، مقدم است */
const IMG_CROP_SPECIFIC = {
  powdery_mildew: { tomato: "powdery_mildew_tomato", cucumber: "powdery_mildew_cucumber" },
};
function imgFile(disId) {
  const sp = IMG_CROP_SPECIFIC[disId];
  if (sp && sp[state.crop]) return sp[state.crop];
  return disId;
}

/* ===== حالت برنامه ===== */
const state = {
  crop: null, stage: null, ghName: "",
  env: {}, symptoms: new Set(), confirmed: [],
};

const fa = n => Number(n).toLocaleString("fa-IR");
const $ = id => document.getElementById(id);

function showStep(id) {
  document.querySelectorAll(".step").forEach(s => s.classList.remove("active"));
  $(id).classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ===== دروازه ورود: انتخاب محصول ===== */
function renderCropCounts() {
  document.querySelectorAll(".crop-card").forEach(card => {
    const c = card.dataset.crop;
    const n = KB_ALL.filter(d => d.crops.includes(c)).length;
    card.querySelector(".crop-count").textContent = fa(n) + " عارضه در پایگاه دانش";
  });
}
document.querySelectorAll(".crop-card").forEach(card => {
  card.addEventListener("click", () => {
    state.crop = card.dataset.crop;
    state.symptoms.clear(); state.confirmed = [];
    $("cropBadge").hidden = false;
    $("cropBadge").textContent = CROPS[state.crop] + " ✕";
    $("appSub").textContent = "حالت فعال: " + CROPS[state.crop];
    renderEnvHint(); showStep("step-setup");
  });
});
$("cropBadge").addEventListener("click", () => {
  if (!confirm("محصول تغییر کند؟ علائم انتخاب‌شده‌ی این بازدید پاک می‌شود.")) return;
  state.crop = null; state.symptoms.clear(); state.confirmed = [];
  $("cropBadge").hidden = true;
  $("appSub").textContent = "ابتدا محصول را انتخاب کنید";
  showStep("step-crop");
});

/* ===== مرحله ۱ ===== */
$("stageChips").addEventListener("click", e => {
  const b = e.target.closest(".chip"); if (!b) return;
  document.querySelectorAll("#stageChips .chip").forEach(x => x.classList.remove("on"));
  b.classList.add("on"); state.stage = b.dataset.stage;
});
$("toStep2").addEventListener("click", () => {
  state.ghName = $("ghName").value.trim();
  if (!state.stage) return alert("مرحله رشد را انتخاب کنید.");
  renderEnvHint(); showStep("step-env");
});

/* ===== مرحله ۲ ===== */
function readEnv() {
  return {
    tempDay: $("tempDay").value, tempNight: $("tempNight").value,
    humidity: $("humidity").value, ec: $("ec").value,
    ph: $("ph").value, ventilation: $("ventilation").value,
  };
}
function renderEnvHint() {
  const d = readEnv(); state.env = d;
  const tips = [];
  if (+d.tempDay >= 32) tips.push("دمای روز بالاست — ریسک تنش گرمایی و ریزش گل");
  if (+d.tempNight < 14) tips.push("دمای شب پایین است — ریسک تنش سرمایی و پنجه‌گاوی");
  if (+d.humidity >= 85) tips.push("رطوبت بالاست — ریسک بیماری‌های قارچی");
  if (+d.humidity < 50) tips.push("رطوبت پایین است — شرایط مساعد کنه قرمز");
  if (+d.ec >= 3.5) tips.push("EC بالاست — ریسک شوری و آند");
  if (+d.ph >= 7) tips.push("pH قلیایی است — ریسک کمبود آهن، منیزیم، روی و منگنز");
  if (+d.ph > 0 && +d.ph < 5.5) tips.push("pH اسیدی است — ریسک کمبود مولیبدن و سمیت عناصر");
  $("envHint").textContent = tips.length ? "⚠️ هشدار محیطی: " + tips.join(" · ") : "✅ شرایط محیطی ثبت‌شده در محدوده متعارف است.";
}
["tempDay","tempNight","humidity","ec","ph","ventilation"].forEach(id =>
  $(id).addEventListener("input", renderEnvHint));
$("back1").addEventListener("click", () => showStep("step-setup"));
$("toStep3").addEventListener("click", () => { renderSymList(); showStep("step-sym"); });

/* ===== مرحله ۳: علائم (فقط عارضه‌های محصول فعال) ===== */
function kbForCrop() {
  return KB_ALL.filter(d => d.crops.includes(state.crop));
}
function renderSymList() {
  const list = $("symList"); list.innerHTML = "";
  kbForCrop().forEach(dis => {
    if (dis.stages.length && !dis.stages.includes(state.stage)) return;
    const box = document.createElement("div"); box.className = "dis-block";
    const img = IMG_MAP[dis.id]
      ? `<img class="ref-thumb" loading="lazy" src="img/${imgFile(dis.id)}.jpg" data-dis="${dis.id}" alt="تصویر مرجع ${dis.name}">`
      : "";
    box.innerHTML = `<div class="dis-head"><h3>${dis.name} <span class="tag ${catClass(dis.cat)}">${dis.cat}</span></h3>${img}</div>`;
    Object.keys(dis.symptoms).forEach(sym => {
      const lbl = document.createElement("label"); lbl.className = "sym";
      lbl.innerHTML = `<input type="checkbox" data-dis="${dis.id}" value="${sym}"><span>${sym}</span>`;
      box.appendChild(lbl);
    });
    list.appendChild(box);
  });
}
function catClass(c) {
  return c === "آفت" ? "tag-pest" : c === "بیماری" ? "tag-disease" : c === "اقلیمی" ? "tag-climate" : c === "فیزیولوژیک" ? "tag-physio" : "tag-nutri";
}
$("symList").addEventListener("change", e => {
  const cb = e.target; if (cb.type !== "checkbox") return;
  cb.checked ? state.symptoms.add(cb.dataset.dis + "|" + cb.value) : state.symptoms.delete(cb.dataset.dis + "|" + cb.value);
});
$("back2").addEventListener("click", () => showStep("step-env"));
$("toStep4").addEventListener("click", runDiagnosis);

/* ===== موتور تشخیص ===== */
function activeConds() {
  const out = new Set();
  Object.keys(COND_LABELS).forEach(k => { if (COND_LABELS[k].check(state.env)) out.add(k); });
  return out;
}
function runDiagnosis() {
  const conds = activeConds();
  const scores = [];
  kbForCrop().forEach(dis => {
    if (dis.stages.length && !dis.stages.includes(state.stage)) return;
    let score = 0;
    const maxSym = Object.values(dis.symptoms).reduce((a,b)=>a+b,0);
    Object.entries(dis.symptoms).forEach(([sym, w]) => {
      if (state.symptoms.has(dis.id + "|" + sym)) score += w;
    });
    Object.entries(dis.conditions).forEach(([c, w]) => { if (conds.has(c)) score += w; });
    if (dis.stages.length && dis.stages.includes(state.stage)) score *= 1.15;
    const conf = Math.round(100 * score / (maxSym + 5));
    if (score > 0) scores.push({ dis, score, conf });
  });
  scores.sort((a,b) => b.score - a.score);
  // مصاحبه تفکیکی: اگر دو کاندیدای اول نزدیک‌اند و هنوز سوال نپرسیده‌ایم
  if (!CLARIFY.state && CLARIFY.needed(scores)) {
    const qs = CLARIFY.discriminators(scores[0].dis, scores[1].dis);
    if (qs.length >= 2) {
      CLARIFY.render(qs, scores[0], scores[1]);
      showStep("step-clarify");
      return;
    }
  }
  state.confirmed = scores.slice(0, 4);
  renderResults(conds);
  showStep("step-result");
}
function renderResults(conds) {
  const el = $("results"); el.innerHTML = "";
  if (!state.confirmed.length) {
    el.innerHTML = `<div class="card empty">هیچ عارضه‌ای با علائم انتخابی همخوان نبود.<br>علائم بیشتری علامت بزنید یا شرایط محیطی را بازبینی کنید.</div>`;
    return;
  }
  const envNotes = [...conds].map(c => COND_LABELS[c].label);
  if (envNotes.length) {
    el.insertAdjacentHTML("beforeend", `<div class="card env-note"><strong>شرایط زمینه‌ساز ثبت‌شده:</strong><ul>${envNotes.map(x=>`<li>${x}</li>`).join("")}</ul></div>`);
  }
  state.confirmed.forEach((s, i) => {
    const d = s.dis, pct = Math.min(95, Math.max(10, s.conf));
    el.insertAdjacentHTML("beforeend", `
      <div class="card result">
        <div class="result-head">
          <h3>${i === 0 ? "🔒 " : ""}${d.name}</h3>
          <span class="conf">${fa(pct)}٪ تطابق</span>
        </div>
        <div class="bar"><div class="bar-fill" style="width:${pct}%"></div></div>
        <span class="tag ${catClass(d.cat)}">${d.cat}</span>
        ${IMG_MAP[d.id] ? `<img class="ref-img" loading="lazy" src="img/${imgFile(d.id)}.jpg" alt="تصویر مرجع ${d.name}">` : ""}
        <div class="recs">
          ${Object.entries(d.recs).filter(([k,v]) => v && v !== "—").map(([k,v]) =>
            `<p><strong class="rk rk-${k === "هشدار" ? "warn" : "ok"}">${k}:</strong> ${v}</p>`).join("")}
        </div>
      </div>`);
  });
  el.insertAdjacentHTML("beforeend", `<p class="hint">🔒 محتمل‌ترین تشخیص. خروجی این ابزار پشتیبان تصمیم کارشناس است، نه جایگزین آزمایشگاه.</p>`);
}
$("back3").addEventListener("click", () => showStep("step-result"));
$("back4").addEventListener("click", () => showStep("step-result"));
$("makeReport").addEventListener("click", () => { renderReport(); showStep("step-report"); });
$("newVisit").addEventListener("click", () => { SYNC.queueCurrentVisit(); state.crop = null; PHOTO.files = []; showStep("step-crop"); });

/* ===== گزارش ===== */
function renderReport() {
  const e = state.env, d = state.confirmed;
  const jalali = new Date().toLocaleDateString("fa-IR");
  $("reportSheet").innerHTML = `
    <div class="rep-head">
      <h2>گزارش بازدید گلخانه</h2>
      <p>${jalali}</p>
    </div>
    <table class="rep-t"><tbody>
      <tr><th>گلخانه</th><td>${state.ghName || "— نامشخص —"}</td></tr>
      <tr><th>محصول</th><td>${CROPS[state.crop]}</td></tr>
      <tr><th>مرحله رشد</th><td>${STAGES[state.stage]}</td></tr>
      <tr><th>دمای روز / شب</th><td>${e.tempDay ? fa(e.tempDay) : "—"} / ${e.tempNight ? fa(e.tempNight) : "—"} °C</td></tr>
      <tr><th>رطوبت نسبی</th><td>${e.humidity ? fa(e.humidity) + "٪" : "—"}</td></tr>
      <tr><th>EC / pH</th><td>${e.ec || "—"} / ${e.ph || "—"}</td></tr>
      <tr><th>تهویه</th><td>${{ok:"مطلوب",poor:"ضعیف",none:"ناکافی"}[e.ventilation]}</td></tr>
    </tbody></table>
    <h3 class="rep-sec">تشخیص‌ها و توصیه‌ها</h3>
    ${d.map((s,i) => `
      <div class="rep-dis">
        <h4>${fa(i+1)}. ${s.dis.name} <span class="tag ${catClass(s.dis.cat)}">${s.dis.cat}</span></h4>
        ${Object.entries(s.dis.recs).filter(([k,v]) => v && v !== "—").map(([k,v]) =>
          `<p><strong>${k}:</strong> ${v}</p>`).join("")}
      </div>`).join("")}
    ${PHOTO.files.length ? `<h3 class="rep-sec">عکس‌های بازدید</h3>
      <div class="rep-photos">${PHOTO.files.map(pf => `<img src="${pf.url}" alt="عکس بازدید">`).join("")}</div>` : ""}
    <p class="rep-sign">امضای کارشناس: ………………………</p>
    <button class="btn primary block" id="printBtn">چاپ / ذخیره PDF</button>`;
  $("printBtn").addEventListener("click", () => window.print());
}

renderCropCounts();


/* ===== بارگذاری و تحلیل عکس ===== */
$("photoBtn").addEventListener("click", () => $("photoInput").click());
$("photoInput").addEventListener("change", e => {
  [...e.target.files].slice(0, 3).forEach(f => {
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      const result = PHOTO.analyze(img);
      PHOTO.files.push({ url, name: f.name, result });
      renderPhotoStrip();
      AI.renderStatus();
    };
    img.src = url;
  });
  e.target.value = "";
});

function renderPhotoStrip() {
  const strip = $("photoStrip");
  strip.innerHTML = "";
  PHOTO.files.forEach((pf, idx) => {
    const box = document.createElement("div");
    box.className = "photo-item";
    const suggHtml = pf.result.suggestions.length
      ? pf.result.suggestions.map(s => {
          const dis = KB_ALL.find(x => x.id === s.id);
          return dis ? `<label class="sym"><input type="checkbox" class="sugg-cb" data-id="${s.id}"><span>${dis.name} <em class="clarify-hint">— ${s.why}</em></span></label>` : "";
        }).join("")
      : `<p class="hint">الگوی رنگی خاصی یافت نشد — عکس واضح‌تر از برگ مشکل‌دار بگیرید.</p>`;
    box.innerHTML = `
      <div class="photo-head">
        <img src="${pf.url}" alt="عکس بازدید ${idx+1}" class="photo-thumb" data-pi="${idx}">
        <button class="btn ghost small photo-del" data-pi="${idx}">حذف</button>
      </div>
      ${suggHtml}`;
    strip.appendChild(box);
  });
}

$("photoStrip").addEventListener("click", e => {
  if (e.target.classList.contains("photo-del")) {
    PHOTO.files.splice(+e.target.dataset.pi, 1);
    renderPhotoStrip();
    AI.renderStatus();
  }
  if (e.target.closest(".photo-thumb")) e.target.closest(".photo-thumb").classList.toggle("zoom");
});
$("photoStrip").addEventListener("change", e => {
  if (!e.target.classList.contains("sugg-cb")) return;
  const id = e.target.dataset.id;
  const sugg = PHOTO.files.flatMap(pf => pf.result.suggestions).find(s => s.id === id);
  if (sugg) {
    const dis = KB_ALL.find(x => x.id === sugg.id);
    const firstSym = Object.keys(dis.symptoms)[0];
    const key = dis.id + "|" + firstSym;
    e.target.checked ? state.symptoms.add(key) : state.symptoms.delete(key);
    const cb = document.querySelector(`.sym input[data-dis="${dis.id}"][value="${CSS.escape(firstSym)}"]`);
    if (cb) cb.checked = e.target.checked;
  }
});

/* لایت‌باکس عکس مرجع */
document.addEventListener("click", e => {
  const im = e.target.closest(".ref-thumb, .ref-img");
  if (!im) return;
  const lb = document.createElement("div"); lb.className = "lightbox";
  lb.innerHTML = `<img src="${im.src}" alt="${im.alt}"><button class="lb-close">بستن ✕</button>`;
  lb.addEventListener("click", () => lb.remove());
  document.body.appendChild(lb);
});

document.addEventListener("click", e => {
  if (e.target.id === "applyClarify") CLARIFY.apply();
  if (e.target.id === "skipClarify") { CLARIFY.state = true; runDiagnosis(); }
});

/* ===== تحلیل هوش مصنوعی ===== */
AI.load();
$("aiAnalyzeBtn").addEventListener("click", async () => {
  const btn = $("aiAnalyzeBtn");
  btn.disabled = true; btn.textContent = "⏳ در حال تحلیل...";
  $("aiResult").innerHTML = `<p class="hint">در حال ارسال عکس و مشخصات به سرویس...</p>`;
  try {
    const result = await AI.call(PHOTO.files);
    AI.render(result);
  } catch (err) {
    $("aiResult").innerHTML = `<div class="card env-note"><strong>تحلیل ناموفق:</strong> ${err.message}<br>اگر از داخل ایران فراخوانی می‌کنید، سرویس باید از طریق IP خارج از ایران در دسترس باشد؛ یا از گزینه‌ی «سرویس سفارشی» با آدرس واسط خود استفاده کنید.</div>`;
  }
  btn.textContent = "🤖 تحلیل با هوش مصنوعی";
  AI.renderStatus();
});

/* تنظیمات */
$("aiProvider").addEventListener("change", e => {
  $("aiBaseUrlWrap").hidden = e.target.value !== "custom";
});
let aiQuality = "low";
$("qLow").addEventListener("click", () => { aiQuality = "low"; $("qLow").classList.add("on"); $("qHigh").classList.remove("on"); });
$("qHigh").addEventListener("click", () => { aiQuality = "high"; $("qHigh").classList.add("on"); $("qLow").classList.remove("on"); });
$("aiSaveCfg").addEventListener("click", () => {
  const cfg = {
    provider: $("aiProvider").value,
    key: $("aiKey").value.trim(),
    baseUrl: $("aiBaseUrl").value.trim(),
    model: $("aiModel").value.trim(),
    quality: aiQuality,
  };
  if (!cfg.key) return alert("کلید API را وارد کنید.");
  // تشخیص خودکار سرویس از روی شکل کلید — جلوگیری از خطای «کلید اشتباه»
  const isGoogleKey = cfg.key.startsWith("AIza") || cfg.key.startsWith("AQ.");
  if (isGoogleKey && cfg.provider !== "gemini") {
    if (confirm("این کلید متعلق به Google Gemini است (با AIza شروع می‌شود) اما سرویس انتخابی «ChatGPT/OpenAI» است.\n\nسرویس به «Gemini گوگل» تغییر کند و ذخیره شود؟")) {
      cfg.provider = "gemini";
      $("aiProvider").value = "gemini";
      $("aiBaseUrlWrap").hidden = true;
    } else {
      return;
    }
  }
  if (cfg.key.startsWith("sk-") && cfg.provider === "gemini") {
    if (confirm("این کلید به شکل کلید OpenAI است (sk-...) اما سرویس انتخابی «Gemini» است.\n\nسرویس به «ChatGPT (OpenAI)» تغییر کند و ذخیره شود؟")) {
      cfg.provider = "openai";
      $("aiProvider").value = "openai";
    } else {
      return;
    }
  }
  AI.save(cfg);
  alert("تنظیمات ذخیره شد. سرویس فعال: " + ({openai:"ChatGPT", gemini:"Gemini گوگل", custom:"سرویس سفارشی"})[cfg.provider]);
});
$("aiClearCfg").addEventListener("click", () => { AI.save({ provider: "openai", key: "", quality: "low" }); alert("کلید حذف شد."); });
(function loadCfgToForm() {
  if (!AI.cfg) { $("qLow").classList.add("on"); return; }
  $("aiProvider").value = AI.cfg.provider || "openai";
  $("aiBaseUrlWrap").hidden = $("aiProvider").value !== "custom";
  $("aiKey").value = AI.cfg.key || "";
  $("aiBaseUrl").value = AI.cfg.baseUrl || "";
  $("aiModel").value = AI.cfg.model || "";
  aiQuality = AI.cfg.quality || "low";
  $(aiQuality === "high" ? "qHigh" : "qLow").classList.add("on");
  const u = AI.usage();
  $("aiUsageNote").textContent = u.calls ? `مصرف تاکنون: ${u.calls} تحلیل / ${u.images} عکس` : "";
})();

$("dsPick").addEventListener("click", () => $("dsPhoto").click());

/* ===== حساب سرور ===== */
function renderSession() {
  const logged = !!SYNC.token();
  $("srvLoginBox").hidden = logged;
  $("srvSessionBox").hidden = !logged;
  if (logged) $("srvWho").textContent = "کاربر: " + SYNC.user() + (SYNC.role() === "admin" ? " — مدیر سامانه" : " — کارشناس");
  $("adminReviewBtn").hidden = !logged || SYNC.role() !== "admin";
}
$("srvUrl").value = SYNC.srvCfg();
(function () { renderSession(); SYNC.renderStatus(); })();

$("srvLogin").addEventListener("click", async () => {
  localStorage.setItem("srv_url", $("srvUrl").value.trim());
  try {
    await SYNC.login($("srvUser").value.trim(), $("srvPass").value);
    renderSession(); alert("ورود موفق.");
  } catch (e) { alert(e.message); }
});
$("srvRegister").addEventListener("click", async () => {
  localStorage.setItem("srv_url", $("srvUrl").value.trim());
  try {
    await SYNC.register($("srvUser").value.trim(), $("srvPass").value, $("srvUser").value.trim());
    await SYNC.login($("srvUser").value.trim(), $("srvPass").value);
    renderSession(); alert("ثبت‌نام و ورود موفق.");
  } catch (e) { alert(e.message); }
});
$("srvLogout").addEventListener("click", async () => { await SYNC.logout(); renderSession(); });
$("srvHistory").addEventListener("click", () => loadHistory());
$("adminReviewBtn").addEventListener("click", () => loadAdminReviews());
async function loadAdminReviews() {
  const panel = $("adminReviewPanel"), list = $("adminReviewList"), status = $("adminReviewStatus");
  panel.hidden = false; list.textContent = "در حال دریافت پرونده‌ها...";
  try {
    const cases = await SYNC.pendingCases();
    status.textContent = `${fa(cases.length)} پرونده در انتظار بررسی است.`;
    list.innerHTML = "";
    if (!cases.length) { list.textContent = "پرونده‌ای در انتظار بررسی نیست."; return; }
    cases.forEach(c => {
      const card = document.createElement("div"); card.className = "ds-item";
      const img = document.createElement("img"); img.className = "ds-thumb"; img.src = c.image; img.alt = "تصویر پرونده";
      const info = document.createElement("div"); info.className = "ds-info";
      const title = document.createElement("strong"); title.textContent = c.diagnosis;
      const meta = document.createElement("span"); meta.className = "hint"; meta.textContent = `${CROPS[c.crop] || c.crop} · ${STAGES[c.stage] || c.stage || "—"} · ارسال‌کننده: ${c.submitter_name || c.submitter_username}`;
      const note = document.createElement("span"); note.className = "hint"; note.textContent = c.note || "بدون یادداشت";
      info.append(title, meta, note);

      // جزئیات تحلیل خام برای تصمیم آگاهانه مدیر؛ همه متن‌ها با textContent درج می‌شوند.
      let rawAI = {};
      try { rawAI = typeof c.raw_ai === "string" ? JSON.parse(c.raw_ai || "{}") : (c.raw_ai || {}); } catch (_) {}
      if (rawAI && Object.keys(rawAI).length) {
        const details = document.createElement("details");
        details.className = "ai-review-details";
        const summary = document.createElement("summary");
        summary.textContent = "مشاهده تحلیل هوش مصنوعی و زمینه تأیید کارشناس";
        const body = document.createElement("div");
        body.className = "hint";
        const provider = document.createElement("p");
        provider.textContent = "سرویس: " + (rawAI.provider || "نامشخص") + " · مدل: " + (rawAI.model || "پیش‌فرض");
        body.appendChild(provider);
        const analysis = rawAI.analysis || {};
        if (analysis.image_notes) {
          const imageNotes = document.createElement("p");
          imageNotes.textContent = "مشاهده تصویری هوش مصنوعی: " + analysis.image_notes;
          body.appendChild(imageNotes);
        }
        (analysis.diagnoses || []).forEach((d, index) => {
          const item = document.createElement("p");
          item.textContent = (index + 1) + ") " + (d.name || "بدون نام") + " · اطمینان: " + (d.confidence ?? "—") + "٪" + (d.evidence ? " · شواهد: " + d.evidence : "") + (d.lab_warning ? " · هشدار آزمایشگاه: " + d.lab_warning : "");
          body.appendChild(item);
        });
        if (rawAI.expert_confirmed_diagnosis?.name) {
          const confirmed = document.createElement("p");
          confirmed.textContent = "تشخیص انتخاب‌شده توسط کارشناس: " + rawAI.expert_confirmed_diagnosis.name;
          body.appendChild(confirmed);
        }
        details.append(summary, body);
        info.appendChild(details);
      }
      const actions = document.createElement("div"); actions.className = "row";
      const approve = document.createElement("button"); approve.className = "btn primary small"; approve.textContent = "تأیید";
      const reject = document.createElement("button"); reject.className = "btn ghost small"; reject.textContent = "رد";
      approve.addEventListener("click", async () => {
        const finalDiagnosis = prompt("تشخیص نهایی (در صورت نیاز اصلاح کنید):", c.diagnosis);
        if (finalDiagnosis === null) return;
        const finalNote = prompt("یادداشت بررسی (اختیاری):", "") || "";
        try { await SYNC.reviewCase(c.id, "approve", finalDiagnosis.trim(), finalNote); alert("پرونده تأیید و به دیتاست مرکزی اضافه شد."); loadAdminReviews(); }
        catch (err) { alert(err.message); }
      });
      reject.addEventListener("click", async () => {
        const reason = prompt("دلیل رد پرونده:", ""); if (reason === null) return;
        try { await SYNC.reviewCase(c.id, "reject", "", reason); alert("پرونده رد شد."); loadAdminReviews(); }
        catch (err) { alert(err.message); }
      });
      actions.append(approve, reject); card.append(img, info, actions); list.appendChild(card);
    });
  } catch (err) { status.textContent = err.message; list.textContent = ""; }
}

async function loadHistory() {
  $("histList").innerHTML = `<p class="hint">در حال دریافت...</p>`;
  showStep("step-history");
  try {
    const [visits, stats] = await Promise.all([SYNC.fetchVisits(50), SYNC.fetchStats()]);
    $("histStats").textContent = `${fa(stats.total)} عکس برچسب‌دار در دیتاست مرکزی (${Object.entries(stats.by_crop || {}).map(([c, n]) => CROPS[c] + ": " + fa(n)).join(" · ") || "—"})`;
    $("histList").innerHTML = visits.length ? visits.map(v => `
      <div class="ds-item">
        <div class="ds-info">
          <strong>${v.gh_name || "— بدون نام —"}</strong>
          <span class="hint">${CROPS[v.crop] || v.crop} · ${STAGES[v.stage] || v.stage} · ${new Date(v.created * 1000).toLocaleDateString("fa-IR")}</span>
          <span class="hint">${(v.diagnoses || []).slice(0, 2).map(d => d.name).join("، ") || "—"}</span>
        </div>
        <span class="conf">EC ${v.env?.ec || "—"} · pH ${v.env?.ph || "—"}</span>
      </div>`).join("") : `<div class="card empty">هنوز بازدیدی همگام نشده است.</div>`;
  } catch (e) {
    $("histList").innerHTML = `<div class="card env-note">${e.message}</div>`;
  }
}
$("histBack").addEventListener("click", () => showStep("step-setup"));

$("syncBtn").addEventListener("click", async () => {
  const btn = $("syncBtn");
  btn.disabled = true; btn.textContent = "⏳ در حال ارسال...";
  try {
    const r = await SYNC.push();
    alert(`همگام‌سازی انجام شد: ${r.pushedV} بازدید و ${r.pushedD} عکس به سرور رفت.`);
  } catch (e) { alert("همگام‌سازی ناموفق: " + e.message); }
  btn.textContent = "⬆ ارسال صف به سرور";
  SYNC.renderStatus();
});

/* ===== PWA ===== */
let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredPrompt = e; });
$("cropBadge")?.addEventListener("dblclick", () => {});
