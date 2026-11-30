// Fleet: vehicles list, profile, form, status, transfers, QR, depreciation, profitability.
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc, num = ER.num, calc = ER.calc;

const STATUSES = ["available", "reserved", "rented", "maintenance", "out_of_service", "sold"];
const INS_KINDS = ["CP", "MO", "FC"];
ER.INS_KINDS = INS_KINDS;
ER.latestIns = (carId, kind) => S.insurances.filter((i) => i.car_id === carId && i.kind === kind).sort((a, b) => String(b.end_date).localeCompare(String(a.end_date)))[0] || null;
ER.hasValidCP = (carId) => { const i = ER.latestIns(carId, "CP"); return !!(i && i.end_date >= ER.today() && i.start_date <= ER.today()); };
ER.carSchedules = (carId) => S.schedules.filter((s) => s.car_id === carId && s.active);
ER.carMaintState = (car) => {
  const st = settings();
  let worst = "ok";
  for (const s of ER.carSchedules(car.id)) {
    const m = calc.maintenanceStatus(s, car.odometer_km, ER.today(), st.maintenance_warn_km ?? 500, st.maintenance_warn_days ?? 14);
    if (m.state === "overdue") return "overdue";
    if (m.state === "due") worst = "due";
  }
  if (worst === "ok" && car.next_service_km && car.odometer_km !== null && car.next_service_km - car.odometer_km <= (st.maintenance_warn_km ?? 500)) worst = car.next_service_km <= car.odometer_km ? "overdue" : "due";
  return worst;
};
const settings = ER.settings;
const visibleCars = () => S.cars.filter(ER.inBranch);

function carAlerts(c) {
  const out = [];
  if (c.status !== "sold" && !ER.hasValidCP(c.id)) out.push(`<span class="badge b-bad">${tt("noCP")}</span>`);
  const m = ER.carMaintState(c);
  if (m !== "ok") out.push(`<span class="badge b-${m === "overdue" ? "bad" : "warn"}">🔧 ${tt(m === "overdue" ? "maintOverdue" : "maintDue")}</span>`);
  return out.join(" ");
}
ER.carAlerts = carAlerts;
const thumb = (c, size = 44) => c.photo_path ? `<img class="thumb" src="${esc(ER.publicUrl(c.photo_path))}" alt="" width="${size}" height="${size}" loading="lazy">` : `<span class="thumb ph" style="width:${size}px;height:${size}px">${ER.icon("car", size * 0.5)}</span>`;
ER.carThumb = thumb;

// ---------------------------------------------------------------- list
function viewVehicles(route) {
  if (route.id) return vehicleProfile(route);
  const f = route.query.status || "all";
  const cars = visibleCars();
  const counts = Object.fromEntries(STATUSES.map((s) => [s, cars.filter((c) => c.status === s).length]));
  const rows = cars.filter((c) => f === "all" ? c.status !== "sold" : f === "alerts" ? !!carAlerts(c) : c.status === f);
  return `
  <div class="page-head"><h1>${tt("nav_vehicles")}</h1>
    ${ER.canWrite("vehicles.manage") ? `<button class="btn" data-act="carForm">＋ ${tt("addVehicle")}</button>` : ""}</div>
  <div class="chips">
    ${[["all", t("allActive"), cars.filter((c) => c.status !== "sold").length], ...STATUSES.map((s) => [s, t("st_" + s), counts[s]]), ["alerts", t("withAlerts"), cars.filter((c) => carAlerts(c)).length]]
      .map(([k, l, n]) => `<a class="chip ${f === k ? "on" : ""}" href="${ER.href("vehicles?status=" + k)}">${esc(l)} <b>${n}</b></a>`).join("")}
  </div>
  ${ER.table("vehicles", {
    rows, rowAct: "openCar", exportName: "vehicles",
    search: (c) => [c.name, c.brand, c.model, c.plate, c.vin, c.color].join(" "),
    empty: S.cars.length ? t("nothing") : t("noVehiclesYet"),
    defaultSort: ["name", 1],
    cols: [
      { key: "photo", label: "", sort: false, render: (c) => thumb(c, 40), csv: () => "", cls: "w-thumb" },
      { key: "name", label: t("vehicle"), render: (c) => `<b>${esc(ER.carName(c))}</b><div class="muted small">${esc([c.brand, c.model, c.year, c.color].filter(Boolean).join(" · "))}</div>`, csv: (c) => ER.carName(c) },
      { key: "plate", label: t("plate"), render: (c) => `<span dir="ltr">${esc(c.plate)}</span>`, csv: (c) => c.plate },
      { key: "status", label: t("status"), render: (c) => ER.badge(c.status), csv: (c) => t("st_" + c.status) },
      { key: "branch", label: t("branch"), render: (c) => esc((ER.branchById(c.branch_id) || {}).name || "—"), sort: (c) => (ER.branchById(c.branch_id) || {}).name || "" },
      { key: "odometer_km", label: t("odometer"), render: (c) => c.odometer_km !== null ? `<span dir="ltr">${ER.fmtNum(c.odometer_km)}</span>` : "—", cls: "num" },
      { key: "daily_rate", label: t("dailyRate"), render: (c) => ER.money(c.daily_rate), cls: "num", csv: (c) => c.daily_rate },
      { key: "alerts", label: t("alerts"), render: carAlerts, sort: (c) => (carAlerts(c) ? 0 : 1), csv: (c) => carAlerts(c).replace(/<[^>]+>/g, " ") },
    ],
  })}`;
}

