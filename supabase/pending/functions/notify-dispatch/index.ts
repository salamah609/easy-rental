// PENDING — NOT DEPLOYED. Deploy with JWT verification OFF (it is called by pg_cron/pg_net) — it authenticates
// with the shared secret header instead:  supabase functions deploy notify-dispatch --no-verify-jwt
// Required secret: DISPATCH_SECRET (same value as Vault secret "notify_dispatch_secret").
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import { dispatch, safeEqual } from "./lib.js";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  if (!safeEqual(req.headers.get("x-dispatch-secret"), Deno.env.get("DISPATCH_SECRET"))) return new Response("forbidden", { status: 403 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const check = <T>(r: { data: T; error: unknown }) => { if (r.error) throw r.error; return r.data; };
  const result = await dispatch({
    fetch,
    pending: async (limit: number) => check(await db.from("notification_deliveries").select("*").eq("status", "pending").order("created_at").limit(limit)),
    credentials: async (cid: string, provider: string) => {
      const rows = check(await db.rpc("integration_secret", { p_company: cid, p_provider: provider })) as unknown[];
      return Array.isArray(rows) ? rows[0] ?? null : rows;
    },
    company: async (cid: string) => check(await db.from("companies").select("settings").eq("id", cid).single()),
    mark: async (id: string, patch: Record<string, unknown>) => { check(await db.from("notification_deliveries").update(patch).eq("id", id)); },
    log: async (row: Record<string, unknown>) => { await db.from("message_log").insert(row); },
  });
  return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
});
