// Reservations & rentals: list, booking form, detail, payments, extend, cancel, return, online booking requests, messages.
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc, num = ER.num, calc = ER.calc;
const settings = ER.settings;
const CHARGE_ROWS = 3;

const ratesOf = (car) => ({ hourly: car.hourly_rate, daily: car.daily_rate, weekly: car.weekly_rate, monthly: car.monthly_rate });
const grace = () => num(settings().grace_minutes ?? 60);
const latePolicy = (r) => ({ mode: (settings().late_policy || {}).mode || "hourly", graceMinutes: grace(), hourlyFee: num((settings().late_policy || {}).hourly_fee ?? 0) || num(r.daily_rate) / 8, dailyRate: num(r.daily_rate) });
ER.latePolicy = latePolicy;
const rentalById = (id) => S.open.find((r) => r.id === id) || (S.cache["rental:" + id] && !S.cache["rental:" + id].__error ? S.cache["rental:" + id] : null);
ER.rentalById = rentalById;

// ---------------------------------------------------------------- list
ER.rentalsTable = (id, rows, opts = {}) => ER.table(id, { rows, rowAct: "openRental", exportName: "rentals", defaultSort: ["pickup_at", -1], empty: t("noRentals"),
  search: opts.noSearch ? null : (r) => [r.contract_no, r.customer_name, r.customer_phone, ER.carName(ER.carById(r.car_id)), (ER.carById(r.car_id) || {}).plate].join(" "),
  cols: [
    { key: "contract_no", label: "#", render: (r) => `<b>${esc(r.contract_no ?? "")}</b>`, cls: "num" },
    ...(opts.hideCustomer ? [] : [{ key: "customer_name", label: t("customer"), render: (r) => `${esc(r.customer_name)}<div class="muted small" dir="ltr">${esc(r.customer_phone || "")}</div>` }]),
    ...(opts.hideCar ? [] : [{ key: "car", label: t("vehicle"), render: (r) => ER.carLabel(ER.carById(r.car_id)), sort: (r) => ER.carName(ER.carById(r.car_id)), csv: (r) => ER.carName(ER.carById(r.car_id)) }]),
    { key: "pickup_at", label: t("pickup"), render: (r) => ER.fmtDateTime(r.pickup_at), csv: (r) => ER.fmtDateTimeText(r.pickup_at) },
    { key: "return_due_at", label: t("return"), render: (r) => ER.fmtDateTime(r.actual_return_at || r.return_due_at), csv: (r) => ER.fmtDateTimeText(r.actual_return_at || r.return_due_at) },
    { key: "status", label: t("status"), render: (r) => ER.badge(ER.rentalState(r)), sort: (r) => ER.rentalState(r), csv: (r) => t("st_" + ER.rentalState(r)) },
    { key: "total", label: t("total"), render: (r) => ER.money(r.total ?? ER.expectedTotal(r)), cls: "num", sort: (r) => num(r.total ?? ER.expectedTotal(r)), csv: (r) => r.total ?? ER.expectedTotal(r) },
    { key: "balance", label: t("balance"), render: (r) => r.status === "cancelled" ? "—" : `<span class="${ER.balance(r) > 0.009 ? "neg" : ""}">${ER.money(ER.balance(r))}</span>`, cls: "num", sort: (r) => ER.balance(r), csv: (r) => ER.balance(r) },
  ] });

function viewRentals(route) {
  if (route.id === "new") { setTimeout(() => rentalForm({}), 0); ER.go("rentals"); return ""; }
  if (route.id) return rentalDetail(route);
  const st = route.query.status || "open";
  const from = route.query.from || "", to = route.query.to || "", q = (route.query.q || "").trim();
  const page = Number(route.query.page || 0), size = 50;
  const key = `rentals:${st}:${from}:${to}:${q}:${page}:${S.branchFilter}`;
  const { data, loading } = ER.useAsync(key, async () => {
    let qb = sb.from("rentals").select("*", { count: "exact" }).eq("company_id", S.company.id);
    if (st === "open") qb = qb.in("status", ["reserved", "active"]);
    else if (st === "overdue") qb = qb.eq("status", "active").lt("return_due_at", new Date().toISOString());
    else if (st !== "all") qb = qb.eq("status", st);
    if (from) qb = qb.gte("pickup_at", ER.dayStart(from));
    if (to) qb = qb.lt("pickup_at", ER.dayStart(ER.addDays(to, 1)));
    if (S.branchFilter) qb = qb.eq("branch_id", S.branchFilter);
    if (q) { const like = ER.pgq(`%${q.replace(/[%*_\\]/g, " ")}%`);
      qb = /^\d+$/.test(q) ? qb.or(`contract_no.eq.${q},customer_phone.ilike.${like}`) : qb.or(`customer_name.ilike.${like},customer_phone.ilike.${like}`); }
    const { data: rows, count, error } = await qb.order("pickup_at", { ascending: st === "open" || st === "reserved" }).range(page * size, page * size + size - 1);
    if (error) throw error;
    return { rows, count };
  });
  const qs = (o) => ER.href("rentals?" + new URLSearchParams({ status: st, from, to, q, page: 0, ...o }).toString());
  const pages = data && data.count ? Math.ceil(data.count / size) : 1;
  return `<div class="page-head"><h1>${tt("nav_rentals")}</h1>${ER.canWrite("rentals.create") ? `<button class="btn" data-act="newRental">＋ ${tt("newBooking")}</button>` : ""}</div>
  <div class="chips">${["open", "reserved", "active", "overdue", "returned", "cancelled", "all"].map((k) => `<a class="chip ${st === k ? "on" : ""}" href="${qs({ status: k })}">${tt(k === "open" ? "openBookings" : k === "all" ? "all" : "st_" + k)}</a>`).join("")}</div>
  <form class="toolbar" id="rentalFilter">
    <input type="search" name="q" value="${esc(q)}" placeholder="${tt("searchRentals")}" aria-label="${tt("search")}">
    <label class="inline">${tt("from")} <input type="date" name="from" value="${esc(from)}"></label>
    <label class="inline">${tt("to")} <input type="date" name="to" value="${esc(to)}"></label>
    <button class="btn sm sec" type="submit">${tt("filter")}</button>
  </form>
  ${loading ? ER.loading() : data && !data.__error ? `${ER.rentalsTable("rentalsList", data.rows, { noSearch: true })}
    ${pages > 1 ? `<div class="pager"><a class="btn sm sec ${page ? "" : "disabled"}" href="${qs({ page: Math.max(0, page - 1) })}">‹</a><span>${page + 1} / ${pages} · ${data.count}</span><a class="btn sm sec ${page < pages - 1 ? "" : "disabled"}" href="${qs({ page: page + 1 })}">›</a></div>` : ""}` : ""}`;
}
ER.forms.rentalFilter = (f) => { const fd = new FormData(f); const r = S.route.query;
  ER.go("rentals?" + new URLSearchParams({ status: r.status || "open", q: fd.get("q"), from: fd.get("from"), to: fd.get("to"), page: 0 }).toString()); };
ER.actions.openRental = (el) => ER.go("rentals/" + el.dataset.id);

