// Easy Rental — core: state, helpers, permissions, data loading, router, UI primitives.
(() => {
"use strict";
const ER = (window.ER = window.ER || {});
const cfg = window.EASY_RENTAL_CONFIG;
// Inside the Android app the sign-in session is kept in Android Keystore-encrypted storage instead of the WebView's
// localStorage (a session saved by an earlier version is moved there once). The website keeps localStorage.
const secureSessionStore = (() => {
  const C = window.Capacitor;
  if (!(C && C.isNativePlatform && C.isNativePlatform() && C.registerPlugin)) return null;
  const SS = C.registerPlugin("SecureStorage"), key = (k) => "er_session_" + k;
  const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, del: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } } };
  return {
    getItem: async (k) => {
      try {
        const { data } = await SS.internalGetItem({ prefixedKey: key(k), sync: false });
        if (data !== null && data !== undefined) return data;
        const legacy = ls.get(k);
        if (legacy) { await SS.internalSetItem({ prefixedKey: key(k), data: legacy, sync: false }); ls.del(k); }
        return legacy;
      } catch (e) { console.warn("secure storage unavailable", e); return ls.get(k); }
    },
    setItem: async (k, v) => { try { await SS.internalSetItem({ prefixedKey: key(k), data: v, sync: false }); ls.del(k); } catch (e) { console.warn("secure storage unavailable", e); try { localStorage.setItem(k, v); } catch { /* ignore */ } } },
    removeItem: async (k) => { ls.del(k); try { await SS.internalRemoveItem({ prefixedKey: key(k), sync: false }); } catch { /* ignore */ } },
  };
})();
const sb = (ER.sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, secureSessionStore ? { auth: { storage: secureSessionStore, persistSession: true } } : undefined));
ER.secureSession = !!secureSessionStore; ER._sessionStore = secureSessionStore; // (exposed for tests)

// ---------------------------------------------------------------- state
function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { if (v === null || v === undefined) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage unavailable */ } }
const S = (ER.S = {
  lang: lsGet("er_lang") || "ar",
  session: null, user: null,
  memberships: [], company: null, membership: null, role: null, perms: new Set(), plan: null, isPlatformAdmin: false,
  branches: [], branchFilter: lsGet("er_branch") || "",
  cars: [], customers: [], open: [], insurances: [], categories: [], schedules: [], members: [], invites: [],
  notifications: [], reads: new Set(), prefs: null,
  route: { name: "dashboard", id: null, sub: null, query: {} },
  tables: {}, cache: {}, authMode: "login", authMsg: "", navOpen: false,
});
ER.lsGet = lsGet; ER.lsSet = lsSet;

