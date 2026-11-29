// Public online booking page: book.html?c=<company-slug>
// Uses only the public RPCs (company profile, available vehicles, submit request). No internal data is exposed.
(() => {
"use strict";
const cfg = window.EASY_RENTAL_CONFIG, calc = window.ER.calc;
const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: false } });
const slug = (new URLSearchParams(location.search).get("c") || "").toLowerCase();
const T = {
  en: { title: "Book a car", pickup: "Pick-up", ret: "Return", location: "Pick-up location", search: "Show available cars", none: "No cars available for these dates. Try other dates.",
    perDay: "/ day", estimate: "Estimated total", select: "Request this car", name: "Full name", phone: "Phone (WhatsApp)", email: "Email (optional)", message: "Message (optional)",
    send: "Send booking request", back: "Back", doneT: "Request sent ✔", doneM: "We received your request and will confirm shortly by phone or WhatsApp.", notFound: "This booking page is not available.",
    dates: "Return must be after pick-up.", deposit: "Deposit", km: "km/day included", unlimited: "Unlimited km", seats: "seats", auto: "Automatic", manual: "Manual", conflict: "Sorry, this car was just booked. Please choose another.",
    rate: "Too many requests. Please call us.", invalid: "Please check your dates and contact details.", call: "Call", privacy: "Your details are only shared with this rental company to handle your booking.", ret_location: "Return location" },
  ar: { title: "احجز سيارة", pickup: "الاستلام", ret: "الإرجاع", location: "مكان الاستلام", search: "عرض السيارات المتاحة", none: "لا توجد سيارات متاحة في هذه التواريخ. جرّب تواريخ أخرى.",
    perDay: "/ يوم", estimate: "المجموع التقديري", select: "اطلب هذه السيارة", name: "الاسم الكامل", phone: "الهاتف (واتساب)", email: "البريد الإلكتروني (اختياري)", message: "رسالة (اختياري)",
    send: "أرسل طلب الحجز", back: "رجوع", doneT: "تم إرسال الطلب ✔", doneM: "استلمنا طلبك وسنؤكد قريباً عبر الهاتف أو واتساب.", notFound: "صفحة الحجز هذه غير متاحة.",
    dates: "يجب أن يكون الإرجاع بعد الاستلام.", deposit: "التأمين", km: "كم/يوم مشمولة", unlimited: "كيلومترات غير محدودة", seats: "مقاعد", auto: "أوتوماتيك", manual: "عادي", conflict: "عذراً، حُجزت هذه السيارة للتو. اختر سيارة أخرى.",
    rate: "طلبات كثيرة. يرجى الاتصال بنا.", invalid: "يرجى التحقق من التواريخ وبيانات الاتصال.", call: "اتصل", privacy: "تُشارك بياناتك فقط مع شركة التأجير هذه لمعالجة حجزك.", ret_location: "مكان الإرجاع" },
};
let L = "ar", co = null, state = { from: null, to: null, cars: [], car: null, loc: "", retLoc: "" };
const t = (k) => T[L][k] || T.en[k] || k;
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (s) => document.querySelector(s);
const pad = (n) => String(n).padStart(2, "0");
// times on this page are the rental office's local time (company time zone)
const tz = () => (co && co.timezone) || "Asia/Beirut";
const local = (d) => { const p = calc.zonedParts(d, tz()); return `${p.date}T${p.time}`; };
const parse = (v) => (v ? new Date(calc.zonedToIso(v, tz())) : null);
const money = (n) => `${esc(co.currency)} ${(Math.round(n * 100) / 100).toLocaleString("en-US")}`;
const pub = (p) => (p ? sb.storage.from("public-assets").getPublicUrl(p).data.publicUrl : null);
function toast(m) { const el = $("#toast"); el.textContent = m; el.className = "toast bad"; setTimeout(() => el.classList.add("hidden"), 4000); }
function errText(e) { const h = (e && e.hint) || ""; return h === "booking_conflict" ? t("conflict") : h === "rate_limited" ? t("rate") : h.startsWith("invalid") ? t("invalid") : (e && e.message) || "Error"; }