// ---------------------------------------------------------------- booking form (create / edit)
function customerOptions(_selected) {
  return [["", t("selectCustomer")], ["__new", "＋ " + t("newCustomer")], ...S.customers.map((c) => [c.id, `${c.name}${c.phone ? " — " + c.phone : ""}${c.blacklisted ? " ⛔" : ""}`])];
}
function rentalForm(pre) {
  const edit = !!pre.id;
  const r = edit ? pre : null;
  const pickup = pre.pickup_at || ER.roundedNow(), ret = pre.return_due_at || new Date(new Date(pickup).getTime() + 86400000).toISOString();
  // default to a vehicle that is actually free for the proposed period
  const usable = (c) => !["sold", "out_of_service", "maintenance"].includes(c.status);
  const firstCar = ER.carById(pre.car_id) || S.cars.find((c) => usable(c) && !calc.conflicts(S.open, c.id, pickup, ret, pre.id).length)
    || S.cars.find(usable) || S.cars[0] || {};
  const st = settings();
  const charges = (r && r.charges) || [];
  const v = (k, d = "") => esc(r ? r[k] ?? d : pre[k] ?? d);
  ER.sheet(edit ? `${t("editBooking")} #${r.contract_no}` : t("newBooking"), `
  <form class="form" id="rentalForm" data-id="${esc(edit ? r.id : "")}" data-breq="${esc(pre.booking_request_id || "")}">
    <fieldset><legend>${tt("customer")}</legend>
      ${edit ? `<div class="grid2">${ER.field(t("customerName"), `<input name="customer_name" required maxlength="120" value="${v("customer_name")}">`, { req: true })}
        ${ER.field(t("phone"), `<input name="customer_phone" type="tel" maxlength="40" dir="ltr" value="${v("customer_phone")}">`)}
        ${ER.field(t("idNumber"), `<input name="customer_id_number" maxlength="60" value="${v("customer_id_number")}">`)}
        ${ER.field(t("license"), `<input name="customer_license" maxlength="60" value="${v("customer_license")}">`)}</div>`
      : `<input type="search" class="mini-search" data-input="custFilter" placeholder="${tt("searchCustomer")}" aria-label="${tt("searchCustomer")}">
        ${ER.field(t("customer"), ER.select("customer_id", customerOptions(), pre.customer_id || (pre.new_customer ? "__new" : "")), { req: true })}
        <div id="newCust" class="grid2 ${pre.new_customer || !S.customers.length ? "" : "hidden"}">
          ${ER.field(t("customerName"), `<input name="c_name" maxlength="120" value="${esc((pre.new_customer || {}).name || "")}">`, { req: true })}
          ${ER.field(t("phone"), `<input name="c_phone" type="tel" maxlength="40" dir="ltr" value="${esc((pre.new_customer || {}).phone || "")}">`)}
          ${ER.field(t("email"), `<input name="c_email" type="email" maxlength="120" dir="ltr" value="${esc((pre.new_customer || {}).email || "")}">`)}
          ${ER.field(t("idNumber"), `<input name="c_id" maxlength="60">`)}
          ${ER.field(t("license"), `<input name="c_lic" maxlength="60">`)}
          ${ER.field(t("licenseExpiry"), `<input name="c_lic_exp" type="date">`)}
        </div>`}
      <div id="custWarn"></div>
    </fieldset>
    <fieldset><legend>${tt("vehicleAndPeriod")}</legend>
      <div class="grid2">
        ${ER.field(t("pickup"), `<input type="datetime-local" name="pickup_at" required value="${ER.toLocalInput(pickup)}">`, { req: true })}
        ${ER.field(t("return"), `<input type="datetime-local" name="return_due_at" required value="${ER.toLocalInput(ret)}">`, { req: true })}
      </div>
      ${ER.field(t("vehicle"), `<select name="car_id" required></select>`, { req: true })}
      <div class="grid2">
        ${ER.field(t("pickupLocation"), `<input name="pickup_location" maxlength="200" value="${v("pickup_location")}">`)}
        ${ER.field(t("returnLocation"), `<input name="return_location" maxlength="200" value="${v("return_location")}">`)}
        ${S.branches.length > 1 ? ER.field(t("returnBranch"), ER.select("return_branch_id", [["", t("sameBranch")], ...S.branches.map((b) => [b.id, b.name])], r ? r.return_branch_id : "")) : ""}
      </div>
    </fieldset>
    <fieldset><legend>${tt("pricing")}</legend>
      <div class="grid3">
        ${ER.field(t("pricingMode"), ER.select("pricing_mode", [["auto", t("pm_auto")], ["hourly", t("pmode_hourly")], ["daily", t("pmode_daily")], ["weekly", t("pmode_weekly")], ["monthly", t("pmode_monthly")], ["custom", t("pmode_custom")]], r ? r.pricing_mode : "auto"))}
        ${ER.field(t("unitRate"), `<input type="number" name="unit_rate" min="0" step="0.01" value="${v("unit_rate")}">`, { hint: t("unitRateHint") })}
        ${ER.field(t("customTotal"), `<input type="number" name="custom_amount" min="0" step="0.01" value="${r && r.pricing_mode === "custom" ? esc(r.rental_amount) : ""}">`)}
        ${ER.field(t("discount"), `<input type="number" name="discount" min="0" step="0.01" value="${v("discount", 0)}">`)}
        ${ER.field(t("deposit"), `<input type="number" name="deposit" min="0" step="0.01" value="${v("deposit", firstCar.deposit ?? "")}">`, { hint: t("depositHint") })}
        ${ER.field(t("contractLanguage"), ER.langSelect("contract_language", (r && r.contract_language) || S.company.locale || S.lang))}
        ${ER.field(t("kmPerDay"), `<input type="number" name="km_per_day" min="0" value="${v("km_per_day", firstCar.km_per_day ?? st.default_km_per_day ?? 200)}">`, { hint: t("emptyUnlimited") })}
        ${ER.field(t("extraKmRate"), `<input type="number" name="extra_km_rate" min="0" step="0.01" value="${v("extra_km_rate", firstCar.extra_km_rate ?? st.default_extra_km_rate ?? 0.2)}">`)}
      </div>
      <div class="charges"><span class="muted small">${tt("additionalCharges")}</span>
        ${Array.from({ length: CHARGE_ROWS }, (_, i) => `<div class="grid2 charge-row"><input name="ch_label_${i}" maxlength="80" placeholder="${tt("chargeLabel")}" value="${esc((charges[i] || {}).label || "")}" aria-label="${tt("chargeLabel")}">
          <input name="ch_amount_${i}" type="number" min="0" step="0.01" placeholder="0" value="${esc((charges[i] || {}).amount ?? "")}" aria-label="${tt("amount")}"></div>`).join("")}</div>
    </fieldset>
    ${edit ? "" : `<fieldset><legend>${tt("handover")}</legend>
      ${ER.segm("rentalMode", [["reserved", t("reserveOnly")], ["active", t("handOverNow")]], pre.status || "reserved")}<input type="hidden" name="status" value="${esc(pre.status || "reserved")}">
      <div id="outFields" class="grid3 ${pre.status === "active" ? "" : "hidden"}">
        ${ER.field(t("outKm"), `<input type="number" name="out_km" min="0" value="${esc(firstCar.odometer_km ?? "")}">`)}
        ${ER.field(t("outFuel") + " (0–8)", `<input type="number" name="out_fuel" min="0" max="8" value="${esc(firstCar.fuel_level ?? "")}">`)}
        ${ER.field(t("outDamages"), `<input name="out_damages" value="${esc(ER.damagesToText(firstCar.damages))}">`)}
      </div></fieldset>
      ${ER.can("payments.record") ? `<fieldset><legend>${tt("paymentsNow")}</legend>
        <div class="grid3">${ER.field(t("advancePaid"), `<input type="number" name="pay_amount" min="0" step="0.01" placeholder="0">`)}
        ${ER.field(t("paymentMethod"), ER.select("pay_method", ER.methods(), "cash"))}
        ${ER.field(t("currency"), ER.select("pay_currency", ER.currencies().map((c) => [c, c]), ER.baseCur()))}
        ${ER.field(t("depositReceived"), `<input type="number" name="dep_amount" min="0" step="0.01" placeholder="0">`)}
        ${ER.field(t("depositMethod"), ER.select("dep_method", ER.methods(), "cash"))}</div></fieldset>` : ""}`}
    ${!edit && ER.installmentFieldset ? ER.installmentFieldset(pickup) : ""}
    ${ER.field(t("notes"), `<textarea name="notes" maxlength="2000">${v("notes")}</textarea>`)}
    <div class="summary" id="rentalSum" aria-live="polite"></div>
    <p class="form-err hidden" role="alert"></p>
    <div class="row end sticky-actions"><button type="button" class="btn sec" data-act="close">${tt("cancel")}</button><button class="btn" type="submit">${tt(edit ? "save" : "confirmBooking")}</button></div>
  </form>`, { wide: true, noFocus: true });
  fillCars(pre.car_id || (edit ? r.car_id : firstCar.id));
  updateRentalSummary();
}
ER.rentalForm = rentalForm;

