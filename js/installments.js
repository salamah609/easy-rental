// Installments: monthly payment plans on bookings, allocation of payments, overdue tracking, finance views.
// Active only when the server has the rental_installments table (S.capabilities.installments).
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc, num = ER.num, calc = ER.calc;
const on = () => !!(S.capabilities && S.capabilities.installments);
const STATE_BADGE = { paid: "ok", partial: "due", overdue: "overdue", due: "due", upcoming: "new" };

const loadPlan = (rentalId) => ER.useAsync("inst:" + rentalId, async () =>
  ER.check(await sb.from("rental_installments").select("*").eq("rental_id", rentalId).order("seq")) || []);
const fetchPlan = async (rentalId) => ER.check(await sb.from("rental_installments").select("*").eq("rental_id", rentalId).order("seq")) || [];
const savePlan = async (rentalId, rows) => {
  ER.check(await sb.rpc("set_installment_plan", { p_rental: rentalId, p_rows: rows.map((r) => ({ seq: r.seq, due_date: r.due_date, amount: r.amount })) }));
  ER.invalidate("inst:"); ER.invalidate("finInst");
};
const scheduleTable = (alloc) => `<table class="tbl compact"><thead><tr><th>#</th><th>${tt("dueDate")}</th><th class="num">${tt("amount")}</th>
  <th class="num">${tt("paid")}</th><th class="num">${tt("remaining")}</th><th>${tt("status")}</th></tr></thead><tbody>
  ${alloc.rows.map((r) => `<tr><td>${r.seq}</td><td>${ER.fmtDate(r.due_date)}</td><td class="num">${ER.money(r.amount)}</td><td class="num">${ER.money(r.paid)}</td>
    <td class="num">${ER.money(r.remaining)}</td><td>${ER.badge(STATE_BADGE[r.state], t("inst_" + r.state))}</td></tr>`).join("")}</tbody></table>`;

// ---------------------------------------------------------------- booking form
ER.installmentFieldset = (pickupIso) => !on() ? "" : `<fieldset><legend>${tt("paymentPlan")}</legend>
  ${ER.segm("planMode", [["single", t("planSingle")], ["monthly", t("planMonthly")]], "single")}<input type="hidden" name="plan_mode" value="single">
  <div id="planFields" class="grid3 hidden">
    ${ER.field(t("installmentsCount"), `<input type="number" name="plan_count" min="1" max="60" placeholder="${tt("auto")}">`, { hint: t("installmentsCountHint") })}
    ${ER.field(t("firstDueDate"), `<input type="date" name="plan_first" value="${esc(ER.localDate(pickupIso))}">`)}
    ${ER.field(t("upfrontAmount"), `<input type="number" name="plan_upfront" min="0" step="0.01" placeholder="0">`, { hint: t("upfrontHint") })}
  </div></fieldset>`;
ER.actions.planMode = (el) => {
  const f = el.closest("form"); f.plan_mode.value = el.dataset.v;
  el.parentElement.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b === el); b.setAttribute("aria-pressed", b === el); });
  ER.$("#planFields").classList.toggle("hidden", el.dataset.v !== "monthly");
  ER.changes["input:rentalForm"]();
};
const planFromForm = (f, total, days) => {
  if (!f.plan_mode || f.plan_mode.value !== "monthly") return null;
  const count = f.plan_count.value ? num(f.plan_count.value) : calc.monthsCovering(days);
  return calc.installmentPlan({ total, count, firstDue: f.plan_first.value || ER.today(), upfront: num(f.plan_upfront.value) });
};
ER.installmentPreview = (f, total, days) => {
  const plan = on() && planFromForm(f, total, days); if (!plan) return "";
  return `<div class="plan-preview"><div class="ln"><b>${tt("paymentPlan")}: ${plan.length} × </b></div>${plan.map((r) =>
    `<div class="ln"><span>#${r.seq} · ${ER.fmtDate(r.due_date)}</span><span>${ER.money(r.amount)}</span></div>`).join("")}</div>`;
};
ER.saveInstallmentsFromForm = async (f, created, total, days) => {
  const plan = on() && planFromForm(f, total, days);
  if (plan) await savePlan(created.id, plan);
};

