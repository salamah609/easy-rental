// In-app maps (Leaflet + OpenStreetMap tiles, loaded on demand) and the fleet tracking page.
// Positions come only from vehicle_locations (written by gps_ingest / the gps-adapter function); nothing is simulated.
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc;
const STALE_MIN = 30, REFRESH_MS = 30000;
const STATUS_COLOR = { rented: "#2563eb", available: "#16a34a", reserved: "#9333ea", maintenance: "#d97706", out_of_service: "#dc2626" };

let leaflet;
ER.loadLeaflet = () => leaflet || (leaflet = new Promise((res, rej) => {
  if (window.L) return res(window.L);
  const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/leaflet/leaflet.css"; document.head.appendChild(css);
  const s = document.createElement("script"); s.src = "vendor/leaflet/leaflet.js";
  s.onload = () => res(window.L); s.onerror = () => { leaflet = null; rej(new Error(t("error"))); };
  document.head.appendChild(s);
}));

// <div class="map" data-map='{"points":[{lat,lng,label,sub,color,href}],"track":[[lat,lng],…]}'> — mounted after each render
ER.mapBox = (spec, cls = "") => `<div class="map ${cls}" role="region" aria-label="${tt("map")}" data-map="${esc(JSON.stringify(spec))}"><p class="muted small map-loading">${tt("loading")}</p></div>`;
ER.mountMaps = async () => {
  const els = ER.$$(".map[data-map]:not([data-mounted])"); if (!els.length) return;
  let L; try { L = await ER.loadLeaflet(); } catch { els.forEach((el) => { el.innerHTML = `<p class="muted small">${tt("mapUnavailable")}</p>`; }); return; }
  for (const el of els) {
    if (!el.isConnected || el.dataset.mounted) continue;
    el.dataset.mounted = "1"; el.innerHTML = "";
    let spec; try { spec = JSON.parse(el.dataset.map); } catch { continue; }
    const map = L.map(el, { scrollWheelZoom: false, attributionControl: true, zoomControl: false });
    L.control.zoom({ zoomInTitle: ER.t("zoomIn"), zoomOutTitle: ER.t("zoomOut") }).addTo(map); // labels in the interface language
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
    const bounds = [];
    if (spec.track && spec.track.length > 1) { L.polyline(spec.track, { color: "#2563eb", weight: 3, opacity: 0.7 }).addTo(map); bounds.push(...spec.track); }
    for (const p of spec.points || []) {
      const m = L.circleMarker([p.lat, p.lng], { radius: 9, color: "#fff", weight: 2, fillColor: p.color || "#2563eb", fillOpacity: 0.95 }).addTo(map);
      m.bindPopup(`<b>${esc(p.label || "")}</b>${p.sub ? `<br>${esc(p.sub)}` : ""}${p.href ? `<br><a href="${esc(p.href)}">${tt("details")}</a>` : ""}`);
      if (p.title) m.bindTooltip(esc(p.title));
      bounds.push([p.lat, p.lng]);
    }
    if (bounds.length > 1) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 }); else if (bounds.length) map.setView(bounds[0], 15); else map.setView([33.89, 35.5], 9);
    el._map = map;
  }
};

const minutesAgo = (iso) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
ER.agoText = (iso) => { const m = minutesAgo(iso); return m < 1 ? t("justNow") : m < 60 ? t("minutesAgo", { n: m }) : m < 1440 ? t("hoursAgo", { n: Math.round(m / 60) }) : t("daysAgo", { n: Math.round(m / 1440) }); };

