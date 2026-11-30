// Run: node --test tests/unit
const test = require("node:test");
const assert = require("node:assert/strict");
const c = require("../../js/calc.js");

const T = (s) => new Date(s);
const rates = { hourly: 8, daily: 30, weekly: 180, monthly: 600 };

test("duration: grace period and rounding", () => {
  assert.equal(c.duration(T("2026-01-01T10:00Z"), T("2026-01-02T10:00Z")).days, 1);
  assert.equal(c.duration(T("2026-01-01T10:00Z"), T("2026-01-02T10:50Z"), 60).days, 1, "within grace");
  assert.equal(c.duration(T("2026-01-01T10:00Z"), T("2026-01-02T11:01Z"), 60).days, 2, "past grace");
  assert.equal(c.duration(T("2026-01-01T10:00Z"), T("2026-01-01T13:30Z")).hours, 4);
});

test("price: daily", () => {
  const p = c.price({ pickup: T("2026-01-01T10:00Z"), ret: T("2026-01-04T10:00Z"), mode: "daily", rates });
  assert.equal(p.amount, 90); assert.equal(p.units, 3);
});

test("price: auto picks hourly under a day, capped at daily", () => {
  const p = c.price({ pickup: T("2026-01-01T10:00Z"), ret: T("2026-01-01T13:00Z"), mode: "auto", rates });
  assert.equal(p.mode, "hourly"); assert.equal(p.amount, 24);
  const q = c.price({ pickup: T("2026-01-01T00:00Z"), ret: T("2026-01-01T23:00Z"), mode: "hourly", rates });
  assert.equal(q.amount, 30, "23h × 8 = 184 capped at 1 day = 30");
});

test("price: weekly blocks + remaining days capped at a week", () => {
  const p = c.price({ pickup: T("2026-01-01T10:00Z"), ret: T("2026-01-11T10:00Z"), mode: "auto", rates });
  assert.equal(p.mode, "weekly"); assert.equal(p.amount, 180 + 90);
  const q = c.price({ pickup: T("2026-01-01T10:00Z"), ret: T("2026-01-14T10:00Z"), mode: "weekly", rates });
  assert.equal(q.amount, 180 + 180, "6 remaining days at 30 = 180 capped at 180");
});

test("price: monthly", () => {
  const p = c.price({ pickup: T("2026-01-01T10:00Z"), ret: T("2026-02-10T10:00Z"), mode: "auto", rates });
  assert.equal(p.mode, "monthly"); // 40 days = 1 month + 10 days (1 week + 3 days = 270, capped at 600)
  assert.equal(p.amount, 600 + 270);
});

test("price: custom rate and custom total", () => {
  assert.equal(c.price({ pickup: T("2026-01-01T10:00Z"), ret: T("2026-01-03T10:00Z"), mode: "daily", rates, unitRate: 25 }).amount, 50);
  assert.equal(c.price({ pickup: T("2026-01-01T10:00Z"), ret: T("2026-01-03T10:00Z"), mode: "custom", rates, customAmount: 77 }).amount, 77);
});

test("price: falls back to daily when a tier has no rate", () => {
  const p = c.price({ pickup: T("2026-01-01T10:00Z"), ret: T("2026-01-11T10:00Z"), mode: "auto", rates: { daily: 30 } });
  assert.equal(p.mode, "daily"); assert.equal(p.amount, 300);
});

