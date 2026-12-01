// Easy Rental — app shell: auth, onboarding, layout, navigation, boot.
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc, $ = ER.$;

// ---------------------------------------------------------------- icons (stroke icons, 24x24)
const P = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  calendar: "M4 5h16v16H4zM4 9h16M8 3v4M16 3v4",
  file: "M6 2h9l5 5v15H6zM14 2v6h6M9 13h6M9 17h6",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  car: "M5 17h14M3 17v-5l2-5h14l2 5v5h-2M5 17v2M19 17v2M3 12h18M7 14.5h.01M17 14.5h.01",
  wrench: "M14.7 6.3a4 4 0 0 0 5 5L22 14l-8 8-2.3-2.3a4 4 0 0 0-5-5L4 12l8-8z",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10",
  wallet: "M3 7h18v13H3zM3 7l3-4h12l3 4M16 13.5h2",
  chart: "M3 3v18h18M7 15l4-4 3 3 6-7",
  bell: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0",
  team: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1",
  building: "M4 21V3h11v18M15 9h5v12M8 7h3M8 11h3M8 15h3M2 21h20",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1",
  globe: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20",
  pin: "M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5",
  menu: "M3 6h18M3 12h18M3 18h18",
  admin: "M12 2l9 4v6c0 5-4 9-9 10-5-1-9-5-9-10V6zM9 12l2 2 4-4",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  refresh: "M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5",
};
ER.icon = (name, size = 20) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[name] || P.file}"/></svg>`;

// ---------------------------------------------------------------- navigation
const NAV = [
  { group: "grpOperations", items: [
    { v: "dashboard", icon: "home" },
    { v: "calendar", icon: "calendar", perm: "rentals.view" },
    { v: "rentals", icon: "file", perm: "rentals.view" },
    { v: "bookings", icon: "globe", perm: ["booking.manage", "rentals.view"], badge: () => ER.bookingBadge && ER.bookingBadge() },
    { v: "customers", icon: "users", perm: "customers.view" },
  ] },
  { group: "grpFleet", items: [
    { v: "vehicles", icon: "car" },
    { v: "tracking", icon: "pin", perm: ["vehicles.manage", "rentals.view"], show: () => ER.hasFeature("gps") && S.cars.some((c) => c.gps_device_id) },
    { v: "maintenance", icon: "wrench" },
    { v: "insurance", icon: "shield" },
  ] },
  { group: "grpFinance", items: [
    { v: "finance", icon: "wallet", perm: ["finance.view", "payments.record"] },
    { v: "reports", icon: "chart", perm: ["reports.view", "finance.view"] },
  ] },
  { group: "grpAdmin", items: [
    { v: "notifications", icon: "bell" },
    { v: "team", icon: "team", perm: ["team.manage", "audit.view"] },
    { v: "branches", icon: "building", perm: ["branches.manage"], show: () => S.branches.length > 1 || ER.hasFeature("multi_branch") },
    { v: "settings", icon: "settings" },
    { v: "admin", icon: "admin", show: () => S.isPlatformAdmin },
  ] },
];
const allowed = (it) => (!it.perm || (Array.isArray(it.perm) ? ER.canAny(...it.perm) : ER.can(it.perm))) && (!it.show || it.show());
ER.navAllowed = (v) => { for (const g of NAV) for (const it of g.items) if (it.v === v) return allowed(it); return true; };
const MOBILE_TABS = ["dashboard", "calendar", "rentals", "vehicles"];

// AR/EN switch: shows the other language in its own script; announced as "Switch to English" / "التبديل إلى العربية"
function langChip() {
  const other = S.lang === "ar" ? "en" : "ar";
  return `<button class="chip lang-chip" data-act="lang" lang="${other}" aria-label="${esc(ER.inLang(other, () => t("switchLanguage")))}" title="${esc(ER.inLang(other, () => t("switchLanguage")))}">${esc(ER.inLang(other, () => t("langShort")))}</button>`;
}
ER.langChip = langChip;
const applyLang = () => ER.applyLang();