// ---------------------------------------------------------------- helpers
const $ = (ER.$ = (sel, root = document) => root.querySelector(sel));
ER.$$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (ER.esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
const num = (ER.num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; });
// PostgREST filter value inside or()/and(): wrap in double quotes (",", ".", ":", "(", ")" are reserved), escape \ and "
ER.pgq = (v) => `"${String(v ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
ER.optNum = (v) => (v === "" || v === null || v === undefined ? null : Number(v));
ER.optStr = (v) => { const s = String(v ?? "").trim(); return s || null; };
const t = (ER.t = (k, vars) => {
  let s = (window.I18N[S.lang] && window.I18N[S.lang][k]) ?? window.I18N.en[k] ?? k;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, x) => (vars[x] !== undefined ? vars[x] : m));
  return s;
});
ER.tt = (k, vars) => esc(t(k, vars));
ER.has = (k) => k in window.I18N.en;

// ---------------------------------------------------------------- platform: website or Android app (Capacitor)
// Website behaviour is the default; js/native.js replaces these hooks when running inside the Android app.
ER.isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
// address of the web app for links that leave this device (invites, booking page, QR codes, e-mail sign-in links)
ER.appUrl = () => (ER.isNative() ? cfg.webUrl : location.origin + location.pathname);
ER.openExternal = (url) => { window.open(url, "_blank", "noopener"); };
ER.print = () => window.print();
// built-in subscription plans have professional names in both languages; any other plan keeps its stored name
ER.planName = (p, id) => { const k = "plan_" + ((p && p.id) || id); return ER.has(k) ? t(k) : (p && p.name) || id || ""; };

// ---------------------------------------------------------------- language
// Supported languages. Each user's choice is saved on their account (auth user metadata, no table needed) so it follows them to every device;
// the device remembers the last choice for the sign-in screen. Documents (contracts, receipts, invoices, reports) have their own language.
ER.LANGS = ["ar", "en"];
ER.normLang = (l) => (ER.LANGS.includes(l) ? l : null);
const NATIVE = { ar: "العربية", en: "English" };
ER.langNative = (l) => NATIVE[l] || l; // a language's own name (language pickers)
ER.langName = (l) => t("lang_" + l); // a language's name in the current UI language (labels, tables)
ER.langOptions = () => ER.LANGS.map((l) => [l, NATIVE[l]]);
ER.langSelect = (name, value, attrs = "") => `<select name="${esc(name)}" ${attrs}>${ER.langOptions().map(([v, l]) => `<option value="${v}" lang="${v}" ${v === value ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
ER.dir = (l = S.lang) => (l === "ar" ? "rtl" : "ltr");
ER.applyLang = () => { document.documentElement.lang = S.lang; document.documentElement.dir = ER.dir(); document.title = t("appName"); if (ER.netBanner) ER.netBanner(); };
// switch the interface language; persist: "device" (sign-in screen) or "account" (signed in: device + user profile)
ER.setLang = async (lang, persist = "account") => {
  lang = ER.normLang(lang); if (!lang) return;
  if (lang !== S.lang) { const tst = $("#toast"); if (tst) tst.classList.add("hidden"); } // a message in the previous language would linger
  S.lang = lang; lsSet("er_lang", lang); ER.applyLang();
  if (persist !== "account" || !S.user) return;
  if ((S.user.user_metadata || {}).lang === lang) return;
  S.user.user_metadata = { ...(S.user.user_metadata || {}), lang };
  // saving the preference must never interrupt the app (offline, expired session): the device keeps the choice either way
  try { const { error } = await sb.auth.updateUser({ data: { lang } }); if (error) console.warn("language preference not saved", error); }
  catch (e) { console.warn("language preference not saved", e); }
};
// document language picker shown above a document (receipt, invoice, inspection report, export); each button re-runs `act` with data-lang
ER.docLang = (el, fallback) => ER.normLang(el && el.dataset && el.dataset.lang) || ER.normLang(fallback) || S.lang;
ER.docLangBar = (act, data, current) => `<div class="row gap-s doc-lang" role="group" aria-label="${ER.tt("documentLanguage")}"><span class="muted small">${ER.tt("documentLanguage")}</span>${ER.LANGS.map((l) =>
  `<button type="button" class="chip ${l === current ? "on" : ""}" aria-pressed="${l === current}" data-act="${esc(act)}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(" ")} data-lang="${l}" lang="${l}">${esc(NATIVE[l])}</button>`).join("")}</div>`;
// run fn with another language active (synchronous only): builds a document in its own language without touching the UI
ER.inLang = (lang, fn) => {
  const prev = S.lang; S.lang = ER.normLang(lang) || prev;
  try { return fn(); } finally { S.lang = prev; }
};
// Numbers and money use Latin digits with "1,234.50" separators in both languages (the convention on Lebanese business
// documents; Arabic-locale separators "1.234,5" would be misread). Month and weekday names follow the interface language.
const NUM_FMT = {};
ER.intlLocale = (l = S.lang) => (l === "ar" ? "ar-LB-u-nu-latn" : "en-GB");
ER.uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 0x3) | 0x8).toString(16); }));

const settings = (ER.settings = () => (S.company && S.company.settings) || {});
ER.baseCur = () => settings().base_currency || "USD";
ER.curSymbol = () => (S.company && S.company.currency) || "$";
// exchange rates: units of currency per 1 base unit
ER.rates = () => ({ [ER.baseCur()]: 1, ...(settings().exchange_rates || {}) });
ER.currencies = () => Object.keys(ER.rates());

function fmtNum(n, max = 2) {
  const f = NUM_FMT[max] || (NUM_FMT[max] = new Intl.NumberFormat("en-US", { maximumFractionDigits: max }));
  return f.format(Math.round(num(n) * 100) / 100);
}
ER.fmtNum = fmtNum;
ER.money = (n, cur) => `<span class="money" dir="ltr">${esc(cur && cur !== ER.baseCur() ? cur : ER.curSymbol())} ${fmtNum(n)}</span>`;
ER.moneyText = (n, cur) => `${cur && cur !== ER.baseCur() ? cur : ER.curSymbol()} ${fmtNum(n)}`;

// All dates/times are shown and entered in the company's time zone (default Asia/Beirut), not the browser's,
// so every user sees the same office times and day boundaries match the server's reports.
ER.tz = () => (S.company && S.company.timezone) || "Asia/Beirut";
const zp = (iso) => ER.calc.zonedParts(iso, ER.tz());
ER.today = () => zp(new Date()).date;
ER.addDays = ER.calc.isoAddDays;
ER.diffDays = (a, b) => Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 86400000);
ER.localDate = (iso) => (iso ? zp(iso).date : null);
ER.fmtDate = (iso) => { if (!iso) return "—"; const s = String(iso); const d = s.length > 10 ? ER.localDate(s) : s; const [y, m, dd] = d.split("-"); return `${dd}/${m}/${y}`; };
ER.fmtTime = (iso) => (iso ? zp(iso).time : "");
ER.fmtDateTime = (iso) => (iso ? `${ER.fmtDate(iso)} <span dir="ltr">${ER.fmtTime(iso)}</span>` : "—");
ER.fmtDateTimeText = (iso) => (iso ? `${ER.fmtDate(iso)} ${ER.fmtTime(iso)}` : "—");
// <input type=datetime-local> value <-> ISO instant, in the company time zone
ER.toLocalInput = (iso) => { if (!iso) return ""; const p = zp(iso); return `${p.date}T${p.time}`; };
ER.fromLocalInput = (v) => (v ? ER.calc.zonedToIso(v, ER.tz()) : null);
// start of a company-local day as ISO (for date-range queries)
ER.dayStart = (isoDate) => ER.calc.zonedToIso(isoDate + "T00:00", ER.tz());
ER.roundedNow = (addHours = 0) => { const t = Date.now(); const r = Math.ceil(t / 1800000) * 1800000 + addHours * 3600000; return new Date(r).toISOString(); };
ER.fuelBar = (level) => {
  if (level === null || level === undefined || level === "") return "—";
  let h = `<span class="fuel" title="${num(level)}/8" aria-label="${num(level)}/8">`;
  for (let i = 1; i <= 8; i++) h += `<i class="${i <= level ? "on" : ""}"></i>`;
  return h + "</span>";
};
ER.damagesToText = (arr) => (Array.isArray(arr) ? arr.map((x) => (typeof x === "string" ? x : x && [x.zone, x.type, x.note].filter(Boolean).join(" – "))).join(", ") : "");
ER.textToDamages = (s) => String(s || "").split(/[,،\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 60);
ER.debounce = (fn, ms = 250) => { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; };

// ---------------------------------------------------------------- permissions
ER.isOwner = () => S.role === "owner";
ER.can = (perm) => S.role === "owner" || S.perms.has(perm);
ER.canAny = (...perms) => perms.some(ER.can);
ER.companyActive = () => {
  const c = S.company; if (!c) return false;
  if (c.plan === "inactive") return false;
  if (c.plan === "trial" && new Date(c.trial_ends_at) <= new Date()) return false;
  if (c.subscription_ends_at && new Date(c.subscription_ends_at) <= new Date()) return false;
  return true;
};
ER.canWrite = (perm) => ER.companyActive() && (!perm || ER.can(perm));
ER.hasFeature = (f) => !!(S.plan && (S.plan.features || []).includes(f));

// ---------------------------------------------------------------- lookups
ER.carById = (id) => S.cars.find((c) => c.id === id);
ER.custById = (id) => S.customers.find((c) => c.id === id);
ER.branchById = (id) => S.branches.find((b) => b.id === id);
ER.memberName = (uid) => { const m = S.members.find((x) => x.user_id === uid); return m ? m.display_name || t("member") : "—"; };
ER.carName = (c) => (c ? c.name || [c.brand, c.model].filter(Boolean).join(" ") : "—");
ER.carLabel = (c) => (c ? `${esc(ER.carName(c))} <span class="muted plate" dir="ltr">${esc(c.plate)}</span>` : "—");
ER.catName = (cat) => (cat ? (S.lang === "ar" ? cat.name_ar : cat.name_en) : "—");
ER.inBranch = (row) => !S.branchFilter || !row.branch_id || row.branch_id === S.branchFilter;

// ---------------------------------------------------------------- status badges
const BADGE = {
  available: "ok", reserved: "info", rented: "pri", maintenance: "warn", out_of_service: "bad", sold: "mut",
  active: "pri", returned: "mut", cancelled: "mut", overdue: "bad",
  new: "info", accepted: "ok", rejected: "mut",
  ok: "ok", due: "warn", expired: "bad", expiring: "warn",
  low: "mut", normal: "info", high: "warn", critical: "bad",
};
ER.badge = (value, label) => `<span class="badge b-${BADGE[value] || "mut"}">${esc(label || t("st_" + value))}</span>`;
ER.rentalState = (r) => (r.status === "active" && new Date(r.return_due_at) < new Date() ? "overdue" : r.status);
ER.balance = (r) => Math.round((num(r.total ?? ER.expectedTotal(r)) - num(r.paid_total)) * 100) / 100;
ER.expectedTotal = (r) => ER.calc.rentalTotal({ rentalAmount: r.rental_amount ?? num(r.daily_rate) * Math.max(1, ER.diffDays(r.start_date, r.due_date)),
  discount: r.discount, charges: r.charges, extraKmCharge: r.extra_km_charge, lateFee: r.late_fee });

// ---------------------------------------------------------------- toast & errors
let toastTimer;
ER.toast = (msg, kind) => {
  const el = $("#toast"); if (!el) return;
  el.textContent = msg; el.className = "toast" + (kind ? " " + kind : "");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add("hidden"), 3200);
};
ER.errMsg = (e) => {
  if (!e) return t("error");
  const hint = e.hint || "", code = e.code || "", msg = e.message || String(e);
  if (hint === "booking_conflict" || /already booked/.test(msg)) return t("errConflict") + (msg.match(/#\d+/) ? " (" + msg.match(/#\d+/)[0] + ")" : "");
  if (hint.startsWith("plan_limit")) return t("errPlanLimit");
  if (hint === "vehicle_unavailable") return t("errVehicleUnavailable");
  if (hint === "plan_feature") return t("errPlanFeature");
  if (hint === "exceeds_deposit") return t("exceedsDeposit");
  if (hint === "exceeds_paid") return t("exceedsPaid");
  if (hint === "phone_required") return t("phoneRequiredForWa");
  if (hint === "invalid_phone") return t("invalidPhone");
  if (hint === "base_rate") return t("errBaseRate");
  if (hint === "rate_range") return t("errRateRange");
  if (hint === "settled_locked") return t("errSettledLocked");
  if (hint === "car_has_bookings") return t("carHasHistory");
  if (/rentals_return_after_pickup/.test(msg)) return t("errReturnBeforePickup");
  for (const [re, key] of SERVER_ERRORS) if (re.test(msg)) return t(key); // specific messages first
  if (code === "23505") return t("errDuplicate");
  if (code === "42501" || /row-level security|permission denied/.test(msg)) return t("errForbidden");
  if (/Failed to fetch|NetworkError|Load failed/.test(msg)) return t("offline");
  if (code === "23514") return t("errInvalid");
  // an unrecognised server message is English-only: keep it for the developer console, show a translated text
  if (S.lang !== "en" && /^[\x20-\x7e]+$/.test(msg) && (e.code || e.status || e.hint !== undefined)) { console.warn("untranslated server message:", msg); return t("error"); }
  return msg;
};
// stable messages raised by the database and by Supabase Auth -> translation keys
const SERVER_ERRORS = [
  [/subscription fields can only be changed/i, "errForbidden"], [/subscription inactive/i, "errInactive"], [/not authenticated|JWT expired|invalid JWT/i, "errSession"],
  [/invalid or expired invitation/i, "errInvitation"], [/car is currently rented/i, "errCarRented"], [/return time must be after pick-up/i, "dateOrder"],
  [/vehicle is in maintenance|vehicle is not available/i, "errVehicleUnavailable"], [/deposit movements must be linked/i, "errDepositNoRental"],
  [/payment already voided/i, "errAlreadyVoided"], [/payments cannot be modified/i, "errPaymentImmutable"], [/reason is required to void/i, "errVoidReason"],
  [/generated contract cannot be altered/i, "errContractLocked"], [/contract already signed/i, "errContractSigned"], [/feature not in plan/i, "errPlanFeature"],
  [/too many requests/i, "errRateLimited"], [/too many companies/i, "errTooManyCompanies"], [/name too long/i, "errNameTooLong"],
  [/booking is cancelled/i, "errBookingCancelled"], [/invalid schedule/i, "errInvalidSchedule"], [/no price for that billing cycle/i, "errNoPrice"],
  [/invoice not found|member not found|^not found$|booking not available/i, "notFound"], [/invoice is void/i, "errInvoiceVoid"], [/add your mobile number first/i, "phoneRequiredForWa"],
  [/exchange rate of the base currency must be 1/i, "errBaseRate"], [/exchange rate is far from/i, "errRateRange"],
  [/booking is returned and settled/i, "errSettledLocked"], [/vehicle has bookings/i, "carHasHistory"],
  [/^forbidden$|^permission denied$/i, "errForbidden"], [/invalid (dates|cycle|status|timestamp|token)|unknown (plan|feature|provider)/i, "errInvalid"],
  [/invalid contact details|invalid email/i, "invalidEmail"],
  [/Invalid login credentials/i, "errLogin"], [/Email not confirmed/i, "errEmailNotConfirmed"], [/User already registered|already been registered/i, "errUserExists"],
  [/Password should be|weak password/i, "passwordHint"], [/rate limit|too many/i, "errRateLimited"], [/New password should be different/i, "errSamePassword"],
];

// ---------------------------------------------------------------- form validation in the interface language
// (the browser's own messages follow the device language, not the app's)
ER.validityMessage = (el) => {
  const v = el.validity;
  if (v.valueMissing) return t(el.type === "checkbox" ? "valCheck" : el.tagName === "SELECT" || el.type === "radio" ? "valSelect" : el.type === "file" ? "valFile" : "valMissing");
  if (v.typeMismatch) return t(el.type === "email" ? "invalidEmail" : el.type === "url" ? "valUrl" : "errInvalid");
  if (v.badInput) return t(el.type === "number" ? "valNumber" : "errInvalid");
  if (v.rangeUnderflow) return t("valMin", { n: el.min });
  if (v.rangeOverflow) return t("valMax", { n: el.max });
  if (v.tooShort) return t("valMinLength", { n: el.minLength });
  if (v.tooLong) return t("valMaxLength", { n: el.maxLength });
  if (v.stepMismatch) return t("valStep");
  if (v.patternMismatch) return el.title || t("valPattern");
  return "";
};
const clearValidity = (form) => { if (form) for (const el of form.elements) if (el.setCustomValidity) el.setCustomValidity(""); };
document.addEventListener("invalid", (e) => { const el = e.target; if (!el.setCustomValidity) return; el.setCustomValidity(""); if (!el.validity.valid) el.setCustomValidity(ER.validityMessage(el)); }, true);
for (const ev of ["input", "change"]) document.addEventListener(ev, (e) => { if (e.target && e.target.setCustomValidity) e.target.setCustomValidity(""); }, true);
// before the browser validates a submit (click or Enter), drop messages left from an earlier attempt (values may have been changed by script)
document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("button[type=submit],input[type=submit],button:not([type])"); if (b && b.form) clearValidity(b.form); }, true);
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target && e.target.form) clearValidity(e.target.form); }, true);
// close an open dropdown menu (<details class="menu">) on outside click or Escape
document.addEventListener("click", (e) => { for (const d of document.querySelectorAll("details.menu[open]")) if (!d.contains(e.target)) d.open = false; });
document.addEventListener("keydown", (e) => { if (e.key !== "Escape") return; for (const d of document.querySelectorAll("details.menu[open]")) { d.open = false; const s = d.querySelector("summary"); if (s) s.focus(); } });
// user-input validation (plain Error without a server code) is not a crash: warn instead of error
ER.fail = (e) => { (e && e.constructor === Error && !e.code ? console.warn : console.error)(e); ER.toast(ER.errMsg(e), "bad"); };
ER.check = (res) => { if (res && res.error) throw res.error; return res ? res.data : null; };

// ---------------------------------------------------------------- data
async function loadMemberships() {
  const { data, error } = await sb.from("memberships").select("company_id, role, display_name, branch_id, companies(*)").eq("user_id", S.user.id);
  if (error) throw error;
  S.memberships = (data || []).filter((m) => m.companies);
  const pa = await sb.from("platform_admins").select("user_id").eq("user_id", S.user.id).maybeSingle();
  S.isPlatformAdmin = !!(pa.data);
}
ER.loadMemberships = loadMemberships;

ER.selectCompany = async (id) => {
  const m = S.memberships.find((x) => x.company_id === id) || S.memberships[0];
  if (!m) { S.company = null; return; }
  S.company = m.companies; S.membership = m; S.role = m.role;
  lsSet("er_company", m.company_id);
  if (m.branch_id) S.branchFilter = m.branch_id;
  else if (S.branchFilter && S.company.id !== lsGet("er_branch_co")) S.branchFilter = "";
  lsSet("er_branch_co", S.company.id);
  S.cache = {}; S.tables = {};
  await ER.loadCompanyData();
  ER.subscribeLive();
};

// ---------------------------------------------------------------- keeping devices in sync
// Another device (desktop or phone) changed data: refresh, but never while the user is typing, has a dialog open or
// has unsaved edits in a page form; a pending refresh runs as soon as they are done.
let syncPending = false, liveChannel = null, liveTimer = null;
const userBusy = () => {
  const a = document.activeElement;
  return ER.sheetOpen() || !!$("#confirmRoot .modal") || !!$("#app form[data-dirty]")
    || !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest("#app"));
};
ER.refreshIfIdle = () => {
  if (!S.company || !S.session) return;
  if (userBusy() || !navigator.onLine) { syncPending = true; return; }
  syncPending = false; ER.invalidate(); ER.reload().catch((e) => console.warn("refresh", e));
};
setInterval(() => { if (syncPending) ER.refreshIfIdle(); }, 4000);
document.addEventListener("input", (e) => { const f = e.target.closest && e.target.closest("#app form"); if (f) f.dataset.dirty = "1"; }, true);
// Supabase Realtime: changes made on other devices arrive within seconds (needs the tables in the supabase_realtime
// publication: supabase/pending/20261207000000_realtime_sync.sql). Row-level security applies to every event.
const LIVE_TABLES = ["rentals", "payments", "cars", "customers", "expenses", "maintenance_records", "car_insurances", "notifications", "booking_requests"];
ER.subscribeLive = () => {
  if (liveChannel) { try { sb.removeChannel(liveChannel); } catch { /* ignore */ } liveChannel = null; }
  if (!S.company || typeof sb.channel !== "function") return;
  const cid = S.company.id; let ch = sb.channel("company-" + cid);
  for (const table of LIVE_TABLES) ch = ch.on("postgres_changes", { event: "*", schema: "public", table, filter: `company_id=eq.${cid}` }, () => {
    clearTimeout(liveTimer); liveTimer = setTimeout(ER.refreshIfIdle, 1200);
  });
  liveChannel = ch.subscribe();
};

ER.CUSTOMER_PAGE = 5000; // customers loaded up front; larger companies search the server
// server-side customer search (name, phone, ID, licence) — merges results into S.customers so lookups keep working
ER.searchCustomers = async (q) => {
  const clean = String(q || "").replace(/[%*_\\]/g, " ").trim(); if (clean.length < 2) return [];
  const like = ER.pgq(`%${clean}%`);
  const rows = ER.check(await sb.from("customers").select("*").eq("company_id", S.company.id)
    .or(`name.ilike.${like},phone.ilike.${like},id_number.ilike.${like},license_no.ilike.${like}`).order("name").limit(50)) || [];
  for (const r of rows) if (!S.customers.some((c) => c.id === r.id)) S.customers.push(r);
  return rows;
};
ER.loadCompanyData = async () => {
  const cid = S.company.id;
  const [perms, plan, branches] = await Promise.all([
    sb.from("role_permissions").select("permission").eq("company_id", cid).eq("role", S.role),
    sb.from("plans").select("*").eq("id", S.company.plan).maybeSingle(),
    sb.from("branches").select("*").eq("company_id", cid).order("is_main", { ascending: false }).order("name"),
  ]);
  S.perms = new Set((perms.data || []).map((p) => p.permission));
  S.plan = plan.data; S.branches = branches.data || [];
  const recent = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 19) + "Z";
  const q = {
    cars: sb.from("cars").select("*").eq("company_id", cid).order("name"),
    customers: ER.can("customers.view") ? sb.from("customers").select("*").eq("company_id", cid).order("name").limit(ER.CUSTOMER_PAGE) : null,
    open: ER.can("rentals.view") ? sb.from("rentals").select("*").eq("company_id", cid)
      .or(`status.in.(reserved,active),actual_return_at.gte.${ER.pgq(recent)}`).order("pickup_at", { ascending: false }).limit(2000) : null,
    insurances: sb.from("car_insurances").select("*").eq("company_id", cid).order("end_date"),
    categories: sb.from("maintenance_categories").select("*").eq("company_id", cid).order("sort").order("name_en"),
    schedules: sb.from("maintenance_schedules").select("*").eq("company_id", cid),
    members: sb.from("memberships").select("user_id, role, display_name, branch_id, created_at").eq("company_id", cid).order("created_at"),
    invites: ER.can("team.manage") ? sb.from("invitations").select("*").eq("company_id", cid).is("accepted_at", null).order("created_at", { ascending: false }) : null,
  };
  const keys = Object.keys(q);
  const res = await Promise.all(keys.map((k) => q[k] || Promise.resolve({ data: [] })));
  keys.forEach((k, i) => { if (res[i].error) throw res[i].error; S[k] = res[i].data || []; });
  S.customersTruncated = S.customers.length >= ER.CUSTOMER_PAGE;
  // optional server features: shown only once their migration is applied (see supabase/pending/)
  const probe = (table) => sb.from(table).select("id", { count: "exact", head: true }).eq("company_id", cid).limit(1).then((r) => !r.error, () => false);
  const [delivery, installments, billing] = await Promise.all([probe("notification_deliveries"), probe("rental_installments"), probe("subscription_invoices")]);
  // staff phone numbers (round 4): the column exists only after the server update
  const phones = await sb.from("memberships").select("user_id, phone").eq("company_id", cid).then((r) => (r.error ? null : r.data), () => null);
  if (phones) { const byId = new Map(phones.map((x) => [x.user_id, x.phone])); S.members.forEach((m) => { m.phone = byId.get(m.user_id) || null; }); }
  S.capabilities = { delivery, installments, billing, staffPhone: !!phones };
  // open bookings + rentals returned in the last 60 days (older history is queried on demand)
  S.open = S.open.filter((r) => r.status !== "cancelled");
};

ER.refreshCompany = async () => {
  const { data, error } = await sb.from("companies").select("*").eq("id", S.company.id).single();
  if (error) throw error;
  S.company = data; const m = S.memberships.find((x) => x.company_id === data.id); if (m) m.companies = data;
};

ER.loadNotifications = async (refresh) => {
  if (!S.company) return;
  const cid = S.company.id;
  try {
    if (refresh) await sb.rpc("refresh_notifications", { p_company: cid });
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const [n, r, p] = await Promise.all([
      sb.from("notifications").select("*").eq("company_id", cid).or(`resolved_at.is.null,created_at.gte.${ER.pgq(since)}`)
        .order("created_at", { ascending: false }).limit(400),
      sb.from("notification_reads").select("notification_id").eq("user_id", S.user.id),
      sb.from("notification_prefs").select("*").eq("company_id", cid).eq("user_id", S.user.id).maybeSingle(),
    ]);
    S.notifications = n.data || []; S.reads = new Set((r.data || []).map((x) => x.notification_id)); S.prefs = p.data || null;
    ER.updateBell();
  } catch (e) { console.warn("notifications", e); }
};
ER.unreadCount = () => {
  const muted = new Set((S.prefs && S.prefs.muted_types) || []);
  return S.notifications.filter((n) => !n.resolved_at && !S.reads.has(n.id) && !muted.has(n.type)).length;
};
ER.updateBell = () => {
  const el = $("#bellCount"); if (!el) return;
  const n = ER.unreadCount(); el.textContent = n > 99 ? "99+" : String(n); el.classList.toggle("hidden", !n);
};

// generic async loader with cache: re-renders when data arrives
const pending = {};
ER.useAsync = (key, fn) => {
  if (key in S.cache) return { data: S.cache[key], loading: false };
  if (!pending[key]) {
    pending[key] = Promise.resolve().then(fn).then((d) => { S.cache[key] = d; }).catch((e) => { S.cache[key] = { __error: e }; ER.fail(e); })
      .finally(() => { delete pending[key]; ER.render(); });
  }
  return { data: null, loading: true };
};
ER.invalidate = (prefix) => { for (const k of Object.keys(S.cache)) if (!prefix || k.startsWith(prefix)) delete S.cache[k]; };
ER.reload = async () => { ER.invalidate(); await ER.loadCompanyData(); ER.render(); ER.loadNotifications(true); };

// ---------------------------------------------------------------- router
ER.views = {};
ER.parseRoute = () => {
  const h = location.hash.replace(/^#\/?/, "");
  const [path, qs] = h.split("?");
  const [name, id, sub] = path.split("/").map(decodeURIComponent);
  const query = Object.fromEntries(new URLSearchParams(qs || ""));
  return { name: name || "dashboard", id: id || null, sub: sub || null, query };
};
ER.go = (path) => { if (location.hash === "#/" + path) ER.render(); else location.hash = "#/" + path; };
ER.href = (path) => "#/" + path;

// ---------------------------------------------------------------- UI primitives
ER.loading = () => `<div class="loading" role="status"><span class="spinner"></span>${ER.tt("loading")}</div>`;
ER.empty = (msg, actionHtml) => `<div class="empty"><div class="empty-ic">∅</div><p>${esc(msg || t("nothing"))}</p>${actionHtml || ""}</div>`;
ER.kpi = (label, value, opts = {}) => `<div class="kpi ${opts.cls || ""}" ${opts.href ? `data-act="nav" data-href="${esc(opts.href)}" role="link" tabindex="0"` : ""}>
  <div class="kpi-l">${esc(label)}</div><div class="kpi-v">${value}</div>${opts.sub ? `<div class="kpi-s">${opts.sub}</div>` : ""}</div>`;
ER.field = (label, input, opts = {}) => `<label class="f ${opts.cls || ""}"><span>${esc(label)}${opts.req ? ' <b class="req">*</b>' : ""}</span>${input}${opts.hint ? `<small>${esc(opts.hint)}</small>` : ""}</label>`;
ER.select = (name, options, value, attrs = "") => `<select name="${name}" ${attrs}>${options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value ?? "") ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
ER.tabsBar = (tabs, current, base) => `<nav class="subtabs" role="tablist">${tabs.map(([k, l]) => `<a role="tab" aria-selected="${k === current}" class="${k === current ? "on" : ""}" href="${ER.href(base + "/" + k)}">${esc(l)}</a>`).join("")}</nav>`;
ER.segm = (act, options, current) => `<div class="seg" role="group">${options.map(([v, l]) => `<button type="button" class="${v === current ? "on" : ""}" aria-pressed="${v === current}" data-act="${act}" data-v="${esc(v)}">${esc(l)}</button>`).join("")}</div>`;
ER.carOptions = (_selected, filter) => S.cars.filter((c) => (!filter || filter(c))).map((c) => [c.id, `${ER.carName(c)} — ${c.plate}`]);

// CSV export button with a language choice (native <details> menu: keyboard and screen-reader friendly)
ER.csvMenu = (id, name) => `<details class="menu csv-menu"><summary class="btn sm sec" aria-label="${ER.tt("exportCsv")}">⬇ CSV</summary><div class="menu-pop" role="group" aria-label="${ER.tt("documentLanguage")}">
  ${ER.LANGS.map((l) => `<button type="button" class="btn sm ghost block" data-act="tblCsv" data-tbl="${esc(id)}" data-name="${esc(name)}" data-lang="${l}" lang="${l}">${esc(NATIVE[l])}</button>`).join("")}</div></details>`;
// ---- data table: client-side search, sort, pagination
// cols: [{ key, label, render(row) -> html, sort: (row) => value, cls }]
ER.table = (id, { cols, rows, search, pageSize = 25, rowAct, rowId = (r) => r.id, empty, defaultSort, toolbar = "", exportName }) => {
  const st = (S.tables[id] = S.tables[id] || { q: "", sort: defaultSort ? defaultSort[0] : null, dir: defaultSort ? defaultSort[1] : 1, page: 0 });
  let list = rows;
  if (st.q && search) { const q = st.q.toLowerCase(); list = list.filter((r) => search(r).toLowerCase().includes(q)); }
  const sc = cols.find((c) => c.key === st.sort);
  if (sc) {
    const f = sc.sort || ((r) => r[sc.key]);
    list = [...list].sort((a, b) => { const x = f(a), y = f(b); return (x === y ? 0 : x === null || x === undefined ? 1 : y === null || y === undefined ? -1 : x > y ? 1 : -1) * st.dir; });
  }
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  if (st.page >= pages) st.page = pages - 1;
  const view = list.slice(st.page * pageSize, (st.page + 1) * pageSize);
  ER.tableData = ER.tableData || {}; ER.tableData[id] = { cols, list };
  const head = cols.map((c) => `<th class="${c.cls || ""}" scope="col" ${st.sort === c.key ? `aria-sort="${st.dir > 0 ? "ascending" : "descending"}"` : ""}>${c.sort !== false && c.label ? `<button class="th-sort" data-act="tblSort" data-tbl="${id}" data-k="${c.key}">${esc(c.label)}${st.sort === c.key ? (st.dir > 0 ? " ▲" : " ▼") : ""}</button>` : c.label ? esc(c.label) : `<span class="sr-only">${ER.tt(c.key === "photo" ? "photo" : "actions")}</span>`}</th>`).join("");
  const body = view.map((r) => `<tr ${rowAct ? `class="clickable" data-act="${rowAct}" data-id="${esc(rowId(r))}" tabindex="0"` : ""}>${cols.map((c) => `<td class="${c.cls || ""}" data-l="${esc(c.label || "")}">${c.render ? c.render(r) : esc(r[c.key] ?? "—")}</td>`).join("")}</tr>`).join("");
  return `<div class="tbl-wrap">
    ${search || toolbar || exportName ? `<div class="toolbar">${search ? `<input type="search" class="tbl-q" data-tblq="${id}" placeholder="${ER.tt("search")}" value="${esc(st.q)}" aria-label="${ER.tt("search")}">` : ""}${toolbar}${exportName ? ER.csvMenu(id, exportName) : ""}</div>` : ""}
    ${list.length ? `<div class="tbl-scroll"><table class="tbl"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>
    ${pages > 1 ? `<div class="pager"><button class="btn sm sec" data-act="tblPage" data-tbl="${id}" data-d="-1" ${st.page ? "" : "disabled"}>‹</button><span>${st.page + 1} / ${pages} · ${list.length}</span><button class="btn sm sec" data-act="tblPage" data-tbl="${id}" data-d="1" ${st.page < pages - 1 ? "" : "disabled"}>›</button></div>` : `<div class="pager muted">${list.length} ${ER.tt("rows")}</div>`}`
    : ER.empty(st.q ? t("noMatches") : empty)}
  </div>`;
};
ER.csv = (name, cols, rows) => {
  const cell = (v) => { const s = String(v ?? "").replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim(); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [cols.map((c) => cell(c.label)).join(",")].concat(rows.map((r) => cols.map((c) => cell(c.csv ? c.csv(r) : c.render ? c.render(r) : r[c.key])).join(",")));
  const blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
  return ER.saveBlob(blob, `${name}-${ER.today()}.csv`);
};

// ---- modal sheet
let lastFocus = null;
ER.sheet = (title, body, opts = {}) => {
  lastFocus = document.activeElement;
  $("#modalRoot").innerHTML = `<div class="modal" data-act="closeBg"><div class="sheet ${opts.wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="sheetTitle">
    <div class="sheet-head"><h3 id="sheetTitle">${esc(title)}</h3><button class="x" data-act="close" aria-label="${ER.tt("close")}">×</button></div>
    <div class="sheet-body">${body}</div></div></div>`;
  const first = $("#modalRoot .sheet-body input:not([type=hidden]), #modalRoot .sheet-body select, #modalRoot .sheet-body textarea, #modalRoot .sheet-body button");
  // focus the first field, unless the user already tapped/typed into the dialog (a late focus on a slow phone
  // would otherwise move their typing into the first field)
  if (first && !opts.noFocus) setTimeout(() => { const sh = $("#modalRoot .sheet"); if (first.isConnected && !(sh && sh.contains(document.activeElement))) first.focus({ preventScroll: true }); }, 30);
  if (opts.after) opts.after();
};
ER.closeSheet = () => { $("#modalRoot").innerHTML = ""; if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true }); };
ER.sheetOpen = () => !!$("#modalRoot .modal");

// ---- confirm dialog -> Promise<false | true | string(reason)>
let confirmResolve = null;
ER.confirm = ({ title, message, danger = false, confirmText, reason = false, reasonLabel }) => new Promise((resolve) => {
  confirmResolve = resolve;
  $("#confirmRoot").innerHTML = `<div class="modal top" data-act="confirmNo"><div class="sheet confirm" role="alertdialog" aria-modal="true" aria-labelledby="cfT" aria-describedby="cfM">
    <h3 id="cfT">${esc(title || t("areYouSure"))}</h3>${message ? `<p id="cfM">${esc(message)}</p>` : ""}
    ${reason ? `<label class="f"><span>${esc(reasonLabel || t("reason"))} <b class="req">*</b></span><textarea id="cfReason" maxlength="500" required></textarea></label>` : ""}
    <div class="row end"><button class="btn sec" data-act="confirmNo">${ER.tt("cancel")}</button>
    <button class="btn ${danger ? "danger" : ""}" data-act="confirmYes">${esc(confirmText || t("confirm"))}</button></div></div></div>`;
  setTimeout(() => { const el = $("#cfReason") || $("#confirmRoot [data-act=confirmYes]"); if (el) el.focus(); }, 30); // the dialog may already be closed
});
function closeConfirm(v) { $("#confirmRoot").innerHTML = ""; const r = confirmResolve; confirmResolve = null; if (r) r(v); }

// ---- file uploads
const DOC_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"];
// downscale large phone photos before upload
ER.compressImage = (file, max = 1600, quality = 0.82) => new Promise((resolve) => {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400 * 1024) return resolve(file);
  const img = new Image(); const url = URL.createObjectURL(file);
  img.onload = () => {
    const s = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    c.toBlob((b) => { URL.revokeObjectURL(url); resolve(b && b.size < file.size ? new File([b], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }) : file); }, "image/jpeg", quality);
  };
  img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
  img.src = url;
});
ER.upload = async (file, { entityType, entityId, kind = "other", bucket = "documents", record = true }) => {
  if (!file) return null;
  const maxMb = bucket === "public-assets" ? 5 : 15;
  const allowed = bucket === "public-assets" ? DOC_TYPES.slice(0, 3) : DOC_TYPES;
  if (!allowed.includes(file.type)) throw new Error(t("fileTypeBad"));
  file = await ER.compressImage(file);
  if (file.size > maxMb * 1024 * 1024) throw new Error(t("fileTooBig") + ` (${maxMb}MB)`);
  const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "application/pdf": "pdf" })[file.type] || "bin";
  const path = `${S.company.id}/${entityType}/${entityId}/${ER.uuid()}.${ext}`;
  const up = await sb.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false });
  if (up.error) throw up.error;
  if (record && bucket === "documents") {
    ER.check(await sb.from("documents").insert({ company_id: S.company.id, entity_type: entityType, entity_id: entityId, kind, path,
      file_name: String(file.name || "").slice(0, 200), mime: file.type, size_bytes: file.size, uploaded_by: S.user.id }));
  }
  return path;
};
ER.publicUrl = (path) => (path ? sb.storage.from("public-assets").getPublicUrl(path).data.publicUrl : null);
ER.openDoc = async (path, bucket = "documents") => {
  if (ER.isNative()) { const { data, error } = await sb.storage.from(bucket).createSignedUrl(path, 600); if (error) throw error; ER.openExternal(data.signedUrl); return; }
  const w = window.open("", "_blank");
  const { data, error } = await sb.storage.from(bucket).createSignedUrl(path, 600);
  if (error) { if (w) w.close(); throw error; }
  if (w) w.location.href = data.signedUrl; else location.href = data.signedUrl;
};
ER.signedUrls = async (paths) => {
  if (!paths.length) return {};
  const { data, error } = await sb.storage.from("documents").createSignedUrls(paths, 3600);
  if (error) throw error;
  return Object.fromEntries((data || []).map((d) => [d.path, d.signedUrl]));
};

