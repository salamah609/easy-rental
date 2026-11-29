// Dashboard and analytics reports. All figures come from database records (RPCs / tables), never demo values.
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc, num = ER.num, calc = ER.calc;

const vstats = (per) => ER.useAsync(`vs:${per.from}:${per.to}:${S.branchFilter}`, async () =>
  (ER.check(await sb.rpc("vehicle_stats", { p_company: S.company.id, p_from: per.from, p_to: per.to })) || []).filter(ER.inBranch));

// ---------------------------------------------------------------- dashboard
function viewDashboard() {
  const cars = S.cars.filter((c) => c.status !== "sold" && ER.inBranch(c));
  const cnt = (s) => cars.filter((c) => c.status === s).length;
  const now = new Date(), todayIso = ER.today(), in7 = new Date(now.getTime() + 7 * 86400000);
  const open = S.open.filter(ER.inBranch);
  const pickToday = open.filter((r) => r.status === "reserved" && ER.localDate(r.pickup_at) <= todayIso).sort((a, b) => a.pickup_at.localeCompare(b.pickup_at));
  const retToday = open.filter((r) => r.status === "active" && ER.localDate(r.return_due_at) === todayIso && new Date(r.return_due_at) >= now);
  const overdue = open.filter((r) => r.status === "active" && new Date(r.return_due_at) < now).sort((a, b) => a.return_due_at.localeCompare(b.return_due_at));
  const upcoming = open.filter((r) => r.status === "reserved" && ER.localDate(r.pickup_at) > todayIso && new Date(r.pickup_at) < in7).sort((a, b) => a.pickup_at.localeCompare(b.pickup_at));
  const item = (r, when) => `<li><a href="${ER.href("rentals/" + r.id)}"><b>#${esc(r.contract_no)}</b> ${esc(r.customer_name)} · ${ER.carLabel(ER.carById(r.car_id))}</a><span class="muted small">${ER.fmtDateTime(when(r))}</span></li>`;
  const list = (title, rows, when, cls) => `<div class="card op ${cls || ""}"><div class="row between"><h3>${esc(title)}</h3><span class="count">${rows.length}</span></div>
    ${rows.length ? `<ul class="op-list">${rows.slice(0, 6).map((r) => item(r, when)).join("")}</ul>${rows.length > 6 ? `<a class="small" href="${ER.href("rentals")}">${tt("viewAll")} (${rows.length})</a>` : ""}` : `<p class="muted small">${tt("nothing")}</p>`}</div>`;

  let fin = "";
  if (ER.canAny("finance.view", "reports.view")) {
    const per = ER.periodOf({ period: "month" });
    const { data: f } = ER.financeSummary(per);
    const per12 = ER.periodOf({ period: "12m" });
    const { data: f12 } = ER.financeSummary({ ...per12, from: ER.addDays(ER.today(), -180).slice(0, 7) + "-01", p: "6m" });
    const { data: vs } = vstats(per);
    fin = !f || f.__error ? ER.loading() : `<h2 class="sec-h">${tt("financialThisMonth")}</h2><div class="kpis">
      ${ER.kpi(t("collectedToday"), ER.money(f.collected_today), { href: ER.href("finance/payments?period=today") })}
      ${ER.kpi(t("revenueEarned"), ER.money(f.revenue_earned), { href: ER.href("finance/overview"), sub: tt("thisMonth") })}
      ${ER.kpi(t("expenses"), ER.money(f.expenses), { href: ER.href("finance/expenses") })}
      ${ER.kpi(t("netProfit"), ER.money(f.net_profit), { cls: num(f.net_profit) < 0 ? "neg" : "pos" })}
      ${ER.kpi(t("outstanding"), ER.money(f.outstanding), { cls: num(f.outstanding) > 0 ? "warn" : "", href: ER.href("finance/outstanding") })}
      ${ER.kpi(t("depositsHeld"), ER.money(f.deposits_held), { href: ER.href("finance/deposits") })}</div>
      <div class="grid-2">
        <div class="card"><h3>${tt("revenueByMonth")}</h3>${f12 && !f12.__error ? ER.columns((f12.monthly || []).map((m) => ({ label: ER.monthLabel(m.month), short: ER.monthLabel(m.month, true), revenue: m.revenue, expenses: m.expenses })),
          [{ key: "revenue", label: t("revenueEarned") }, { key: "expenses", label: t("expenses") }]) : ER.loading()}</div>
        <div class="card"><h3>${tt("utilizationThisMonth")}</h3>${vs && !vs.__error ? ER.hbar([...vs].sort((a, b) => b.utilization - a.utilization).slice(0, 8),
          { value: (v) => v.utilization, label: (v) => `${v.name} ${v.plate}`, fmt: (n) => ER.fmtNum(n, 1) + "%", href: (v) => ER.href("vehicles/" + v.car_id), max: 100 }) : ER.loading()}</div>
      </div>`;
  }
  const alerts = S.notifications.filter((n) => !n.resolved_at && ["critical", "high"].includes(n.priority)).slice(0, 6);
  return `<div class="page-head"><h1>${tt("nav_dashboard")}</h1>
    <div class="row gap-s">${ER.canWrite("rentals.create") ? `<button class="btn" data-act="newRental">＋ ${tt("newBooking")}</button>` : ""}${ER.canWrite("customers.manage") ? `<button class="btn sec" data-act="custForm">＋ ${tt("addCustomer")}</button>` : ""}</div></div>
  ${!S.cars.length && ER.can("vehicles.manage") ? `<div class="card onboarding"><h3>${tt("welcomeTitle")}</h3><ol><li>${tt("onb1")}</li><li>${tt("onb2")}</li><li>${tt("onb3")}</li></ol>
    <button class="btn" data-act="carForm">＋ ${tt("addVehicle")}</button> <a class="btn sec" href="${ER.href("settings")}">${tt("nav_settings")}</a></div>` : ""}
  <h2 class="sec-h">${tt("fleet")}</h2>
  <div class="kpis fleet">
    ${ER.kpi(t("totalVehicles"), cars.length, { href: ER.href("vehicles") })}
    ${ER.kpi(t("st_available"), cnt("available"), { cls: "ok", href: ER.href("vehicles?status=available") })}
    ${ER.kpi(t("st_reserved"), cnt("reserved"), { cls: "info", href: ER.href("vehicles?status=reserved") })}
    ${ER.kpi(t("st_rented"), cnt("rented"), { cls: "pri", href: ER.href("vehicles?status=rented") })}
    ${ER.kpi(t("st_maintenance"), cnt("maintenance") + cnt("out_of_service"), { cls: "warn", href: ER.href("vehicles?status=maintenance") })}
  </div>
  ${alerts.length ? `<div class="card alerts"><div class="row between"><h3>⚠️ ${tt("importantAlerts")}</h3><a class="small" href="${ER.href("notifications")}">${tt("viewAll")}</a></div>
    <ul class="op-list">${alerts.map((n) => `<li class="pr-${n.priority}"><a href="${esc(ER.notifLink(n))}">${esc(ER.notifText(n))}</a></li>`).join("")}</ul></div>` : ""}
  ${ER.can("rentals.view") ? `<h2 class="sec-h">${tt("operations")}</h2><div class="grid-4">
    ${list(t("pickupsToday"), pickToday, (r) => r.pickup_at)}${list(t("returnsToday"), retToday, (r) => r.return_due_at)}
    ${list(t("overdueRentals"), overdue, (r) => r.return_due_at, overdue.length ? "bad" : "")}${list(t("upcoming7d"), upcoming, (r) => r.pickup_at)}</div>` : ""}
  ${fin}`;
}

