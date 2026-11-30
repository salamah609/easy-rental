// GPS adapter: provider payload parsing, unit conversion, validation, and the ingest loop (mocked RPC).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePositions, normalize, parseTime, ingest, MAX_POSITIONS } from "../../supabase/pending/functions/gps-adapter/lib.js";

test("Traccar forwarding JSON: knots → km/h, course, fix time, device unique id", () => {
  const raw = JSON.stringify({ position: { deviceId: 7, latitude: 33.8938, longitude: 35.5018, speed: 27, course: 359.6, fixTime: "2026-11-30T08:00:00.000+00:00" },
    device: { id: 7, uniqueId: "861234567890", name: "Kia" } });
  const r = parsePositions({ format: "traccar", raw, contentType: "application/json" });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.positions[0], { device_id: "861234567890", lat: 33.8938, lng: 35.5018, speed_kmh: 50, heading: 0, recorded_at: "2026-11-30T08:00:00.000Z" });
});

test("OsmAnd / Traccar Client: query string, form body, unix seconds, and the JSON body of Traccar Client 9+", () => {
  const q = parsePositions({ format: "osmand", query: { id: "abc", lat: "33.9", lon: "35.5", speed: "10", bearing: "90", timestamp: "1796025600" } });
  assert.equal(q.positions[0].speed_kmh, 18.5);
  assert.equal(q.positions[0].heading, 90);
  assert.equal(q.positions[0].recorded_at, new Date(1796025600 * 1000).toISOString());
  const f = parsePositions({ format: "osmand", raw: "deviceid=abc&lat=33.9&lon=35.5&timestamp=1796025600000", contentType: "application/x-www-form-urlencoded" });
  assert.equal(f.positions[0].device_id, "abc"); assert.equal(f.positions[0].recorded_at, new Date(1796025600000).toISOString());
  const j = parsePositions({ format: "osmand", raw: JSON.stringify({ device_id: "abc", location: { timestamp: "2026-11-30T08:00:00Z", coords: { latitude: 33.9, longitude: 35.5, speed: 10, heading: 180 } } }) });
  assert.equal(j.positions[0].speed_kmh, 36, "m/s → km/h");
  assert.equal(j.positions[0].heading, 180);
});

test("generic JSON (single and batch) and validation", () => {
  const g = parsePositions({ format: "generic", raw: JSON.stringify([{ device_id: "a", lat: 1, lng: 2, speed_kmh: 60 }, { device_id: "b", lat: 95, lng: 2 }, { device_id: "c", lat: 0, lng: 0 }, { lat: 1, lng: 1 }]) });
  assert.equal(g.positions.length, 1);
  assert.deepEqual(g.errors, ["invalid coordinates", "no GPS fix", "missing device id"]);
  assert.equal(normalize({ device_id: "x", lat: 1, lng: 1, speed: 900 }).error, "invalid speed");
  assert.equal(normalize({ device_id: "x", lat: 1, lng: 1, speed: -1 }).speed_kmh, null, "negative speed (unknown) → null");
  assert.equal(parsePositions({ format: "generic", raw: "{bad" }).error, "invalid JSON");
  assert.equal(parsePositions({ format: "nope" }).error, "unknown format");
  const many = JSON.stringify(Array.from({ length: MAX_POSITIONS + 1 }, (_, i) => ({ device_id: "a", lat: 1, lng: 1 + i / 1000 })));
  assert.match(parsePositions({ format: "generic", raw: many }).error, /at most/);
  assert.equal(parseTime("not a date"), null); assert.equal(parseTime(""), null);
});

test("ingest: counts accepted / unknown devices, stops on bad token or plan", async () => {
  const calls = [];
  const rpc = async (name, a) => { calls.push(a); return a.p_device_id === "known" ? { data: true, error: null } : a.p_device_id === "bad" ? { data: null, error: { code: "P0001", message: "invalid timestamp" } } : { data: false, error: null }; };
  const ps = ["known", "other", "bad", "known"].map((d) => ({ device_id: d, lat: 1, lng: 1, speed_kmh: 5, heading: 10, recorded_at: null }));
  const r = await ingest(ps, "tok", rpc);
  assert.deepEqual([r.accepted, r.unknown_device, r.rejected, r.status], [2, 1, 1, 200]);
  assert.equal(calls[0].p_token, "tok"); assert.equal(calls[0].p_speed_kmh, 5);
  const r2 = await ingest(ps, "x", async () => ({ data: null, error: { code: "28000" } }));
  assert.deepEqual([r2.status, r2.accepted], [401, 0]);
  const r3 = await ingest(ps, "x", async () => ({ data: null, error: { code: "42501" } }));
  assert.equal(r3.status, 403);
});
