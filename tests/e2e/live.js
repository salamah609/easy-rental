// End-to-end test against the REAL Supabase project (no mock). Needs network access to the project and a
// dedicated, e-mail-confirmed test account. It creates a new company named "E2E <timestamp>" for that account.
//
//   E2E_EMAIL=test@example.com E2E_PASSWORD=... node tests/e2e/live.js
//
// Cleanup (optional, by the project owner in the SQL editor): delete from companies where name like 'E2E %';
// Status: BLOCKED in the build container (the network proxy refuses the Supabase host) — see DEVELOPMENT_PROGRESS.md.
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "../..");
const cfgText = fs.readFileSync(path.join(ROOT, "config.js"), "utf8");
const SUPABASE_URL = cfgText.match(/supabaseUrl:\s*"([^"]+)"/)[1];
const { E2E_EMAIL, E2E_PASSWORD } = process.env;

const fails = []; let checks = 0;
const ok = (c, m) => { checks++; console.log(`  ${c ? "✓" : "✗"} ${m}`); if (!c) fails.push(m); };

(async () => {
  if (!E2E_EMAIL || !E2E_PASSWORD) { console.log("SKIPPED: set E2E_EMAIL and E2E_PASSWORD (a confirmed test account)."); process.exit(2); }
  // reachability first, so a blocked network is reported clearly
  try {
    const r = await fetch(SUPABASE_URL + "/auth/v1/health", { signal: AbortSignal.timeout(8000) });
    if (r.status === 403 && !(await r.text()).includes("{")) throw new Error("proxy 403");
  } catch (e) { console.log(`BLOCKED: cannot reach ${SUPABASE_URL} (${e.message}). Allow this host in the environment's network settings.`); process.exit(3); }

  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
    const file = path.join(ROOT, p); if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { "Content-Type": { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" }[path.extname(file)] || "application/octet-stream" }); res.end(d); });
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  const q = (fn, arg) => page.evaluate(fn, arg);
  const submit = async (sel) => { await page.click(`${sel} button[type=submit]`); await page.waitForTimeout(1500); };
  try {
    await page.goto(base); await page.waitForSelector("#authForm");
    await page.fill("#authForm [name=email]", E2E_EMAIL); await page.fill("#authForm [name=password]", E2E_PASSWORD); await submit("#authForm");
    await page.waitForSelector("#createCoForm, .layout", { timeout: 15000 });
    if (await page.locator(".layout").count()) { await page.goto(base + "#/settings/account"); await page.click("button[data-act=newCompany]"); }
    const name = "E2E " + new Date().toISOString();
    await page.fill("#createCoForm [name=name]", name); await submit("#createCoForm");
    await page.waitForSelector(".layout", { timeout: 15000 });
    const cid = await q(() => window.ER.S.company.id);
    ok(await q(() => window.ER.S.branches.length === 1), "company created with main branch (server seed)");

    await page.goto(base + "#/vehicles"); await page.click(".page-head button[data-act=carForm]");
    await page.fill("#carForm [name=name]", "E2E Car"); await page.fill("#carForm [name=plate]", "E2E-" + Date.now() % 100000);
    await page.fill("#carForm [name=daily_rate]", "30"); await page.fill("#carForm [name=odometer_km]", "1000");
    const today = new Date().toISOString().slice(0, 10), nextYear = new Date(Date.now() + 360 * 864e5).toISOString().slice(0, 10);
    await page.fill("#carForm [name=ins_CP_start]", today); await page.fill("#carForm [name=ins_CP_end]", nextYear); await submit("#carForm");
    const car = await q(async (c) => (await window.ER.sb.from("cars").select("*").eq("company_id", c)).data[0], cid);
    ok(!!car, "vehicle persisted");

    const t0 = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    const t3 = new Date(Date.now() + 4 * 864e5).toISOString().slice(0, 10);
    await page.goto(base + "#/rentals"); await page.click(".page-head button[data-act=newRental]");
    await page.selectOption("#rentalForm [name=customer_id]", "__new"); await page.fill("#rentalForm [name=c_name]", "E2E Customer");
    await page.fill("#rentalForm [name=c_phone]", "70" + String(Date.now()).slice(-6));
    await page.fill("#rentalForm [name=pickup_at]", t0 + "T10:00"); await page.fill("#rentalForm [name=return_due_at]", t3 + "T10:00");
    await page.dispatchEvent("#rentalForm [name=return_due_at]", "change");
    await page.fill("#rentalForm [name=pay_amount]", "20"); await page.fill("#rentalForm [name=dep_amount]", "200"); await submit("#rentalForm");
    let r = await q(async (c) => (await window.ER.sb.from("rentals").select("*").eq("company_id", c)).data[0], cid);
    ok(r && r.status === "reserved" && Number(r.rental_amount) === 90, "reservation persisted with server-side numbering and pricing");
    ok(Number(r.paid_total) === 20 && Number(r.deposit_held) === 200, "ledger totals computed by the database");

    // server-side double-booking protection
    const conflict = await q(async (a) => (await window.ER.sb.from("rentals").insert({ company_id: a.cid, car_id: a.car, customer_name: "X", status: "reserved",
      pickup_at: a.r.pickup_at, return_due_at: a.r.return_due_at, start_date: a.r.start_date, due_date: a.r.due_date, daily_rate: 30, created_by: window.ER.S.user.id })).error, { cid, car: car.id, r });
    ok(conflict && /booked/.test(conflict.message), "database rejects an overlapping booking");

    await page.goto(base + "#/rentals/" + r.id); await page.click("button[data-act=handover]"); await page.waitForSelector("#inspForm"); await submit("#inspForm");
    await page.goto(base + "#/rentals/" + r.id); await page.click("button[data-act=returnForm]"); await page.waitForSelector("#returnForm");
    await page.fill("#returnForm [name=in_km]", "1300"); await page.dispatchEvent("#returnForm [name=in_km]", "input"); await page.fill("#returnForm [name=in_fuel]", "6");
    await submit("#returnForm");
    r = await q(async (id) => (await window.ER.sb.from("rentals").select("*").eq("id", id).single()).data, r.id);
    ok(r.status === "returned" && Math.abs(Number(r.total) - Number(r.paid_total)) < 0.01 && Number(r.deposit_held) === 0, "return settled: balance and deposit cleared");
    const carAfter = await q(async (id) => (await window.ER.sb.from("cars").select("status, odometer_km").eq("id", id).single()).data, car.id);
    ok(carAfter.status === "available" && carAfter.odometer_km === 1300, "car available with updated odometer (trigger)");
    const fs1 = await q(async (c) => (await window.ER.sb.rpc("finance_summary", { p_company: c, p_from: "2000-01-01", p_to: "2100-01-01" })).data, cid);
    ok(Number(fs1.revenue_earned) === Number(r.total), "finance summary revenue = completed rental total");
    const audit = await q(async (c) => (await window.ER.sb.from("audit_log").select("id", { count: "exact", head: true }).eq("company_id", c)).count, cid);
    ok(audit > 5, "audit log entries written");
    const notifOk = await q(async (c) => !(await window.ER.sb.rpc("refresh_notifications", { p_company: c })).error, cid);
    ok(notifOk, "notifications refresh RPC");
    const upd = await q(async (c) => (await window.ER.sb.from("companies").update({ plan: "enterprise" }).eq("id", c)).error, cid);
    ok(!!upd, "owner cannot self-upgrade the plan");
    ok(!errors.length, "no page errors " + errors.join("; "));
  } catch (e) { ok(false, "exception: " + e.message); }
  await browser.close(); server.close();
  console.log(`\n${checks - fails.length}/${checks} live checks passed`);
  process.exit(fails.length ? 1 : 0);
})();