// ---------------------------------------------------------------- auth & onboarding
function renderAuth() {
  const signup = S.authMode === "signup", reset = S.authMode === "reset";
  $("#app").innerHTML = `
  <main class="auth"><div class="auth-card">
    <div class="row between"><span class="brand-mark">${ER.icon("car", 26)} ${tt("appName")}</span>${langChip()}</div>
    <h1>${tt(reset ? "resetPassword" : signup ? "signup" : "login")}</h1>
    <p class="muted">${tt("tagline")}</p>
    <form class="form" id="authForm" novalidate>
      ${signup ? ER.field(t("yourName"), `<input name="name" required autocomplete="name" maxlength="80">`, { req: true }) : ""}
      ${ER.field(t("email"), `<input name="email" type="email" required autocomplete="email" dir="ltr">`, { req: true })}
      ${reset ? "" : ER.field(t("password"), `<input name="password" type="password" required minlength="8" autocomplete="${signup ? "new-password" : "current-password"}" dir="ltr">`, { req: true, hint: signup ? t("passwordHint") : "" })}
      ${S.authMsg ? `<p class="info-box">${esc(S.authMsg)}</p>` : ""}
      <p class="form-err hidden" role="alert"></p>
      <button class="btn block" type="submit">${tt(reset ? "sendResetLink" : signup ? "signup" : "login")}</button>
    </form>
    <div class="auth-links">
      ${reset ? "" : `<button class="linkbtn" data-act="authMode" data-m="${signup ? "login" : "signup"}">${tt(signup ? "haveAccount" : "noAccount")} ${tt(signup ? "login" : "signup")}</button>`}
      <button class="linkbtn" data-act="authMode" data-m="${reset ? "login" : "reset"}">${tt(reset ? "backToLogin" : "forgotPassword")}</button>
    </div>
  </div></main>`;
}
ER.forms.authForm = async (form) => {
  const fd = new FormData(form); const err = form.querySelector(".form-err"); err.classList.add("hidden");
  const email = String(fd.get("email") || "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { err.textContent = t("invalidEmail"); err.classList.remove("hidden"); return; }
  const redirect = ER.appUrl(); // e-mail links open the website (inside the Android app the page address is local)
  if (S.authMode === "reset") {
    ER.check(await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect }));
    S.authMsg = t("resetSent"); S.authMode = "login"; renderAuth(); return;
  }
  const password = String(fd.get("password") || "");
  if (password.length < 8) { err.textContent = t("passwordHint"); err.classList.remove("hidden"); return; }
  if (S.authMode === "signup") {
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name: String(fd.get("name") || "").trim() }, emailRedirectTo: redirect } });
    if (error) throw error;
    if (!data.session) { S.authMode = "login"; S.authMsg = t("checkEmail"); renderAuth(); }
  } else {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }
  S.authMsg = "";
};
function renderNewPassword() {
  $("#app").innerHTML = `<main class="auth"><div class="auth-card"><h1>${tt("newPassword")}</h1>
    <form class="form" id="newPwForm">${ER.field(t("password"), `<input name="password" type="password" minlength="8" required autocomplete="new-password" dir="ltr">`, { req: true, hint: t("passwordHint") })}
    <p class="form-err hidden" role="alert"></p><button class="btn block" type="submit">${tt("save")}</button></form></div></main>`;
}
ER.forms.newPwForm = async (form) => {
  const pw = form.password.value; if (pw.length < 8) throw new Error(t("passwordHint"));
  ER.check(await sb.auth.updateUser({ password: pw })); S.recovery = false; ER.toast(t("saved"), "ok"); start();
};

