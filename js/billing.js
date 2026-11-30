// Subscription billing: plans & prices, invoices, bank-transfer and card (Stripe Checkout) payment, platform admin console.
// Active when the server has subscription_invoices (S.capabilities.billing).
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc;
const FEATURES = ["reports", "online_booking", "whatsapp_api", "gps", "multi_branch"];
const INV_BADGE = { open: "due", paid: "ok", void: "cancelled", failed: "expired" };
ER.redirect = (url) => { location.href = url; }; // replaced in tests
const priceText = (p, cycle) => { const v = cycle === "yearly" ? p.price_yearly : p.price_monthly;
  return v === null || v === undefined ? `<span class="muted">${tt("priceOnRequest")}</span>` : `<b dir="ltr">${esc(p.currency || "USD")} ${ER.fmtNum(v)}</b> <span class="muted">/ ${tt(cycle === "yearly" ? "perYear" : "perMonth")}</span>`; };
const limit = (n) => (n === null || n === undefined ? "∞" : n);

function invoiceDoc(inv, plan, settings, L = S.lang) {
  const co = S.company;
  return ER.inLang(L, () => `<div id="invDoc" class="doc receipt" dir="${ER.dir(L)}" lang="${L}"><div class="doc-head"><div><h2>${tt("appName")}</h2><div>${esc(settings.support_contact || "")}</div></div>
    <div class="doc-no">${tt("invoice")} <b>#${esc(inv.invoice_no)}</b><br>${ER.fmtDate(inv.created_at)}</div></div>
    <table>${[[t("company"), esc(co.name)], [t("billingEmail"), esc(co.billing_email || "")], [t("plan"), esc(ER.planName(plan, inv.plan_id)) + " — " + tt("cycle_" + inv.cycle)],
      [t("amount"), `<b dir="ltr">${esc(inv.currency)} ${ER.fmtNum(inv.amount)}</b>`], [t("status"), tt("invs_" + inv.status)],
      ...(inv.period_start ? [[t("period"), `${ER.fmtDate(inv.period_start)} → ${ER.fmtDate(inv.period_end)}`]] : []),
      ...(inv.paid_at ? [[t("paidOn"), ER.fmtDateTime(inv.paid_at)]] : [])].map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join("")}</table>
    ${inv.status === "open" && settings.bank_instructions ? `<h3>${tt("bankTransfer")}</h3><div class="terms">${esc(settings.bank_instructions)}</div><p>${tt("bankReference", { n: inv.invoice_no })}</p>` : ""}</div>`);
}