// ---------------------------------------------------------------- profile
function vehicleProfile(route) {
  const c = ER.carById(route.id);
  if (!c) return ER.empty(t("notFound"), `<a class="btn sec" href="${ER.href("vehicles")}">${tt("back")}</a>`);
  const tab = route.sub || "overview";
  const tabs = [["overview", t("overview")]];
  if (ER.can("rentals.view")) tabs.push(["rentals", t("rentalHistory")]);
  tabs.push(["maintenance", t("nav_maintenance")], ["insurance", t("nav_insurance")], ["documents", t("documents")]);
  if (ER.can("rentals.view")) tabs.push(["inspections", t("inspections")]);
  tabs.push(["gps", t("gps")]);
  const open = S.open.filter((r) => r.car_id === c.id && (r.status === "active" || r.status === "reserved")).sort((a, b) => a.pickup_at.localeCompare(b.pickup_at));
  const body = { overview: carOverview, rentals: carRentals, maintenance: (x) => ER.maintenanceForCar(x), insurance: (x) => ER.insuranceForCar(x),
    documents: (x) => ER.docsPanel("car", x.id, ["photo", "registration", "invoice", "policy", "other"]), inspections: carInspections, gps: carGps }[tab] || carOverview;
  return `
  <div class="crumbs"><a href="${ER.href("vehicles")}">${tt("nav_vehicles")}</a> / ${esc(ER.carName(c))}</div>
  <div class="profile-head card">
    ${c.photo_path ? `<img class="hero-img" src="${esc(ER.publicUrl(c.photo_path))}" alt="${esc(ER.carName(c))}">` : `<div class="hero-img ph">${ER.icon("car", 48)}</div>`}
    <div class="grow">
      <h1>${esc(ER.carName(c))} <span class="plate" dir="ltr">${esc(c.plate)}</span></h1>
      <div class="muted">${esc([c.brand, c.model, c.trim_level, c.year, c.color].filter(Boolean).join(" · "))}</div>
      <div class="row wrap gap-s mt-s">${ER.badge(c.status)} ${carAlerts(c)}${c.branch_id ? ` <span class="badge b-mut">${esc((ER.branchById(c.branch_id) || {}).name || "")}</span>` : ""}</div>
      ${open.length ? `<div class="mt-s small">${open.map((r) => `<a href="${ER.href("rentals/" + r.id)}">#${esc(r.contract_no)} ${esc(r.customer_name)} · ${ER.fmtDateTime(r.pickup_at)} → ${ER.fmtDateTime(r.return_due_at)}</a>`).join("<br>")}</div>` : ""}
    </div>
    <div class="actions-col">
      ${ER.canWrite("rentals.create") && !["sold", "out_of_service"].includes(c.status) ? `<button class="btn" data-act="newRental" data-car="${esc(c.id)}">＋ ${tt("newBooking")}</button>` : ""}
      <div class="row wrap gap-s">
        ${ER.canWrite("vehicles.manage") ? `<button class="btn sec sm" data-act="carForm" data-id="${esc(c.id)}">✏️ ${tt("edit")}</button>` : ""}
        ${ER.canWrite() && ER.canAny("vehicles.status", "vehicles.manage") ? `<button class="btn sec sm" data-act="carStatus" data-id="${esc(c.id)}">${tt("changeStatus")}</button>` : ""}
        ${ER.canWrite() && ER.canAny("vehicles.manage", "branches.manage") && S.branches.length > 1 ? `<button class="btn sec sm" data-act="carTransfer" data-id="${esc(c.id)}">⇄ ${tt("transfer")}</button>` : ""}
        <button class="btn sec sm" data-act="carQr" data-id="${esc(c.id)}">▦ QR</button>
        ${ER.can("vehicles.delete") ? `<button class="btn danger-ghost sm" data-act="carDelete" data-id="${esc(c.id)}">${tt("delete")}</button>` : ""}
      </div>
    </div>
  </div>
  ${ER.tabsBar(tabs, tab, "vehicles/" + c.id)}
  <section class="tab-body">${body(c)}</section>`;
}