// documents panel for any entity (list + upload + delete)
ER.docsPanel = (entityType, entityId, kinds = ["other"]) => {
  const key = `docs:${entityType}:${entityId}`;
  const { data, loading } = ER.useAsync(key, async () => ER.check(await sb.from("documents").select("*").eq("company_id", S.company.id)
    .eq("entity_type", entityType).eq("entity_id", entityId).order("created_at", { ascending: false })));
  const list = loading ? ER.loading() : (data && !data.__error && data.length) ? `<ul class="docs">${data.map((d) => `<li>
      <span class="badge b-mut">${ER.tt("doc_" + d.kind)}</span> <button class="linkbtn" data-act="openDoc" data-path="${esc(d.path)}">${esc(d.file_name || d.path.split("/").pop())}</button>
      <span class="muted">${ER.fmtDate(d.created_at)}</span>
      ${d.uploaded_by === S.user.id || ER.isOwner() ? `<button class="btn xs ghost" data-act="delDoc" data-id="${esc(d.id)}" data-path="${esc(d.path)}" data-key="${key}" aria-label="${ER.tt("delete")}">🗑</button>` : ""}</li>`).join("")}</ul>`
    : `<p class="muted">${ER.tt("noDocuments")}</p>`;
  return `<div class="docs-panel">${list}
    ${ER.canWrite() ? `<div class="row upload-row">${ER.select("docKind", kinds.map((k) => [k, t("doc_" + k)]), kinds[0], `data-dockind="${key}" aria-label="${ER.tt("docType")}"`)}
      <label class="btn sm sec">⬆ ${ER.tt("upload")}<input type="file" hidden accept="image/*,application/pdf" data-upload-doc="${key}" data-et="${entityType}" data-eid="${esc(entityId)}"></label></div>` : ""}</div>`;
};