ER.billingSection = () => {
  setTimeout(billingReturn, 0);
  const { data, loading } = ER.useAsync("billing", async () => {
    const [plans, settings, invoices] = await Promise.all([
      sb.from("plans").select("*").eq("is_public", true).not("id", "in", "(trial,inactive)").order("sort"),
      sb.from("platform_settings").select("*").maybeSingle(),
      sb.from("subscription_invoices").select("*").eq("company_id", S.company.id).order("created_at", { ascending: false }).limit(100),
    ]);
    return { plans: ER.check(plans) || [], settings: ER.check(settings) || {}, invoices: ER.check(invoices) || [] };
  });
  if (loading) return ER.loading();
  if (!data || data.__error) return "";
  const cycle = S.billCycle || "monthly", owner = ER.isOwner();
  const open = data.invoices.find((i) => i.status === "open");
  const openPlan = open && data.plans.find((p) => p.id === open.plan_id);
  return `<div class="card"><div class="row between"><h3>${tt("choosePlan")}</h3>${ER.segm("billCycle", [["monthly", t("cycle_monthly")], ["yearly", t("cycle_yearly")]], cycle)}</div>
    <div class="plans">${data.plans.map((p) => { const cur = S.company.plan === p.id || (S.company.plan === "pro" && p.id === "professional");
      const priced = (cycle === "yearly" ? p.price_yearly : p.price_monthly) !== null && (cycle === "yearly" ? p.price_yearly : p.price_monthly) !== undefined;
      return `<div class="plan ${cur ? "current" : ""}"><h4>${esc(ER.planName(p))} ${cur ? ER.badge("ok", t("currentPlan")) : ""}</h4><div class="price">${priceText(p, cycle)}</div>
        <ul class="plain small"><li>${tt("nav_vehicles")}: ${limit(p.max_vehicles)}</li><li>${tt("members")}: ${limit(p.max_users)}</li><li>${tt("nav_branches")}: ${limit(p.max_branches)}</li>
        ${FEATURES.map((f) => `<li>${(p.features || []).includes(f) ? "✓" : "✗"} ${tt("feat_" + f)}</li>`).join("")}</ul>
        ${owner && priced ? `<button class="btn sm ${cur ? "sec" : ""} block" data-act="choosePlan" data-plan="${esc(p.id)}" data-cycle="${cycle}">${tt(cur ? "renewPlan" : "choosePlanBtn")}</button>` : ""}</div>`; }).join("")}</div>
    ${owner ? "" : `<p class="muted small">${tt("ownerManagesBilling")}</p>`}
    ${data.settings.support_contact ? `<p class="muted small">${tt("billingSupport")}: ${esc(data.settings.support_contact)}</p>` : ""}</div>
  ${open ? `<div class="card"><h3>${tt("openInvoice")} #${esc(open.invoice_no)}</h3>
    <p>${esc(ER.planName(openPlan, open.plan_id))} — ${tt("cycle_" + open.cycle)} · <b dir="ltr">${esc(open.currency)} ${ER.fmtNum(open.amount)}</b></p>
    ${data.settings.bank_instructions ? `<details open><summary>${tt("bankTransfer")}</summary><div class="terms">${esc(data.settings.bank_instructions)}</div><p class="small">${tt("bankReference", { n: open.invoice_no })}</p></details>` : ""}
    <div class="row gap-s">${data.settings.card_payments_enabled && owner ? `<button class="btn" data-act="payByCard" data-id="${esc(open.id)}">💳 ${tt("payByCard")}</button>` : ""}
      <button class="btn sec" data-act="printInvoice" data-id="${esc(open.id)}">🖨 ${tt("print")}</button></div>
    <p class="muted small">${tt(data.settings.card_payments_enabled ? "activationAfterPayment" : "activationAfterTransfer")}</p></div>` : ""}
  ${owner ? `<form class="form card" id="billingEmailForm"><div class="grid2">${ER.field(t("billingEmail"), `<input name="billing_email" type="email" maxlength="120" dir="ltr" value="${esc(S.company.billing_email || "")}">`)}</div>
    <div class="row end"><button class="btn sm" type="submit">${tt("save")}</button></div></form>` : ""}
  <div class="card"><h3>${tt("invoices")}</h3>${ER.table("myInvoices", { rows: data.invoices, empty: t("noInvoices"), defaultSort: ["created_at", -1],
    cols: [{ key: "invoice_no", label: "#", cls: "num" }, { key: "created_at", label: t("date"), render: (i) => ER.fmtDate(i.created_at) },
      { key: "plan_id", label: t("plan"), render: (i) => esc(ER.planName(data.plans.find((p) => p.id === i.plan_id), i.plan_id)) + " · " + tt("cycle_" + i.cycle) },
      { key: "amount", label: t("amount"), render: (i) => `<span dir="ltr">${esc(i.currency)} ${ER.fmtNum(i.amount)}</span>`, cls: "num" },
      { key: "status", label: t("status"), render: (i) => ER.badge(INV_BADGE[i.status], t("invs_" + i.status)) },
      { key: "period", label: t("period"), render: (i) => (i.period_start ? `${ER.fmtDate(i.period_start)} → ${ER.fmtDate(i.period_end)}` : "—"), sort: false },
      { key: "act", label: "", sort: false, render: (i) => `<button class="btn xs ghost" data-act="printInvoice" data-id="${esc(i.id)}" aria-label="${tt("print")}">🖨</button>` }] })}</div>`;
};

