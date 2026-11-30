// gps-adapter core: turns the HTTP payloads of common GPS platforms / tracker apps into calls to the existing
// public.gps_ingest RPC (which checks the company's webhook token, the plan feature, the device → car mapping,
// and raises unauthorized-movement / geofence alerts). Pure ES module, unit-tested (tests/unit/gps.test.mjs).
//
// Supported formats (?format=…):
//   traccar  — Traccar server position/event forwarding with forward.json=true
//              {"position":{"latitude","longitude","speed"(knots),"course","fixTime"},"device":{"uniqueId"}}
//   osmand   — OsmAnd protocol as sent by the Traccar Client app / OsmAnd / Traccar URL templates:
//              id|deviceid, lat, lon, speed (knots), bearing|heading|course, timestamp (unix s / ms / ISO)
//              as query string or form body; also the JSON body of Traccar Client 9+
//              {"device_id","location":{"timestamp","coords":{"latitude","longitude","speed"(m/s),"heading"}}}
//   generic  — {"device_id","lat","lng","speed_kmh","heading","recorded_at"} or an array of them
export const KNOTS_TO_KMH = 1.852;
export const MAX_POSITIONS = 100;

const numOrNull = (v) => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

export function parseTime(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number" || /^\d+(\.\d+)?$/.test(String(v))) {
    const n = Number(v); if (!Number.isFinite(n) || n <= 0) return null;
    return new Date(n > 1e12 ? n : n * 1000).toISOString();
  }
  const d = new Date(String(v)); return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// one normalized position, or { error }
export function normalize({ device_id, lat, lng, speed, speedUnit = "kmh", heading, time }) {
  const id = device_id === null || device_id === undefined ? "" : String(device_id).trim();
  if (!id || id.length > 100) return { error: "missing device id" };
  const la = numOrNull(lat), lo = numOrNull(lng);
  if (la === null || lo === null || la < -90 || la > 90 || lo < -180 || lo > 180) return { error: "invalid coordinates" };
  if (la === 0 && lo === 0) return { error: "no GPS fix" };
  let s = numOrNull(speed);
  if (s !== null) {
    s = speedUnit === "knots" ? s * KNOTS_TO_KMH : speedUnit === "ms" ? s * 3.6 : s;
    if (s < 0) s = null; else if (s > 500) return { error: "invalid speed" }; else s = Math.round(s * 10) / 10;
  }
  let h = numOrNull(heading);
  if (h !== null) { h = h < 0 ? null : Math.round(h) % 360; }
  return { device_id: id, lat: la, lng: lo, speed_kmh: s, heading: h, recorded_at: parseTime(time) };
}

function parseBody(raw, contentType) {
  if (!raw) return {};
  if (/json/i.test(contentType || "") || /^\s*[[{]/.test(raw)) { try { return JSON.parse(raw); } catch (e) { return { __invalid: true }; } }
  return Object.fromEntries(new URLSearchParams(raw));
}

/** -> { positions: [...], errors: [...] } or { error } */
export function parsePositions({ format, query = {}, raw = "", contentType = "" }) {
  const body = parseBody(raw, contentType);
  if (body.__invalid) return { error: "invalid JSON" };
  let items = [];
  if (format === "traccar") {
    const list = Array.isArray(body) ? body : [body];
    items = list.map((b) => { const p = (b && b.position) || {}, d = (b && b.device) || {};
      return { device_id: d.uniqueId ?? p.deviceUniqueId, lat: p.latitude, lng: p.longitude, speed: p.speed, speedUnit: "knots", heading: p.course, time: p.fixTime || p.deviceTime }; });
  } else if (format === "osmand") {
    if (body && body.location && body.location.coords) { // Traccar Client 9+ JSON
      const c = body.location.coords;
      items = [{ device_id: body.device_id, lat: c.latitude, lng: c.longitude, speed: c.speed, speedUnit: "ms", heading: c.heading, time: body.location.timestamp }];
    } else {
      const q = { ...query, ...(Array.isArray(body) ? {} : body) };
      items = [{ device_id: q.id ?? q.deviceid, lat: q.lat, lng: q.lon ?? q.lng, speed: q.speed, speedUnit: "knots", heading: q.bearing ?? q.heading ?? q.course, time: q.timestamp ?? q.time ?? q.fixtime }];
    }
  } else if (format === "generic" || !format) {
    const list = Array.isArray(body) ? body : Object.keys(body).length ? [body] : [query];
    items = list.map((b) => ({ device_id: b.device_id, lat: b.lat, lng: b.lng ?? b.lon, speed: b.speed_kmh, speedUnit: "kmh", heading: b.heading, time: b.recorded_at }));
  } else return { error: "unknown format" };
  if (items.length > MAX_POSITIONS) return { error: `at most ${MAX_POSITIONS} positions per request` };
  const positions = [], errors = [];
  for (const it of items) { const n = normalize(it); if (n.error) errors.push(n.error); else positions.push(n); }
  return { positions, errors };
}

/**
 * Sends positions to gps_ingest. rpc(name, args) -> { data, error }.
 * Stops on an authentication / plan error (every position would fail the same way).
 */
export async function ingest(positions, token, rpc) {
  const out = { accepted: 0, unknown_device: 0, rejected: 0, status: 200, error: null };
  for (const p of positions) {
    const { data, error } = await rpc("gps_ingest", { p_token: token, p_device_id: p.device_id, p_lat: p.lat, p_lng: p.lng,
      p_speed_kmh: p.speed_kmh, p_heading: p.heading, p_recorded_at: p.recorded_at });
    if (error) {
      if (error.code === "28000") { out.status = 401; out.error = "invalid token"; break; }
      if (error.code === "42501") { out.status = 403; out.error = "GPS is not included in the company's plan"; break; }
      out.rejected++; continue;
    }
    if (data === true) out.accepted++; else out.unknown_device++;
  }
  return out;
}