// ---- signature pad (canvas) — returns data URL or null
ER.signaturePad = (canvas) => {
  if (!canvas) return null;
  const ctx = canvas.getContext("2d"); let drawing = false, dirty = false, last = null;
  const ratio = window.devicePixelRatio || 1; const w = canvas.clientWidth || 500, h = canvas.clientHeight || 160;
  canvas.width = w * ratio; canvas.height = h * ratio; ctx.scale(ratio, ratio);
  ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#0f172a";
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.onpointerdown = (e) => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); e.preventDefault(); };
  canvas.onpointermove = (e) => { if (!drawing) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); last = p; dirty = true; };
  canvas.onpointerup = canvas.onpointercancel = () => { drawing = false; };
  canvas.style.touchAction = "none";
  return { clear: () => { ctx.clearRect(0, 0, canvas.width, canvas.height); dirty = false; }, value: () => (dirty ? canvas.toDataURL("image/png") : null), isEmpty: () => !dirty };
};
ER.pads = {};
ER.sigBlock = (id, label) => `<div class="sig-block"><div class="row between"><span class="muted">${esc(label)}</span><button type="button" class="btn xs ghost" data-act="sigClear" data-pad="${id}">${ER.tt("clear")}</button></div>
  <canvas class="sig-pad" id="${id}" aria-label="${esc(label)}"></canvas></div>`;
