// Maintenance (records, per-vehicle schedules, categories, reminders) and Insurance (policies, history, renewals).
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc, num = ER.num, calc = ER.calc;
const settings = ER.settings;
const catById = (id) => S.categories.find((c) => c.id === id);
const activeCats = () => S.categories.filter((c) => c.active);

// money input group (amount + currency + rate) reused by maintenance/insurance/expenses/payments
ER.moneyFields = (prefix, { amount = "", currency, rate, req = false, label } = {}) => {
  const cur = currency || ER.baseCur(); const rates = ER.rates();
  return `<div class="grid3">
    ${ER.field(label || t("amount"), `<input name="${prefix}amount" type="number" min="0" step="0.01" value="${esc(amount)}" ${req ? "required" : ""}>`, { req })}
    ${ER.field(t("currency"), ER.select(prefix + "currency", ER.currencies().map((c) => [c, c]), cur, `data-change="curRate" data-prefix="${prefix}"`))}
    ${ER.field(t("exchangeRate"), `<input name="${prefix}rate" type="number" min="0.0001" step="any" value="${esc(cur === ER.baseCur() ? 1 : rate ?? rates[cur] ?? "")}" ${cur === ER.baseCur() ? "readonly" : "required"}>`, { hint: t("rateHint", { base: ER.baseCur() }) })}
  </div>`;
};
ER.changes.curRate = (el) => {
  const f = el.form, p = el.dataset.prefix, r = f.elements[p + "rate"];
  const base = el.value === ER.baseCur();
  r.value = base ? 1 : ER.rates()[el.value] ?? ""; r.readOnly = base; r.required = !base;
};
// Exchange rate of an amount entered in another currency (units per 1 base unit). The base currency is always 1. A missing rate is
// refused (it used to fall back to 1, recording e.g. LBP 895,000 as USD 895,000); a rate more than 10x away from the company's
// configured rate is refused (the database enforces the same); more than 25% away asks for confirmation. Returns null if cancelled.
ER.readRate = async (cur, raw, hasAmount = true) => {
  if (!cur || cur === ER.baseCur()) return 1;
  const conf = num(ER.rates()[cur]);
  if (!hasAmount) return conf > 0 ? conf : 1; // no amount: the rate is irrelevant, keep the configured one
  const r = raw === "" || raw === null || raw === undefined ? NaN : Number(raw);
  if (!Number.isFinite(r) || r <= 0) throw new Error(t("rateRequired", { cur }));
  if (conf > 0) {
    if (r > conf * 10 || r < conf / 10) throw new Error(t("errRateRange", { cur, rate: ER.fmtNum(conf, 4) }));
    if (Math.abs(r - conf) / conf > 0.25 && !(await ER.confirm({ title: t("rateCheckTitle"), message: t("rateCheckMsg", { cur, rate: ER.fmtNum(r, 4), conf: ER.fmtNum(conf, 4) }), confirmText: t("rateUseAnyway") }))) return null;
  }
  return r;
};
const methods = (withUnpaid) => ["cash", "bank", "card", "cheque", "other"].concat(withUnpaid ? ["unpaid"] : []).map((m) => [m, t("pm_" + m)]);
ER.methods = methods;

// ---------------------------------------------------------------- schedules (due / overdue)
function scheduleRows(carFilter) {
  const st = settings(); const out = [];
  for (const s of S.schedules) {
    if (!s.active) continue;
    const car = ER.carById(s.car_id); if (!car || car.status === "sold" || !ER.inBranch(car)) continue;
    if (carFilter && car.id !== carFilter) continue;
    const m = calc.maintenanceStatus(s, car.odometer_km, ER.today(), st.maintenance_warn_km ?? 500, st.maintenance_warn_days ?? 14);
    out.push({ ...s, car, cat: catById(s.category_id), ...m });
  }
  return out;
}
const stateBadge = (s) => ER.badge(s === "overdue" ? "overdue" : s === "due" ? "due" : "ok", t("ms_" + s));
const leftCell = (r) => [r.kmLeft !== null ? `<span dir="ltr">${ER.fmtNum(r.kmLeft)} km</span>` : "", r.daysLeft !== null ? `${r.daysLeft} ${tt("daysShort")}` : ""].filter(Boolean).join(" · ") || "—";