// ---------------------------------------------------------------- fleet tracking page
async function latestPositions(cars) {
  const out = {};
  for (let i = 0; i < cars.length; i += 10) { // newest point per car (index car_id, recorded_at desc), 10 at a time
    const res = await Promise.all(cars.slice(i, i + 10).map((c) => sb.from("vehicle_locations").select("car_id, lat, lng, speed_kmh, heading, recorded_at")
      .eq("company_id", S.company.id).eq("car_id", c.id).order("recorded_at", { ascending: false }).limit(1)));
    res.forEach((r) => { const row = (ER.check(r) || [])[0]; if (row) out[row.car_id] = row; });
  }
  return out;
}
function viewTracking() {
  const head = `<div class="page-head"><h1>${tt("nav_tracking")}</h1>${S.trackingAt ? `<span class="muted small">${tt("updated")} ${ER.fmtTime(S.trackingAt)}</span>` : ""}
    <button class="btn sm sec" data-act="trackingRefresh">⟳ ${tt("refresh")}</button></div>`;
  if (!ER.hasFeature("gps")) return head + ER.empty(t("errPlanFeature"));
  const cars = S.cars.filter((c) => c.gps_device_id && c.status !== "sold" && (!S.branchFilter || c.branch_id === S.branchFilter));
  if (!cars.length) return head + ER.empty(t("gpsNoTrackedCars"), ER.can("settings.manage") ? `<a class="btn sm" href="${ER.href("settings/integrations")}">${tt("integrations")}</a>` : "");
  const { data, loading } = ER.useAsync("tracking", async () => { const d = await latestPositions(cars); S.trackingAt = new Date().toISOString(); return d; });
  if (loading && !data) return head + ER.loading();
  const pos = (data && !data.__error) ? data : {};
  const rows = cars.map((c) => ({ car: c, p: pos[c.id] || null }));
  const located = rows.filter((r) => r.p);
  const spec = { points: located.map(({ car, p }) => ({ lat: p.lat, lng: p.lng, color: STATUS_COLOR[car.status] || "#64748b", label: `${ER.carName(car)} — ${car.plate}`,
    title: car.plate, sub: `${t("st_" + car.status)} · ${p.speed_kmh !== null ? p.speed_kmh + " km/h · " : ""}${ER.agoText(p.recorded_at)}`, href: ER.href(`vehicles/${car.id}/gps`) })) };
  const stale = located.filter(({ p }) => minutesAgo(p.recorded_at) > STALE_MIN).length;
  return `${head}<div class="kpis xs">${ER.kpi(t("trackedVehicles"), cars.length)}${ER.kpi(t("moving"), located.filter(({ p }) => (p.speed_kmh || 0) > 5).length)}
      ${ER.kpi(t("noSignal"), cars.length - located.length + stale, { cls: cars.length - located.length + stale ? "neg" : "" })}</div>
    ${located.length ? ER.mapBox(spec, "map-lg") : `<div class="banner">${tt("gpsNoData")}</div>`}
    ${ER.table("tracking", { rows, rowId: (r) => r.car.id, defaultSort: ["seen", -1],
      cols: [{ key: "car", label: t("vehicle"), sort: (r) => ER.carName(r.car), render: (r) => `<a href="${ER.href(`vehicles/${r.car.id}/gps`)}"><b>${esc(ER.carName(r.car))}</b></a> <span class="muted" dir="ltr">${esc(r.car.plate)}</span>` },
        { key: "status", label: t("status"), sort: (r) => r.car.status, render: (r) => ER.badge(r.car.status === "rented" ? "new" : r.car.status === "available" ? "ok" : "due", t("st_" + r.car.status)) },
        { key: "seen", label: t("lastSeen"), sort: (r) => (r.p ? r.p.recorded_at : ""), render: (r) => (r.p ? `${ER.fmtDateTime(r.p.recorded_at)} <span class="muted small">(${esc(ER.agoText(r.p.recorded_at))})</span>${minutesAgo(r.p.recorded_at) > STALE_MIN ? " " + ER.badge("expired", t("noSignal")) : ""}` : ER.badge("expired", t("noSignal"))) },
        { key: "speed", label: t("speed"), cls: "num", sort: (r) => (r.p ? r.p.speed_kmh || 0 : -1), render: (r) => (r.p && r.p.speed_kmh !== null ? `<span dir="ltr">${esc(r.p.speed_kmh)} km/h</span>` : "—") },
        { key: "where", label: t("coordinates"), sort: false, render: (r) => (r.p ? `<a dir="ltr" href="https://www.openstreetmap.org/?mlat=${r.p.lat}&mlon=${r.p.lng}#map=16/${r.p.lat}/${r.p.lng}" target="_blank" rel="noopener">${r.p.lat.toFixed(5)}, ${r.p.lng.toFixed(5)}</a>` : "—") }] })}
    <p class="muted small">${tt("trackingHint")}</p>`;
}
let timer = null;
ER.views.tracking = {
  render: viewTracking,
  after: () => {
    clearInterval(timer);
    timer = setInterval(() => { // live refresh while the page is open and no dialog is in use
      if (S.route.name !== "tracking") { clearInterval(timer); timer = null; return; }
      if (document.hidden || document.querySelector(".sheet") ) return;
      ER.invalidate("tracking"); ER.render();
    }, REFRESH_MS);
  },
};
ER.actions.trackingRefresh = () => { ER.invalidate("tracking"); ER.render(); };
})();
