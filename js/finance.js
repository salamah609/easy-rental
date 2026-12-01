// Finance: summary KPIs, payments ledger, expenses, outstanding balances, deposits held. Also the shared chart kit.
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc, num = ER.num, calc = ER.calc;

// ---------------------------------------------------------------- chart kit (HTML, RTL-friendly, hover tooltips + table view)
// Horizontal bars, one series. Negative values use the "critical" status color and grow from the same baseline.
ER.hbar = (rows, { value, label, fmt = ER.moneyText, href, title, max: maxIn } = {}) => {
  if (!rows.length) return `<p class="muted">${tt("nothing")}</p>`;
  const max = maxIn || Math.max(...rows.map((r) => Math.abs(num(value(r)))), 1);
  return `<figure class="chart hbar" ${title ? `aria-label="${esc(title)}"` : ""}>${rows.map((r) => { const v = num(value(r)); const w = Math.max(0.5, (Math.abs(v) / max) * 100);
    return `<div class="hb-row" data-tip="${esc(label(r))}: ${esc(fmt(v))}"><div class="hb-l">${href ? `<a href="${esc(href(r))}">${esc(label(r))}</a>` : esc(label(r))}</div>
      <div class="hb-track"><span class="hb-bar ${v < 0 ? "neg" : ""}" style="width:${w}%"></span></div><div class="hb-v" dir="ltr">${esc(fmt(v))}</div></div>`; }).join("")}
    <details class="tbl-view"><summary>${tt("viewAsTable")}</summary><table class="tbl compact">${rows.map((r) => `<tr><td>${esc(label(r))}</td><td dir="ltr">${esc(fmt(value(r)))}</td></tr>`).join("")}</table></details></figure>`;
};
// Columns over time, up to 2 series (fixed categorical order: series-1, series-2). One axis, shared scale.
ER.columns = (points, series, { fmt = ER.moneyText, title } = {}) => {
  if (!points.length) return `<p class="muted">${tt("nothing")}</p>`;
  const max = Math.max(1, ...points.flatMap((p) => series.map((s) => Math.max(0, num(p[s.key])))));
  const ticks = [1, 0.5, 0].map((f) => `<div class="col-tick" style="bottom:${f * 100}%"><span dir="ltr">${esc(ER.fmtNum(max * f, 0))}</span></div>`).join("");
  return `<figure class="chart cols" ${title ? `aria-label="${esc(title)}"` : ""}>
    ${series.length > 1 ? `<div class="legend">${series.map((s, i) => `<span><i class="sw s${i + 1}"></i>${esc(s.label)}</span>`).join("")}</div>` : ""}
    <div class="col-plot">${ticks}<div class="col-groups">${points.map((p) => `<div class="col-g" data-tip="${esc(p.label)} — ${series.map((s) => `${s.label}: ${fmt(p[s.key])}`).join(" · ")}">
      <div class="col-bars">${series.map((s, i) => `<span class="col-b s${i + 1}" style="height:${(Math.max(0, num(p[s.key])) / max) * 100}%"></span>`).join("")}</div>
      <div class="col-x">${esc(p.short || p.label)}</div></div>`).join("")}</div></div>
    <details class="tbl-view"><summary>${tt("viewAsTable")}</summary><table class="tbl compact"><thead><tr><th></th>${series.map((s) => `<th>${esc(s.label)}</th>`).join("")}</tr></thead>
      <tbody>${points.map((p) => `<tr><td>${esc(p.label)}</td>${series.map((s) => `<td dir="ltr">${esc(fmt(p[s.key]))}</td>`).join("")}</tr>`).join("")}</tbody></table></details></figure>`;
};
// floating tooltip for any [data-tip]
const tip = document.createElement("div"); tip.className = "viz-tip hidden"; tip.setAttribute("role", "tooltip");
document.addEventListener("DOMContentLoaded", () => document.body.appendChild(tip));
const placeTip = (e) => { tip.style.left = Math.max(8, Math.min(e.clientX + 12, window.innerWidth - tip.offsetWidth - 8)) + "px"; tip.style.top = (e.clientY + 14) + "px"; };
document.addEventListener("pointerover", (e) => { const el = e.target.closest("[data-tip]"); if (!el || e.pointerType === "touch") return; tip.textContent = el.dataset.tip; tip.classList.remove("hidden"); placeTip(e); });
document.addEventListener("pointermove", (e) => { if (!tip.classList.contains("hidden")) placeTip(e); });
ER.hideTip = () => tip.classList.add("hidden");
document.addEventListener("pointerout", (e) => { if (e.target.closest("[data-tip]") && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest("[data-tip]"))) tip.classList.add("hidden"); });
ER.monthLabel = (ym, short) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString(ER.intlLocale(), short ? { month: "short" } : { month: "long", year: "numeric" }); };

