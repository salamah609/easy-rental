// PENDING — NOT DEPLOYED. Subscription billing: Stripe Checkout + webhook.
//   POST /billing                {"invoice_id": "...", "return_url": "https://app/#/settings/subscription"}  (signed-in owner)
//   POST /billing?webhook=stripe  (Stripe → set this URL as the webhook endpoint; event: checkout.session.completed)
// Secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, APP_ORIGINS (comma-separated, e.g. https://salamah609.github.io)
// Deploy with JWT verification OFF (the webhook has no user JWT); the checkout action verifies the user itself.
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import { verifyStripeSignature, stripeCheckoutForm, handleStripeEvent, allowedReturnUrl } from "./lib.js";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const url = new URL(req.url);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  if (url.searchParams.get("webhook") === "stripe") {
    const raw = await req.text();
    if (!(await verifyStripeSignature(raw, req.headers.get("stripe-signature"), Deno.env.get("STRIPE_WEBHOOK_SECRET")))) return json({ error: "bad signature" }, 400);
    const result = await handleStripeEvent(JSON.parse(raw), {
      invoice: async (id: string) => (await admin.from("subscription_invoices").select("*").eq("id", id).maybeSingle()).data,
      record: async (p: string, e: string, t: string, inv: string, ref: string, payload: unknown) => {
        const { data, error } = await admin.rpc("billing_record_payment", { p_provider: p, p_event_id: e, p_type: t, p_invoice: inv, p_ref: ref, p_payload: payload });
        if (error) throw error; return data;
      },
    });
    return json(result);
  }

  // checkout: the caller must be able to see the invoice (RLS: owners / settings managers of that company)
  const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: { user: u } } = await user.auth.getUser();
  if (!u) return json({ error: "not authenticated" }, 401);
  const body = await req.json().catch(() => ({}));
  const { data: inv } = await user.from("subscription_invoices").select("*").eq("id", body.invoice_id).maybeSingle();
  if (!inv || inv.status !== "open") return json({ error: "invoice not found or not open" }, 404);
  const { data: settings } = await admin.from("platform_settings").select("card_payments_enabled").single();
  if (!settings?.card_payments_enabled) return json({ error: "card payments are not enabled" }, 412);
  const origins = (Deno.env.get("APP_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const back = allowedReturnUrl(body.return_url, origins);
  if (!back) return json({ error: "return_url not allowed" }, 400);
  const [{ data: co }, { data: plan }] = await Promise.all([
    admin.from("companies").select("name, billing_email").eq("id", inv.company_id).single(),
    admin.from("plans").select("name").eq("id", inv.plan_id).single(),
  ]);
  const sep = back.includes("?") ? "&" : "?";
  const form = stripeCheckoutForm({ invoice: inv, companyName: co?.name ?? "", planName: plan?.name ?? inv.plan_id, email: co?.billing_email ?? u.email,
    successUrl: `${back}${sep}billing=success`, cancelUrl: `${back}${sep}billing=cancelled` });
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", { method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY")}`, "Content-Type": "application/x-www-form-urlencoded" }, body: form });
  const s = await res.json();
  if (!res.ok || !s.url) return json({ error: s?.error?.message ?? "checkout failed" }, 502);
  await admin.rpc("billing_set_checkout", { p_invoice: inv.id, p_ref: s.id, p_url: s.url });
  return json({ url: s.url });
});