function kv(pairs) { return `<dl class="kv">${pairs.filter((p) => p).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`; }
ER.kv = kv;

function carOverview(c) {
  const st = settings();
  const dep = calc.depreciation({ price: c.purchase_price, purchaseDate: c.purchase_date, method: c.depreciation_method, ratePct: c.depreciation_rate,
    lifeYears: c.useful_life_years, salvage: c.salvage_value, asOf: new Date() });
  const canStats = ER.canAny("reports.view", "finance.view");
  let stats = "";
  if (canStats) {
    const y0 = ER.today().slice(0, 4) + "-01-01";
    const all = ER.useAsync(`vstats:${c.id}:all`, async () => ER.check(await sb.rpc("vehicle_stats", { p_company: S.company.id, p_from: "2000-01-01", p_to: ER.today(), p_car: c.id }))[0]);
    const ytd = ER.useAsync(`vstats:${c.id}:ytd`, async () => ER.check(await sb.rpc("vehicle_stats", { p_company: S.company.id, p_from: y0, p_to: ER.today(), p_car: c.id }))[0]);
    const block = (s, label) => !s ? ER.loading() : s.__error ? "" : `<h3>${esc(label)}</h3><div class="kpis sm">
      ${ER.kpi(t("revenue"), ER.money(s.revenue))}${ER.kpi(t("expenses"), ER.money(s.total_expenses))}
      ${ER.kpi(t("netProfit"), ER.money(s.net_profit), { cls: num(s.net_profit) < 0 ? "neg" : "pos" })}
      ${ER.kpi(t("rentalDays"), ER.fmtNum(s.rental_days, 1))}${ER.kpi(t("utilization"), ER.fmtNum(s.utilization, 1) + "%")}
      ${ER.kpi(t("avgDailyRevenue"), ER.money(s.avg_daily_revenue))}</div>
      <div class="small muted">${tt("maintenance")}: ${ER.moneyText(s.maintenance)} · ${tt("nav_insurance")}: ${ER.moneyText(s.insurance)} · ${tt("exp_registration")}: ${ER.moneyText(s.registration)} · ${tt("exp_cleaning")}: ${ER.moneyText(s.cleaning)} · ${tt("other")}: ${ER.moneyText(s.other_expenses)}</div>`;
    stats = `<div class="card">${block(ytd.data, t("thisYear"))}<hr>${block(all.data, t("allTime"))}
      ${dep.schedule.length ? `<p class="small muted mt-s">${tt("depNote")}</p>` : ""}</div>`;
  }
  return `<div class="grid-2">
    <div class="card"><h3>${tt("details")}</h3>${kv([
      [t("plate"), `<span dir="ltr">${esc(c.plate)}</span>`], [t("vin"), `<span dir="ltr">${esc(c.vin || "—")}</span>`],
      [t("brandModel"), esc([c.brand, c.model, c.trim_level].filter(Boolean).join(" ") || "—")], [t("year"), esc(c.year || "—")], [t("color"), esc(c.color || "—")],
      [t("engine"), esc(c.engine || "—")], [t("transmission"), c.transmission ? tt("tr_" + c.transmission) : "—"], [t("fuelType"), c.fuel_type ? tt("fuel_" + c.fuel_type) : "—"],
      [t("seats"), esc(c.seats || "—")], [t("odometer"), c.odometer_km !== null ? `<span dir="ltr">${ER.fmtNum(c.odometer_km)} km</span>` : "—"],
      [t("fuel"), ER.fuelBar(c.fuel_level)], [t("nextOilKm"), esc(c.next_service_km ?? "—")],
      [t("damages"), esc(ER.damagesToText(c.damages) || "—")], [t("notes"), esc(c.notes || "—")],
    ])}</div>
    <div class="card"><h3>${tt("pricing")}</h3>${kv([
      [t("hourlyRate"), c.hourly_rate ? ER.money(c.hourly_rate) : "—"], [t("dailyRate"), ER.money(c.daily_rate)],
      [t("weeklyRate"), c.weekly_rate ? ER.money(c.weekly_rate) : "—"], [t("monthlyRate"), c.monthly_rate ? ER.money(c.monthly_rate) : "—"],
      [t("deposit"), c.deposit !== null ? ER.money(c.deposit) : "—"], [t("kmPerDay"), c.km_per_day ? esc(c.km_per_day) : t("unlimited")],
      [t("extraKmRate"), c.extra_km_rate !== null ? ER.money(c.extra_km_rate) : "—"],
      [t("onlineBooking"), c.public_listing ? t("listed") : t("hidden")],
    ])}
    <h3>${tt("purchaseDepreciation")}</h3>${kv([
      [t("purchaseDate"), ER.fmtDate(c.purchase_date)], [t("purchasePrice"), c.purchase_price ? ER.money(c.purchase_price) : "—"],
      [t("depMethod"), tt("dep_" + c.depreciation_method)],
      ...(dep.schedule.length ? [[t("accumulatedDep"), ER.money(dep.accumulated)], [t("bookValue"), `<b>${ER.money(dep.bookValue)}</b>`], [t("estResale"), ER.money(dep.bookValue)]] : []),
      ...(c.status === "sold" ? [[t("soldDate"), ER.fmtDate(c.sold_date)], [t("soldPrice"), ER.money(c.sold_price)]] : []),
    ])}
    ${dep.schedule.length ? `<details><summary>${tt("depSchedule")}</summary><table class="tbl compact"><thead><tr><th>${tt("year")}</th><th>${tt("startValue")}</th><th>${tt("depreciation")}</th><th>${tt("endValue")}</th></tr></thead>
      <tbody>${dep.schedule.map((y) => `<tr><td>${y.year}</td><td>${ER.money(y.start)}</td><td>${ER.money(y.depreciation)}</td><td>${ER.money(y.end)}</td></tr>`).join("")}</tbody></table></details>` : ""}
    </div>
  </div>${stats}`;
}

