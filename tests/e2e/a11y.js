// Accessibility audit (axe-core) of the main screens, Arabic and English, against the in-memory Supabase mock.
// Fails on "serious" or "critical" violations. Run: node tests/e2e/a11y.js   (needs: npm install)
// Both color schemes are audited (light, then dark).
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "../.."), MOCK = path.join(__dirname, "mock-supabase.js");
const AXE = require.resolve("axe-core/axe.min.js", { paths: [ROOT] });
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  const file = p === "/vendor/supabase.js" ? MOCK : path.join(ROOT, p);
  fs.readFile(file, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { "Content-Type": { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" }[path.extname(file)] || "application/octet-stream" }); res.end(d); });
});
(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const serious = [];
  for (const scheme of ["light", "dark"]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: scheme });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route(/functions\/v1\/gps-adapter/, (r) => r.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
  // map tiles: answered locally so tests stay offline and deterministic
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") }));
  const page = await ctx.newPage();
  await page.goto(base); await page.waitForSelector(".layout");
  // seed realistic data
  await page.evaluate(async () => {
    const db = window.__db, now = Date.now();
    db.cars.push({ id: "car1", company_id: "c-1", name: "Kia Rio", plate: "B 1", daily_rate: 30, status: "rented", odometer_km: 1000, damages: [], branch_id: "b-1", qr_token: "q1", public_listing: true, depreciation_method: "straight_line", purchase_price: 15000, purchase_date: "2024-01-01", created_at: new Date().toISOString() });
    db.customers.push({ id: "cu1", company_id: "c-1", name: "Ali", phone: "70123456", created_at: new Date().toISOString() });
    db.rentals.push({ id: "r1", company_id: "c-1", car_id: "car1", customer_id: "cu1", customer_name: "Ali", contract_no: 1, status: "active", pickup_at: new Date(now - 864e5).toISOString(),
      return_due_at: new Date(now + 864e5).toISOString(), start_date: "2026-01-01", due_date: "2026-01-03", daily_rate: 30, rental_amount: 60, discount: 0, charges: [], extensions: [], paid_total: 20, deposit_held: 0, created_at: new Date().toISOString() });
    db.rental_installments = [{ id: "i1", company_id: "c-1", rental_id: "r1", seq: 1, due_date: "2026-01-01", amount: 60 }];
    db.plans.push({ id: "professional", name: "Professional", max_vehicles: 60, max_users: 15, max_branches: 5, features: ["reports"], price_monthly: 49, price_yearly: 490, currency: "USD", sort: 2, is_public: true });
    db.platform_settings = [{ id: 1, card_payments_enabled: true, bank_instructions: "IBAN", support_contact: "help" }];
    db.cars[0].gps_device_id = "dev-1"; db.vehicle_locations.push({ id: "vl1", company_id: "c-1", car_id: "car1", lat: 33.89, lng: 35.5, speed_kmh: 30, heading: 0, recorded_at: new Date().toISOString() });
    db.__staffPhone = true; db.memberships[0].phone = "+96170111222";
    db.subscription_invoices = [{ id: "inv1", company_id: "c-1", invoice_no: 1, plan_id: "professional", cycle: "monthly", amount: 49, currency: "USD", status: "open", provider: "manual", created_at: new Date().toISOString() }];
    await window.ER.reload();
  });
  const axeSrc = fs.readFileSync(AXE, "utf8");
  const routes = ["dashboard", "calendar", "rentals", "rentals/r1", "rentals/r1/payments", "customers", "customers/cu1", "vehicles", "vehicles/car1", "maintenance", "insurance",
    "finance/overview", "reports/vehicles", "notifications", "team/roles", "settings/company", "settings/rental", "settings/subscription", "finance/installments", "admin/invoices", "admin/plans", "admin/platform", "team/members", "settings/integrations", "tracking", "vehicles/car1/gps"];
  for (const lang of ["ar", "en"]) {
    if (lang === "en") { await page.click("[data-act=lang]"); await page.waitForTimeout(200); }
    for (const rt of routes) {
      await page.goto(base + "#/" + rt); await page.waitForTimeout(250);
      await page.addScriptTag({ content: axeSrc });
      const res = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations
        .map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, target: v.nodes[0] && v.nodes[0].target.join(" ") })));
      for (const v of res) { const line = `${scheme} ${lang} ${rt}: [${v.impact}] ${v.id} — ${v.help} (${v.nodes}× e.g. ${v.target})`; if (["serious", "critical"].includes(v.impact)) serious.push(line); else console.log("  minor: " + line); }
    }
  }
  // a form dialog too
  await page.goto(base + "#/rentals"); await page.click(".page-head button[data-act=newRental]"); await page.waitForSelector("#rentalForm");
  await page.addScriptTag({ content: axeSrc });
  for (const v of await page.evaluate(async () => (await window.axe.run("#modalRoot")).violations.map((x) => ({ id: x.id, impact: x.impact, help: x.help, t: x.nodes[0].target.join(" ") }))))
    if (["serious", "critical"].includes(v.impact)) serious.push(`${scheme} booking dialog: [${v.impact}] ${v.id} — ${v.help} (${v.t})`);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `a11y-${scheme}.png`) });
  await ctx.close();
  }
  await browser.close(); server.close();
  serious.forEach((s) => console.log("  ✗ " + s));
  console.log(serious.length ? `\n${serious.length} serious/critical accessibility issues` : "\nno serious or critical accessibility issues");
  process.exit(serious.length ? 1 : 0);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
