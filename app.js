// Easy Rental — car-rental office app on Supabase ("salams-cars")
(() => {
"use strict";

const cfg = window.EASY_RENTAL_CONFIG;
const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);

// ---------------------------------------------------------------- state
const S = {
  lang: lsGet("er_lang") || "ar",
  session: null,
  memberships: [],      // [{company_id, role, display_name, companies:{...}}]
  company: null,
  role: null,
  view: "dashboard",
  cars: [], customers: [], rentals: [], insurances: [], members: [], invites: [],
  rentalFilter: "active",
  q: { cars: "", customers: "", rentals: "" },
  authMode: "login",
  authMsg: "",
};

// ---------------------------------------------------------------- helpers
function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }
const $ = (sel, root = document) => root.querySelector(sel);
const t = (k) => (window.I18N[S.lang] && window.I18N[S.lang][k]) || window.I18N.en[k] || k;
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const isOwner = () => S.role === "owner";
const cur = () => (S.company && S.company.currency) || "$";
function money(n) {
  const v = Math.round(num(n) * 100) / 100;
  return esc(cur()) + " " + v.toLocaleString("en-US", { maximumFractionDigits: 2 });
}
function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function addDays(iso, n) {
  const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
function diffDays(a, b) { return Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 86400000); }
function rentDays(a, b) { return Math.max(1, diffDays(a, b)); }
function fmtDate(iso) { if (!iso) return "—"; const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${d}/${m}/${y}`; }
function companyActive() {
  const c = S.company; if (!c) return false;
  return c.plan === "basic" || c.plan === "pro" || (c.plan === "trial" && new Date(c.trial_ends_at) > new Date());
}
function canWrite() { return companyActive(); }
function fuelBar(level) {
  if (level === null || level === undefined) return "—";
  let h = `<span class="fuel" title="${num(level)}/8">`;
  for (let i = 1; i <= 8; i++) h += `<i class="${i <= level ? "on" : ""}"></i>`;
  return h + "</span>";
}
function damagesToText(arr) { return Array.isArray(arr) ? arr.map((x) => (typeof x === "string" ? x : x && (x.note || x.text || JSON.stringify(x)))).join(", ") : ""; }
function textToDamages(s) { return String(s || "").split(/[,،\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 60); }
function optNum(v) { return v === "" || v === null || v === undefined ? null : Number(v); }

let toastTimer;
function toast(msg) {
  const el = $("#toast"); el.textContent = msg; el.classList.remove("hidden");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
}
function fail(err) { console.error(err); toast((err && err.message) || t("error")); }

function applyLang() {
  document.documentElement.lang = S.lang;
  document.documentElement.dir = S.lang === "ar" ? "rtl" : "ltr";
}

// ---------------------------------------------------------------- domain helpers
const carById = (id) => S.cars.find((c) => c.id === id);
const activeRentalFor = (carId) => S.rentals.find((r) => r.car_id === carId && !r.returned_at);
function carStatus(car) {
  if (activeRentalFor(car.id)) return "rented";
  if (car.maintenance) return "maintenance";
  return "available";
}
function statusBadge(st) {
  const cls = { available: "b-ok", rented: "b-pri", maintenance: "b-warn", overdue: "b-bad", returned: "b-mut" }[st];
  return `<span class="badge ${cls}">${esc(t(st))}</span>`;
}
function rentalState(r) {
  if (r.returned_at) return "returned";
  if (r.due_date < today()) return "overdue";
  return "active";
}
function expectedTotal(r) { return rentDays(r.start_date, r.due_date) * num(r.daily_rate); }
const DEFAULT_KM_PER_DAY = 200, DEFAULT_EXTRA_KM_RATE = 0.2, OIL_WARN_KM = 500;
function calcReturn(r, f) {
  const days = rentDays(r.start_date, f.returned_at || today());
  const base = days * num(r.daily_rate);
  let driven = null, allowed = null, extraKm = 0, extraKmCharge = 0;
  if (f.in_km !== null && r.out_km !== null) driven = Math.max(0, num(f.in_km) - num(r.out_km));
  if (r.km_per_day) allowed = num(r.km_per_day) * days;
  if (driven !== null && allowed !== null) {
    extraKm = Math.max(0, driven - allowed);
    extraKmCharge = Math.round(extraKm * num(r.extra_km_rate) * 100) / 100;
  }
  const total = base + extraKmCharge + num(f.extra_charges);
  const balance = total - num(r.advance_paid) - num(f.deposit_deduction);
  return { days, base, driven, allowed, extraKm, extraKmCharge, total, balance };
}
// oil change status for a car at a given odometer reading: null | {left} (left <= 0 means overdue)
function oilStatus(car, km) {
  if (!car || !car.next_service_km || km === null || km === undefined) return null;
  const left = num(car.next_service_km) - num(km);
  return left <= OIL_WARN_KM ? { left } : null;
}
const insLabel = (k) => t("ins" + k);
const INS_KINDS = ["CP", "MO", "FC"]; // CP = mandatory, MO & FC = optional
function latestIns(carId, kind) {
  return S.insurances.filter((i) => i.car_id === carId && i.kind === kind)
    .sort((a, b) => String(b.end_date).localeCompare(String(a.end_date)))[0] || null;
}
const INS_WARN_DAYS = 5;
// latest policy of each kind per car that ends within 5 days or has already ended
function insAlerts() {
  const out = [];
  for (const c of S.cars) for (const k of INS_KINDS) {
    const i = latestIns(c.id, k); if (!i) continue;
    const left = diffDays(today(), i.end_date);
    if (left <= INS_WARN_DAYS) out.push({ ...i, left });
  }
  return out.sort((a, b) => a.left - b.left);
}
function hasValidCP(carId) { const i = latestIns(carId, "CP"); return !!(i && i.end_date >= today() && i.start_date <= today()); }

// ---------------------------------------------------------------- data
async function loadMemberships() {
  const uid = S.session.user.id;
  const { data, error } = await sb.from("memberships")
    .select("company_id, role, display_name, companies(*)")
    .eq("user_id", uid);
  if (error) throw error;
  S.memberships = (data || []).filter((m) => m.companies);
}

async function selectCompany(id) {
  const m = S.memberships.find((x) => x.company_id === id) || S.memberships[0];
  if (!m) { S.company = null; return; }
  S.company = m.companies; S.role = m.role;
  lsSet("er_company", m.company_id);
  await loadCompanyData();
}

async function loadCompanyData() {
  const cid = S.company.id;
  const [cars, customers, rentals, ins, members] = await Promise.all([
    sb.from("cars").select("*").eq("company_id", cid).order("name"),
    sb.from("customers").select("*").eq("company_id", cid).order("name"),
    sb.from("rentals").select("*").eq("company_id", cid).order("start_date", { ascending: false }).limit(1000),
    sb.from("car_insurances").select("*").eq("company_id", cid).order("end_date"),
    sb.from("memberships").select("user_id, role, display_name, created_at").eq("company_id", cid).order("created_at"),
  ]);
  for (const r of [cars, customers, rentals, ins, members]) if (r.error) throw r.error;
  S.cars = cars.data; S.customers = customers.data; S.rentals = rentals.data;
  S.insurances = ins.data; S.members = members.data;
  S.invites = [];
  if (isOwner()) {
    const inv = await sb.from("invitations").select("*").eq("company_id", cid).is("accepted_at", null).order("created_at", { ascending: false });
    if (!inv.error) S.invites = inv.data;
  }
}

async function refreshCompany() {
  const { data, error } = await sb.from("companies").select("*").eq("id", S.company.id).single();
  if (!error && data) {
    S.company = data;
    const m = S.memberships.find((x) => x.company_id === data.id); if (m) m.companies = data;
  }
}

// ---------------------------------------------------------------- boot
async function boot() {
  applyLang();
  const params = new URLSearchParams(location.search);
  const inv = params.get("invite");
  if (inv) {
    try { sessionStorage.setItem("er_invite", inv); } catch { /* ignore */ }
    history.replaceState(null, "", location.pathname);
  }
  const { data } = await sb.auth.getSession();
  S.session = data.session;
  sb.auth.onAuthStateChange((evt, session) => {
    const had = !!S.session; S.session = session;
    // defer: calling Supabase inside this callback can deadlock
    if (evt === "SIGNED_OUT" || (!had && session)) setTimeout(start, 0);
  });
  await start();
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

let starting = false;
async function start() {
  if (starting) return; starting = true;
  try {
    if (!S.session) { renderAuth(); return; }
    let pending = null; try { pending = sessionStorage.getItem("er_invite"); } catch { /* ignore */ }
    if (pending) {
      const name = (S.session.user.user_metadata || {}).name || null;
      const { error } = await sb.rpc("accept_invitation", { p_token: pending, p_display_name: name });
      try { sessionStorage.removeItem("er_invite"); } catch { /* ignore */ }
      if (error) toast(error.message); else toast(t("saved"));
    }
    await loadMemberships();
    if (!S.memberships.length) { renderSetup(); return; }
    await selectCompany(lsGet("er_company"));
    if (S.company && S.company.locale && !lsGet("er_lang")) { S.lang = S.company.locale; applyLang(); }
    render();
  } catch (e) { fail(e); renderAuth(); }
  finally { starting = false; }
}

// ---------------------------------------------------------------- auth & setup screens
function langChip() { return `<button class="chip" data-act="lang">${S.lang === "ar" ? "English" : "عربي"}</button>`; }

function renderAuth() {
  const signup = S.authMode === "signup";
  $("#app").innerHTML = `
  <div class="auth"><div class="auth-card">
    <div style="text-align:end">${langChip()}</div>
    <div class="logo">🚗</div>
    <h1>${esc(t("appName"))}</h1>
    <p class="tag">${esc(t("tagline"))}</p>
    <form class="form" id="authForm">
      ${signup ? `<label class="f">${esc(t("yourName"))}<input name="name" required autocomplete="name"></label>` : ""}
      <label class="f">${esc(t("email"))}<input name="email" type="email" required autocomplete="email" dir="ltr"></label>
      <label class="f">${esc(t("password"))}<input name="password" type="password" required minlength="6" autocomplete="${signup ? "new-password" : "current-password"}" dir="ltr"></label>
      ${S.authMsg ? `<p class="info">${esc(S.authMsg)}</p>` : ""}
      <p class="err hidden" id="authErr"></p>
      <button class="btn block" type="submit">${esc(signup ? t("signup") : t("login"))}</button>
    </form>
    <div class="switch">${esc(signup ? t("haveAccount") : t("noAccount"))}
      <button class="linkbtn" data-act="authMode">${esc(signup ? t("login") : t("signup"))}</button></div>
  </div></div>`;
}

async function submitAuth(form) {
  const fd = new FormData(form); const err = $("#authErr");
  const btn = form.querySelector("button[type=submit]"); btn.disabled = true; err.classList.add("hidden");
  try {
    if (S.authMode === "signup") {
      const { data, error } = await sb.auth.signUp({
        email: fd.get("email").trim(), password: fd.get("password"),
        options: { data: { name: fd.get("name").trim() }, emailRedirectTo: location.origin + location.pathname },
      });
      if (error) throw error;
      if (!data.session) { S.authMode = "login"; S.authMsg = t("checkEmail"); renderAuth(); return; }
    } else {
      const { error } = await sb.auth.signInWithPassword({ email: fd.get("email").trim(), password: fd.get("password") });
      if (error) throw error;
    }
    S.authMsg = "";
  } catch (e) { err.textContent = e.message; err.classList.remove("hidden"); }
  finally { btn.disabled = false; }
}

function renderSetup() {
  const name = (S.session.user.user_metadata || {}).name || "";
  $("#app").innerHTML = `
  <div class="auth"><div class="auth-card">
    <div class="row" style="justify-content:space-between">${langChip()}<button class="chip" data-act="logout">${esc(t("logout"))}</button></div>
    <div class="logo">🏢</div>
    <h1>${esc(t("setupTitle"))}</h1>
    <p class="tag">${esc(t("setupHint"))}</p>
    <form class="form" id="createCoForm">
      <label class="f">${esc(t("companyName"))}<input name="name" required maxlength="120"></label>
      <div class="grid2">
        <label class="f">${esc(t("currency"))}<input name="currency" value="$" maxlength="6" required></label>
        <label class="f">${esc(t("yourName"))}<input name="display" value="${esc(name)}" maxlength="80"></label>
      </div>
      <button class="btn block" type="submit">${esc(t("createCompany"))}</button>
    </form>
    <div class="divider">— ${esc(t("or"))} —</div>
    <form class="form" id="joinForm">
      <label class="f">${esc(t("inviteCode"))}<input name="token" required dir="ltr"></label>
      <button class="btn sec block" type="submit">${esc(t("join"))}</button>
    </form>
  </div></div>`;
}

// ---------------------------------------------------------------- main shell
const TABS = [
  ["dashboard", "🏠"], ["cars", "🚗"], ["rentals", "📄"], ["customers", "👥"], ["more", "⚙️"],
];

function render() {
  if (!S.company) { renderSetup(); return; }
  const views = { dashboard: viewDashboard, cars: viewCars, rentals: viewRentals, customers: viewCustomers, more: viewMore };
  $("#app").innerHTML = `
  <header class="topbar">
    <div class="brand">🚗 ${esc(t("appName"))}</div>
    <div class="co">${esc(S.company.name)}</div>
    <div class="actions">${langChip()}</div>
  </header>
  <nav class="tabs">${TABS.map(([k, ic]) => `<button class="${S.view === k ? "on" : ""}" data-act="tab" data-v="${k}"><span class="ic">${ic}</span>${esc(t(k))}</button>`).join("")}</nav>
  <main>
    ${!companyActive() ? `<div class="banner">${esc(t("readOnly"))}</div>` : ""}
    ${insBanner()}
    ${views[S.view]()}
  </main>`;
}

function insBanner() {
  const a = insAlerts(); if (!a.length) return "";
  const expired = a.filter((x) => x.left < 0).length;
  return `<button class="banner ${expired ? "bad" : ""}" data-act="insAlerts" style="width:100%;text-align:start;border:none;cursor:pointer;font:inherit">
    ⚠️ <b>${a.length}</b> ${esc(t("insAlertBanner"))}${expired ? ` (${expired} ${esc(t("expired"))})` : ""} ›</button>`;
}

// ---------------------------------------------------------------- dashboard
function viewDashboard() {
  const st = { available: 0, rented: 0, maintenance: 0 };
  S.cars.forEach((c) => st[carStatus(c)]++);
  const active = S.rentals.filter((r) => !r.returned_at);
  const overdue = active.filter((r) => r.due_date < today());
  const dueToday = active.filter((r) => r.due_date === today());
  const month = today().slice(0, 7);
  const revenue = S.rentals.filter((r) => r.returned_at && String(r.returned_at).slice(0, 7) === month).reduce((s, r) => s + num(r.total), 0);
  const insExp = insAlerts();
  const service = S.cars.filter((c) => oilStatus(c, c.odometer_km));

  return `
  <h2>${esc(t("dashboard"))}</h2>
  <div class="stats">
    <div class="stat ok"><div class="n">${st.available}</div><div class="l">${esc(t("available"))}</div></div>
    <div class="stat pri"><div class="n">${st.rented}</div><div class="l">${esc(t("rented"))}</div></div>
    <div class="stat warn"><div class="n">${st.maintenance}</div><div class="l">${esc(t("maintenance"))}</div></div>
    <div class="stat bad"><div class="n">${overdue.length}</div><div class="l">${esc(t("overdue"))}</div></div>
    <div class="stat"><div class="n" style="font-size:22px">${money(revenue)}</div><div class="l">${esc(t("revenueMonth"))}</div></div>
  </div>
  <button class="btn block" data-act="newRental" ${canWrite() ? "" : "disabled"}>＋ ${esc(t("newRental"))}</button>
  ${overdue.length ? `<div class="section-title">${esc(t("overdue"))}</div><div class="list">${overdue.map(rentalItem).join("")}</div>` : ""}
  ${dueToday.length ? `<div class="section-title">${esc(t("dueToday"))}</div><div class="list">${dueToday.map(rentalItem).join("")}</div>` : ""}
  <div class="section-title">${esc(t("activeRentals"))} (${active.filter((r) => r.due_date > today()).length})</div>
  <div class="list">${active.filter((r) => r.due_date > today()).map(rentalItem).join("") || `<div class="empty">${esc(t("nothing"))}</div>`}</div>
  ${insExp.length ? `<div class="section-title">${esc(t("insExpiring"))}</div><div class="list">${insExp.map(insItem).join("")}</div>` : ""}
  ${service.length ? `<div class="section-title">${esc(t("serviceDue"))}</div><div class="list">${service.map(carItem).join("")}</div>` : ""}`;
}

// ---------------------------------------------------------------- cars
function carItem(c) {
  const st = carStatus(c);
  return `<div class="item" data-act="car" data-id="${esc(c.id)}">
    <div style="font-size:30px">🚗</div>
    <div class="main"><div class="t">${esc(c.name)}</div>
      <div class="s"><span dir="ltr">${esc(c.plate)}</span>${c.year ? " · " + esc(c.year) : ""}${c.color ? " · " + esc(c.color) : ""}</div>
      <div class="s">${c.odometer_km !== null ? `<span dir="ltr">${esc(num(c.odometer_km).toLocaleString("en-US"))} km</span> · ` : ""}${fuelBar(c.fuel_level)}</div></div>
    <div class="side">${statusBadge(st)}${hasValidCP(c.id) ? "" : `<div><span class="badge b-bad">${esc(t("noCP"))}</span></div>`}${oilStatus(c, c.odometer_km) ? `<div><span class="badge b-warn">🛢️ ${esc(t("oilShort"))}</span></div>` : ""}<div class="amt">${money(c.daily_rate)}</div><div class="s">/ ${esc(t("day"))}</div></div>
  </div>`;
}

function viewCars() {
  const q = S.q.cars.toLowerCase();
  const list = S.cars.filter((c) => !q || (c.name + " " + c.plate + " " + (c.color || "")).toLowerCase().includes(q));
  return `
  <h2>${esc(t("cars"))} ${isOwner() && canWrite() ? `<button class="btn sm" data-act="carForm">＋ ${esc(t("add"))}</button>` : ""}</h2>
  <div class="toolbar"><input type="search" data-q="cars" placeholder="${esc(t("search"))}" value="${esc(S.q.cars)}"></div>
  <div class="list">${list.map(carItem).join("") || `<div class="empty">${esc(t("nothing"))}</div>`}</div>`;
}

function carDetail(id) {
  const c = carById(id); if (!c) return;
  const r = activeRentalFor(c.id);
  const ins = S.insurances.filter((i) => i.car_id === c.id);
  const hist = S.rentals.filter((x) => x.car_id === c.id).slice(0, 10);
  openSheet(c.name, `
    <dl class="kv">
      <dt>${esc(t("plate"))}</dt><dd dir="ltr">${esc(c.plate)}</dd>
      <dt>${esc(t("year"))}</dt><dd>${esc(c.year || "—")}</dd>
      <dt>${esc(t("color"))}</dt><dd>${esc(c.color || "—")}</dd>
      <dt>${esc(t("dailyRate"))}</dt><dd>${money(c.daily_rate)}</dd>
      <dt>${esc(t("deposit"))}</dt><dd>${c.deposit !== null ? money(c.deposit) : "—"}</dd>
      <dt>${esc(t("odometer"))}</dt><dd>${c.odometer_km !== null ? esc(num(c.odometer_km).toLocaleString("en-US")) : "—"}</dd>
      <dt>${esc(t("fuel"))}</dt><dd>${fuelBar(c.fuel_level)}</dd>
      <dt>${esc(t("nextService"))}</dt><dd>${esc(c.next_service_km ?? "—")}</dd>
      <dt>${esc(t("kmPerDay"))}</dt><dd>${esc(c.km_per_day ?? "—")}</dd>
      <dt>${esc(t("extraKmRate"))}</dt><dd>${c.extra_km_rate !== null ? money(c.extra_km_rate) : "—"}</dd>
      <dt>${esc(t("damages"))}</dt><dd>${esc(damagesToText(c.damages) || "—")}</dd>
      <dt>${esc(t("notes"))}</dt><dd>${esc(c.notes || "—")}</dd>
    </dl>
    <div class="row">
      ${statusBadge(carStatus(c))}
    </div>
    ${r ? `<div class="section-title">${esc(t("contract"))}</div><div class="list">${rentalItem(r)}</div>` : ""}
    ${ins.length ? `<div class="section-title">${esc(t("insurance"))}</div><div class="list">${ins.map(insItem).join("")}</div>` : ""}
    ${hist.length ? `<div class="section-title">${esc(t("rentals"))}</div><div class="list">${hist.map(rentalItem).join("")}</div>` : ""}
    <div class="row" style="margin-top:14px">
      ${!r && canWrite() ? `<button class="btn" data-act="newRental" data-car="${esc(c.id)}">＋ ${esc(t("newRental"))}</button>` : ""}
      ${isOwner() && canWrite() ? `<button class="btn sec" data-act="carForm" data-id="${esc(c.id)}">${esc(t("edit"))}</button>
        <button class="btn sec" data-act="insForm" data-car="${esc(c.id)}">＋ ${esc(t("insurance"))}</button>` : ""}
      ${isOwner() ? `<button class="btn bad" data-act="del" data-table="cars" data-id="${esc(c.id)}">${esc(t("delete"))}</button>` : ""}
    </div>`);
}

function carForm(id) {
  const c = id ? carById(id) : {};
  openSheet(id ? t("edit") : t("add"), `
  <form class="form" id="carForm" data-id="${esc(id || "")}">
    <div class="grid2">
      <label class="f">${esc(t("carName"))} *<input name="name" required maxlength="120" value="${esc(c.name || "")}"></label>
      <label class="f">${esc(t("plate"))} *<input name="plate" required maxlength="30" dir="ltr" value="${esc(c.plate || "")}"></label>
      <label class="f">${esc(t("year"))}<input name="year" type="number" min="1950" max="2100" value="${esc(c.year ?? "")}"></label>
      <label class="f">${esc(t("color"))}<input name="color" maxlength="40" value="${esc(c.color || "")}"></label>
      <label class="f">${esc(t("dailyRate"))} *<input name="daily_rate" type="number" min="0" step="0.01" required value="${esc(c.daily_rate ?? "")}"></label>
      <label class="f">${esc(t("deposit"))}<input name="deposit" type="number" min="0" step="0.01" value="${esc(c.deposit ?? "")}"></label>
      <label class="f">${esc(t("odometer"))}<input name="odometer_km" type="number" min="0" value="${esc(c.odometer_km ?? "")}"></label>
      <label class="f">${esc(t("fuel"))} (0–8)<input name="fuel_level" type="number" min="0" max="8" value="${esc(c.fuel_level ?? "")}"></label>
      <label class="f">${esc(t("nextService"))}<input name="next_service_km" type="number" min="0" value="${esc(c.next_service_km ?? "")}"></label>
      <label class="f">${esc(t("kmPerDay"))}<input name="km_per_day" type="number" min="0" value="${esc(id ? (c.km_per_day ?? "") : DEFAULT_KM_PER_DAY)}"></label>
      <label class="f">${esc(t("extraKmRate"))}<input name="extra_km_rate" type="number" min="0" step="0.01" value="${esc(id ? (c.extra_km_rate ?? "") : DEFAULT_EXTRA_KM_RATE)}"></label>
    </div>
    <label class="f">${esc(t("damages"))}<input name="damages" value="${esc(damagesToText(c.damages))}"></label>
    <label class="f">${esc(t("notes"))}<textarea name="notes" maxlength="2000">${esc(c.notes || "")}</textarea></label>
    <label class="f check"><input type="checkbox" name="maintenance" ${c.maintenance ? "checked" : ""}> ${esc(t("inMaintenance"))}</label>
    <div class="section-title" style="margin-bottom:0">🛡️ ${esc(t("insurance"))}</div>
    ${INS_KINDS.map((k) => {
      const i = (id && latestIns(id, k)) || {}; const req = k === "CP";
      return `<div class="summary"><div class="t" style="margin-bottom:6px"><b>${esc(insLabel(k))}</b>${req ? " *" : ""}</div>
        <div class="grid2">
          <label class="f">${esc(t("from"))}<input name="ins_${k}_start" type="date" ${req ? "required" : ""} value="${esc(i.start_date || "")}"></label>
          <label class="f">${esc(t("to"))}<input name="ins_${k}_end" type="date" ${req ? "required" : ""} value="${esc(i.end_date || "")}"></label>
        </div></div>`;
    }).join("")}
    <p class="err hidden" id="carErr"></p>
    <button class="btn block" type="submit">${esc(t("save"))}</button>
  </form>`);
}

async function saveCar(form) {
  const fd = new FormData(form); const id = form.dataset.id;
  const row = {
    name: fd.get("name").trim(), plate: fd.get("plate").trim(),
    year: optNum(fd.get("year")), color: fd.get("color").trim() || null,
    daily_rate: num(fd.get("daily_rate")), deposit: optNum(fd.get("deposit")),
    odometer_km: optNum(fd.get("odometer_km")), fuel_level: optNum(fd.get("fuel_level")),
    next_service_km: optNum(fd.get("next_service_km")), km_per_day: optNum(fd.get("km_per_day")),
    extra_km_rate: optNum(fd.get("extra_km_rate")), damages: textToDamages(fd.get("damages")),
    notes: fd.get("notes").trim() || null, maintenance: fd.get("maintenance") === "on",
  };
  $("#carErr").classList.add("hidden");
  // validate insurance dates before saving anything
  const ins = {};
  for (const k of INS_KINDS) {
    const st = fd.get(`ins_${k}_start`) || "", en = fd.get(`ins_${k}_end`) || "";
    if (k === "CP" && (!st || !en)) return carErr(t("cpRequired"));
    if (!!st !== !!en) return carErr(t("insBothDates") + " (" + k + ")");
    if (st && en < st) return carErr(t("insEndBefore") + " (" + k + ")");
    ins[k] = st ? { start_date: st, end_date: en } : null;
  }
  let carId = id;
  if (id) {
    const { error } = await sb.from("cars").update(row).eq("id", id); if (error) throw error;
  } else {
    const { data, error } = await sb.from("cars").insert({ ...row, company_id: S.company.id }).select("id").single();
    if (error) throw error; carId = data.id;
  }
  for (const k of INS_KINDS) {
    const cur = id ? latestIns(id, k) : null; const v = ins[k];
    let res = null;
    if (v && cur) {
      if (cur.start_date !== v.start_date || cur.end_date !== v.end_date) res = await sb.from("car_insurances").update(v).eq("id", cur.id);
    } else if (v) {
      res = await sb.from("car_insurances").insert({ ...v, kind: k, car_id: carId, company_id: S.company.id });
    } else if (cur && k !== "CP") {
      res = await sb.from("car_insurances").delete().eq("id", cur.id);
    }
    if (res && res.error) throw res.error;
  }
  return true;
}
function carErr(msg) { const e = $("#carErr"); e.textContent = msg; e.classList.remove("hidden"); return false; }

// ---------------------------------------------------------------- customers
function custItem(c) {
  const n = S.rentals.filter((r) => r.customer_id === c.id).length;
  return `<div class="item" data-act="custForm" data-id="${esc(c.id)}">
    <div style="font-size:28px">👤</div>
    <div class="main"><div class="t">${esc(c.name)}</div>
      <div class="s"><span dir="ltr">${esc(c.phone || "")}</span>${c.id_number ? " · " + esc(c.id_number) : ""}</div></div>
    <div class="side"><span class="badge b-mut">${n} ${esc(t("rentals"))}</span></div>
  </div>`;
}
function viewCustomers() {
  const q = S.q.customers.toLowerCase();
  const list = S.customers.filter((c) => !q || [c.name, c.phone, c.id_number, c.license_no].join(" ").toLowerCase().includes(q));
  return `
  <h2>${esc(t("customers"))} ${canWrite() ? `<button class="btn sm" data-act="custForm">＋ ${esc(t("add"))}</button>` : ""}</h2>
  <div class="toolbar"><input type="search" data-q="customers" placeholder="${esc(t("search"))}" value="${esc(S.q.customers)}"></div>
  <div class="list">${list.map(custItem).join("") || `<div class="empty">${esc(t("nothing"))}</div>`}</div>`;
}
function custFields(c = {}) {
  return `
    <label class="f">${esc(t("customerName"))} *<input name="c_name" required maxlength="120" value="${esc(c.name || "")}"></label>
    <div class="grid2">
      <label class="f">${esc(t("phone"))}<input name="c_phone" type="tel" maxlength="40" dir="ltr" value="${esc(c.phone || "")}"></label>
      <label class="f">${esc(t("idNumber"))}<input name="c_id" maxlength="60" value="${esc(c.id_number || "")}"></label>
      <label class="f">${esc(t("license"))}<input name="c_lic" maxlength="60" value="${esc(c.license_no || "")}"></label>
    </div>`;
}
function custForm(id) {
  const c = id ? S.customers.find((x) => x.id === id) : {};
  const hist = id ? S.rentals.filter((r) => r.customer_id === id) : [];
  const ro = !canWrite();
  openSheet(id ? c.name : t("add"), `
  <form class="form" id="custForm" data-id="${esc(id || "")}">
    <fieldset style="border:0;padding:0;margin:0" ${ro ? "disabled" : ""} class="form">
    ${custFields(c)}
    <label class="f">${esc(t("notes"))}<textarea name="c_notes" maxlength="2000">${esc(c.notes || "")}</textarea></label>
    </fieldset>
    ${ro ? "" : `<button class="btn block" type="submit">${esc(t("save"))}</button>`}
    ${id && isOwner() ? `<button class="btn bad block" type="button" data-act="del" data-table="customers" data-id="${esc(id)}">${esc(t("delete"))}</button>` : ""}
  </form>
  ${hist.length ? `<div class="section-title">${esc(t("rentals"))}</div><div class="list">${hist.map(rentalItem).join("")}</div>` : ""}`);
}
function custRow(fd) {
  return {
    name: fd.get("c_name").trim(), phone: fd.get("c_phone").trim() || null,
    id_number: fd.get("c_id").trim() || null, license_no: fd.get("c_lic").trim() || null,
  };
}
async function saveCustomer(form) {
  const fd = new FormData(form); const id = form.dataset.id;
  const row = { ...custRow(fd), notes: fd.get("c_notes").trim() || null };
  const q = id ? sb.from("customers").update(row).eq("id", id) : sb.from("customers").insert({ ...row, company_id: S.company.id });
  const { error } = await q; if (error) throw error;
}

// ---------------------------------------------------------------- rentals
function rentalItem(r) {
  const car = carById(r.car_id) || { name: "—", plate: "" };
  const st = rentalState(r);
  const amount = r.returned_at ? num(r.total) : expectedTotal(r);
  return `<div class="item" data-act="rental" data-id="${esc(r.id)}">
    <div class="main"><div class="t">#${esc(r.contract_no ?? "")} · ${esc(car.name)} <span class="s" dir="ltr">${esc(car.plate)}</span></div>
      <div class="s">${esc(r.customer_name)}${r.customer_phone ? ` · <span dir="ltr">${esc(r.customer_phone)}</span>` : ""}</div>
      <div class="s">${fmtDate(r.start_date)} ${S.lang === "ar" ? "←" : "→"} ${fmtDate(r.returned_at || r.due_date)}</div></div>
    <div class="side">${statusBadge(st)}${r.signed_contract_path ? "" : `<div><span class="badge b-warn">${esc(t("unsigned"))}</span></div>`}<div class="amt">${money(amount)}</div>${r.returned_at ? "" : `<div class="s">${esc(t("expected"))}</div>`}</div>
  </div>`;
}

function viewRentals() {
  const q = S.q.rentals.toLowerCase();
  const f = S.rentalFilter;
  const list = S.rentals.filter((r) => {
    if (f === "active" && r.returned_at) return false;
    if (f === "returned" && !r.returned_at) return false;
    if (!q) return true;
    const car = carById(r.car_id) || {};
    return [r.contract_no, r.customer_name, r.customer_phone, car.name, car.plate].join(" ").toLowerCase().includes(q);
  });
  const seg = ["active", "returned", "all"].map((k) => `<button class="${f === k ? "on" : ""}" data-act="rfilter" data-v="${k}">${esc(t(k))}</button>`).join("");
  return `
  <h2>${esc(t("rentals"))} ${canWrite() ? `<button class="btn sm" data-act="newRental">＋ ${esc(t("newRental"))}</button>` : ""}</h2>
  <div class="toolbar"><div class="seg">${seg}</div><input type="search" data-q="rentals" placeholder="${esc(t("search"))}" value="${esc(S.q.rentals)}"></div>
  <div class="list">${list.map(rentalItem).join("") || `<div class="empty">${esc(t("nothing"))}</div>`}</div>`;
}

function rentalForm(carId) {
  const free = S.cars.filter((c) => !activeRentalFor(c.id) && !c.maintenance);
  if (carId && !free.some((c) => c.id === carId)) carId = null;
  const first = carById(carId) || free[0] || {};
  openSheet(t("newRental"), `
  <form class="form" id="rentalForm">
    <label class="f">${esc(t("car"))} *<select name="car_id" required>
      ${free.map((c) => `<option value="${esc(c.id)}" ${c.id === first.id ? "selected" : ""}>${esc(c.name)} — ${esc(c.plate)}</option>`).join("")}
    </select></label>
    ${free.length ? "" : `<p class="err">${esc(t("nothing"))}</p>`}
    <label class="f">${esc(t("customer"))} *<select name="customer_id">
      <option value="">${esc(t("newCustomer"))}</option>
      ${S.customers.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}${c.phone ? " — " + esc(c.phone) : ""}</option>`).join("")}
    </select></label>
    <div id="newCust" class="form">${custFields()}</div>
    <div class="grid2">
      <label class="f">${esc(t("startDate"))} *<input name="start_date" type="date" required value="${today()}"></label>
      <label class="f">${esc(t("dueDate"))} *<input name="due_date" type="date" required value="${addDays(today(), 1)}"></label>
      <label class="f">${esc(t("dailyRate"))} *<input name="daily_rate" type="number" min="0" step="0.01" required value="${esc(first.daily_rate ?? "")}"></label>
      <label class="f">${esc(t("deposit"))}<input name="deposit" type="number" min="0" step="0.01" value="${esc(first.deposit ?? "")}"></label>
      <label class="f">${esc(t("advancePaid"))}<input name="advance_paid" type="number" min="0" step="0.01" value="0"></label>
      <label class="f">${esc(t("outKm"))}<input name="out_km" type="number" min="0" value="${esc(first.odometer_km ?? "")}"></label>
      <label class="f">${esc(t("outFuel"))} (0–8)<input name="out_fuel" type="number" min="0" max="8" value="${esc(first.fuel_level ?? "")}"></label>
      <label class="f">${esc(t("kmPerDay"))}<input name="km_per_day" type="number" min="0" value="${esc(first.km_per_day ?? DEFAULT_KM_PER_DAY)}"></label>
      <label class="f">${esc(t("extraKmRate"))}<input name="extra_km_rate" type="number" min="0" step="0.01" value="${esc(first.extra_km_rate ?? DEFAULT_EXTRA_KM_RATE)}"></label>
    </div>
    <label class="f">${esc(t("outDamages"))}<input name="out_damages" value="${esc(damagesToText(first.damages))}"></label>
    <label class="f">${esc(t("notes"))}<textarea name="notes" maxlength="2000"></textarea></label>
    <div class="summary" id="rentalSum"></div>
    <p class="err hidden" id="rentalErr"></p>
    <button class="btn block" type="submit" ${free.length ? "" : "disabled"}>${esc(t("save"))}</button>
  </form>`);
  updateRentalSummary();
}

