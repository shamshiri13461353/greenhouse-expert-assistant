/* ============================================================
   تحلیلگر تصویری قاعده‌محور (MVP مدل روی دستگاه)
   عکس بارگذاری‌شده → تحلیل رنگی پیکسلی → الگوهای کلیدی
   → پیشنهاد عارضه از پایگاه دانش → افزودن به موتور تشخیص
   نکته: این نسخه قاعده‌محور است؛ جایگزینی آن با مدل آموزش‌دیده
   (TFLite) در فاز ۲ بدون تغییر رابط ممکن است.
   ============================================================ */

const PHOTO = {
  files: [], // {url, name, result}

  /** تحلیل رنگی یک تصویر */
  analyze(imgEl) {
    const N = 120;
    const cv = document.createElement("canvas");
    const ratio = imgEl.naturalHeight / imgEl.naturalWidth;
    cv.width = N; cv.height = Math.max(1, Math.round(N * ratio));
    const ctx = cv.getContext("2d");
    ctx.drawImage(imgEl, 0, 0, cv.width, cv.height);
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;

    let yellow=0, brown=0, white=0, green=0, dark=0, total=0;
    for (let i = 0; i < d.length; i += 4) {
      const [h, s, l] = PHOTO.rgb2hsl(d[i], d[i+1], d[i+2]);
      total++;
      if (h >= 40 && h <= 75 && s >= 0.30 && l >= 0.30 && l <= 0.80) yellow++;
      else if (h >= 8 && h < 40 && s >= 0.25 && l >= 0.12 && l <= 0.55) brown++;
      else if (s < 0.16 && l >= 0.72) white++;
      else if (l < 0.12) dark++;
      else if (h > 70 && h < 180 && s >= 0.15) green++;
    }
    const pct = x => Math.round(100 * x / total);
    const r = { yellow: pct(yellow), brown: pct(brown), white: pct(white), green: pct(green), dark: pct(dark) };

    /* قواعد نگاشت الگو → کاندیداهای پایگاه دانش */
    const sugg = [];
    if (r.yellow >= 12) {
      sugg.push({ id: "fe_def",  why: `زردی گسترده (${r.yellow}٪ پیکسل) — الگوی کلروز` });
      sugg.push({ id: "mg_def",  why: `زردی بین‌رگبرگی محتمل (${r.yellow}٪)` });
    }
    if (r.brown + r.dark >= 10) {
      sugg.push({ id: "bacterial_spot", why: `لکه‌های قهوه‌ای/نکروزه (${r.brown + r.dark}٪)` });
      sugg.push({ id: "botrytis", why: `بافت‌های مرده قهوه‌ای (${r.brown + r.dark}٪)` });
    }
    if (r.white >= 10) {
      sugg.push({ id: "powdery_mildew", why: `پوشش روشن/پودری (${r.white}٪ پیکسل)` });
    }
    if (r.green < 40 && r.yellow >= 20) {
      sugg.push({ id: "k_def", why: "سبزی برگ به‌شدت کاهش یافته — سوختگی/زردی پیشرفته" });
    }
    return { ratios: r, suggestions: sugg.slice(0, 4) };
  },

  rgb2hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    return [h, s, l];
  },

  /** افزودن به فرم علائم: تیک یک علامت شاخص هر کاندیدا */
  addToSymptoms(suggestions) {
    let added = 0;
    suggestions.forEach(s => {
      const dis = KB_ALL.find(x => x.id === s.id);
      if (!dis) return;
      if (dis.crops.includes(state.crop)) {
        const firstSym = Object.keys(dis.symptoms)[0];
        if (!state.symptoms.has(dis.id + "|" + firstSym)) {
          state.symptoms.add(dis.id + "|" + firstSym);
          const cb = document.querySelector(`.sym input[data-dis="${dis.id}"][value="${CSS.escape(firstSym)}"]`);
          if (cb) cb.checked = true;
          added++;
        }
      }
    });
    return added;
  },
};
