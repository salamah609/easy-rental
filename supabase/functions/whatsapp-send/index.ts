// Sends a WhatsApp text message through the official WhatsApp Business Cloud API (Meta Graph API),
// using the calling company's own credentials (stored write-only in private.integration_credentials).
// Note: Meta only allows free-form text inside the 24h customer-service window; outside it, the API
// returns an error, which is reported back unchanged (nothing is faked).
import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const auth = req.headers.get("Authorization") ?? "";
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: "not authenticated" }, 401);

  let body: { company_id?: string; to?: string; text?: string; rental_id?: string; customer_id?: string; template_key?: string };
  try { body = await req.json(); } catch { return json({ error: "invalid json" }, 400); }
  const { company_id, to, text } = body;
  if (!company_id || !to || !text || !/^\d{6,15}$/.test(to) || text.length > 4000) return json({ error: "invalid request" }, 400);

  // membership + permission check through RLS: only staff who can see bookings or customers may message customers
  // (audit fix: previously any member, e.g. maintenance staff, could send through the company's account).
  const { data: m } = await userClient.from("memberships").select("role").eq("company_id", company_id).eq("user_id", user.id).maybeSingle();
  if (!m) return json({ error: "forbidden" }, 403);
  if (m.role !== "owner") {
    const { data: perms } = await userClient.from("role_permissions").select("permission").eq("company_id", company_id).eq("role", m.role)
      .in("permission", ["rentals.view", "customers.view"]);
    if (!perms || !perms.length) return json({ error: "forbidden" }, 403);
  }

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: feat } = await admin.from("companies").select("plan, trial_ends_at, subscription_ends_at, plans(features)").eq("id", company_id).single();
  // deno-lint-ignore no-explicit-any
  const co = feat as any, now = Date.now();
  // same rule as private.is_active: not inactive, trial not expired, subscription not ended
  const active = co && co.plan !== "inactive" && (co.plan !== "trial" || Date.parse(co.trial_ends_at) > now)
    && (!co.subscription_ends_at || Date.parse(co.subscription_ends_at) > now);
  if (!active) return json({ error: "subscription inactive" }, 402);
  if (!(co?.plans?.features ?? []).includes("whatsapp_api")) return json({ error: "feature not in plan" }, 403);
  const { data: cred } = await admin.rpc("integration_secret", { p_company: company_id, p_provider: "whatsapp_cloud" });
  const c = Array.isArray(cred) ? cred[0] : cred;
  if (!c?.secret || !c?.config?.phone_number_id) return json({ error: "WhatsApp Cloud API is not configured" }, 412);

  const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(c.config.phone_number_id)}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: text } }),
  });
  const out = await res.json().catch(() => ({}));
  const ok = res.ok && out?.messages?.[0]?.id;
  await admin.from("message_log").insert({
    company_id, channel: "whatsapp_api", to_address: to, body: text, status: ok ? "sent" : "failed",
    provider_message_id: ok ? out.messages[0].id : null, error: ok ? null : JSON.stringify(out?.error ?? out).slice(0, 1000),
    rental_id: body.rental_id ?? null, customer_id: body.customer_id ?? null, template_key: body.template_key ?? null, created_by: user.id,
  });
  return ok ? json({ ok: true, id: out.messages[0].id }) : json({ ok: false, error: out?.error?.message ?? "send failed" }, 502);
});