// ---------------------------------------------------------------- booking payments tab
ER.installmentsPanel = (r) => {
  if (!on()) return "";
  const { data, loading } = loadPlan(r.id);
  if (loading) return ER.loading();
  const rows = (data && !data.__error) ? data : [];
  const canEdit = ER.canWrite() && ER.canAny("rentals.create", "rentals.manage") && r.status !== "cancelled";
  if (!rows.length) return canEdit ? `<div class="row end"><button class="btn sm sec" data-act="planForm" data-id="${esc(r.id)}">🗓 ${tt("createPaymentPlan")}</button></div>` : "";
  const alloc = calc.allocateInstallments(rows, r.paid_total, ER.today());
  const expected = r.status === "returned" ? num(r.total) : ER.expectedTotal(r);
  const mismatch = Math.abs(alloc.scheduled - expected) > 0.009;
  return `<div class="card"><div class="row between"><h3>🗓 ${tt("paymentPlan")}</h3>
      <div class="row gap-s">${alloc.next && ER.canWrite("payments.record") ? `<button class="btn sm" data-act="payForm" data-id="${esc(r.id)}" data-amount="${alloc.overdue > 0 ? alloc.overdue : alloc.next.remaining}">💵 ${tt(alloc.overdue > 0 ? "payOverdue" : "payNextInstallment")}</button>` : ""}
      ${canEdit ? `<button class="btn sm sec" data-act="planForm" data-id="${esc(r.id)}">✏️ ${tt("editPlan")}</button>` : ""}</div></div>
    <div class="kpis xs">${ER.kpi(t("scheduled"), ER.money(alloc.scheduled))}${ER.kpi(t("paid"), ER.money(r.paid_total))}
      ${ER.kpi(t("instOverdue"), ER.money(alloc.overdue), { cls: alloc.overdue > 0 ? "neg" : "" })}
      ${ER.kpi(t("nextInstallment"), alloc.next ? `${ER.money(alloc.next.remaining)}<div class="small muted">${ER.fmtDate(alloc.next.due_date)}</div>` : "—")}</div>
    ${mismatch ? `<div class="banner">${tt("planMismatch", { plan: ER.moneyText(alloc.scheduled), total: ER.moneyText(expected) })}
      ${canEdit ? `<button class="btn xs" data-act="replan" data-id="${esc(r.id)}">${tt("recalculatePlan")}</button>` : ""}</div>` : ""}
    ${scheduleTable(alloc)}</div>`;
};

