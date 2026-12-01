// Android app adapters (js/native.js), tested in Chromium with a stand-in for the Capacitor bridge that records every
// plugin call: file saving + share sheet, printing, external links, WhatsApp, back button, links shared from the app,
// e-mail sign-in links, no service worker. Run: node tests/e2e/native.js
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
const WEB = "https://salamah609.github.io/easy-rental/";

// stand-in for the native bridge: window.Capacitor with recording plugins
const BRIDGE = () => {
  const calls = (window.__native = []); const listeners = (window.__listeners = {});
  const impl = {
    Filesystem: { writeFile: async (o) => ({ uri: "file:///data/user/0/com.salamah.easyrental/cache/" + o.path }) },
    Share: { share: async () => ({}) },
    Browser: { open: async () => {} },
    WebPrint: { print: async () => {} },
    App: { addListener: (ev, fn) => { listeners[ev] = fn; return Promise.resolve({ remove() {} }); }, minimizeApp: async () => {} },
  };
  window.Capacitor = {
    isNativePlatform: () => true, getPlatform: () => "android",
    registerPlugin: (name) => new Proxy({}, { get: (_, m) => (...args) => { calls.push({ plugin: name, method: m, args: JSON.parse(JSON.stringify(args[0] ?? null)) });
      const f = impl[name] && impl[name][m]; return f ? f(...args) : Promise.resolve(); } }),
  };
  window.__swRegistered = false;
  if (navigator.serviceWorker) navigator.serviceWorker.register = async () => { window.__swRegistered = true; };
};

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  // phone-sized, like the Galaxy S26 Ultra in portrait (CSS pixels)
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|tile\.openstreetmap\.org/, (r) => r.abort());
  await ctx.route(/functions\/v1\/gps-adapter/, (r) => r.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
  const page = await ctx.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(BRIDGE);
  await page.addInitScript(() => localStorage.setItem("er_lang", "en"));
  const calls = (plugin, method) => page.evaluate(([p, m]) => window.__native.filter((c) => c.plugin === p && (!m || c.method === m)), [plugin, method]);
  const reset = () => page.evaluate(() => { window.__native.length = 0; });
  const go = async (hash) => { await page.evaluate((h) => { location.hash = "#/" + h; }, hash); await page.waitForFunction((h) => window.ER._lastRoute === "#/" + h, hash, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(150); };

  console.log("app start");
  await page.goto(base); await page.waitForSelector(".layout", { timeout: 8000 });
  ok(await page.evaluate(() => window.ER.isNative() && document.documentElement.classList.contains("native-app")), "runs in app mode");
  ok(await page.evaluate(() => !window.__swRegistered), "no website offline cache (service worker) inside the app");
  ok(await page.evaluate(() => window.ER.appUrl()) === WEB, "links leaving the device use the website address");
  ok((await page.evaluate(() => Object.keys(window.__listeners))).includes("backButton"), "Android back button handled");

  console.log("links shared from the app");
  await go("settings/booking");
  ok((await page.locator("main").innerText()).includes(WEB + "book.html?c=test-co"), "online booking link points to the website");
  await reset(); await page.click(`main a[href="${WEB}book.html?c=test-co"]`); await page.waitForTimeout(150);
  ok((await calls("Browser", "open")).some((c) => c.args.url === WEB + "book.html?c=test-co"), "link that opens a new tab on the website opens the in-app browser");
  ok(await page.evaluate(() => location.hash) === "#/settings/booking", "the app itself does not navigate away");

  console.log("files: CSV, QR code, PDF");
  await page.evaluate(() => { const db = window.__db, iso = (h) => new Date(Date.now() + h * 3600e3).toISOString();
    db.cars.push({ id: "car-n", company_id: "c-1", name: "Kia Rio", plate: "B 77", status: "available", daily_rate: 30, damages: [], qr_token: "qn", created_at: iso(-10) });
    db.rentals.push({ id: "r-n", company_id: "c-1", car_id: "car-n", customer_name: "جورج خوري", customer_phone: "+96170123456", status: "active", contract_no: 7, contract_language: "en",
      pickup_at: iso(-24), return_due_at: iso(24), daily_rate: 30, rental_amount: 60, charges: [], extensions: [], discount: 0, late_fee: 0, extra_km_charge: 0, paid_total: 30, deposit_held: 0, out_damages: [], in_damages: [], created_at: iso(-24) });
    db.payments.push({ id: "p-n", company_id: "c-1", rental_id: "r-n", kind: "payment", method: "cash", currency: "USD", amount: 30, amount_base: 30, exchange_rate: 1, receipt_no: 12, paid_at: iso(-0.05), created_by: "u-owner", created_at: iso(-0.05) });
    window.ER.invalidate(); return window.ER.reload(); });
  await go("finance/payments"); await reset();
  await page.click("details.csv-menu > summary"); await page.click("details.csv-menu [data-lang=en]"); await page.waitForTimeout(300);
  let w = await calls("Filesystem", "writeFile"), s = await calls("Share", "share");
  const csvText = w[0] ? Buffer.from(w[0].args.data, "base64").toString("utf8") : "";
  ok(w.length === 1 && /^payments-\d{4}-\d{2}-\d{2}\.csv$/.test(w[0].args.path) && w[0].args.directory === "CACHE", `CSV saved to the app cache (${w[0] && w[0].args.path})`);
  ok(/Receipt/.test(csvText) && csvText.includes("12"), "CSV content intact (headings and data)");
  ok(s.length === 1 && s[0].args.files[0].endsWith(w[0].args.path), "share sheet opened with the file (save to Files, Drive, WhatsApp…)");
  await go("vehicles/car-n"); await reset();
  await page.click("button[data-act=carQr]"); await page.waitForSelector("button[data-act=qrDownload]");
  ok((await page.locator("#qrPrint").innerHTML()).length > 100, "QR code shown");
  await page.click("button[data-act=qrDownload]"); await page.waitForTimeout(200);
  w = await calls("Filesystem", "writeFile");
  ok(w.length === 1 && w[0].args.path === "qr-B_77.svg" && Buffer.from(w[0].args.data, "base64").toString().startsWith("<svg"), "QR code saved as an SVG file");
  await reset(); await page.click("button[data-act=qrPrint]"); await page.waitForTimeout(150);
  ok((await calls("WebPrint", "print")).length === 1 && await page.locator("#printArea svg").count() === 1, "QR print uses the Android print dialog with the QR in the print area");
  await page.click("#modalRoot [data-act=close]");
  await go("rentals/r-n/payments"); await reset();
  await page.click("button[data-act=receipt]"); await page.waitForSelector("#receiptDoc");
  await page.click("button[data-act=printEl]"); await page.waitForTimeout(150);
  ok((await calls("WebPrint", "print")).length === 1 && /Receipt/.test(await page.locator("#printArea").innerText()), "receipt printing goes to the Android print dialog");
  await reset(); await page.click("button[data-act=receiptPdf]");
  await page.waitForFunction(() => window.__native.some((c) => c.plugin === "Share"), null, { timeout: 30000 }).catch(() => {});
  w = await calls("Filesystem", "writeFile");
  ok(w.length === 1 && w[0].args.path === "receipt-12.pdf" && Buffer.from(w[0].args.data, "base64").toString("latin1").startsWith("%PDF"), "receipt PDF generated in the app and shared");
  await page.click("#modalRoot [data-act=close]").catch(() => {});

  console.log("WhatsApp and documents");
  await reset();
  await page.evaluate(() => window.ER.whatsapp("+961 70 123 456", "مرحبا Test"));
  let b = await calls("Browser", "open");
  ok(b.length === 1 && b[0].args.url.startsWith("https://wa.me/96170123456?text=") && decodeURIComponent(b[0].args.url.split("text=")[1]) === "مرحبا Test", "WhatsApp message opens WhatsApp with the Arabic text intact");
  await reset(); await page.evaluate(() => window.ER.openDoc("c-1/rentals/r-n/contract.pdf", "contracts"));
  b = await calls("Browser", "open");
  ok(b.length === 1 && b[0].args.url === "about:blank", "stored document opens in the in-app browser (signed link)");

  console.log("back button");
  const back = (canGoBack) => page.evaluate((c) => window.__listeners.backButton({ canGoBack: c }), canGoBack);
  await go("customers"); await page.click("button[data-act=custForm]"); await page.waitForSelector("#modalRoot .modal");
  await back(true); await page.waitForTimeout(100);
  ok(await page.locator("#modalRoot .modal").count() === 0 && await page.evaluate(() => location.hash) === "#/customers", "back closes the open dialog, stays on the page");
  await page.evaluate(() => { window.ER.confirm({ title: "?" }).then((v) => { window.__cf = v; }); }); await page.waitForSelector("#confirmRoot .confirm");
  await back(true); await page.waitForTimeout(100);
  ok(await page.evaluate(() => window.__cf === false) && await page.locator("#confirmRoot .confirm").count() === 0, "back answers 'cancel' to a confirmation");
  await go("vehicles"); await back(true); await page.waitForTimeout(300);
  ok(await page.evaluate(() => location.hash) === "#/customers", "back returns to the previous page");
  await go("dashboard"); await reset(); await back(true); await page.waitForTimeout(100);
  ok((await calls("App", "minimizeApp")).length === 1, "back on the dashboard minimises the app (does not close it)");

  console.log("e-mail links");
  await page.evaluate(() => { window.__auth = []; const a = window.ER.sb.auth;
    const orig = a.resetPasswordForEmail; a.resetPasswordForEmail = async (email, o) => { window.__auth.push(o); return orig(email, o); }; });
  await page.click(".side-foot [data-act=logout]").catch(() => page.evaluate(() => window.ER.actions.logout()));
  await page.waitForSelector("#authForm");
  await page.click("[data-act=authMode][data-m=reset]"); await page.fill("#authForm [name=email]", "owner@test.local");
  await page.click("#authForm button[type=submit]"); await page.waitForTimeout(300);
  ok((await page.evaluate(() => window.__auth))[0]?.redirectTo === WEB, "password-reset e-mail link opens the website, not the phone's local address");

  console.log("phone layout in the app");
  await page.fill("#authForm [name=email]", "owner@test.local").catch(() => {});
  ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, "sign-in screen fits the phone width");

  ok(!errors.length, "JS errors: " + errors.slice(0, 5).join(" | "));
  await browser.close(); server.close();
  console.log(`\n${checks - fails.length}/${checks} checks passed`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