function carRentals(c) {
  const { data, loading } = ER.useAsync(`carRentals:${c.id}`, async () => ER.check(await sb.from("rentals").select("*").eq("company_id", S.company.id).eq("car_id", c.id).order("pickup_at", { ascending: false }).limit(500)));
  if (loading) return ER.loading();
  return ER.rentalsTable(`carRentals-${c.id}`, data || [], { hideCar: true });
}

function carInspections(c) {
  const { data, loading } = ER.useAsync(`carInsp:${c.id}`, async () => ER.check(await sb.from("inspections").select("id, rental_id, kind, performed_at, odometer_km, fuel_level, exterior_condition, interior_condition, damages, employee_name").eq("company_id", S.company.id).eq("car_id", c.id).order("performed_at", { ascending: false }).limit(200)));
  if (loading) return ER.loading();
  return ER.table(`carInsp-${c.id}`, { rows: data || [], rowAct: "openInspectionRental", rowId: (r) => r.rental_id, empty: t("noInspections"),
    cols: [
      { key: "performed_at", label: t("date"), render: (r) => ER.fmtDateTime(r.performed_at) },
      { key: "kind", label: t("type"), render: (r) => ER.badge(r.kind === "pickup" ? "active" : "returned", t("insp_" + r.kind)) },
      { key: "odometer_km", label: t("odometer"), render: (r) => esc(r.odometer_km ?? "—"), cls: "num" },
      { key: "fuel_level", label: t("fuel"), render: (r) => ER.fuelBar(r.fuel_level) },
      { key: "exterior_condition", label: t("exterior"), render: (r) => r.exterior_condition ? tt("cond_" + r.exterior_condition) : "—" },
      { key: "damages", label: t("damages"), render: (r) => esc(ER.damagesToText(r.damages) || "—"), sort: false },
      { key: "employee_name", label: t("employee") },
    ] });
}
ER.actions.openInspectionRental = (el) => ER.go("rentals/" + el.dataset.id + "/inspection");

