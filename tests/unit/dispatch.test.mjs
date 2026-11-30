// notify-dispatch logic with mocked providers (no network, no Supabase).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { dispatch, renderStaffEmail, whatsappTemplateMessage, TEXTS, safeEqual, waNumber } from "../../supabase/pending/functions/notify-dispatch/lib.js";

const ctx = { window: {} }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL("../../i18n.js", import.meta.url), "utf8"), ctx);

test("e-mail texts stay identical to the app's notification texts", () => {
  for (const lang of ["en", "ar"]) for (const [type, s] of Object.entries(TEXTS[lang])) assert.equal(s, ctx.window.I18N[lang]["nt_" + type], `${lang} ${type}`);
  const appTypes = Object.keys(ctx.window.I18N.en).filter((k) => k.startsWith("nt_")).map((k) => k.slice(3)).sort();
  assert.deepEqual(Object.keys(TEXTS.en).sort(), appTypes);
});

test("staff e-mail rendering: language, time zone, escaping", () => {
  const m = renderStaffEmail({ type: "rental_overdue", priority: "critical", lang: "en", company: "A&B Rentals", timezone: "Asia/Beirut",
    params: { contract_no: 7, customer: "<Ali>", car: "Kia", due: "2026-01-15T08:00:00Z" } });
  assert.equal(m.subject, "A&B Rentals: Critical alert");
  assert.match(m.text, /#7 <Ali> — Kia overdue since 15\/01\/2026 10:00/);
  assert.match(m.html, /&lt;Ali&gt;/); assert.doesNotMatch(m.html, /<Ali>/);
  const ar = renderStaffEmail({ type: "insurance_expiry", priority: "high", lang: "ar", company: "ش", params: { kind: "CP", car: "Kia", plate: "B1", end_date: "2026-02-01", days: -3 } });
  assert.match(ar.html, /dir="rtl"/); assert.match(ar.text, /01\/02\/2026/); assert.match(ar.text, /3 أيام/);
});

test("WhatsApp template message: parameters, language, number", () => {
  const d = { template_key: "return_reminder", recipient: "03 123 456", payload: { lang: "ar", timezone: "Asia/Beirut", vars: { customer: "Ali", car: "Kia B1", return: "2026-01-15T08:00:00Z" } } };
  const m = whatsappTemplateMessage(d, { return_reminder: { enabled: true, template: "return_reminder_ar", lang_ar: "ar" } });
  assert.equal(m.body.to, "9613123456");
  assert.equal(m.body.template.name, "return_reminder_ar");
  assert.deepEqual(m.body.template.components[0].parameters.map((p) => p.text), ["Ali", "Kia B1", "15/01/2026 10:00"]);
  assert.match(whatsappTemplateMessage(d, {}).error, /no template/);
  assert.equal(waNumber("+44 7700 900123"), "447700900123");
});

function harness(rows, { creds = {}, settings = {}, responses = [] } = {}) {
  const marks = {}, logs = [], calls = [];
  const deps = {
    pending: async () => rows,
    credentials: async (cid, p) => creds[p] || null,
    company: async () => ({ settings }),
    mark: async (id, patch) => { marks[id] = patch; },
    log: async (r) => logs.push(r),
    fetch: async (url, init) => { calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization }); const r = responses.shift() || { status: 200, json: {} };
      return { ok: r.status < 300, status: r.status, json: async () => r.json }; },
  };
  return { deps, marks, logs, calls };
}

test("dispatch: e-mail sent via Resend with the company's key", async () => {
  const h = harness([{ id: "d1", company_id: "c", channel: "email", recipient: "a@x.com", payload: { type: "unpaid_balance", lang: "en", company: "Co", params: { contract_no: 1, customer: "Z", balance: 5 } } }],
    { creds: { email_resend: { secret: "re_key", config: { from: "Co <a@co.com>" } } }, responses: [{ status: 200, json: { id: "em_1" } }] });
  assert.deepEqual(await dispatch(h.deps), { sent: 1, failed: 0, skipped: 0, retry: 0 });
  assert.equal(h.calls[0].url, "https://api.resend.com/emails"); assert.equal(h.calls[0].auth, "Bearer re_key");
  assert.deepEqual(h.calls[0].body.to, ["a@x.com"]);
  assert.equal(h.marks.d1.status, "sent"); assert.equal(h.marks.d1.provider_message_id, "em_1");
});

