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
    // 1x1 PNG from the "camera" and the "gallery"
    Camera: { getPhoto: async () => ({ dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", format: "png" }),
      pickImages: async () => ({ photos: [1, 2].map(() => ({ webPath: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", format: "png" })) }) },
    LocalNotifications: { checkPermissions: async () => ({ display: window.__notifPerm || "granted" }), requestPermissions: async () => ({ display: window.__notifPerm || "granted" }),
      getPending: async () => ({ notifications: window.__pending || [] }), schedule: async (o) => { window.__scheduled = (window.__scheduled || []).concat(o.notifications); return {}; },
      cancel: async () => {}, createChannel: async () => {}, addListener: (ev, fn) => { listeners["notif:" + ev] = fn; return Promise.resolve({ remove() {} }); } },
    Keyboard: { addListener: (ev, fn) => { listeners["kb:" + ev] = fn; return Promise.resolve({ remove() {} }); } },
    BiometricAuthNative: { checkBiometry: async () => ({ isAvailable: true, deviceIsSecure: true }), internalAuthenticate: async () => { if (window.__bioFail) throw new Error("authenticationFailed"); } },
    SystemBars: { setStyle: async () => {} },
    SecureStorage: { internalGetItem: async (o) => ({ data: (window.__secure || {})[o.prefixedKey] ?? null }),
      internalSetItem: async (o) => { (window.__secure = window.__secure || {})[o.prefixedKey] = o.data; }, internalRemoveItem: async (o) => { delete (window.__secure || {})[o.prefixedKey]; } },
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

  console.log("sign-in session in secure storage");
  ok(await page.evaluate(() => window.ER.secureSession === true), "app keeps the session in Android Keystore-backed storage");
  const moved = await page.evaluate(async () => { localStorage.setItem("sb-test-auth-token", "SESSION"); const v = await window.ER._sessionStore.getItem("sb-test-auth-token");
    return { v, inSecure: (window.__secure || {}).er_session_sb_test_auth_token ?? (window.__secure || {})["er_session_sb-test-auth-token"], leftInLocal: localStorage.getItem("sb-test-auth-token") }; });
  ok(moved.v === "SESSION" && moved.inSecure === "SESSION" && moved.leftInLocal === null, "a session saved by the website version is moved out of plain storage");
  await page.evaluate(() => window.ER._sessionStore.removeItem("sb-test-auth-token"));
  ok(await page.evaluate(() => !(window.__secure || {})["er_session_sb-test-auth-token"]), "signing out removes it");

  console.log("camera, gallery and files");
  await go("customers"); await page.click("button[data-act=custForm]"); await page.waitForSelector("#custForm");
  const fileSel = "#custForm input[type=file]";
  ok(await page.locator(fileSel).count() > 0, "customer form has a document/photo field");
  await reset(); await page.locator(fileSel).first().dispatchEvent("click"); await page.waitForSelector("#pickRoot [data-pick=camera]");
  ok(await page.locator("#pickRoot [data-pick]").count() >= 3 && await page.locator("#modalRoot #custForm").count() === 1, "photo field offers Camera / Gallery / Files, the form stays open underneath");
  await page.click("#pickRoot [data-pick=camera]"); await page.waitForTimeout(300);
  let cam = await calls("Camera", "getPhoto");
  ok(cam.length === 1 && cam[0].args.source === "CAMERA" && cam[0].args.width === 1600 && cam[0].args.quality === 80, "camera opens with resizing (1600 px, quality 80)");
  ok(await page.locator(fileSel).first().evaluate((e) => e.files.length === 1 && /^photo-\d+-\w+\.png$/.test(e.files[0].name) && e.files[0].size > 0), "the photo is put into the form field like a picked file");
  await page.locator(fileSel).first().dispatchEvent("click"); await page.waitForSelector("#pickRoot [data-pick=gallery]");
  await page.click("#pickRoot [data-pick=gallery]"); await page.waitForTimeout(300);
  ok(await page.locator(fileSel).first().evaluate((e) => e.files.length === (e.multiple ? 3 : 1)), "gallery photos added (several for multi-photo fields)");
  await page.locator(fileSel).first().dispatchEvent("click"); await page.waitForSelector("#pickRoot [data-pick]");
  await back(true); await page.waitForTimeout(100);
  ok(await page.locator("#pickRoot .modal").count() === 0 && await page.locator("#modalRoot #custForm").count() === 1, "back closes only the chooser");
  await page.click("#modalRoot [data-act=close]");

  console.log("phone notifications");
  await page.evaluate(() => { const db = window.__db, iso = (h) => new Date(Date.now() + h * 3600e3).toISOString();
    db.rentals.push({ id: "r-soon", company_id: "c-1", car_id: "car-n", customer_name: "ريتا نصر", status: "reserved", contract_no: 8, pickup_at: iso(5), return_due_at: iso(50), daily_rate: 30, rental_amount: 60,
      charges: [], extensions: [], discount: 0, late_fee: 0, extra_km_charge: 0, paid_total: 0, deposit_held: 0, out_damages: [], in_damages: [], created_at: iso(-1) });
    window.__scheduled = []; localStorage.removeItem("er_notified"); });
  await page.evaluate(() => window.ER.reload()); await page.waitForTimeout(2200);
  let sch = await page.evaluate(() => window.__scheduled || []);
  const pick = sch.find((n) => n.extra && n.extra.route === "rentals/r-soon");
  ok(pick && /ريتا نصر/.test(pick.body) && Math.abs(new Date(pick.schedule.at).getTime() - (Date.now() + 4 * 3600e3)) < 120e3, "pick-up reminder scheduled one hour before (" + (pick && pick.schedule.at) + ")");
  ok(sch.some((n) => n.extra && n.extra.route === "rentals/r-n" && n.title === "Return due in one hour"), "return reminder scheduled");
  ok(!sch.some((n) => !n.schedule), "first run: existing alerts are not pushed as new");
  await page.evaluate(() => { window.__scheduled = []; window.__db.notifications.push({ id: "n-new", company_id: "c-1", type: "insurance_expiry", priority: "high",
    params: { car: "Kia Rio", kind: "CP", days: 5, end_date: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10) }, created_at: new Date().toISOString() }); });
  await page.evaluate(() => window.ER.loadNotifications()); await page.waitForTimeout(2200);
  sch = await page.evaluate(() => window.__scheduled || []);
  const now = sch.find((n) => !n.schedule);
  ok(now && /Kia Rio/.test(now.body) && !/nt_|ntype_/.test(now.title + now.body) && now.channelId === "alerts" && now.smallIcon === "ic_stat_notify", `a new alert (insurance expiring) appears as a phone notification (${now && now.title}: ${now && now.body})`);
  await page.evaluate(() => window.__listeners["notif:localNotificationActionPerformed"]({ notification: { extra: { route: "notifications" } } })); await page.waitForTimeout(300);
  ok(await page.evaluate(() => location.hash) === "#/notifications", "tapping a notification opens the right page");
  await page.evaluate(() => { window.ER.S.prefs = { muted_types: ["pickup_upcoming"] }; window.__scheduled = []; }); await page.evaluate(() => window.ER.syncPhoneNotifications()); await page.waitForTimeout(2000);
  ok(!(await page.evaluate(() => window.__scheduled || [])).some((n) => n.extra && n.extra.route === "rentals/r-soon"), "muted alert types are not sent to the phone");
  await page.evaluate(() => { window.ER.S.prefs = null; });

  console.log("app lock and settings");
  await go("settings/account");
  ok(await page.locator("input[data-change=appLock]").count() === 1 && await page.locator("input[data-change=phoneNotifications]").count() === 1, "My account shows the phone settings (app lock, notifications)");
  await page.check("input[data-change=appLock]"); await page.waitForTimeout(200);
  ok(await page.evaluate(() => localStorage.getItem("er_app_lock")) === "1", "app lock turned on after confirming the fingerprint");
  await page.evaluate(() => { window.__listeners.appStateChange({ isActive: false }); window.__bioFail = true; });
  await page.evaluate(() => { const d = Date.now; Date.now = () => d() + 120e3; window.__listeners.appStateChange({ isActive: true }); Date.now = d; }); await page.waitForTimeout(200);
  ok(await page.locator("#appLock").count() === 1, "returning after more than a minute shows the lock screen");
  ok(await page.evaluate(() => { const r = document.querySelector("#appLock").getBoundingClientRect(); return r.width >= innerWidth && r.height >= innerHeight; }), "the lock screen covers the whole app");
  await page.evaluate(() => { window.__bioFail = false; }); await page.click("#lockUnlock"); await page.waitForTimeout(200);
  ok(await page.locator("#appLock").count() === 0, "fingerprint unlocks it");
  await page.uncheck("input[data-change=appLock]"); await page.waitForTimeout(100);
  ok(await page.evaluate(() => localStorage.getItem("er_app_lock")) === null, "app lock can be turned off");
  await page.evaluate(() => { window.__notifPerm = "denied"; }); await page.uncheck("input[data-change=phoneNotifications]"); await page.click("input[data-change=phoneNotifications]"); await page.waitForTimeout(200);
  ok(!(await page.isChecked("input[data-change=phoneNotifications]")), "notifications switch stays off when Android blocks notifications");
  await page.evaluate(() => { window.__notifPerm = "granted"; });

  console.log("keyboard, status bar, double taps, offline");
  await reset(); await page.evaluate(() => { document.documentElement.dataset.theme = "light"; }); await page.waitForTimeout(100);
  ok((await calls("SystemBars", "setStyle")).some((c) => c.args.style === "LIGHT"), "light theme: dark status-bar icons");
  await reset(); await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; }); await page.waitForTimeout(100);
  ok((await calls("SystemBars", "setStyle")).some((c) => c.args.style === "DARK"), "dark theme: light status-bar icons");
  await page.evaluate(() => { delete document.documentElement.dataset.theme; });
  ok(await page.evaluate(() => typeof window.__listeners["kb:keyboardDidShow"] === "function"), "keyboard handled (field kept visible)");
  const taps = await page.evaluate(async () => { let n = 0; window.ER.actions.__slow = () => new Promise((r) => { n++; setTimeout(r, 300); });
    const b = document.createElement("button"); b.dataset.act = "__slow"; document.body.appendChild(b); b.click(); b.click(); b.click(); await new Promise((r) => setTimeout(r, 400)); b.click(); await new Promise((r) => setTimeout(r, 350)); b.remove(); return n; });
  ok(taps === 2, `repeated taps while an action runs are ignored (${taps} runs for 4 taps)`);
  await ctx.setOffline(true); await page.evaluate(() => window.dispatchEvent(new Event("offline"))); await page.waitForTimeout(100);
  ok(/No internet connection/.test(await page.locator("#netBanner").innerText().catch(() => "")), "offline banner shown");
  await ctx.setOffline(false); await page.evaluate(() => window.dispatchEvent(new Event("online"))); await page.waitForTimeout(300);
  ok(await page.locator("#netBanner").count() === 0, "banner gone when the connection is back");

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