test("late fee: grace, hourly capped per day, daily", () => {
  const due = T("2026-01-05T10:00Z");
  assert.equal(c.lateFee(due, T("2026-01-05T10:30Z"), { mode: "hourly", graceMinutes: 60, hourlyFee: 10, dailyRate: 30 }).fee, 0);
  assert.equal(c.lateFee(due, T("2026-01-05T12:10Z"), { mode: "hourly", graceMinutes: 60, hourlyFee: 10, dailyRate: 30 }).fee, 30);
  assert.equal(c.lateFee(due, T("2026-01-05T11:30Z"), { mode: "hourly", graceMinutes: 60, hourlyFee: 10, dailyRate: 50 }).fee, 20);
  assert.equal(c.lateFee(due, T("2026-01-06T12:00Z"), { mode: "hourly", graceMinutes: 0, hourlyFee: 10, dailyRate: 30 }).fee, 30 + 20);
  assert.equal(c.lateFee(due, T("2026-01-06T12:00Z"), { mode: "daily", graceMinutes: 0, dailyRate: 30 }).fee, 60);
  assert.equal(c.lateFee(due, T("2026-01-04T12:00Z"), { mode: "daily", dailyRate: 30 }).fee, 0, "early return");
  assert.equal(c.lateFee(due, T("2026-01-07T12:00Z"), { mode: "none" }).fee, 0);
});

test("mileage: allowance and extra km", () => {
  assert.deepEqual(c.mileage(1000, 1700, 200, 3, 0.2), { driven: 700, allowed: 600, extraKm: 100, charge: 20 });
  assert.equal(c.mileage(1000, 1500, 200, 3, 0.2).charge, 0);
  assert.equal(c.mileage(1000, null, 200, 3, 0.2).driven, null);
  assert.equal(c.mileage(1000, 5000, null, 3, 0.2).charge, 0, "unlimited km");
});

test("rental total never negative and includes all parts", () => {
  assert.equal(c.rentalTotal({ rentalAmount: 100, discount: 10, charges: [{ amount: 5 }, { amount: "7.5" }], extraKmCharge: 20, lateFee: 30 }), 152.5);
  assert.equal(c.rentalTotal({ rentalAmount: 10, discount: 50 }), 0);
});

test("ledger: deposits are not revenue until applied; voids ignored", () => {
  const l = c.ledger([
    { kind: "payment", amount_base: 50 },
    { kind: "deposit_in", amount_base: 200 },
    { kind: "deposit_applied", amount_base: 30 },
    { kind: "refund", amount_base: 5 },
    { kind: "deposit_out", amount_base: 170 },
    { kind: "payment", amount_base: 999, voided_at: "2026-01-01" },
  ]);
  assert.deepEqual(l, { paid: 75, deposit: 0, cashIn: 75 });
});

test("currency conversion", () => {
  assert.equal(c.toBase(895000, 89500), 10);
  assert.equal(c.fromBase(10, 89500), 895000);
  assert.equal(c.toBase(10, 0), 10, "zero rate treated as 1");
});

test("depreciation: straight line and declining balance", () => {
  const sl = c.depreciation({ price: 20000, purchaseDate: "2024-01-01", method: "straight_line", lifeYears: 5, salvage: 5000, asOf: "2026-01-01" });
  assert.equal(sl.schedule[0].depreciation, 3000);
  assert.ok(Math.abs(sl.accumulated - 6000) < 15, "≈2 years × 3000");
  assert.ok(Math.abs(sl.bookValue - 14000) < 15);
  const db = c.depreciation({ price: 10000, purchaseDate: "2025-01-01", method: "declining_balance", ratePct: 20, salvage: 0, asOf: "2026-01-01" });
  assert.equal(db.schedule[0].depreciation, 2000);
  assert.equal(db.schedule[1].depreciation, 1600);
  assert.equal(c.depreciation({ price: 10000, purchaseDate: "2025-01-01", method: "none" }).bookValue, 10000);
  const floor = c.depreciation({ price: 10000, purchaseDate: "2000-01-01", method: "straight_line", lifeYears: 5, salvage: 2000, asOf: "2026-01-01" });
  assert.equal(floor.bookValue, 2000, "never below salvage");
});

