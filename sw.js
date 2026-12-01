// Service worker: caches the app shell so the app opens fast and installs on phones.
// Data requests to Supabase are never cached.
const CACHE = "easy-rental-v12";
const SHELL = [
  "./", "index.html", "book.html", "style.css", "i18n.js", "config.js",
  "js/calc.js", "js/core.js", "js/app.js", "js/fleet.js", "js/maintenance.js", "js/rentals.js", "js/docs.js", "js/installments.js", "js/billing.js", "js/maps.js",
  "js/calendar.js", "js/customers.js", "js/finance.js", "js/dashboard.js", "js/admin.js", "js/native.js", "js/book.js",
  "vendor/supabase.js", "vendor/qrcode.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  // Network first, fall back to cache when offline
  e.respondWith(
    fetch(e.request)
      .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("index.html")))
  );
});