function updateRentalSummary() {
  const f = $("#rentalForm"); if (!f) return;
  const s = f.start_date.value, d = f.due_date.value, rate = num(f.daily_rate.value);
  $("#newCust").classList.toggle("hidden", !!f.customer_id.value);
  const cpWarn = f.car_id.value && !hasValidCP(f.car_id.value) ? `<div class="ln" style="color:var(--bad)"><b>⚠️ ${esc(t("noCP"))}</b></div>` : "";
  f.c_name.required = !f.customer_id.value;
  if (!s || !d || d <= s) { $("#rentalSum").innerHTML = cpWarn + `<span class="info">${esc(t("dateOrder"))}</span>`; return; }
  const days = rentDays(s, d);
  $("#rentalSum").innerHTML = cpWarn + `
    <div class="ln"><span>${days} ${esc(t("days"))} × ${money(rate)}</span><span>${money(days * rate)}</span></div>
    <div class="ln"><span>${esc(t("advancePaid"))}</span><span>− ${money(f.advance_paid.value)}</span></div>
    <div class="ln big"><span>${esc(t("balance"))}</span><span>${money(days * rate - num(f.advance_paid.value))}</span></div>`;
}

function fillFromCar() {
  const f = $("#rentalForm"); const c = carById(f.car_id.value); if (!c) return;
  f.daily_rate.value = c.daily_rate ?? ""; f.deposit.value = c.deposit ?? "";
  f.out_km.value = c.odometer_km ?? ""; f.out_fuel.value = c.fuel_level ?? "";
  f.km_per_day.value = c.km_per_day ?? DEFAULT_KM_PER_DAY; f.extra_km_rate.value = c.extra_km_rate ?? DEFAULT_EXTRA_KM_RATE;
  f.out_damages.value = damagesToText(c.damages);
  updateRentalSummary();
}