Object.assign(ER.actions, {
  billCycle: (el) => { S.billCycle = el.dataset.v; ER.render(); },
  choosePlan: async (el) => {
    const p = ((S.cache.billing || {}).plans || []).find((x) => x.id === el.dataset.plan) || { name: el.dataset.plan };
    if (!(await ER.confirm({ title: t("confirmPlan"), message: t("confirmPlanMsg", { plan: ER.planName(p), cycle: t("cycle_" + el.dataset.cycle) }), confirmText: t("createInvoice") }))) return;
    ER.check(await sb.rpc("request_subscription", { p_company: S.company.id, p_plan: el.dataset.plan, p_cycle: el.dataset.cycle }));
    ER.invalidate("billing"); ER.toast(t("invoiceCreated"), "ok"); ER.render();
  },
  payByCard: async (el) => {
    el.disabled = true;
    try {
      const { data, error } = await sb.functions.invoke("billing", { body: { invoice_id: el.dataset.id, return_url: location.origin + location.pathname + "#/settings/subscription" } });
      if (error || !data || !data.url) throw new Error((data && data.error) || (error && error.message) || t("error"));
      ER.redirect(data.url);
    } finally { el.disabled = false; }
  },
  printInvoice: async (el) => {
    const b = S.cache.billing || {}; let inv = (b.invoices || []).find((i) => i.id === el.dataset.id);
    if (!inv) inv = ER.check(await sb.from("subscription_invoices").select("*").eq("id", el.dataset.id).single());
    // preview in the chosen document language (default: interface language), then print
    const L = ER.docLang(el);
    ER.sheet(`${t("invoice")} #${inv.invoice_no}`, `${ER.docLangBar("printInvoice", { id: inv.id }, L)}${invoiceDoc(inv, (b.plans || []).find((p) => p.id === inv.plan_id), b.settings || {}, L)}
      <div class="row mt-s"><button class="btn" data-act="printEl" data-el="invDoc">🖨 ${tt("print")}</button></div>`);
  },
});
ER.forms.billingEmailForm = async (f) => {
  const v = ER.optStr(f.billing_email.value);
  if (v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) throw new Error(t("invalidEmail"));
  ER.check(await sb.from("companies").update({ billing_email: v }).eq("id", S.company.id)); await ER.refreshCompany(); ER.toast(t("saved"), "ok"); ER.render();
};
// returning from Stripe Checkout
// Stripe sends the user back with a full page load (…#/settings/subscription?billing=success|cancelled), so this runs
// from the subscription page render as well as on in-app hash changes; each return is handled once.
function billingReturn() {
  const q = ER.parseRoute().query; if (!q.billing || !S.company || S.billingReturnSeen === location.hash) return;
  S.billingReturnSeen = location.hash;
  ER.toast(t(q.billing === "success" ? "paymentReceivedActivating" : "paymentCancelled"), q.billing === "success" ? "ok" : "bad");
  if (q.billing === "success") setTimeout(async () => { ER.invalidate("billing"); await ER.refreshCompany(); ER.render(); }, 4000);
}
window.addEventListener("hashchange", billingReturn);