function renderSetup() {
  const name = (S.user.user_metadata || {}).name || "";
  $("#app").innerHTML = `
  <main class="auth"><div class="auth-card">
    <div class="row between">${langChip()}<button class="chip" data-act="logout">${tt("logout")}</button></div>
    <h1>${tt("setupTitle")}</h1><p class="muted">${tt("setupHint")}</p>
    <form class="form" id="createCoForm">
      ${ER.field(t("companyName"), `<input name="name" required maxlength="120">`, { req: true })}
      <div class="grid2">
        ${ER.field(t("currencySymbol"), `<input name="currency" value="$" maxlength="6" required>`, { req: true })}
        ${ER.field(t("yourName"), `<input name="display" value="${esc(name)}" maxlength="80">`)}
      </div>
      <p class="form-err hidden" role="alert"></p>
      <button class="btn block" type="submit">${tt("createCompany")}</button>
    </form>
    <div class="divider">${tt("or")}</div>
    <form class="form" id="joinForm">
      ${ER.field(t("inviteCode"), `<input name="token" required dir="ltr">`, { req: true })}
      <p class="form-err hidden" role="alert"></p>
      <button class="btn sec block" type="submit">${tt("join")}</button>
    </form>
    ${S.memberships.length ? `<button class="btn ghost block" data-act="backToCompany">${tt("back")}</button>` : ""}
  </div></main>`;
}
ER.forms.createCoForm = async (f) => {
  const fd = new FormData(f);
  const id = ER.check(await sb.rpc("create_company", { p_name: fd.get("name").trim(), p_currency: fd.get("currency").trim(), p_locale: S.lang, p_display_name: fd.get("display").trim() || null }));
  await ER.loadMemberships(); await ER.selectCompany(id); ER.go("dashboard"); ER.toast(t("saved"), "ok");
};
ER.forms.joinForm = async (f) => {
  let token = new FormData(f).get("token").trim(); const m = token.match(/invite=([a-f0-9]+)/i); if (m) token = m[1];
  const id = ER.check(await sb.rpc("accept_invitation", { p_token: token, p_display_name: (S.user.user_metadata || {}).name || null }));
  await ER.loadMemberships(); await ER.selectCompany(id); ER.go("dashboard"); ER.toast(t("saved"), "ok");
};