function carGps(c) {
  if (!c.gps_device_id) return `<div class="card"><p>${tt("gpsNotConnected")}</p><p class="muted small">${tt("gpsHowTo")}</p></div>`;
  const { data, loading } = ER.useAsync(`gps:${c.id}`, async () => ER.check(await sb.from("vehicle_locations").select("*").eq("car_id", c.id).order("recorded_at", { ascending: false }).limit(50)));
  if (loading) return ER.loading();
  if (!data || !data.length) return `<div class="card"><p>${tt("gpsNoData")}</p><p class="muted small">${tt("gpsDevice")}: <span dir="ltr">${esc(c.gps_device_id)}</span></p></div>`;
  const last = data[0];
  const map = `https://www.openstreetmap.org/?mlat=${last.lat}&mlon=${last.lng}#map=16/${last.lat}/${last.lng}`;
  const spec = { track: data.slice().reverse().map((p) => [p.lat, p.lng]),
    points: [{ lat: last.lat, lng: last.lng, label: `${ER.carName(c)} — ${c.plate}`, title: c.plate, sub: `${ER.fmtDateTimeText(last.recorded_at)}${last.speed_kmh !== null ? " · " + last.speed_kmh + " km/h" : ""}` }] };
  return `<div class="card"><h3>${tt("lastLocation")}</h3>${ER.mapBox ? ER.mapBox(spec) : ""}${kv([[t("time"), ER.fmtDateTime(last.recorded_at)], [t("coordinates"), `<span dir="ltr">${last.lat.toFixed(5)}, ${last.lng.toFixed(5)}</span>`],
    [t("speed"), last.speed_kmh !== null ? `${esc(last.speed_kmh)} km/h` : "—"]])}
    <a class="btn sec sm" href="${esc(map)}" target="_blank" rel="noopener">🗺 ${tt("openMap")}</a>
    <h3>${tt("trackingHistory")}</h3>
    <table class="tbl compact"><thead><tr><th>${tt("time")}</th><th>${tt("coordinates")}</th><th>${tt("speed")}</th></tr></thead><tbody>
    ${data.map((p) => `<tr><td>${ER.fmtDateTime(p.recorded_at)}</td><td dir="ltr"><a href="https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=16/${p.lat}/${p.lng}" target="_blank" rel="noopener">${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}</a></td><td>${esc(p.speed_kmh ?? "—")}</td></tr>`).join("")}</tbody></table></div>`;
}

