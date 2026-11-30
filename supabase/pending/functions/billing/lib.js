// billing core logic (provider adapters). Pure ES module with injected I/O: unit-tested in Node
// (tests/unit/billing.test.mjs) and used unchanged by the Deno Edge Function (index.ts).
// Implemented providers: "stripe" (Checkout + signed webhooks). "manual" (bank transfer) needs no code here:
// the platform admin marks the invoice paid in the app (admin_mark_invoice_paid).

const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
export function safeEqual(a, b) {
  a = String(a || ""); b = String(b || "");
  let r = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return r === 0 && a.length > 0;
}
export async function hmacSha256Hex(key, message) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(message)));
}

/** Stripe webhook signature (Stripe-Signature: t=<unix>,v1=<hex>[,v1=...]) over "<t>.<raw body>", 5-minute tolerance. */
export async function verifyStripeSignature(rawBody, header, secret, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300) {
  if (!header || !secret) return false;
  let t = null; const sigs = [];
  for (const kv of String(header).split(",")) {
    const i = kv.indexOf("="); if (i < 0) continue;
    const k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim();
    if (k === "t") t = v; else if (k === "v1") sigs.push(v);
  }
  if (!t || !/^\d+$/.test(t) || !sigs.length) return false;
  if (Math.abs(nowSec - Number(t)) > toleranceSec) return false;
  const expected = await hmacSha256Hex(secret, `${t}.${rawBody}`);
  return sigs.some((s) => safeEqual(s, expected));
}

/** Only redirect back to the app's own origins (prevents open redirects through the checkout). */
export function allowedReturnUrl(url, allowedOrigins) {
  try { const u = new URL(url); return allowedOrigins.includes(u.origin) && /^https?:$/.test(u.protocol) ? u.toString() : null; } catch { return null; }
}

// Zero-decimal currencies are sent as whole units to Stripe; others in cents.
const ZERO_DECIMAL = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"]);
export const minorUnits = (amount, currency) => ZERO_DECIMAL.has(currency) ? Math.round(Number(amount)) : Math.round(Number(amount) * 100);

/** Form body for POST https://api.stripe.com/v1/checkout/sessions (one-time payment of one invoice). */
export function stripeCheckoutForm({ invoice, companyName, planName, email, successUrl, cancelUrl }) {
  const f = new URLSearchParams();
  f.set("mode", "payment");
  f.set("success_url", successUrl); f.set("cancel_url", cancelUrl);
  f.set("client_reference_id", invoice.id);
  f.set("line_items[0][quantity]", "1");
  f.set("line_items[0][price_data][currency]", invoice.currency.toLowerCase());
  f.set("line_items[0][price_data][unit_amount]", String(minorUnits(invoice.amount, invoice.currency)));
  f.set("line_items[0][price_data][product_data][name]", `${planName} (${invoice.cycle}) — ${companyName}`);
  f.set("metadata[invoice_id]", invoice.id); f.set("metadata[company_id]", invoice.company_id);
  f.set("payment_intent_data[metadata][invoice_id]", invoice.id);
  if (email) f.set("customer_email", email);
  return f;
}

/**
 * Handles a verified Stripe event. deps: { invoice(id) -> row|null, record(provider, eventId, type, invoiceId, ref, payload) -> boolean }
 * Returns { handled, applied, reason }.
 */
export async function handleStripeEvent(event, deps) {
  const types = ["checkout.session.completed", "checkout.session.async_payment_succeeded"];
  if (!event || !types.includes(event.type)) return { handled: false, applied: false, reason: "ignored type" };
  const s = event.data && event.data.object;
  if (!s || s.payment_status !== "paid") return { handled: true, applied: false, reason: "not paid yet" };
  const invoiceId = (s.metadata && s.metadata.invoice_id) || s.client_reference_id;
  const inv = invoiceId ? await deps.invoice(invoiceId) : null;
  if (!inv) return { handled: true, applied: false, reason: "unknown invoice" };
  // the amount actually paid must match the invoice (guards against tampered sessions)
  if (Number(s.amount_total) !== minorUnits(inv.amount, inv.currency) || String(s.currency).toUpperCase() !== inv.currency) {
    return { handled: true, applied: false, reason: "amount mismatch" };
  }
  const applied = await deps.record("stripe", event.id, event.type, inv.id, s.id, { id: s.id, amount_total: s.amount_total, currency: s.currency });
  return { handled: true, applied, reason: applied ? "applied" : "duplicate" };
}
