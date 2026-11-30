// notify-dispatch core logic: renders and sends queued deliveries (staff e-mail via Resend, customer WhatsApp via
// the official Cloud API template messages). Pure ES module with injected I/O so it is unit-tested with mocks
// (tests/unit/dispatch.test.mjs) and used unchanged by the Deno Edge Function (index.ts).

// Notification texts — must stay identical to nt_* in i18n.js (a unit test checks this).
export const TEXTS = {
  en: {
    insurance_expiry: "{kind} insurance for {car} ({plate}) expires {end_date} ({days} days)",
    insurance_expired: "{kind} insurance for {car} ({plate}) expired on {end_date}",
    maintenance_due: "{category} due for {car} ({plate})",
    maintenance_overdue: "{category} overdue for {car} ({plate})",
    oil_change_due: "Oil change due for {car} ({plate}) — {km_left} km left",
    return_today: "#{contract_no} {customer} returns {car} today ({due})",
    rental_overdue: "#{contract_no} {customer} — {car} overdue since {due}",
    pickup_upcoming: "#{contract_no} {customer} picks up {car} at {pickup}",
    pickup_late: "#{contract_no} {customer} has not picked up {car} (due {pickup})",
    new_reservation: "New reservation #{contract_no} — {customer}, {pickup}",
    reservation_cancelled: "Reservation #{contract_no} ({customer}) cancelled",
    booking_request: "Online booking request: {customer} ({phone}) — {car}, {pickup}",
    unpaid_balance: "#{contract_no} {customer} owes {balance}",
    license_expiry: "{customer}'s driving licence expires {license_expiry}",
    vehicle_unavailable: "{car} ({plate}) is {status} but booked for #{contract_no} at {pickup}",
    payment_voided: "Payment receipt #{receipt_no} ({amount}) was voided: {reason}",
    unauthorized_movement: "{car} ({plate}) is moving ({speed} km/h) while not rented",
    geofence_exit: "{car} ({plate}) left zone {zone}",
    installment_overdue: "#{contract_no} {customer}: installment overdue since {due_date} — {amount} due",
    subscription_expiring: "Your subscription ends on {end_date} ({days} days left)",
    invoice_open: "Subscription invoice #{invoice_no} ({amount}) is awaiting payment",
  },
  ar: {
    insurance_expiry: "تأمين {kind} للسيارة {car} ({plate}) ينتهي في {end_date} (خلال {days} أيام)",
    insurance_expired: "انتهى تأمين {kind} للسيارة {car} ({plate}) في {end_date}",
    maintenance_due: "{category} مستحقة للسيارة {car} ({plate})",
    maintenance_overdue: "{category} متأخرة للسيارة {car} ({plate})",
    oil_change_due: "تغيير زيت مستحق للسيارة {car} ({plate}) — متبقٍ {km_left} كم",
    return_today: "العقد #{contract_no} {customer} يُرجع {car} اليوم ({due})",
    rental_overdue: "العقد #{contract_no} {customer} — {car} متأخر منذ {due}",
    pickup_upcoming: "العقد #{contract_no} {customer} يستلم {car} في {pickup}",
    pickup_late: "العقد #{contract_no} {customer} لم يستلم {car} (الموعد {pickup})",
    new_reservation: "حجز جديد #{contract_no} — {customer}، {pickup}",
    reservation_cancelled: "تم إلغاء الحجز #{contract_no} ({customer})",
    booking_request: "طلب حجز أونلاين: {customer} ({phone}) — {car}، {pickup}",
    unpaid_balance: "العقد #{contract_no} {customer} عليه {balance}",
    license_expiry: "رخصة {customer} تنتهي في {license_expiry}",
    vehicle_unavailable: "{car} ({plate}) حالتها {status} لكنها محجوزة للعقد #{contract_no} في {pickup}",
    payment_voided: "تم إلغاء الإيصال #{receipt_no} ({amount}): {reason}",
    unauthorized_movement: "{car} ({plate}) تتحرك ({speed} كم/س) وهي غير مؤجّرة",
    geofence_exit: "{car} ({plate}) خرجت من المنطقة {zone}",
    installment_overdue: "العقد #{contract_no} {customer}: قسط متأخر منذ {due_date} — المستحق {amount}",
    subscription_expiring: "ينتهي اشتراكك في {end_date} (متبقٍ {days} أيام)",
    invoice_open: "فاتورة الاشتراك #{invoice_no} ({amount}) بانتظار الدفع",
  },
};
const PRIORITY = { en: { critical: "Critical", high: "High", normal: "Normal", low: "Low" }, ar: { critical: "حرج", high: "عالٍ", normal: "عادي", low: "منخفض" } };
const SUBJECT = { en: "{company}: {priority} alert", ar: "{company}: تنبيه {priority}" };
const FOOTER = { en: "You receive this e-mail because e-mail alerts are enabled in your Easy Rental notification preferences.",
  ar: "تصلك هذه الرسالة لأن تنبيهات البريد مفعّلة في تفضيلات الإشعارات في إيزي رنتال." };

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));