// ---------------------------------------------------------------- form
function carForm(id) {
  const c = id ? ER.carById(id) : { depreciation_method: "straight_line", public_listing: true, branch_id: S.branchFilter || (S.branches.find((b) => b.is_main) || {}).id };
  const st = settings();
  const v = (k) => esc(c[k] ?? "");
  const opt = (name, values, prefix) => ER.select(name, [["", "—"], ...values.map((x) => [x, t(prefix + x)])], c[name]);
  ER.sheet(id ? t("editVehicle") : t("addVehicle"), `
  <form class="form" id="carForm" data-id="${esc(id || "")}">
    <fieldset><legend>${tt("identity")}</legend><div class="grid3">
      ${ER.field(t("displayName"), `<input name="name" required maxlength="120" value="${v("name")}" placeholder="Kia Rio 2022">`, { req: true })}
      ${ER.field(t("plate"), `<input name="plate" required maxlength="30" dir="ltr" value="${v("plate")}">`, { req: true })}
      ${ER.field(t("vin"), `<input name="vin" maxlength="40" dir="ltr" value="${v("vin")}">`)}
      ${ER.field(t("brand"), `<input name="brand" maxlength="60" value="${v("brand")}">`)}
      ${ER.field(t("model"), `<input name="model" maxlength="60" value="${v("model")}">`)}
      ${ER.field(t("trim"), `<input name="trim_level" maxlength="60" value="${v("trim_level")}">`)}
      ${ER.field(t("year"), `<input name="year" type="number" min="1950" max="2100" value="${v("year")}">`)}
      ${ER.field(t("color"), `<input name="color" maxlength="40" value="${v("color")}">`)}
      ${ER.field(t("seats"), `<input name="seats" type="number" min="1" max="60" value="${v("seats")}">`)}
      ${ER.field(t("engine"), `<input name="engine" maxlength="60" value="${v("engine")}" placeholder="1.6L">`)}
      ${ER.field(t("transmission"), opt("transmission", ["automatic", "manual", "cvt", "other"], "tr_"))}
      ${ER.field(t("fuelType"), opt("fuel_type", ["gasoline", "diesel", "hybrid", "electric", "lpg", "other"], "fuel_"))}
    </div></fieldset>
    <fieldset><legend>${tt("pricing")}</legend><div class="grid3">
      ${ER.field(t("hourlyRate"), `<input name="hourly_rate" type="number" min="0" step="0.01" value="${v("hourly_rate")}">`)}
      ${ER.field(t("dailyRate"), `<input name="daily_rate" type="number" min="0" step="0.01" required value="${v("daily_rate")}">`, { req: true })}
      ${ER.field(t("weeklyRate"), `<input name="weekly_rate" type="number" min="0" step="0.01" value="${v("weekly_rate")}">`)}
      ${ER.field(t("monthlyRate"), `<input name="monthly_rate" type="number" min="0" step="0.01" value="${v("monthly_rate")}">`)}
      ${ER.field(t("deposit"), `<input name="deposit" type="number" min="0" step="0.01" value="${v("deposit")}">`)}
      ${ER.field(t("kmPerDay"), `<input name="km_per_day" type="number" min="0" value="${id ? v("km_per_day") : esc(st.default_km_per_day ?? 200)}">`, { hint: t("emptyUnlimited") })}
      ${ER.field(t("extraKmRate"), `<input name="extra_km_rate" type="number" min="0" step="0.01" value="${id ? v("extra_km_rate") : esc(st.default_extra_km_rate ?? 0.2)}">`)}
    </div></fieldset>
    <fieldset><legend>${tt("condition")}</legend><div class="grid3">
      ${ER.field(t("odometer"), `<input name="odometer_km" type="number" min="0" value="${v("odometer_km")}">`)}
      ${ER.field(t("fuel") + " (0–8)", `<input name="fuel_level" type="number" min="0" max="8" value="${v("fuel_level")}">`)}
      ${ER.field(t("nextOilKm"), `<input name="next_service_km" type="number" min="0" value="${v("next_service_km")}">`)}
      ${S.branches.length > 1 && !id ? ER.field(t("branch"), ER.select("branch_id", S.branches.map((b) => [b.id, b.name]), c.branch_id)) : ""}
    </div>
    ${ER.field(t("damages"), `<input name="damages" value="${esc(ER.damagesToText(c.damages))}">`, { hint: t("commaSeparated") })}
    ${ER.field(t("notes"), `<textarea name="notes" maxlength="2000">${v("notes")}</textarea>`)}</fieldset>
    <fieldset><legend>${tt("purchaseDepreciation")}</legend><div class="grid3">
      ${ER.field(t("purchaseDate"), `<input name="purchase_date" type="date" value="${v("purchase_date")}">`)}
      ${ER.field(t("purchasePrice"), `<input name="purchase_price" type="number" min="0" step="0.01" value="${v("purchase_price")}">`)}
      ${ER.field(t("depMethod"), ER.select("depreciation_method", [["straight_line", t("dep_straight_line")], ["declining_balance", t("dep_declining_balance")], ["none", t("dep_none")]], c.depreciation_method))}
      ${ER.field(t("usefulLife"), `<input name="useful_life_years" type="number" min="0.5" max="50" step="0.5" value="${v("useful_life_years")}" placeholder="5">`)}
      ${ER.field(t("depRate"), `<input name="depreciation_rate" type="number" min="0" max="100" step="0.1" value="${v("depreciation_rate")}" placeholder="20">`)}
      ${ER.field(t("salvageValue"), `<input name="salvage_value" type="number" min="0" step="0.01" value="${v("salvage_value")}">`)}
    </div></fieldset>
    <fieldset><legend>${tt("onlineAndGps")}</legend><div class="grid3">
      <label class="f check"><input type="checkbox" name="public_listing" ${c.public_listing ? "checked" : ""}> ${tt("showOnBooking")}</label>
      ${ER.field(t("photo"), `<input name="photo" type="file" accept="image/jpeg,image/png,image/webp">`, { hint: t("photoHint") })}
      ${ER.field(t("gpsDevice"), `<input name="gps_device_id" maxlength="100" dir="ltr" value="${v("gps_device_id")}">`)}
    </div></fieldset>
    ${id ? "" : `<fieldset><legend>🛡️ ${tt("nav_insurance")}</legend>
      ${INS_KINDS.map((k) => `<div class="grid3"><b class="ins-k">${tt("ins" + k)}${k === "CP" ? ' <b class="req">*</b>' : ""}</b>
        ${ER.field(t("from"), `<input name="ins_${k}_start" type="date" ${k === "CP" ? "required" : ""}>`)}
        ${ER.field(t("to"), `<input name="ins_${k}_end" type="date" ${k === "CP" ? "required" : ""}>`)}</div>`).join("")}</fieldset>`}
    <p class="form-err hidden" role="alert"></p>
    <div class="row end sticky-actions"><button type="button" class="btn sec" data-act="close">${tt("cancel")}</button><button class="btn" type="submit">${tt("save")}</button></div>
  </form>`, { wide: true });
}