function viewMaintenance(route) {
  const tab = route.id || "due";
  const tabs = [["due", t("upcomingDue")], ["records", t("serviceRecords")], ["categories", t("categories")]];
  const canW = ER.canWrite("maintenance.manage");
  let body = "";
  if (tab === "due") {
    const rows = scheduleRows();
    const legacy = S.cars.filter((c) => c.status !== "sold" && ER.inBranch(c) && c.next_service_km && c.odometer_km !== null && !ER.carSchedules(c.id).some((s) => (catById(s.category_id) || {}).key === "oil_change"));
    body = `<div class="kpis sm">${ER.kpi(t("ms_overdue"), rows.filter((r) => r.state === "overdue").length, { cls: "neg" })}${ER.kpi(t("ms_due"), rows.filter((r) => r.state === "due").length, { cls: "warn" })}${ER.kpi(t("schedules"), rows.length)}</div>
    ${ER.table("mSched", { rows, rowAct: canW ? "schedForm" : null, search: (r) => [ER.carName(r.car), r.car.plate, ER.catName(r.cat)].join(" "), empty: t("noSchedules"),
      defaultSort: ["state", 1], exportName: "maintenance-schedule",
      cols: [
        { key: "car", label: t("vehicle"), render: (r) => ER.carLabel(r.car), sort: (r) => ER.carName(r.car) },
        { key: "cat", label: t("category"), render: (r) => esc(ER.catName(r.cat)), sort: (r) => ER.catName(r.cat) },
        { key: "last", label: t("lastService"), render: (r) => `${ER.fmtDate(r.last_service_date)}${r.last_service_km !== null ? ` · <span dir="ltr">${ER.fmtNum(r.last_service_km)}</span>` : ""}`, sort: (r) => r.last_service_date },
        { key: "next", label: t("nextDue"), render: (r) => [r.next_due_date ? ER.fmtDate(r.next_due_date) : "", r.next_due_km ? `<span dir="ltr">${ER.fmtNum(r.next_due_km)} km</span>` : ""].filter(Boolean).join(" · ") || "—", sort: (r) => r.next_due_date || "9" },
        { key: "left", label: t("remaining"), render: leftCell, sort: (r) => Math.min(r.kmLeft ?? 1e9, (r.daysLeft ?? 1e9) * 50) },
        { key: "state", label: t("status"), render: (r) => stateBadge(r.state), sort: (r) => ({ overdue: 0, due: 1, ok: 2 })[r.state] },
        { key: "act", label: "", sort: false, render: (r) => canW ? `<button class="btn xs" data-act="mRecord" data-car="${esc(r.car_id)}" data-cat="${esc(r.category_id)}">＋ ${tt("recordService")}</button>` : "" },
      ] })}
    ${legacy.length ? `<h3>${tt("oilChangeKm")}</h3><ul class="plain">${legacy.map((c) => { const left = c.next_service_km - c.odometer_km;
      return `<li>${ER.carLabel(c)} — ${tt("nextOilKm")}: <span dir="ltr">${ER.fmtNum(c.next_service_km)}</span> (${left <= 0 ? `<b class="neg">${tt("overdueBy")} ${ER.fmtNum(-left)} km</b>` : `${ER.fmtNum(left)} km ${tt("left")}`})</li>`; }).join("")}</ul>` : ""}`;
  } else if (tab === "records") {
    const { data, loading } = ER.useAsync("mRecords", async () => ER.check(await sb.from("maintenance_records").select("*").eq("company_id", S.company.id).order("service_date", { ascending: false }).limit(2000)));
    body = loading ? ER.loading() : recordsTable("mRecords", (data || []).filter((r) => ER.inBranch(ER.carById(r.car_id) || {})));
  } else {
    body = `${canW ? `<div class="row end"><button class="btn sm" data-act="catForm">＋ ${tt("addCategory")}</button></div>` : ""}
    ${ER.table("mCats", { rows: S.categories, rowAct: canW ? "catForm" : null, defaultSort: ["sort", 1],
      cols: [
        { key: "name", label: t("name"), render: (c) => `<b>${esc(ER.catName(c))}</b> <span class="muted small">${esc(S.lang === "ar" ? c.name_en : c.name_ar)}</span>`, sort: (c) => ER.catName(c) },
        { key: "default_interval_km", label: t("intervalKm"), render: (c) => c.default_interval_km ? `<span dir="ltr">${ER.fmtNum(c.default_interval_km)}</span>` : "—", cls: "num" },
        { key: "default_interval_days", label: t("intervalDays"), render: (c) => esc(c.default_interval_days ?? "—"), cls: "num" },
        { key: "active", label: t("status"), render: (c) => ER.badge(c.active ? "ok" : "cancelled", t(c.active ? "activeLbl" : "inactive")) },
        { key: "sort", label: "#", cls: "num" },
      ] })}`;
  }
  return `<div class="page-head"><h1>${tt("nav_maintenance")}</h1>${canW ? `<button class="btn" data-act="mRecord">＋ ${tt("recordService")}</button>` : ""}</div>
    ${ER.tabsBar(tabs, tab, "maintenance")}<section class="tab-body">${body}</section>`;
}

