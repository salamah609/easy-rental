// DEPLOYED (2026-11-30, v1). GPS provider adapter (Traccar forwarding, OsmAnd / Traccar Client, generic JSON).
// Deploy with JWT verification OFF (trackers cannot send a Supabase JWT); every position is authenticated by the
// company's GPS webhook token inside public.gps_ingest (Settings → Integrations → GPS):
//   supabase functions deploy gps-adapter --no-verify-jwt
// Device / platform URL:  https://<project>.supabase.co/functions/v1/gps-adapter?format=traccar|osmand|generic&token=<webhook token>
// (or send the token in the "x-gps-token" header when the platform allows custom headers).
// Uses only SUPABASE_URL and SUPABASE_ANON_KEY (set automatically); no extra secrets.
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import { parsePositions, ingest } from "./lib.js";

// CORS: lets the app detect that the adapter is installed (GET without token -> 401 "missing token"); no credentials involved
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, x-gps-token", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST" && req.method !== "GET") return json({ error: "method not allowed" }, 405);
  const url = new URL(req.url);
  const token = req.headers.get("x-gps-token") || url.searchParams.get("token") || "";
  if (!token || token.length > 200) return json({ error: "missing token" }, 401);
  const raw = req.method === "POST" ? await req.text() : "";
  if (raw.length > 200_000) return json({ error: "payload too large" }, 413);
  const query = Object.fromEntries([...url.searchParams].filter(([k]) => k !== "token" && k !== "format"));
  const parsed = parsePositions({ format: url.searchParams.get("format") || "generic", query, raw, contentType: req.headers.get("content-type") || "" });
  if ("error" in parsed && parsed.error) return json({ error: parsed.error }, 400);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
  const positions = parsed.positions ?? [], errors = parsed.errors ?? [];
  const res = await ingest(positions, token, (name: string, args: Record<string, unknown>) => db.rpc(name, args));
  if (res.error) return json({ error: res.error }, res.status);
  return json({ accepted: res.accepted, unknown_device: res.unknown_device, rejected: res.rejected + errors.length, errors: errors.slice(0, 10) });
});
