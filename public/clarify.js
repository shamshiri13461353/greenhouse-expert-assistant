/* ============================================================
   مصاحبه تفکیکی هوشمند (مسیر گزینه ۲)
   وقتی دو تشخیص اول امتیاز نزدیکی دارند، برنامه سوالاتی
   می‌پرسد که فقط یکی از دو کاندیدا را تقویت می‌کنند.
   ============================================================ */

const CLARIFY = {
  state: false, // آیا در این بازدید از کاربر سوال پرسیده شده؟

  /** آیا دو کاندیدای اول برای تفکیک نیاز به سوال دارند؟ */
  needed(scores) {
    if (scores.length < 2) return false;
    const a = scores[0].score, b = scores[1].score;
    // اختلاف کمتر از ۲۵٪ امتیاز برتر یعنی «نزدیک»
    return (a - b) < 0.25 * a;
  },

  /** یافتن علامت‌های متمایزکننده بین دو کاندیدا */
  discriminators(d1, d2) {
    const qs = [];
    // علائم د1 که در د2 نیستند (تأییدشان د1 را تقویت می‌کند)
    Object.entries(d1.symptoms).forEach(([sym, w]) => {
      if (!(sym in d2.symptoms) && w >= 2)
        qs.push({ sym, boost: d1, other: d2, w });
    });
    // علائم د2 که در د1 نیستند (تأییدشان د2 را تقویت می‌کند)
    Object.entries(d2.symptoms).forEach(([sym, w]) => {
      if (!(sym in d1.symptoms) && w >= 2)
        qs.push({ sym, boost: d2, other: d1, w });
    });
    // مرتب‌سازی بر اساس وزن و انتخاب پرتکرارترین‌ها
    qs.sort((x, y) => y.w - x.w);
    const seen = new Set(), out = [];
    for (const q of qs) {
      if (seen.has(q.sym)) continue;
      seen.add(q.sym);
      out.push(q);
      if (out.length >= 4) break;
    }
    return out;
  },

  /** ساخت رابط پرسش */
  render(questions, top1, top2) {
    const el = document.getElementById("clarifyList");
    el.innerHTML = `
      <div class="card clarify-card">
        <p class="clarify-intro">دو تشخیصِ زیر امتیاز نزدیکی دارند. برای تفکیک، این علائم را بررسی و علامت بزنید:</p>
        <div class="clarify-cands">
          <span class="chip on">${top1.dis.name}</span>
          <span class="vs">در برابر</span>
          <span class="chip on">${top2.dis.name}</span>
        </div>
      </div>`;
    questions.forEach(q => {
      const lbl = document.createElement("label");
      lbl.className = "sym clarify-sym";
      lbl.innerHTML = `
        <input type="checkbox" data-sym="${q.sym}" data-boost="${q.boost.id}">
        <span>${q.sym} <em class="clarify-hint">(نشانه‌ی ${q.boost.name})</em></span>`;
      el.appendChild(lbl);
    });
    const box = document.createElement("div");
    box.className = "row";
    box.innerHTML = `<button class="btn ghost" id="skipClarify">بدون تفکیک ادامه بده</button>
                     <button class="btn primary grow" id="applyClarify">اعمال و نتیجه‌ی نهایی</button>`;
    el.appendChild(box);
  },

  /** اعمال پاسخ‌ها و محاسبه‌ی مجدد */
  apply() {
    document.querySelectorAll("#clarifyList input:checked").forEach(cb => {
      state.symptoms.add(cb.dataset.boost + "|" + cb.dataset.sym);
    });
    CLARIFY.state = true; // تا حلقه‌ی بی‌پایان نشود، دیگر سوال نمی‌پرسیم
    runDiagnosis();
  },
};