ER.initPads = () => { ER.pads = {}; ER.$$("canvas.sig-pad").forEach((c) => { ER.pads[c.id] = ER.signaturePad(c); }); };

// ---- WhatsApp click-to-chat (real: opens WhatsApp with the message; logged)
ER.whatsapp = async (phone, text, meta = {}) => {
  if (!phone) { ER.toast(t("noPhone"), "bad"); return; }
  const n = ER.calc.waNumber(phone, settings().phone_country_code || "961");
  ER.openExternal(`https://wa.me/${n}?text=${encodeURIComponent(text)}`);
  sb.from("message_log").insert({ company_id: S.company.id, channel: "whatsapp_link", status: "opened", to_address: n, body: text.slice(0, 4000),
    template_key: meta.key || null, rental_id: meta.rental_id || null, customer_id: meta.customer_id || null, created_by: S.user.id }).then(() => {});
};

// ---------------------------------------------------------------- connection state
ER.netBanner = () => {
  let b = $("#netBanner");
  if (navigator.onLine) { if (b) b.remove(); return; }
  if (!b) { b = document.createElement("div"); b.id = "netBanner"; b.className = "net-banner"; b.setAttribute("role", "status"); document.body.appendChild(b); }
  b.textContent = t("offlineBanner");
};
window.addEventListener("offline", ER.netBanner);
window.addEventListener("online", () => { ER.netBanner(); ER.refreshIfIdle(); });