// ---------------------------------------------------------------- shell
function navHtml() {
  return NAV.map((g) => {
    const items = g.items.filter(allowed); if (!items.length) return "";
    return `<div class="nav-group"><div class="nav-h">${tt(g.group)}</div>${items.map((it) => {
      const b = it.v === "notifications" ? ER.unreadCount() : it.badge ? it.badge() : 0;
      return `<a href="${ER.href(it.v)}" class="nav-i ${S.route.name === it.v ? "on" : ""}" ${S.route.name === it.v ? 'aria-current="page"' : ""}>${ER.icon(it.icon)}<span>${tt("nav_" + it.v)}</span>${b ? `<span class="nav-b">${b}</span>` : ""}</a>`;
    }).join("")}</div>`;
  }).join("");
}
function banners() {
  let h = "";
  if (!ER.companyActive()) h += `<div class="banner bad">${tt("readOnly")}</div>`;
  else if (S.company.plan === "trial") {
    const d = ER.diffDays(ER.today(), ER.localDate(S.company.trial_ends_at));
    if (d <= 5) h += `<div class="banner">${tt("trialEndsIn", { n: Math.max(0, d) })}</div>`;
  }
  return h;
}
ER.render = () => {
  if (ER.hideTip) ER.hideTip();
  if (!S.session) return renderAuth();
  if (S.recovery) return renderNewPassword();
  if (!S.company) return renderSetup();
  S.route = ER.parseRoute();
  const view = ER.views[S.route.name] || ER.views.dashboard;
  if (!ER.navAllowed(S.route.name)) { S.route = { name: "dashboard", query: {} }; }
  let body;
  try { body = (ER.views[S.route.name] || view).render(S.route); } catch (e) { console.error(e); body = `<div class="banner bad">${esc(ER.errMsg(e))}</div>`; }
  const canAllBranches = !S.membership.branch_id;
  const scrollY = window.scrollY, sameRoute = ER._lastRoute === location.hash;
  $("#app").innerHTML = `
  <a class="skip" href="#main">${tt("skipToContent")}</a>
  <div class="layout ${S.navOpen ? "nav-open" : ""}">
    <aside class="sidebar" aria-label="${tt("menu")}">
      <div class="side-brand">${ER.icon("car", 24)}<span>${tt("appName")}</span></div>
      <nav>${navHtml()}</nav>
      <div class="side-foot">
        ${S.memberships.length > 1 ? `<label class="f"><span>${tt("company")}</span>${ER.select("co", S.memberships.map((m) => [m.company_id, m.companies.name]), S.company.id, 'data-change="switchCo"')}</label>` : ""}
        <button class="nav-i" data-act="logout">${ER.icon("logout")}<span>${tt("logout")}</span></button>
        <div class="muted small" dir="ltr">${esc(S.user.email || "")}</div>
      </div>
    </aside>
    <div class="scrim" data-act="toggleNav"></div>
    <div class="main-col">
      <header class="topbar">
        <button class="icon-btn only-mobile" data-act="toggleNav" aria-label="${tt("menu")}">${ER.icon("menu")}</button>
        <div class="co-name"><b>${esc(S.company.name)}</b><span class="muted small">${tt("role_" + S.role)}${S.membership.branch_id ? " · " + esc((ER.branchById(S.membership.branch_id) || {}).name || "") : ""}</span></div>
        ${S.branches.length > 1 ? `<select class="branch-sel" data-change="branch" aria-label="${tt("branch")}" ${canAllBranches ? "" : "disabled"}>
          ${canAllBranches ? `<option value="">${tt("allBranches")}</option>` : ""}${S.branches.map((b) => `<option value="${esc(b.id)}" ${S.branchFilter === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select>` : ""}
        <a class="icon-btn bell" href="${ER.href("notifications")}" aria-label="${tt("nav_notifications")}">${ER.icon("bell")}<span id="bellCount" class="bell-count hidden"></span></a>
        ${langChip()}
      </header>
      <main id="main" tabindex="-1">${banners()}${body}</main>
    </div>
    <nav class="bottom-nav" aria-label="${tt("menu")}">
      ${MOBILE_TABS.filter((v) => ER.navAllowed(v)).map((v) => { const it = NAV.flatMap((g) => g.items).find((x) => x.v === v);
        return `<a href="${ER.href(v)}" class="${S.route.name === v ? "on" : ""}" ${S.route.name === v ? 'aria-current="page"' : ""} aria-label="${tt("nav_" + v)}">${ER.icon(it.icon)}<span>${tt("navShort_" + v)}</span></a>`; }).join("")}
      <button data-act="toggleNav">${ER.icon("menu")}<span>${tt("more")}</span></button>
    </nav>
  </div>`;
  ER.updateBell();
  if (sameRoute) window.scrollTo(0, scrollY); else window.scrollTo(0, 0);
  ER._lastRoute = location.hash;
  const v = ER.views[S.route.name]; if (v && v.after) try { v.after(S.route); } catch (e) { console.error(e); }
  if (ER.mountMaps) ER.mountMaps().catch((e) => console.warn(e));
  // horizontal menus on phones (settings, tabs): keep the current item visible
  for (const el of document.querySelectorAll(".settings-nav a.on, .subtabs a.on")) {
    const bar = el.parentElement; if (bar && bar.scrollWidth > bar.clientWidth) el.scrollIntoView({ block: "nearest", inline: "center" });
  }
};

Object.assign(ER.actions, {
  lang: async () => {
    const signedIn = !!(S.session && S.user && S.company);
    if (!signedIn) S.langChosen = true; // saved to the account right after sign-in / company setup
    const p = ER.setLang(S.lang === "ar" ? "en" : "ar", signedIn ? "account" : "device");
    ER.render();
    const el = $("[data-act=lang]"); if (el) el.focus({ preventScroll: true }); // keep keyboard focus on the switch
    await p;
  },
  authMode: (el) => { S.authMode = el.dataset.m; S.authMsg = ""; renderAuth(); },
  logout: async () => { ER.closeSheet(); S.company = null; S.memberships = []; await sb.auth.signOut(); },
  toggleNav: () => { S.navOpen = !S.navOpen; ER.render(); },
  backToCompany: async () => { await ER.selectCompany(ER.lsGet("er_company")); ER.render(); },
  newCompany: () => { S.company = null; ER.closeSheet(); renderSetup(); },
});
Object.assign(ER.changes, {
  switchCo: async (el) => { await ER.selectCompany(el.value); ER.go("dashboard"); ER.loadNotifications(true); },
  branch: (el) => { S.branchFilter = el.value; ER.lsSet("er_branch", el.value || null); ER.invalidate(); ER.render(); },
});

// ---------------------------------------------------------------- boot
let starting = false;
async function start() {
  if (starting) return; starting = true;
  try {
    if (!S.session) { renderAuth(); return; }
    S.user = S.session.user;
    let pending = null; try { pending = sessionStorage.getItem("er_invite"); } catch { /* ignore */ }
    if (pending) {
      const { error } = await sb.rpc("accept_invitation", { p_token: pending, p_display_name: (S.user.user_metadata || {}).name || null });
      try { sessionStorage.removeItem("er_invite"); } catch { /* ignore */ }
      ER.toast(error ? ER.errMsg(error) : t("joined"), error ? "bad" : "ok");
    }
    await ER.loadMemberships();
    if (!S.memberships.length) { renderSetup(); return; }
    await ER.selectCompany(ER.lsGet("er_company"));
    await applyUserLang();
    // QR deep link: #/qr/<token> -> vehicle profile (only resolves for members of the owning company, via RLS)
    const r = ER.parseRoute();
    if (r.name === "qr" && r.id) {
      const { data } = await sb.from("cars").select("id, company_id").eq("qr_token", r.id).maybeSingle();
      if (data && data.company_id !== S.company.id) await ER.selectCompany(data.company_id);
      location.replace(data ? "#/vehicles/" + data.id : "#/vehicles");
    }
    ER.render();
    ER.loadNotifications(true);
  } catch (e) { ER.fail(e); renderAuth(); }
  finally { starting = false; }
}
ER.start = start;
// interface language after sign-in: a choice made on the sign-in screen just now is saved to the account; otherwise the
// account's saved preference wins (it follows the user across devices); then this device's last choice; then the company default
async function applyUserLang() {
  const saved = ER.normLang((S.user.user_metadata || {}).lang);
  // the interface switches at once; saving to the account happens in the background (never delays or blocks sign-in)
  if (S.langChosen) { S.langChosen = false; ER.setLang(S.lang, "account"); return; }
  const lang = saved || ER.normLang(ER.lsGet("er_lang")) || ER.normLang(S.company && S.company.locale) || "ar";
  if (lang !== S.lang || saved !== lang) ER.setLang(lang, saved ? "device" : "account");
}

async function boot() {
  applyLang();
  const params = new URLSearchParams(location.search);
  const inv = params.get("invite");
  if (inv) { try { sessionStorage.setItem("er_invite", inv); } catch { /* ignore */ } history.replaceState(null, "", location.pathname + location.hash); }
  const { data } = await sb.auth.getSession();
  S.session = data.session;
  sb.auth.onAuthStateChange((evt, session) => {
    const had = !!S.session; S.session = session;
    if (evt === "PASSWORD_RECOVERY") { S.recovery = true; setTimeout(ER.render, 0); return; }
    if (evt === "SIGNED_OUT" || (!had && session)) setTimeout(start, 0); // defer: avoid auth callback deadlock
  });
  window.addEventListener("hashchange", () => { if (S.company) { ER.closeSheet(); S.navOpen = false; ER.render(); $("#main") && $("#main").focus({ preventScroll: true }); } });
  window.addEventListener("offline", () => ER.toast(t("offline"), "bad"));
  setInterval(() => { if (S.company && document.visibilityState === "visible") ER.loadNotifications(true); }, 5 * 60 * 1000);
  await start();
  // offline cache for the website only (the Android app ships its files)
  if ("serviceWorker" in navigator && location.protocol === "https:" && !ER.isNative()) navigator.serviceWorker.register("sw.js").catch(() => {});
}
ER.boot = boot;
})();