function head() {
  return `<div class="bk-head"><div class="row">${co.logo_path ? `<img src="${esc(pub(co.logo_path))}" alt="">` : ""}<div><h1>${esc(co.name)}</h1><div class="muted">${esc([co.address, co.phone].filter(Boolean).join(" · "))}</div></div></div>
    <div class="row">${co.phone ? `<a class="btn sec sm" href="tel:${esc(co.phone)}">📞 ${t("call")}</a>` : ""}<button class="chip" id="lang">${L === "ar" ? "EN" : "ع"}</button></div></div>`;
}
function render() {
  document.documentElement.lang = L; document.documentElement.dir = L === "ar" ? "rtl" : "ltr"; document.title = `${t("title")} — ${co.name}`;
  const minStart = new Date(Date.now() + (co.min_lead_hours || 0) * 3600000);
  const from = state.from || new Date(Math.ceil(minStart.getTime() / 3600000) * 3600000 + 3600000);
  const to = state.to || new Date(from.getTime() + 2 * 86400000);
  let body = `<form class="card form" id="searchForm"><h2>${t("title")}</h2><div class="grid3">
    <label class="f">${t("pickup")}<input type="datetime-local" name="from" required min="${local(minStart)}" value="${local(from)}"></label>
    <label class="f">${t("ret")}<input type="datetime-local" name="to" required value="${local(to)}"></label>
    <label class="f">${t("location")}${co.branches.length ? `<select name="loc">${co.branches.map((b) => `<option ${state.loc === b.name ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select>` : `<input name="loc" maxlength="200" value="${esc(state.loc)}">`}</label>
    </div><button class="btn" type="submit">${t("search")}</button></form>`;
  if (state.car) {
    const c = state.car, p = calc.price({ pickup: state.from, ret: state.to, mode: "auto", rates: { hourly: c.hourly_rate, daily: c.daily_rate, weekly: c.weekly_rate, monthly: c.monthly_rate } });
    body = `<form class="card form" id="reqForm"><h2>${esc(c.name)}</h2><p class="muted">${esc(fmt(state.from))} → ${esc(fmt(state.to))} · ${t("estimate")}: <b>${money(p.amount)}</b></p>
      <div class="grid2"><label class="f">${t("name")} *<input name="name" required minlength="2" maxlength="120" autocomplete="name"></label>
      <label class="f">${t("phone")} *<input name="phone" type="tel" required pattern="\\+?[0-9 \\(\\)\\-]{6,40}" dir="ltr" autocomplete="tel"></label>
      <label class="f">${t("email")}<input name="email" type="email" maxlength="120" dir="ltr" autocomplete="email"></label>
      <label class="f">${t("ret_location")}<input name="retloc" maxlength="200" value="${esc(state.loc)}"></label></div>
      <label class="f">${t("message")}<textarea name="message" maxlength="1000"></textarea></label>
      <p class="muted small">${t("privacy")}</p>
      <div class="row"><button type="button" class="btn sec" id="backBtn">${t("back")}</button><button class="btn" type="submit">${t("send")}</button></div></form>`;
  } else if (state.cars.length) {
    body += `<div class="bk-cars">${state.cars.map((c) => {
      const p = calc.price({ pickup: state.from, ret: state.to, mode: "auto", rates: { hourly: c.hourly_rate, daily: c.daily_rate, weekly: c.weekly_rate, monthly: c.monthly_rate } });
      return `<article class="bk-car"><div class="img">${c.photo_path ? `<img src="${esc(pub(c.photo_path))}" alt="${esc(c.name)}" loading="lazy">` : "🚗"}</div><div class="b">
        <h3>${esc(c.name)}</h3><div class="muted small">${esc([c.year, c.color, c.transmission === "automatic" ? t("auto") : c.transmission === "manual" ? t("manual") : "", c.seats ? c.seats + " " + t("seats") : ""].filter(Boolean).join(" · "))}</div>
        <div><span class="price">${money(c.daily_rate)}</span> <span class="muted">${t("perDay")}</span></div>
        <div class="small">${t("estimate")}: <b>${money(p.amount)}</b>${c.deposit ? ` · ${t("deposit")}: ${money(c.deposit)}` : ""}</div>
        <div class="small muted">${c.km_per_day ? c.km_per_day + " " + t("km") : t("unlimited")}</div>
        <button class="btn" data-car="${esc(c.id)}">${t("select")}</button></div></article>`; }).join("")}</div>`;
  } else if (state.searched) body += `<div class="empty">${t("none")}</div>`;
  $("#book").innerHTML = head() + body;
}
const fmt = (d) => { const p = calc.zonedParts(d, tz()); const [y, m, dd] = p.date.split("-"); return `${dd}/${m}/${y} ${p.time}`; };

document.addEventListener("click", (e) => {
  if (e.target.id === "lang") { L = L === "ar" ? "en" : "ar"; render(); }
  if (e.target.id === "backBtn") { state.car = null; render(); }
  const b = e.target.closest("[data-car]"); if (b) { state.car = state.cars.find((c) => c.id === b.dataset.car); render(); window.scrollTo(0, 0); }
});
document.addEventListener("submit", async (e) => {
  e.preventDefault(); const f = e.target; const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
  try {
    if (f.id === "searchForm") {
      const from = parse(f.from.value), to = parse(f.to.value);
      if (!(to > from)) { toast(t("dates")); return; }
      Object.assign(state, { from, to, loc: f.loc.value, searched: true });
      const { data, error } = await sb.rpc("public_available_cars", { p_slug: slug, p_from: from.toISOString(), p_to: to.toISOString() });
      if (error) throw error; state.cars = data || []; render();
    } else if (f.id === "reqForm") {
      const { error } = await sb.rpc("public_submit_booking", { p_slug: slug, p_car: state.car.id, p_from: state.from.toISOString(), p_to: state.to.toISOString(),
        p_pickup_location: state.loc || null, p_return_location: f.retloc.value || null, p_name: f.name.value.trim(), p_phone: f.phone.value.trim(),
        p_email: f.email.value.trim() || null, p_message: f.message.value.trim() || null });
      if (error) throw error;
      $("#book").innerHTML = head() + `<div class="card done"><h2>${t("doneT")}</h2><p>${t("doneM")}</p></div>`;
    }
  } catch (err) { toast(errText(err)); } finally { if (btn.isConnected) btn.disabled = false; }
});

(async () => {
  const { data, error } = await sb.rpc("public_company_profile", { p_slug: slug });
  if (error || !data) { $("#book").innerHTML = `<div class="empty">${T.ar.notFound}<br>${T.en.notFound}</div>`; return; }
  co = data; L = co.locale === "en" ? "en" : "ar"; render();
})();
})();
