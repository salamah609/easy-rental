// Every translation key used by the app exists in both languages.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), path = require("path"), vm = require("vm");
const ctx = { window: {} }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../../i18n.js"), "utf8"), ctx);
const { en, ar } = ctx.window.I18N;
const src = fs.readdirSync(path.join(__dirname, "../../js")).filter((f) => f !== "book.js").map((f) => fs.readFileSync(path.join(__dirname, "../../js", f), "utf8")).join("\n");
const dynamic = {
  st_: ["available", "reserved", "rented", "maintenance", "out_of_service", "sold", "active", "returned", "cancelled", "overdue", "new", "accepted", "rejected"],
  role_: ["owner", "manager", "accountant", "receptionist", "maintenance", "staff"],
  nav_: ["dashboard", "calendar", "rentals", "bookings", "customers", "vehicles", "maintenance", "insurance", "finance", "reports", "notifications", "team", "branches", "settings", "admin"],
  pm_: ["cash", "bank", "card", "cheque", "other", "unpaid"], pmode_: ["hourly", "daily", "weekly", "monthly", "custom"],
  pk_: ["payment", "refund", "deposit_in", "deposit_out", "deposit_applied"], pkHint_: ["payment", "refund", "deposit_in", "deposit_out", "deposit_applied"],
  exp_: ["maintenance", "insurance", "registration", "cleaning", "salary", "fuel", "rent", "utilities", "marketing", "vehicle_purchase", "tax", "fines", "other"],
  tr_: ["automatic", "manual", "cvt", "other"], fuel_: ["gasoline", "diesel", "hybrid", "electric", "lpg", "other"], dep_: ["straight_line", "declining_balance", "none"],
  cond_: ["excellent", "good", "fair", "poor"], insp_: ["pickup", "return"], ins: ["CP", "MO", "FC"], insShort: ["CP", "MO", "FC"], ms_: ["ok", "due", "overdue"],
  doc_: ["photo", "registration", "id_card", "passport", "license", "invoice", "policy", "contract", "receipt", "other"], pr_: ["low", "normal", "high", "critical"],
  cal_: ["day", "week", "month"], dow: ["0", "1", "2", "3", "4", "5", "6"], feat_: ["reports", "online_booking", "whatsapp_api", "gps", "multi_branch"], act_: ["INSERT", "UPDATE", "DELETE"],
  linkedExpense_: ["maintenance", "insurance"], late_: ["hourly", "daily", "none"], grp: ["Operations", "Fleet", "Finance", "Admin"],
  ct_: ["payment_terms", "mileage_policy", "fuel_policy", "damage_policy", "late_policy", "additional_terms"],
  msg_: ["booking_confirmation", "contract_sent", "payment_receipt", "return_reminder", "overdue_notice", "payment_reminder"],
  acc_: ["spare_tire", "jack", "warning_triangle", "first_aid", "fire_extinguisher", "registration_docs", "child_seat", "phone_charger", "floor_mats", "second_key"],
  zone_: ["front_bumper", "rear_bumper", "hood", "roof", "trunk", "windshield", "left_front", "left_rear", "right_front", "right_rear", "wheels", "mirrors", "lights", "interior", "other"],
  dmg_: ["scratch", "dent", "crack", "broken", "paint", "stain", "other"],
};
test("all statically referenced keys exist in en and ar", () => {
  const keys = new Set([...src.matchAll(/\btt?\("([A-Za-z0-9_]+)"/g)].map((m) => m[1]));
  const missing = [...keys].filter((k) => !(k in en) || !(k in ar)).filter((k) => !Object.keys(dynamic).includes(k) && !/_$/.test(k) && !["ins", "dow", "insShort", "nt_", "ntype_", "perm_", "tbl_"].includes(k));
  assert.deepEqual(missing, []);
});
test("all dynamic keys exist", () => {
  const missing = [];
  for (const [p, vals] of Object.entries(dynamic)) for (const v of vals) if (!(p + v in en) || !(p + v in ar)) missing.push(p + v);
  for (const k of [...src.matchAll(/"(?:ntype_|perm_|tbl_)?([a-z_]+\.[a-z_]+)"/g)].map((m) => "perm_" + m[1].replace(".", "_"))) if (/^perm_(vehicles|maintenance|insurance|rentals|customers|inspections|payments|finance|reports|team|settings|branches|audit|booking)_/.test(k) && !(k in en)) missing.push(k);
  assert.deepEqual([...new Set(missing)], []);
});
test("placeholders match between languages", () => {
  const bad = Object.keys(en).filter((k) => { const p = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(","); return p(en[k]) !== p(ar[k]); });
  assert.deepEqual(bad, []);
});

test("service worker caches only files that exist", () => {
  const sw = fs.readFileSync(path.join(__dirname, "../../sw.js"), "utf8");
  const list = JSON.parse("[" + sw.match(/const SHELL = \[([\s\S]*?)\];/)[1].replace(/,\s*$/, "") + "]");
  const missing = list.filter((f) => f !== "./" && !fs.existsSync(path.join(__dirname, "../..", f)));
  assert.deepEqual(missing, []);
  // every script the pages load is cached for offline start
  for (const page of ["index.html", "book.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "../..", page), "utf8");
    for (const m of html.matchAll(/<script src="([^"]+)"/g)) assert.ok(list.includes(m[1]), `${page}: ${m[1]} not cached`);
  }
});

// ---------------------------------------------------------------- bilingual completeness (i18n round)
const read = (f) => fs.readFileSync(path.join(__dirname, "../..", f), "utf8");
const AR = /[؀-ۿ]/;

test("every entry has a non-empty English and Arabic text, and the Arabic is really Arabic", () => {
  const bad = Object.keys(en).filter((k) => !String(en[k]).trim() || !String(ar[k]).trim());
  assert.deepEqual(bad, [], "empty translations");
  // brand / technical entries that are legitimately identical in both languages
  const same = new Set(["tr_cvt", "gps", "feat_gps"]);
  const notArabic = Object.keys(ar).filter((k) => !same.has(k) && !AR.test(ar[k]) && /[a-z]{3}/i.test(ar[k]));
  assert.deepEqual(notArabic, [], "Arabic values without Arabic text");
  const arabicInEn = Object.keys(en).filter((k) => AR.test(en[k]));
  assert.deepEqual(arabicInEn, [], "English values containing Arabic");
});

test("booking portal texts come from the shared dictionary in both languages", () => {
  const src = read("js/book.js");
  assert.ok(!/const T = \{/.test(src), "book.js must not keep its own dictionary");
  const keys = new Set([...src.matchAll(/\bt\("([A-Za-z0-9_]+)"\)/g)].map((m) => m[1]));
  const missing = [...keys].filter((k) => !((("bk_" + k) in en && ("bk_" + k) in ar) || (k in en && k in ar)));
  assert.deepEqual(missing, []);
  assert.match(read("book.html"), /<script src="i18n\.js"><\/script>[\s\S]*<script src="js\/book\.js">/);
});

test("prefixed keys built at runtime exist (languages, plans, template variables)", () => {
  const need = ["lang_ar", "lang_en", "switchLanguage", "documentLanguage", "interfaceLanguage",
    ...["trial", "basic", "pro", "professional", "enterprise", "inactive"].map((p) => "plan_" + p),
    ...["customer", "car", "returnDate", "balance", "contractNo", "company", "alertText"].map((v) => "waVar_" + v),
    ...["valMissing", "valSelect", "valCheck", "valFile", "valUrl", "valNumber", "valMin", "valMax", "valMinLength", "valMaxLength", "valStep", "valPattern"]];
  assert.deepEqual(need.filter((k) => !(k in en) || !(k in ar)), []);
  // the variables listed in Settings match the template parameters notify-dispatch sends
  const admin = read("js/admin.js"), lib = read("supabase/pending/functions/notify-dispatch/lib.js");
  const ui = JSON.stringify(eval("(" + admin.match(/const WA_PARAMS = (\{[^;]+\});/)[1] + ")"));
  for (const k of ["return_reminder", "overdue_notice", "payment_reminder", "staff_alert"]) assert.ok(ui.includes(k) && lib.includes(k), k);
});

test("no hard-coded Arabic interface text outside the dictionary", () => {
  // allowed: language names in their own script (core.js), Arabic punctuation/digit handling (core.js, textpdf.js)
  const allowed = { "js/core.js": [/const NATIVE = /, /textToDamages/], "js/textpdf.js": [/./] };
  const bad = [];
  for (const f of fs.readdirSync(path.join(__dirname, "../../js")).map((x) => "js/" + x).concat(["index.html", "book.html", "sw.js"])) {
    read(f).split("\n").forEach((line, i) => {
      if (AR.test(line.replace(/\/\/.*$/, "")) && !(allowed[f] || []).some((re) => re.test(line))) bad.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});

test("every error the database can raise is shown in the user's language", () => {
  const core = read("js/core.js");
  const list = vm.runInNewContext(core.match(/const SERVER_ERRORS = (\[[\s\S]*?\n\]);/)[1]);
  for (const [, key] of list) assert.ok(key in en && key in ar, "missing key " + key);
  const handledHints = ["booking_conflict", "plan_limit_", "vehicle_unavailable", "plan_feature", "exceeds_deposit", "exceeds_paid", "phone_required", "invalid_phone"];
  const unmapped = [];
  for (const f of fs.readdirSync(path.join(__dirname, "../../supabase/migrations"))) {
    const sql = read("supabase/migrations/" + f);
    for (const m of sql.matchAll(/raise exception\s+'([^']*)'([^;]*);/gi)) {
      const msg = m[1].replace(/%/g, "1"), hint = (m[2].match(/hint\s*=\s*'([^']*)'/) || [])[1] || "";
      if (handledHints.some((h) => hint.startsWith(h))) continue;
      if (!list.some(([re]) => re.test(msg))) unmapped.push(`${f}: ${m[1]}`);
    }
  }
  assert.deepEqual([...new Set(unmapped)], []);
});