ER.actions.planForm = async (el) => {
  const r = ER.check(await sb.from("rentals").select("*").eq("id", el.dataset.id).single());
  const rows = await fetchPlan(r.id);
  const expected = r.status === "returned" ? num(r.total) : ER.expectedTotal(r);
  const days = calc.duration(r.pickup_at, r.actual_return_at || r.return_due_at, num(ER.settings().grace_minutes ?? 60)).days;
  ER._plan = { r, expected, rows };
  ER.sheet(t("paymentPlan") + ` — #${r.contract_no}`, `<form class="form" id="planForm" data-id="${esc(r.id)}">
    <p>${tt("total")}: <b>${ER.money(expected)}</b> · ${tt("paid")}: ${ER.money(r.paid_total)}</p>
    <div class="grid3">
      ${ER.field(t("installmentsCount"), `<input type="number" name="count" min="1" max="60" required value="${esc(rows.length || calc.monthsCovering(days))}">`, { req: true })}
      ${ER.field(t("firstDueDate"), `<input type="date" name="first" required value="${esc((rows[0] && rows[0].due_date) || ER.localDate(r.pickup_at))}">`, { req: true })}
      ${ER.field(t("upfrontAmount"), `<input type="number" name="upfront" min="0" step="0.01" value="">`, { hint: t("upfrontHint") })}
    </div>
    <div class="summary" id="planPrev" aria-live="polite"></div>
    <p class="muted small">${tt("planAllocationHint")}</p>
    <p class="form-err hidden" role="alert"></p>
    <div class="row end">${rows.length ? `<button type="button" class="btn danger-ghost" data-act="planRemove" data-id="${esc(r.id)}">${tt("removePlan")}</button>` : ""}
      <button type="button" class="btn sec" data-act="close">${tt("cancel")}</button><button class="btn" type="submit">${tt("save")}</button></div></form>`);
  previewPlan();
};
const planFromSheet = (f) => calc.installmentPlan({ total: ER._plan.expected, count: num(f.count.value), firstDue: f.first.value || ER.today(), upfront: num(f.upfront.value) });
function previewPlan() {
  const f = ER.$("#planForm"); if (!f) return;
  const alloc = calc.allocateInstallments(planFromSheet(f), ER._plan.r.paid_total, ER.today());
  ER.$("#planPrev").innerHTML = scheduleTable(alloc);
}
ER.changes["input:planForm"] = previewPlan; ER.changes["form:planForm"] = previewPlan;
ER.forms.planForm = async (f) => {
  if (num(f.count.value) < 1 || num(f.count.value) > 60) throw new Error(t("errInvalid"));
  if (num(f.upfront.value) > ER._plan.expected) throw new Error(t("upfrontTooBig"));
  await savePlan(f.dataset.id, planFromSheet(f));
  ER.closeSheet(); ER.toast(t("saved"), "ok"); ER.render();
};
ER.actions.planRemove = async (el) => {
  if (!(await ER.confirm({ title: t("removePlan"), message: t("removePlanMsg"), danger: true, confirmText: t("remove") }))) return;
  await savePlan(el.dataset.id, []); ER.closeSheet(); ER.toast(t("saved"), "ok"); ER.render();
};
// keep the plan equal to the booking total after an extension or edit (same first due date, months covering the new period)
ER.replanAfterChange = async (rentalId) => {
  if (!on()) return;
  const rows = await fetchPlan(rentalId); if (!rows.length) return;
  const r = ER.check(await sb.from("rentals").select("*").eq("id", rentalId).single());
  const expected = r.status === "returned" ? num(r.total) : ER.expectedTotal(r);
  const days = calc.duration(r.pickup_at, r.return_due_at, num(ER.settings().grace_minutes ?? 60)).days;
  await savePlan(rentalId, calc.installmentPlan({ total: expected, count: Math.max(rows.length, calc.monthsCovering(days)), firstDue: rows[0].due_date }));
  ER.toast(t("planRecalculated"), "ok");
};
ER.actions.replan = async (el) => { await ER.replanAfterChange(el.dataset.id); ER.render(); };