async function saveRental(form) {
  const fd = new FormData(form); const err = $("#rentalErr");
  const s = fd.get("start_date"), d = fd.get("due_date");
  if (!s || !d || d <= s) { err.textContent = t("dateOrder"); err.classList.remove("hidden"); return false; }
  if (activeRentalFor(fd.get("car_id"))) { err.textContent = t("carBusy"); err.classList.remove("hidden"); return false; }
  let custId = fd.get("customer_id") || null; let cust;
  if (custId) cust = S.customers.find((c) => c.id === custId);
  else {
    const row = { ...custRow(fd), company_id: S.company.id };
    const { data, error } = await sb.from("customers").insert(row).select().single();
    if (error) throw error;
    cust = data; custId = data.id;
  }
  const row = {
    company_id: S.company.id, car_id: fd.get("car_id"), customer_id: custId,
    customer_name: cust.name, customer_phone: cust.phone, customer_id_number: cust.id_number, customer_license: cust.license_no,
    start_date: s, due_date: d, daily_rate: num(fd.get("daily_rate")), deposit: optNum(fd.get("deposit")),
    advance_paid: num(fd.get("advance_paid")), out_km: optNum(fd.get("out_km")), out_fuel: optNum(fd.get("out_fuel")),
    km_per_day: optNum(fd.get("km_per_day")), extra_km_rate: optNum(fd.get("extra_km_rate")),
    out_damages: textToDamages(fd.get("out_damages")), notes: fd.get("notes").trim() || null,
  };
  const { data, error } = await sb.from("rentals").insert(row).select().single();
  if (error) throw error;
  return data.id;
}

