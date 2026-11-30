// Pure business logic: pricing, durations, late fees, mileage, balances, depreciation, availability.
// No DOM, no network — unit tested with Node (tests/unit/calc.test.js).
(function (root) {
"use strict";

const HOUR = 3600000, DAY = 86400000;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const has = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) > 0;
const ms = (d) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

// Rental length. Days are rounded up after a grace period (e.g. 26h with 60 min grace = 2 days, 24h50 = 1 day).
function duration(pickup, ret, graceMinutes = 0) {
  const minutes = Math.max(0, (ms(ret) - ms(pickup)) / 60000);
  const hours = Math.max(1, Math.ceil((minutes - 0.0001) / 60));
  const billable = Math.max(0, minutes - num(graceMinutes));
  const days = Math.max(1, Math.ceil(billable / 1440 - 1e-9));
  return { minutes, hours, days };
}

// Choose the natural pricing tier for a duration given the rates the vehicle has.
function autoMode(d, rates) {
  if (d.minutes < 1440 && has(rates.hourly)) return "hourly";
  if (d.days >= 28 && has(rates.monthly)) return "monthly";
  if (d.days >= 7 && has(rates.weekly)) return "weekly";
  return "daily";
}

// Price `days` using weekly blocks then remaining days (remainder never costs more than a week).
function weeklyPrice(days, rates) {
  const daily = num(rates.daily), weekly = num(rates.weekly);
  const weeks = Math.floor(days / 7), rem = days % 7;
  const remCost = Math.min(rem * daily, weekly);
  return { amount: weeks * weekly + remCost, weeks, rem, remCost };
}

/**
 * price({ pickup, ret, mode: 'auto'|'hourly'|'daily'|'weekly'|'monthly'|'custom', rates: {hourly,daily,weekly,monthly},
 *         graceMinutes, customAmount, unitRate })
 * unitRate overrides the rate of the chosen tier (custom per-contract price).
 * Returns { mode, units, unitRate, amount, lines: [{label, qty, rate, amount}] }
 */
function price(o) {
  const rates = o.rates || {};
  const d = duration(o.pickup, o.ret, o.graceMinutes);
  let mode = o.mode && o.mode !== "auto" ? o.mode : autoMode(d, rates);
  if (mode === "hourly" && !has(o.unitRate ?? rates.hourly)) mode = "daily";
  if (mode === "weekly" && !has(o.unitRate ?? rates.weekly)) mode = "daily";
  if (mode === "monthly" && !has(o.unitRate ?? rates.monthly)) mode = "daily";
  const lines = [];
  let amount = 0, units = 0, unitRate = 0;
  if (mode === "custom") {
    amount = num(o.customAmount); units = d.days; unitRate = round2(amount / Math.max(1, d.days));
    lines.push({ label: "custom", qty: 1, rate: amount, amount });
  } else if (mode === "hourly") {
    unitRate = num(o.unitRate ?? rates.hourly); units = d.hours; amount = units * unitRate;
    lines.push({ label: "hour", qty: units, rate: unitRate, amount });
    const cap = has(rates.daily) ? d.days * num(rates.daily) : Infinity;
    if (amount > cap) { amount = cap; lines.push({ label: "cap_daily", qty: d.days, rate: num(rates.daily), amount: cap }); }
  } else if (mode === "daily") {
    unitRate = num(o.unitRate ?? rates.daily); units = d.days; amount = units * unitRate;
    lines.push({ label: "day", qty: units, rate: unitRate, amount });
  } else if (mode === "weekly") {
    const r = { daily: rates.daily, weekly: o.unitRate ?? rates.weekly };
    const w = weeklyPrice(d.days, r);
    unitRate = num(r.weekly); units = round2(d.days / 7); amount = w.amount;
    if (w.weeks) lines.push({ label: "week", qty: w.weeks, rate: unitRate, amount: w.weeks * unitRate });
    if (w.rem) lines.push({ label: "day", qty: w.rem, rate: num(rates.daily), amount: w.remCost });
  } else if (mode === "monthly") {
    unitRate = num(o.unitRate ?? rates.monthly); units = round2(d.days / 30);
    const months = Math.floor(d.days / 30), rem = d.days % 30;
    let remCost = has(rates.weekly) ? weeklyPrice(rem, rates).amount : rem * num(rates.daily);
    remCost = Math.min(remCost, unitRate);
    amount = months * unitRate + remCost;
    if (months) lines.push({ label: "month", qty: months, rate: unitRate, amount: months * unitRate });
    if (rem) lines.push({ label: "day", qty: rem, rate: num(rates.daily), amount: remCost });
  }
  return { mode, units, unitRate: round2(unitRate), amount: round2(amount), lines, duration: d };
}

/**
 * Late return fee. policy: { mode: 'none'|'hourly'|'daily', graceMinutes, hourlyFee, dailyRate }
 * Hourly fees are capped at the daily rate per started day.
 */
function lateFee(dueAt, returnedAt, policy) {
  const p = policy || {};
  const lateMin = Math.max(0, (ms(returnedAt) - ms(dueAt)) / 60000);
  if (!lateMin || lateMin <= num(p.graceMinutes) || p.mode === "none" || !p.mode) return { lateMinutes: lateMin, units: 0, fee: 0 };
  if (p.mode === "daily") {
    const units = Math.ceil(lateMin / 1440 - 1e-9);
    return { lateMinutes: lateMin, units, fee: round2(units * num(p.dailyRate)) };
  }
  const hours = Math.ceil(lateMin / 60 - 1e-9);
  let fee = hours * num(p.hourlyFee);
  if (has(p.dailyRate)) {
    const fullDays = Math.floor(hours / 24), remH = hours % 24;
    fee = fullDays * num(p.dailyRate) + Math.min(remH * num(p.hourlyFee), num(p.dailyRate));
  }
  return { lateMinutes: lateMin, units: hours, fee: round2(fee) };
}

// Mileage: allowance = km/day × days; extra km charged at extraKmRate.
function mileage(outKm, inKm, kmPerDay, days, extraKmRate) {
  if (outKm === null || outKm === undefined || inKm === null || inKm === undefined || inKm === "") {
    return { driven: null, allowed: has(kmPerDay) ? num(kmPerDay) * days : null, extraKm: 0, charge: 0 };
  }
  const driven = Math.max(0, num(inKm) - num(outKm));
  const allowed = has(kmPerDay) ? num(kmPerDay) * days : null;
  const extraKm = allowed === null ? 0 : Math.max(0, driven - allowed);
  return { driven, allowed, extraKm, charge: round2(extraKm * num(extraKmRate)) };
}

const sumCharges = (charges) => round2((charges || []).reduce((s, c) => s + num(c && c.amount), 0));

// Final rental total. Never negative.
function rentalTotal({ rentalAmount, discount, charges, extraKmCharge, lateFee: late }) {
  return round2(Math.max(0, num(rentalAmount) - num(discount) + sumCharges(charges) + num(extraKmCharge) + num(late)));
}

// Ledger effect of a list of payments (base currency): what was paid toward the rental, and deposit held.
function ledger(payments) {
  let paid = 0, deposit = 0, cashIn = 0;
  for (const p of payments || []) {
    if (p.voided_at) continue;
    const a = num(p.amount_base ?? toBase(p.amount, p.exchange_rate));
    if (p.kind === "payment") { paid += a; cashIn += a; }
    else if (p.kind === "refund") { paid -= a; cashIn -= a; }
    else if (p.kind === "deposit_in") { deposit += a; cashIn += a; }
    else if (p.kind === "deposit_out") { deposit -= a; cashIn -= a; }
    else if (p.kind === "deposit_applied") { paid += a; deposit -= a; }
  }
  return { paid: round2(paid), deposit: round2(deposit), cashIn: round2(cashIn) };
}

// Exchange rate = units of the currency per 1 unit of the base currency (e.g. LBP 89,500 per USD).
const toBase = (amount, rate) => round2(num(amount) / (num(rate) || 1));
const fromBase = (amount, rate) => round2(num(amount) * (num(rate) || 1));

/**
 * Depreciation (non-cash). method: straight_line (over usefulLifeYears to salvage) or declining_balance (ratePct per year).
 * Returns { ageYears, accumulated, bookValue, schedule: [{year, start, depreciation, end}] }
 */
function depreciation({ price: cost, purchaseDate, method, ratePct, lifeYears, salvage, asOf }) {
  cost = num(cost); salvage = Math.min(num(salvage), cost);
  if (!cost || !purchaseDate || method === "none") return { ageYears: 0, accumulated: 0, bookValue: cost, schedule: [] };
  const ageYears = Math.max(0, (ms(asOf || new Date()) - ms(purchaseDate)) / (365.25 * DAY));
  const schedule = [];
  let book = cost, accumulated = 0;
  const years = Math.max(1, Math.ceil(method === "straight_line" ? num(lifeYears) || 5 : Math.max(ageYears, 1) + 4));
  const annualSL = (cost - salvage) / (num(lifeYears) || 5);
  for (let y = 1; y <= Math.min(years, 50); y++) {
    let dep = method === "straight_line" ? annualSL : book * (num(ratePct) || 20) / 100;
    dep = Math.max(0, Math.min(dep, book - salvage));
    schedule.push({ year: y, start: round2(book), depreciation: round2(dep), end: round2(book - dep) });
    book -= dep;
  }
  // accumulated as of today: full years + pro-rata of the current year
  const full = Math.floor(ageYears), frac = ageYears - full;
  for (let i = 0; i < schedule.length && i < full; i++) accumulated += schedule[i].depreciation;
  if (schedule[full]) accumulated += schedule[full].depreciation * frac;
  accumulated = Math.min(accumulated, cost - salvage);
  return { ageYears: round2(ageYears), accumulated: round2(accumulated), bookValue: round2(cost - accumulated), schedule };
}

// Half-open interval overlap [a1, a2) ∩ [b1, b2)
const overlaps = (a1, a2, b1, b2) => ms(a1) < ms(b2) && ms(b1) < ms(a2);

// Bookings that block a car for [from, to). Active rentals block until max(due, now) (an overdue car is still out).
function conflicts(rentals, carId, from, to, excludeId, now = Date.now()) {
  return (rentals || []).filter((r) => r.car_id === carId && r.id !== excludeId && (r.status === "reserved" || r.status === "active")
    && overlaps(r.pickup_at, r.status === "active" ? Math.max(ms(r.return_due_at), now) : r.return_due_at, from, to));
}

// Which reminder bucket an expiry falls into (smallest configured interval >= days left), or null.
function reminderBucket(daysLeft, intervals) {
  if (daysLeft < 0) return "expired";
  const m = (intervals || []).map(Number).filter((d) => d >= daysLeft).sort((a, b) => a - b)[0];
  return m === undefined ? null : m;
}

// Maintenance schedule status vs current odometer/date.
function maintenanceStatus(s, odometer, todayIso, warnKm = 500, warnDays = 14) {
  const kmLeft = s.next_due_km !== null && s.next_due_km !== undefined && odometer !== null && odometer !== undefined ? num(s.next_due_km) - num(odometer) : null;
  const daysLeft = s.next_due_date ? Math.round((ms(s.next_due_date + "T00:00:00Z") - ms(todayIso + "T00:00:00Z")) / DAY) : null;
  const overdue = (kmLeft !== null && kmLeft <= 0) || (daysLeft !== null && daysLeft < 0);
  const due = overdue || (kmLeft !== null && kmLeft <= warnKm) || (daysLeft !== null && daysLeft <= warnDays);
  return { state: overdue ? "overdue" : due ? "due" : "ok", kmLeft, daysLeft };
}

// "{customer}" style placeholders. Unknown keys are left as-is.
const fillTemplate = (body, vars) => String(body || "").replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));