// ---------------------------------------------------------------- platform admin console
ER.adminBillingView = (tab) => {
  if (tab === "invoices") {
    const st = S.route.query.status || "open";
    const { data, loading } = ER.useAsync("adminInv:" + st, async () => ER.check(await sb.rpc("admin_invoices", { p_status: st === "all" ? null : st })) || []);
    if (loading) return ER.loading();
    return `<div class="chips">${["open", "paid", "void", "all"].map((k) => `<a class="chip ${st === k ? "on" : ""}" href="${ER.href("admin/invoices?status=" + k)}">${tt(k === "all" ? "all" : "invs_" + k)}</a>`).join("")}</div>
    ${ER.table("adminInv", { rows: data || [], search: (i) => [i.company_name, i.invoice_no, i.provider_ref].join(" "), exportName: "invoices", empty: t("noInvoices"), defaultSort: ["created_at", -1],
      cols: [{ key: "invoice_no", label: "#", cls: "num" }, { key: "company_name", label: t("company") }, { key: "plan_id", label: t("plan"), render: (i) => `${esc(i.plan_id)} · ${tt("cycle_" + i.cycle)}` },
        { key: "amount", label: t("amount"), render: (i) => `<span dir="ltr">${esc(i.currency)} ${ER.fmtNum(i.amount)}</span>`, cls: "num" },
        { key: "status", label: t("status"), render: (i) => `${ER.badge(INV_BADGE[i.status], t("invs_" + i.status))}${i.paid_note ? `<div class="muted small">${esc(i.paid_note)}</div>` : ""}` },
        { key: "provider", label: t("paymentMethod"), render: (i) => esc(i.provider) + (i.provider_ref ? ` <span class="muted small" dir="ltr">${esc(i.provider_ref)}</span>` : "") },
        { key: "created_at", label: t("date"), render: (i) => ER.fmtDate(i.created_at) },
        { key: "act", label: "", sort: false, render: (i) => i.status === "open" ? `<div class="row gap-s nowrap"><button class="btn xs" data-act="invPaid" data-id="${esc(i.id)}">${tt("markPaid")}</button>
          <button class="btn xs danger-ghost" data-act="invVoid" data-id="${esc(i.id)}">${tt("void")}</button></div>` : "" }] })}`;
  }
  if (tab === "plans") {
    const { data, loading } = ER.useAsync("adminPlans", async () => ER.check(await sb.from("plans").select("*").order("sort")) || []);
    if (loading) return ER.loading();
    return `<p class="muted small">${tt("plansHint")}</p>${(data || []).filter((p) => p.id !== "inactive").map((p) => `<form class="form card" id="planEdit-${esc(p.id)}" data-plan="${esc(p.id)}">
      <h3>${esc(ER.planName(p))} <span class="muted small">${esc(p.id)}</span></h3><div class="grid3">
      ${ER.field(t("priceMonthly"), `<input name="pm" type="number" min="0" step="0.01" value="${esc(p.price_monthly ?? "")}">`, { hint: t("emptyOnRequest") })}
      ${ER.field(t("priceYearly"), `<input name="py" type="number" min="0" step="0.01" value="${esc(p.price_yearly ?? "")}">`)}
      ${ER.field(t("currency"), `<input name="cur" maxlength="3" pattern="[A-Za-z]{3}" dir="ltr" value="${esc(p.currency || "USD")}">`)}
      ${ER.field(t("maxVehicles"), `<input name="mv" type="number" min="0" value="${esc(p.max_vehicles ?? "")}">`, { hint: t("emptyUnlimited") })}
      ${ER.field(t("maxUsers"), `<input name="mu" type="number" min="0" value="${esc(p.max_users ?? "")}">`)}
      ${ER.field(t("maxBranches"), `<input name="mb" type="number" min="0" value="${esc(p.max_branches ?? "")}">`)}</div>
      <div class="checks">${FEATURES.map((f) => `<label class="check"><input type="checkbox" name="feat" value="${f}" ${(p.features || []).includes(f) ? "checked" : ""}> ${tt("feat_" + f)}</label>`).join("")}</div>
      <div class="row end"><button class="btn sm" type="submit">${tt("save")}</button></div></form>`).join("")}`;
  }
  const { data, loading } = ER.useAsync("platformSettings", async () => ER.check(await sb.from("platform_settings").select("*").maybeSingle()) || {});
  if (loading) return ER.loading();
  const ps = data || {};
  return `<form class="form card" id="platformForm">
    <label class="check"><input type="checkbox" name="card" ${ps.card_payments_enabled ? "checked" : ""}> ${tt("cardPaymentsEnabled")}</label>
    <p class="muted small">${tt("cardPaymentsHint")}</p>
    ${ER.field(t("bankInstructions"), `<textarea name="bank" maxlength="2000" rows="5">${esc(ps.bank_instructions || "")}</textarea>`, { hint: t("bankInstructionsHint") })}
    ${ER.field(t("supportContact"), `<input name="support" maxlength="200" value="${esc(ps.support_contact || "")}">`)}
    <div class="row end"><button class="btn" type="submit">${tt("save")}</button></div></form>`;
};
Object.assign(ER.actions, {
  invPaid: async (el) => {
    const note = await ER.confirm({ title: t("markPaid"), message: t("markPaidMsg"), confirmText: t("markPaid"), reason: true, reasonLabel: t("paymentReference") });
    if (!note) return;
    ER.check(await sb.rpc("admin_mark_invoice_paid", { p_invoice: el.dataset.id, p_note: note })); ER.invalidate("adminInv"); ER.invalidate("adminCos"); ER.invalidate("billing"); await ER.refreshCompany(); ER.toast(t("saved"), "ok"); ER.render();
  },
  invVoid: async (el) => {
    const note = await ER.confirm({ title: t("voidInvoice"), danger: true, confirmText: t("void"), reason: true });
    if (!note) return;
    ER.check(await sb.rpc("admin_void_invoice", { p_invoice: el.dataset.id, p_note: note })); ER.invalidate("adminInv"); ER.invalidate("billing"); ER.render();
  },
});
ER.forms.platformForm = async (f) => {
  ER.check(await sb.rpc("admin_update_platform_settings", { p_card: f.card.checked, p_bank: f.bank.value, p_support: f.support.value }));
  ER.invalidate("platformSettings"); ER.invalidate("billing"); ER.toast(t("saved"), "ok");
};
document.addEventListener("submit", async (e) => {
  const f = e.target; if (!f.id || !f.id.startsWith("planEdit-")) return; e.preventDefault();
  try {
    const n = (x) => (f.elements[x].value === "" ? null : Number(f.elements[x].value));
    ER.check(await sb.rpc("admin_update_plan", { p_plan: f.dataset.plan, p_price_monthly: n("pm"), p_price_yearly: n("py"), p_currency: (f.cur.value || "USD").toUpperCase(),
      p_max_vehicles: n("mv"), p_max_users: n("mu"), p_max_branches: n("mb"), p_features: ER.$$("input[name=feat]:checked", f).map((x) => x.value) }));
    ER.invalidate("adminPlans"); ER.invalidate("billing"); ER.toast(t("saved"), "ok");
  } catch (err) { ER.fail(err); }
});
})();
