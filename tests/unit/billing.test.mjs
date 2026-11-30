// billing Edge Function logic: Stripe signatures, checkout form, event handling (no network).
import test from "node:test";
import assert from "node:assert/strict";
import { verifyStripeSignature, hmacSha256Hex, stripeCheckoutForm, handleStripeEvent, allowedReturnUrl, minorUnits } from "../../supabase/pending/functions/billing/lib.js";

const secret = "whsec_test_123";
test("Stripe webhook signature: valid, tampered, expired, wrong secret", async () => {
  const body = '{"id":"evt_1","type":"checkout.session.completed"}', t = 1764500000;
  const sig = await hmacSha256Hex(secret, `${t}.${body}`);
  assert.ok(await verifyStripeSignature(body, `t=${t},v1=${sig}`, secret, t + 10));
  assert.ok(await verifyStripeSignature(body, `t=${t},v1=deadbeef,v1=${sig}`, secret, t), "any v1 may match (secret rotation)");
  assert.ok(!(await verifyStripeSignature(body + " ", `t=${t},v1=${sig}`, secret, t)), "tampered body");
  assert.ok(!(await verifyStripeSignature(body, `t=${t},v1=${sig}`, secret, t + 301)), "replay outside tolerance");
  assert.ok(!(await verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec_other", t)), "wrong secret");
  assert.ok(!(await verifyStripeSignature(body, null, secret, t)) && !(await verifyStripeSignature(body, `v1=${sig}`, secret, t)));
  // known vector computed independently with OpenSSL-compatible HMAC
  assert.equal(await hmacSha256Hex("key", "The quick brown fox jumps over the lazy dog"), "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
});

test("checkout form and return-URL allowlist", () => {
  const f = stripeCheckoutForm({ invoice: { id: "inv1", company_id: "c1", amount: 49.9, currency: "USD", cycle: "monthly" }, companyName: "Co", planName: "Professional",
    email: "a@b.co", successUrl: "https://app.example/#/s?billing=success", cancelUrl: "https://app.example/#/s?billing=cancelled" });
  assert.equal(f.get("line_items[0][price_data][unit_amount]"), "4990");
  assert.equal(f.get("line_items[0][price_data][currency]"), "usd");
  assert.equal(f.get("metadata[invoice_id]"), "inv1"); assert.equal(f.get("mode"), "payment");
  assert.equal(minorUnits(1000, "JPY"), 1000);
  assert.equal(allowedReturnUrl("https://app.example/x#/settings", ["https://app.example"]), "https://app.example/x#/settings");
  assert.equal(allowedReturnUrl("https://evil.example/", ["https://app.example"]), null);
  assert.equal(allowedReturnUrl("javascript:alert(1)", ["https://app.example"]), null);
});

test("Stripe event handling: applies once, checks amount, ignores others", async () => {
  const inv = { id: "inv1", amount: 49, currency: "USD" }; const calls = [];
  const deps = { invoice: async (id) => (id === "inv1" ? inv : null), record: async (...a) => { calls.push(a); return calls.length === 1; } };
  const ev = (o) => ({ id: "evt_1", type: "checkout.session.completed", data: { object: { id: "cs_1", payment_status: "paid", amount_total: 4900, currency: "usd", metadata: { invoice_id: "inv1" }, ...o } } });
  assert.deepEqual(await handleStripeEvent(ev(), deps), { handled: true, applied: true, reason: "applied" });
  assert.equal((await handleStripeEvent(ev(), deps)).reason, "duplicate");
  assert.equal((await handleStripeEvent(ev({ amount_total: 100 }), deps)).reason, "amount mismatch");
  assert.equal((await handleStripeEvent(ev({ payment_status: "unpaid" }), deps)).reason, "not paid yet");
  assert.equal((await handleStripeEvent(ev({ metadata: { invoice_id: "nope" } }), deps)).reason, "unknown invoice");
  assert.equal((await handleStripeEvent({ type: "invoice.paid" }, deps)).handled, false);
  assert.equal(calls[0][3], "inv1"); assert.equal(calls[0][4], "cs_1");
});