function formPeriod(f) {
  const a = ER.fromLocalInput(f.pickup_at.value), b = ER.fromLocalInput(f.return_due_at.value);
  return a && b && b > a ? [a, b] : null;
}
function fillCars(selected) {
  const f = ER.$("#rentalForm"); if (!f) return;
  const per = formPeriod(f), id = f.dataset.id;
  const cur = selected || f.car_id.value;
  const opts = S.cars.filter((c) => !["sold", "out_of_service"].includes(c.status) || c.id === cur).map((c) => {
    const busy = per ? calc.conflicts(S.open, c.id, per[0], per[1], id).length : 0;
    return `<option value="${esc(c.id)}" ${c.id === cur ? "selected" : ""}>${busy ? "✗ " : "✓ "}${esc(ER.carName(c))} — ${esc(c.plate)}${c.status === "maintenance" ? " (" + esc(t("st_maintenance")) + ")" : ""}${busy ? " · " + esc(t("booked")) : ""}</option>`;
  }).join("");
  f.car_id.innerHTML = opts;
}
function readCharges(f) {
  const out = [];
  for (let i = 0; i < CHARGE_ROWS; i++) {
    const label = (f.elements["ch_label_" + i].value || "").trim(), amount = num(f.elements["ch_amount_" + i].value);
    if (amount > 0) out.push({ label: label || t("charge"), amount });
  }
  return out;
}
function quote(f) {
  const car = ER.carById(f.car_id.value); const per = formPeriod(f);
  if (!car || !per) return null;
  const mode = f.pricing_mode.value;
  const unitRate = f.unit_rate.value !== "" ? num(f.unit_rate.value) : undefined;
  const p = calc.price({ pickup: per[0], ret: per[1], mode, rates: ratesOf(car), graceMinutes: grace(), unitRate, customAmount: f.custom_amount.value });
  const charges = readCharges(f);
  const total = calc.rentalTotal({ rentalAmount: p.amount, discount: f.discount.value, charges });
  return { car, per, p, charges, total };
}
function updateRentalSummary() {
  const f = ER.$("#rentalForm"); if (!f) return;
  const box = ER.$("#rentalSum");
  if (f.customer_id) {
    ER.$("#newCust").classList.toggle("hidden", f.customer_id.value !== "__new");
    if (f.c_name) f.c_name.required = f.customer_id.value === "__new";
    const c = ER.custById(f.customer_id.value); let w = "";
    if (c) {
      if (c.blacklisted) w += `<div class="banner bad">⛔ ${tt("customerBlacklisted")}${c.blacklist_reason ? ": " + esc(c.blacklist_reason) : ""}</div>`;
      if (c.license_expiry && c.license_expiry < ER.today()) w += `<div class="banner bad">${tt("licenseExpiredOn")} ${ER.fmtDate(c.license_expiry)}</div>`;
      if (!c.license_no || !c.id_number) w += `<div class="banner">${tt("missingCustomerDocs")}</div>`;
    }
    ER.$("#custWarn").innerHTML = w;
  }
  const qd = quote(f);
  if (!qd) { box.innerHTML = `<span class="muted">${tt("dateOrder")}</span>`; return; }
  const { car, per, p, charges, total } = qd;
  const conf = calc.conflicts(S.open, car.id, per[0], per[1], f.dataset.id);
  const lbl = { hour: t("hours"), day: t("days"), week: t("weeks"), month: t("months"), custom: t("pmode_custom"), cap_daily: t("cappedDaily") };
  let h = "";
  if (conf.length) h += `<div class="banner bad">⚠️ ${tt("errConflict")}: ${conf.map((x) => `<a href="${ER.href("rentals/" + x.id)}">#${esc(x.contract_no)}</a> (${ER.fmtDateTimeText(x.pickup_at)} → ${ER.fmtDateTimeText(x.return_due_at)})`).join(", ")}</div>`;
  if (!ER.hasValidCP(car.id)) h += `<div class="banner bad">⚠️ ${tt("noCP")}</div>`;
  if (car.status === "maintenance") h += `<div class="banner">🔧 ${tt("carInMaintenance")}</div>`;
  h += `<div class="ln"><span>${tt("duration")}</span><span>${p.duration.days} ${tt("days")} (${p.duration.hours} ${tt("hours")})</span></div>`;
  h += p.lines.map((l) => `<div class="ln"><span>${esc(lbl[l.label] || l.label)}: ${l.qty} × ${ER.money(l.rate)}</span><span>${ER.money(l.amount)}</span></div>`).join("");
  if (num(f.discount.value)) h += `<div class="ln"><span>${tt("discount")}</span><span>− ${ER.money(f.discount.value)}</span></div>`;
  h += charges.map((c) => `<div class="ln"><span>${esc(c.label)}</span><span>${ER.money(c.amount)}</span></div>`).join("");
  h += `<div class="ln big"><span>${tt("total")}</span><span>${ER.money(total)}</span></div>`;
  if (f.pay_amount && num(f.pay_amount.value)) h += `<div class="ln"><span>${tt("advancePaid")}</span><span>− ${ER.moneyText(f.pay_amount.value, f.pay_currency.value)}</span></div>`;
  if (num(f.deposit.value)) h += `<div class="ln muted"><span>${tt("deposit")} (${tt("notRevenue")})</span><span>${ER.money(f.deposit.value)}</span></div>`;
  if (ER.installmentPreview) h += ER.installmentPreview(f, total, p.duration.days);
  box.innerHTML = h;
  f.unit_rate.placeholder = p.unitRate;
}
ER.changes["form:rentalForm"] = (el) => {
  const f = el.form;
  if (el.name === "car_id") {
    const c = ER.carById(el.value);
    if (c && !f.dataset.id) { f.deposit.value = c.deposit ?? ""; f.km_per_day.value = c.km_per_day ?? ""; f.extra_km_rate.value = c.extra_km_rate ?? "";
      if (f.out_km) { f.out_km.value = c.odometer_km ?? ""; f.out_fuel.value = c.fuel_level ?? ""; f.out_damages.value = ER.damagesToText(c.damages); } }
    f.unit_rate.value = "";
  }
  if (el.name === "pricing_mode") f.unit_rate.value = "";
  if (el.name === "pickup_at" || el.name === "return_due_at") fillCars();
  updateRentalSummary();
};
ER.changes["input:rentalForm"] = () => updateRentalSummary();
const fillCustomerOptions = (q) => {
  const f = ER.$("#rentalForm"); if (!f) return; const cur = f.customer_id.value; q = q.toLowerCase();
  f.customer_id.innerHTML = customerOptions().filter(([v, l], i) => i < 2 || v === cur || l.toLowerCase().includes(q)).map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(l)}</option>`).join("");
};
const serverCustomerSearch = ER.debounce(async (q) => { try { await ER.searchCustomers(q); fillCustomerOptions(q); } catch (e) { ER.fail(e); } }, 350);
ER.changes["input:custFilter"] = (el) => {
  fillCustomerOptions(el.value);
  if (S.customersTruncated) serverCustomerSearch(el.value); // not every customer is loaded: also search the server
};
ER.actions.rentalMode = (el) => {
  const f = ER.$("#rentalForm"); f.status.value = el.dataset.v;
  ER.$$("#rentalForm .seg button").forEach((b) => { b.classList.toggle("on", b === el); b.setAttribute("aria-pressed", b === el); });
  ER.$("#outFields").classList.toggle("hidden", el.dataset.v !== "active");
};
ER.actions.newRental = (el) => {
  if (!S.cars.length) { ER.toast(t("addVehicleFirst"), "bad"); return; }
  const pre = { car_id: el.dataset.car || "" };
  if (el.dataset.start) { pre.pickup_at = el.dataset.start; pre.return_due_at = new Date(new Date(el.dataset.start).getTime() + 86400000).toISOString(); }
  if (el.dataset.customer) pre.customer_id = el.dataset.customer;
  rentalForm(pre);
};

// find possible duplicates before creating a customer
ER.findDuplicates = async ({ phone, id_number, license_no }, excludeId) => {
  const ors = [];
  const clean = (s) => String(s || "").replace(/[%*_\\]/g, "").trim();
  if (clean(phone)) ors.push(`phone.eq.${ER.pgq(clean(phone))}`);
  if (clean(id_number)) ors.push(`id_number.ilike.${ER.pgq(clean(id_number))}`);
  if (clean(license_no)) ors.push(`license_no.ilike.${ER.pgq(clean(license_no))}`);
  if (!ors.length) return [];
  let q = sb.from("customers").select("id, name, phone, id_number, license_no").eq("company_id", S.company.id).or(ors.join(",")).limit(5);
  if (excludeId) q = q.neq("id", excludeId);
  return ER.check(await q) || [];
};

ER.forms.rentalForm = async (f) => {
  const qd = quote(f); if (!qd) throw new Error(t("dateOrder"));
  const { car, per, p, charges, total } = qd;
  const edit = !!f.dataset.id;
  const conf = calc.conflicts(S.open, car.id, per[0], per[1], f.dataset.id);
  if (conf.length) throw new Error(t("errConflict") + " #" + conf.map((c) => c.contract_no).join(", #"));
  // the car is still out with a customer who is late: the new customer could be promised a car that is not back (hand-over stays blocked)
  const late = !edit && (S.open || []).find((x) => x.car_id === car.id && x.status === "active" && new Date(x.return_due_at) < Date.now());
  if (late && !(await ER.confirm({ title: t("carOverdueTitle"), message: t("carOverdueMsg", { n: late.contract_no, customer: late.customer_name, due: ER.fmtDateTimeText(late.return_due_at) }), confirmText: t("bookAnyway") }))) return;
  const days = p.duration.days;
  const row = {
    car_id: car.id, pickup_at: per[0], return_due_at: per[1], start_date: ER.localDate(per[0]), due_date: ER.localDate(per[1]),
    pickup_location: ER.optStr(f.pickup_location.value), return_location: ER.optStr(f.return_location.value),
    return_branch_id: f.return_branch_id ? f.return_branch_id.value || null : null,
    pricing_mode: p.mode, unit_rate: p.unitRate, units: p.units, rental_amount: p.amount, daily_rate: calc.round2(p.amount / days),
    discount: num(f.discount.value), charges, extra_charges: calc.sumCharges(charges), deposit: ER.optNum(f.deposit.value),
    km_per_day: ER.optNum(f.km_per_day.value), extra_km_rate: ER.optNum(f.extra_km_rate.value),
    contract_language: f.contract_language.value, notes: ER.optStr(f.notes.value),
  };
  if (total < 0) throw new Error(t("errInvalid"));
  if (edit) {
    Object.assign(row, { customer_name: f.customer_name.value.trim(), customer_phone: ER.optStr(f.customer_phone.value),
      customer_id_number: ER.optStr(f.customer_id_number.value), customer_license: ER.optStr(f.customer_license.value) });
    ER.check(await sb.from("rentals").update(row).eq("id", f.dataset.id));
    ER.closeSheet(); ER.toast(t("saved"), "ok"); ER.invalidate("rental"); await ER.reload(); return;
  }
  // customer
  let cust = ER.custById(f.customer_id.value);
  if (!cust) {
    if (f.customer_id.value !== "__new" && S.customers.length) throw new Error(t("selectCustomer"));
    const nc = { name: f.c_name.value.trim(), phone: ER.optStr(f.c_phone.value), email: ER.optStr(f.c_email.value), id_number: ER.optStr(f.c_id.value),
      license_no: ER.optStr(f.c_lic.value), license_expiry: ER.optStr(f.c_lic_exp.value) };
    if (!nc.name) throw new Error(t("required") + ": " + t("customerName"));
    const dups = await ER.findDuplicates(nc);
    if (dups.length) {
      const d = dups[0];
      const use = await ER.confirm({ title: t("possibleDuplicate"), message: t("duplicateMsg", { name: d.name, phone: d.phone || "—" }), confirmText: t("useExisting") });
      if (!use) return;
      cust = ER.custById(d.id) || d;
    } else {
      cust = ER.check(await sb.from("customers").insert({ ...nc, company_id: S.company.id, created_by: S.user.id }).select().single());
    }
  }
  const status = f.status.value === "active" ? "active" : "reserved";
  Object.assign(row, { company_id: S.company.id, customer_id: cust.id, customer_name: cust.name, customer_phone: cust.phone, customer_id_number: cust.id_number,
    customer_license: cust.license_no, status, branch_id: car.branch_id || null, created_by: S.user.id, advance_paid: 0,
    source: f.dataset.breq ? "online" : "office" });
  if (status === "active") Object.assign(row, { out_km: ER.optNum(f.out_km.value), out_fuel: ER.optNum(f.out_fuel.value), out_damages: ER.textToDamages(f.out_damages.value) });
  const created = ER.check(await sb.from("rentals").insert(row).select().single());
  // initial payments
  if (f.pay_amount && num(f.pay_amount.value) > 0) {
    const cur = f.pay_currency.value;
    ER.check(await sb.from("payments").insert({ company_id: S.company.id, rental_id: created.id, kind: "payment", method: f.pay_method.value, currency: cur,
      exchange_rate: ER.rates()[cur] || 1, amount: num(f.pay_amount.value), note: t("advancePaid"), created_by: S.user.id }));
  }
  if (f.dep_amount && num(f.dep_amount.value) > 0) {
    ER.check(await sb.from("payments").insert({ company_id: S.company.id, rental_id: created.id, kind: "deposit_in", method: f.dep_method.value,
      amount: num(f.dep_amount.value), created_by: S.user.id }));
  }
  if (ER.saveInstallmentsFromForm) await ER.saveInstallmentsFromForm(f, created, total, p.duration.days);
  if (f.dataset.breq) ER.check(await sb.from("booking_requests").update({ status: "accepted", rental_id: created.id, handled_by: S.user.id, handled_at: new Date().toISOString() }).eq("id", f.dataset.breq));
  ER.closeSheet(); ER.toast(t("bookingSaved", { n: created.contract_no }), "ok");
  await ER.reload(); ER.go("rentals/" + created.id);
  if (status === "active" && ER.can("inspections.manage")) setTimeout(() => ER.inspectionForm(created.id, "pickup", { activate: false }), 50);
};

// ---------------------------------------------------------------- detail
function loadRental(id) {
  const key = "rental:" + id;
  return ER.useAsync(key, async () => ER.check(await sb.from("rentals").select("*").eq("id", id).maybeSingle()));
}
function rentalDetail(route) {
  const { data: r, loading } = loadRental(route.id);
  if (loading) return ER.loading();
  if (!r || r.__error) return ER.empty(t("notFound"), `<a class="btn sec" href="${ER.href("rentals")}">${tt("back")}</a>`);
  const tab = route.sub || "overview";
  const car = ER.carById(r.car_id) || { name: "—", plate: "" };
  const state = ER.rentalState(r);
  const tabs = [["overview", t("overview")], ["payments", t("payments")], ["inspection", t("inspections")], ["contract", t("contract")]];
  if (ER.can("audit.view")) tabs.push(["history", t("changeHistory")]);
  const canM = ER.canWrite("rentals.manage");
  const actions = [];
  if (r.status === "reserved" && canM && ER.can("inspections.manage")) actions.push(`<button class="btn" data-act="handover" data-id="${esc(r.id)}">🔑 ${tt("handOver")}</button>`);
  if (r.status === "active" && canM) actions.push(`<button class="btn" data-act="returnForm" data-id="${esc(r.id)}">↩ ${tt("returnCar")}</button>`);
  if (["reserved", "active"].includes(r.status) && canM) actions.push(`<button class="btn sec" data-act="extendForm" data-id="${esc(r.id)}">⏩ ${tt("extend")}</button>`, `<button class="btn sec" data-act="editRental" data-id="${esc(r.id)}">✏️ ${tt("edit")}</button>`);
  if (r.status !== "cancelled" && ER.canWrite("payments.record")) actions.push(`<button class="btn sec" data-act="payForm" data-id="${esc(r.id)}">💵 ${tt("recordPayment")}</button>`);
  if (r.customer_phone) actions.push(`<button class="btn sec" data-act="msgMenu" data-id="${esc(r.id)}">💬 WhatsApp</button>`);
  if (r.status === "reserved" && canM) actions.push(`<button class="btn danger-ghost" data-act="cancelRental" data-id="${esc(r.id)}">${tt("cancelBooking")}</button>`);
  if (ER.can("rentals.delete")) actions.push(`<button class="btn danger-ghost" data-act="deleteRental" data-id="${esc(r.id)}">${tt("delete")}</button>`);
  const body = { overview: rentalOverview, payments: ER.paymentsPanel, inspection: (x) => ER.inspectionPanel(x), contract: (x) => ER.contractPanel(x), history: historyPanel }[tab] || rentalOverview;
  return `<div class="crumbs"><a href="${ER.href("rentals")}">${tt("nav_rentals")}</a> / #${esc(r.contract_no)}</div>
  <div class="profile-head card">
    <div class="grow"><h1>${tt("contract")} #${esc(r.contract_no)} ${ER.badge(state)} ${r.source === "online" ? ER.badge("new", t("online")) : ""}</h1>
      <div>${ER.carLabel(car)} · <a href="${r.customer_id ? ER.href("customers/" + r.customer_id) : "#"}">${esc(r.customer_name)}</a> <span class="muted" dir="ltr">${esc(r.customer_phone || "")}</span></div>
      <div class="muted">${ER.fmtDateTime(r.pickup_at)} → ${ER.fmtDateTime(r.return_due_at)}${r.actual_return_at ? ` · ${tt("returnedAt")} ${ER.fmtDateTime(r.actual_return_at)}` : ""}</div></div>
    <div class="kpis xs">${ER.kpi(t("total"), ER.money(r.total ?? ER.expectedTotal(r)))}${ER.kpi(t("paid"), ER.money(r.paid_total))}
      ${ER.kpi(t("balance"), ER.money(r.status === "cancelled" ? 0 : ER.balance(r)), { cls: ER.balance(r) > 0.009 && r.status !== "cancelled" ? "neg" : "" })}${ER.kpi(t("depositHeld"), ER.money(r.deposit_held))}</div>
  </div>
  <div class="row wrap gap-s actions-bar">${actions.join("")}</div>
  ${ER.tabsBar(tabs, tab, "rentals/" + r.id)}<section class="tab-body">${body(r)}</section>`;
}

function rentalOverview(r) {
  const car = ER.carById(r.car_id) || {};
  const days = calc.duration(r.pickup_at, r.return_due_at, grace()).days;
  const lines = [
    [t("pricingMode"), tt("pmode_" + r.pricing_mode)], [t("duration"), `${days} ${tt("days")}`],
    [t("rentalAmount"), ER.money(r.rental_amount ?? num(r.daily_rate) * days)], [t("discount"), num(r.discount) ? "− " + ER.money(r.discount) : "—"],
    ...(r.charges || []).map((c) => [c.label, ER.money(c.amount)]),
    ...(num(r.extra_km_charge) ? [[t("extraKm"), ER.money(r.extra_km_charge)]] : []),
    ...(num(r.late_fee) ? [[t("lateFee"), ER.money(r.late_fee)]] : []),
    [r.status === "returned" ? t("total") : t("expected"), `<b>${ER.money(r.total ?? ER.expectedTotal(r))}</b>`],
    [t("paid"), ER.money(r.paid_total)], [t("balance"), `<b class="${ER.balance(r) > 0.009 ? "neg" : ""}">${ER.money(r.status === "cancelled" ? 0 : ER.balance(r))}</b>`],
    [t("deposit") + " (" + t("agreed") + ")", r.deposit !== null ? ER.money(r.deposit) : "—"], [t("depositHeld"), ER.money(r.deposit_held)],
  ];
  const ext = (r.extensions || []).length ? `<div class="card"><h3>${tt("extensions")}</h3><ul class="plain">${r.extensions.map((x) => `<li>${ER.fmtDateTime(x.at)}: ${ER.fmtDateTimeText(x.from)} → <b>${ER.fmtDateTimeText(x.to)}</b>${x.amount_after !== undefined ? ` · ${ER.moneyText(x.amount_before)} → ${ER.moneyText(x.amount_after)}` : ""}</li>`).join("")}</ul></div>` : "";
  return `<div class="grid-2">
    <div class="card"><h3>${tt("rentalDetails")}</h3>${ER.kv([
      [t("vehicle"), ER.carLabel(car)], [t("pickup"), ER.fmtDateTime(r.pickup_at)], [t("return"), ER.fmtDateTime(r.return_due_at)],
      ...(r.actual_return_at ? [[t("returnedAt"), ER.fmtDateTime(r.actual_return_at)]] : []),
      [t("pickupLocation"), esc(r.pickup_location || "—")], [t("returnLocation"), esc(r.return_location || "—")],
      ...(S.branches.length > 1 ? [[t("branch"), esc((ER.branchById(r.branch_id) || {}).name || "—")]] : []),
      [t("kmPerDay"), r.km_per_day ? esc(r.km_per_day) : t("unlimited")], [t("extraKmRate"), r.extra_km_rate !== null ? ER.money(r.extra_km_rate) : "—"],
      [t("outKm"), esc(r.out_km ?? "—")], [t("outFuel"), ER.fuelBar(r.out_fuel)],
      ...(r.status === "returned" ? [[t("inKm"), esc(r.in_km ?? "—")], [t("inFuel"), ER.fuelBar(r.in_fuel)]] : []),
      [t("idNumber"), esc(r.customer_id_number || "—")], [t("license"), esc(r.customer_license || "—")],
      [t("notes"), esc(r.notes || "—")], ...(r.cancel_reason ? [[t("cancelReason"), esc(r.cancel_reason)]] : []),
      [t("createdBy"), esc(ER.memberName(r.created_by))],
    ])}</div>
    <div class="card"><h3>${tt("amounts")}</h3>${ER.kv(lines)}</div>
  </div>${ext}`;
}

function historyPanel(r) {
  const { data, loading } = ER.useAsync("audit:rental:" + r.id, async () => ER.check(await sb.from("audit_log").select("*").eq("company_id", S.company.id)
    .in("table_name", ["rentals", "payments", "inspections", "rental_contracts"]).or(`record_id.eq.${ER.pgq(r.id)},new_data->>rental_id.eq.${ER.pgq(r.id)},old_data->>rental_id.eq.${ER.pgq(r.id)}`).order("created_at", { ascending: false }).limit(200)));
  if (loading) return ER.loading();
  return ER.auditList(data || []);
}

// ---------------------------------------------------------------- payments
ER.paymentsPanel = (r) => {
  const { data, loading } = ER.useAsync("pay:" + r.id, async () => ER.check(await sb.from("payments").select("*").eq("rental_id", r.id).order("paid_at", { ascending: false })));
  if (loading) return ER.loading();
  const rows = data || [];
  return `${ER.canWrite("payments.record") && r.status !== "cancelled" ? `<div class="row end gap-s">
      <button class="btn sm" data-act="payForm" data-id="${esc(r.id)}">＋ ${tt("recordPayment")}</button>
      <button class="btn sm sec" data-act="payForm" data-id="${esc(r.id)}" data-kind="deposit_in">＋ ${tt("receiveDeposit")}</button>
      ${num(r.deposit_held) > 0 ? `<button class="btn sm sec" data-act="payForm" data-id="${esc(r.id)}" data-kind="deposit_out">${tt("returnDeposit")}</button>
        <button class="btn sm sec" data-act="payForm" data-id="${esc(r.id)}" data-kind="deposit_applied">${tt("applyDeposit")}</button>` : ""}</div>` : ""}
  ${ER.installmentsPanel ? ER.installmentsPanel(r) : ""}
  ${ER.paymentsTable("pays-" + r.id, rows, { hideRental: true })}`;
};
ER.paymentsTable = (id, rows, opts = {}) => ER.table(id, { rows, exportName: "payments", empty: t("noPayments"), defaultSort: ["paid_at", -1],
  search: opts.search ? (p) => [p.receipt_no, p.reference, p.note, t("pk_" + p.kind)].join(" ") : null,
  cols: [
    { key: "receipt_no", label: t("receiptNo"), render: (p) => `<span dir="ltr">${esc(p.receipt_no ?? "")}</span>`, cls: "num" },
    { key: "paid_at", label: t("date"), render: (p) => ER.fmtDateTime(p.paid_at), csv: (p) => ER.fmtDateTimeText(p.paid_at) },
    ...(opts.hideRental ? [] : [{ key: "rental", label: t("contract"), render: (p) => p.rental_id ? `<a href="${ER.href("rentals/" + p.rental_id)}">${tt("open")}</a>` : "—", sort: false, csv: (p) => p.rental_id || "" }]),
    { key: "kind", label: t("type"), render: (p) => ER.badge(p.kind === "refund" || p.kind === "deposit_out" ? "expired" : p.kind === "payment" ? "ok" : "new", t("pk_" + p.kind)), csv: (p) => t("pk_" + p.kind) },
    { key: "method", label: t("paymentMethod"), render: (p) => tt("pm_" + p.method), csv: (p) => t("pm_" + p.method) },
    { key: "amount", label: t("amount"), render: (p) => `${ER.money(p.amount, p.currency)}${p.currency !== ER.baseCur() ? `<div class="muted small">= ${ER.moneyText(p.amount_base)}</div>` : ""}`, cls: "num", sort: (p) => num(p.amount_base), csv: (p) => `${p.amount} ${p.currency}` },
    { key: "note", label: t("notes"), render: (p) => esc([p.reference, p.note].filter(Boolean).join(" · ") || "—") },
    { key: "state", label: t("status"), render: (p) => p.voided_at ? `${ER.badge("cancelled", t("voided"))}<div class="muted small">${esc(p.void_reason || "")}</div>` : ER.badge("ok", t("valid")), sort: (p) => (p.voided_at ? 1 : 0), csv: (p) => (p.voided_at ? "void" : "") },
    { key: "act", label: "", sort: false, csv: () => "", render: (p) => `<div class="row gap-s nowrap"><button class="btn xs ghost" data-act="receipt" data-id="${esc(p.id)}" aria-label="${tt("receipt")}">🧾</button>
      ${!p.voided_at && ER.canWrite("finance.manage") ? `<button class="btn xs danger-ghost" data-act="voidPayment" data-id="${esc(p.id)}" data-rental="${esc(p.rental_id || "")}">${tt("void")}</button>` : ""}</div>` },
  ] });

ER.actions.payForm = async (el) => {
  const r = rentalById(el.dataset.id) || ER.check(await sb.from("rentals").select("*").eq("id", el.dataset.id).single());
  const kind = el.dataset.kind || "payment";
  const bal = ER.balance(r);
  const def = el.dataset.amount ? num(el.dataset.amount) : kind === "payment" ? Math.max(0, bal) : kind === "deposit_in" ? Math.max(0, num(r.deposit) - num(r.deposit_held)) : kind === "deposit_applied" ? Math.min(num(r.deposit_held), Math.max(0, bal)) : num(r.deposit_held);
  ER.sheet(t("pk_" + kind) + ` — #${r.contract_no}`, `<form class="form" id="payForm" data-id="${esc(r.id)}">
    <div class="summary"><div class="ln"><span>${tt("balance")}</span><b>${ER.money(bal)}</b></div><div class="ln"><span>${tt("depositHeld")}</span><b>${ER.money(r.deposit_held)}</b></div></div>
    ${ER.field(t("type"), ER.select("kind", ["payment", "refund", "deposit_in", "deposit_out", "deposit_applied"].map((k) => [k, t("pk_" + k)]), kind))}
    ${ER.moneyFields("p_", { amount: def ? calc.round2(def) : "", req: true })}
    <div class="grid2">${ER.field(t("paymentMethod"), ER.select("method", ER.methods(), "cash"))}
      ${ER.field(t("date"), `<input type="datetime-local" name="paid_at" value="${ER.toLocalInput(new Date().toISOString())}" required>`)}
      ${ER.field(t("reference"), `<input name="reference" maxlength="120" dir="ltr">`, { hint: t("referenceHint") })}</div>
    ${ER.field(t("notes"), `<input name="note" maxlength="500">`)}
    <p class="muted small" id="payHint">${tt("pkHint_" + kind)}</p>
    <p class="form-err hidden" role="alert"></p><button class="btn block" type="submit">${tt("save")}</button></form>`);
};
ER.changes["form:payForm"] = (el) => { if (el.name === "kind") ER.$("#payHint").textContent = t("pkHint_" + el.value); };
ER.forms.payForm = async (f) => {
  const r = rentalById(f.dataset.id) || ER.check(await sb.from("rentals").select("*").eq("id", f.dataset.id).single());
  const kind = f.kind.value, amount = num(f.p_amount.value);
  if (amount <= 0) throw new Error(t("amountPositive"));
  const rate = await ER.readRate(f.p_currency.value, f.p_rate.value); if (rate === null) return;
  const base = calc.toBase(amount, rate);
  if ((kind === "deposit_out" || kind === "deposit_applied") && base > num(r.deposit_held) + 0.009) throw new Error(t("exceedsDeposit"));
  if (kind === "refund" && base > num(r.paid_total) + 0.009) throw new Error(t("exceedsPaid"));
  // applying more deposit than is owed would turn the deposit into an overpayment
  if (kind === "deposit_applied" && base > Math.max(0, ER.balance(r)) + 0.009) throw new Error(t("exceedsBalance"));
  const p = ER.check(await sb.from("payments").insert({ company_id: S.company.id, rental_id: r.id, kind, method: kind === "deposit_applied" ? "other" : f.method.value,
    currency: f.p_currency.value, exchange_rate: rate, amount, paid_at: ER.fromLocalInput(f.paid_at.value), reference: ER.optStr(f.reference.value),
    note: ER.optStr(f.note.value), created_by: S.user.id }).select().single());
  ER.closeSheet(); ER.toast(t("paymentSaved", { n: p.receipt_no }), "ok"); ER.invalidate("pay:"); ER.invalidate("rental:"); ER.invalidate("fin"); await ER.reload();
};
ER.actions.voidPayment = async (el) => {
  const reason = await ER.confirm({ title: t("voidPayment"), message: t("voidPaymentMsg"), danger: true, confirmText: t("void"), reason: true });
  if (!reason) return;
  ER.check(await sb.from("payments").update({ voided_at: new Date().toISOString(), void_reason: reason }).eq("id", el.dataset.id));
  ER.toast(t("saved"), "ok"); ER.invalidate("pay"); ER.invalidate("rental:"); ER.invalidate("fin"); await ER.reload();
};
ER.actions.receipt = async (el) => {
  const p = ER.check(await sb.from("payments").select("*").eq("id", el.dataset.id).single());
  const r = p.rental_id ? ER.check(await sb.from("rentals").select("*").eq("id", p.rental_id).single()) : null;
  const co = S.company, L = ER.docLang(el, r && r.contract_language); // document language: chosen, else the contract's
  const doc = ER.inLang(L, () => `<div id="receiptDoc" class="doc receipt" dir="${ER.dir(L)}" lang="${L}">
    <div class="doc-head"><div>${co.logo_path ? `<img class="doc-logo" src="${esc(ER.publicUrl(co.logo_path))}" alt="">` : ""}<h2>${esc(co.name)}</h2><div>${esc(co.address || "")} ${esc(co.phone || "")}</div></div>
    <div class="doc-no">${tt("receipt")} <b>#${esc(p.receipt_no)}</b><br>${ER.fmtDateTime(p.paid_at)}</div></div>
    <table>${[[t("type"), tt("pk_" + p.kind)], [t("amount"), ER.money(p.amount, p.currency) + (p.currency !== ER.baseCur() ? ` (= ${ER.moneyText(p.amount_base)})` : "")],
      [t("paymentMethod"), tt("pm_" + p.method)], ...(r ? [[t("contract"), "#" + esc(r.contract_no)], [t("customer"), esc(r.customer_name)], [t("balance"), ER.money(ER.balance(r))]] : []),
      ...(p.reference ? [[t("reference"), esc(p.reference)]] : []), ...(p.voided_at ? [[t("status"), `<b>${tt("voided")}</b> — ${esc(p.void_reason)}`]] : [])].map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join("")}</table>
    <div class="sig"><div>${tt("receivedBy")}<br><br>${esc(ER.memberName(p.created_by))}</div></div></div>`);
  ER.sheet(t("receipt") + " #" + p.receipt_no, `${ER.docLangBar("receipt", { id: p.id }, L)}${doc}
    <div class="row mt-s"><button class="btn" data-act="printEl" data-el="receiptDoc">🖨 ${tt("print")}</button><button class="btn sec" data-act="receiptPdf" data-id="${esc(p.id)}" data-lang="${L}">📄 PDF</button>
    ${r && r.customer_phone ? `<button class="btn sec" data-act="sendMsg" data-key="payment_receipt" data-id="${esc(r.id)}" data-amount="${esc(ER.moneyText(p.amount, p.currency))}" data-receipt="${esc(p.receipt_no)}">💬 WhatsApp</button>` : ""}</div>`);
};
// receipt as a text PDF (same content as the printed receipt), in the chosen document language
ER.actions.receiptPdf = async (el) => {
  const p = ER.check(await sb.from("payments").select("*").eq("id", el.dataset.id).single());
  const r = p.rental_id ? ER.check(await sb.from("rentals").select("*").eq("id", p.rental_id).single()) : null;
  const co = S.company, iso = (x) => "\u2066" + x + "\u2069", L = ER.docLang(el, r && r.contract_language);
  const model = ER.inLang(L, () => ({ lang: L, title: `${t("receipt")} #${p.receipt_no} — ${co.name}`, author: co.name, footer: `${co.name} · ${t("receipt")} #${p.receipt_no}`, pageLabel: t("pdfPage"),
    images: { logo: co.logo_path ? ER.publicUrl(co.logo_path) : null },
    blocks: [{ t: "header", logo: "logo", start: [{ text: co.name, size: 15, bold: true }, { text: [co.address, co.phone && iso(co.phone)].filter(Boolean).join(" · "), muted: true }],
      end: [{ text: t("receipt"), bold: true, size: 12 }, { text: iso("#" + p.receipt_no), bold: true, size: 14 }, { text: iso(ER.fmtDateTimeText(p.paid_at)), muted: true }] },
    { t: "kv", rows: [[t("type"), t("pk_" + p.kind)], [t("amount"), iso(ER.moneyText(p.amount, p.currency)) + (p.currency !== ER.baseCur() ? ` (= ${iso(ER.moneyText(p.amount_base))})` : ""), { bold: true }],
      [t("paymentMethod"), t("pm_" + p.method)], ...(r ? [[t("contract"), iso("#" + r.contract_no)], [t("customer"), r.customer_name || ""], [t("balance"), iso(ER.moneyText(ER.balance(r)))]] : []),
      ...(p.reference ? [[t("reference"), p.reference]] : []), ...(p.voided_at ? [[t("status"), `${t("voided")} — ${p.void_reason || ""}`]] : [])] },
    { t: "sigs", items: [{ label: t("receivedBy"), name: ER.memberName(p.created_by) }] }] }));
  await ER.textPdf(model, `receipt-${p.receipt_no}.pdf`, el);
};
ER.actions.printEl = (el) => { ER.$("#printArea").innerHTML = ER.$("#" + el.dataset.el).outerHTML; window.print(); };

