// Bilingual (Arabic / English) interface test against the in-memory Supabase mock.
// Covers: language switching and persistence per user, RTL/LTR layout, untranslated text on every screen and dialog,
// translated validation and server errors, document languages (receipt, inspection report, invoice, CSV export),
// the public booking portal, responsive layouts in both languages, and that switching never changes stored data.
// Run: node tests/e2e/i18n.js
const http = require("http"), fs = require("fs"), path = require("path"), vm = require("vm");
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

// the dictionary, to recognise English interface text left in the Arabic interface
const ctxI = { window: {} }; vm.createContext(ctxI); vm.runInContext(fs.readFileSync(path.join(ROOT, "i18n.js"), "utf8"), ctxI);
const { en: EN, ar: AR } = ctxI.window.I18N;
const EN_ONLY = new Set(Object.keys(EN).filter((k) => EN[k] !== AR[k] && /[a-z]{3}/i.test(EN[k])).map((k) => EN[k].trim()));
const ARABIC = /[؀-ۿ]/;

const ROUTES = ["dashboard", "calendar?view=month", "rentals", "bookings", "customers", "vehicles", "maintenance/due", "maintenance/records", "insurance",
  "finance/overview", "finance/payments", "finance/expenses", "finance/outstanding", "finance/deposits", "finance/installments", "finance/credits",
  "reports/vehicles", "reports/utilization", "reports/customers", "notifications", "team/members", "team/roles", "team/audit", "branches", "tracking",
  ...["company", "regional", "rental", "reminders", "contracts", "messages", "booking", "integrations", "subscription", "account"].map((s) => "settings/" + s),
  "admin", "admin/invoices", "admin/plans", "admin/platform", "rentals/r-i18n", "rentals/r-i18n/payments", "rentals/r-i18n/inspection", "rentals/r-i18n/contract", "vehicles/car-i18n"];

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|tile\.openstreetmap\.org/, (r) => r.abort());
  await ctx.route(/functions\/v1\/gps-adapter/, (r) => r.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
  const page = await ctx.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text()); });
  page.on("dialog", (d) => d.dismiss());
  const go = async (hash) => {
    await page.goto(base + "#/" + hash);
    await page.waitForFunction((h) => location.hash === "#/" + h && window.ER && window.ER._lastRoute === location.hash, hash, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(200);
  };
  const html = () => page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir }));
  const meta = () => page.evaluate(() => JSON.parse(localStorage.getItem("mock_user_meta") || "{}"));
  const seed = () => page.evaluate(() => {
    const db = window.__db; if (db.cars.some((c) => c.id === "car-i18n")) return;
    const now = Date.now(), iso = (h) => new Date(now + h * 3600e3).toISOString();
    db.cars.push({ id: "car-i18n", company_id: "c-1", name: "Toyota Yaris", plate: "M 778899", status: "rented", daily_rate: 40, odometer_km: 52000, fuel_level: 6, damages: [], qr_token: "q1", public_listing: true, depreciation_method: "straight_line", created_at: iso(-900) });
    db.customers.push({ id: "cu-i18n", company_id: "c-1", name: "جورج خوري", phone: "+961 70 123 456", blacklisted: false, created_at: iso(-800) });
    db.rentals.push({ id: "r-i18n", company_id: "c-1", car_id: "car-i18n", customer_id: "cu-i18n", customer_name: "جورج خوري", customer_phone: "+961 70 123 456", status: "active", contract_no: 501,
      contract_language: "en", pickup_at: iso(-48), return_due_at: iso(48), start_date: iso(-48).slice(0, 10), due_date: iso(48).slice(0, 10), daily_rate: 40, rental_amount: 160, deposit: 200, out_km: 52000, out_fuel: 6,
      charges: [], extensions: [], discount: 0, late_fee: 0, extra_km_charge: 0, paid_total: 100, deposit_held: 200, out_damages: [], in_damages: [], created_by: "u-owner", created_at: iso(-50) });
    db.payments.push({ id: "p-i18n", company_id: "c-1", rental_id: "r-i18n", kind: "payment", method: "cash", currency: "USD", amount: 100, amount_base: 100, exchange_rate: 1, receipt_no: 77, paid_at: iso(-0.05), created_by: "u-owner", created_at: iso(-0.05) });
    db.inspections.push({ id: "in-i18n", company_id: "c-1", rental_id: "r-i18n", car_id: "car-i18n", kind: "pickup", performed_at: iso(-48), odometer_km: 52000, fuel_level: 6, damages: [{ zone: "front_bumper", type: "scratch", note: "خدش صغير" }],
      accessories: { spare_tire: true }, photos: [], employee_name: "Owner", exterior_condition: "good", interior_condition: "good" });
    db.platform_settings = db.platform_settings || [{ id: 1, card_payments_enabled: false, bank_instructions: "IBAN LB00 TEST", support_contact: "billing@test.local" }];
    db.subscription_invoices = db.subscription_invoices || [];
    db.subscription_invoices.push({ id: "inv-i18n", company_id: "c-1", invoice_no: 12, plan_id: "trial", cycle: "monthly", amount: 49, currency: "USD", status: "open", created_at: iso(-10) });
    window.ER.invalidate(); return window.ER.reload();
  });
  // text the user sees (text nodes + accessible labels), skipping user-entered values (form fields) and text marked with its own language
  const visibleText = () => page.evaluate(() => {
    const out = []; const skip = (el) => !el || el.closest("script,style,textarea,input,[lang]:not(html)") || !el.checkVisibility();
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const v = n.nodeValue.trim(); if (v && !skip(n.parentElement)) out.push(v); }
    for (const el of document.querySelectorAll("[placeholder],[title],[aria-label]")) if (!el.closest("[lang]:not(html)") && el.checkVisibility()) for (const a of ["placeholder", "title", "aria-label"]) { const v = el.getAttribute(a); if (v) out.push(v); }
    return out;
  });
  const SEEDED_EN = new Set(["Main", "Owner", "Jounieh", "Test Rentals"]); // English data entered by users in the test company (branch, display name)
  const USER_DATA = /جورج خوري|خدش صغير|مرحبا|ادفع|كم$/; // Arabic data entered by users (customer, damage note, templates)
  const leaks = async (lang, where) => {
    const txt = await visibleText();
    if (lang === "en") { const bad = txt.filter((x) => ARABIC.test(x) && !USER_DATA.test(x)); ok(!bad.length, `en ${where}: Arabic text in the English interface: ${JSON.stringify(bad.slice(0, 3))}`); }
    else { const bad = txt.filter((x) => EN_ONLY.has(x) && !SEEDED_EN.has(x)); ok(!bad.length, `ar ${where}: English interface text in the Arabic interface: ${JSON.stringify(bad.slice(0, 3))}`); }
    const raw = txt.filter((x) => /\b(nav|st|pm|pk|exp|role|tbl|perm|nt|ntype|cond|doc|acc|zone|dmg|plan|waVar|bk|val|err|lang)_[a-zA-Z_]+\b/.test(x) && !/^[a-z_]+$/.test(x));
    ok(!raw.length, `${lang} ${where}: untranslated keys ${JSON.stringify(raw.slice(0, 3))}`);
  };

  // ---------------------------------------------------------------- first sign-in: company default language, saved to the account
  console.log("language preference");
  await page.goto(base); await page.waitForSelector(".layout", { timeout: 8000 });
  ok((await html()).lang === "ar" && (await html()).dir === "rtl", "first visit: company default Arabic, right-to-left");
  ok((await meta()).lang === "ar", "first sign-in saves the language on the user's account");
  const side = async () => page.evaluate(() => { const r = document.querySelector(".sidebar").getBoundingClientRect(); return r.left + r.width / 2 > innerWidth / 2 ? "right" : "left"; });
  ok(await side() === "right", "Arabic: navigation on the right");
  const chip = page.locator(".topbar [data-act=lang]");
  ok((await chip.getAttribute("aria-label")) === "Switch to English" && (await chip.getAttribute("lang")) === "en", "switch is labelled in the target language (screen readers)");

  // switch in the header
  await chip.click(); await page.waitForTimeout(250);
  ok((await html()).lang === "en" && (await html()).dir === "ltr", "header switch: English, left-to-right");
  ok(await side() === "left", "English: navigation on the left");
  ok((await meta()).lang === "en", "choice saved to the account");
  ok(await page.evaluate(() => document.activeElement && document.activeElement.dataset.act === "lang"), "keyboard focus stays on the switch");
  ok((await page.title()) === "Easy Rental", "browser title in English");
  await page.reload(); await page.waitForSelector(".layout");
  ok((await html()).lang === "en", "persists after reload");
  // the account preference follows the user even if this device last showed Arabic
  await page.evaluate(() => localStorage.setItem("er_lang", "ar")); await page.reload(); await page.waitForSelector(".layout");
  ok((await html()).lang === "en", "account preference wins over another device setting");

  // settings → my account
  await go("settings/account");
  await page.selectOption("#uiLang", "ar"); await page.waitForTimeout(300);
  ok((await html()).lang === "ar" && (await meta()).lang === "ar", "Settings → My account: language changed and saved");
  ok((await page.title()) === "إيزي رنتال", "browser title in Arabic");

  // sign-in screen: choice made before signing in is applied and saved after signing in
  await page.click(".side-foot [data-act=logout]"); await page.waitForSelector("#authForm");
  ok((await html()).lang === "ar", "sign-in screen in the last language");
  await page.click("#authForm >> xpath=ancestor::*[contains(@class,'auth-card')]//button[@data-act='lang']").catch(() => page.click("[data-act=lang]"));
  await page.waitForTimeout(150);
  ok((await html()).dir === "ltr" && /Sign in/.test(await page.locator("h1").innerText()), "sign-in screen switched to English");
  await page.fill("#authForm [name=email]", "owner@test.local"); await page.fill("#authForm [name=password]", "password123");
  await page.click("#authForm button[type=submit]"); await page.waitForSelector(".layout", { timeout: 8000 }); await page.waitForTimeout(300);
  ok((await html()).lang === "en" && (await meta()).lang === "en", "language chosen on the sign-in screen is kept and saved after sign-in");
  // saving the preference fails (network drops during sign-in): the user still gets in, in the chosen language
  await page.click(".side-foot [data-act=logout]"); await page.waitForSelector("#authForm");
  await page.evaluate(() => { window.ER.sb.auth.updateUser = async () => { throw new TypeError("Failed to fetch"); }; });
  await page.click("[data-act=lang]"); await page.waitForTimeout(150);
  await page.fill("#authForm [name=email]", "owner@test.local"); await page.fill("#authForm [name=password]", "password123");
  await page.click("#authForm button[type=submit]");
  ok(await page.waitForSelector(".layout", { timeout: 8000 }).then(() => true).catch(() => false), "network failure while saving the language does not block sign-in");
  ok((await html()).lang === "ar", "chosen language applied even though it could not be saved");
  await page.reload(); await page.waitForSelector(".layout"); // restores the mock (preference on the account is still English)
  ok((await html()).lang === "en", "account preference unchanged after the failed save");

  // ---------------------------------------------------------------- every screen in both languages
  await seed(); await page.waitForTimeout(300);
  const before = JSON.stringify(await page.evaluate(() => ({ r: window.__db.rentals, p: window.__db.payments, c: window.__db.customers, v: window.__db.cars })));
  for (const lang of ["en", "ar"]) {
    console.log("screens: " + lang);
    if ((await html()).lang !== lang) { await page.click(".topbar [data-act=lang]"); await page.waitForTimeout(250); }
    for (const rt of ROUTES) { await go(rt); await leaks(lang, rt); }
    // dialogs
    for (const [rt, sel, label] of [["vehicles", "button[data-act=carForm]", "vehicle form"], ["rentals", "button[data-act=newRental]", "booking form"], ["customers", "button[data-act=custForm]", "customer form"],
      ["finance/expenses", "button[data-act=expForm]", "expense form"], ["rentals/r-i18n", "button[data-act=returnForm]", "return form"], ["rentals/r-i18n", "button[data-act=extendForm]", "extension form"],
      ["rentals/r-i18n/payments", ".tab-body button[data-act=payForm]", "payment form"], ["team/members", "button[data-act=inviteForm]", "invite form"]]) {
      await go(rt); const b = page.locator(sel).first();
      if (!(await b.count())) { ok(false, `${lang}: ${label} button not found (${sel})`); continue; }
      await b.click(); await page.waitForSelector("#modalRoot .modal", { timeout: 5000 }).catch(() => {});
      await leaks(lang, label);
      ok((await page.locator("#modalRoot .sheet").evaluate((e) => getComputedStyle(e).direction).catch(() => "")) === (lang === "ar" ? "rtl" : "ltr"), `${lang} ${label}: dialog direction`);
      await page.keyboard.press("Escape"); await page.click("#modalRoot [data-act=close]").catch(() => {});
    }
  }
  const after = JSON.stringify(await page.evaluate(() => ({ r: window.__db.rentals, p: window.__db.payments, c: window.__db.customers, v: window.__db.cars })));
  ok(before === after, "switching languages never changes stored records (names, vehicles, bookings, payments)");

  // ---------------------------------------------------------------- validation and server errors in the interface language
  console.log("validation and errors");
  for (const lang of ["ar", "en"]) {
    if ((await html()).lang !== lang) { await page.click(".topbar [data-act=lang]"); await page.waitForTimeout(250); }
    await go("vehicles"); await page.click("button[data-act=carForm]"); await page.waitForSelector("#carForm");
    await page.click("#carForm button[type=submit]"); await page.waitForTimeout(100);
    const msg = await page.locator("#carForm [name=name]").evaluate((e) => e.validationMessage);
    ok(msg === (lang === "ar" ? AR.valMissing : EN.valMissing), `${lang}: required-field message in the interface language (${msg})`);
    await page.fill("#carForm [name=name]", "X"); await page.dispatchEvent("#carForm [name=name]", "input");
    ok(await page.locator("#carForm [name=name]").evaluate((e) => e.validity.valid), `${lang}: message cleared once the field is filled`);
    await page.click("#modalRoot [data-act=close]");
    const errs = await page.evaluate(() => [
      window.ER.errMsg({ message: "payments cannot be modified; void and re-enter instead", code: "42501" }),
      window.ER.errMsg({ message: "subscription inactive", code: "42501" }),
      window.ER.errMsg({ message: "Invalid login credentials", status: 400 }),
      window.ER.errMsg({ message: "some new server message", code: "P0001" }),
      window.ER.errMsg(new Error("plain client message"))]);
    const D = lang === "ar" ? AR : EN;
    ok(errs[0] === D.errPaymentImmutable && errs[1] === D.errInactive && errs[2] === D.errLogin, `${lang}: server errors translated (${errs.slice(0, 3).join(" | ")})`);
    ok(lang === "ar" ? errs[3] === AR.error : errs[3] === "some new server message", `${lang}: unknown server message never shown in English to Arabic users`);
    ok(errs[4] === "plain client message", `${lang}: app messages unchanged`);
    // formatting: Latin digits and 1,234.50 separators in both languages; month names follow the language
    const f = await page.evaluate(() => [window.ER.fmtNum(1234567.5), window.ER.moneyText(895000, "LBP"), window.ER.monthLabel("2026-11")]);
    ok(f[0] === "1,234,567.5" && f[1] === "LBP 895,000", `${lang}: numbers and LBP amounts (${f[0]}, ${f[1]})`);
    ok(lang === "ar" ? f[2] === "تشرين الثاني 2026" : f[2] === "November 2026", `${lang}: month label (${f[2]})`);
  }

  // ---------------------------------------------------------------- documents in their own language (interface stays as it is)
  console.log("documents");
  if ((await html()).lang !== "ar") { await page.click(".topbar [data-act=lang]"); await page.waitForTimeout(250); }
  await page.evaluate(() => { window.__pdfModels = []; window.__pdfHtml = []; window.__csv = [];
    window.ER.textPdf = async (m) => { window.__pdfModels.push(m); }; window.ER.pdf = async (h) => { window.__pdfHtml.push(h); };
    window.ER.csv = (name, cols, rows) => { window.__csv.push({ name, labels: cols.map((c) => c.label), cells: rows.map((r) => cols.map((c) => String(c.csv ? c.csv(r) : c.render ? c.render(r) : r[c.key] ?? ""))) }); }; });
  await go("rentals/r-i18n/payments"); await page.click("button[data-act=receipt]"); await page.waitForSelector("#receiptDoc");
  let doc = await page.locator("#receiptDoc").evaluate((e) => ({ lang: e.lang, dir: e.dir, text: e.innerText }));
  ok(doc.lang === "en" && doc.dir === "ltr" && /Receipt/.test(doc.text) && doc.text.includes("جورج خوري"), "receipt defaults to the contract language (English) with the customer name as entered");
  ok((await html()).lang === "ar" && /إيصال|الإيصال/.test(await page.locator("#sheetTitle").innerText()), "the interface around it stays Arabic");
  await page.click(".doc-lang [data-lang=ar]"); await page.waitForSelector("#receiptDoc[lang=ar]");
  doc = await page.locator("#receiptDoc").evaluate((e) => ({ dir: e.dir, text: e.innerText }));
  ok(doc.dir === "rtl" && !/Receipt/.test(doc.text), "receipt switched to Arabic");
  await page.click("button[data-act=receiptPdf]"); await page.waitForTimeout(200);
  await page.click("#modalRoot [data-act=close]");
  await go("rentals/r-i18n/payments"); await page.click("button[data-act=receipt]"); await page.waitForSelector("#receiptDoc");
  await page.click("button[data-act=receiptPdf]"); await page.waitForTimeout(200);
  const models = await page.evaluate(() => window.__pdfModels.map((m) => ({ lang: m.lang, title: m.title })));
  ok(models.length === 2 && models[0].lang === "ar" && models[1].lang === "en" && /^Receipt #77/.test(models[1].title), `receipt PDF in the chosen language (${JSON.stringify(models)})`);
  await page.click("#modalRoot [data-act=close]");
  // inspection report
  await go("rentals/r-i18n/inspection");
  ok((await page.inputValue("#inspLang")) === "en", "inspection report language defaults to the contract language");
  await page.selectOption("#inspLang", "ar"); await page.click("button[data-act=inspPdf]"); await page.waitForTimeout(300);
  const ih = await page.evaluate(() => window.__pdfHtml[0] || "");
  ok(/lang="ar"/.test(ih) && /dir="rtl"/.test(ih) && /خدش صغير/.test(ih), "inspection report in Arabic, damage note as entered");
  // subscription invoice preview
  await page.evaluate(() => window.ER.actions.printInvoice({ dataset: { id: "inv-i18n", lang: "en" } })); await page.waitForSelector("#invDoc");
  ok((await page.locator("#invDoc").getAttribute("lang")) === "en" && /Invoice/.test(await page.locator("#invDoc").innerText()) && /Free Trial/.test(await page.locator("#invDoc").innerText()), "subscription invoice in English with the plan name translated");
  await page.click(".doc-lang [data-lang=ar]"); await page.waitForSelector("#invDoc[lang=ar]");
  ok(/الفترة التجريبية المجانية/.test(await page.locator("#invDoc").innerText()), "subscription invoice in Arabic");
  await page.click("#modalRoot [data-act=close]");
  // CSV export in English while the interface is Arabic
  await go("finance/payments");
  await page.click("details.csv-menu > summary"); await page.click("details.csv-menu [data-lang=en]"); await page.waitForTimeout(200);
  const csv = await page.evaluate(() => window.__csv[0]);
  ok(csv && csv.labels.some((l) => /Amount|Receipt/.test(l)) && !csv.labels.some((l) => ARABIC.test(l)), `CSV headings in English (${csv && csv.labels.join("|")})`);
  ok((await html()).lang === "ar" && ARABIC.test(await page.locator("table.tbl thead").innerText()), "table on screen stays Arabic after an English export");
  await page.click("details.csv-menu > summary"); await page.click("details.csv-menu [data-lang=ar]"); await page.waitForTimeout(200);
  const csvAr = await page.evaluate(() => window.__csv[1]);
  ok(csvAr && csvAr.labels.length && csvAr.labels.every((l) => ARABIC.test(l)), `CSV headings in Arabic (${csvAr && csvAr.labels.join("|")})`);
  ok(csv && csvAr && JSON.stringify(csv.cells.map((r) => r.filter((x) => x.includes("77")))) === JSON.stringify(csvAr.cells.map((r) => r.filter((x) => x.includes("77")))), "CSV data values (receipt numbers) identical in both languages");

  // ---------------------------------------------------------------- responsive in both languages
  console.log("responsive");
  for (const [w, h] of [[390, 844], [820, 1180]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const lang of ["en", "ar"]) {
      if ((await html()).lang !== lang) { await page.click("[data-act=lang]"); await page.waitForTimeout(250); }
      for (const rt of ["dashboard", "rentals/r-i18n", "rentals/r-i18n/payments", "finance/payments", "settings/account", "settings/integrations", "admin/plans"]) {
        await go(rt);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        ok(over <= 1, `${w}px ${lang} ${rt}: no horizontal scroll (${over}px)`);
      }
      await go("finance/payments"); await page.click("details.csv-menu > summary");
      const r = await page.locator("details.csv-menu .menu-pop").boundingBox();
      ok(r && r.x >= 0 && r.x + r.width <= w + 1, `${w}px ${lang}: export menu inside the screen`);
      await page.keyboard.press("Escape");
    }
  }
  await page.setViewportSize({ width: 1366, height: 900 });

  // ---------------------------------------------------------------- public booking portal
  console.log("booking portal");
  const bp = await ctx.newPage(); const berr = []; bp.on("pageerror", (e) => berr.push(e.message));
  await bp.goto(base + "book.html?c=test-co"); await bp.waitForSelector("#searchForm");
  ok(await bp.evaluate(() => document.documentElement.lang === "ar" && document.documentElement.dir === "rtl"), "portal: company default language (Arabic)");
  ok((await bp.locator("h2").first().innerText()) === AR.bk_title, "portal: texts from the shared dictionary");
  await bp.click("#lang"); await bp.waitForTimeout(100);
  ok(await bp.evaluate(() => document.documentElement.dir === "ltr") && (await bp.locator("h2").first().innerText()) === EN.bk_title, "portal: switched to English");
  await bp.reload(); await bp.waitForSelector("#searchForm");
  ok((await bp.locator("h2").first().innerText()) === EN.bk_title, "portal: visitor's choice remembered");
  await bp.goto(base + "book.html?c=test-co&lang=ar"); await bp.waitForSelector("#searchForm");
  ok((await bp.locator("h2").first().innerText()) === AR.bk_title, "portal: ?lang= link wins");
  await bp.click("#searchForm button[type=submit]"); await bp.waitForTimeout(300);
  await bp.click(".bk-car button").catch(() => {}); await bp.waitForSelector("#reqForm").catch(() => {});
  if (await bp.locator("#reqForm").count()) {
    await bp.click("#reqForm button[type=submit]");
    ok((await bp.locator("#reqForm [name=name]").evaluate((e) => e.validationMessage)) === AR.valMissing, "portal: validation message in Arabic");
  }
  ok(!berr.length, "portal errors: " + berr.join("; "));

  ok(!errors.length, "JS errors: " + errors.slice(0, 5).join(" | "));
  await browser.close(); server.close();
  console.log(`\n${checks - fails.length}/${checks} checks passed`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
