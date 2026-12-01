// In-memory stand-in for supabase-js used by the UI smoke tests (served instead of vendor/supabase.js).
// Implements the query-builder subset the app uses, plus a few server-side behaviours (numbering, ledger totals,
// car status, conflict check) so workflows can be exercised end to end in the browser.
(() => {
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
// account profile (user metadata) persists across reloads like a real Supabase account: tests read it back
const savedMeta = (() => { try { return JSON.parse(localStorage.getItem("mock_user_meta") || "null"); } catch { return null; } })();
const USER = { id: "u-owner", email: "owner@test.local", user_metadata: { name: "Owner", ...(savedMeta || {}) } };
const CO = "c-1";
const db = {
  companies: [{ id: CO, name: "Test Rentals", currency: "$", locale: "ar", plan: "trial", trial_ends_at: new Date(Date.now() + 10 * 864e5).toISOString(), subscription_ends_at: null,
    settings: { exchange_rates: { LBP: 89500 } }, next_contract_no: 1, next_receipt_no: 1, timezone: "Asia/Beirut", slug: "test-co", booking_enabled: true, phone: "01 111 111", address: "Beirut" }],
  memberships: [{ company_id: CO, user_id: USER.id, role: "owner", display_name: "Owner", branch_id: null, created_at: now() }],
  plans: [{ id: "trial", name: "Free Trial", max_vehicles: 10, max_users: 3, max_branches: 1, features: ["reports", "online_booking", "whatsapp_api", "gps", "multi_branch"], sort: 0 }],
  platform_admins: [{ user_id: USER.id }],
  branches: [{ id: "b-1", company_id: CO, name: "Main", is_main: true, active: true, created_at: now() }, { id: "b-2", company_id: CO, name: "Jounieh", is_main: false, active: true, created_at: now() }],
  role_permissions: [], cars: [], customers: [], rentals: [], car_insurances: [], payments: [], expenses: [], inspections: [], documents: [], notifications: [],
  notification_reads: [], notification_prefs: [], invitations: [], vehicle_transfers: [], maintenance_records: [], maintenance_schedules: [], rental_contracts: [],
  audit_log: [], booking_requests: [], vehicle_locations: [], geofences: [], message_log: [],
  maintenance_categories: ["oil_change", "brakes", "tires", "battery", "other"].map((k, i) => ({ id: "mc-" + k, company_id: CO, key: k, name_ar: k, name_en: k, default_interval_km: k === "oil_change" ? 5000 : null, default_interval_days: 180, active: true, sort: i })),
  contract_templates: [{ id: "ct-ar", company_id: CO, name: "Std", language: "ar", is_default: true, payment_terms: "ادفع", mileage_policy: "كم" }, { id: "ct-en", company_id: CO, name: "Std", language: "en", is_default: true, payment_terms: "Pay" }],
  message_templates: [{ id: "mt-1", company_id: CO, key: "booking_confirmation", language: "ar", body: "مرحبا {customer} #{contract_no}" }, { id: "mt-2", company_id: CO, key: "booking_confirmation", language: "en", body: "Hi {customer} #{contract_no}" }],
};
window.__db = db;
window.__realtime = (table, row, eventType = "UPDATE") => {
  for (const ch of window.__channels || []) for (const h of ch.handlers)
    if (h.filter.table === table && (!h.filter.filter || h.filter.filter === `company_id=eq.${row.company_id}`)) h.cb({ eventType, table, new: row });
};

function recalc(rid) {
  const r = db.rentals.find((x) => x.id === rid); if (!r) return;
  let paid = 0, dep = 0;
  for (const p of db.payments.filter((x) => x.rental_id === rid && !x.voided_at)) {
    const a = p.amount_base;
    if (p.kind === "payment") paid += a; else if (p.kind === "refund") paid -= a; else if (p.kind === "deposit_applied") { paid += a; dep -= a; }
    else if (p.kind === "deposit_in") dep += a; else if (p.kind === "deposit_out") dep -= a;
  }
  r.paid_total = Math.round(paid * 100) / 100; r.deposit_held = Math.round(dep * 100) / 100;
}
function carStatus(carId) {
  const c = db.cars.find((x) => x.id === carId); if (!c || !["available", "reserved", "rented"].includes(c.status)) return;
  const rs = db.rentals.filter((r) => r.car_id === carId);
  c.status = rs.some((r) => r.status === "active") ? "rented" : rs.some((r) => r.status === "reserved" && new Date(r.pickup_at) < Date.now() + 864e5) ? "reserved" : "available";
}
const err = (message, extra = {}) => ({ data: null, error: { message, ...extra } });
const beforeInsert = {
  cars: (r) => ({ status: "available", damages: [], public_listing: true, qr_token: uid(), depreciation_method: "straight_line", created_at: now(), ...r }),
  rentals: (r) => {
    const co = db.companies[0];
    const busy = db.rentals.some((x) => x.car_id === r.car_id && ["reserved", "active"].includes(x.status) && new Date(x.pickup_at) < new Date(r.return_due_at) && new Date(x.return_due_at) > new Date(r.pickup_at));
    if (busy) return { __error: { message: "vehicle already booked for these dates (contract #1)", hint: "booking_conflict", code: "P0001" } };
    return { status: "active", charges: [], extensions: [], discount: 0, late_fee: 0, extra_km_charge: 0, paid_total: 0, deposit_held: 0, out_damages: [], in_damages: [], created_at: now(), ...r, contract_no: co.next_contract_no++ };
  },
  payments: (r) => ({ method: "cash", currency: "USD", exchange_rate: 1, paid_at: now(), created_at: now(), ...r, amount_base: Math.round((r.amount / (r.exchange_rate || 1)) * 100) / 100, receipt_no: db.companies[0].next_receipt_no++ }),
  customers: (r) => ({ blacklisted: false, created_at: now(), ...r }),
  rental_contracts: (r) => ({ ...r, version: db.rental_contracts.filter((x) => x.rental_id === r.rental_id).length + 1, created_at: now() }),
  expenses: (r) => ({ ...r, amount_base: Math.round((r.amount / (r.exchange_rate || 1)) * 100) / 100, created_at: now() }),
};
function afterWrite(table, row, old) {
  if (table === "payments" && row.rental_id) recalc(row.rental_id);
  if (table === "rentals") {
    if (row.status === "returned" && !row.actual_return_at) row.actual_return_at = now();
    if (row.status === "returned") row.returned_at = row.actual_return_at.slice(0, 10);
    carStatus(row.car_id);
    if (!old && row.advance_paid > 0) insertRow("payments", { company_id: row.company_id, rental_id: row.id, kind: "payment", amount: row.advance_paid });
  }
  if (table === "maintenance_records" && row.cost > 0) db.expenses.push({ id: uid(), company_id: CO, car_id: row.car_id, category: "maintenance", amount: row.cost, amount_base: row.cost, currency: "USD", exchange_rate: 1, method: "cash", expense_date: row.service_date, source_type: "maintenance", source_id: row.id });
  if (table === "maintenance_records") {
    let s = db.maintenance_schedules.find((x) => x.car_id === row.car_id && x.category_id === row.category_id);
    if (!s) { s = { id: uid(), company_id: CO, car_id: row.car_id, category_id: row.category_id, interval_km: 5000, interval_days: 180, active: true }; db.maintenance_schedules.push(s); }
    s.last_service_date = row.service_date; s.last_service_km = row.odometer_km; s.next_due_km = (row.odometer_km || 0) + 5000;
  }
}
function insertRow(table, r) {
  const f = beforeInsert[table]; let row = { id: uid(), ...r }; if (f) row = f(row);
  if (row.__error) return row;
  db[table].push(row); afterWrite(table, row, null); return row;
}

// ---- filters
function cmp(v, op, val) {
  const num = (x) => (typeof x === "number" ? x : isNaN(Number(x)) || x === "" || x === null ? x : Number(x));
  switch (op) {
    case "eq": return String(v) === String(val);
    case "neq": return String(v) !== String(val);
    case "gt": return v !== null && v !== undefined && num(v) > num(val);
    case "gte": return v !== null && v !== undefined && num(v) >= num(val);
    case "lt": return v !== null && v !== undefined && num(v) < num(val);
    case "lte": return v !== null && v !== undefined && num(v) <= num(val);
    case "is": return val === null || val === "null" ? v === null || v === undefined : v === val;
    case "in": return (Array.isArray(val) ? val : String(val).replace(/^\(|\)$/g, "").split(",")).map(String).includes(String(v));
    case "ilike": { const re = new RegExp("^" + String(val).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$", "i"); return re.test(String(v ?? "")); }
  }
  return true;
}
function splitTop(s) { const out = []; let d = 0, cur = ""; for (const ch of s) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && d === 0) { out.push(cur); cur = ""; } else cur += ch; } if (cur) out.push(cur); return out; }
function orPred(expr) {
  const parts = splitTop(expr).map((p) => {
    if (p.startsWith("and(")) { const inner = splitTop(p.slice(4, -1)).map(orPred1); return (r) => inner.every((f) => f(r)); }
    return orPred1(p);
  });
  return (r) => parts.some((f) => f(r));
}
function orPred1(p) {
  const m = p.match(/^([\w>-]+?)\.(eq|neq|gt|gte|lt|lte|is|in|ilike)\.(.*)$/); if (!m) return () => true;
  let [, col, op, val] = m;
  if (/^".*"$/.test(val)) val = val.slice(1, -1).replace(/\\(["\\])/g, "$1"); // PostgREST quoted value
  return (r) => { const v = col.includes("->>") ? ((r[col.split("->>")[0]] || {})[col.split("->>")[1]]) : r[col]; return cmp(v, op, val === "null" ? null : val); };
}

class Q {
  constructor(table) { this.table = table; this.filters = []; this.op = "select"; this.orders = []; this.lim = null; this.rng = null; this.sing = null; this.wantRows = true; this.countMode = null; this.head = false; }
  select(cols, opts = {}) {
    // memberships.phone exists only after the round-4 server update (tests switch it on with db.__staffPhone)
    if (this.table === "memberships" && /\bphone\b/.test(cols || "") && !db.__staffPhone) this.colErr = "column memberships.phone does not exist";
    if (this.op === "select") this.op = "select"; this.wantRows = true; this.countMode = opts.count || null; this.head = !!opts.head; this.embed = /companies\(\*\)/.test(cols || ""); return this; }
  insert(v) { this.op = "insert"; this.payload = v; this.wantRows = false; return this; }
  update(v) { this.op = "update"; this.payload = v; this.wantRows = false; return this; }
  upsert(v, o = {}) { this.op = "upsert"; this.payload = v; this.onConflict = (o.onConflict || "id").split(","); this.wantRows = false; return this; }
  delete() { this.op = "delete"; return this; }
  eq(c, v) { this.filters.push((r) => cmp(r[c], "eq", v)); return this; }
  neq(c, v) { this.filters.push((r) => cmp(r[c], "neq", v)); return this; }
  gt(c, v) { this.filters.push((r) => cmp(r[c], "gt", v)); return this; }
  gte(c, v) { this.filters.push((r) => cmp(r[c], "gte", v)); return this; }
  lt(c, v) { this.filters.push((r) => cmp(r[c], "lt", v)); return this; }
  lte(c, v) { this.filters.push((r) => cmp(r[c], "lte", v)); return this; }
  is(c, v) { this.filters.push((r) => cmp(r[c], "is", v)); return this; }
  in(c, v) { this.filters.push((r) => cmp(r[c], "in", v)); return this; }
  ilike(c, v) { this.filters.push((r) => cmp(r[c], "ilike", v)); return this; }
  not(c, op, v) { this.filters.push((r) => !cmp(r[c], op, v)); return this; }
  or(expr) { this.filters.push(orPred(expr)); return this; }
  order(c, o = {}) { this.orders.push([c, o.ascending === false ? -1 : 1]); return this; }
  limit(n) { this.lim = n; return this; }
  range(a, b) { this.rng = [a, b]; return this; }
  maybeSingle() { this.sing = "maybe"; return this; }
  single() { this.sing = "one"; return this; }
  then(res, rej) { return Promise.resolve().then(() => this.exec()).then(res, rej); }
  exec() {
    const T = db[this.table]; if (!T) return err("relation " + this.table + " does not exist");
    if (this.colErr) return err(this.colErr, { code: "42703" });
    const match = (r) => this.filters.every((f) => f(r));
    let rows;
    if (this.op === "insert") {
      const list = (Array.isArray(this.payload) ? this.payload : [this.payload]).map((r) => insertRow(this.table, JSON.parse(JSON.stringify(r))));
      const bad = list.find((r) => r.__error); if (bad) return { data: null, error: bad.__error };
      rows = list;
    } else if (this.op === "upsert") {
      rows = (Array.isArray(this.payload) ? this.payload : [this.payload]).map((r) => {
        const ex = T.find((x) => this.onConflict.every((k) => x[k] === r[k]));
        if (ex) { Object.assign(ex, r); return ex; } return insertRow(this.table, r);
      });
    } else if (this.op === "update") {
      rows = T.filter(match); rows.forEach((r) => { const old = { ...r }; Object.assign(r, JSON.parse(JSON.stringify(this.payload))); afterWrite(this.table, r, old); });
    } else if (this.op === "delete") {
      rows = T.filter(match); db[this.table] = T.filter((r) => !match(r));
    } else {
      rows = T.filter(match);
      if (this.embed) rows = rows.map((r) => ({ ...r, companies: db.companies.find((c) => c.id === r.company_id) }));
    }
    for (const [c, d] of [...this.orders].reverse()) rows = [...rows].sort((a, b) => (a[c] === b[c] ? 0 : a[c] === null || a[c] === undefined ? 1 : b[c] === null || b[c] === undefined ? -1 : a[c] > b[c] ? d : -d));
    const count = rows.length;
    if (this.rng) rows = rows.slice(this.rng[0], this.rng[1] + 1);
    if (this.lim) rows = rows.slice(0, this.lim);
    rows = JSON.parse(JSON.stringify(rows));
    if (this.head) return { data: null, count, error: null };
    if (this.sing === "one") return rows.length === 1 ? { data: rows[0], error: null } : err("JSON object requested, multiple (or no) rows returned", { code: "PGRST116" });
    if (this.sing === "maybe") return { data: rows[0] || null, error: null };
    return { data: (this.op === "select" || this.wantRows || this.op === "insert" || this.op === "update") ? rows : null, count: this.countMode ? count : null, error: null };
  }
}

const rpc = {
  refresh_notifications: () => null,
  create_company: () => CO,
  accept_invitation: () => CO,
  set_car_status: ({ p_car, p_status }) => { db.cars.find((c) => c.id === p_car).status = p_status; return null; },
  set_display_name: ({ p_name }) => { db.memberships[0].display_name = p_name; return null; },
  get_integrations: () => (db.__integrations || []).map((x) => ({ provider: x.provider, config: x.config, configured: !!x.secret, updated_at: now() })),
  set_integration: ({ p_provider, p_config, p_secret }) => {
    db.__integrations = (db.__integrations || []).filter((x) => x.provider !== p_provider).concat([{ provider: p_provider, config: p_config, secret: p_secret }]); return null; },
  remove_integration: ({ p_provider }) => { db.__integrations = (db.__integrations || []).filter((x) => x.provider !== p_provider); return null; },
  rotate_gps_token: () => "tok123",
  admin_companies: () => db.companies.map((c) => ({ ...c, vehicles: db.cars.length, users: 1, branches: 2, rentals: db.rentals.length })),
  admin_set_plan: () => null,
  customer_stats: () => db.customers.map((c) => { const rs = db.rentals.filter((r) => r.customer_id === c.id);
    return { customer_id: c.id, rentals_count: rs.length, billed: rs.reduce((s, r) => s + (r.total || 0), 0), paid: rs.reduce((s, r) => s + r.paid_total, 0), outstanding: 0, last_rental: null, open_rentals: 0 }; }),
  vehicle_stats: ({ p_car }) => db.cars.filter((c) => !p_car || c.id === p_car).map((c) => ({ car_id: c.id, name: c.name, plate: c.plate, status: c.status, branch_id: c.branch_id,
    rentals_count: 1, rental_days: 2, available_days: 10, utilization: 20, revenue: 100, avg_daily_revenue: 50, maintenance: 10, insurance: 5, registration: 0, cleaning: 0, other_expenses: 0, total_expenses: 15, net_profit: 85 })),
  finance_summary: () => ({ revenue_earned: 100, revenue_today: 0, collected: 70, collected_today: 20, refunds: 0, deposits_received: 50, deposits_held: 50, expenses: 30, vehicle_purchases: 0, net_profit: 70,
    expenses_by_category: { maintenance: 20, cleaning: 10 }, outstanding: 30, outstanding_count: 1, cash_balance: 80, bank_balance: -10, unpaid_expenses: 0, by_method: { cash: 50, card: 20 },
    monthly: [{ month: "2026-10", revenue: 40, expenses: 10, collected: 30 }, { month: "2026-11", revenue: 100, expenses: 30, collected: 70 }] }),
  public_company_profile: () => ({ name: "Test Rentals", currency: "$", locale: "ar", phone: "01", branches: [{ id: "b-1", name: "Main" }], min_lead_hours: 2 }),
  public_available_cars: () => db.cars.filter((c) => c.public_listing && c.status !== "sold"),
  public_submit_booking: () => uid(),
  // subscription billing (only when the test enables db.subscription_invoices)
  request_subscription: ({ p_company, p_plan, p_cycle }) => {
    const pl = db.plans.find((x) => x.id === p_plan); const amt = pl && (p_cycle === "yearly" ? pl.price_yearly : pl.price_monthly);
    if (amt === null || amt === undefined) throw Object.assign(new Error("plan has no price"), { hint: "no_price" });
    let inv = db.subscription_invoices.find((i) => i.company_id === p_company && i.status === "open" && i.plan_id === p_plan && i.cycle === p_cycle);
    db.subscription_invoices.filter((i) => i.company_id === p_company && i.status === "open" && i !== inv).forEach((i) => { i.status = "void"; });
    if (!inv) { inv = { id: uid(), company_id: p_company, invoice_no: db.subscription_invoices.length + 1, plan_id: p_plan, cycle: p_cycle, amount: amt, currency: pl.currency || "USD", status: "open", provider: "manual", created_at: now() }; db.subscription_invoices.push(inv); }
    return inv.id;
  },
  admin_invoices: ({ p_status }) => db.subscription_invoices.filter((i) => !p_status || i.status === p_status).map((i) => ({ ...i, company_name: db.companies.find((c) => c.id === i.company_id).name })),
  admin_mark_invoice_paid: ({ p_invoice, p_note }) => {
    const i = db.subscription_invoices.find((x) => x.id === p_invoice); if (i.status !== "open") return null;
    const co = db.companies.find((c) => c.id === i.company_id);
    const start = new Date(Math.max(Date.now(), Date.parse(co.subscription_ends_at || 0) || 0, Date.parse(co.trial_ends_at || 0) || 0));
    const end = new Date(start); if (i.cycle === "yearly") end.setFullYear(end.getFullYear() + 1); else end.setMonth(end.getMonth() + 1);
    Object.assign(i, { status: "paid", paid_at: now(), paid_note: p_note, period_start: start.toISOString(), period_end: end.toISOString() });
    Object.assign(co, { plan: i.plan_id, subscription_ends_at: end.toISOString() }); return null;
  },
  admin_void_invoice: ({ p_invoice, p_note }) => { Object.assign(db.subscription_invoices.find((x) => x.id === p_invoice), { status: "void", paid_note: p_note }); return null; },
  admin_update_plan: (a) => { Object.assign(db.plans.find((x) => x.id === a.p_plan), { price_monthly: a.p_price_monthly, price_yearly: a.p_price_yearly, currency: a.p_currency,
    max_vehicles: a.p_max_vehicles, max_users: a.p_max_users, max_branches: a.p_max_branches, features: a.p_features }); return null; },
  admin_update_platform_settings: ({ p_card, p_bank, p_support }) => { db.platform_settings[0] = { id: 1, card_payments_enabled: p_card, bank_instructions: p_bank, support_contact: p_support }; return null; },
  set_member_phone: ({ p_user, p_phone }) => {
    if (!db.__staffPhone) throw new Error("no rpc");
    const v = p_phone ? String(p_phone).replace(/[\s().-]/g, "") : null;
    if (v && !/^\+?[0-9]{6,15}$/.test(v)) throw Object.assign(new Error("invalid phone number"), { hint: "invalid_phone" });
    const m = db.memberships.find((x) => x.user_id === p_user);
    if ((m.phone || null) !== v) { m.phone = v; db.notification_prefs.filter((p) => p.user_id === p_user).forEach((p) => { p.whatsapp_enabled = false; p.whatsapp_opt_in_at = null; }); }
    return v;
  },
  set_installment_plan: ({ p_rental, p_rows }) => {
    if (!db.rental_installments) throw new Error("no table");
    const r = db.rentals.find((x) => x.id === p_rental);
    db.rental_installments = db.rental_installments.filter((x) => x.rental_id !== p_rental)
      .concat(p_rows.map((x) => ({ id: uid(), company_id: r.company_id, rental_id: p_rental, seq: x.seq, due_date: x.due_date, amount: Number(x.amount) })));
    return p_rows.length;
  },
};
window.supabase = {
  createClient() {
    let cb = null;
    return {
      from: (t) => new Q(t),
      // Realtime stand-in: records subscriptions; tests fire events with window.__realtime(table, row)
      channel: (name) => { const ch = { name, handlers: [], on(type, filter, cb) { this.handlers.push({ type, filter, cb }); return this; },
        subscribe() { (window.__channels = window.__channels || []).push(this); return this; } }; return ch; },
      removeChannel: (ch) => { window.__channels = (window.__channels || []).filter((c) => c !== ch); return Promise.resolve("ok"); },
      rpc: async (name, args) => { if (!rpc[name]) return err("no rpc " + name); try { return { data: rpc[name](args || {}), error: null }; } catch (e) { return err(e.message, { hint: e.hint }); } },
      auth: {
        getSession: async () => ({ data: { session: localStorage.getItem("mock_logged_out") ? null : { user: USER } } }),
        onAuthStateChange: (f) => { cb = f; return { data: { subscription: { unsubscribe() {} } } }; },
        signOut: async () => { localStorage.setItem("mock_logged_out", "1"); cb && cb("SIGNED_OUT", null); return { error: null }; },
        signInWithPassword: async () => { localStorage.removeItem("mock_logged_out"); setTimeout(() => cb && cb("SIGNED_IN", { user: USER }), 0); return { error: null }; },
        signUp: async () => ({ data: { session: null }, error: null }), resetPasswordForEmail: async () => ({ error: null }), updateUser: async (attrs) => {
          (window.__updateUser = window.__updateUser || []).push(attrs);
          if (attrs && attrs.data) { USER.user_metadata = { ...USER.user_metadata, ...attrs.data }; localStorage.setItem("mock_user_meta", JSON.stringify(USER.user_metadata)); }
          return { data: { user: USER }, error: null }; },
      },
      storage: { from: () => ({
        upload: async (path) => ({ data: { path }, error: null }),
        getPublicUrl: (p) => ({ data: { publicUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" } }),
        createSignedUrl: async () => ({ data: { signedUrl: "about:blank" }, error: null }),
        createSignedUrls: async (ps) => ({ data: ps.map((p) => ({ path: p, signedUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" })), error: null }),
        remove: async () => ({ error: null }),
      }) },
      functions: { invoke: async (name, opts) => { (window.__invokes = window.__invokes || []).push({ name, body: opts && opts.body });
        if (name === "billing") return { data: { url: "https://checkout.stripe.test/session/" + opts.body.invoice_id }, error: null };
        return { data: { ok: false, error: "not configured" }, error: null }; } },
    };
  },
};
})();