ER.forms.carForm = async (form) => {
  const fd = new FormData(form); const id = form.dataset.id; const err = form.querySelector(".form-err");
  const g = (k) => ER.optStr(fd.get(k)); const n = (k) => ER.optNum(fd.get(k));
  const row = {
    name: g("name"), plate: g("plate"), vin: g("vin"), brand: g("brand"), model: g("model"), trim_level: g("trim_level"), year: n("year"), color: g("color"),
    seats: n("seats"), engine: g("engine"), transmission: g("transmission"), fuel_type: g("fuel_type"),
    hourly_rate: n("hourly_rate"), daily_rate: num(fd.get("daily_rate")), weekly_rate: n("weekly_rate"), monthly_rate: n("monthly_rate"), deposit: n("deposit"),
    km_per_day: n("km_per_day"), extra_km_rate: n("extra_km_rate"), odometer_km: n("odometer_km"), fuel_level: n("fuel_level"), next_service_km: n("next_service_km"),
    damages: ER.textToDamages(fd.get("damages")), notes: g("notes"),
    purchase_date: g("purchase_date"), purchase_price: n("purchase_price"), depreciation_method: fd.get("depreciation_method"),
    useful_life_years: n("useful_life_years"), depreciation_rate: n("depreciation_rate"), salvage_value: n("salvage_value"),
    public_listing: fd.get("public_listing") === "on", gps_device_id: g("gps_device_id"),
  };
  if (!row.name || !row.plate) throw new Error(t("required"));
  const ins = {};
  if (!id) {
    if (fd.get("branch_id")) row.branch_id = fd.get("branch_id"); else if (S.branches.length) row.branch_id = (S.branches.find((b) => b.is_main) || S.branches[0]).id;
    for (const k of INS_KINDS) {
      const s = fd.get(`ins_${k}_start`) || "", e = fd.get(`ins_${k}_end`) || "";
      if (k === "CP" && (!s || !e)) { err.textContent = t("cpRequired"); err.classList.remove("hidden"); return; }
      if (!!s !== !!e) { err.textContent = t("insBothDates") + ` (${k})`; err.classList.remove("hidden"); return; }
      if (s && e < s) { err.textContent = t("insEndBefore") + ` (${k})`; err.classList.remove("hidden"); return; }
      ins[k] = s ? { start_date: s, end_date: e } : null;
    }
  }
  let carId = id;
  if (id) ER.check(await sb.from("cars").update(row).eq("id", id));
  else carId = ER.check(await sb.from("cars").insert({ ...row, company_id: S.company.id }).select("id").single()).id;
  for (const k of Object.keys(ins)) if (ins[k]) ER.check(await sb.from("car_insurances").insert({ ...ins[k], kind: k, car_id: carId, company_id: S.company.id }));
  const photo = form.photo.files[0];
  if (photo) {
    const path = await ER.upload(photo, { entityType: "car", entityId: carId, bucket: "public-assets" });
    ER.check(await sb.from("cars").update({ photo_path: path }).eq("id", carId));
  }
  ER.closeSheet(); ER.toast(t("saved"), "ok"); await ER.reload();
  if (!id) ER.go("vehicles/" + carId);
};

