// Public online booking page: book.html?c=<company-slug>
// Uses only the public RPCs (company profile, available vehicles, submit request). No internal data is exposed.
(() => {
"use strict";
const cfg = window.EASY_RENTAL_CONFIG, calc = window.ER.calc;
const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: false } });
const slug = (new URLSearchParams(location.search).get("c") || "").toLowerCase();
// texts live in the shared dictionary (i18n.js, keys "bk_…"); the visitor's language: ?lang= link, then their own
// last choice on this device, then the rental company's default language
const I = window.I18N, LANGS = ["ar", "en"], norm = (l) => (LANGS.includes(l) ? l : null);
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };
let L = norm(new URLSearchParams(location.search).get("lang")) || norm(lsGet("er_book_lang")) || "ar", co = null, state = { from: null, to: null, cars: [], car: null, loc: "", retLoc: "" };
const tl = (lang, k) => (I[lang] && I[lang]["bk_" + k]) ?? (I[lang] && I[lang][k]) ?? I.en["bk_" + k] ?? I.en[k] ?? k;
const t = (k) => tl(L, k);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (s) => document.querySelector(s);
// times on this page are the rental office's local time (company time zone)
const tz = () => (co && co.timezone) || "Asia/Beirut";
const local = (d) => { const p = calc.zonedParts(d, tz()); return `${p.date}T${p.time}`; };
const parse = (v) => (v ? new Date(calc.zonedToIso(v, tz())) : null);
const NUM = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }); // Latin digits and 1,234.50 separators in both languages
const money = (n) => `<span dir="ltr">${esc(co.currency)} ${NUM.format(Math.round(n * 100) / 100)}</span>`;
const pub = (p) => (p ? sb.storage.from("public-assets").getPublicUrl(p).data.publicUrl : null);
function toast(m) { const el = $("#toast"); el.textContent = m; el.className = "toast bad"; setTimeout(() => el.classList.add("hidden"), 4000); }
function errText(e) { const h = (e && e.hint) || ""; return h === "booking_conflict" ? t("conflict") : h === "rate_limited" ? t("rate") : h.startsWith("invalid") ? t("invalid") : /fetch|network/i.test((e && e.message) || "") ? t("offline") : t("error"); }

function head() {
  return `<div class="bk-head"><div class="row">${co.logo_path ? `<img src="${esc(pub(co.logo_path))}" alt="">` : ""}<div><h1>${esc(co.name)}</h1><div class="muted">${esc([co.address, co.phone].filter(Boolean).join(" · "))}</div></div></div>
    <div class="row">${co.phone ? `<a class="btn sec sm" href="tel:${esc(co.phone)}">📞 ${t("call")}</a>` : ""}<button class="chip lang-chip" id="lang" lang="${L === "ar" ? "en" : "ar"}" aria-label="${esc(tl(L === "ar" ? "en" : "ar", "switchLanguage"))}">${tl(L === "ar" ? "en" : "ar", "langShort")}</button></div></div>`;
}
function render() {
  document.documentElement.lang = L; document.documentElement.dir = L === "ar" ? "rtl" : "ltr"; document.title = `${t("title")} — ${co.name}`;
  document.querySelector('meta[name="description"]') && document.querySelector('meta[name="description"]').setAttribute("content", t("title"));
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
  if (e.target.closest("#lang")) { L = L === "ar" ? "en" : "ar"; lsSet("er_book_lang", L); render(); const b = $("#lang"); if (b) b.focus(); }
  if (e.target.id === "backBtn") { state.car = null; render(); }
  const b = e.target.closest("[data-car]"); if (b) { state.car = state.cars.find((c) => c.id === b.dataset.car); render(); window.scrollTo(0, 0); }
});
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, x) => (v[x] !== undefined ? v[x] : m));
document.addEventListener("invalid", (e) => {
  const el = e.target, v = el.validity; el.setCustomValidity("");
  if (v.valid) return;
  el.setCustomValidity(v.valueMissing ? t("valMissing") : v.typeMismatch && el.type === "email" ? t("invalidEmail") : v.patternMismatch && el.type === "tel" ? t("invalidPhone")
    : v.tooShort ? fill(t("valMinLength"), { n: el.minLength }) : v.rangeUnderflow ? t("tooSoon") : t("invalid"));
}, true);
document.addEventListener("input", (e) => { if (e.target.setCustomValidity) e.target.setCustomValidity(""); }, true);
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
  if (error || !data) { $("#book").innerHTML = `<div class="empty"><p lang="ar" dir="rtl">${tl("ar", "notFound")}</p><p lang="en" dir="ltr">${tl("en", "notFound")}</p></div>`; return; }
  co = data;
  if (!norm(new URLSearchParams(location.search).get("lang")) && !norm(lsGet("er_book_lang"))) L = norm(co.locale) || "ar";
  render();
})();
})();