// ---------------------------------------------------------------- extend / edit / cancel / delete
ER.actions.editRental = async (el) => { const r = ER.check(await sb.from("rentals").select("*").eq("id", el.dataset.id).single()); rentalForm(r); };
ER.actions.extendForm = async (el) => {
  const r = ER.check(await sb.from("rentals").select("*").eq("id", el.dataset.id).single());
  const newEnd = new Date(new Date(r.return_due_at).getTime() + 86400000).toISOString();
  ER.sheet(`${t("extend")} #${r.contract_no}`, `<form class="form" id="extendForm" data-id="${esc(r.id)}">
    <p>${tt("currentReturn")}: <b>${ER.fmtDateTime(r.return_due_at)}</b></p>
    ${ER.field(t("newReturn"), `<input type="datetime-local" name="to" required value="${ER.toLocalInput(newEnd)}">`, { req: true })}
    <label class="f check"><input type="checkbox" name="reprice" checked> ${tt("repriceExtension")}</label>
    <div class="summary" id="extSum"></div><p class="form-err hidden" role="alert"></p><button class="btn block" type="submit">${tt("extend")}</button></form>`);
  ER._ext = r; updateExt();
};
function extQuote(f) {
  const r = ER._ext; const car = ER.carById(r.car_id) || {};
  const to = ER.fromLocalInput(f.to.value); if (!to || to <= r.pickup_at) return null;
  const p = r.pricing_mode === "custom" ? { amount: calc.round2(num(r.rental_amount) / Math.max(1, num(r.units)) * calc.duration(r.pickup_at, to, grace()).days), units: calc.duration(r.pickup_at, to, grace()).days, unitRate: r.unit_rate, mode: "custom" }
    : calc.price({ pickup: r.pickup_at, ret: to, mode: r.pricing_mode, rates: ratesOf(car), graceMinutes: grace(), unitRate: r.unit_rate });
  return { to, p, conflicts: calc.conflicts(S.open, r.car_id, r.pickup_at, to, r.id) };
}
function updateExt() {
  const f = ER.$("#extendForm"); if (!f) return; const q = extQuote(f); const r = ER._ext;
  ER.$("#extSum").innerHTML = !q ? `<span class="muted">${tt("dateOrder")}</span>` : `${q.conflicts.length ? `<div class="banner bad">${tt("errConflict")}: ${q.conflicts.map((c) => "#" + esc(c.contract_no)).join(", ")}</div>` : ""}
    <div class="ln"><span>${tt("rentalAmount")}</span><span>${ER.money(r.rental_amount)} → <b>${ER.money(f.reprice.checked ? q.p.amount : r.rental_amount)}</b></span></div>`;
}
ER.changes["form:extendForm"] = updateExt; ER.changes["input:extendForm"] = updateExt;
ER.forms.extendForm = async (f) => {
  const q = extQuote(f); const r = ER._ext; if (!q) throw new Error(t("dateOrder"));
  if (q.to <= r.return_due_at && r.status === "active" && !(await ER.confirm({ title: t("shortenBooking"), message: t("shortenMsg") }))) return;
  const amount = f.reprice.checked ? q.p.amount : num(r.rental_amount);
  const ext = [...(r.extensions || []), { at: new Date().toISOString(), from: r.return_due_at, to: q.to, by: S.user.id, amount_before: num(r.rental_amount), amount_after: amount }];
  ER.check(await sb.from("rentals").update({ return_due_at: q.to, due_date: ER.localDate(q.to), rental_amount: amount, units: f.reprice.checked ? q.p.units : r.units, extensions: ext }).eq("id", r.id));
  if (ER.replanAfterChange) await ER.replanAfterChange(r.id);
  ER.closeSheet(); ER.toast(t("saved"), "ok"); ER.invalidate("rental:"); await ER.reload();
};
ER.actions.cancelRental = async (el) => {
  const reason = await ER.confirm({ title: t("cancelBooking"), message: t("cancelMsg"), danger: true, confirmText: t("cancelBooking"), reason: true, reasonLabel: t("cancelReason") });
  if (!reason) return;
  ER.check(await sb.from("rentals").update({ status: "cancelled", cancel_reason: reason }).eq("id", el.dataset.id));
  ER.toast(t("saved"), "ok"); ER.invalidate("rental:"); await ER.reload();
  const r = ER.check(await sb.from("rentals").select("paid_total, deposit_held").eq("id", el.dataset.id).single());
  if (num(r.paid_total) > 0 || num(r.deposit_held) > 0) ER.toast(t("cancelRefundHint"), "bad");
};
ER.actions.deleteRental = async (el) => {
  const { count } = await sb.from("payments").select("id", { count: "exact", head: true }).eq("rental_id", el.dataset.id);
  if (count) { ER.toast(t("rentalHasPayments"), "bad"); return; }
  if (!(await ER.confirm({ title: t("deleteRental"), message: t("deleteRentalMsg"), danger: true, confirmText: t("delete") }))) return;
  ER.check(await sb.from("rentals").delete().eq("id", el.dataset.id));
  ER.toast(t("deleted")); await ER.reload(); ER.go("rentals");
};