function recordsTable(id, rows, hideCar) {
  return ER.table(id, { rows, rowAct: ER.canWrite("maintenance.manage") ? "mRecord" : null, exportName: "maintenance",
    search: (r) => [ER.carName(ER.carById(r.car_id)), ER.catName(catById(r.category_id)), r.description, r.garage].join(" "),
    empty: t("noRecords"), defaultSort: ["service_date", -1],
    cols: [
      { key: "service_date", label: t("date"), render: (r) => ER.fmtDate(r.service_date) },
      ...(hideCar ? [] : [{ key: "car", label: t("vehicle"), render: (r) => ER.carLabel(ER.carById(r.car_id)), sort: (r) => ER.carName(ER.carById(r.car_id)) }]),
      { key: "category", label: t("category"), render: (r) => esc(ER.catName(catById(r.category_id))), sort: (r) => ER.catName(catById(r.category_id)) },
      { key: "description", label: t("description"), render: (r) => esc(r.description || "—") },
      { key: "odometer_km", label: t("odometer"), render: (r) => r.odometer_km !== null ? `<span dir="ltr">${ER.fmtNum(r.odometer_km)}</span>` : "—", cls: "num" },
      { key: "cost", label: t("cost"), render: (r) => ER.money(r.cost, r.currency), cls: "num", sort: (r) => calc.toBase(r.cost, r.exchange_rate), csv: (r) => `${r.cost} ${r.currency}` },
      { key: "garage", label: t("garage"), render: (r) => esc(r.garage || "—") },
      { key: "invoice", label: t("invoice"), sort: false, render: (r) => r.invoice_path ? `<button class="linkbtn" data-act="openDoc" data-path="${esc(r.invoice_path)}">📎</button>` : "", csv: (r) => (r.invoice_path ? "yes" : "") },
    ] });
}