// ---------------------------------------------------------------- reports
function viewReports(route) {
  const tab = route.id || "vehicles";
  const per = ER.periodOf(route.query.period ? route.query : { period: "year" });
  const tabs = [["vehicles", t("vehicleProfitability")], ["utilization", t("utilization")], ["depreciation", t("depreciation")], ["customers", t("customerStats")]];
  if (S.branches.length > 1 && !S.membership.branch_id) tabs.push(["branches", t("branchReport")]);
  let body = "";
  if (["vehicles", "utilization"].includes(tab)) {
    const { data, loading } = vstats(per);
    if (loading) body = ER.loading();
    else if (data && !data.__error) {
      const rows = data;
      const tot = rows.reduce((a, r) => ({ rev: a.rev + num(r.revenue), exp: a.exp + num(r.total_expenses), net: a.net + num(r.net_profit), days: a.days + num(r.rental_days), av: a.av + num(r.available_days) }), { rev: 0, exp: 0, net: 0, days: 0, av: 0 });
      const lbl = (v) => `${v.name} ${v.plate}`; const href = (v) => ER.href("vehicles/" + v.car_id);
      if (tab === "vehicles") {
        const byNet = [...rows].sort((a, b) => b.net_profit - a.net_profit);
        body = `<div class="kpis sm">${ER.kpi(t("revenue"), ER.money(tot.rev))}${ER.kpi(t("vehicleExpenses"), ER.money(tot.exp))}${ER.kpi(t("netProfit"), ER.money(tot.net), { cls: tot.net < 0 ? "neg" : "pos" })}
          ${ER.kpi(t("fleetUtilization"), ER.fmtNum(tot.av ? (tot.days * 100) / tot.av : 0, 1) + "%")}</div>
        <p class="muted small">${tt("profitNote")}</p>
        <div class="grid-2"><div class="card"><h3>${tt("revenueByVehicle")}</h3>${ER.hbar([...rows].sort((a, b) => b.revenue - a.revenue).slice(0, 10), { value: (v) => v.revenue, label: lbl, href })}</div>
          <div class="card"><h3>${tt("profitByVehicle")}</h3>${ER.hbar(byNet.slice(0, 10), { value: (v) => v.net_profit, label: lbl, href })}</div></div>
        <div class="grid-2"><div class="card"><h3>🏆 ${tt("mostProfitable")}</h3><ol>${byNet.slice(0, 5).map((v) => `<li><a href="${href(v)}">${esc(lbl(v))}</a> — ${ER.money(v.net_profit)}</li>`).join("")}</ol></div>
          <div class="card"><h3>📉 ${tt("leastProfitable")}</h3><ol>${byNet.slice(-5).reverse().map((v) => `<li><a href="${href(v)}">${esc(lbl(v))}</a> — ${ER.money(v.net_profit)}</li>`).join("")}</ol></div></div>
        ${ER.table("rptVehicles", { rows, rowAct: "openCar", rowId: (r) => r.car_id, exportName: "vehicle-profitability", defaultSort: ["net_profit", -1],
          cols: [{ key: "name", label: t("vehicle"), render: (v) => `${esc(v.name)} <span class="muted" dir="ltr">${esc(v.plate)}</span>`, csv: lbl },
            { key: "rentals_count", label: t("rentals"), cls: "num" }, { key: "rental_days", label: t("rentalDays"), cls: "num" },
            { key: "revenue", label: t("revenue"), render: (v) => ER.money(v.revenue), cls: "num", csv: (v) => v.revenue },
            { key: "maintenance", label: t("maintenance"), render: (v) => ER.money(v.maintenance), cls: "num", csv: (v) => v.maintenance },
            { key: "insurance", label: t("nav_insurance"), render: (v) => ER.money(v.insurance), cls: "num", csv: (v) => v.insurance },
            { key: "registration", label: t("exp_registration"), render: (v) => ER.money(v.registration), cls: "num", csv: (v) => v.registration },
            { key: "cleaning", label: t("exp_cleaning"), render: (v) => ER.money(v.cleaning), cls: "num", csv: (v) => v.cleaning },
            { key: "other_expenses", label: t("other"), render: (v) => ER.money(v.other_expenses), cls: "num", csv: (v) => v.other_expenses },
            { key: "net_profit", label: t("netProfit"), render: (v) => `<b class="${v.net_profit < 0 ? "neg" : ""}">${ER.money(v.net_profit)}</b>`, cls: "num", csv: (v) => v.net_profit },
            { key: "avg_daily_revenue", label: t("avgDailyRevenue"), render: (v) => ER.money(v.avg_daily_revenue), cls: "num", csv: (v) => v.avg_daily_revenue },
          ] })}`;
      } else {
        body = `<div class="kpis sm">${ER.kpi(t("fleetUtilization"), ER.fmtNum(tot.av ? (tot.days * 100) / tot.av : 0, 1) + "%")}${ER.kpi(t("rentalDays"), ER.fmtNum(tot.days, 1))}</div>
        <div class="card"><h3>${tt("utilizationByVehicle")}</h3>${ER.hbar([...rows].sort((a, b) => b.utilization - a.utilization), { value: (v) => v.utilization, label: lbl, href, fmt: (n) => ER.fmtNum(n, 1) + "%", max: 100 })}
        <p class="muted small">${tt("utilizationNote")}</p></div>`;
      }
    }
  } else if (tab === "depreciation") {
    const rows = S.cars.filter((c) => c.purchase_price && ER.inBranch(c)).map((c) => ({ c, d: calc.depreciation({ price: c.purchase_price, purchaseDate: c.purchase_date, method: c.depreciation_method,
      ratePct: c.depreciation_rate, lifeYears: c.useful_life_years, salvage: c.salvage_value, asOf: new Date() }) }));
    const tot = rows.reduce((a, r) => ({ cost: a.cost + num(r.c.purchase_price), acc: a.acc + r.d.accumulated, book: a.book + r.d.bookValue }), { cost: 0, acc: 0, book: 0 });
    body = `<p class="muted small">${tt("depNote")}</p><div class="kpis sm">${ER.kpi(t("purchaseCost"), ER.money(tot.cost))}${ER.kpi(t("accumulatedDep"), ER.money(tot.acc))}${ER.kpi(t("fleetBookValue"), ER.money(tot.book))}</div>
    ${ER.table("rptDep", { rows, rowAct: "openCar", rowId: (r) => r.c.id, exportName: "depreciation", empty: t("noPurchaseData"), defaultSort: ["book", -1],
      cols: [{ key: "car", label: t("vehicle"), render: (r) => ER.carLabel(r.c), sort: (r) => ER.carName(r.c), csv: (r) => ER.carName(r.c) },
        { key: "date", label: t("purchaseDate"), render: (r) => ER.fmtDate(r.c.purchase_date), sort: (r) => r.c.purchase_date },
        { key: "method", label: t("depMethod"), render: (r) => tt("dep_" + r.c.depreciation_method), sort: false },
        { key: "price", label: t("purchasePrice"), render: (r) => ER.money(r.c.purchase_price), sort: (r) => num(r.c.purchase_price), cls: "num", csv: (r) => r.c.purchase_price },
        { key: "age", label: t("ageYears"), render: (r) => ER.fmtNum(r.d.ageYears, 1), sort: (r) => r.d.ageYears, cls: "num" },
        { key: "acc", label: t("accumulatedDep"), render: (r) => ER.money(r.d.accumulated), sort: (r) => r.d.accumulated, cls: "num", csv: (r) => r.d.accumulated },
        { key: "book", label: t("bookValue"), render: (r) => `<b>${ER.money(r.d.bookValue)}</b>`, sort: (r) => r.d.bookValue, cls: "num", csv: (r) => r.d.bookValue }] })}`;
  } else if (tab === "customers") {
    const { data, loading } = ER.useAsync("custStats", async () => Object.fromEntries((ER.check(await sb.rpc("customer_stats", { p_company: S.company.id })) || []).map((s) => [s.customer_id, s])));
    if (loading) body = ER.loading();
    else {
      const rows = Object.values(data || {}).map((s) => ({ ...s, c: ER.custById(s.customer_id) || { name: "—" } }));
      const repeat = rows.filter((r) => r.rentals_count > 1).length;
      body = `<div class="kpis sm">${ER.kpi(t("activeCustomers"), rows.length)}${ER.kpi(t("repeatCustomers"), rows.length ? Math.round((repeat * 100) / rows.length) + "%" : "—")}
        ${ER.kpi(t("outstanding"), ER.money(rows.reduce((s, r) => s + num(r.outstanding), 0)))}</div>
      <div class="card"><h3>${tt("topCustomers")}</h3>${ER.hbar([...rows].sort((a, b) => b.billed - a.billed).slice(0, 10), { value: (r) => r.billed, label: (r) => r.c.name, href: (r) => ER.href("customers/" + r.customer_id) })}</div>
      ${ER.table("rptCust", { rows, rowAct: "openCust", rowId: (r) => r.customer_id, exportName: "customer-stats", defaultSort: ["billed", -1],
        cols: [{ key: "name", label: t("customer"), render: (r) => esc(r.c.name), sort: (r) => r.c.name, csv: (r) => r.c.name },
          { key: "rentals_count", label: t("rentals"), cls: "num" }, { key: "billed", label: t("totalSpent"), render: (r) => ER.money(r.billed), cls: "num", csv: (r) => r.billed },
          { key: "paid", label: t("totalPaid"), render: (r) => ER.money(r.paid), cls: "num", csv: (r) => r.paid },
          { key: "outstanding", label: t("outstanding"), render: (r) => ER.money(r.outstanding), cls: "num", csv: (r) => r.outstanding },
          { key: "last_rental", label: t("lastRental"), render: (r) => ER.fmtDate(r.last_rental) }] })}`;
    }
  } else if (tab === "branches") {
    const { data, loading } = ER.useAsync(`brRpt:${per.from}:${per.to}`, async () => Promise.all(S.branches.map(async (b) => ({ b,
      f: ER.check(await sb.rpc("finance_summary", { p_company: S.company.id, p_from: per.from, p_to: per.to, p_branch: b.id })) }))));
    body = loading ? ER.loading() : `<div class="grid-2"><div class="card"><h3>${tt("revenueByBranch")}</h3>${ER.hbar(data || [], { value: (x) => x.f.revenue_earned, label: (x) => x.b.name })}</div>
      <div class="card"><h3>${tt("profitByBranch")}</h3>${ER.hbar(data || [], { value: (x) => x.f.net_profit, label: (x) => x.b.name })}</div></div>
      ${ER.table("rptBranches", { rows: data || [], rowId: (x) => x.b.id, exportName: "branches",
        cols: [{ key: "b", label: t("branch"), render: (x) => esc(x.b.name), sort: (x) => x.b.name, csv: (x) => x.b.name },
          { key: "vehicles", label: t("nav_vehicles"), render: (x) => S.cars.filter((c) => c.branch_id === x.b.id && c.status !== "sold").length, sort: false, cls: "num" },
          { key: "rev", label: t("revenueEarned"), render: (x) => ER.money(x.f.revenue_earned), sort: (x) => x.f.revenue_earned, cls: "num", csv: (x) => x.f.revenue_earned },
          { key: "col", label: t("collected"), render: (x) => ER.money(x.f.collected), sort: (x) => x.f.collected, cls: "num", csv: (x) => x.f.collected },
          { key: "exp", label: t("expenses"), render: (x) => ER.money(x.f.expenses), sort: (x) => x.f.expenses, cls: "num", csv: (x) => x.f.expenses },
          { key: "net", label: t("netProfit"), render: (x) => ER.money(x.f.net_profit), sort: (x) => x.f.net_profit, cls: "num", csv: (x) => x.f.net_profit }] })}`;
  }
  return `<div class="page-head"><h1>${tt("nav_reports")}</h1></div>
  ${["vehicles", "utilization", "branches"].includes(tab) ? ER.periodBar("reports/" + tab, per) : ""}
  ${ER.tabsBar(tabs, tab, "reports")}<section class="tab-body">${body}</section>`;
}

ER.views.dashboard = { render: viewDashboard };
ER.views.reports = { render: viewReports };
})();
