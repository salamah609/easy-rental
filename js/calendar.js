// Availability calendar: vehicles × time timeline (day / week / month), click empty slot to book.
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc;

function windowFor(view, dateIso) {
  const d = new Date(dateIso + "T00:00:00");
  let start, cols, step, label;
  if (view === "day") { start = d; cols = 24; step = 3600000; label = (i) => String(i).padStart(2, "0"); }
  else if (view === "week") {
    const dow = (d.getDay() + 6) % 7; start = new Date(d); start.setDate(d.getDate() - dow);
    cols = 7; step = 86400000; label = (i) => { const x = new Date(start.getTime() + i * step); return `${t("dow" + ((x.getDay() + 6) % 7))} ${x.getDate()}`; };
  } else {
    start = new Date(d.getFullYear(), d.getMonth(), 1);
    cols = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); step = 86400000; label = (i) => String(i + 1);
  }
  // DST-safe end for day columns
  const end = view === "day" ? new Date(start.getTime() + 86400000) : new Date(start.getFullYear(), start.getMonth(), start.getDate() + cols);
  return { start, end, cols, step, label };
}
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function viewCalendar(route) {
  const view = route.query.view || (window.innerWidth < 700 ? "week" : "month");
  const date = route.query.date || ER.today();
  const w = windowFor(view, date);
  const key = `cal:${w.start.toISOString()}:${w.end.toISOString()}`;
  const { data, loading } = ER.useAsync(key, async () => ER.check(await sb.from("rentals")
    .select("id, car_id, contract_no, customer_name, status, pickup_at, return_due_at, actual_return_at")
    .eq("company_id", S.company.id).neq("status", "cancelled").lt("pickup_at", w.end.toISOString())
    .or(`actual_return_at.gte.${w.start.toISOString()},and(actual_return_at.is.null,return_due_at.gte.${w.start.toISOString()}),status.eq.active`)
    .limit(3000)));
  const cars = S.cars.filter((c) => c.status !== "sold" && ER.inBranch(c)).sort((a, b) => ER.carName(a).localeCompare(ER.carName(b)));
  const shift = (n) => {
    const d = new Date(date + "T00:00:00");
    if (view === "day") d.setDate(d.getDate() + n); else if (view === "week") d.setDate(d.getDate() + 7 * n); else d.setMonth(d.getMonth() + n, 1);
    return iso(d);
  };
  const link = (o) => ER.href("calendar?" + new URLSearchParams({ view, date, ...o }).toString());
  const total = w.end - w.start, now = Date.now();
  const pct = (x) => Math.max(0, Math.min(100, ((x - w.start) / total) * 100));
  const title = view === "month" ? w.start.toLocaleDateString(S.lang === "ar" ? "ar-LB" : "en-GB", { month: "long", year: "numeric" })
    : view === "week" ? `${ER.fmtDate(iso(w.start))} – ${ER.fmtDate(iso(new Date(w.end - 1)))}` : ER.fmtDate(date);
  let grid = "";
  if (loading) grid = ER.loading();
  else {
    const rentals = (data && !data.__error) ? data : [];
    const head = Array.from({ length: w.cols }, (_, i) => {
      const cs = new Date(w.start.getTime() + i * w.step);
      const isToday = view !== "day" && iso(cs) === ER.today();
      const we = view !== "day" && [5, 6].includes((cs.getDay() + 6) % 7);
      return `<div class="cal-h ${isToday ? "today" : ""} ${we ? "we" : ""}">${esc(w.label(i))}</div>`;
    }).join("");
    const nowLine = now > w.start && now < w.end ? `<div class="cal-now" style="inset-inline-start:${pct(now)}%"></div>` : "";
    const rows = cars.map((c) => {
      const bars = rentals.filter((r) => r.car_id === c.id).map((r) => {
        const st = ER.rentalState(r);
        const s = new Date(r.pickup_at).getTime();
        const e = r.actual_return_at ? new Date(r.actual_return_at).getTime() : st === "overdue" ? Math.max(now, new Date(r.return_due_at).getTime()) : new Date(r.return_due_at).getTime();
        const left = pct(s), width = Math.max(0.8, pct(e) - left);
        return `<a class="cal-bar st-${st}" href="${ER.href("rentals/" + r.id)}" style="inset-inline-start:${left}%;width:${width}%"
          title="#${esc(r.contract_no)} ${esc(r.customer_name)} · ${esc(ER.fmtDateTimeText(r.pickup_at))} → ${esc(ER.fmtDateTimeText(r.actual_return_at || r.return_due_at))}">
          <span>#${esc(r.contract_no)} ${esc(r.customer_name)}</span></a>`;
      }).join("");
      const cells = ER.canWrite("rentals.create") && !["out_of_service"].includes(c.status) ? Array.from({ length: w.cols }, (_, i) => {
        const cs = new Date(w.start.getTime() + i * w.step); if (view !== "day") cs.setHours(10, 0, 0, 0);
        return `<button class="cal-slot" data-act="newRental" data-car="${esc(c.id)}" data-start="${esc(cs.toISOString())}" aria-label="${tt("newBooking")} ${esc(c.plate)} ${esc(w.label(i))}" tabindex="-1"></button>`;
      }).join("") : "";
      return `<div class="cal-row ${c.status === "maintenance" || c.status === "out_of_service" ? "cal-maint" : ""}">
        <a class="cal-car" href="${ER.href("vehicles/" + c.id)}"><b>${esc(ER.carName(c))}</b><span dir="ltr">${esc(c.plate)}</span>${c.status === "maintenance" || c.status === "out_of_service" ? ER.badge(c.status) : ""}</a>
        <div class="cal-track" style="--cols:${w.cols}">${cells}${bars}${nowLine}</div></div>`;
    }).join("");
    grid = cars.length ? `<div class="cal" role="grid" aria-label="${tt("nav_calendar")}"><div class="cal-row cal-head"><div class="cal-car"></div><div class="cal-track" style="--cols:${w.cols}">${head}</div></div>${rows}</div>`
      : ER.empty(t("noVehiclesYet"));
  }
  // availability right now / for the chosen day
  const dayStart = new Date(date + "T00:00:00"), dayEnd = new Date(dayStart.getTime() + 86400000);
  const freeToday = cars.filter((c) => !["maintenance", "out_of_service"].includes(c.status) && !ER.calc.conflicts(S.open, c.id, dayStart, dayEnd).length).length;
  return `<div class="page-head"><h1>${tt("nav_calendar")}</h1>${ER.canWrite("rentals.create") ? `<button class="btn" data-act="newRental">＋ ${tt("newBooking")}</button>` : ""}</div>
  <div class="cal-bar-top">
    <div class="row gap-s"><a class="btn sm sec" href="${link({ date: shift(-1) })}" aria-label="${tt("previous")}">‹</a><a class="btn sm sec" href="${link({ date: ER.today() })}">${tt("today")}</a>
    <a class="btn sm sec" href="${link({ date: shift(1) })}" aria-label="${tt("next")}">›</a><b class="cal-title" dir="${view === "month" ? "auto" : "ltr"}">${esc(title)}</b></div>
    <div class="seg" role="group">${["day", "week", "month"].map((v) => `<a class="${v === view ? "on" : ""}" href="${link({ view: v })}">${tt("cal_" + v)}</a>`).join("")}</div>
    <input type="date" value="${esc(date)}" data-change="calDate" aria-label="${tt("date")}">
  </div>
  <div class="row wrap gap-s legend"><span class="muted small">${tt("freeOn")} ${ER.fmtDate(date)}: <b>${freeToday}/${cars.length}</b></span>
    ${["reserved", "active", "overdue", "returned"].map((s) => `<span class="lg st-${s}">${tt("st_" + s)}</span>`).join("")}<span class="lg cal-maint-lg">${tt("st_maintenance")}</span></div>
  ${grid}`;
}
ER.changes.calDate = (el) => { const q = S.route.query; ER.go("calendar?" + new URLSearchParams({ view: q.view || "month", date: el.value || ER.today() }).toString()); };

// keep "today" in view when the timeline scrolls horizontally (phones)
ER.views.calendar = { render: viewCalendar, after: () => {
  const cal = ER.$(".cal"), now = ER.$(".cal-h.today") || ER.$(".cal-now");
  if (cal && now && cal.scrollWidth > cal.clientWidth) now.scrollIntoView({ block: "nearest", inline: "center" });
} };
})();
