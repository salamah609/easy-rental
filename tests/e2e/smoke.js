// UI smoke + workflow test against the in-memory Supabase mock.
// Run: node tests/e2e/smoke.js [screenshotDir]
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "../.."), MOCK = path.join(__dirname, "mock-supabase.js");
const SHOTS = process.argv[2];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ttf": "font/ttf" };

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
  // browser deliberately in another time zone than the company (Asia/Beirut): the app must use the company's
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, timezoneId: "America/New_York" });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  // the real backend is never contacted: the GPS adapter probe is answered locally ("not deployed" unless a test says otherwise)
  await ctx.route(/functions\/v1\/gps-adapter/, (r) => r.fulfill({ status: 404, contentType: "application/json", body: '{"code":"NOT_FOUND"}' }));
  // map tiles: answered locally so tests stay offline and deterministic
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") }));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR/.test(m.text())) errors.push("console: " + m.text()); });
  page.on("dialog", (d) => d.dismiss());
  // navigate and wait until the app has really switched to that route (a late hashchange would otherwise close a dialog opened right after)
  const go = async (hash) => {
    await page.goto(base + "#/" + hash);
    await page.waitForFunction((h) => location.hash === "#/" + h && window.ER && window.ER.S.route && window.ER._lastRoute === location.hash, hash, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(250);
  };
  const mainText = () => page.locator("main").innerText();
  const noRawKeys = async (label) => {
    const txt = await mainText();
    const raw = txt.match(/\b(nav|st|pm|pk|exp|role|tbl|perm|nt|ntype|ms|insp|cond|doc|acc|zone|dmg|pmode|dep|tr|fuel|feat|cal|ct)_[a-z_]+\b/g);
    ok(!raw, `${label}: untranslated keys ${raw ? raw.slice(0, 5).join(",") : ""}`);
    ok(!/undefined|\[object Object\]|NaN/.test(txt), `${label}: undefined/NaN text`);
  };
  // submit and wait for the outcome (dialog closed, error shown, or page form re-rendered) instead of a fixed delay
  // (page forms too: waits until the app's submit handler for this click has finished — ER.submits / ER.submitsBusy)
  const submit = async (formSel) => {
    const before = await page.evaluate(() => window.ER.submits || 0);
    await page.click(`${formSel} button[type=submit]`);
    await page.waitForFunction((n) => (window.ER.submits || 0) > n && !window.ER.submitsBusy, before, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(150); // navigation / re-render after the save
  };

  if (process.env.CPU_THROTTLE) { const cdp = await ctx.newCDPSession(page); await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.CPU_THROTTLE) }); } // simulate a slow CI machine
  await page.goto(base); await page.waitForSelector(".layout", { timeout: 8000 });
  ok(await page.locator(".sidebar").isVisible(), "sidebar visible on desktop");
  ok((await page.getAttribute("html", "dir")) === "rtl", "Arabic is RTL by default");

  // ---- workflow: add vehicle
  console.log("workflow: vehicle");
  await go("vehicles");
  await page.click("text=إضافة سيارة");
  await page.fill("#carForm [name=name]", "Kia Rio");
  await page.fill("#carForm [name=plate]", "B 123456");
  await page.fill("#carForm [name=daily_rate]", "30");
  await page.fill("#carForm [name=weekly_rate]", "180");
  await page.fill("#carForm [name=odometer_km]", "10000");
  await page.fill("#carForm [name=fuel_level]", "6");
  await page.fill("#carForm [name=purchase_price]", "15000");
  await page.fill("#carForm [name=purchase_date]", "2024-01-01");
  await page.fill("#carForm [name=ins_CP_start]", "2026-01-01");
  await page.fill("#carForm [name=ins_CP_end]", "2026-12-31");
  await submit("#carForm");
  const db = () => page.evaluate(() => window.__db);
  let d = await db();
  ok(d.cars.length === 1 && d.cars[0].plate === "B 123456", "vehicle saved");
  if (d.cars.length !== 1) { // diagnostics, then stop cleanly instead of crashing on undefined
    console.log("vehicle not saved: url=" + page.url() + " dialog=" + await page.evaluate(() => !!document.querySelector("#modalRoot #carForm"))
      + " formError=" + JSON.stringify(await page.evaluate(() => (document.querySelector("#carForm .form-err") || {}).textContent || "")) + " jsErrors=" + JSON.stringify(errors)
      // which fields blocked the browser's form validation, what they held, and whether the app's submit handler ran
      + " invalid=" + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("#carForm :invalid")].map((e) => `${e.name}=${JSON.stringify(e.value)} (${e.validationMessage})`)))
      + " filled=" + JSON.stringify(await page.evaluate(() => ["name", "plate", "daily_rate", "ins_CP_start", "ins_CP_end"].map((n) => { const e = document.querySelector(`#carForm [name=${n}]`); return n + "=" + (e ? e.value : "missing"); })))
      + " submits=" + JSON.stringify(await page.evaluate(() => [window.ER.submits || 0, window.ER.submitsBusy || 0, document.querySelectorAll("#modalRoot .modal").length, document.querySelectorAll("#confirmRoot .modal").length])));
    throw new Error("vehicle workflow could not start");
  }
  ok(d.car_insurances.length === 1, "mandatory CP insurance saved with vehicle");
  ok(/vehicles\//.test(page.url()), "navigates to vehicle profile");
  ok(/القيمة الدفترية/.test(await mainText()), "depreciation shown on profile");
  const carId = d.cars[0].id;
  for (const tab of ["rentals", "maintenance", "insurance", "documents", "inspections", "gps"]) { await go(`vehicles/${carId}/${tab}`); await noRawKeys("vehicle tab " + tab); }
  await page.click("button[data-act=carQr]"); await page.waitForTimeout(200);
  ok(await page.locator(".qr svg").count() === 1, "QR code generated");
  await page.click("[data-act=close]");

  // ---- booking (reserve) with new customer
  console.log("workflow: booking");
  await go("rentals");
  await page.click(".page-head button[data-act=newRental]");
  await page.selectOption("#rentalForm [name=customer_id]", "__new");
  await page.fill("#rentalForm [name=c_name]", "Ali Haddad");
  await page.fill("#rentalForm [name=c_phone]", "70123456");
  await page.fill("#rentalForm [name=c_lic]", "LIC-9");
  // tomorrow 10:00 → +3 days, typed as company (Beirut) wall-clock time
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10), plus3 = new Date(Date.now() + 4 * 864e5).toISOString().slice(0, 10);
  await page.fill("#rentalForm [name=pickup_at]", tomorrow + "T10:00");
  await page.fill("#rentalForm [name=return_due_at]", plus3 + "T10:00");
  await page.dispatchEvent("#rentalForm [name=return_due_at]", "change");
  await page.fill("#rentalForm [name=discount]", "10");
  await page.fill("#rentalForm [name=pay_amount]", "20");
  await page.fill("#rentalForm [name=dep_amount]", "200");
  await page.waitForTimeout(150);
  ok(/90/.test(await page.locator("#rentalSum").innerText()), "booking summary shows 3 days × 30 = 90");
  await submit("#rentalForm"); await page.waitForTimeout(300);
  d = await db();
  ok(d.rentals.length === 1 && d.rentals[0].status === "reserved", "reservation created");
  ok(d.rentals[0].rental_amount === 90 && d.rentals[0].discount === 10, "pricing stored (90, discount 10)");
  ok(d.customers.length === 1, "customer created from booking");
  const bh = new Date(d.rentals[0].pickup_at).getUTCHours();
  ok(bh === 7 || bh === 8, `pick-up 10:00 stored as Beirut time, not browser time (UTC hour ${bh})`);
  ok(d.payments.length === 2 && d.rentals[0].paid_total === 20 && d.rentals[0].deposit_held === 200, "advance and deposit recorded separately");
  const rid = d.rentals[0].id;
  ok(page.url().includes("rentals/" + rid), "opened booking detail");

  // conflict check (client side) — second booking same car same time
  await page.click(".actions-bar button[data-act=payForm]").catch(() => {});
  await page.click("[data-act=close]").catch(() => {});
  await go("calendar?view=week&date=" + tomorrow);
  ok(await page.locator(".cal-bar").count() >= 1, "booking bar on calendar");
  await noRawKeys("calendar");

  // ---- hand over with pick-up inspection
  console.log("workflow: handover/payment/return");
  await go("rentals/" + rid);
  await page.click("button[data-act=handover]"); await page.waitForSelector("#inspForm");
  await page.click("[data-act=dmgAdd]");
  await submit("#inspForm");
  d = await db();
  ok(d.rentals[0].status === "active", "rental active after hand-over");
  ok(d.inspections.some((i) => i.kind === "pickup" && i.damages.length === 1), "pick-up inspection saved with damage");
  ok(d.cars[0].status === "rented", "car status rented");
  ok(Math.abs(new Date(d.rentals[0].pickup_at) - Date.now()) < 5 * 60e3, "early hand-over starts the rental now");

  // ---- payment in LBP
  await go("rentals/" + rid + "/payments");
  await page.click(".tab-body button[data-act=payForm]"); await page.waitForSelector("#payForm");
  await page.selectOption("#payForm [name=p_currency]", "LBP"); await page.dispatchEvent("#payForm [name=p_currency]", "change");
  await page.fill("#payForm [name=p_amount]", "895000");
  await submit("#payForm");
  d = await db();
  ok(d.rentals[0].paid_total === 30, "LBP payment converted at 89,500 (paid 20 + 10)");
  // applying more deposit than the balance is refused (would become an overpayment)
  await page.click(".tab-body button[data-act=payForm][data-kind=deposit_applied]"); await page.waitForSelector("#payForm");
  await page.fill("#payForm [name=p_amount]", "199"); await submit("#payForm");
  ok(/remaining balance|المبلغ المتبقي/.test(await page.locator("#payForm .form-err").innerText().catch(() => "")), "deposit applied above the balance is refused");
  await page.click("#modalRoot [data-act=close]");

  // ---- extend
  await go("rentals/" + rid);
  await page.click("button[data-act=extendForm]"); await page.waitForSelector("#extendForm");
  await submit("#extendForm");
  d = await db();
  const days = await page.evaluate((r) => window.ER.calc.duration(r.pickup_at, r.return_due_at, 60).days, d.rentals[0]);
  ok(d.rentals[0].extensions.length === 1 && d.rentals[0].rental_amount === days * 30, `extension recorded and repriced (${days} days × 30 = ${d.rentals[0].rental_amount})`);

  // ---- return
  await go("rentals/" + rid);
  await page.click("button[data-act=returnForm]"); await page.waitForSelector("#returnForm");
  await page.fill("#returnForm [name=in_km]", "10500"); await page.dispatchEvent("#returnForm [name=in_km]", "input");
  await page.fill("#returnForm [name=in_fuel]", "6");
  // wait for the live summary instead of a fixed delay (slow CI machines)
  await page.waitForFunction(() => /500/.test((document.querySelector("#returnSum") || {}).innerText || ""), null, { timeout: 5000 }).catch(() => {});
  const sum = await page.locator("#returnSum").innerText().catch(() => "(no return dialog)");
  if (!/500/.test(sum)) console.log("  diag: return dialog", JSON.stringify({ hash: await page.evaluate(() => location.hash), open: await page.evaluate(() => !!document.querySelector("#returnForm")), in_km: await page.inputValue("#returnForm [name=in_km]").catch(() => null), sum }));
  ok(/500/.test(sum) && sum.includes((days * 200).toLocaleString("en-US")), `return summary shows km driven (500) and allowance (${days * 200})`);
  await submit("#returnForm"); await page.waitForTimeout(300);
  d = await db();
  const r = d.rentals[0];
  if (r.status !== "returned") console.log("  diag: return not saved", JSON.stringify({ status: r.status, err: await page.locator("#returnForm .form-err").innerText().catch(() => null), toasts: await page.locator(".toast").allInnerTexts().catch(() => []) }));
  ok(r.status === "returned", "rental returned");
  ok(r.total === days * 30 - 10, `total = ${days * 30} − 10 discount (got ${r.total})`);
  ok(d.payments.some((p) => p.kind === "deposit_applied") && d.payments.some((p) => p.kind === "deposit_out"), "deposit applied to balance and remainder returned");
  ok(Math.abs(r.paid_total - r.total) < 0.01 && Math.abs(r.deposit_held) < 0.01, `settled: paid ${r.paid_total}, deposit held ${r.deposit_held}`);
  ok(d.inspections.some((i) => i.kind === "return"), "return inspection saved");
  ok(d.cars[0].status === "available", "car available after return");
  for (const tab of ["overview", "payments", "inspection", "contract", "history"]) { await go(`rentals/${rid}/${tab}`); await noRawKeys("rental tab " + tab); }

  // ---- contract version + signature
  await go(`rentals/${rid}/contract`);
  await page.click("button[data-act=genContract]"); await page.waitForTimeout(300);
  d = await db();
  ok(d.rental_contracts.length === 1 && d.rental_contracts[0].snapshot.rental.contract_no === 1, "contract version generated with snapshot");
  await page.click("button[data-act=ctSign]"); await page.waitForSelector("#sigCust");
  const box = await page.locator("#sigCust").boundingBox();
  await page.mouse.move(box.x + 20, box.y + 40); await page.mouse.down(); await page.mouse.move(box.x + 140, box.y + 90, { steps: 8 }); await page.mouse.up();
  await submit("#ctSignForm");
  d = await db();
  ok(/^data:image\/png/.test(d.rental_contracts[0].customer_signature || ""), "customer signature captured");

  // ---- text PDF: the downloaded contract holds real, searchable text (Arabic UI → Arabic contract)
  console.log("text pdf");
  await page.evaluate(() => { window.ER.saveBlob = async (b, name) => { const a = new Uint8Array(await b.arrayBuffer()); let s = ""; for (const x of a) s += String.fromCharCode(x); window.__pdf = { name, b64: btoa(s) }; }; });
  await go(`rentals/${rid}/contract`); await page.click("button[data-act=ctPdf]");
  await page.waitForFunction(() => window.__pdf, null, { timeout: 20000 }).catch(() => {});
  const pdfOut = await page.evaluate(() => window.__pdf);
  const pdfText = async (b64) => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc = await pdfjs.getDocument({ data: new Uint8Array(Buffer.from(b64, "base64")), verbosity: 0 }).promise;
    let out = ""; for (let i = 1; i <= doc.numPages; i++) out += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(" ") + "\n";
    return out;
  };
  const ctText = pdfOut ? await pdfText(pdfOut.b64) : "";
  if (process.env.PDF_DUMP && pdfOut) fs.writeFileSync(process.env.PDF_DUMP, Buffer.from(pdfOut.b64, "base64")); // for visual review
  const ct = d.rental_contracts[0];
  ok(pdfOut && pdfOut.name === "contract-1-v1.pdf", "contract PDF downloaded");
  ok(ctText.includes(ct.snapshot.customer.name) && ctText.includes("عقد") && ctText.includes(ct.snapshot.car.plate), "contract PDF text is searchable (customer, plate, Arabic title)");
  await page.selectOption("#ctLang", "en"); await page.click("button[data-act=genContract]"); await page.waitForTimeout(300);
  await page.evaluate(() => { window.__pdf = null; }); await page.click("button[data-act=ctPdf] >> nth=0");
  await page.waitForFunction(() => window.__pdf, null, { timeout: 20000 }).catch(() => {});
  const en = await page.evaluate(() => window.__pdf);
  const enText = en ? await pdfText(en.b64) : "";
  ok(en && en.name === "contract-1-v2.pdf" && enText.includes("Vehicle rental agreement") && enText.includes(ct.snapshot.customer.name), "English contract PDF with searchable text");
  await go(`rentals/${rid}/payments`); await page.click("button[data-act=receipt]"); await page.waitForSelector("button[data-act=receiptPdf]");
  await page.evaluate(() => { window.__pdf = null; }); await page.click("button[data-act=receiptPdf]");
  await page.waitForFunction(() => window.__pdf, null, { timeout: 20000 }).catch(() => {});
  const rc = await page.evaluate(() => window.__pdf);
  ok(rc && /^receipt-\d+\.pdf$/.test(rc.name) && /إيصال|Receipt/.test(await pdfText(rc.b64)), "receipt PDF downloaded with text");
  await page.keyboard.press("Escape");

  // ---- maintenance record, expense, customer, team, settings
  console.log("workflow: maintenance/finance/settings");
  await go("maintenance");
  await page.click(".page-head button[data-act=mRecord]"); await page.waitForSelector("#mRecordForm");
  await page.selectOption("#mRecordForm [name=car_id]", carId);
  await page.selectOption("#mRecordForm [name=category_id]", "mc-oil_change");
  await page.fill("#mRecordForm [name=odometer_km]", "11000");
  await page.fill("#mRecordForm [name=c_amount]", "40");
  await submit("#mRecordForm");
  d = await db();
  ok(d.maintenance_records.length === 1 && d.expenses.some((e) => e.category === "maintenance"), "maintenance record + linked expense");
  await go("finance/expenses");
  await page.click(".page-head button[data-act=expForm]"); await page.waitForSelector("#expForm");
  await page.selectOption("#expForm [name=category]", "cleaning");
  await page.fill("#expForm [name=x_amount]", "15");
  await submit("#expForm");
  d = await db();
  ok(d.expenses.some((e) => e.category === "cleaning" && e.amount === 15), "manual expense saved");
  await go("customers");
  await page.click(".page-head button[data-act=custForm]"); await page.waitForSelector("#custForm");
  await page.fill("#custForm [name=name]", "Sara");
  await page.fill("#custForm [name=phone]", "03 555 555");
  await page.fill("#custForm [name=license_expiry]", "2020-01-01");
  await submit("#custForm");
  d = await db();
  ok(d.customers.length === 2, "customer added");
  await go("customers?f=alerts");
  ok(/الرخصة منتهية/.test(await mainText()), "expired licence alert shown");
  // large-tenant path: only part of the customers are loaded; search goes to the server
  await page.evaluate(async () => { window.ER.CUSTOMER_PAGE = 1; await window.ER.reload(); });
  ok(await page.evaluate(() => window.ER.S.customers.length === 1 && window.ER.S.customersTruncated), "customer list truncated to page size");
  await go("customers?q=Sara"); await page.waitForTimeout(400);
  ok(/Sara/.test(await mainText()), "server-side customer search finds unloaded customer");
  await page.evaluate(async () => { window.ER.CUSTOMER_PAGE = 5000; await window.ER.reload(); });
  await go("team/members");
  await page.click("button[data-act=inviteForm]"); await submit("#inviteForm");
  d = await db();
  ok(d.invitations.length === 1, "invitation created");
  await go("settings/rental");
  await page.fill("#setRental [name=grace_minutes]", "45"); await submit("#setRental");
  d = await db();
  ok(d.companies[0].settings.grace_minutes === 45 && d.companies[0].settings.exchange_rates.LBP === 89500, "settings saved without losing other keys");

  // ---- installments (needs the round-4 server update: the mock gets the table here)
  console.log("installments");
  await go("finance/overview");
  ok(!(await page.locator('a[href="#/finance/installments"]').count()), "installments tab hidden without the server table");
  await page.evaluate(async () => { window.__db.rental_installments = []; await window.ER.reload(); });
  await go("rentals"); await page.click(".page-head button[data-act=newRental]"); await page.waitForSelector("#rentalForm");
  d = await db();
  await page.selectOption("#rentalForm [name=customer_id]", d.customers[0].id);
  const m0 = new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10), m2 = new Date(Date.now() + 70 * 864e5).toISOString().slice(0, 10);
  await page.fill("#rentalForm [name=pickup_at]", m0 + "T10:00"); await page.fill("#rentalForm [name=return_due_at]", m2 + "T10:00");
  await page.dispatchEvent("#rentalForm [name=return_due_at]", "change");
  await page.click("#rentalForm button[data-act=planMode][data-v=monthly]"); await page.waitForTimeout(150);
  ok(/#2/.test(await page.locator("#rentalSum").innerText()) && !/#3/.test(await page.locator("#rentalSum").innerText()), "plan preview: 60 days → 2 installments");
  await submit("#rentalForm"); await page.waitForTimeout(300);
  d = await db();
  const mr = d.rentals.find((r) => r.start_date >= m0 || (r.pickup_at && r.pickup_at.slice(0, 10) >= m0));
  const plan = d.rental_installments.filter((i) => i.rental_id === mr.id);
  ok(plan.length === 2 && Math.abs(plan.reduce((a, i) => a + i.amount, 0) - mr.rental_amount) < 0.01, `plan saved: 2 installments summing to the booking total (${mr.rental_amount})`);
  await go(`rentals/${mr.id}/payments`); await page.waitForTimeout(300);
  ok(/خطة الدفع|Payment plan/.test(await mainText()), "schedule shown on the booking");
  await page.click("button[data-act=payForm][data-amount]"); await page.waitForSelector("#payForm");
  ok(Number(await page.inputValue("#payForm [name=p_amount]")) === plan[0].amount, "pay-next prefilled with the first installment");
  await submit("#payForm");
  await go(`rentals/${mr.id}/payments`); await page.waitForTimeout(300);
  ok((await page.locator(".tab-body .badge.b-ok").count()) >= 1, "first installment shown as paid");
  await go(`rentals/${mr.id}`); await page.click("button[data-act=extendForm]"); await page.waitForSelector("#extendForm");
  const ext = new Date(Date.now() + 100 * 864e5).toISOString().slice(0, 10);
  await page.fill("#extendForm [name=to]", ext + "T10:00"); await page.dispatchEvent("#extendForm [name=to]", "change"); await submit("#extendForm");
  d = await db();
  const mr2 = d.rentals.find((r) => r.id === mr.id), plan2 = d.rental_installments.filter((i) => i.rental_id === mr.id);
  ok(plan2.length === 3 && Math.abs(plan2.reduce((a, i) => a + i.amount, 0) - mr2.rental_amount) < 0.01, `extension re-plans: ${plan2.length} installments = new total ${mr2.rental_amount}`);
  await go("finance/installments"); await page.waitForTimeout(300);
  ok((await page.locator("table.tbl tbody tr").count()) >= 1, "finance installments tab lists the booking");
  await go("finance/credits"); await noRawKeys("finance credits");
  await go("settings/rental");
  ok(await page.locator("#setRental [name=revenue_recognition]").count() === 1, "revenue recognition setting available");
  await page.selectOption("#setRental [name=revenue_recognition]", "daily"); await submit("#setRental");
  d = await db(); ok(d.companies[0].settings.revenue_recognition === "daily", "revenue recognition saved");

  // ---- subscription billing (needs the round-4 server update)
  console.log("subscription billing");
  await go("admin"); ok(!(await page.locator('a[href="#/admin/invoices"]').count()), "billing admin tabs hidden without the server table");
  await page.evaluate(async () => { const d = window.__db; d.subscription_invoices = []; d.platform_settings = [{ id: 1, card_payments_enabled: false, bank_instructions: "IBAN LB00 TEST", support_contact: "billing@test.local" }];
    d.plans.push({ id: "basic", name: "Basic", max_vehicles: 15, max_users: 3, max_branches: 1, features: ["reports"], price_monthly: null, price_yearly: null, currency: "USD", sort: 1, is_public: true },
      { id: "professional", name: "Professional", max_vehicles: 60, max_users: 15, max_branches: 5, features: ["reports", "multi_branch"], price_monthly: null, price_yearly: null, currency: "USD", sort: 2, is_public: true });
    window.ER.redirect = (u) => { window.__redirect = u; }; await window.ER.reload(); });
  await go("admin/plans"); await page.waitForSelector("#planEdit-professional");
  await page.fill("#planEdit-professional [name=pm]", "49"); await page.fill("#planEdit-professional [name=py]", "490");
  await page.check('#planEdit-professional [name=feat][value="gps"]'); await page.click("#planEdit-professional button[type=submit]"); await page.waitForTimeout(300);
  d = await db(); const pro = d.plans.find((x) => x.id === "professional");
  ok(pro.price_monthly === 49 && pro.price_yearly === 490 && pro.features.includes("gps"), "admin edits plan prices and features");
  await go("settings/subscription"); await page.waitForTimeout(400);
  ok(await page.locator("button[data-act=choosePlan][data-plan=professional]").count() === 1, "priced plan can be chosen");
  ok(!(await page.locator("button[data-act=choosePlan][data-plan=basic]").count()), "unpriced plan shows price on request (no button)");
  await page.click("button[data-act=billCycle][data-v=yearly]"); await page.click("button[data-act=choosePlan][data-plan=professional]"); await page.click("#confirmRoot [data-act=confirmYes]"); await page.waitForTimeout(400);
  d = await db(); let inv = d.subscription_invoices[0];
  ok(d.subscription_invoices.length === 1 && inv.amount === 490 && inv.cycle === "yearly" && inv.status === "open", "yearly invoice created");
  ok(/IBAN LB00 TEST/.test(await mainText()), "bank transfer instructions shown on the open invoice");
  ok(!(await page.locator("button[data-act=payByCard]").count()), "card button hidden while card payments are disabled");
  await page.fill("#billingEmailForm [name=billing_email]", "bad"); await page.click("#billingEmailForm button[type=submit]"); await page.waitForTimeout(200);
  d = await db(); ok(!d.companies[0].billing_email, "invalid billing email rejected");
  await page.fill("#billingEmailForm [name=billing_email]", "acc@test.local"); await submit("#billingEmailForm");
  d = await db(); ok(d.companies[0].billing_email === "acc@test.local", "billing email saved");
  await go("admin/platform"); await page.waitForSelector("#platformForm"); await page.check("#platformForm [name=card]"); await submit("#platformForm");
  d = await db(); ok(d.platform_settings[0].card_payments_enabled && d.platform_settings[0].bank_instructions === "IBAN LB00 TEST", "platform settings saved");
  await go("settings/subscription"); await page.waitForSelector("button[data-act=payByCard]"); await page.click("button[data-act=payByCard]"); await page.waitForTimeout(300);
  const inv1 = await page.evaluate(() => ({ r: window.__redirect, i: (window.__invokes || []).find((x) => x.name === "billing") }));
  ok(inv1.i && inv1.i.body.invoice_id === inv.id && /^https?:/.test(inv1.i.body.return_url) && inv1.r === "https://checkout.stripe.test/session/" + inv.id, "pay by card calls the billing function and redirects to checkout");
  await go("admin/invoices"); await page.waitForTimeout(300);
  ok(/Test Rentals/.test(await mainText()), "admin sees the open invoice");
  await page.click("button[data-act=invPaid]"); await page.fill("#cfReason", "TRX-1"); await page.click("#confirmRoot [data-act=confirmYes]"); await page.waitForTimeout(400);
  d = await db(); inv = d.subscription_invoices[0];
  ok(inv.status === "paid" && inv.paid_note === "TRX-1" && d.companies[0].plan === "professional" && Date.parse(d.companies[0].subscription_ends_at) > Date.now() + 360 * 864e5, "marking paid activates the plan for a year");
  await go("settings/subscription"); await page.waitForTimeout(300); await noRawKeys("subscription");
  ok(!(await page.locator("button[data-act=payByCard]").count()), "no open invoice after payment");
  // returning from Stripe Checkout is a full page load: the result must still be shown
  // (simulated without reloading: a reload would reset the in-memory test database; the page-render path is the one used after a full load)
  await go("settings/subscription?billing=cancelled"); await page.evaluate(() => { window.ER.S.billingReturnSeen = null; window.ER.render(); }); await page.waitForTimeout(400);
  ok(/Payment cancelled|تم إلغاء الدفع/.test(await page.locator("#toast").innerText().catch(() => "")), "return from card checkout (full page load) is reported");
  // put the company back on the trial plan for the rest of the run
  await page.evaluate(async () => { Object.assign(window.__db.companies[0], { plan: "trial", subscription_ends_at: null }); await window.ER.reload(); });

  // ---- optional e-mail / auto-WhatsApp features: hidden until the server migration exists, then usable
  console.log("pending server features");
  await go("settings/integrations");
  ok(!(await page.locator("#setEmail").count()), "e-mail settings hidden without the delivery migration");
  await page.evaluate(async () => { window.__db.notification_deliveries = []; await window.ER.reload(); });
  await go("settings/integrations"); await page.waitForTimeout(300);
  ok(await page.locator("#setEmail").count() === 1, "e-mail settings shown once the delivery table exists");
  await page.fill("#setWhatsapp [name=phone_number_id]", "1234567"); await page.fill("#setWhatsapp [name=token]", "EAAB"); await submit("#setWhatsapp");
  await page.fill("#setEmail [name=from]", "Test <alerts@test.com>"); await page.fill("#setEmail [name=key]", "re_123"); await submit("#setEmail");
  await page.check("#setAutoWa [name=return_reminder_on]"); await page.fill("#setAutoWa [name=return_reminder_tpl]", "return_reminder_ar"); await submit("#setAutoWa");
  d = await db();
  ok(d.__integrations.some((x) => x.provider === "email_resend" && x.config.from === "Test <alerts@test.com>"), "e-mail provider saved (secret write-only RPC)");
  ok(d.companies[0].settings.auto_whatsapp.return_reminder.enabled && d.companies[0].settings.auto_whatsapp.return_reminder.template === "return_reminder_ar", "auto WhatsApp reminder settings saved");
  ok(d.companies[0].settings.whatsapp_api === true, "WhatsApp API flag set");
  await page.click("button[data-act=notifPrefs]").catch(async () => { await go("notifications"); await page.click("button[data-act=notifPrefs]"); });
  await page.waitForSelector("#notifPrefsForm"); await page.check("#notifPrefsForm [name=email]"); await submit("#notifPrefsForm");
  d = await db();
  ok(d.notification_prefs.some((p) => p.email_enabled), "user enabled e-mail alerts");

  // ---- staff phone numbers + WhatsApp alerts (needs the round-4 server update)
  console.log("staff whatsapp");
  await go("team/members"); await page.waitForTimeout(200);
  ok(!(await page.locator("button[data-act=memberPhone]").count()), "phone column hidden without the server column");
  await page.evaluate(async () => { window.__db.__staffPhone = true; await window.ER.reload(); });
  await go("team/members"); await page.waitForTimeout(300);
  await page.click("button[data-act=memberPhone] >> nth=0"); await page.waitForSelector("#memberPhoneForm");
  await page.fill("#memberPhoneForm [name=phone]", "abc"); await page.click("#memberPhoneForm button[type=submit]"); await page.waitForTimeout(200);
  ok(await page.locator("#memberPhoneForm").count() === 1, "invalid phone keeps the form open");
  await page.fill("#memberPhoneForm [name=phone]", "+961 (70) 111-222"); await submit("#memberPhoneForm");
  d = await db(); ok(d.memberships[0].phone === "+96170111222", "member phone saved (normalized)");
  ok(/\+96170111222/.test(await mainText()), "team list shows the phone number");
  await go("notifications"); await page.click("button[data-act=notifPrefs]"); await page.waitForSelector("#notifPrefsForm [name=wa_phone]");
  ok(await page.inputValue("#notifPrefsForm [name=wa_phone]") === "+96170111222", "own number prefilled in alert preferences");
  await page.check("#notifPrefsForm [name=wa_on]"); await page.selectOption("#notifPrefsForm [name=wa_prio]", "normal"); await submit("#notifPrefsForm");
  d = await db(); let pref = d.notification_prefs.find((p) => p.user_id === "u-owner");
  ok(pref && pref.whatsapp_enabled === true && pref.whatsapp_min_priority === "normal", "WhatsApp alerts opted in with minimum priority");
  await page.click("button[data-act=notifPrefs]"); await page.waitForSelector("#notifPrefsForm [name=wa_phone]");
  await page.fill("#notifPrefsForm [name=wa_phone]", ""); await page.click("#notifPrefsForm button[type=submit]"); await page.waitForTimeout(200);
  ok(await page.locator("#notifPrefsForm").count() === 1, "opt-in without a number is refused");
  await page.keyboard.press("Escape");
  await go("settings/integrations"); await page.waitForTimeout(300);
  ok(await page.locator("#setAutoWa [name=staff_alert_tpl]").count() === 1, "staff alert template setting available");
  await page.check("#setAutoWa [name=staff_alert_on]"); await page.fill("#setAutoWa [name=staff_alert_tpl]", "staff_alert"); await submit("#setAutoWa");
  d = await db(); ok(d.companies[0].settings.auto_whatsapp.staff_alert.enabled && d.companies[0].settings.auto_whatsapp.staff_alert.template === "staff_alert", "staff alert template saved");
  ok(d.companies[0].settings.auto_whatsapp.return_reminder.enabled, "customer reminder settings kept");

  // ---- GPS: fleet tracking page + vehicle map (positions as written by gps_ingest)
  console.log("gps map");
  await go("dashboard");
  ok(!(await page.locator('a[href="#/tracking"]').count()), "tracking menu hidden while no vehicle has a GPS device");
  const gpsCar = await page.evaluate(async () => {
    const db = window.__db, c = db.cars[0], now = Date.now();
    c.gps_device_id = "861234567890";
    [[33.8938, 35.5018, 42, 2], [33.8950, 35.5050, 35, 6], [33.8970, 35.5100, 0, 10]].forEach(([lat, lng, speed, min]) =>
      db.vehicle_locations.push({ id: crypto.randomUUID(), company_id: "c-1", car_id: c.id, lat, lng, speed_kmh: speed, heading: 90, recorded_at: new Date(now - min * 60000).toISOString() }));
    db.cars.push({ id: "car-gps2", company_id: "c-1", name: "Picanto GPS", plate: "G-2", daily_rate: 20, status: "available", damages: [], branch_id: "b-1",
      qr_token: "qg2", gps_device_id: "dev-2", created_at: new Date().toISOString() }); // tracked, but no position received yet
    await window.ER.reload(); return c.id;
  });
  await go("dashboard");
  ok(await page.locator('a[href="#/tracking"]').count() >= 1, "tracking menu shown once a vehicle has a GPS device");
  await go("tracking"); await page.waitForSelector(".leaflet-container", { timeout: 15000 }).catch(() => {});
  ok(await page.locator(".map .leaflet-container, .leaflet-container.map").count() === 1, "fleet map rendered (Leaflet)");
  ok(await page.locator(".leaflet-interactive").count() >= 1, "vehicle marker on the fleet map");
  ok(/861234567890|Kia/.test(await mainText()) && /42 km\/h/.test(await mainText()), "latest position (speed) listed for the tracked vehicle");
  ok(await page.locator("main table .badge", { hasText: /No recent signal|لا إشارة حديثة/ }).count() >= 1, "vehicle without signal flagged");
  await noRawKeys("tracking");
  await go(`vehicles/${gpsCar}/gps`); await page.waitForSelector(".leaflet-container", { timeout: 15000 }).catch(() => {});
  ok(await page.locator(".leaflet-interactive").count() >= 2, "vehicle GPS tab shows the track and the last position");
  await page.click(".leaflet-interactive >> nth=-1", { force: true }).catch(() => {});
  // adapter URLs appear only when the gps-adapter function answers (deployed)
  await page.route(/functions\/v1\/gps-adapter/, (r) => r.fulfill({ status: 404, contentType: "application/json", body: '{"code":"NOT_FOUND"}' }));
  await page.evaluate(() => window.ER.invalidate("gpsAdapter")); await go("settings/integrations"); await page.waitForTimeout(400);
  ok(!/format=traccar/.test(await mainText()), "adapter URLs hidden while the function is not deployed");
  await page.unroute(/functions\/v1\/gps-adapter/);
  await page.route(/functions\/v1\/gps-adapter/, (r) => r.fulfill({ status: 401, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: '{"error":"missing token"}' }));
  await page.evaluate(() => { window.ER.invalidate("gpsAdapter"); window.ER.render(); }); await page.waitForSelector("#gpsAdapterBlock dl", { timeout: 5000 }).catch(() => {});
  ok(/format=traccar/.test(await mainText()) && /format=osmand/.test(await mainText()), "Traccar / OsmAnd adapter URLs shown once deployed");
  await page.unroute(/functions\/v1\/gps-adapter/);
  // a slow answer must not wipe what the user is typing (it updates only its own block)
  await page.route(/functions\/v1\/gps-adapter/, async (r) => { await new Promise((res) => setTimeout(res, 1500));
    r.fulfill({ status: 401, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: '{"error":"missing token"}' }).catch(() => {}); });
  await go("dashboard"); await page.evaluate(() => window.ER.invalidate("gpsAdapter")); await go("settings/integrations");
  if (await page.locator("#setEmail [name=from]").count()) {
    await page.fill("#setEmail [name=from]", "Typing <in@progress.test>");
    await page.waitForSelector("#gpsAdapterBlock dl", { timeout: 5000 }).catch(() => {});
    ok(await page.inputValue("#setEmail [name=from]") === "Typing <in@progress.test>", "slow adapter check does not wipe form input");
  }
  await page.unroute(/functions\/v1\/gps-adapter/);

  // ---- round-4 alert types render (texts, links) — generated by refresh_company_notifications after the server update
  console.log("round-4 alerts");
  await page.evaluate(async () => { const db = window.__db, now = new Date().toISOString();
    db.notifications.push({ id: "n-inst", company_id: "c-1", type: "installment_overdue", priority: "high", entity_type: "rental", entity_id: db.rentals[0].id, params: { contract_no: 9, customer: "Rami", amount: 500, due_date: "2026-11-10" }, created_at: now },
      { id: "n-sub", company_id: "c-1", type: "subscription_expiring", priority: "high", entity_type: "company", entity_id: "c-1", params: { plan: "trial", end_date: "2026-12-05", days: 5 }, created_at: now },
      { id: "n-inv", company_id: "c-1", type: "invoice_open", priority: "normal", entity_type: "company", entity_id: "c-1", params: { invoice_no: 3, amount: 49, currency: "USD" }, created_at: now });
    await window.ER.loadNotifications(true); window.ER.render(); });
  await go("notifications"); await page.waitForTimeout(300); await noRawKeys("round-4 alerts");
  const ntxt = await mainText();
  ok(/500/.test(ntxt) && /10\/11\/2026/.test(ntxt) && /05\/12\/2026/.test(ntxt) && /#3/.test(ntxt), "installment / subscription / invoice alerts rendered with amounts and dates");
  ok(await page.locator('main a[href="#/settings/subscription"]').count() >= 2, "subscription alerts link to the subscription page");

  // ---- XSS: user-entered text must never execute
  console.log("xss");
  await page.evaluate(async () => {
    const x = '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>';
    const db = window.__db;
    db.customers.push({ id: "cx", company_id: "c-1", name: x, phone: x, notes: x, created_at: new Date().toISOString() });
    db.cars.push({ id: "carx", company_id: "c-1", name: x, plate: "X" + x, color: x, daily_rate: 1, status: "available", damages: [x], branch_id: "b-1", qr_token: "qx", created_at: new Date().toISOString() });
    db.rentals.push({ id: "rx", company_id: "c-1", car_id: "carx", customer_id: "cx", customer_name: x, customer_phone: x, contract_no: 99, status: "reserved", notes: x,
      pickup_at: new Date(Date.now() + 3600e3).toISOString(), return_due_at: new Date(Date.now() + 864e5).toISOString(), charges: [{ label: x, amount: 1 }], extensions: [], paid_total: 0, deposit_held: 0 });
    db.notifications.push({ id: "nx", company_id: "c-1", type: "booking_request", priority: "high", params: { customer: x, phone: x, car: x }, created_at: new Date().toISOString() });
    await window.ER.reload();
  });
  for (const rt of ["customers", "customers/cx", "vehicles", "vehicles/carx", "rentals?status=all", "rentals/rx", "calendar?view=week", "notifications", "dashboard"]) await go(rt);
  await page.click("button[data-act=msgMenu]").catch(() => {});
  await go("rentals/rx"); await page.click("button[data-act=editRental]"); await page.waitForTimeout(300);
  ok(!(await page.evaluate(() => window.__xss)), "no script execution from user-entered text");

  // ---- every route renders in both languages without errors
  console.log("routes: ar + en");
  const routes = ["dashboard", "calendar?view=day", "calendar?view=month", "rentals", "rentals?status=all", "bookings", "customers", "vehicles", "maintenance/due", "maintenance/records", "maintenance/categories",
    "insurance", "insurance/history", "finance/overview", "finance/payments", "finance/expenses", "finance/outstanding", "finance/deposits", "finance/installments", "finance/credits", "admin", "admin/invoices", "admin/plans", "admin/platform", "settings/subscription", "tracking", "reports/vehicles", "reports/utilization",
    "reports/depreciation", "reports/customers", "reports/branches", "notifications", "team/members", "team/roles", "team/audit", "branches",
    ...["company", "regional", "rental", "reminders", "contracts", "messages", "booking", "integrations", "subscription", "account"].map((s) => "settings/" + s), "admin"];
  for (const lang of ["ar", "en"]) {
    if (lang === "en") { await page.click("[data-act=lang]"); await page.waitForTimeout(200); ok((await page.getAttribute("html", "dir")) === "ltr", "English is LTR"); }
    for (const rt of routes) { await go(rt); await noRawKeys(`${lang} ${rt}`); ok((await mainText()).trim().length > 10, `${lang} ${rt}: renders content`); }
  }
  if (SHOTS) { for (const [n, rt] of [["dashboard-en", "dashboard"], ["rental-en", "rentals/" + rid], ["reports-en", "reports/vehicles"]]) { await go(rt); await page.waitForTimeout(300); await page.screenshot({ path: path.join(SHOTS, n + ".png"), fullPage: true }); } }

  // ---- mobile layout: no horizontal page scroll
  console.log("mobile");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click("[data-act=lang]"); await page.waitForTimeout(200);
  for (const rt of ["dashboard", "vehicles", "vehicles/" + carId, "rentals/" + rid, "calendar", "finance/overview", "reports/vehicles", "settings/company", "customers",
    "tracking", "vehicles/" + carId + "/gps", "rentals/" + rid + "/payments", "rentals/" + rid + "/contract", "finance/installments", "finance/credits",
    "settings/subscription", "settings/integrations", "team/members", "admin", "admin/invoices", "admin/plans", "admin/platform", "notifications"]) {
    await go(rt);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(over <= 1, `mobile ${rt}: no horizontal scroll (overflow ${over}px)`);
    const squeezed = await page.evaluate(() => [...document.querySelectorAll(".settings-nav a, .subtabs a, .chips > .chip")].filter((a) => a.scrollWidth > a.clientWidth + 1).length);
    ok(squeezed === 0, `mobile ${rt}: menu labels not squeezed (${squeezed})`);
    const active = await page.evaluate(() => { const a = document.querySelector(".settings-nav a.on, .subtabs a.on"); if (!a) return true;
      const b = a.getBoundingClientRect(), p = a.parentElement.getBoundingClientRect(); return b.left >= p.left - 1 && b.right <= p.right + 1; });
    ok(active, `mobile ${rt}: current menu item visible`);
  }
  ok(await page.locator(".bottom-nav").isVisible(), "bottom navigation visible on mobile");
  // tablet (portrait iPad-size): same layout checks on the main screens
  await page.setViewportSize({ width: 820, height: 1180 });
  for (const rt of ["dashboard", "vehicles", "vehicles/" + carId, "rentals", "rentals/" + rid + "/payments", "calendar", "customers", "finance/overview",
    "tracking", "settings/subscription", "team/members", "admin/plans"]) {
    await go(rt);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(over <= 1, `tablet ${rt}: no horizontal scroll (overflow ${over}px)`);
    const squeezed = await page.evaluate(() => [...document.querySelectorAll(".settings-nav a, .subtabs a, .chips > .chip")].filter((a) => a.scrollWidth > a.clientWidth + 1).length);
    ok(squeezed === 0, `tablet ${rt}: menu labels not squeezed`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  if (SHOTS) for (const [n, rt] of [["mobile-dashboard-ar", "dashboard"], ["mobile-rental-ar", "rentals/" + rid], ["mobile-calendar-ar", "calendar"],
    ["mobile-tracking", "tracking"], ["mobile-subscription", "settings/subscription"], ["mobile-payments", "rentals/" + rid + "/payments"], ["mobile-admin-plans", "admin/plans"]]) { await go(rt); await page.waitForTimeout(300); await page.screenshot({ path: path.join(SHOTS, n + ".png") }); }

  // ---- public booking page
  console.log("public booking");
  const bp = await ctx.newPage(); const berr = [];
  bp.on("pageerror", (e) => berr.push(e.message));
  await bp.goto(base + "book.html?c=test-co"); await bp.waitForSelector("#searchForm");
  await bp.evaluate(() => window.__db.cars.push({ id: "pub-car", name: "Kia Rio", plate: "B 123456", daily_rate: 30, public_listing: true, status: "available", km_per_day: 200 }));
  await bp.click("#searchForm button[type=submit]"); await bp.waitForTimeout(300);
  ok(await bp.locator(".bk-car").count() === 1, "public page lists available car");
  ok(!/B 123456/.test(await bp.locator("body").innerText()), "public page does not expose plate number");
  await bp.click(".bk-car button"); await bp.fill("#reqForm [name=name]", "Web User"); await bp.fill("#reqForm [name=phone]", "+961 70 000 000");
  await bp.click("#reqForm button[type=submit]"); await bp.waitForTimeout(300);
  ok(await bp.locator(".done").count() === 1, "booking request submitted");
  ok(!berr.length, "public page errors: " + berr.join("; "));

  ok(!errors.length, "JS errors: " + errors.slice(0, 5).join(" | "));
  await browser.close(); server.close();
  console.log(`\n${checks - fails.length}/${checks} checks passed`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