function rentalDetail(id) {
  const r = S.rentals.find((x) => x.id === id); if (!r) return;
  const car = carById(r.car_id) || { name: "—", plate: "" };
  const st = rentalState(r);
  const days = rentDays(r.start_date, r.returned_at || r.due_date);
  openSheet(`${t("contract")} #${r.contract_no ?? ""}`, `
    <div class="row" style="margin-bottom:10px">${statusBadge(st)}</div>
    <dl class="kv">
      <dt>${esc(t("car"))}</dt><dd>${esc(car.name)} <span dir="ltr">${esc(car.plate)}</span></dd>
      <dt>${esc(t("customer"))}</dt><dd>${esc(r.customer_name)}</dd>
      <dt>${esc(t("phone"))}</dt><dd dir="ltr">${esc(r.customer_phone || "—")}</dd>
      <dt>${esc(t("idNumber"))}</dt><dd>${esc(r.customer_id_number || "—")}</dd>
      <dt>${esc(t("license"))}</dt><dd>${esc(r.customer_license || "—")}</dd>
      <dt>${esc(t("startDate"))}</dt><dd>${fmtDate(r.start_date)}</dd>
      <dt>${esc(t("dueDate"))}</dt><dd>${fmtDate(r.due_date)}</dd>
      ${r.returned_at ? `<dt>${esc(t("returnedAt"))}</dt><dd>${fmtDate(r.returned_at)}</dd>` : ""}
      <dt>${esc(t("dailyRate"))}</dt><dd>${money(r.daily_rate)} × ${days} ${esc(t("days"))}</dd>
      <dt>${esc(t("deposit"))}</dt><dd>${r.deposit !== null ? money(r.deposit) : "—"}</dd>
      <dt>${esc(t("advancePaid"))}</dt><dd>${money(r.advance_paid)}</dd>
      <dt>${esc(t("outKm"))}</dt><dd>${esc(r.out_km ?? "—")}</dd>
      <dt>${esc(t("outFuel"))}</dt><dd>${fuelBar(r.out_fuel)}</dd>
      ${r.returned_at ? `
      <dt>${esc(t("inKm"))}</dt><dd>${esc(r.in_km ?? "—")}</dd>
      <dt>${esc(t("inFuel"))}</dt><dd>${fuelBar(r.in_fuel)}</dd>
      <dt>${esc(t("extraKm"))}</dt><dd>${money(r.extra_km_charge)}</dd>
      <dt>${esc(t("extraCharges"))}</dt><dd>${money(r.extra_charges)}</dd>
      <dt>${esc(t("depositDeduction"))}</dt><dd>${money(r.deposit_deduction)}</dd>
      <dt><b>${esc(t("total"))}</b></dt><dd><b>${money(r.total)}</b></dd>
      <dt>${esc(t("balance"))}</dt><dd>${money(num(r.total) - num(r.advance_paid) - num(r.deposit_deduction))}</dd>` : `
      <dt>${esc(t("expected"))}</dt><dd><b>${money(expectedTotal(r))}</b></dd>`}
      <dt>${esc(t("notes"))}</dt><dd>${esc(r.notes || "—")}</dd>
    </dl>
    <div class="summary" style="margin-bottom:12px">
      <div class="ln"><b>✍️ ${esc(t("signedContract"))}</b>
        ${r.signed_contract_path ? `<span class="badge b-ok">${esc(t("uploaded"))} ${fmtDate(String(r.signed_uploaded_at || "").slice(0, 10))}</span>` : `<span class="badge b-warn">${esc(t("unsigned"))}</span>`}</div>
      <p class="info" style="margin:6px 0 10px">${esc(t(r.signed_contract_path ? "signedHint2" : "signedHint"))}</p>
      <div class="row">
        <button class="btn sm" data-act="pdf" data-id="${esc(r.id)}">📄 ${esc(t("downloadPdf"))}</button>
        <button class="btn sm sec" data-act="print" data-id="${esc(r.id)}">🖨 ${esc(t("printContract"))}</button>
        ${r.signed_contract_path ? `<button class="btn sm sec" data-act="viewSigned" data-id="${esc(r.id)}">👁 ${esc(t("viewSigned"))}</button>` : ""}
        ${canWrite() ? `<label class="btn sm ${r.signed_contract_path ? "sec" : ""}" style="display:inline-flex;align-items:center">⬆️ ${esc(t(r.signed_contract_path ? "replaceSigned" : "uploadSigned"))}
          <input type="file" accept="application/pdf,image/*" data-upload="${esc(r.id)}" style="display:none"></label>` : ""}
      </div>
      <p class="info hidden" id="upMsg" style="margin-top:8px"></p>
    </div>
    <div class="row">
      ${!r.returned_at && canWrite() ? `<button class="btn" data-act="returnForm" data-id="${esc(r.id)}">${esc(t("returnCar"))}</button>
        <button class="btn sec" data-act="rentalEdit" data-id="${esc(r.id)}">✏️ ${esc(t("edit"))}</button>` : ""}
      ${isOwner() ? `<button class="btn bad" data-act="del" data-table="rentals" data-id="${esc(r.id)}">${esc(t("delete"))}</button>` : ""}
    </div>`);
}