// International digits for wa.me. Local numbers (leading 0, or 7–8 digits) get the default country code.
function waNumber(phone, defaultCc = "961") {
  let d = String(phone || "").replace(/[^\d+]/g, "");
  if (d.startsWith("+")) return d.slice(1);
  if (d.startsWith("00")) return d.slice(2);
  d = d.replace(/^0+/, "");
  if (d.length <= 8) return defaultCc + d;
  return d;
}

// ---- time zones (company time zone, independent of the browser's)
// Offset (ms) of `tz` from UTC at the given instant.
function tzOffset(instantMs, tz) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(instantMs))) parts[p.type] = p.value;
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}
// Wall-clock parts {date: "YYYY-MM-DD", time: "HH:MM", dow: 0=Mon..6=Sun} of an instant in `tz`.
function zonedParts(instant, tz) {
  const ms0 = ms(instant); const d = new Date(ms0 + tzOffset(ms0, tz));
  const p2 = (n) => String(n).padStart(2, "0");
  return { date: `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`, time: `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`, dow: (d.getUTCDay() + 6) % 7 };
}
// "YYYY-MM-DDTHH:MM" wall-clock time in `tz` -> ISO instant (handles DST: re-checks the offset at the result).
function zonedToIso(local, tz) {
  const m = String(local || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/); if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  let t = guess - tzOffset(guess, tz);
  const off2 = tzOffset(t, tz); if (guess - off2 !== t) t = guess - off2;
  return new Date(t).toISOString();
}
// Calendar arithmetic on "YYYY-MM-DD" strings
const isoAddDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const isoDow = (iso) => (new Date(iso + "T00:00:00Z").getUTCDay() + 6) % 7;