test("dispatch: not configured → skipped, nothing sent; transient error → retried, then failed", async () => {
  const h = harness([{ id: "d1", company_id: "c", channel: "email", recipient: "a@x.com", payload: {} }]);
  assert.equal((await dispatch(h.deps)).skipped, 1); assert.equal(h.calls.length, 0);
  const row = { id: "d2", company_id: "c", channel: "whatsapp", template_key: "overdue_notice", recipient: "70123456", attempts: 0, payload: { lang: "en", vars: { customer: "A", car: "K", return: "2026-01-01T10:00:00Z" } } };
  const cfg = { creds: { whatsapp_cloud: { secret: "wa", config: { phone_number_id: "123" } } }, settings: { auto_whatsapp: { overdue_notice: { enabled: true, template: "overdue" } } } };
  const h2 = harness([row], { ...cfg, responses: [{ status: 500, json: { error: { message: "server" } } }] });
  assert.equal((await dispatch(h2.deps)).retry, 1); assert.equal(h2.marks.d2.status, "pending"); assert.equal(h2.marks.d2.attempts, 1);
  const h3 = harness([{ ...row, attempts: 2 }], { ...cfg, responses: [{ status: 500, json: {} }] });
  assert.equal((await dispatch(h3.deps)).failed, 1);
  const h4 = harness([row], { ...cfg, responses: [{ status: 400, json: { error: { message: "template not approved" } } }] });
  assert.equal((await dispatch(h4.deps)).skipped, 1, "4xx is permanent");
  assert.equal(h4.logs[0].status, "failed"); assert.match(h4.logs[0].error, /template not approved/);
  const h5 = harness([row], { ...cfg, responses: [{ status: 200, json: { messages: [{ id: "wamid.1" }] } }] });
  assert.equal((await dispatch(h5.deps)).sent, 1); assert.equal(h5.calls[0].url, "https://graph.facebook.com/v21.0/123/messages");
  assert.equal(h5.calls[0].body.type, "template");
});

test("shared secret comparison", () => {
  assert.ok(safeEqual("abc", "abc")); assert.ok(!safeEqual("abc", "abd")); assert.ok(!safeEqual("", "")); assert.ok(!safeEqual("abc", undefined));
});

test("staff WhatsApp alert: template with company + alert text, sanitized parameters, staff language", async () => {
  const d = { id: "s1", company_id: "c", channel: "whatsapp", audience: "staff", template_key: "staff_alert", recipient: "+961 70 111 222", attempts: 0,
    payload: { type: "rental_overdue", priority: "high", lang: "ar", company: "Test\nRentals", timezone: "Asia/Beirut",
      params: { contract_no: 7, customer: "Ali\t\tH", car: "Kia", due: "2026-01-15T08:00:00Z" } } };
  const cfg = { staff_alert: { enabled: true, template: "staff_alert", lang_ar: "ar", lang_en: "en_US" } };
  const m = whatsappTemplateMessage(d, cfg);
  assert.equal(m.body.to, "96170111222");
  assert.equal(m.body.template.language.code, "ar");
  const [co, alert] = m.body.template.components[0].parameters.map((p) => p.text);
  assert.equal(co, "Test Rentals", "new lines removed (Meta rejects them)");
  assert.equal(alert, "العقد #7 Ali H — Kia متأخر منذ 15/01/2026 10:00");
  assert.equal(whatsappTemplateMessage({ ...d, payload: { ...d.payload, lang: "en" } }, cfg).body.template.language.code, "en_US");
  assert.match(whatsappTemplateMessage(d, {}).error, /no template/);
  const h = harness([d], { creds: { whatsapp_cloud: { secret: "wa", config: { phone_number_id: "9" } } }, settings: { auto_whatsapp: cfg }, responses: [{ status: 200, json: { messages: [{ id: "wamid.s" }] } }] });
  assert.equal((await dispatch(h.deps)).sent, 1);
  assert.equal(h.logs[0].to_address, "96170111222");
});

test("round-4 alert texts: installment overdue amount with currency, subscription ending", async () => {
  const { renderAlertText } = await import("../../supabase/pending/functions/notify-dispatch/lib.js");
  assert.equal(renderAlertText({ type: "installment_overdue", lang: "en", currency: "$", timezone: "Asia/Beirut", params: { contract_no: 4, customer: "Ali", amount: 500, due_date: "2026-11-10" } }),
    "#4 Ali: installment overdue since 10/11/2026 — $ 500 due");
  assert.equal(renderAlertText({ type: "subscription_expiring", lang: "ar", params: { end_date: "2026-12-05", days: 5 } }), "ينتهي اشتراكك في 05/12/2026 (متبقٍ 5 أيام)");
});
