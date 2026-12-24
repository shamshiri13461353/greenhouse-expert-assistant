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
  env: {}, symptoms: new Set(), confirmed: [], aiConfirmed: [],
};

const fa = n => Number(n).toLocaleString("fa-IR");
const htmlSafe = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[ch]));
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
    state.symptoms.clear(); state.confirmed = []; state.aiConfirmed = [];
    $("cropBadge").hidden = false;
    $("cropBadge").textContent = CROPS[state.crop] + " ✕";
    $("appSub").textContent = "حالت فعال: " + CROPS[state.crop];
    renderEnvHint(); showStep("step-setup");
  });
});
$("cropBadge").addEventListener("click", () => {
  if (!confirm("محصول تغییر کند؟ علائم انتخاب‌شده‌ی این بازدید پاک می‌شود.")) return;
  state.crop = null; state.symptoms.clear(); state.confirmed = []; state.aiConfirmed = [];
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
    ph: $("ph").value, ecDrain: $("ecDrain").value,
    phDrain: $("phDrain").value, ecWater: $("ecWater").value,
    drainagePct: $("drainagePct").value, irrigations: $("irrigations").value,
    substrate: $("substrate").value, ventilation: $("ventilation").value,
  };
}
function renderEnvHint() {
  const d = readEnv(); state.env = d;
  const tips = [];
  if (+d.tempDay >= 32) tips.push("دمای روز بالاست — ریسک تنش گرمایی و ریزش گل");
  if (+d.tempNight < 14) tips.push("دمای شب پایین است — ریسک تنش سرمایی و پنجه‌گاوی");
  if (+d.humidity >= 85) tips.push("رطوبت بالاست — ریسک بیماری‌های قارچی");
  if (+d.humidity < 50) tips.push("رطوبت پایین است — شرایط مساعد کنه قرمز");
  if (+d.ec >= 3.5) tips.push("EC محلول ورودی بالاست — ریسک افزایش فشار اسمزی");
  if (+d.ecDrain > 0 && +d.ec > 0 && (+d.ecDrain - +d.ec) >= 0.5) tips.push("EC زه‌آب دست‌کم ۰٫۵ واحد بالاتر از ورودی است — احتمال انباشت نمک در ناحیه ریشه؛ روند چند نوبت را بررسی کنید");
  if (d.drainagePct !== "" && +d.drainagePct < 10) tips.push("درصد زه‌آب ثبت‌شده پایین است — کفایت آبشویی و یکنواختی آبیاری را بررسی کنید");
  if (+d.ph >= 7) tips.push("pH قلیایی است — ریسک کمبود آهن، منیزیم، روی و منگنز");
  if (+d.ph > 0 && +d.ph < 5.5) tips.push("pH اسیدی است — ریسک کمبود مولیبدن و سمیت عناصر");
  $("envHint").textContent = tips.length ? "⚠️ هشدار محیطی: " + tips.join(" · ") : "✅ شرایط محیطی ثبت‌شده در محدوده متعارف است.";
}
["tempDay","tempNight","humidity","ec","ph","ecDrain","phDrain","ecWater","drainagePct","irrigations","substrate","ventilation"].forEach(id =>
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
  const ruleResults = scores.slice(0, 4);
  const ruleNames = new Set(ruleResults.map(x => String(x.dis.name).trim().toLowerCase()));
  const selectedAI = state.aiConfirmed.filter(x => !ruleNames.has(String(x.dis.name).trim().toLowerCase()));
  state.confirmed = [...ruleResults, ...selectedAI].slice(0, 6);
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
    const d = s.dis, pct = Math.min(100, Math.max(0, s.conf));
    el.insertAdjacentHTML("beforeend", `
      <div class="card result">
        <div class="result-head">
          <h3>${i === 0 ? "🔒 " : ""}${d.name}</h3>
          <span class="conf">${fa(pct)}٪ ${s.source === "ai" ? "اطمینان اعلام‌شده AI" : "امتیاز تطابق"}</span>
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
$("newVisit").addEventListener("click", () => { SYNC.queueCurrentVisit(); state.crop = null; state.stage = null; state.symptoms.clear(); state.confirmed = []; state.aiConfirmed = []; PHOTO.files = []; showStep("step-crop"); });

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
      <tr><th>گلخانه</th><td>${htmlSafe(state.ghName || "— نامشخص —")}</td></tr>
      <tr><th>محصول</th><td>${CROPS[state.crop]}</td></tr>
      <tr><th>مرحله رشد</th><td>${STAGES[state.stage]}</td></tr>
      <tr><th>دمای روز / شب</th><td>${e.tempDay ? fa(e.tempDay) : "—"} / ${e.tempNight ? fa(e.tempNight) : "—"} °C</td></tr>
      <tr><th>رطوبت نسبی</th><td>${e.humidity ? fa(e.humidity) + "٪" : "—"}</td></tr>
      <tr><th>EC / pH محلول ورودی</th><td>${e.ec || "—"} / ${e.ph || "—"}</td></tr>
      <tr><th>EC / pH زه‌آب</th><td>${e.ecDrain || "—"} / ${e.phDrain || "—"}</td></tr>
      <tr><th>EC آب خام</th><td>${e.ecWater || "—"}</td></tr>
      <tr><th>درصد زه‌آب / نوبت آبیاری</th><td>${e.drainagePct || "—"}٪ / ${e.irrigations || "—"}</td></tr>
      <tr><th>بستر کشت</th><td>${{coco_perlite:"کوکوپیت / پرلیت",rockwool:"راک‌وول",soil:"خاک",other:"سایر"}[e.substrate] || "—"}</td></tr>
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
    $("aiResult").innerHTML = `<div class="card env-note"><strong>تحلیل ناموفق:</strong> ${htmlSafe(err.message)}<br>اتصال هوش مصنوعی از سرور انجام می‌شود؛ تنظیمات کلید، مدل و دسترسی شبکه را در محیط سرور بررسی کنید.</div>`;
  }
  btn.textContent = "🤖 تحلیل با هوش مصنوعی";
  AI.renderStatus();
});

/* تنظیمات امن هوش مصنوعی؛ کلید و مدل فقط روی سرور پیکربندی می‌شوند. */
let aiQuality = AI.cfg?.quality || "low";
$("qLow").addEventListener("click", () => { aiQuality = "low"; $("qLow").classList.add("on"); $("qHigh").classList.remove("on"); });
$("qHigh").addEventListener("click", () => { aiQuality = "high"; $("qHigh").classList.add("on"); $("qLow").classList.remove("on"); });
$("aiSaveCfg").addEventListener("click", () => {
  AI.save({ quality: aiQuality });
  alert("کیفیت تحلیل روی این دستگاه ذخیره شد. کلید و مدل از تنظیمات سرور خوانده می‌شوند.");
});
$("aiClearCfg").addEventListener("click", () => {
  AI.save({ quality: "low" });
  aiQuality = "low";
  $("qLow").classList.add("on"); $("qHigh").classList.remove("on");
  alert("تنظیمات محلی بازنشانی شد.");
});
(function loadCfgToForm() {
  aiQuality = AI.cfg?.quality || "low";
  $(aiQuality === "high" ? "qHigh" : "qLow").classList.add("on");
  const u = AI.usage();
  $("aiUsageNote").textContent = u.calls ? `مصرف این دستگاه: ${u.calls} تحلیل / ${u.images} عکس` : "";
  AI.refreshServerStatus().then(status => {
    const el = $("aiServerConfigStatus");
    if (el) el.textContent = status.configured
      ? `سرویس آماده است: ${status.provider} · مدل: ${status.model || "پیش‌فرض"}`
      : (status.message || "سرویس هوش مصنوعی روی سرور تنظیم نشده است.");
  });
})();

$("dsPick").addEventListener("click", () => $("dsPhoto").click());

/* ===== حساب سرور ===== */
function renderSession() {
  const logged = !!SYNC.token();
  const isAdmin = logged && SYNC.role() === "admin";
  $("srvLoginBox").hidden = logged;
  $("srvSessionBox").hidden = !logged;
  $("adminReviewBtn").hidden = !isAdmin;
  if (!isAdmin) $("adminReviewPanel").hidden = true;
  if (logged) $("srvWho").textContent = "کاربر: " + SYNC.user() + (isAdmin ? " — مدیر سامانه" : " — کارشناس");
}
$("srvUrl").value = localStorage.getItem("srv_url") || "";
function saveApiUrl() {
  const raw = $("srvUrl").value.trim().replace(/\/+$/, "");
  if (!raw) {
    localStorage.removeItem("srv_url");
    AI.serverStatus = null;
    AI.refreshServerStatus();
    SYNC.renderStatus();
    return "";
  }
  let parsed;
  try { parsed = new URL(raw); } catch (_) { throw new Error("آدرس API معتبر نیست."); }
  if (!["https:", "http:"].includes(parsed.protocol) || (parsed.protocol === "http:" && !["localhost", "127.0.0.1"].includes(parsed.hostname))) {
    throw new Error("برای سرور واقعی فقط HTTPS مجاز است.");
  }
  if (parsed.pathname !== "/" || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error("فقط آدرس اصلی سرور را وارد کنید؛ مسیر، پارامتر یا اطلاعات ورود مجاز نیست.");
  }
  localStorage.setItem("srv_url", parsed.origin);
  AI.serverStatus = null;
  SYNC.renderStatus();
  return parsed.origin;
}
$("saveApiUrl").addEventListener("click", () => {
  try {
    const url = saveApiUrl();
    if (!url) { alert("آدرس API پاک شد."); return; }
    AI.refreshServerStatus().then(status => alert(status.message || (status.reachable ? "اتصال به API برقرار است." : "اتصال برقرار نشد.")));
  } catch (e) { alert(e.message); }
});
$("checkApiBtn").addEventListener("click", async () => {
  const btn = $("checkApiBtn");
  try {
    saveApiUrl();
    btn.disabled = true; btn.textContent = "در حال بررسی...";
    const status = await AI.refreshServerStatus();
    alert(status.message || (status.reachable ? "اتصال API برقرار است." : "اتصال API برقرار نشد."));
  } catch (e) { alert(e.message); }
  finally { btn.disabled = false; btn.textContent = "بررسی اتصال"; }
});
(function () { renderSession(); SYNC.renderStatus(); })();

$("srvLogin").addEventListener("click", async () => {
  saveApiUrl();
  try {
    await SYNC.login($("srvUser").value.trim(), $("srvPass").value);
    renderSession(); await AI.refreshServerStatus(); alert("ورود موفق.");
  } catch (e) { alert(e.message); }
});
$("srvRegister").addEventListener("click", async () => {
  localStorage.setItem("srv_url", $("srvUrl").value.trim());
  try {
    await SYNC.register($("srvUser").value.trim(), $("srvPass").value, $("srvUser").value.trim());
    await SYNC.login($("srvUser").value.trim(), $("srvPass").value);
    renderSession(); await AI.refreshServerStatus(); alert("ثبت‌نام و ورود موفق.");
  } catch (e) { alert(e.message); }
});
$("srvLogout").addEventListener("click", async () => { await SYNC.logout(); renderSession(); AI.serverStatus = null; AI.refreshServerStatus(); });
$("srvHistory").addEventListener("click", () => loadHistory());
$("adminReviewBtn").addEventListener("click", () => loadAdminReviews());

async function loadAdminReviews() {
  const panel = $("adminReviewPanel"), list = $("adminReviewList"), status = $("adminReviewStatus");
  panel.hidden = false;
  list.textContent = "در حال دریافت پرونده‌ها...";
  try {
    const cases = await SYNC.pendingCases();
    status.textContent = `${fa(cases.length)} پرونده در انتظار بررسی است.`;
    list.replaceChildren();
    if (!cases.length) {
      list.textContent = "پرونده‌ای در انتظار بررسی نیست.";
      return;
    }
    cases.forEach(c => {
      const card = document.createElement("article");
      card.className = "ds-item";
      const image = document.createElement("img");
      image.className = "ds-thumb";
      image.alt = "تصویر پرونده";
      image.src = typeof c.image === "string" && /^data:image\/(?:jpeg|png|webp);base64,/i.test(c.image) ? c.image : "";
      const info = document.createElement("div");
      info.className = "ds-info";
      const title = document.createElement("strong");
      title.textContent = String(c.diagnosis || "بدون تشخیص");
      const meta = document.createElement("span");
      meta.className = "hint";
      meta.textContent = `${CROPS[c.crop] || c.crop} · ${STAGES[c.stage] || c.stage || "—"} · ارسال‌کننده: ${c.submitter_name || c.submitter_username || "کارشناس"}`;
      const note = document.createElement("span");
      note.className = "hint";
      note.textContent = c.note || "بدون یادداشت";
      info.append(title, meta, note);

      let raw = {};
      try { raw = typeof c.raw_ai === "string" ? JSON.parse(c.raw_ai || "{}") : (c.raw_ai || {}); } catch (_) { raw = {}; }
      const analysis = raw.analysis || {};
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "مشاهده تحلیل کامل هوش مصنوعی";
      const pre = document.createElement("pre");
      pre.className = "hint";
      pre.style.whiteSpace = "pre-wrap";
      pre.textContent = JSON.stringify({
        provider: raw.provider || "",
        model: raw.model || "",
        image_notes: analysis.image_notes || "",
        missing_data: analysis.missing_data || [],
        diagnoses: analysis.diagnoses || [],
        expert_note: analysis.expert_note || "",
        additional_images_count: Array.isArray(raw.additional_images) ? raw.additional_images.length : 0,
      }, null, 2);
      details.append(summary, pre);
      info.appendChild(details);

      const actions = document.createElement("div");
      actions.className = "row";
      const approve = document.createElement("button");
      approve.className = "btn primary small";
      approve.textContent = "تأیید و افزودن به بانک مشترک";
      const reject = document.createElement("button");
      reject.className = "btn ghost small";
      reject.textContent = "رد پرونده";
      approve.addEventListener("click", async () => {
        const diagnosis = prompt("تشخیص نهایی (در صورت نیاز اصلاح کنید):", c.diagnosis);
        if (diagnosis === null || !diagnosis.trim()) return;
        const reviewNote = prompt("یادداشت مدیر (اختیاری):", "") || "";
        approve.disabled = true;
        try {
          await SYNC.reviewCase(c.id, "approve", diagnosis.trim(), reviewNote);
          await loadAdminReviews();
        } catch (err) {
          approve.disabled = false;
          alert("تأیید پرونده ناموفق بود: " + err.message);
        }
      });
      reject.addEventListener("click", async () => {
        const reason = prompt("دلیل رد پرونده:", "");
        if (reason === null) return;
        reject.disabled = true;
        try {
          await SYNC.reviewCase(c.id, "reject", "", reason);
          await loadAdminReviews();
        } catch (err) {
          reject.disabled = false;
          alert("رد پرونده ناموفق بود: " + err.message);
        }
      });
      actions.append(approve, reject);
      card.append(image, info, actions);
      list.appendChild(card);
    });
  } catch (err) {
    status.textContent = err.message;
    list.textContent = "";
  }
}

async function loadHistory() {
  $("histList").innerHTML = `<p class="hint">در حال دریافت...</p>`;
  showStep("step-history");
  try {
    const visits = await SYNC.fetchVisits(50);
    $("histStats").textContent = `${fa(visits.length)} بازدید اخیر ثبت‌شده در حساب شما`;
    $("histList").innerHTML = visits.length ? visits.map(v => `
      <div class="ds-item">
        <div class="ds-info">
          <strong>${htmlSafe(v.gh_name || "— بدون نام —")}</strong>
          <span class="hint">${htmlSafe(CROPS[v.crop] || v.crop)} · ${htmlSafe(STAGES[v.stage] || v.stage)} · ${new Date(v.created * 1000).toLocaleDateString("fa-IR")}</span>
          <span class="hint">${htmlSafe((v.diagnoses || []).slice(0, 2).map(d => d.name).join("، ") || "—")}</span>
        </div>
        <span class="conf">EC ${htmlSafe(v.env?.ec || "—")} · pH ${htmlSafe(v.env?.ph || "—")}</span>
      </div>`).join("") : `<div class="card empty">هنوز بازدیدی همگام نشده است.</div>`;
  } catch (e) {
    $("histList").innerHTML = `<div class="card env-note">${htmlSafe(e.message)}</div>`;
  }
}
$("histBack").addEventListener("click", () => showStep("step-setup"));

$("syncBtn").addEventListener("click", async () => {
  const btn = $("syncBtn");
  btn.disabled = true; btn.textContent = "⏳ در حال ارسال...";
  try {
    const r = await SYNC.push();
    alert(`همگام‌سازی انجام شد: ${r.pushedV} بازدید و ${r.pushedCases} پرونده برای بررسی مدیر ارسال شد.`);
  } catch (e) { alert("همگام‌سازی ناموفق: " + e.message); }
  btn.textContent = "⬆ ارسال سوابق و پرونده‌ها";
  SYNC.renderStatus();
});

/* ===== PWA ===== */
let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredPrompt = e; });
$("cropBadge")?.addEventListener("dblclick", () => {});