// ---------------------------------------------------------------- return (check-in)
ER.actions.returnForm = async (el) => {
  const r = ER.check(await sb.from("rentals").select("*").eq("id", el.dataset.id).single());
  const pick = ER.check(await sb.from("inspections").select("*").eq("rental_id", r.id).eq("kind", "pickup").maybeSingle());
  ER._ret = { r, pick };
  const st = settings();
  const acc = Object.keys((pick && pick.accessories) || {}).filter((k) => pick.accessories[k]);
  ER.sheet(`${t("returnCar")} #${r.contract_no}`, `<form class="form" id="returnForm" data-id="${esc(r.id)}">
    <fieldset><legend>${tt("returnInspection")}</legend><div class="grid3">
      ${ER.field(t("returnedAt"), `<input type="datetime-local" name="actual_return_at" required value="${ER.toLocalInput(new Date().toISOString())}">`, { req: true })}
      ${ER.field(t("inKm"), `<input type="number" name="in_km" min="${esc(r.out_km ?? 0)}" ${r.out_km !== null ? "required" : ""} inputmode="numeric">`, { req: r.out_km !== null })}
      ${ER.field(t("inFuel") + " (0–8)", `<input type="number" name="in_fuel" min="0" max="8">`)}
      ${ER.field(t("exterior"), ER.select("exterior_condition", [["", "—"], ...["excellent", "good", "fair", "poor"].map((c) => [c, t("cond_" + c)])], ""))}
      ${ER.field(t("interior"), ER.select("interior_condition", [["", "—"], ...["excellent", "good", "fair", "poor"].map((c) => [c, t("cond_" + c)])], ""))}
      ${S.branches.length > 1 ? ER.field(t("returnBranch"), ER.select("return_branch_id", S.branches.map((b) => [b.id, b.name]), r.return_branch_id || r.branch_id || "")) : ""}
    </div>
    ${ER.field(t("newDamages"), `<input name="in_damages" value="${esc(ER.damagesToText(r.out_damages))}">`, { hint: t("damagesHint") })}
    ${acc.length ? `<div class="f"><span>${tt("missingAccessories")}</span><div class="checks">${acc.map((a) => `<label class="check"><input type="checkbox" name="missing" value="${esc(a)}"> ${tt("acc_" + a)}</label>`).join("")}</div></div>` : ""}
    ${ER.field(t("photos"), `<input type="file" name="photos" accept="image/*" multiple capture="environment">`)}
    </fieldset>
    <fieldset><legend>${tt("charges")}</legend><div class="grid3">
      ${ER.field(t("rentalAmount"), `<input type="number" name="rental_amount" min="0" step="0.01" required value="${esc(r.rental_amount ?? calc.round2(num(r.daily_rate) * calc.duration(r.pickup_at, r.return_due_at, grace()).days))}">`, { req: true })}
      ${ER.field(t("extraKm"), `<input type="number" name="extra_km_charge" min="0" step="0.01" value="0">`, { hint: t("autoCalculated") })}
      ${ER.field(t("lateFee"), `<input type="number" name="late_fee" min="0" step="0.01" value="0">`, { hint: t("autoCalculated") })}
      ${ER.field(t("fuelCharge"), `<input type="number" name="fuel_charge" min="0" step="0.01" value="0">`, { hint: st.fuel_charge_per_eighth ? t("autoCalculated") : "" })}
      ${ER.field(t("damageCharge"), `<input type="number" name="damage_charge" min="0" step="0.01" value="0">`)}
      ${ER.field(t("otherCharges"), `<input type="number" name="other_charge" min="0" step="0.01" value="0">`)}
      ${ER.field(t("discount"), `<input type="number" name="discount" min="0" step="0.01" value="${esc(r.discount ?? 0)}">`)}
    </div></fieldset>
    <fieldset><legend>${tt("settlement")}</legend><div class="grid3">
      ${ER.field(t("applyDeposit"), `<input type="number" name="apply_dep" min="0" step="0.01" value="0">`, { hint: t("depositHeld") + ": " + ER.moneyText(r.deposit_held) })}
      ${ER.field(t("returnDeposit"), `<input type="number" name="return_dep" min="0" step="0.01" value="0">`)}
      ${ER.field(t("depositMethod"), ER.select("return_dep_method", ER.methods(), "cash"))}
      ${ER.field(t("paymentNow"), `<input type="number" name="pay_now" min="0" step="0.01" value="0">`)}
      ${ER.field(t("paymentMethod"), ER.select("pay_method", ER.methods(), "cash"))}
    </div></fieldset>
    ${ER.sigBlock("sigReturn", t("customerSignature"))}
    ${ER.field(t("notes"), `<textarea name="notes" maxlength="2000"></textarea>`)}
    <div class="summary" id="returnSum" aria-live="polite"></div>
    <p class="form-err hidden" role="alert"></p>
    <div class="row end sticky-actions"><button type="button" class="btn sec" data-act="close">${tt("cancel")}</button><button class="btn" type="submit">${tt("completeReturn")}</button></div>
  </form>`, { wide: true, after: () => ER.initPads() });
  autoReturnCharges(true);
};
function returnCalc(f) {
  const { r } = ER._ret;
  const at = ER.fromLocalInput(f.actual_return_at.value) || new Date().toISOString();
  const days = calc.duration(r.pickup_at, r.return_due_at, grace()).days;
  const mil = calc.mileage(r.out_km, f.in_km.value === "" ? null : num(f.in_km.value), r.km_per_day, Math.max(days, calc.duration(r.pickup_at, at, grace()).days), r.extra_km_rate);
  const late = calc.lateFee(r.return_due_at, at, latePolicy(r));
  const per8 = num(settings().fuel_charge_per_eighth);
  const fuelDiff = r.out_fuel !== null && f.in_fuel.value !== "" ? Math.max(0, num(r.out_fuel) - num(f.in_fuel.value)) : 0;
  const charges = [...(r.charges || [])];
  if (num(f.fuel_charge.value)) charges.push({ label: t("fuelCharge"), amount: num(f.fuel_charge.value) });
  if (num(f.damage_charge.value)) charges.push({ label: t("damageCharge"), amount: num(f.damage_charge.value) });
  if (num(f.other_charge.value)) charges.push({ label: t("otherCharges"), amount: num(f.other_charge.value) });
  const total = calc.rentalTotal({ rentalAmount: f.rental_amount.value, discount: f.discount.value, charges, extraKmCharge: f.extra_km_charge.value, lateFee: f.late_fee.value });
  return { at, mil, late, fuelCharge: calc.round2(fuelDiff * per8), charges, total };
}
function autoReturnCharges(initial) {
  const f = ER.$("#returnForm"); if (!f) return; const c = returnCalc(f);
  if (initial || !f.extra_km_charge.dataset.touched) f.extra_km_charge.value = c.mil.charge;
  if (initial || !f.late_fee.dataset.touched) f.late_fee.value = c.late.fee;
  if (initial || !f.fuel_charge.dataset.touched) f.fuel_charge.value = c.fuelCharge;
  updateReturnSummary();
}
function updateReturnSummary(setDefaults) {
  const f = ER.$("#returnForm"); if (!f) return; const { r } = ER._ret; const c = returnCalc(f);
  const balance = calc.round2(c.total - num(r.paid_total));
  if (setDefaults !== false && !f.apply_dep.dataset.touched) f.apply_dep.value = calc.round2(Math.min(num(r.deposit_held), Math.max(0, balance)));
  if (setDefaults !== false && !f.return_dep.dataset.touched) f.return_dep.value = calc.round2(Math.max(0, num(r.deposit_held) - num(f.apply_dep.value)));
  const after = calc.round2(balance - num(f.apply_dep.value) - num(f.pay_now.value));
  const km = (n) => `<span dir="ltr">${ER.fmtNum(n)} km</span>`;
  ER.$("#returnSum").innerHTML = `
    ${c.mil.driven !== null ? `<div class="ln"><span>${tt("kmDriven")}</span><b>${km(c.mil.driven)}</b></div>${c.mil.allowed !== null ? `<div class="ln"><span>${tt("kmAllowed")}</span><span>${km(c.mil.allowed)}</span></div>` : ""}
      <div class="ln ${c.mil.extraKm ? "neg" : "pos"}"><span>${c.mil.extraKm ? tt("extraKm") + ": " + km(c.mil.extraKm) : "✔ " + tt("noExtraKm")}</span><span>${c.mil.extraKm ? ER.money(c.mil.charge) : ""}</span></div>` : r.out_km !== null ? `<div class="ln muted">${tt("enterInKm")}</div>` : ""}
    ${c.late.lateMinutes > 0 ? `<div class="ln ${c.late.fee ? "neg" : ""}"><span>${tt("lateBy")} ${Math.floor(c.late.lateMinutes / 60)}h ${Math.round(c.late.lateMinutes % 60)}m</span><span>${c.late.fee ? ER.money(c.late.fee) : tt("withinGrace")}</span></div>` : ""}
    <div class="ln big"><span>${tt("total")}</span><span>${ER.money(c.total)}</span></div>
    <div class="ln"><span>${tt("paid")}</span><span>− ${ER.money(r.paid_total)}</span></div>
    ${num(f.apply_dep.value) ? `<div class="ln"><span>${tt("applyDeposit")}</span><span>− ${ER.money(f.apply_dep.value)}</span></div>` : ""}
    ${num(f.pay_now.value) ? `<div class="ln"><span>${tt("paymentNow")}</span><span>− ${ER.money(f.pay_now.value)}</span></div>` : ""}
    <div class="ln big ${after > 0.009 ? "neg" : ""}"><span>${tt("balanceAfter")}</span><span>${ER.money(after)}</span></div>
    ${num(f.return_dep.value) ? `<div class="ln"><span>${tt("returnDeposit")}</span><span>${ER.money(f.return_dep.value)}</span></div>` : ""}`;
}
ER.changes["input:returnForm"] = (el) => {
  if (["extra_km_charge", "late_fee", "fuel_charge", "apply_dep", "return_dep"].includes(el.name)) el.dataset.touched = "1";
  if (["in_km", "in_fuel", "actual_return_at"].includes(el.name)) autoReturnCharges(false); else updateReturnSummary();
};
ER.changes["form:returnForm"] = (el) => { if (el.name === "actual_return_at") autoReturnCharges(false); };
ER.forms.returnForm = async (f) => {
  const { r } = ER._ret; const c = returnCalc(f);
  const inKm = ER.optNum(f.in_km.value);
  if (r.out_km !== null && inKm === null) throw new Error(t("enterInKm"));
  if (inKm !== null && r.out_km !== null && inKm < r.out_km) throw new Error(t("inKmLow"));
  if (f.rental_amount.value === "") throw new Error(t("required") + ": " + t("rentalAmount"));
  const applyDep = num(f.apply_dep.value), retDep = num(f.return_dep.value);
  if (applyDep + retDep > num(r.deposit_held) + 0.009) throw new Error(t("exceedsDeposit"));
  // 1. return inspection (photos + signature)
  const photos = [];
  for (const file of Array.from(f.photos.files).slice(0, 20)) photos.push(await ER.upload(file, { entityType: "inspection", entityId: r.id, kind: "photo", record: false }));
  const missing = ER.$$("input[name=missing]:checked", f).map((x) => x.value);
  const sig = ER.pads.sigReturn && ER.pads.sigReturn.value();
  const insp = { company_id: S.company.id, rental_id: r.id, car_id: r.car_id, kind: "return", performed_at: c.at, odometer_km: inKm, fuel_level: ER.optNum(f.in_fuel.value),
    exterior_condition: f.exterior_condition.value || null, interior_condition: f.interior_condition.value || null,
    damages: ER.textToDamages(f.in_damages.value), accessories: Object.fromEntries(missing.map((m) => [m, false])), photos, customer_signature: sig || null,
    employee_id: S.user.id, employee_name: S.membership.display_name || S.user.email, notes: ER.optStr(f.notes.value),
    extra_charges: calc.round2(num(f.damage_charge.value) + num(f.other_charge.value) + num(f.fuel_charge.value)), late_fee: num(f.late_fee.value) };
  const existing = ER.check(await sb.from("inspections").select("id").eq("rental_id", r.id).eq("kind", "return").maybeSingle());
  if (existing) ER.check(await sb.from("inspections").update(insp).eq("id", existing.id)); else ER.check(await sb.from("inspections").insert(insp));
  // 2. finalize rental
  ER.check(await sb.from("rentals").update({ status: "returned", actual_return_at: c.at, in_km: inKm, in_fuel: ER.optNum(f.in_fuel.value), in_damages: insp.damages,
    return_branch_id: f.return_branch_id ? f.return_branch_id.value || null : r.return_branch_id, rental_amount: num(f.rental_amount.value),
    discount: num(f.discount.value), charges: c.charges, extra_km_charge: num(f.extra_km_charge.value), late_fee: num(f.late_fee.value), total: c.total,
    deposit_deduction: r.deposit !== null && applyDep <= num(r.deposit) ? applyDep : 0 }).eq("id", r.id));
  // 3. settlement in the ledger
  const pay = (o) => sb.from("payments").insert({ company_id: S.company.id, rental_id: r.id, created_by: S.user.id, ...o });
  if (applyDep > 0) ER.check(await pay({ kind: "deposit_applied", method: "other", amount: applyDep, note: t("applyDeposit") }));
  if (num(f.pay_now.value) > 0) ER.check(await pay({ kind: "payment", method: f.pay_method.value, amount: num(f.pay_now.value) }));
  if (retDep > 0) ER.check(await pay({ kind: "deposit_out", method: f.return_dep_method.value, amount: retDep, note: t("returnDeposit") }));
  ER.closeSheet(); ER.toast(t("returnDone"), "ok"); ER.invalidate(); await ER.reload();
};

