// Audit fixes (app side): H1 exchange rates in every money form, M3 overdue-vehicle warning, server error messages
// for the new database rules (M1, M2, M4). Runs against the in-memory Supabase mock. Run: node tests/e2e/fixes.js
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "../.."), MOCK = path.join(__dirname, "mock-supabase.js");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  const file = p === "/vendor/supabase.js" ? MOCK : path.join(ROOT, p);
  if (!file.startsWith(ROOT) && file !== MOCK) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" }); res.end(d); });
});
const fails = []; let checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails.push(msg); console.log("  ✗ " + msg); } };

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|tile\.openstreetmap\.org/, (r) => r.abort());
  await ctx.route(/functions\/v1\/gps-adapter/, (r) => r.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
  const page = await ctx.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(() => localStorage.setItem("er_lang", "en"));
  await page.goto(base); await page.waitForSelector(".layout", { timeout: 8000 });
  await page.evaluate(() => window.ER.setLang("en", "device")); // English messages for readable assertions
  await page.evaluate(() => {
    const db = window.__db, iso = (h) => new Date(Date.now() + h * 3600e3).toISOString();
    db.cars.push({ id: "car-1", company_id: "c-1", name: "Kia Rio", plate: "B 1", status: "rented", daily_rate: 30, damages: [], qr_token: "q1", created_at: iso(-900) },
      { id: "car-o", company_id: "c-1", name: "Toyota Yaris", plate: "M 2", status: "rented", daily_rate: 40, damages: [], qr_token: "q2", created_at: iso(-900) });
    const r = (id, car, no, pick, due) => ({ id, company_id: "c-1", car_id: car, customer_name: "Client " + no, status: "active", contract_no: no, pickup_at: iso(pick), return_due_at: iso(due),
      daily_rate: 30, rental_amount: 90, charges: [], extensions: [], discount: 0, late_fee: 0, extra_km_charge: 0, paid_total: 0, deposit_held: 0, out_damages: [], in_damages: [], created_at: iso(pick) });
    db.rentals.push(r("r-1", "car-1", 1, -24, 48), r("r-late", "car-o", 2, -96, -20)); // r-late: car-o is 20 h overdue
    window.ER.invalidate(); return window.ER.reload();
  });
  const pays = () => page.evaluate(() => window.__db.payments.map((p) => ({ currency: p.currency, rate: p.exchange_rate, amount: p.amount, base: p.amount_base })));
  const formErr = (sel) => page.locator(`${sel} .form-err`).innerText().catch(() => "");
  const submit = async (sel) => { await page.click(`${sel} button[type=submit]`); await page.waitForTimeout(250); };

  // ---------------------------------------------------------------- H1: payment form
  console.log("H1 exchange rates: payments");
  const openPay = () => page.evaluate(() => window.ER.actions.payForm({ dataset: { id: "r-1", kind: "payment" } })).then(() => page.waitForSelector("#payForm"));
  await openPay();
  ok(await page.locator("#payForm [name=p_rate]").evaluate((e) => e.readOnly && e.value === "1"), "USD: rate fixed at 1 (read-only)");
  await page.selectOption("#payForm [name=p_currency]", "LBP"); await page.dispatchEvent("#payForm [name=p_currency]", "change");
  ok(await page.locator("#payForm [name=p_rate]").evaluate((e) => !e.readOnly && e.required && e.value === "89500"), "LBP: company rate prefilled, editable and required");
  await page.fill("#payForm [name=p_amount]", "895000"); await page.fill("#payForm [name=p_rate]", "");
  await submit("#payForm");
  ok((await pays()).length === 0, "empty LBP rate: nothing recorded (was silently rate 1 = USD 895,000)");
  ok(await page.locator("#payForm [name=p_rate]").evaluate((e) => e.validity.valueMissing && e.validationMessage === "Please fill in this field."), "empty rate flagged on the field in the interface language");
  // the handler refuses too, even if the field is not marked required (old cached page, API use)
  const direct = await page.evaluate(async () => { try { await window.ER.readRate("LBP", ""); return "accepted"; } catch (e) { return e.message; } });
  ok(direct === "Enter the LBP exchange rate.", `rate check: ${direct}`);
  await page.fill("#payForm [name=p_rate]", "1"); await submit("#payForm");
  ok((await pays()).length === 0 && /far from the company/.test(await formErr("#payForm")), "LBP at rate 1 refused with a clear message");
  // > 25 % off the company rate: asks first; cancel keeps the form open, nothing saved
  await page.fill("#payForm [name=p_rate]", "120000");
  await page.click("#payForm button[type=submit]"); await page.waitForSelector("#confirmRoot .confirm");
  ok(/differs by more than 25%/.test(await page.locator("#confirmRoot .confirm").innerText()), "rate 120,000 vs 89,500: confirmation asked");
  await page.click("#confirmRoot button[data-act=confirmNo]"); await page.waitForTimeout(200);
  ok((await pays()).length === 0 && await page.locator("#payForm").count() === 1, "cancelled: nothing saved, form still open");
  await page.click("#payForm button[type=submit]"); await page.waitForSelector("#confirmRoot .confirm");
  await page.click("#confirmRoot [data-act=confirmYes]"); await page.waitForTimeout(300);
  let p = await pays();
  ok(p.length === 1 && p[0].rate === 120000 && p[0].base === 7.46, `confirmed: LBP 895,000 at 120,000 = USD 7.46 (${JSON.stringify(p[0])})`);
  await openPay();
  await page.selectOption("#payForm [name=p_currency]", "LBP"); await page.dispatchEvent("#payForm [name=p_currency]", "change");
  await page.fill("#payForm [name=p_amount]", "895000"); await submit("#payForm");
  p = await pays();
  ok(p.length === 2 && p[1].rate === 89500 && p[1].base === 10, "company rate: LBP 895,000 = USD 10.00");
  await openPay(); await page.fill("#payForm [name=p_amount]", "25"); await submit("#payForm");
  p = await pays();
  ok(p.length === 3 && p[2].currency === "USD" && p[2].rate === 1 && p[2].base === 25, "USD 25 at rate 1");
  ok(await page.evaluate(() => window.__db.rentals.find((r) => r.id === "r-1").paid_total) === 42.46, "booking paid total = 7.46 + 10 + 25 = 42.46");

  // ---------------------------------------------------------------- H1: expenses, maintenance, insurance
  console.log("H1 exchange rates: expenses, maintenance, insurance");
  await page.evaluate(() => window.ER.actions.expForm({ dataset: {} })); await page.waitForSelector("#expForm");
  await page.selectOption("#expForm [name=x_currency]", "LBP"); await page.dispatchEvent("#expForm [name=x_currency]", "change");
  await page.fill("#expForm [name=x_amount]", "1790000"); await page.fill("#expForm [name=x_rate]", "1");
  await submit("#expForm");
  ok(await page.evaluate(() => window.__db.expenses.length) === 0 && /far from the company/.test(await formErr("#expForm")), "expense: LBP at rate 1 refused");
  await page.fill("#expForm [name=x_rate]", "89500"); await submit("#expForm");
  const ex = await page.evaluate(() => window.__db.expenses[0]);
  ok(ex && ex.exchange_rate === 89500 && ex.amount_base === 20, "expense: LBP 1,790,000 = USD 20.00");
  await page.evaluate(() => window.ER.actions.mRecord({ dataset: {} })); await page.waitForSelector("#mRecordForm");
  await page.selectOption("#mRecordForm [name=car_id]", "car-1"); await page.selectOption("#mRecordForm [name=category_id]", { index: 1 });
  await page.selectOption("#mRecordForm [name=c_currency]", "LBP"); await page.dispatchEvent("#mRecordForm [name=c_currency]", "change");
  await page.fill("#mRecordForm [name=c_amount]", "4475000"); await page.fill("#mRecordForm [name=c_rate]", "0.5");
  await submit("#mRecordForm");
  ok(await page.evaluate(() => window.__db.maintenance_records.length) === 0 && /far from the company/.test(await formErr("#mRecordForm")), "maintenance: absurd LBP rate refused");
  await page.fill("#mRecordForm [name=c_rate]", "89500"); await submit("#mRecordForm");
  const mr = await page.evaluate(() => window.__db.maintenance_records[0]);
  ok(mr && mr.exchange_rate === 89500 && mr.cost === 4475000, "maintenance: LBP cost saved with the company rate");
  await page.evaluate(() => window.ER.actions.insForm({ dataset: { car: "car-1" } })); await page.waitForSelector("#insForm");
  await page.selectOption("#insForm [name=p_currency]", "LBP"); await page.dispatchEvent("#insForm [name=p_currency]", "change");
  await page.fill("#insForm [name=p_amount]", ""); await page.fill("#insForm [name=p_rate]", "");
  const noCost = await page.evaluate(async () => window.ER.readRate("LBP", "", false));
  ok(noCost === 89500, "insurance without a cost: rate not required (company rate kept)");
  await page.click("#modalRoot [data-act=close]").catch(() => {});

  // ---------------------------------------------------------------- M3: overdue vehicle warning
  console.log("M3 overdue vehicle");
  const book = async (carId) => {
    await page.evaluate((c) => window.ER.actions.newRental({ dataset: { car: c } }), carId); await page.waitForSelector("#rentalForm");
    await page.selectOption("#rentalForm [name=car_id]", carId).catch(() => {});
    await page.selectOption("#rentalForm [name=customer_id]", "__new"); await page.fill("#rentalForm [name=c_name]", "Walk-in " + carId);
    const d1 = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10), d2 = new Date(Date.now() + 4 * 864e5).toISOString().slice(0, 10);
    await page.fill("#rentalForm [name=pickup_at]", d1 + "T10:00"); await page.fill("#rentalForm [name=return_due_at]", d2 + "T10:00");
    await page.dispatchEvent("#rentalForm [name=return_due_at]", "change"); await page.waitForTimeout(100);
    await page.click("#rentalForm button[type=submit]");
  };
  const count = () => page.evaluate(() => window.__db.rentals.length);
  await book("car-o"); await page.waitForSelector("#confirmRoot .confirm", { timeout: 5000 }).catch(() => {});
  const warn = await page.locator("#confirmRoot .confirm").innerText().catch(() => "");
  ok(/still out on contract #2/.test(warn) && /Client 2/.test(warn), "booking an overdue car: warning names the late contract and customer");
  await page.click("#confirmRoot button[data-act=confirmNo]").catch(() => {}); await page.waitForTimeout(200);
  ok(await count() === 2, "cancelled: no booking created");
  await page.click("#rentalForm button[type=submit]"); await page.waitForSelector("#confirmRoot .confirm");
  await page.click("#confirmRoot [data-act=confirmYes]"); await page.waitForTimeout(400);
  ok(await count() === 3, "confirmed: booking created (hand-over remains blocked by the database until the car is back)");
  await page.click("#modalRoot [data-act=close]").catch(() => {});
  const before = await count();
  await page.evaluate(() => { window.__db.cars.push({ id: "car-free", company_id: "c-1", name: "Rio", plate: "F 3", status: "available", daily_rate: 30, damages: [], qr_token: "q3" }); return window.ER.reload(); });
  await book("car-free"); await page.waitForTimeout(400);
  ok(await page.locator("#confirmRoot .confirm").count() === 0 && await count() === before + 1, "car not overdue: no warning");

  // ---------------------------------------------------------------- dialog auto-focus must not steal focus from the user
  console.log("dialog focus");
  await page.evaluate(() => { window.ER.actions.expForm({ dataset: {} }); const f = document.querySelector("#expForm [name=x_amount]"); f.focus(); }); // user taps a field at once
  await page.keyboard.type("123"); await page.waitForTimeout(80); await page.keyboard.type("4"); // the 30 ms auto-focus has fired in between
  ok(await page.inputValue("#expForm [name=x_amount]") === "1234", "typing stays in the field the user chose when the dialog's auto-focus fires");
  await page.click("#modalRoot [data-act=close]").catch(() => {});

  // ---------------------------------------------------------------- instant sync with other devices (Supabase Realtime)
  console.log("realtime sync");
  const live = await page.evaluate(() => (window.__channels || []).map((c) => ({ name: c.name, n: c.handlers.length, filters: c.handlers.map((h) => `${h.filter.table}:${h.filter.filter}`) })));
  ok(live.length === 1 && live[0].n === 9 && live[0].filters.every((f) => f.endsWith(":company_id=eq.c-1")), `one subscription for the company, 9 tables, filtered to its rows (${JSON.stringify(live)})`);
  await page.evaluate(() => { window.__reloads = 0; const r = window.ER.reload; window.ER.reload = (...a) => { window.__reloads++; return r(...a); }; });
  await page.goto(base + "#/rentals"); await page.waitForTimeout(400);
  await page.evaluate(() => { window.__db.rentals[0].customer_name = "Changed on the desktop"; window.__realtime("rentals", window.__db.rentals[0]); });
  await page.waitForTimeout(1800);
  ok(await page.evaluate(() => window.__reloads) === 1 && /Changed on the desktop/.test(await page.locator("main").innerText()), "a booking changed on another device appears within ~2 s");
  await page.evaluate(() => { for (let i = 0; i < 5; i++) window.__realtime("payments", { company_id: "c-1", id: "x" + i }); }); await page.waitForTimeout(1800);
  ok(await page.evaluate(() => window.__reloads) === 2, "a burst of changes causes one refresh, not one per change");
  await page.evaluate(() => window.__realtime("rentals", { company_id: "c-OTHER", id: "o" })); await page.waitForTimeout(1600);
  ok(await page.evaluate(() => window.__reloads) === 2, "changes of another company are not subscribed to");
  // the user is typing in a dialog: the refresh waits until the dialog is closed (nothing typed is lost)
  await page.evaluate(() => window.ER.actions.expForm({ dataset: {} })); await page.waitForSelector("#expForm");
  await page.fill("#expForm [name=x_amount]", "77");
  await page.evaluate(() => window.__realtime("cars", { company_id: "c-1", id: "car-1" })); await page.waitForTimeout(2500);
  ok(await page.evaluate(() => window.__reloads) === 2 && await page.inputValue("#expForm [name=x_amount]") === "77", "while a dialog is open the refresh waits (typed amount kept)");
  await page.click("#modalRoot [data-act=close]"); await page.waitForTimeout(4600);
  ok(await page.evaluate(() => window.__reloads) === 3, "the waiting refresh runs once the dialog is closed");
  // unsaved edits in a page form (settings) are protected the same way
  await page.goto(base + "#/settings/company"); await page.waitForTimeout(400);
  const fld = page.locator("#app form input[type=text], #app form input:not([type])").first();
  await fld.fill("Unsaved edit"); await page.locator("main h1").click();
  await page.evaluate(() => window.__realtime("customers", { company_id: "c-1", id: "cu" })); await page.waitForTimeout(2500);
  ok(await page.evaluate(() => window.__reloads) === 3 && await fld.inputValue() === "Unsaved edit", "unsaved changes in a settings form are not overwritten by a refresh");

  // ---------------------------------------------------------------- new database rules: translated messages
  console.log("messages for the new database rules");
  for (const lang of ["en", "ar"]) {
    await page.evaluate((l) => window.ER.setLang(l, "device"), lang);
    const m = await page.evaluate(() => [
      { hint: "rate_range", code: "23514", message: "exchange rate is far from the company rate (1 LBP, configured 89500)" },
      { hint: "base_rate", code: "23514", message: "exchange rate of the base currency must be 1" },
      { hint: "settled_locked", code: "42501", message: "booking is returned and settled: only the owner, a manager or finance can change it" },
      { hint: "car_has_bookings", code: "23503", message: "vehicle has bookings: mark it Sold or Out of service instead" },
      { code: "23514", message: 'new row for relation "rentals" violates check constraint "rentals_return_after_pickup"' },
    ].map((e) => window.ER.errMsg(e)));
    const D = await page.evaluate(() => window.I18N[window.ER.S.lang]);
    ok(m[0] === D.errRateRange && m[1] === D.errBaseRate && m[2] === D.errSettledLocked && m[3] === D.carHasHistory && m[4] === D.errReturnBeforePickup, `${lang}: database rule messages translated (${m.join(" | ")})`);
  }

  ok(!errors.length, "JS errors: " + errors.slice(0, 5).join(" | "));
  await browser.close(); server.close();
  console.log(`\n${checks - fails.length}/${checks} checks passed`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