// ---------------------------------------------------------------- event registries
ER.actions = {}; ER.forms = {}; ER.changes = {};
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-act]"); if (!el) return;
  const act = el.dataset.act;
  if ((act === "closeBg" || act === "confirmNo") && e.target !== el && !e.target.closest("button[data-act]")) return;
  if (act === "confirmNo") return closeConfirm(false);
  if (act === "confirmYes") { const r = $("#cfReason"); if (r) { if (!r.value.trim()) { r.focus(); return; } return closeConfirm(r.value.trim()); } return closeConfirm(true); }
  if (act === "close" || act === "closeBg") return ER.closeSheet();
  const fn = ER.actions[act]; if (!fn) return;
  if (el.tagName === "A" && el.getAttribute("href") === "#") e.preventDefault();
  if (el.dataset.busy) return; // a second tap while the first is still running (slow network) does nothing
  el.dataset.busy = "1";
  try { await fn(el, e); } catch (err) { ER.fail(err); } finally { delete el.dataset.busy; }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { if ($("#confirmRoot .modal")) closeConfirm(false); else if (ER.sheetOpen()) ER.closeSheet(); else if (S.navOpen) { S.navOpen = false; ER.render(); } }
  if ((e.key === "Enter" || e.key === " ") && e.target.matches("tr.clickable, .kpi[data-act], [role=button][data-act]")) { e.preventDefault(); e.target.click(); }
});
document.addEventListener("submit", async (e) => {
  const f = e.target; const fn = ER.forms[f.id]; if (!fn) return;
  e.preventDefault();
  const btn = f.querySelector("button[type=submit]"); if (btn) btn.disabled = true;
  ER.submits = (ER.submits || 0) + 1; ER.submitsBusy = (ER.submitsBusy || 0) + 1; // lets tests wait for the outcome
  try { await fn(f); } catch (err) { const box = f.querySelector(".form-err"); if (box) { box.textContent = ER.errMsg(err); box.classList.remove("hidden"); } ER.fail(err); }
  finally { ER.submitsBusy--; if (btn && btn.isConnected) btn.disabled = false; }
});
document.addEventListener("change", async (e) => {
  const el = e.target;
  try {
    if (el.dataset.uploadDoc) {
      const key = el.dataset.uploadDoc; const kindSel = document.querySelector(`[data-dockind="${key}"]`);
      for (const file of el.files) await ER.upload(file, { entityType: el.dataset.et, entityId: el.dataset.eid, kind: kindSel ? kindSel.value : "other" });
      ER.toast(t("saved"), "ok"); ER.invalidate(key); ER.render(); el.value = ""; return;
    }
    const fn = ER.changes[el.dataset.change] || (el.form && ER.changes["form:" + el.form.id]);
    if (fn) await fn(el, e);
  } catch (err) { ER.fail(err); }
});
document.addEventListener("input", (e) => {
  const el = e.target;
  if (el.dataset.tblq) {
    const st = S.tables[el.dataset.tblq]; st.q = el.value; st.page = 0;
    const pos = el.selectionStart; ER.render();
    const again = document.querySelector(`[data-tblq="${el.dataset.tblq}"]`); if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch { /* not a text input */ } }
    return;
  }
  const fn = ER.changes["input:" + (el.dataset.input || (el.form && el.form.id))]; if (fn) fn(el, e);
});