// ---------------------------------------------------------------- messages (WhatsApp)
ER.msgTemplates = async () => {
  if (!S.cache.msgTpl) S.cache.msgTpl = ER.check(await sb.from("message_templates").select("*").eq("company_id", S.company.id)) || [];
  return S.cache.msgTpl;
};
ER.msgVars = (r, extra = {}) => {
  const car = ER.carById(r.car_id) || {};
  return { customer: r.customer_name, contract_no: r.contract_no, car: `${ER.carName(car)} ${car.plate || ""}`.trim(), pickup: ER.fmtDateTimeText(r.pickup_at),
    return: ER.fmtDateTimeText(r.return_due_at), total: ER.moneyText(r.total ?? ER.expectedTotal(r)), balance: ER.moneyText(ER.balance(r)), company: S.company.name, ...extra };
};
ER.actions.msgMenu = async (el) => {
  const r = ER.check(await sb.from("rentals").select("*").eq("id", el.dataset.id).single());
  const keys = ["booking_confirmation", "contract_sent", "return_reminder", "overdue_notice", "payment_reminder"];
  ER.sheet("WhatsApp — " + r.customer_name, `<p class="muted">${tt("waLinkHint")}</p><div class="list-btns">${keys.map((k) => `<button class="btn sec block" data-act="sendMsg" data-key="${k}" data-id="${esc(r.id)}">💬 ${tt("msg_" + k)}</button>`).join("")}</div>`);
};
ER.actions.sendMsg = async (el) => {
  const r = ER.check(await sb.from("rentals").select("*").eq("id", el.dataset.id).single());
  const lang = r.contract_language || S.company.locale || S.lang;
  const tpl = (await ER.msgTemplates()).find((x) => x.key === el.dataset.key && x.language === lang) || (await ER.msgTemplates()).find((x) => x.key === el.dataset.key);
  const text = calc.fillTemplate(tpl ? tpl.body : t("msg_" + el.dataset.key), ER.msgVars(r, { amount: el.dataset.amount || "", receipt_no: el.dataset.receipt || "" }));
  const meta = { key: el.dataset.key, rental_id: r.id, customer_id: r.customer_id };
  if (settings().whatsapp_api && ER.hasFeature("whatsapp_api")) {
    // official WhatsApp Business Cloud API via the company's own credentials (edge function)
    const to = calc.waNumber(r.customer_phone, settings().phone_country_code || "961");
    const { data, error } = await sb.functions.invoke("whatsapp-send", { body: { company_id: S.company.id, to, text, rental_id: r.id, customer_id: r.customer_id, template_key: el.dataset.key } });
    if (!error && data && data.ok) { ER.toast(t("waSent"), "ok"); return; }
    const why = (data && data.error) || (error && error.message) || t("error");
    if (await ER.confirm({ title: t("waApiFailed"), message: why + " — " + t("waUseLink"), confirmText: t("openWhatsapp") })) await ER.whatsapp(r.customer_phone, text, meta);
    return;
  }
  await ER.whatsapp(r.customer_phone, text, meta);
};