// ---------------------------------------------------------------- status / transfer / QR / delete
ER.actions.carForm = (el) => carForm(el.dataset.id);
ER.actions.openCar = (el) => ER.go("vehicles/" + el.dataset.id);
ER.actions.carStatus = (el) => {
  const c = ER.carById(el.dataset.id);
  const choices = ["available", "maintenance", "out_of_service"].concat(ER.can("vehicles.manage") ? ["sold"] : []);
  ER.sheet(t("changeStatus"), `<form class="form" id="carStatusForm" data-id="${esc(c.id)}">
    <p class="muted">${tt("autoStatusHint")}</p>
    ${ER.field(t("status"), ER.select("status", choices.map((s) => [s, t("st_" + s)]), ["reserved", "rented"].includes(c.status) ? "available" : c.status), { req: true })}
    <div class="grid2" id="soldFields">${ER.field(t("soldDate"), `<input type="date" name="sold_date" value="${esc(c.sold_date || ER.today())}">`)}${ER.field(t("soldPrice"), `<input type="number" min="0" step="0.01" name="sold_price" value="${esc(c.sold_price ?? "")}">`)}</div>
    <p class="form-err hidden" role="alert"></p><button class="btn block" type="submit">${tt("save")}</button></form>`);
};
ER.forms.carStatusForm = async (f) => {
  const st = f.status.value, id = f.dataset.id;
  if (st === "sold") ER.check(await sb.from("cars").update({ status: "sold", sold_date: f.sold_date.value || ER.today(), sold_price: ER.optNum(f.sold_price.value) }).eq("id", id));
  else ER.check(await sb.rpc("set_car_status", { p_car: id, p_status: st }));
  ER.closeSheet(); ER.toast(t("saved"), "ok"); await ER.reload();
};
ER.actions.carTransfer = (el) => {
  const c = ER.carById(el.dataset.id);
  ER.sheet(t("transferVehicle"), `<form class="form" id="transferForm" data-id="${esc(c.id)}">
    <p>${ER.carLabel(c)} — ${tt("currentBranch")}: <b>${esc((ER.branchById(c.branch_id) || {}).name || "—")}</b></p>
    ${ER.field(t("toBranch"), ER.select("to_branch_id", S.branches.filter((b) => b.id !== c.branch_id).map((b) => [b.id, b.name]), ""), { req: true })}
    ${ER.field(t("odometer"), `<input type="number" name="odometer_km" min="0" value="${esc(c.odometer_km ?? "")}">`)}
    ${ER.field(t("notes"), `<textarea name="note" maxlength="500"></textarea>`)}
    <p class="form-err hidden" role="alert"></p><button class="btn block" type="submit">${tt("transfer")}</button></form>`);
};
ER.forms.transferForm = async (f) => {
  ER.check(await sb.from("vehicle_transfers").insert({ company_id: S.company.id, car_id: f.dataset.id, to_branch_id: f.to_branch_id.value,
    odometer_km: ER.optNum(f.odometer_km.value), note: ER.optStr(f.note.value), created_by: S.user.id }));
  ER.closeSheet(); ER.toast(t("saved"), "ok"); await ER.reload();
};
ER.qrSvg = (text, cell = 6) => {
  const qr = window.qrcode(0, "M"); qr.addData(text); qr.make();
  return qr.createSvgTag({ cellSize: cell, margin: 2, scalable: true });
};
ER.actions.carQr = (el) => {
  const c = ER.carById(el.dataset.id);
  const url = location.origin + location.pathname + "#/qr/" + c.qr_token;
  ER.sheet("QR — " + ER.carName(c), `<div class="qr-box" id="qrPrint">
    <div class="qr">${ER.qrSvg(url)}</div><div class="qr-cap"><b>${esc(ER.carName(c))}</b><div dir="ltr">${esc(c.plate)}</div><div class="small muted">${esc(S.company.name)}</div></div></div>
    <p class="muted small">${tt("qrHint")}</p>
    <div class="row"><button class="btn" data-act="qrPrint">🖨 ${tt("print")}</button><button class="btn sec" data-act="qrDownload" data-name="${esc(c.plate)}">⬇ SVG</button></div>`);
};
ER.actions.qrPrint = () => { ER.$("#printArea").innerHTML = ER.$("#qrPrint").outerHTML; window.print(); };
ER.actions.qrDownload = (el) => {
  const svg = ER.$("#qrPrint svg").outerHTML; const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })); a.download = `qr-${el.dataset.name}.svg`; a.click();
};
ER.actions.carDelete = async (el) => {
  const id = el.dataset.id;
  const { count } = await sb.from("rentals").select("id", { count: "exact", head: true }).eq("car_id", id);
  if (count) { ER.toast(t("carHasHistory"), "bad"); return; }
  if (!(await ER.confirm({ title: t("deleteVehicle"), message: t("deleteVehicleMsg"), danger: true, confirmText: t("delete") }))) return;
  ER.check(await sb.from("cars").delete().eq("id", id));
  ER.toast(t("deleted")); await ER.reload(); ER.go("vehicles");
};

ER.views.vehicles = { render: viewVehicles };
})();