Object.assign(ER.actions, {
  nav: (el) => { S.navOpen = false; ER.go(el.dataset.href.replace(/^#\//, "")); },
  tblSort: (el) => { const st = S.tables[el.dataset.tbl]; if (st.sort === el.dataset.k) st.dir *= -1; else { st.sort = el.dataset.k; st.dir = 1; } ER.render(); },
  tblPage: (el) => { S.tables[el.dataset.tbl].page += Number(el.dataset.d); ER.render(); },
  // export in the chosen language: the page's table definition is rebuilt off-screen in that language (headings and
  // statuses translated; customer names, plates and other entered data exported exactly as stored)
  tblCsv: (el) => {
    const L = ER.docLang(el), ui = S.lang, menu = el.closest("details"); if (menu) menu.open = false;
    const rebuild = () => { const v = ER.views[S.route.name]; if (v) try { v.render(S.route); } catch (e) { console.warn(e); } };
    ER.inLang(L, () => {
      if (L !== ui || !ER.tableData[el.dataset.tbl]) rebuild();
      const d = ER.tableData[el.dataset.tbl]; if (d) ER.csv(el.dataset.name, d.cols.filter((c) => c.label), d.list);
    });
    if (L !== ui) rebuild(); // restore the interface-language table definitions
  },
  openDoc: async (el) => ER.openDoc(el.dataset.path, el.dataset.bucket || "documents"),
  delDoc: async (el) => {
    if (!(await ER.confirm({ title: t("deleteDocument"), danger: true, confirmText: t("delete") }))) return;
    await sb.storage.from("documents").remove([el.dataset.path]);
    ER.check(await sb.from("documents").delete().eq("id", el.dataset.id));
    ER.invalidate(el.dataset.key); ER.render(); ER.toast(t("deleted"));
  },
  sigClear: (el) => { const p = ER.pads[el.dataset.pad]; if (p) p.clear(); },
});
})();