test("conflicts: overlap, back-to-back, cancelled, overdue active", () => {
  const rs = [
    { id: "a", car_id: "c1", status: "reserved", pickup_at: "2026-01-10T10:00Z", return_due_at: "2026-01-12T10:00Z" },
    { id: "b", car_id: "c1", status: "cancelled", pickup_at: "2026-01-12T10:00Z", return_due_at: "2026-01-15T10:00Z" },
    { id: "c", car_id: "c2", status: "active", pickup_at: "2026-01-01T10:00Z", return_due_at: "2026-01-03T10:00Z" },
  ];
  assert.equal(c.conflicts(rs, "c1", "2026-01-11T10:00Z", "2026-01-13T10:00Z").length, 1);
  assert.equal(c.conflicts(rs, "c1", "2026-01-12T10:00Z", "2026-01-13T10:00Z").length, 0, "back-to-back ok");
  assert.equal(c.conflicts(rs, "c1", "2026-01-11T10:00Z", "2026-01-13T10:00Z", "a").length, 0, "exclude self");
  const now = Date.parse("2026-01-05T10:00Z");
  assert.equal(c.conflicts(rs, "c2", "2026-01-04T10:00Z", "2026-01-06T10:00Z", null, now).length, 1, "overdue car still out");
});

test("reminder buckets", () => {
  assert.equal(c.reminderBucket(12, [30, 15, 7, 1]), 15);
  assert.equal(c.reminderBucket(0, [30, 15, 7, 1]), 1);
  assert.equal(c.reminderBucket(45, [30, 15, 7, 1]), null);
  assert.equal(c.reminderBucket(-1, [30]), "expired");
});

test("maintenance status", () => {
  assert.equal(c.maintenanceStatus({ next_due_km: 15000 }, 14600, "2026-01-01").state, "due");
  assert.equal(c.maintenanceStatus({ next_due_km: 15000 }, 15001, "2026-01-01").state, "overdue");
  assert.equal(c.maintenanceStatus({ next_due_date: "2026-03-01" }, null, "2026-01-01").state, "ok");
  assert.equal(c.maintenanceStatus({ next_due_date: "2025-12-31" }, null, "2026-01-01").state, "overdue");
});

test("templates and WhatsApp numbers", () => {
  assert.equal(c.fillTemplate("Hi {customer}, #{contract_no} {x}", { customer: "Ali", contract_no: 7 }), "Hi Ali, #7 {x}");
  assert.equal(c.waNumber("03 123 456"), "9613123456");
  assert.equal(c.waNumber("+961 70 123 456"), "96170123456");
  assert.equal(c.waNumber("0096170123456"), "96170123456");
  assert.equal(c.waNumber("70123456"), "96170123456");
});

test("time zones: company wall clock, independent of the machine time zone", () => {
  // Beirut is UTC+2 in winter, UTC+3 in summer (DST)
  assert.equal(c.zonedToIso("2026-01-15T10:00", "Asia/Beirut"), "2026-01-15T08:00:00.000Z");
  assert.equal(c.zonedToIso("2026-07-15T10:00", "Asia/Beirut"), "2026-07-15T07:00:00.000Z");
  assert.deepEqual(c.zonedParts("2026-01-15T22:30:00Z", "Asia/Beirut"), { date: "2026-01-16", time: "00:30", dow: 4 });
  assert.equal(c.zonedParts("2026-07-15T07:00:00Z", "Asia/Beirut").time, "10:00");
  assert.equal(c.zonedToIso("2026-03-10T09:15", "America/New_York"), "2026-03-10T13:15:00.000Z");
  assert.equal(c.zonedToIso("2026-01-15", "Asia/Dubai"), "2026-01-14T20:00:00.000Z", "date only = midnight");
  // round trip for every hour of a DST-change day
  for (let h = 0; h < 24; h++) {
    const iso = new Date(Date.UTC(2026, 2, 28, h)).toISOString();
    const p = c.zonedParts(iso, "Asia/Beirut");
    assert.equal(c.zonedToIso(`${p.date}T${p.time}`, "Asia/Beirut"), iso);
  }
  assert.equal(c.isoAddDays("2026-02-28", 1), "2026-03-01");
  assert.equal(c.isoDow("2026-11-30"), 0, "Monday");
});