function rentalEditForm(id) {
  const r = S.rentals.find((x) => x.id === id); if (!r || r.returned_at) return;
  const car = carById(r.car_id) || { name: "—", plate: "" };
  const v = (x) => esc(x ?? "");
  openSheet(`${t("edit")} — ${t("contract")} #${r.contract_no ?? ""}`, `
  <form class="form" id="rentalEditForm" data-id="${esc(id)}">
    <div class="summary"><b>${esc(car.name)}</b> <span dir="ltr">${esc(car.plate)}</span></div>
    ${r.signed_contract_path ? `<p class="banner" style="margin:0">${esc(t("editSignedWarn"))}</p>` : ""}
    <label class="f">${esc(t("customerName"))} *<input name="customer_name" required maxlength="120" value="${v(r.customer_name)}"></label>
    <div class="grid2">
      <label class="f">${esc(t("phone"))}<input name="customer_phone" type="tel" maxlength="40" dir="ltr" value="${v(r.customer_phone)}"></label>
      <label class="f">${esc(t("idNumber"))}<input name="customer_id_number" maxlength="60" value="${v(r.customer_id_number)}"></label>
      <label class="f">${esc(t("license"))}<input name="customer_license" maxlength="60" value="${v(r.customer_license)}"></label>
      <label class="f">${esc(t("startDate"))} *<input name="start_date" type="date" required value="${v(r.start_date)}"></label>
      <label class="f">${esc(t("dueDate"))} *<input name="due_date" type="date" required value="${v(r.due_date)}"></label>
      <label class="f">${esc(t("dailyRate"))} *<input name="daily_rate" type="number" min="0" step="0.01" required value="${v(r.daily_rate)}"></label>
      <label class="f">${esc(t("deposit"))}<input name="deposit" type="number" min="0" step="0.01" value="${v(r.deposit)}"></label>
      <label class="f">${esc(t("advancePaid"))}<input name="advance_paid" type="number" min="0" step="0.01" value="${v(r.advance_paid)}"></label>
      <label class="f">${esc(t("outKm"))}<input name="out_km" type="number" min="0" value="${v(r.out_km)}"></label>
      <label class="f">${esc(t("outFuel"))} (0–8)<input name="out_fuel" type="number" min="0" max="8" value="${v(r.out_fuel)}"></label>
      <label class="f">${esc(t("kmPerDay"))}<input name="km_per_day" type="number" min="0" value="${v(r.km_per_day)}"></label>
      <label class="f">${esc(t("extraKmRate"))}<input name="extra_km_rate" type="number" min="0" step="0.01" value="${v(r.extra_km_rate)}"></label>
    </div>
    <label class="f">${esc(t("outDamages"))}<input name="out_damages" value="${v(damagesToText(r.out_damages))}"></label>
    <label class="f">${esc(t("notes"))}<textarea name="notes" maxlength="2000">${v(r.notes)}</textarea></label>
    <p class="err hidden" id="editErr"></p>
    <button class="btn block" type="submit">${esc(t("save"))}</button>
  </form>`);
}
async function saveRentalEdit(form) {
  const fd = new FormData(form); const err = $("#editErr"); err.classList.add("hidden");
  const s0 = fd.get("start_date"), d0 = fd.get("due_date");
  if (!s0 || !d0 || d0 <= s0) { err.textContent = t("dateOrder"); err.classList.remove("hidden"); return false; }
  const { error } = await sb.from("rentals").update({
    customer_name: fd.get("customer_name").trim(), customer_phone: fd.get("customer_phone").trim() || null,
    customer_id_number: fd.get("customer_id_number").trim() || null, customer_license: fd.get("customer_license").trim() || null,
    start_date: s0, due_date: d0, daily_rate: num(fd.get("daily_rate")), deposit: optNum(fd.get("deposit")),
    advance_paid: num(fd.get("advance_paid")), out_km: optNum(fd.get("out_km")), out_fuel: optNum(fd.get("out_fuel")),
    km_per_day: optNum(fd.get("km_per_day")), extra_km_rate: optNum(fd.get("extra_km_rate")),
    out_damages: textToDamages(fd.get("out_damages")), notes: fd.get("notes").trim() || null,
  }).eq("id", form.dataset.id);
  if (error) throw error;
  return form.dataset.id;
}

