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