// date/time in the company time zone, dd/mm/yyyy HH:MM
export function fmtDateTime(iso, tz) {
  if (!iso) return "";
  const p = {}; for (const x of new Intl.DateTimeFormat("en-GB", { timeZone: tz || "Asia/Beirut", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso))) p[x.type] = x.value;
  return String(iso).length <= 10 ? `${p.day}/${p.month}/${p.year}` : `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

// the alert sentence shown to staff (same text as the in-app notification)
export function renderAlertText(payload) {
  const lang = payload.lang === "en" ? "en" : "ar", tz = payload.timezone;
  const p = { ...(payload.params || {}) };
  for (const k of ["end_date", "due_date", "license_expiry"]) if (p[k]) p[k] = fmtDateTime(String(p[k]).slice(0, 10), tz);
  for (const k of ["due", "pickup", "return"]) if (p[k]) p[k] = fmtDateTime(p[k], tz);
  p.category = lang === "ar" ? p.category_ar : p.category_en;
  if (p.days !== undefined) p.days = Math.abs(p.days);
  if (p.amount !== undefined) p.amount = `${p.currency || payload.currency || ""} ${Math.round(Number(p.amount) * 100) / 100}`.trim();
  return fill(TEXTS[lang][payload.type] || payload.type, p);
}
export function renderStaffEmail(payload) {
  const lang = payload.lang === "en" ? "en" : "ar";
  const text = renderAlertText(payload);
  const priority = PRIORITY[lang][payload.priority] || payload.priority;
  const subject = fill(SUBJECT[lang], { company: payload.company, priority });
  const dir = lang === "ar" ? "rtl" : "ltr";
  const html = `<div dir="${dir}" style="font-family:Tahoma,Arial,sans-serif;font-size:15px;color:#0f172a"><p><b>${esc(payload.company)}</b></p>`
    + `<p style="font-size:16px">${esc(text)}</p><p style="color:#64748b;font-size:12px">${esc(FOOTER[lang])}</p></div>`;
  return { subject, html, text: `${payload.company}\n\n${text}\n\n${FOOTER[lang]}` };
}

// Body parameter order of the Meta-approved templates the company registers (documented in Settings).
export const TEMPLATE_PARAMS = {
  return_reminder: ["customer", "car", "return"],
  overdue_notice: ["customer", "car", "return"],
  payment_reminder: ["customer", "balance", "contract_no"],
  staff_alert: ["company", "alert"],
};
// WhatsApp template parameters may not contain new lines, tabs or more than 4 consecutive spaces
export const waParam = (s) => String(s ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {5,}/g, "    ").trim().slice(0, 1000);
export function waNumber(phone, cc = "961") {
  let d = String(phone || "").replace(/[^\d+]/g, "");
  if (d.startsWith("+")) return d.slice(1);
  if (d.startsWith("00")) return d.slice(2);
  d = d.replace(/^0+/, ""); return d.length <= 8 ? cc + d : d;
}
export function whatsappTemplateMessage(delivery, autoCfg) {
  const key = delivery.template_key, p = delivery.payload || {}, v = { ...(p.vars || {}) };
  const cfg = (autoCfg || {})[key] || {};
  const lang = p.lang === "en" ? "en" : "ar";
  const name = (cfg.template || "").trim();
  if (!name) return { error: "no template name configured for " + key };
  if (!TEMPLATE_PARAMS[key]) return { error: "unknown template " + key };
  if (key === "staff_alert") { v.company = p.company; v.alert = renderAlertText(p); }
  else { v.return = fmtDateTime(v.return, p.timezone); v.balance = `${v.currency || ""} ${Math.round(Number(v.balance || 0) * 100) / 100}`.trim(); }
  return { body: { messaging_product: "whatsapp", to: waNumber(delivery.recipient, p.country_code), type: "template",
    template: { name, language: { code: (lang === "ar" ? cfg.lang_ar : cfg.lang_en) || lang },
      components: [{ type: "body", parameters: TEMPLATE_PARAMS[key].map((k) => ({ type: "text", text: waParam(v[k]) })) }] } } };
}

/**
 * Sends a batch. deps = {
 *   pending(limit) -> rows, credentials(company_id, provider) -> {config, secret} | null,
 *   company(company_id) -> {settings}, mark(id, patch), log(row) (optional), fetch
 * }
 */
export async function dispatch(deps, { limit = 100, maxAttempts = 3 } = {}) {
  const rows = await deps.pending(limit);
  const out = { sent: 0, failed: 0, skipped: 0, retry: 0 };
  const credCache = new Map(), coCache = new Map();
  const cred = async (cid, prov) => { const k = cid + prov; if (!credCache.has(k)) credCache.set(k, await deps.credentials(cid, prov)); return credCache.get(k); };
  const co = async (cid) => { if (!coCache.has(cid)) coCache.set(cid, await deps.company(cid)); return coCache.get(cid); };
  for (const d of rows) {
    const fail = async (error, permanent) => {
      const attempts = (d.attempts || 0) + 1;
      const status = permanent ? "skipped" : attempts >= maxAttempts ? "failed" : "pending";
      await deps.mark(d.id, { status, attempts, error: String(error).slice(0, 1000) });
      out[status === "pending" ? "retry" : status]++;
    };
    try {
      if (d.channel === "email") {
        const c = await cred(d.company_id, "email_resend");
        if (!c || !c.secret || !(c.config || {}).from) { await fail("e-mail provider not configured", true); continue; }
        const m = renderStaffEmail(d.payload || {});
        const res = await deps.fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${c.secret}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from: c.config.from, to: [d.recipient], subject: m.subject, html: m.html, text: m.text }) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j.id) { await fail((j && (j.message || j.name)) || `HTTP ${res.status}`, res.status >= 400 && res.status < 500 && res.status !== 429); continue; }
        await deps.mark(d.id, { status: "sent", sent_at: new Date().toISOString(), provider_message_id: j.id, attempts: (d.attempts || 0) + 1, error: null });
        out.sent++;
      } else if (d.channel === "whatsapp") {
        const c = await cred(d.company_id, "whatsapp_cloud");
        if (!c || !c.secret || !(c.config || {}).phone_number_id) { await fail("WhatsApp Cloud API not configured", true); continue; }
        const company = await co(d.company_id);
        const msg = whatsappTemplateMessage(d, ((company || {}).settings || {}).auto_whatsapp);
        if (msg.error) { await fail(msg.error, true); continue; }
        const res = await deps.fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(c.config.phone_number_id)}/messages`, {
          method: "POST", headers: { Authorization: `Bearer ${c.secret}`, "Content-Type": "application/json" }, body: JSON.stringify(msg.body) });
        const j = await res.json().catch(() => ({}));
        const id = j && j.messages && j.messages[0] && j.messages[0].id;
        if (deps.log) await deps.log({ company_id: d.company_id, channel: "whatsapp_api", template_key: d.template_key, to_address: msg.body.to,
          body: `template:${msg.body.template.name}`, status: id ? "sent" : "failed", provider_message_id: id || null,
          error: id ? null : JSON.stringify((j && j.error) || j).slice(0, 1000), rental_id: d.rental_id });
        if (!id) { await fail((j && j.error && j.error.message) || `HTTP ${res.status}`, res.status >= 400 && res.status < 500 && res.status !== 429); continue; }
        await deps.mark(d.id, { status: "sent", sent_at: new Date().toISOString(), provider_message_id: id, attempts: (d.attempts || 0) + 1, error: null });
        out.sent++;
      } else await fail("unknown channel", true);
    } catch (e) { await fail(e && e.message ? e.message : e, false); }
  }
  return out;
}

// constant-time comparison for the shared secret
export function safeEqual(a, b) {
  a = String(a || ""); b = String(b || "");
  let r = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return r === 0 && a.length > 0;
}