// ---------------------------------------------------------------- period filter
ER.periodOf = (q) => {
  const today = ER.today(), y = today.slice(0, 4), m = today.slice(0, 7);
  const p = q.period || "month";
  if (p === "custom" && q.from && q.to) return { p, from: q.from, to: q.to };
  if (p === "today") return { p, from: today, to: today };
  if (p === "last_month") { const d = new Date(Number(y), Number(today.slice(5, 7)) - 2, 1); const f = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
    const e = new Date(d.getFullYear(), d.getMonth() + 1, 0); return { p, from: f, to: `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, "0")}-${String(e.getDate()).padStart(2, "0")}` }; }
  if (p === "year") return { p, from: y + "-01-01", to: today };
  if (p === "12m") { const d = new Date(Number(y), Number(today.slice(5, 7)) - 12, 1); return { p, from: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`, to: today }; }
  return { p: "month", from: m + "-01", to: today };
};
ER.periodBar = (base, per) => `<form class="toolbar period" data-base="${esc(base)}" id="periodForm">
  ${ER.segm("period", [["today", t("today")], ["month", t("thisMonth")], ["last_month", t("lastMonth")], ["year", t("thisYear")], ["12m", t("last12m")]], per.p)}
  <label class="inline">${tt("from")} <input type="date" name="from" value="${esc(per.from)}"></label><label class="inline">${tt("to")} <input type="date" name="to" value="${esc(per.to)}"></label>
  <button class="btn sm sec" type="submit">${tt("apply")}</button></form>`;
ER.actions.period = (el) => { const base = el.closest("form").dataset.base; ER.go(`${base}?period=${el.dataset.v}`); };
ER.forms.periodForm = (f) => ER.go(`${f.dataset.base}?period=custom&from=${f.from.value}&to=${f.to.value}`);

// ---------------------------------------------------------------- finance page
function viewFinance(route) {
  const fullView = ER.can("finance.view");
  const inst = S.capabilities && S.capabilities.installments ? [["installments", t("installments")]] : [];
  const tabs = fullView ? [["overview", t("overview")], ["payments", t("payments")], ["expenses", t("expenses")], ["outstanding", t("outstanding")], ...inst, ["deposits", t("depositsHeld")], ["credits", t("customerCredits")]]
    : [["payments", t("payments")], ["outstanding", t("outstanding")], ...inst, ["deposits", t("depositsHeld")], ["credits", t("customerCredits")]];
  const tab = route.id || tabs[0][0];
  const per = ER.periodOf(route.query);
  const base = "finance/" + tab;
  let body = "";
  if (tab === "overview") body = financeOverview(per);
  else if (tab === "payments") body = paymentsTab(per);
  else if (tab === "expenses") body = expensesTab(per);
  else if (tab === "outstanding") body = outstandingTab();
  else if (tab === "installments") body = ER.financeInstallmentsTab();
  else if (tab === "credits") body = ER.financeCreditsTab();
  else body = depositsTab();
  const qs = location.hash.includes("?") ? "?" + location.hash.split("?")[1] : "";
  return `<div class="page-head"><h1>${tt("nav_finance")}</h1>${tab === "expenses" && ER.canWrite("finance.manage") ? `<button class="btn" data-act="expForm">＋ ${tt("addExpense")}</button>` : ""}</div>
  ${["overview", "payments", "expenses"].includes(tab) ? ER.periodBar(base, per) : ""}
  <nav class="subtabs" role="tablist">${tabs.map(([k, l]) => `<a role="tab" class="${k === tab ? "on" : ""}" aria-selected="${k === tab}" href="${ER.href("finance/" + k + qs)}">${esc(l)}</a>`).join("")}</nav>
  <section class="tab-body">${body}</section>`;
}

ER.financeSummary = (per) => ER.useAsync(`fin:${per.from}:${per.to}:${S.branchFilter}`, async () =>
  ER.check(await sb.rpc("finance_summary", { p_company: S.company.id, p_from: per.from, p_to: per.to, p_branch: S.branchFilter || null })));

function financeOverview(per) {
  const { data: f, loading } = ER.financeSummary(per);
  if (loading) return ER.loading();
  if (!f || f.__error) return "";
  const cats = Object.entries(f.expenses_by_category || {}).map(([k, v]) => ({ k, v })).sort((a, b) => b.v - a.v);
  return `<div class="kpis">
    ${ER.kpi(t("revenueEarned"), ER.money(f.revenue_earned), { sub: tt(f.recognition === "daily" ? "revenueDailyHint" : "revenueEarnedHint") })}
    ${ER.kpi(t("collected"), ER.money(f.collected), { sub: `${tt("today")}: ${ER.moneyText(f.collected_today)}` })}
    ${ER.kpi(t("expenses"), ER.money(f.expenses))}
    ${ER.kpi(t("netProfit"), ER.money(f.net_profit), { cls: num(f.net_profit) < 0 ? "neg" : "pos", sub: tt("netProfitHint") })}
    ${ER.kpi(t("outstanding"), ER.money(f.outstanding), { cls: num(f.outstanding) > 0 ? "warn" : "", href: ER.href("finance/outstanding"), sub: `${f.outstanding_count} ${tt("rentals")}` })}
    ${ER.kpi(t("depositsHeld"), ER.money(f.deposits_held), { href: ER.href("finance/deposits"), sub: tt("liabilityNotRevenue") })}
    ${f.installments_overdue !== undefined ? ER.kpi(t("instOverdue"), ER.money(f.installments_overdue), { cls: num(f.installments_overdue) > 0 ? "neg" : "", href: ER.href("finance/installments"), sub: `${f.installments_overdue_count} ${tt("rentals")}` }) : ""}
    ${f.customer_credits !== undefined ? ER.kpi(t("customerCredits"), ER.money(f.customer_credits), { href: ER.href("finance/credits") }) : ""}
    ${ER.kpi(t("cashBalance"), ER.money(f.cash_balance), { cls: num(f.cash_balance) < 0 ? "neg" : "" })}
    ${ER.kpi(t("bankBalance"), ER.money(f.bank_balance), { cls: num(f.bank_balance) < 0 ? "neg" : "" })}
  </div>
  ${num(f.vehicle_purchases) || num(f.unpaid_expenses) ? `<p class="muted small">${tt("vehiclePurchases")}: ${ER.moneyText(f.vehicle_purchases)} (${tt("capexNote")}) · ${tt("unpaidExpenses")}: ${ER.moneyText(f.unpaid_expenses)}</p>` : ""}
  <div class="grid-2">
    <div class="card"><h3>${tt("revenueVsExpenses")}</h3>${ER.columns((f.monthly || []).map((m) => ({ label: ER.monthLabel(m.month), short: ER.monthLabel(m.month, true), revenue: m.revenue, expenses: m.expenses })),
      [{ key: "revenue", label: t("revenueEarned") }, { key: "expenses", label: t("expenses") }], { title: t("revenueVsExpenses") })}</div>
    <div class="card"><h3>${tt("expensesByCategory")}</h3>${ER.hbar(cats, { value: (c) => c.v, label: (c) => t("exp_" + c.k), title: t("expensesByCategory") })}</div>
  </div>
  <div class="card"><h3>${tt("collectedByMethod")}</h3>${ER.hbar(Object.entries(f.by_method || {}).map(([k, v]) => ({ k, v })), { value: (x) => x.v, label: (x) => t("pm_" + x.k) })}</div>`;
}

function paymentsTab(per) {
  const { data, loading } = ER.useAsync(`finPay:${per.from}:${per.to}:${S.branchFilter}`, async () => {
    let q = sb.from("payments").select("*").eq("company_id", S.company.id).gte("paid_at", ER.dayStart(per.from))
      .lt("paid_at", ER.dayStart(ER.addDays(per.to, 1))).order("paid_at", { ascending: false }).limit(5000);
    if (S.branchFilter) q = q.eq("branch_id", S.branchFilter);
    return ER.check(await q);
  });
  if (loading) return ER.loading();
  const rows = (data && !data.__error) ? data : [];
  const l = calc.ledger(rows);
  return `<div class="kpis sm">${ER.kpi(t("collected"), ER.money(l.paid - rows.filter((p) => p.kind === "deposit_applied" && !p.voided_at).reduce((s, p) => s + num(p.amount_base), 0)))}
    ${ER.kpi(t("cashIn"), ER.money(l.cashIn))}${ER.kpi(t("transactions"), rows.length)}</div>
  ${ER.paymentsTable("finPayments", rows, { search: true })}`;
}

function expensesTab(per) {
  const { data, loading } = ER.useAsync(`finExp:${per.from}:${per.to}:${S.branchFilter}`, async () => {
    let q = sb.from("expenses").select("*").eq("company_id", S.company.id).gte("expense_date", per.from).lte("expense_date", per.to).order("expense_date", { ascending: false }).limit(5000);
    if (S.branchFilter) q = q.eq("branch_id", S.branchFilter);
    return ER.check(await q);
  });
  if (loading) return ER.loading();
  const rows = (data && !data.__error) ? data : [];
  const valid = rows.filter((e) => !e.voided_at);
  return `<div class="kpis sm">${ER.kpi(t("expenses"), ER.money(valid.filter((e) => e.category !== "vehicle_purchase").reduce((s, e) => s + num(e.amount_base), 0)))}
    ${ER.kpi(t("vehiclePurchases"), ER.money(valid.filter((e) => e.category === "vehicle_purchase").reduce((s, e) => s + num(e.amount_base), 0)))}${ER.kpi(t("transactions"), valid.length)}</div>
  ${ER.table("finExpenses", { rows, rowAct: "expForm", exportName: "expenses", defaultSort: ["expense_date", -1], empty: t("noExpenses"),
    search: (e) => [t("exp_" + e.category), e.vendor, e.description, e.employee_name, ER.carName(ER.carById(e.car_id))].join(" "),
    cols: [
      { key: "expense_date", label: t("date"), render: (e) => ER.fmtDate(e.expense_date) },
      { key: "category", label: t("category"), render: (e) => `${tt("exp_" + e.category)}${e.source_type ? ` <span class="badge b-mut">${tt("auto")}</span>` : ""}`, csv: (e) => t("exp_" + e.category) },
      { key: "car", label: t("vehicle"), render: (e) => (e.car_id ? ER.carLabel(ER.carById(e.car_id)) : "—"), sort: (e) => ER.carName(ER.carById(e.car_id)), csv: (e) => (e.car_id ? ER.carName(ER.carById(e.car_id)) : "") },
      { key: "vendor", label: t("vendor"), render: (e) => esc(e.vendor || e.employee_name || "—") },
      { key: "description", label: t("description"), render: (e) => esc(e.description || "—") },
      { key: "method", label: t("paymentMethod"), render: (e) => tt("pm_" + e.method) },
      { key: "amount", label: t("amount"), render: (e) => `${ER.money(e.amount, e.currency)}${e.currency !== ER.baseCur() ? `<div class="muted small">= ${ER.moneyText(e.amount_base)}</div>` : ""}`, cls: "num", sort: (e) => num(e.amount_base), csv: (e) => `${e.amount} ${e.currency}` },
      { key: "state", label: t("status"), render: (e) => e.voided_at ? ER.badge("cancelled", t("voided")) : "", sort: (e) => (e.voided_at ? 1 : 0), csv: (e) => (e.voided_at ? "void" : "") },
    ] })}`;
}

function outstandingTab() {
  const { data, loading } = ER.useAsync(`finOut:${S.branchFilter}`, async () => {
    let q = sb.from("rentals").select("id, contract_no, customer_id, customer_name, customer_phone, car_id, total, paid_total, returned_at, actual_return_at, return_due_at, pickup_at, status, branch_id, deposit_held, rental_amount, discount, charges, extra_km_charge, late_fee, daily_rate, start_date, due_date")
      .eq("company_id", S.company.id).eq("status", "returned").gt("total", 0).order("returned_at", { ascending: true }).limit(5000);
    if (S.branchFilter) q = q.eq("branch_id", S.branchFilter);
    return ER.check(await q).filter((r) => num(r.total) - num(r.paid_total) > 0.009);
  });
  if (loading) return ER.loading();
  const rows = (data && !data.__error) ? data : [];
  return `<div class="kpis sm">${ER.kpi(t("outstanding"), ER.money(rows.reduce((s, r) => s + ER.balance(r), 0)), { cls: "warn" })}${ER.kpi(t("rentals"), rows.length)}</div>
  ${ER.table("finOutstanding", { rows, rowAct: "openRental", exportName: "outstanding", defaultSort: ["returned_at", 1], empty: t("noOutstanding"),
    search: (r) => [r.contract_no, r.customer_name, r.customer_phone].join(" "),
    cols: [
      { key: "contract_no", label: "#", cls: "num" },
      { key: "customer_name", label: t("customer"), render: (r) => `${esc(r.customer_name)} <span class="muted small" dir="ltr">${esc(r.customer_phone || "")}</span>` },
      { key: "returned_at", label: t("returnedAt"), render: (r) => ER.fmtDate(r.returned_at) },
      { key: "age", label: t("daysOverdue"), render: (r) => esc(ER.diffDays(r.returned_at, ER.today())), sort: (r) => ER.diffDays(r.returned_at, ER.today()), cls: "num" },
      { key: "total", label: t("total"), render: (r) => ER.money(r.total), cls: "num" },
      { key: "paid_total", label: t("paid"), render: (r) => ER.money(r.paid_total), cls: "num" },
      { key: "balance", label: t("balance"), render: (r) => `<b class="neg">${ER.money(ER.balance(r))}</b>`, sort: (r) => ER.balance(r), cls: "num", csv: (r) => ER.balance(r) },
      { key: "act", label: "", sort: false, csv: () => "", render: (r) => r.customer_phone ? `<button class="btn xs sec" data-act="sendMsg" data-key="payment_reminder" data-id="${esc(r.id)}">💬 ${tt("remind")}</button>` : "" },
    ] })}`;
}

function depositsTab() {
  const { data, loading } = ER.useAsync(`finDep:${S.branchFilter}`, async () => {
    let q = sb.from("rentals").select("id, contract_no, customer_name, customer_phone, car_id, status, deposit, deposit_held, return_due_at, actual_return_at, branch_id")
      .eq("company_id", S.company.id).gt("deposit_held", 0).order("return_due_at").limit(5000);
    if (S.branchFilter) q = q.eq("branch_id", S.branchFilter);
    return ER.check(await q);
  });
  if (loading) return ER.loading();
  const rows = (data && !data.__error) ? data : [];
  return `<p class="muted small">${tt("depositsHint")}</p><div class="kpis sm">${ER.kpi(t("depositsHeld"), ER.money(rows.reduce((s, r) => s + num(r.deposit_held), 0)))}${ER.kpi(t("rentals"), rows.length)}</div>
  ${ER.table("finDeposits", { rows, rowAct: "openRental", exportName: "deposits", empty: t("nothing"),
    cols: [
      { key: "contract_no", label: "#", cls: "num" }, { key: "customer_name", label: t("customer") },
      { key: "car", label: t("vehicle"), render: (r) => ER.carLabel(ER.carById(r.car_id)), sort: false },
      { key: "status", label: t("status"), render: (r) => ER.badge(ER.rentalState(r)) },
      { key: "deposit_held", label: t("depositHeld"), render: (r) => ER.money(r.deposit_held), cls: "num" },
    ] })}`;
}

// ---------------------------------------------------------------- expense form
const EXP_CATS = ["registration", "cleaning", "salary", "fuel", "rent", "utilities", "marketing", "vehicle_purchase", "tax", "fines", "other"];
ER.actions.expForm = async (el) => {
  let e = { expense_date: ER.today(), category: "other", currency: ER.baseCur(), method: "cash", branch_id: S.branchFilter || "" };
  if (el.dataset.id) e = ER.check(await sb.from("expenses").select("*").eq("id", el.dataset.id).single());
  const linked = !!e.source_type; const ro = linked || !ER.canWrite("finance.manage") || !!e.voided_at;
  const v = (k) => esc(e[k] ?? "");
  ER.sheet(e.id ? t("expense") : t("addExpense"), `<form class="form" id="expForm" data-id="${esc(e.id || "")}">
    ${linked ? `<div class="info-box">${tt("linkedExpense_" + e.source_type)}</div>` : ""}${e.voided_at ? `<div class="banner bad">${tt("voided")}: ${esc(e.void_reason || "")}</div>` : ""}
    <fieldset ${ro ? "disabled" : ""}><div class="grid3">
      ${ER.field(t("category"), ER.select("category", (linked ? [e.category] : EXP_CATS).map((c) => [c, t("exp_" + c)]), e.category), { req: true })}
      ${ER.field(t("date"), `<input type="date" name="expense_date" required value="${v("expense_date")}">`, { req: true })}
      ${ER.field(t("paymentMethod"), ER.select("method", ER.methods(true), e.method))}
      ${ER.field(t("vehicle"), ER.select("car_id", [["", t("noVehicle")], ...ER.carOptions(e.car_id)], e.car_id))}
      ${S.branches.length > 1 ? ER.field(t("branch"), ER.select("branch_id", [["", "—"], ...S.branches.map((b) => [b.id, b.name])], e.branch_id)) : ""}
      ${ER.field(t("vendor"), `<input name="vendor" maxlength="120" value="${v("vendor")}">`)}
    </div>
    ${ER.moneyFields("x_", { amount: e.amount ?? "", currency: e.currency, rate: e.exchange_rate, req: true })}
    <div class="grid2" id="salaryFields">${ER.field(t("employee"), ER.select("employee_user_id", [["", "—"], ...S.members.map((m) => [m.user_id, m.display_name || t("member")])], e.employee_user_id))}
      ${ER.field(t("employeeName"), `<input name="employee_name" maxlength="120" value="${v("employee_name")}">`)}</div>
    ${ER.field(t("description"), `<textarea name="description" maxlength="1000">${v("description")}</textarea>`)}
    ${ER.field(t("receipt"), `<input type="file" name="doc" accept="image/*,application/pdf">`)}</fieldset>
    ${e.document_path ? `<p><button type="button" class="linkbtn" data-act="openDoc" data-path="${esc(e.document_path)}">📎 ${tt("viewDocument")}</button></p>` : ""}
    <p class="form-err hidden" role="alert"></p>
    ${ro ? "" : `<div class="row end">${e.id ? `<button type="button" class="btn danger-ghost" data-act="expVoid" data-id="${esc(e.id)}">${tt("void")}</button>` : ""}<button class="btn" type="submit">${tt("save")}</button></div>`}
  </form>`, { wide: true });
};
ER.forms.expForm = async (f) => {
  const fd = new FormData(f); const id = f.dataset.id;
  const row = { category: fd.get("category"), expense_date: fd.get("expense_date"), method: fd.get("method"), car_id: fd.get("car_id") || null,
    branch_id: fd.get("branch_id") || (fd.get("car_id") ? (ER.carById(fd.get("car_id")) || {}).branch_id : null) || null,
    vendor: ER.optStr(fd.get("vendor")), amount: num(fd.get("x_amount")), currency: fd.get("x_currency"), exchange_rate: await ER.readRate(fd.get("x_currency"), fd.get("x_rate"), num(fd.get("x_amount")) > 0),
    employee_user_id: fd.get("employee_user_id") || null, employee_name: ER.optStr(fd.get("employee_name")), description: ER.optStr(fd.get("description")) };
  if (row.amount <= 0) throw new Error(t("amountPositive"));
  if (row.exchange_rate === null) return;
  if (row.employee_user_id && !row.employee_name) row.employee_name = ER.memberName(row.employee_user_id);
  let eid = id;
  if (id) ER.check(await sb.from("expenses").update(row).eq("id", id));
  else eid = ER.check(await sb.from("expenses").insert({ ...row, company_id: S.company.id, created_by: S.user.id }).select("id").single()).id;
  const file = f.doc.files[0];
  if (file) { const path = await ER.upload(file, { entityType: "expense", entityId: eid, kind: "receipt" }); ER.check(await sb.from("expenses").update({ document_path: path }).eq("id", eid)); }
  ER.closeSheet(); ER.toast(t("saved"), "ok"); ER.invalidate("fin"); ER.render();
};
ER.actions.expVoid = async (el) => {
  const reason = await ER.confirm({ title: t("voidExpense"), danger: true, confirmText: t("void"), reason: true });
  if (!reason) return;
  ER.check(await sb.from("expenses").update({ voided_at: new Date().toISOString(), void_reason: reason }).eq("id", el.dataset.id));
  ER.closeSheet(); ER.toast(t("saved"), "ok"); ER.invalidate("fin"); ER.render();
};

ER.views.finance = { render: viewFinance };
})();