// ---- installments (monthly payment plans)
// Same day each month; clamps to the month's last day (31 Jan -> 28/29 Feb -> 31 Mar).
function addMonthsIso(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
// Number of monthly installments that covers a rental period (at least 1).
const monthsCovering = (days) => Math.max(1, Math.ceil(num(days) / 30));
/**
 * Split `total` into `count` monthly installments starting on `firstDue` (YYYY-MM-DD).
 * Amounts are equal to the cent; the rounding remainder goes to the last installment so the sum is exact.
 * An optional `upfront` amount becomes installment #1 and the rest is split over the remaining ones.
 */
function installmentPlan({ total, count, firstDue, upfront = 0 }) {
  total = round2(total); count = Math.max(1, Math.min(60, Math.floor(num(count)) || 1));
  const rows = [];
  let rest = total, n = count, seq = 1;
  if (num(upfront) > 0 && count > 1) {
    const u = round2(Math.min(num(upfront), total));
    rows.push({ seq: seq++, due_date: firstDue, amount: u }); rest = round2(total - u); n = count - 1;
  }
  const each = Math.floor((rest / n) * 100) / 100;
  for (let i = 0; i < n; i++) {
    const amount = i === n - 1 ? round2(rest - each * (n - 1)) : each;
    rows.push({ seq, due_date: addMonthsIso(firstDue, seq - 1), amount }); seq++;
  }
  return rows;
}
/**
 * Allocate what was paid toward the rental (paid_total, base currency) to installments in due-date order.
 * Returns rows with paid, remaining and state (paid | partial | overdue | due | upcoming), plus totals.
 * `dueSoonDays`: installments due within this many days are "due".
 */
function allocateInstallments(rows, paidTotal, todayIso, dueSoonDays = 7) {
  let left = Math.max(0, round2(paidTotal));
  const out = [...rows].sort((a, b) => a.due_date.localeCompare(b.due_date) || a.seq - b.seq).map((r) => {
    const paid = round2(Math.min(left, num(r.amount))); left = round2(left - paid);
    const remaining = round2(num(r.amount) - paid);
    const days = Math.round((ms(r.due_date + "T00:00:00Z") - ms(todayIso + "T00:00:00Z")) / DAY);
    const state = remaining <= 0.009 ? "paid" : days < 0 ? "overdue" : paid > 0 ? "partial" : days <= dueSoonDays ? "due" : "upcoming";
    return { ...r, paid, remaining, state, days };
  });
  const overdue = round2(out.filter((r) => r.state === "overdue").reduce((s, r) => s + r.remaining, 0));
  const next = out.find((r) => r.remaining > 0.009) || null;
  return { rows: out, overdue, next, credit: left, scheduled: round2(out.reduce((s, r) => s + num(r.amount), 0)) };
}

/**
 * Revenue recognised from one rental inside [from, to) (ISO instants).
 * mode "completion": the whole final total when the rental is returned inside the period.
 * mode "daily": the amount spread evenly over the rental's time; active rentals use the expected total up to now.
 */
function recognizedRevenue(r, from, to, mode = "completion", nowMs = Date.now()) {
  if (r.status === "cancelled" || r.status === "reserved") return 0;
  const amount = r.status === "returned" ? num(r.total) : rentalTotal({ rentalAmount: r.rental_amount, discount: r.discount, charges: r.charges,
    extraKmCharge: r.extra_km_charge, lateFee: r.late_fee });
  if (mode !== "daily") return r.status === "returned" && ms(r.actual_return_at) >= ms(from) && ms(r.actual_return_at) < ms(to) ? round2(amount) : 0;
  const s = ms(r.pickup_at), e = r.status === "returned" ? ms(r.actual_return_at) : Math.max(ms(r.return_due_at), s + 1);
  if (e <= s) return 0;
  const lo = Math.max(s, ms(from)), hi = Math.min(e, ms(to), r.status === "returned" ? Infinity : Math.max(nowMs, s));
  return hi > lo ? round2(amount * (hi - lo) / (e - s)) : 0;
}

const calc = { addMonthsIso, monthsCovering, installmentPlan, allocateInstallments, recognizedRevenue, tzOffset, zonedParts, zonedToIso, isoAddDays, isoDow, duration, autoMode, price, lateFee, mileage, sumCharges, rentalTotal, ledger, toBase, fromBase, depreciation,
  overlaps, conflicts, reminderBucket, maintenanceStatus, fillTemplate, waNumber, round2, HOUR, DAY };
if (typeof module !== "undefined" && module.exports) module.exports = calc;
else { root.ER = root.ER || {}; root.ER.calc = calc; }
})(typeof window !== "undefined" ? window : globalThis);