// ---------------------------------------------------------------- finance: installments due across bookings
ER.financeInstallmentsTab = () => {
  if (!on()) return `<p class="muted">${tt("installmentsNotInstalled")}</p>`;
  const { data, loading } = ER.useAsync(`finInst:${S.branchFilter}`, async () => {
    const inst = ER.check(await sb.from("rental_installments").select("rental_id, seq, due_date, amount").eq("company_id", S.company.id).order("due_date").limit(10000)) || [];
    const ids = [...new Set(inst.map((i) => i.rental_id))];
    const rentals = [];
    for (let i = 0; i < ids.length; i += 200) {
      rentals.push(...(ER.check(await sb.from("rentals").select("id, contract_no, customer_name, customer_phone, car_id, status, paid_total, total, branch_id")
        .in("id", ids.slice(i, i + 200)).neq("status", "cancelled")) || []));
    }
    return rentals.filter(ER.inBranch).map((r) => ({ ...r, alloc: calc.allocateInstallments(inst.filter((i) => i.rental_id === r.id), r.paid_total, ER.today()) }))
      .filter((r) => r.alloc.next);
  });
  if (loading) return ER.loading();
  const rows = (data && !data.__error) ? data : [];
  const overdue = rows.reduce((s, r) => s + r.alloc.overdue, 0);
  return `<div class="kpis sm">${ER.kpi(t("instOverdue"), ER.money(overdue), { cls: overdue > 0 ? "neg" : "" })}
    ${ER.kpi(t("bookingsWithPlans"), rows.length)}${ER.kpi(t("dueNext7d"), ER.money(rows.filter((r) => r.alloc.next.days <= 7).reduce((s, r) => s + r.alloc.next.remaining, 0)))}</div>
  ${ER.table("finInst", { rows, rowAct: "openRental", exportName: "installments", empty: t("noInstallmentsDue"), defaultSort: ["next", 1],
    cols: [
      { key: "contract_no", label: "#", cls: "num" },
      { key: "customer_name", label: t("customer"), render: (r) => `${esc(r.customer_name)} <span class="muted small" dir="ltr">${esc(r.customer_phone || "")}</span>` },
      { key: "next", label: t("nextInstallment"), render: (r) => `${ER.fmtDate(r.alloc.next.due_date)} · ${ER.money(r.alloc.next.remaining)}`, sort: (r) => r.alloc.next.due_date, csv: (r) => `${r.alloc.next.due_date} ${r.alloc.next.remaining}` },
      { key: "overdue", label: t("instOverdue"), render: (r) => r.alloc.overdue ? `<b class="neg">${ER.money(r.alloc.overdue)}</b>` : "—", sort: (r) => r.alloc.overdue, cls: "num", csv: (r) => r.alloc.overdue },
      { key: "state", label: t("status"), render: (r) => ER.badge(STATE_BADGE[r.alloc.next.state], t("inst_" + r.alloc.next.state)), sort: (r) => r.alloc.next.state },
      { key: "act", label: "", sort: false, csv: () => "", render: (r) => r.customer_phone ? `<button class="btn xs sec" data-act="sendMsg" data-key="payment_reminder" data-id="${esc(r.id)}">💬 ${tt("remind")}</button>` : "" },
    ] })}`;
};

// ---------------------------------------------------------------- finance: customer credits (cancelled bookings with money not refunded)
ER.financeCreditsTab = () => {
  const { data, loading } = ER.useAsync(`finCred:${S.branchFilter}`, async () => {
    let q = sb.from("rentals").select("id, contract_no, customer_id, customer_name, customer_phone, status, paid_total, deposit_held, cancelled_at, branch_id")
      .eq("company_id", S.company.id).eq("status", "cancelled").or("paid_total.gt.0,deposit_held.gt.0").order("cancelled_at", { ascending: false }).limit(5000);
    if (S.branchFilter) q = q.eq("branch_id", S.branchFilter);
    return ER.check(await q) || [];
  });
  if (loading) return ER.loading();
  const rows = (data && !data.__error) ? data : [];
  return `<p class="muted small">${tt("creditsHint")}</p>
  <div class="kpis sm">${ER.kpi(t("customerCredits"), ER.money(rows.reduce((s, r) => s + num(r.paid_total) + num(r.deposit_held), 0)), { cls: rows.length ? "warn" : "" })}${ER.kpi(t("rentals"), rows.length)}</div>
  ${ER.table("finCredits", { rows, rowAct: "openRental", exportName: "customer-credits", empty: t("noCredits"), defaultSort: ["cancelled_at", -1],
    cols: [
      { key: "contract_no", label: "#", cls: "num" }, { key: "customer_name", label: t("customer") },
      { key: "cancelled_at", label: t("cancelledOn"), render: (r) => ER.fmtDate(r.cancelled_at) },
      { key: "paid_total", label: t("paid"), render: (r) => ER.money(r.paid_total), cls: "num" },
      { key: "deposit_held", label: t("depositHeld"), render: (r) => ER.money(r.deposit_held), cls: "num" },
    ] })}`;
};
})();