// ---------------------------------------------------------------- online booking requests
ER.bookingBadge = () => (S.cache.breqCount && !S.cache.breqCount.__error ? S.cache.breqCount.n : 0);
function viewBookings(route) {
  const st = route.query.status || "new";
  const { data, loading } = ER.useAsync("breq:" + st, async () => {
    let q = sb.from("booking_requests").select("*").eq("company_id", S.company.id).order("created_at", { ascending: false }).limit(500);
    if (st !== "all") q = q.eq("status", st);
    const rows = ER.check(await q);
    if (st === "new") S.cache.breqCount = { n: rows.length };
    return rows;
  });
  const link = S.company.slug && S.company.booking_enabled ? location.origin + location.pathname.replace(/[^/]*$/, "") + "book.html?c=" + S.company.slug : null;
  return `<div class="page-head"><h1>${tt("nav_bookings")}</h1></div>
  ${link ? `<div class="info-box">${tt("bookingLink")}: <a href="${esc(link)}" target="_blank" rel="noopener" dir="ltr">${esc(link)}</a> <button class="btn xs sec" data-act="copy" data-v="${esc(link)}">${tt("copy")}</button></div>`
    : `<div class="banner">${tt("bookingDisabled")} ${ER.can("settings.manage") ? `<a href="${ER.href("settings/booking")}">${tt("enableBooking")}</a>` : ""}</div>`}
  <div class="chips">${["new", "accepted", "rejected", "all"].map((k) => `<a class="chip ${st === k ? "on" : ""}" href="${ER.href("bookings?status=" + k)}">${tt(k === "all" ? "all" : "st_" + k)}</a>`).join("")}</div>
  ${loading ? ER.loading() : ER.table("breq", { rows: data || [], empty: t("noBookingRequests"), defaultSort: ["created_at", -1],
    cols: [
      { key: "created_at", label: t("received"), render: (b) => ER.fmtDateTime(b.created_at) },
      { key: "customer_name", label: t("customer"), render: (b) => `${esc(b.customer_name)}<div class="small muted" dir="ltr">${esc(b.phone)} ${esc(b.email || "")}</div>` },
      { key: "car", label: t("vehicle"), render: (b) => ER.carLabel(ER.carById(b.car_id)), sort: false },
      { key: "pickup_at", label: t("period"), render: (b) => `${ER.fmtDateTime(b.pickup_at)} → ${ER.fmtDateTime(b.return_at)}` },
      { key: "message", label: t("message"), render: (b) => esc([b.pickup_location, b.message].filter(Boolean).join(" · ") || "—"), sort: false },
      { key: "status", label: t("status"), render: (b) => b.rental_id ? `<a href="${ER.href("rentals/" + b.rental_id)}">${ER.badge(b.status)}</a>` : ER.badge(b.status) },
      { key: "act", label: "", sort: false, render: (b) => b.status === "new" && ER.canWrite("booking.manage") ? `<div class="row gap-s nowrap"><button class="btn xs" data-act="acceptBreq" data-id="${esc(b.id)}">${tt("accept")}</button>
        <button class="btn xs danger-ghost" data-act="rejectBreq" data-id="${esc(b.id)}">${tt("reject")}</button><button class="btn xs ghost" data-act="waTo" data-phone="${esc(b.phone)}">💬</button></div>` : "" },
    ] })}`;
}
ER.actions.acceptBreq = async (el) => {
  const b = ER.check(await sb.from("booking_requests").select("*").eq("id", el.dataset.id).single());
  const match = S.customers.find((c) => c.phone && b.phone && c.phone.replace(/\D/g, "").endsWith(b.phone.replace(/\D/g, "").slice(-8)));
  rentalForm({ car_id: b.car_id, pickup_at: b.pickup_at, return_due_at: b.return_at, pickup_location: b.pickup_location, return_location: b.return_location,
    notes: b.message, customer_id: match ? match.id : "", new_customer: match ? null : { name: b.customer_name, phone: b.phone, email: b.email }, booking_request_id: b.id });
};
ER.actions.rejectBreq = async (el) => {
  if (!(await ER.confirm({ title: t("rejectRequest"), danger: true, confirmText: t("reject") }))) return;
  ER.check(await sb.from("booking_requests").update({ status: "rejected", handled_by: S.user.id, handled_at: new Date().toISOString() }).eq("id", el.dataset.id));
  ER.invalidate("breq"); ER.render();
};
ER.actions.waTo = (el) => ER.whatsapp(el.dataset.phone, "", {});
ER.actions.copy = async (el) => { try { await navigator.clipboard.writeText(el.dataset.v); ER.toast(t("copied"), "ok"); } catch { ER.toast(el.dataset.v); } };

ER.views.rentals = { render: viewRentals };
ER.views.bookings = { render: viewBookings };
})();