function returnForm(id) {
  const r = S.rentals.find((x) => x.id === id); if (!r) return;
  openSheet(t("returnCar"), `
  <form class="form" id="returnForm" data-id="${esc(id)}">
    <div class="grid2">
      <label class="f">${esc(t("returnedAt"))} *<input name="returned_at" type="date" required value="${today()}" min="${esc(r.start_date)}"></label>
      <label class="f">${esc(t("inKm"))}${r.out_km !== null ? " *" : ""}<input name="in_km" type="number" min="${esc(r.out_km ?? 0)}" ${r.out_km !== null ? "required" : ""} value="" inputmode="numeric"></label>
      <label class="f">${esc(t("inFuel"))} (0–8)<input name="in_fuel" type="number" min="0" max="8" value=""></label>
      <label class="f">${esc(t("extraCharges"))}<input name="extra_charges" type="number" min="0" step="0.01" value="0"></label>
      <label class="f">${esc(t("depositDeduction"))}<input name="deposit_deduction" type="number" min="0" step="0.01" value="0"></label>
    </div>
    <label class="f">${esc(t("inDamages"))}<input name="in_damages" value="${esc(damagesToText(r.out_damages))}"></label>
    <div class="summary" id="returnSum"></div>
    <p class="err hidden" id="returnErr"></p>
    <button class="btn block" type="submit">${esc(t("save"))}</button>
  </form>`);
  updateReturnSummary();
}
function readReturn(f) {
  return {
    returned_at: f.returned_at.value || today(), in_km: optNum(f.in_km.value), in_fuel: optNum(f.in_fuel.value),
    extra_charges: num(f.extra_charges.value), deposit_deduction: num(f.deposit_deduction.value),
  };
}
function updateReturnSummary() {
  const f = $("#returnForm"); if (!f) return;
  const r = S.rentals.find((x) => x.id === f.dataset.id); const v = readReturn(f); const c = calcReturn(r, v);
  const car = carById(r.car_id); const kmf = (n) => num(n).toLocaleString("en-US");
  let kmBlock = "";
  if (c.driven !== null) {
    const oil = oilStatus(car, v.in_km);
    kmBlock = `
    <div class="ln"><span>${esc(t("kmDriven"))} <span dir="ltr">(${kmf(r.out_km)} → ${kmf(v.in_km)})</span></span><b dir="ltr">${kmf(c.driven)} km</b></div>
    ${c.allowed !== null ? `<div class="ln"><span>${esc(t("kmAllowed"))} <span dir="ltr">(${c.days} × ${kmf(r.km_per_day)} km)</span></span><span dir="ltr">${kmf(c.allowed)} km</span></div>
    <div class="ln" style="color:${c.extraKm ? "var(--bad)" : "var(--ok)"}"><b>${c.extraKm ? `${esc(t("extraKm"))}: <span dir="ltr">${kmf(c.extraKm)} km × ${money(r.extra_km_rate)}</span>` : "✔ " + esc(t("noExtraKm"))}</b><b>${c.extraKm ? money(c.extraKmCharge) : ""}</b></div>` : ""}
    ${oil ? `<div class="ln" style="color:${oil.left <= 0 ? "var(--bad)" : "var(--warn)"}"><b>🛢️ ${oil.left <= 0 ? esc(t("oilDue")) + ` (${esc(t("oilOver"))} ${kmf(-oil.left)} km)` : esc(t("oilSoon")) + ` (${esc(t("oilLeft"))} ${kmf(oil.left)} km)`}</b></div>` : ""}
    <div style="border-top:1px solid var(--line);margin:6px 0"></div>`;
  } else if (r.out_km !== null) {
    kmBlock = `<div class="ln info"><span>${esc(t("enterInKm"))}</span></div><div style="border-top:1px solid var(--line);margin:6px 0"></div>`;
  }
  $("#returnSum").innerHTML = kmBlock + `
    <div class="ln"><span>${c.days} ${esc(t("days"))} × ${money(r.daily_rate)}</span><span>${money(c.base)}</span></div>
    ${c.extraKm ? `<div class="ln"><span>${esc(t("extraKm"))}: ${c.extraKm} km</span><span>${money(c.extraKmCharge)}</span></div>` : ""}
    ${v.extra_charges ? `<div class="ln"><span>${esc(t("extraCharges"))}</span><span>${money(v.extra_charges)}</span></div>` : ""}
    <div class="ln big"><span>${esc(t("total"))}</span><span>${money(c.total)}</span></div>
    <div class="ln"><span>${esc(t("advancePaid"))}</span><span>− ${money(r.advance_paid)}</span></div>
    ${v.deposit_deduction ? `<div class="ln"><span>${esc(t("depositDeduction"))}</span><span>− ${money(v.deposit_deduction)}</span></div>` : ""}
    <div class="ln big"><span>${esc(t("balance"))}</span><span>${money(c.balance)}</span></div>`;
}
async function saveReturn(form) {
  const r = S.rentals.find((x) => x.id === form.dataset.id); const v = readReturn(form); const c = calcReturn(r, v);
  const err = $("#returnErr"); err.classList.add("hidden");
  if (v.in_km !== null && r.out_km !== null && v.in_km < r.out_km) { err.textContent = t("inKmLow"); err.classList.remove("hidden"); return false; }
  const { error } = await sb.from("rentals").update({
    ...v, in_damages: textToDamages(form.in_damages.value), extra_km_charge: c.extraKmCharge, total: c.total,
  }).eq("id", r.id);
  if (error) throw error;
  return r.id;
}

function contractHTML(r) {
  const car = carById(r.car_id) || {}; const co = S.company;
  const days = rentDays(r.start_date, r.returned_at || r.due_date);
  const amount = r.returned_at ? num(r.total) : expectedTotal(r);
  const row = (a, b) => `<tr><th>${esc(t(a))}</th><td>${b}</td></tr>`;
  const ins = INS_KINDS.map((k) => { const i = latestIns(r.car_id, k); return i ? `<tr><th>${esc(insLabel(k))}</th><td>${fmtDate(i.start_date)} → ${fmtDate(i.end_date)}</td></tr>` : ""; }).join("");
  return `<div class="contract-doc" dir="${S.lang === "ar" ? "rtl" : "ltr"}" lang="${S.lang}">
    <div class="cd-head"><div><h1>${esc(co.name)}</h1><div>${esc(co.address || "")}${co.phone ? " · " + esc(co.phone) : ""}</div></div>
      <div class="cd-no">${esc(t("contract"))} <b>#${esc(r.contract_no ?? "")}</b><br>${esc(t("date"))}: ${fmtDate(String(r.created_at || today()).slice(0, 10))}</div></div>
    <h3>${esc(t("customer"))}</h3>
    <table>
      ${row("customerName", esc(r.customer_name))}
      ${row("phone", esc(r.customer_phone || ""))}
      ${row("idNumber", esc(r.customer_id_number || ""))}
      ${row("license", esc(r.customer_license || ""))}
    </table>
    <h3>${esc(t("car"))}</h3>
    <table>
      ${row("car", esc(car.name || "") + " — " + esc(car.plate || "") + (car.color ? " — " + esc(car.color) : ""))}
      ${row("outKm", esc(r.out_km ?? "—"))}
      ${row("outFuel", r.out_fuel !== null && r.out_fuel !== undefined ? esc(r.out_fuel) + "/8" : "—")}
      ${row("outDamages", esc(damagesToText(r.out_damages) || "—"))}
      ${ins}
    </table>
    <h3>${esc(t("rentalDetails"))}</h3>
    <table>
      ${row("startDate", fmtDate(r.start_date))}
      ${row("dueDate", fmtDate(r.due_date))}
      ${r.returned_at ? row("returnedAt", fmtDate(r.returned_at)) : ""}
      ${row("dailyRate", money(r.daily_rate) + " × " + days + " " + esc(t("days")))}
      ${row("kmPerDay", esc(r.km_per_day ?? "—"))}
      ${row("extraKmRate", r.extra_km_rate !== null && r.extra_km_rate !== undefined ? money(r.extra_km_rate) : "—")}
      ${row("deposit", r.deposit !== null && r.deposit !== undefined ? money(r.deposit) : "—")}
      ${row("advancePaid", money(r.advance_paid))}
      ${r.returned_at ? row("inKm", esc(r.in_km ?? "—")) + row("inFuel", r.in_fuel !== null ? esc(r.in_fuel) + "/8" : "—") + row("extraKm", money(r.extra_km_charge)) + row("extraCharges", money(r.extra_charges)) + row("depositDeduction", money(r.deposit_deduction)) : ""}
      ${row(r.returned_at ? "total" : "expected", "<b>" + money(amount) + "</b>")}
    </table>
    ${co.contract_terms ? `<h3>${esc(t("termsTitle"))}</h3><div class="terms">${esc(co.contract_terms)}</div>` : ""}
    <p class="cd-agree">${esc(t("agreeLine"))}</p>
    <div class="sig"><div>${esc(t("customer"))} — ${esc(t("signature"))}<br><br>${esc(r.customer_name)}</div><div>${esc(t("company"))} — ${esc(t("signature"))}<br><br>${esc(co.name)}</div></div>
  </div>`;
}