test("installments: month arithmetic and schedules sum exactly", () => {
  assert.equal(c.addMonthsIso("2026-01-31", 1), "2026-02-28");
  assert.equal(c.addMonthsIso("2028-01-31", 1), "2028-02-29", "leap year");
  assert.equal(c.addMonthsIso("2026-01-31", 2), "2026-03-31");
  assert.equal(c.addMonthsIso("2026-11-15", 3), "2027-02-15");
  assert.equal(c.monthsCovering(29), 1); assert.equal(c.monthsCovering(61), 3);
  const p = c.installmentPlan({ total: 1000, count: 3, firstDue: "2026-01-31" });
  assert.deepEqual(p.map((x) => x.amount), [333.33, 333.33, 333.34]);
  assert.deepEqual(p.map((x) => x.due_date), ["2026-01-31", "2026-02-28", "2026-03-31"]);
  const u = c.installmentPlan({ total: 1000, count: 3, firstDue: "2026-01-10", upfront: 400 });
  assert.deepEqual(u.map((x) => x.amount), [400, 300, 300]);
  for (const [total, count] of [[0.05, 3], [99.99, 7], [12345.67, 12], [1, 1]]) {
    const s = c.installmentPlan({ total, count, firstDue: "2026-05-01" });
    assert.equal(c.round2(s.reduce((a, x) => a + x.amount, 0)), total, `sum ${total}/${count}`);
    assert.ok(s.every((x) => x.amount >= 0));
  }
});

test("installments: payments allocated by due date with states", () => {
  const rows = c.installmentPlan({ total: 900, count: 3, firstDue: "2026-01-01" });
  const a = c.allocateInstallments(rows, 450, "2026-02-15");
  assert.deepEqual(a.rows.map((r) => r.state), ["paid", "overdue", "upcoming"]);
  assert.deepEqual(a.rows.map((r) => r.paid), [300, 150, 0]);
  assert.equal(a.overdue, 150); assert.equal(a.next.seq, 2);
  assert.equal(c.allocateInstallments(rows, 450, "2025-12-31").rows[1].state, "partial");
  assert.equal(c.allocateInstallments(rows, 0, "2026-02-25").rows[2].state, "due", "within 7 days");
  const over = c.allocateInstallments(rows, 1000, "2026-06-01");
  assert.ok(over.rows.every((r) => r.state === "paid")); assert.equal(over.credit, 100); assert.equal(over.next, null);
});

test("revenue recognition: completion vs daily pro-rata", () => {
  const r = { status: "returned", total: 3100, pickup_at: "2026-01-01T00:00:00Z", actual_return_at: "2026-02-01T00:00:00Z", return_due_at: "2026-02-01T00:00:00Z" };
  assert.equal(c.recognizedRevenue(r, "2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z", "completion"), 0, "returned in February");
  assert.equal(c.recognizedRevenue(r, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z", "completion"), 3100);
  assert.equal(c.recognizedRevenue(r, "2026-01-01T00:00:00Z", "2026-01-11T00:00:00Z", "daily"), 1000, "10 of 31 days");
  const a = { status: "active", rental_amount: 310, discount: 0, charges: [], pickup_at: "2026-01-01T00:00:00Z", return_due_at: "2026-02-01T00:00:00Z" };
  assert.equal(c.recognizedRevenue(a, "2026-01-01T00:00:00Z", "2026-03-01T00:00:00Z", "daily", Date.parse("2026-01-11T00:00:00Z")), 100, "only up to now");
  assert.equal(c.recognizedRevenue({ ...a, status: "reserved" }, "2026-01-01T00:00:00Z", "2026-03-01T00:00:00Z", "daily"), 0);
  // daily recognition over consecutive months adds up to the total
  const months = ["2026-01-01", "2026-02-01", "2026-03-01"].map((d) => d + "T00:00:00Z");
  assert.equal(c.round2(c.recognizedRevenue(r, months[0], months[1], "daily") + c.recognizedRevenue(r, months[1], months[2], "daily")), 3100);
});
