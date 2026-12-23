/* ============================================================
   کتابخانه‌ی آموزشی — ورود دستی عکس‌های کارشناسی‌شده
   عکس + برچسب کارشناس (محصول، مرحله، تشخیص) → دیتاست فاز ۲
   ذخیره‌سازی محلی (localStorage با تصویر فشرده) + خروجی/ورودی JSON
   ============================================================ */

const DS = {
  KEY: "ds_entries",

  all() { try { return JSON.parse(localStorage.getItem(DS.KEY) || "[]"); } catch (e) { return []; } },
  saveAll(list) { localStorage.setItem(DS.KEY, JSON.stringify(list)); },

  /** فشرده‌سازی عکس به حداکثر 640px و jpeg — تا حجم دیتاست سبک بماند */
  compress(imgEl, maxPx = 640, q = 0.72) {
    const cv = document.createElement("canvas");
    const scale = Math.min(1, maxPx / Math.max(imgEl.naturalWidth, imgEl.naturalHeight));
    cv.width = Math.round(imgEl.naturalWidth * scale);
    cv.height = Math.round(imgEl.naturalHeight * scale);
    cv.getContext("2d").drawImage(imgEl, 0, 0, cv.width, cv.height);
    return cv.toDataURL("image/jpeg", q);
  },

  add({ dataUrl, crop, stage, diagnosis, note }) {
    const list = DS.all();
    list.push({
      id: Date.now() + "" + Math.floor(Math.random() * 1000),
      ts: new Date().toISOString(),
      crop, stage, diagnosis, note: note || "",
      source: "ارسال‌شده توسط کارشناس — در انتظار تأیید مدیر",
      status: "pending",
      image: dataUrl,
    });
    DS.saveAll(list);
    const last = list[list.length - 1];
    if (typeof SYNC !== "undefined")
      SYNC.addDataset({ client_uid: last.id, crop: last.crop || "unknown", stage: last.stage || "", diagnosis: last.diagnosis, note: last.note || "", image: last.image, raw_ai: { labels: JSON.parse(localStorage.getItem("ai_labels") || "[]").slice(-5) } });
    DS.render();
  },

  remove(id) {
    DS.saveAll(DS.all().filter(x => x.id !== id));
    DS.render();
  },

  exportJSON() {
    const list = DS.all();
    if (!list.length) return alert("دیتاست خالی است.");
    const blob = new Blob([JSON.stringify({ version: 1, entries: list }, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "dataset-export-" + new Date().toISOString().slice(0, 10) + ".json";
    a.click();
  },

  importJSON(file) {
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const j = JSON.parse(fr.result);
        const incoming = j.entries || j;
        if (!Array.isArray(incoming)) throw new Error("ساختار نامعتبر");
        const list = DS.all();
        const ids = new Set(list.map(x => x.id));
        let added = 0;
        incoming.forEach(e => { if (e.id && !ids.has(e.id) && e.image) { list.push(e); added++; } });
        DS.saveAll(list);
        DS.render();
        alert(fa(added) + " رکورد وارد شد.");
      } catch (err) { alert("فایل نامعتبر است: " + err.message); }
    };
    fr.readAsText(file);
  },

  /* ---------- رابط ---------- */
  render() {
    const list = DS.all();
    const el = $("dsList");
    if (!el) return;
    $("dsCount").textContent = list.length
      ? `${fa(list.length)} عکس برچسب‌دار ذخیره شده (${fa(new Set(list.map(x => x.crop)).size)} محصول)`
      : "هنوز عکسی ثبت نشده — اولین عکس کارشناسی‌شده را اضافه کنید.";
    el.innerHTML = "";
    [...list].reverse().slice(0, 30).forEach(e => {
      const box = document.createElement("div");
      box.className = "ds-item";
      const img = document.createElement("img");
      img.className = "ds-thumb";
      img.alt = String(e.diagnosis || "تصویر دیتاست");
      img.src = typeof e.image === "string" && /^data:image\\/(?:jpeg|png|webp|gif);base64,/i.test(e.image) ? e.image : "";
      const info = document.createElement("div");
      info.className = "ds-info";
      const title = document.createElement("strong");
      title.textContent = String(e.diagnosis || "بدون برچسب");
      const meta = document.createElement("span");
      meta.className = "hint";
      meta.textContent = `${CROPS[e.crop] || e.crop || "—"} · ${STAGES[e.stage] || e.stage || "—"} · ${new Date(e.ts).toLocaleDateString("fa-IR")}`;
      info.append(title, meta);
      if (e.note) {
        const note = document.createElement("span");
        note.className = "hint";
        note.textContent = String(e.note);
        info.appendChild(note);
      }
      const status = document.createElement("span");
      status.className = "hint";
      status.textContent = e.status === "pending" ? "در انتظار ارسال/تأیید مدیر" : "ذخیره محلی";
      const del = document.createElement("button");
      del.className = "btn ghost small ds-del";
      del.dataset.id = String(e.id || "");
      del.textContent = "حذف";
      box.append(img, info, status, del);
      el.appendChild(box);
    });
    const more = list.length - 30;
    if (more > 0) el.insertAdjacentHTML("beforeend", `<p class="hint">و ${fa(more)} رکورد دیگر...</p>`);
  },

  async renderCentral() {
    const el = $("dsCentralList");
    if (!el) return;
    el.textContent = "در حال دریافت بانک مشترک...";
    if (!SYNC.token() || !SYNC.srvCfg()) { el.textContent = "برای مشاهده بانک مشترک، ابتدا وارد حساب سرور شوید."; return; }
    try {
      const entries = await SYNC.fetchApprovedDataset(100);
      el.innerHTML = "";
      if (!entries.length) { el.textContent = "هنوز رکورد تأییدشده‌ای در بانک مشترک وجود ندارد."; return; }
      entries.forEach(e => {
        const box = document.createElement("div"); box.className = "ds-item";
        const img = document.createElement("img"); img.className = "ds-thumb";
        img.src = typeof e.image === "string" && /^data:image\\/(?:jpeg|png|webp|gif);base64,/i.test(e.image) ? e.image : "";
        img.alt = "نمونه تأییدشده";
        const info = document.createElement("div"); info.className = "ds-info";
        const title = document.createElement("strong"); title.textContent = e.diagnosis;
        const meta = document.createElement("span"); meta.className = "hint"; meta.textContent = `${CROPS[e.crop] || e.crop} · ${STAGES[e.stage] || e.stage || "—"}`;
        const note = document.createElement("span"); note.className = "hint"; note.textContent = e.note || "";
        info.append(title, meta, note); box.append(img, info); el.appendChild(box);
      });
    } catch (err) { el.textContent = err.message; }
  },

  fillDiagOptions() {
    const sel = $("dsDiag");
    sel.innerHTML = "";
    kbForCrop().forEach(d => {
      const option = document.createElement("option");
      option.value = d.name;
      option.textContent = `${d.name} (${d.cat})`;
      sel.appendChild(option);
    });
    sel.insertAdjacentHTML("beforeend", `<option value="__free">— تشخیص دیگر (تایپ می‌کنم)</option>`);
    sel.insertAdjacentHTML("beforeend", `<option value="__healthy">بوته سالم (نمونه منفی)</option>`);
  },
};

/* ---------- اتصال رابط ---------- */
document.addEventListener("DOMContentLoaded", () => {});
$("dsBtn").addEventListener("click", () => {
  DS.fillDiagOptions();
  DS.render();
  DS.renderCentral();
  showStep("step-ds");
});
$("dsBack").addEventListener("click", () => showStep("step-setup"));

$("dsPhoto").addEventListener("change", e => {
  [...e.target.files].slice(0, 5).forEach(f => {
    const img = new Image();
    img.onload = () => {
      const li = document.createElement("div");
      li.className = "ds-pending";
      const thumb = document.createElement("img");
      thumb.src = img.src;
      thumb.className = "ds-thumb";
      const label = document.createElement("span");
      label.className = "hint";
      label.textContent = `${f.name} — آماده ثبت`;
      li.append(thumb, label);
      $("dsPending").appendChild(li);
    };
    img.src = URL.createObjectURL(f);
  });
  e.target.value = "";
});

$("dsDiag").addEventListener("change", e => {
  $("dsFreeWrap").hidden = e.target.value !== "__free";
});

$("dsSave").addEventListener("click", () => {
  const imgs = [...document.querySelectorAll("#dsPending .ds-thumb")];
  if (!imgs.length) return alert("حداقل یک عکس انتخاب کنید.");
  const diagVal = $("dsDiag").value;
  const diagnosis = diagVal === "__free" ? $("dsFree").value.trim()
                  : diagVal === "__healthy" ? "سالم — نمونه منفی"
                  : diagVal;
  if (!diagnosis) return alert("نام تشخیص را وارد یا انتخاب کنید.");
  // تبدیل به dataURL فشرده و ثبت
  let done = 0;
  imgs.forEach(th => {
    const im = new Image();
    im.onload = () => {
      DS.add({
        dataUrl: DS.compress(im),
        crop: state.crop, stage: state.stage,
        diagnosis, note: $("dsNote").value.trim(),
      });
      if (++done === imgs.length) {
        $("dsPending").innerHTML = "";
        $("dsNote").value = "";
        alert(fa(done) + " عکس با برچسب «" + diagnosis + "» در صف ارسال برای تأیید مدیر قرار گرفت.");
      }
    };
    im.src = th.src;
  });
});

$("dsExport").addEventListener("click", DS.exportJSON);
$("dsImportFile").addEventListener("change", e => {
  if (e.target.files[0]) DS.importJSON(e.target.files[0]);
  e.target.value = "";
});
$("dsList").addEventListener("click", e => {
  const btn = e.target.closest(".ds-del");
  if (btn && confirm("این رکورد حذف شود؟")) DS.remove(btn.dataset.id);
});