function printContract(id) {
  const r = S.rentals.find((x) => x.id === id); if (!r) return;
  $("#printArea").innerHTML = contractHTML(r);
  try { window.print(); } catch { /* not allowed in some frames */ }
}

let pdfLib;
function loadPdfLib() {
  if (window.html2pdf) return Promise.resolve();
  if (!pdfLib) pdfLib = new Promise((res, rej) => {
    const sc = document.createElement("script"); sc.src = "vendor/html2pdf.bundle.min.js";
    sc.onload = res; sc.onerror = () => { pdfLib = null; rej(new Error(t("error"))); }; document.head.appendChild(sc);
  });
  return pdfLib;
}
async function downloadPdf(id, btn) {
  const r = S.rentals.find((x) => x.id === id); if (!r) return;
  const old = btn ? btn.textContent : ""; if (btn) { btn.disabled = true; btn.textContent = "…"; }
  const holder = document.createElement("div"); holder.className = "pdf-holder"; holder.innerHTML = contractHTML(r);
  document.body.appendChild(holder);
  try {
    await loadPdfLib();
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    await window.html2pdf().set({
      margin: [10, 10, 12, 10], filename: `contract-${r.contract_no ?? r.id}.pdf`,
      image: { type: "jpeg", quality: 0.95 }, html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff" },
      jsPDF: { unit: "mm", format: "a4", orientation: "portrait" }, pagebreak: { mode: ["css", "legacy"], avoid: ["tr", ".sig", "h3"] },
    }).from(holder.firstElementChild).save();
  } finally {
    holder.remove(); if (btn) { btn.disabled = false; btn.textContent = old; }
  }
}

async function uploadSigned(rentalId, file) {
  const msg = $("#upMsg");
  const show = (m, bad) => { if (msg) { msg.textContent = m; msg.classList.remove("hidden"); msg.style.color = bad ? "var(--bad)" : ""; } };
  if (!file) return;
  if (file.size > 15 * 1024 * 1024) { show(t("fileTooBig"), true); return; }
  const ext = (file.name.split(".").pop() || (file.type === "application/pdf" ? "pdf" : "jpg")).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "bin";
  const path = `${S.company.id}/${rentalId}/signed-${Date.now()}.${ext}`;
  show(t("uploading"));
  const up = await sb.storage.from("contracts").upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (up.error) { show(up.error.message, true); return; }
  const { error } = await sb.from("rentals").update({ signed_contract_path: path, signed_uploaded_at: new Date().toISOString() }).eq("id", rentalId);
  if (error) { show(error.message, true); return; }
  toast(t("saved")); await reload(); rentalDetail(rentalId);
}

async function viewSigned(id) {
  const r = S.rentals.find((x) => x.id === id); if (!r || !r.signed_contract_path) return;
  const w = window.open("", "_blank");
  const { data, error } = await sb.storage.from("contracts").createSignedUrl(r.signed_contract_path, 600);
  if (error) { if (w) w.close(); throw error; }
  if (w) w.location.href = data.signedUrl; else location.href = data.signedUrl;
}

// ---------------------------------------------------------------- insurance
function insItem(i) {
  const car = carById(i.car_id) || { name: "—", plate: "" };
  const left = diffDays(today(), i.end_date);
  const b = left < 0 ? `<span class="badge b-bad">${esc(t("expired"))}</span>`
    : left <= INS_WARN_DAYS ? `<span class="badge b-warn">${left === 0 ? esc(t("expiresToday")) : esc(t("expiresIn")) + " " + left + " " + esc(t("days"))}</span>`
    : `<span class="badge b-ok">${fmtDate(i.end_date)}</span>`;
  return `<div class="item" data-act="insForm" data-id="${esc(i.id)}">
    <div style="font-size:26px">🛡️</div>
    <div class="main"><div class="t">${esc(car.name)} <span class="s" dir="ltr">${esc(car.plate)}</span></div>
      <div class="s">${esc(insLabel(i.kind))}${i.insurer ? " · " + esc(i.insurer) : ""} · ${fmtDate(i.start_date)} ${S.lang === "ar" ? "←" : "→"} ${fmtDate(i.end_date)}</div></div>
    <div class="side">${b}</div>
  </div>`;
}
function insForm(id, carId) {
  const i = id ? S.insurances.find((x) => x.id === id) : { car_id: carId, kind: "CP", start_date: today(), end_date: addDays(today(), 365) };
  const ro = !(isOwner() && canWrite());
  openSheet(t("insurance"), `
  <form class="form" id="insForm" data-id="${esc(id || "")}">
    <fieldset style="border:0;padding:0;margin:0" class="form" ${ro ? "disabled" : ""}>
    <label class="f">${esc(t("car"))} *<select name="car_id" required>${S.cars.map((c) => `<option value="${esc(c.id)}" ${c.id === i.car_id ? "selected" : ""}>${esc(c.name)} — ${esc(c.plate)}</option>`).join("")}</select></label>
    <div class="grid2">
      <label class="f">${esc(t("kind"))}<select name="kind">${INS_KINDS.map((k) => `<option value="${k}" ${i.kind === k ? "selected" : ""}>${esc(insLabel(k))}</option>`).join("")}</select></label>
      <label class="f">${esc(t("insurer"))}<input name="insurer" maxlength="120" value="${esc(i.insurer || "")}"></label>
      <label class="f">${esc(t("startDate"))} *<input name="start_date" type="date" required value="${esc(i.start_date || "")}"></label>
      <label class="f">${esc(t("endDate"))} *<input name="end_date" type="date" required value="${esc(i.end_date || "")}"></label>
      <label class="f">${esc(t("policyNo"))}<input name="policy_no" maxlength="60" value="${esc(i.policy_no || "")}"></label>
      <label class="f">${esc(t("cost"))}<input name="cost" type="number" min="0" step="0.01" value="${esc(i.cost ?? "")}"></label>
    </div>
    <label class="f">${esc(t("notes"))}<textarea name="notes" maxlength="1000">${esc(i.notes || "")}</textarea></label>
    </fieldset>
    ${ro ? `<p class="info">${esc(t("ownerOnly"))}</p>` : `<button class="btn block" type="submit">${esc(t("save"))}</button>`}
    ${id && isOwner() ? `<button class="btn bad block" type="button" data-act="del" data-table="car_insurances" data-id="${esc(id)}">${esc(t("delete"))}</button>` : ""}
  </form>`);
}
async function saveIns(form) {
  const fd = new FormData(form); const id = form.dataset.id;
  const row = {
    car_id: fd.get("car_id"), kind: fd.get("kind"), insurer: fd.get("insurer").trim() || null,
    start_date: fd.get("start_date"), end_date: fd.get("end_date"), policy_no: fd.get("policy_no").trim() || null,
    cost: optNum(fd.get("cost")), notes: fd.get("notes").trim() || null,
  };
  const q = id ? sb.from("car_insurances").update(row).eq("id", id) : sb.from("car_insurances").insert({ ...row, company_id: S.company.id });
  const { error } = await q; if (error) throw error;
}