ER.maintenanceForCar = (car) => {
  const canW = ER.canWrite("maintenance.manage");
  const rows = scheduleRows(car.id);
  const { data, loading } = ER.useAsync(`mRecCar:${car.id}`, async () => ER.check(await sb.from("maintenance_records").select("*").eq("car_id", car.id).order("service_date", { ascending: false }).limit(500)));
  const unscheduled = activeCats().filter((c) => !S.schedules.some((s) => s.car_id === car.id && s.category_id === c.id));
  return `<div class="card"><div class="row between"><h3>${tt("schedules")}</h3>${canW ? `<div class="row gap-s"><button class="btn sm" data-act="mRecord" data-car="${esc(car.id)}">＋ ${tt("recordService")}</button>
      ${unscheduled.length ? `<button class="btn sm sec" data-act="schedForm" data-car="${esc(car.id)}">⚙ ${tt("addSchedule")}</button>` : ""}</div>` : ""}</div>
    ${rows.length ? `<table class="tbl compact"><thead><tr><th>${tt("category")}</th><th>${tt("interval")}</th><th>${tt("lastService")}</th><th>${tt("nextDue")}</th><th>${tt("remaining")}</th><th>${tt("status")}</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="${canW ? "clickable" : ""}" ${canW ? `data-act="schedForm" data-id="${esc(r.id)}" tabindex="0"` : ""}><td>${esc(ER.catName(r.cat))}</td>
        <td>${[r.interval_km ? `<span dir="ltr">${ER.fmtNum(r.interval_km)} km</span>` : "", r.interval_days ? `${r.interval_days} ${tt("daysShort")}` : ""].filter(Boolean).join(" / ") || "—"}</td>
        <td>${ER.fmtDate(r.last_service_date)}</td><td>${[r.next_due_date ? ER.fmtDate(r.next_due_date) : "", r.next_due_km ? `<span dir="ltr">${ER.fmtNum(r.next_due_km)}</span>` : ""].filter(Boolean).join(" · ") || "—"}</td>
        <td>${leftCell(r)}</td><td>${stateBadge(r.state)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">${tt("noSchedules")}</p>`}
  </div>
  <div class="card"><h3>${tt("serviceRecords")}</h3>${loading ? ER.loading() : recordsTable(`mRec-${car.id}`, data || [], true)}</div>`;
};

// ---- record form
ER.actions.mRecord = async (el) => {
  let r = { car_id: el.dataset.car || "", category_id: el.dataset.cat || "", service_date: ER.today(), currency: ER.baseCur(), payment_method: "cash" };
  if (el.dataset.id) {
    r = ER.check(await sb.from("maintenance_records").select("*").eq("id", el.dataset.id).single());
  } else if (r.car_id) r.odometer_km = (ER.carById(r.car_id) || {}).odometer_km ?? "";
  const v = (k) => esc(r[k] ?? "");
  ER.sheet(r.id ? t("editServiceRecord") : t("recordService"), `<form class="form" id="mRecordForm" data-id="${esc(r.id || "")}">
    <div class="grid2">
      ${ER.field(t("vehicle"), ER.select("car_id", [["", "—"], ...ER.carOptions(r.car_id, (c) => c.status !== "sold" || c.id === r.car_id)], r.car_id, "required"), { req: true })}
      ${ER.field(t("category"), ER.select("category_id", [["", "—"], ...S.categories.filter((c) => c.active || c.id === r.category_id).map((c) => [c.id, ER.catName(c)])], r.category_id, "required"), { req: true })}
      ${ER.field(t("date"), `<input type="date" name="service_date" required value="${v("service_date")}">`, { req: true })}
      ${ER.field(t("odometer"), `<input type="number" name="odometer_km" min="0" value="${v("odometer_km")}">`)}
    </div>
    ${ER.field(t("description"), `<textarea name="description" maxlength="1000">${v("description")}</textarea>`)}
    ${ER.moneyFields("c_", { amount: r.cost ?? "", currency: r.currency, rate: r.exchange_rate, label: t("cost") })}
    <div class="grid2">
      ${ER.field(t("paymentMethod"), ER.select("payment_method", methods(true), r.payment_method))}
      ${ER.field(t("garage"), `<input name="garage" maxlength="120" value="${v("garage")}">`)}
      ${ER.field(t("nextDueDate"), `<input type="date" name="next_due_date" value="${v("next_due_date")}">`, { hint: t("nextDueAuto") })}
      ${ER.field(t("nextDueKm"), `<input type="number" name="next_due_km" min="0" value="${v("next_due_km")}">`, { hint: t("nextDueAuto") })}
    </div>
    ${ER.field(t("invoice"), `<input type="file" name="invoice" accept="image/*,application/pdf">`, { hint: r.invoice_path ? t("invoiceReplace") : "" })}
    <p class="form-err hidden" role="alert"></p>
    <div class="row end">${r.id && (ER.can("finance.manage") || ER.isOwner()) ? `<button type="button" class="btn danger-ghost" data-act="mRecordDel" data-id="${esc(r.id)}">${tt("delete")}</button>` : ""}
      <button type="button" class="btn sec" data-act="close">${tt("cancel")}</button><button class="btn" type="submit">${tt("save")}</button></div>
  </form>`);
};
ER.changes["form:mRecordForm"] = (el) => {
  if (el.name === "car_id") { const c = ER.carById(el.value); if (c && !el.form.odometer_km.value) el.form.odometer_km.value = c.odometer_km ?? ""; }
};
ER.forms.mRecordForm = async (f) => {
  const fd = new FormData(f); const id = f.dataset.id;
  const row = { car_id: fd.get("car_id"), category_id: fd.get("category_id"), service_date: fd.get("service_date"), odometer_km: ER.optNum(fd.get("odometer_km")),
    description: ER.optStr(fd.get("description")), cost: num(fd.get("c_amount")), currency: fd.get("c_currency"), exchange_rate: await ER.readRate(fd.get("c_currency"), fd.get("c_rate"), num(fd.get("c_amount")) > 0),
    payment_method: fd.get("payment_method"), garage: ER.optStr(fd.get("garage")), next_due_date: ER.optStr(fd.get("next_due_date")), next_due_km: ER.optNum(fd.get("next_due_km")) };
  if (row.exchange_rate === null) return;
  const car = ER.carById(row.car_id);
  if (row.odometer_km !== null && car && car.odometer_km !== null && row.odometer_km < car.odometer_km - 100000) throw new Error(t("odometerTooLow"));
  let rid = id;
  if (id) ER.check(await sb.from("maintenance_records").update(row).eq("id", id));
  else rid = ER.check(await sb.from("maintenance_records").insert({ ...row, company_id: S.company.id, created_by: S.user.id }).select("id").single()).id;
  const file = f.invoice.files[0];
  if (file) { const path = await ER.upload(file, { entityType: "maintenance", entityId: rid, kind: "invoice" }); ER.check(await sb.from("maintenance_records").update({ invoice_path: path }).eq("id", rid)); }
  ER.closeSheet(); ER.toast(t("saved"), "ok"); await ER.reload();
};
ER.actions.mRecordDel = async (el) => {
  if (!(await ER.confirm({ title: t("deleteRecord"), message: t("deleteRecordMsg"), danger: true, confirmText: t("delete") }))) return;
  ER.check(await sb.from("maintenance_records").delete().eq("id", el.dataset.id)); ER.closeSheet(); ER.toast(t("deleted")); await ER.reload();
};

// ---- schedule form
ER.actions.schedForm = (el) => {
  const s = el.dataset.id ? S.schedules.find((x) => x.id === el.dataset.id) : { car_id: el.dataset.car, active: true };
  const car = ER.carById(s.car_id);
  const cats = s.id ? [catById(s.category_id)] : activeCats().filter((c) => !S.schedules.some((x) => x.car_id === s.car_id && x.category_id === c.id));
  const first = cats[0] || {};
  ER.sheet(t("maintenanceSchedule"), `<form class="form" id="schedForm" data-id="${esc(s.id || "")}" data-car="${esc(s.car_id)}">
    <p>${ER.carLabel(car)} — ${tt("odometer")}: <span dir="ltr">${ER.fmtNum(car.odometer_km)}</span></p>
    ${ER.field(t("category"), ER.select("category_id", cats.map((c) => [c.id, ER.catName(c)]), s.category_id || first.id, s.id ? "disabled" : ""), { req: true })}
    <div class="grid2">
      ${ER.field(t("intervalKm"), `<input type="number" name="interval_km" min="1" value="${esc(s.id ? s.interval_km ?? "" : first.default_interval_km ?? "")}">`)}
      ${ER.field(t("intervalDays"), `<input type="number" name="interval_days" min="1" value="${esc(s.id ? s.interval_days ?? "" : first.default_interval_days ?? "")}">`)}
      ${ER.field(t("lastServiceDate"), `<input type="date" name="last_service_date" value="${esc(s.last_service_date || "")}">`)}
      ${ER.field(t("lastServiceKm"), `<input type="number" name="last_service_km" min="0" value="${esc(s.last_service_km ?? car.odometer_km ?? "")}">`)}
    </div>
    <label class="f check"><input type="checkbox" name="active" ${s.active ? "checked" : ""}> ${tt("remindersOn")}</label>
    <p class="muted small">${tt("scheduleHint")}</p>
    <p class="form-err hidden" role="alert"></p><button class="btn block" type="submit">${tt("save")}</button></form>`);
};
ER.forms.schedForm = async (f) => {
  const row = { interval_km: ER.optNum(f.interval_km.value), interval_days: ER.optNum(f.interval_days.value),
    last_service_date: ER.optStr(f.last_service_date.value), last_service_km: ER.optNum(f.last_service_km.value), active: f.active.checked };
  if (!row.interval_km && !row.interval_days) throw new Error(t("intervalRequired"));
  if (f.dataset.id) ER.check(await sb.from("maintenance_schedules").update(row).eq("id", f.dataset.id));
  else ER.check(await sb.from("maintenance_schedules").insert({ ...row, company_id: S.company.id, car_id: f.dataset.car, category_id: f.category_id.value }));
  ER.closeSheet(); ER.toast(t("saved"), "ok"); await ER.reload();
};

// ---- category form
ER.actions.catForm = (el) => {
  const c = el.dataset.id ? catById(el.dataset.id) : { active: true, sort: 50 };
  ER.sheet(c.id ? t("editCategory") : t("addCategory"), `<form class="form" id="catForm" data-id="${esc(c.id || "")}">
    <div class="grid2">${ER.field(t("nameAr"), `<input name="name_ar" required maxlength="80" value="${esc(c.name_ar || "")}" dir="rtl">`, { req: true })}
    ${ER.field(t("nameEn"), `<input name="name_en" required maxlength="80" value="${esc(c.name_en || "")}" dir="ltr">`, { req: true })}
    ${ER.field(t("intervalKm"), `<input type="number" name="default_interval_km" min="1" value="${esc(c.default_interval_km ?? "")}">`)}
    ${ER.field(t("intervalDays"), `<input type="number" name="default_interval_days" min="1" value="${esc(c.default_interval_days ?? "")}">`)}
    ${ER.field(t("order"), `<input type="number" name="sort" min="0" max="999" value="${esc(c.sort)}">`)}</div>
    <label class="f check"><input type="checkbox" name="active" ${c.active ? "checked" : ""}> ${tt("activeLbl")}</label>
    <p class="form-err hidden" role="alert"></p><button class="btn block" type="submit">${tt("save")}</button></form>`);
};
ER.forms.catForm = async (f) => {
  const row = { name_ar: f.name_ar.value.trim(), name_en: f.name_en.value.trim(), default_interval_km: ER.optNum(f.default_interval_km.value),
    default_interval_days: ER.optNum(f.default_interval_days.value), sort: num(f.sort.value), active: f.active.checked };
  if (f.dataset.id) ER.check(await sb.from("maintenance_categories").update(row).eq("id", f.dataset.id));
  else {
    const key = (row.name_en.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "custom") + "_" + Math.random().toString(36).slice(2, 6);
    ER.check(await sb.from("maintenance_categories").insert({ ...row, key, company_id: S.company.id }));
  }
  ER.closeSheet(); ER.toast(t("saved"), "ok"); await ER.reload();
};

// ---------------------------------------------------------------- insurance
const insStatus = (i) => {
  const left = ER.diffDays(ER.today(), i.end_date);
  const days = (settings().insurance_reminder_days || [30, 15, 7, 1]).map(Number);
  if (left < 0) return { k: "expired", left };
  if (left <= Math.max(...days)) return { k: "expiring", left };
  return { k: "ok", left };
};
const insBadge = (i) => { const s = insStatus(i);
  return s.k === "expired" ? ER.badge("expired", t("expired")) : s.k === "expiring" ? ER.badge("expiring", s.left === 0 ? t("expiresToday") : t("expiresInDays", { n: s.left })) : ER.badge("ok", ER.fmtDate(i.end_date)); };
ER.insBadge = insBadge;

function insTable(id, rows, hideCar) {
  return ER.table(id, { rows, rowAct: "insForm", exportName: "insurance", search: (i) => [ER.carName(ER.carById(i.car_id)), (ER.carById(i.car_id) || {}).plate, i.insurer, i.policy_no, i.kind].join(" "),
    empty: t("noPolicies"), defaultSort: ["end_date", 1],
    cols: [
      ...(hideCar ? [] : [{ key: "car", label: t("vehicle"), render: (i) => ER.carLabel(ER.carById(i.car_id)), sort: (i) => ER.carName(ER.carById(i.car_id)) }]),
      { key: "kind", label: t("type"), render: (i) => `<b>${esc(i.kind)}</b> <span class="muted small">${tt("insShort" + i.kind)}</span>` },
      { key: "insurer", label: t("insurer"), render: (i) => esc(i.insurer || "—") },
      { key: "policy_no", label: t("policyNo"), render: (i) => `<span dir="ltr">${esc(i.policy_no || "—")}</span>` },
      { key: "start_date", label: t("startDate"), render: (i) => ER.fmtDate(i.start_date) },
      { key: "end_date", label: t("endDate"), render: (i) => ER.fmtDate(i.end_date) },
      { key: "cost", label: t("cost"), render: (i) => (i.cost ? ER.money(i.cost, i.currency) : "—"), cls: "num", csv: (i) => i.cost },
      { key: "status", label: t("status"), render: insBadge, sort: (i) => ER.diffDays(ER.today(), i.end_date) },
      { key: "doc", label: "", sort: false, render: (i) => i.document_path ? `<button class="linkbtn" data-act="openDoc" data-path="${esc(i.document_path)}" aria-label="${tt("document")}">📎</button>` : "", csv: () => "" },
    ] });
}

function viewInsurance(route) {
  const tab = route.id || "current";
  const cars = S.cars.filter((c) => c.status !== "sold" && ER.inBranch(c));
  const latest = cars.flatMap((c) => ER.INS_KINDS.map((k) => ER.latestIns(c.id, k)).filter(Boolean));
  const missingCP = cars.filter((c) => !ER.latestIns(c.id, "CP"));
  const expired = latest.filter((i) => insStatus(i).k === "expired"), expiring = latest.filter((i) => insStatus(i).k === "expiring");
  const body = tab === "history" ? insTable("insAll", S.insurances.filter((i) => ER.inBranch(ER.carById(i.car_id) || {})))
    : `${missingCP.length ? `<div class="banner bad">${tt("carsWithoutCP")}: ${missingCP.map((c) => `<a href="${ER.href("vehicles/" + c.id + "/insurance")}">${esc(c.plate)}</a>`).join(", ")}</div>` : ""}
       ${insTable("insCur", latest)}`;
  return `<div class="page-head"><h1>${tt("nav_insurance")}</h1>${ER.canWrite("insurance.manage") && S.cars.length ? `<button class="btn" data-act="insForm">＋ ${tt("addPolicy")}</button>` : ""}</div>
  <div class="kpis sm">${ER.kpi(t("expired"), expired.length, { cls: expired.length ? "neg" : "" })}${ER.kpi(t("expiringSoon"), expiring.length, { cls: expiring.length ? "warn" : "" })}${ER.kpi(t("activePolicies"), latest.length - expired.length)}</div>
  ${ER.tabsBar([["current", t("currentPolicies")], ["history", t("allPolicies")]], tab, "insurance")}<section class="tab-body">${body}</section>`;
}

ER.insuranceForCar = (car) => `${ER.canWrite("insurance.manage") ? `<div class="row end"><button class="btn sm" data-act="insForm" data-car="${esc(car.id)}">＋ ${tt("addPolicy")}</button></div>` : ""}
  <div class="kpis sm">${ER.INS_KINDS.map((k) => { const i = ER.latestIns(car.id, k); return ER.kpi(t("ins" + k), i ? insBadge(i) : `<span class="muted">${tt("none")}</span>`); }).join("")}</div>
  ${insTable(`ins-${car.id}`, S.insurances.filter((i) => i.car_id === car.id), true)}`;

ER.actions.insForm = (el) => {
  const ro = !ER.canWrite("insurance.manage");
  let i = el.dataset.id ? S.insurances.find((x) => x.id === el.dataset.id) : null;
  const renew = el.dataset.renew === "1";
  if (!i) i = { car_id: el.dataset.car || (S.cars[0] || {}).id, kind: "CP", start_date: ER.today(), end_date: ER.addDays(ER.addDays(ER.today(), 365), -1), currency: ER.baseCur(), payment_method: "cash" };
  else if (renew) i = { ...i, id: null, start_date: ER.addDays(i.end_date, 1), end_date: ER.addDays(ER.addDays(i.end_date, 365), 0), payment_date: null, document_path: null, policy_no: "" };
  const v = (k) => esc(i[k] ?? "");
  ER.sheet(i.id ? t("policy") : t("addPolicy"), `<form class="form" id="insForm" data-id="${esc(i.id || "")}"><fieldset ${ro ? "disabled" : ""}>
    <div class="grid2">
      ${ER.field(t("vehicle"), ER.select("car_id", ER.carOptions(i.car_id), i.car_id, "required"), { req: true })}
      ${ER.field(t("type"), ER.select("kind", ER.INS_KINDS.map((k) => [k, t("ins" + k)]), i.kind))}
      ${ER.field(t("insurer"), `<input name="insurer" maxlength="120" value="${v("insurer")}">`)}
      ${ER.field(t("policyNo"), `<input name="policy_no" maxlength="60" dir="ltr" value="${v("policy_no")}">`)}
      ${ER.field(t("startDate"), `<input type="date" name="start_date" required value="${v("start_date")}">`, { req: true })}
      ${ER.field(t("endDate"), `<input type="date" name="end_date" required value="${v("end_date")}">`, { req: true })}
      ${ER.field(t("paymentDate"), `<input type="date" name="payment_date" value="${v("payment_date")}">`)}
      ${ER.field(t("paymentMethod"), ER.select("payment_method", methods(true), i.payment_method))}
    </div>
    ${ER.moneyFields("p_", { amount: i.cost ?? "", currency: i.currency, rate: i.exchange_rate, label: t("cost") })}
    ${ER.field(t("document"), `<input type="file" name="doc" accept="image/*,application/pdf">`)}
    ${i.document_path ? `<p><button type="button" class="linkbtn" data-act="openDoc" data-path="${esc(i.document_path)}">📎 ${tt("viewDocument")}</button></p>` : ""}
    ${ER.field(t("notes"), `<textarea name="notes" maxlength="1000">${v("notes")}</textarea>`)}
    </fieldset>
    <p class="form-err hidden" role="alert"></p>
    ${ro ? `<p class="muted">${tt("noPermission")}</p>` : `<div class="row end">
      ${i.id ? `<button type="button" class="btn sec" data-act="insForm" data-id="${esc(i.id)}" data-renew="1">↻ ${tt("renew")}</button><button type="button" class="btn danger-ghost" data-act="insDel" data-id="${esc(i.id)}">${tt("delete")}</button>` : ""}
      <button class="btn" type="submit">${tt("save")}</button></div>`}
  </form>`);
};
ER.forms.insForm = async (f) => {
  const fd = new FormData(f); const id = f.dataset.id;
  const row = { car_id: fd.get("car_id"), kind: fd.get("kind"), insurer: ER.optStr(fd.get("insurer")), policy_no: ER.optStr(fd.get("policy_no")),
    start_date: fd.get("start_date"), end_date: fd.get("end_date"), payment_date: ER.optStr(fd.get("payment_date")), payment_method: fd.get("payment_method"),
    cost: ER.optNum(fd.get("p_amount")), currency: fd.get("p_currency"), exchange_rate: await ER.readRate(fd.get("p_currency"), fd.get("p_rate"), num(fd.get("p_amount")) > 0), notes: ER.optStr(fd.get("notes")) };
  if (row.exchange_rate === null) return;
  if (row.end_date < row.start_date) throw new Error(t("insEndBefore"));
  let iid = id;
  if (id) ER.check(await sb.from("car_insurances").update(row).eq("id", id));
  else iid = ER.check(await sb.from("car_insurances").insert({ ...row, company_id: S.company.id }).select("id").single()).id;
  const file = f.doc.files[0];
  if (file) { const path = await ER.upload(file, { entityType: "insurance", entityId: iid, kind: "policy" }); ER.check(await sb.from("car_insurances").update({ document_path: path }).eq("id", iid)); }
  ER.closeSheet(); ER.toast(t("saved"), "ok"); await ER.reload();
};
ER.actions.insDel = async (el) => {
  if (!(await ER.confirm({ title: t("deletePolicy"), danger: true, confirmText: t("delete") }))) return;
  ER.check(await sb.from("car_insurances").delete().eq("id", el.dataset.id)); ER.closeSheet(); ER.toast(t("deleted")); await ER.reload();
};

ER.views.maintenance = { render: viewMaintenance };
ER.views.insurance = { render: viewInsurance };
})();