// ---------------------------------------------------------------- more: insurance, settings, team
function viewMore() {
  const c = S.company; const ro = !(isOwner());
  const inviteBase = location.origin + location.pathname;
  return `
  <h2>${esc(t("insurance"))} ${isOwner() && canWrite() && S.cars.length ? `<button class="btn sm" data-act="insForm">＋ ${esc(t("add"))}</button>` : ""}</h2>
  <div class="list">${S.insurances.map(insItem).join("") || `<div class="empty">${esc(t("nothing"))}</div>`}</div>

  <div class="section-title">${esc(t("companyInfo"))}</div>
  <form class="form item" style="display:flex;cursor:default" id="companyForm">
    <fieldset style="border:0;padding:0;margin:0;width:100%" class="form" ${ro ? "disabled" : ""}>
    <div class="grid2">
      <label class="f">${esc(t("companyName"))}<input name="name" required maxlength="120" value="${esc(c.name)}"></label>
      <label class="f">${esc(t("currency"))}<input name="currency" required maxlength="6" value="${esc(c.currency)}"></label>
      <label class="f">${esc(t("phone"))}<input name="phone" maxlength="40" dir="ltr" value="${esc(c.phone || "")}"></label>
      <label class="f">${esc(t("language"))}<select name="locale"><option value="ar" ${c.locale === "ar" ? "selected" : ""}>العربية</option><option value="en" ${c.locale === "en" ? "selected" : ""}>English</option></select></label>
    </div>
    <label class="f">${esc(t("address"))}<input name="address" maxlength="200" value="${esc(c.address || "")}"></label>
    <label class="f">${esc(t("contractTerms"))}<textarea name="contract_terms" maxlength="5000" rows="5">${esc(c.contract_terms || "")}</textarea></label>
    ${ro ? "" : `<button class="btn" type="submit">${esc(t("save"))}</button>`}
    </fieldset>
    <p class="info">${esc(t("plan"))}: <b>${esc(c.plan)}</b>${c.plan === "trial" ? ` · ${esc(t("trialEnds"))} ${fmtDate(c.trial_ends_at)}` : ""}</p>
  </form>

  <div class="section-title">${esc(t("team"))}</div>
  <div class="list">
    ${S.members.map((m) => `<div class="item" style="cursor:default">
      <div style="font-size:24px">${m.role === "owner" ? "👑" : "🧑‍💼"}</div>
      <div class="main"><div class="t">${esc(m.display_name || "—")}${m.user_id === S.session.user.id ? " (you)" : ""}</div><div class="s">${esc(t(m.role))}</div></div>
      ${isOwner() && m.user_id !== S.session.user.id ? `<button class="btn sm bad" data-act="delMember" data-id="${esc(m.user_id)}">${esc(t("remove"))}</button>` : ""}
    </div>`).join("")}
  </div>
  ${isOwner() ? `
    <div class="row" style="margin-top:10px"><button class="btn sec" data-act="invite">＋ ${esc(t("invite"))}</button></div>
    ${S.invites.length ? `<div class="section-title">${esc(t("pendingInvites"))}</div><div class="list">${S.invites.map((i) => `
      <div class="item" style="cursor:default;flex-wrap:wrap">
        <div class="main"><div class="s">${esc(t("inviteLink"))} · ${esc(t(i.role))} · ${fmtDate(i.expires_at)}</div>
        <input readonly dir="ltr" value="${esc(inviteBase + "?invite=" + i.token)}" style="font-size:13px"></div>
        <div class="row"><button class="btn sm" data-act="copy" data-v="${esc(inviteBase + "?invite=" + i.token)}">${esc(t("copy"))}</button>
        <button class="btn sm bad" data-act="del" data-table="invitations" data-id="${esc(i.id)}">${esc(t("delete"))}</button></div>
      </div>`).join("")}</div>` : ""}` : ""}

  <div class="row" style="margin-top:22px">
    ${S.memberships.length > 1 ? `<select data-act="switchCo" style="width:auto">${S.memberships.map((m) => `<option value="${esc(m.company_id)}" ${m.company_id === c.id ? "selected" : ""}>${esc(m.companies.name)}</option>`).join("")}</select>` : ""}
    <button class="btn sec" data-act="newCompany">＋ ${esc(t("createCompany"))}</button>
    <button class="btn bad" data-act="logout">${esc(t("logout"))}</button>
  </div>
  <p class="info" style="margin-top:10px">${esc(S.session.user.email || "")}</p>`;
}

async function saveCompany(form) {
  const fd = new FormData(form);
  const { error } = await sb.from("companies").update({
    name: fd.get("name").trim(), currency: fd.get("currency").trim(), phone: fd.get("phone").trim() || null,
    locale: fd.get("locale"), address: fd.get("address").trim() || null, contract_terms: fd.get("contract_terms").trim() || null,
  }).eq("id", S.company.id);
  if (error) throw error;
  await refreshCompany();
}

// ---------------------------------------------------------------- modal
function openSheet(title, body) {
  $("#modalRoot").innerHTML = `<div class="modal" data-act="closeBg"><div class="sheet" role="dialog" aria-modal="true">
    <div class="sheet-head"><h3>${esc(title)}</h3><button class="x" data-act="close" aria-label="${esc(t("close"))}">×</button></div>
    ${body}</div></div>`;
}
function closeSheet() { $("#modalRoot").innerHTML = ""; }

// ---------------------------------------------------------------- events
async function reload() { await loadCompanyData(); render(); }

document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-act]"); if (!el) return;
  const act = el.dataset.act;
  if (act === "closeBg" && e.target !== el) return;
  try {
    switch (act) {
      case "lang":
        S.lang = S.lang === "ar" ? "en" : "ar"; lsSet("er_lang", S.lang); applyLang();
        if (!S.session) renderAuth(); else if (!S.company) renderSetup(); else render();
        closeSheet(); break;
      case "authMode": S.authMode = S.authMode === "login" ? "signup" : "login"; S.authMsg = ""; renderAuth(); break;
      case "logout": closeSheet(); S.company = null; await sb.auth.signOut(); break;
      case "tab": S.view = el.dataset.v; render(); window.scrollTo(0, 0); break;
      case "close": case "closeBg": closeSheet(); break;
      case "car": carDetail(el.dataset.id); break;
      case "carForm": carForm(el.dataset.id); break;
      case "custForm": custForm(el.dataset.id); break;
      case "rental": rentalDetail(el.dataset.id); break;
      case "newRental": rentalForm(el.dataset.car); break;
      case "returnForm": returnForm(el.dataset.id); break;
      case "rentalEdit": rentalEditForm(el.dataset.id); break;
      case "print": printContract(el.dataset.id); break;
      case "pdf": await downloadPdf(el.dataset.id, el); break;
      case "viewSigned": await viewSigned(el.dataset.id); break;
      case "insAlerts": openSheet(t("insAlertTitle"), `<div class="list">${insAlerts().map(insItem).join("")}</div>`); break;
      case "insForm": insForm(el.dataset.id, el.dataset.car); break;
      case "rfilter": S.rentalFilter = el.dataset.v; render(); break;
      case "newCompany": S.company = null; closeSheet(); renderSetup(); break;
      case "copy":
        try { await navigator.clipboard.writeText(el.dataset.v); toast(t("copied")); }
        catch { el.closest(".item").querySelector("input").select(); }
        break;
      case "invite": {
        const { error } = await sb.from("invitations").insert({ company_id: S.company.id, role: "staff" });
        if (error) throw error; await reload(); break;
      }
      case "del": case "delMember": {
        if (!el.dataset.armed) {
          el.dataset.armed = "1"; const old = el.textContent; el.textContent = t("confirmDelete");
          setTimeout(() => { delete el.dataset.armed; el.textContent = old; }, 3500); return;
        }
        const q = act === "delMember"
          ? sb.from("memberships").delete().eq("company_id", S.company.id).eq("user_id", el.dataset.id)
          : sb.from(el.dataset.table).delete().eq("id", el.dataset.id);
        const { error } = await q; if (error) throw error;
        closeSheet(); toast(t("deleted")); await reload(); break;
      }
    }
  } catch (err) { fail(err); }
});

document.addEventListener("change", async (e) => {
  const el = e.target;
  if (el.dataset.upload) { try { await uploadSigned(el.dataset.upload, el.files[0]); } catch (err) { fail(err); } el.value = ""; return; }
  if (el.dataset.act === "switchCo") { try { await selectCompany(el.value); render(); } catch (err) { fail(err); } return; }
  if (el.form && el.form.id === "rentalForm") { if (el.name === "car_id") fillFromCar(); else updateRentalSummary(); }
  if (el.form && el.form.id === "returnForm") updateReturnSummary();
});

document.addEventListener("input", (e) => {
  const el = e.target;
  if (el.dataset.q) {
    S.q[el.dataset.q] = el.value; const pos = el.selectionStart; render();
    const again = document.querySelector(`[data-q="${el.dataset.q}"]`); again.focus(); try { again.setSelectionRange(pos, pos); } catch { /* ignore */ }
    return;
  }
  if (el.form && el.form.id === "rentalForm") updateRentalSummary();
  if (el.form && el.form.id === "returnForm") updateReturnSummary();
});

document.addEventListener("submit", async (e) => {
  const f = e.target; e.preventDefault();
  const btn = f.querySelector("button[type=submit]"); if (btn) btn.disabled = true;
  try {
    switch (f.id) {
      case "authForm": await submitAuth(f); return;
      case "createCoForm": {
        const fd = new FormData(f);
        const { data, error } = await sb.rpc("create_company", {
          p_name: fd.get("name").trim(), p_currency: fd.get("currency").trim(), p_locale: S.lang, p_display_name: fd.get("display").trim() || null,
        });
        if (error) throw error;
        await loadMemberships(); await selectCompany(data); S.view = "dashboard"; render(); toast(t("saved")); return;
      }
      case "joinForm": {
        const fd = new FormData(f); let token = fd.get("token").trim();
        const m = token.match(/invite=([a-f0-9]+)/i); if (m) token = m[1];
        const name = (S.session.user.user_metadata || {}).name || null;
        const { data, error } = await sb.rpc("accept_invitation", { p_token: token, p_display_name: name });
        if (error) throw error;
        await loadMemberships(); await selectCompany(data); S.view = "dashboard"; render(); toast(t("saved")); return;
      }
      case "carForm": if (!(await saveCar(f))) return; break;
      case "custForm": await saveCustomer(f); break;
      case "insForm": await saveIns(f); break;
      case "companyForm": await saveCompany(f); toast(t("saved")); render(); return;
      case "rentalForm": {
        const id = await saveRental(f); if (!id) return;
        closeSheet(); toast(t("saved")); await reload(); rentalDetail(id); return;
      }
      case "rentalEditForm": {
        const id = await saveRentalEdit(f); if (!id) return;
        closeSheet(); toast(t("saved")); await reload(); rentalDetail(id); return;
      }
      case "returnForm": {
        const id = await saveReturn(f); if (!id) return; closeSheet(); toast(t("saved")); await reload(); rentalDetail(id); return;
      }
      default: return;
    }
    closeSheet(); toast(t("saved")); await reload();
  } catch (err) { fail(err); }
  finally { if (btn && btn.isConnected) btn.disabled = false; }
});

window.addEventListener("offline", () => toast(t("offline")));

boot();
})();
