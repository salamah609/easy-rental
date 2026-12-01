// Android app (Capacitor) features. Loaded last; does nothing on the website.
//   files (PDF, CSV, QR)    -> saved to the app cache and handed to the Android share sheet (Files, Drive, WhatsApp, e-mail…)
//   printing                -> Android print dialog (WebPrint plugin in MainActivity; uses the page's print styles)
//   external links          -> in-app browser tab; wa.me opens WhatsApp, tel: is handled by Android
//   photos & documents      -> every photo/document field offers Camera, Gallery or Files; photos are resized before upload
//   app lock                -> optional fingerprint / screen-lock unlock on start and after a minute in the background
//   notifications           -> new alerts (overdue, unpaid, insurance, maintenance…) and pick-up / return reminders on the phone
//   back button, keyboard, status bar style, pull to refresh, refresh when the app comes back to the foreground
(() => {
"use strict";
const ER = window.ER, C = window.Capacitor;
if (!C || !C.isNativePlatform || !C.isNativePlatform()) return;
const S = ER.S, t = ER.t, tt = ER.tt, $ = ER.$;
const plugin = (name) => C.registerPlugin(name);
const Filesystem = plugin("Filesystem"), Share = plugin("Share"), Browser = plugin("Browser"), App = plugin("App"), WebPrint = plugin("WebPrint");
const Camera = plugin("Camera"), Notify = plugin("LocalNotifications"), Keyboard = plugin("Keyboard"), Bio = plugin("BiometricAuthNative"), Bars = plugin("SystemBars");
document.documentElement.classList.add("native-app");
const cancelled = (e) => /cancel/i.test(String((e && (e.message || e.errorMessage || e.code)) || e || ""));
const quiet = (p) => Promise.resolve(p).catch((e) => console.warn(e));

// ---------------------------------------------------------------- files, printing, links
const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] || "");
  r.onerror = () => reject(r.error || new Error(t("error")));
  r.readAsDataURL(blob);
});
ER.saveBlob = async (blob, filename) => {
  const name = String(filename || "file").replace(/[^\w.\-\u0600-\u06FF]+/g, "_").slice(0, 120);
  const { uri } = await Filesystem.writeFile({ path: name, data: await toBase64(blob), directory: "CACHE" });
  try { await Share.share({ title: name, files: [uri] }); } catch (e) { if (!cancelled(e)) throw e; }
};
ER.print = () => WebPrint.print({ name: document.title || t("appName") }).catch((e) => { if (!cancelled(e)) ER.fail(e); });
ER.openExternal = (url) => { Browser.open({ url }).catch(() => { location.href = url; }); };
document.addEventListener("click", (e) => {
  const a = e.target && e.target.closest && e.target.closest('a[target="_blank"]');
  if (!a || !/^https?:/i.test(a.getAttribute("href") || "")) return;
  e.preventDefault(); e.stopPropagation();
  ER.openExternal(a.href);
}, true);

// ---------------------------------------------------------------- photos and documents: camera, gallery or files
// Works for every <input type=file> of the web app (IDs, licences, vehicle photos, inspections, invoices…) without changing
// the forms: the chosen photos are put into the input exactly as if they had been picked, and the form's own code uploads them.
const PHOTO = { quality: 80, width: 1600, correctOrientation: true }; // ~300-600 KB instead of 5-10 MB camera originals
const pickRoot = () => $("#pickRoot") || Object.assign(document.body.appendChild(document.createElement("div")), { id: "pickRoot" });
const closePick = () => { pickRoot().innerHTML = ""; };
async function blobFromUrl(url) { const r = await fetch(url); return r.blob(); }
function putFiles(input, files) {
  const dt = new DataTransfer();
  if (input.multiple) for (const f of input.files) dt.items.add(f);
  for (const f of files) dt.items.add(f);
  input.files = dt.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}
const fileName = (ext) => `photo-${new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
async function fromCamera(input) {
  const p = await Camera.getPhoto({ ...PHOTO, source: "CAMERA", resultType: "dataUrl", saveToGallery: false, allowEditing: false });
  const blob = await blobFromUrl(p.dataUrl), ext = p.format === "png" ? "png" : "jpg";
  putFiles(input, [new File([blob], fileName(ext), { type: blob.type || "image/jpeg" })]);
}
async function fromGallery(input) {
  const { photos } = await Camera.pickImages({ ...PHOTO, limit: input.multiple ? 20 : 1 });
  const files = [];
  for (const p of photos || []) { const blob = await blobFromUrl(p.webPath); const ext = p.format === "png" ? "png" : "jpg"; files.push(new File([blob], fileName(ext), { type: blob.type || "image/jpeg" })); }
  if (files.length) putFiles(input, input.multiple ? files : files.slice(0, 1));
}
function choosePhoto(input) {
  const accept = (input.getAttribute("accept") || "").toLowerCase(), docsToo = !accept || /pdf|\*\/\*|application/.test(accept);
  pickRoot().innerHTML = `<div class="modal" data-pick="close" style="z-index:120"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="pickT">
    <div class="sheet-head"><h3 id="pickT">${tt("addPhotoTitle")}</h3><button class="x" data-pick="close" aria-label="${tt("close")}">×</button></div>
    <div class="sheet-body pick-list">
      <button class="btn sec" data-pick="camera">📷 ${tt("takePhoto")}</button>
      <button class="btn sec" data-pick="gallery">🖼️ ${tt("chooseGallery")}</button>
      ${docsToo ? `<button class="btn sec" data-pick="file">📄 ${tt("chooseFile")}</button>` : ""}
    </div></div></div>`;
  pickRoot().onclick = async (e) => {
    const b = e.target.closest("[data-pick]"); if (!b || (b.dataset.pick === "close" && e.target !== b && !e.target.closest("button"))) return;
    const how = b.dataset.pick; closePick();
    try {
      if (how === "camera") await fromCamera(input);
      else if (how === "gallery") await fromGallery(input);
      else if (how === "file") { input.dataset.nativeSkip = "1"; input.click(); }
    } catch (err) { if (!cancelled(err)) ER.fail(err); }
  };
  const first = $("#pickRoot [data-pick=camera]"); if (first) first.focus();
}
document.addEventListener("click", (e) => {
  const input = e.target;
  if (!(input instanceof HTMLInputElement) || input.type !== "file" || input.disabled) return;
  if (input.dataset.nativeSkip) { delete input.dataset.nativeSkip; return; } // "Choose a file": the normal Android file picker
  const accept = (input.getAttribute("accept") || "").toLowerCase();
  if (accept && !/image/.test(accept)) return; // documents only (no photos possible): normal picker
  e.preventDefault(); e.stopPropagation();
  choosePhoto(input);
}, true);

// ---------------------------------------------------------------- app lock (fingerprint / face / screen lock)
const LOCK_KEY = "er_app_lock", LOCK_AFTER_MS = 60 * 1000;
const lockEnabled = () => ER.lsGet(LOCK_KEY) === "1";
let backgroundAt = 0;
const authenticate = () => Bio.internalAuthenticate({ reason: t("lockReason"), androidTitle: t("lockReason"), androidSubtitle: t("appName"),
  cancelTitle: t("cancel"), allowDeviceCredential: true, androidConfirmationRequired: false });
function hideLock() { const d = $("#appLock"); if (d) d.remove(); }
async function tryUnlock() { try { await authenticate(); hideLock(); } catch (e) { if (!cancelled(e)) console.warn("unlock", e); } }
function showLock() {
  if ($("#appLock")) return;
  const d = document.createElement("div"); d.id = "appLock"; d.className = "app-lock"; d.setAttribute("role", "dialog"); d.setAttribute("aria-modal", "true");
  d.innerHTML = `<div class="lock-card"><div class="lock-icon" aria-hidden="true">🔒</div><h2>${tt("appLockedTitle")}</h2><p>${tt("appLockedHint")}</p>
    <button class="btn" id="lockUnlock">${tt("unlock")}</button><button class="linkbtn" id="lockSignOut">${tt("logout")}</button></div>`;
  document.body.appendChild(d);
  $("#lockUnlock").onclick = tryUnlock;
  $("#lockSignOut").onclick = async () => { hideLock(); await quiet(ER.actions.logout()); };
  tryUnlock();
}
if (lockEnabled()) { // cover the app before anything is shown; only stays if someone is signed in
  showLock();
  ER.sb.auth.getSession().then(({ data }) => { if (!data || !data.session) hideLock(); }).catch(() => {});
}

// ---------------------------------------------------------------- notifications on the phone
const PUSH_KEY = "er_phone_notifications", SEEN_KEY = "er_notified", REMINDER_BASE = 500000;
const pushEnabled = () => ER.lsGet(PUSH_KEY) !== "0";
const idOf = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h) % 400000 + 1; };
async function notifPermission(ask) {
  const p = await Notify.checkPermissions();
  if (p.display === "granted") return true;
  if (!ask || p.display === "denied") return false;
  return (await Notify.requestPermissions()).display === "granted";
}
let channelReady = false;
async function channel() {
  if (channelReady) return;
  await quiet(Notify.createChannel({ id: "alerts", name: t("nav_notifications"), description: t("phoneNotificationsHint"), importance: 4, visibility: 1, vibration: true }));
  channelReady = true;
}
const plain = (s) => String(s || "").replace(/<[^>]*>/g, "");
const muted = () => new Set((S.prefs && S.prefs.muted_types) || []);
let syncTimer = null;
ER.syncPhoneNotifications = () => { clearTimeout(syncTimer); syncTimer = setTimeout(() => quiet(syncNotifications()), 1500); };
async function syncNotifications() {
  if (!S.company || !S.session) return;
  const pending = ((await quiet(Notify.getPending())) || {}).notifications || [];
  const ours = pending.filter((n) => n.id >= REMINDER_BASE);
  if (!pushEnabled() || !(await notifPermission(false))) { if (ours.length) await quiet(Notify.cancel({ notifications: ours.map((n) => ({ id: n.id })) })); return; }
  await channel();
  const mute = muted(), now = Date.now();
  // 1. new alerts from the server (overdue rentals and payments, insurance, licences, oil change and maintenance due…)
  let seen; try { seen = JSON.parse(ER.lsGet(SEEN_KEY) || "null"); } catch { seen = null; }
  const open = (S.notifications || []).filter((n) => !n.resolved_at && !mute.has(n.type));
  if (seen === null) { ER.lsSet(SEEN_KEY, JSON.stringify(open.map((n) => n.id).slice(-400))); } // first run: today's list is not "new"
  else {
    const fresh = open.filter((n) => !seen.includes(n.id) && now - new Date(n.created_at).getTime() < 3 * 86400000).slice(0, 6);
    if (fresh.length) {
      // an alert type this version does not know yet still gets a readable title and text
      const title = (n) => (ER.has("ntype_" + n.type) ? t("ntype_" + n.type) : t("appName")), body = (n) => (ER.has("nt_" + n.type) ? plain(ER.notifText(n)) : t("nav_notifications"));
      await quiet(Notify.schedule({ notifications: fresh.map((n) => ({ id: idOf(n.id), channelId: "alerts", title: title(n), body: body(n),
        smallIcon: "ic_stat_notify", iconColor: "#1D4ED8", extra: { route: "notifications" } })) }));
      ER.lsSet(SEEN_KEY, JSON.stringify(seen.concat(fresh.map((n) => n.id)).slice(-400)));
    }
  }
  // 2. reminders one hour before each pick-up and return (fire even when the app is closed)
  const reminders = [];
  for (const r of S.open || []) {
    const car = ER.carById(r.car_id) || {}, vars = { n: r.contract_no, customer: r.customer_name, car: `${ER.carName(car)} ${car.plate || ""}`.trim() };
    if (r.status === "reserved" && !mute.has("pickup_upcoming")) reminders.push({ at: new Date(r.pickup_at).getTime() - 3600e3, key: "p:" + r.id, title: t("reminderPickup"), body: t("reminderBody", vars), route: "rentals/" + r.id });
    if (r.status === "active" && !mute.has("return_today")) reminders.push({ at: new Date(r.return_due_at).getTime() - 3600e3, key: "r:" + r.id, title: t("reminderReturn"), body: t("reminderBody", vars), route: "rentals/" + r.id });
  }
  const upcoming = reminders.filter((x) => x.at > now + 60e3).sort((a, b) => a.at - b.at).slice(0, 60);
  if (ours.length) await quiet(Notify.cancel({ notifications: ours.map((n) => ({ id: n.id })) }));
  if (upcoming.length) await quiet(Notify.schedule({ notifications: upcoming.map((x) => ({ id: REMINDER_BASE + idOf(x.key), channelId: "alerts", title: x.title, body: x.body,
    schedule: { at: new Date(x.at), allowWhileIdle: true }, smallIcon: "ic_stat_notify", iconColor: "#1D4ED8", extra: { route: x.route } })) }));
}
Notify.addListener("localNotificationActionPerformed", ({ notification }) => {
  const r = notification && notification.extra && notification.extra.route; if (r && S.company) location.hash = "#/" + r;
});
// keep phone notifications in step with the app's data
const loadNotifications = ER.loadNotifications;
ER.loadNotifications = async (...a) => { const r = await loadNotifications(...a); ER.syncPhoneNotifications(); return r; };

// ---------------------------------------------------------------- settings (My account): app lock and phone notifications
ER.nativeAccountFields = () => `<fieldset class="native-settings"><legend>${tt("thisPhone")}</legend>
  <label class="check"><input type="checkbox" data-change="appLock" ${lockEnabled() ? "checked" : ""}> ${tt("appLockSetting")}</label>
  <p class="muted small">${tt("appLockHint")}</p>
  <label class="check"><input type="checkbox" data-change="phoneNotifications" ${pushEnabled() ? "checked" : ""}> ${tt("phoneNotifications")}</label>
  <p class="muted small">${tt("phoneNotificationsHint")}</p></fieldset>`;
ER.changes.appLock = async (el) => {
  if (!el.checked) { ER.lsSet(LOCK_KEY, null); ER.toast(t("saved"), "ok"); return; }
  const b = await Bio.checkBiometry().catch(() => ({}));
  if (!b.isAvailable && !b.deviceIsSecure) { el.checked = false; ER.toast(t("bioUnavailable"), "bad"); return; }
  try { await authenticate(); ER.lsSet(LOCK_KEY, "1"); ER.toast(t("saved"), "ok"); } catch { el.checked = false; }
};
ER.changes.phoneNotifications = async (el) => {
  if (el.checked && !(await notifPermission(true))) { el.checked = false; ER.toast(t("notifDenied"), "bad"); return; }
  ER.lsSet(PUSH_KEY, el.checked ? "1" : "0"); ER.toast(t("saved"), "ok"); ER.syncPhoneNotifications();
};

// ---------------------------------------------------------------- app lifecycle
App.addListener("appStateChange", ({ isActive }) => {
  if (!isActive) { backgroundAt = Date.now(); return; }
  if (lockEnabled() && S.session && backgroundAt && Date.now() - backgroundAt > LOCK_AFTER_MS) showLock();
  ER.refreshIfIdle(); // changes made on another device while the app was in the background
});
// first sign-in on this phone: ask once for notification permission (Android 13+)
let asked = false;
const askOnce = setInterval(() => {
  if (!S.company || asked) return;
  asked = true; clearInterval(askOnce);
  if (pushEnabled() && ER.lsGet("er_notif_asked") !== "1") { ER.lsSet("er_notif_asked", "1"); notifPermission(true).then(() => ER.syncPhoneNotifications()).catch(() => {}); }
  else ER.syncPhoneNotifications();
}, 2000);

// Android back button / gesture
App.addListener("backButton", ({ canGoBack }) => {
  if ($("#appLock")) { App.minimizeApp(); return; }
  if ($("#pickRoot .modal")) { closePick(); return; }
  const confirmNo = document.querySelector("#confirmRoot button[data-act=confirmNo]");
  if (confirmNo) { confirmNo.click(); return; }
  if ($("#modalRoot .modal")) { ER.closeSheet(); return; }
  const menu = document.querySelector("details.menu[open]"); if (menu) { menu.open = false; return; }
  if (S.navOpen) { S.navOpen = false; ER.render(); return; }
  if (canGoBack && location.hash && !/^#\/?(dashboard)?$/.test(location.hash)) { history.back(); return; }
  App.minimizeApp();
});

// keyboard: keep the field being typed in visible above the keyboard
Keyboard.addListener("keyboardDidShow", () => {
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) setTimeout(() => a.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
});

// status bar and navigation bar icons follow the light / dark theme
const barsStyle = () => {
  const th = document.documentElement.dataset.theme;
  const dark = th === "dark" || (!th && window.matchMedia("(prefers-color-scheme: dark)").matches);
  quiet(Bars.setStyle({ style: dark ? "DARK" : "LIGHT" }));
};
barsStyle();
new MutationObserver(barsStyle).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", barsStyle);

// pull down at the top of a page to refresh
const ptr = document.body.appendChild(Object.assign(document.createElement("div"), { className: "ptr", innerHTML: ER.icon ? ER.icon("refresh", 20) : "↻" }));
ptr.setAttribute("aria-hidden", "true");
let startY = null, pulled = 0;
document.addEventListener("touchstart", (e) => {
  startY = window.scrollY <= 0 && S.company && !ER.sheetOpen() && !$("#appLock") && e.touches.length === 1 && !e.target.closest(".tbl-scroll, .cal-scroll, .map, .subtabs, .settings-nav, textarea") ? e.touches[0].clientY : null;
  pulled = 0;
}, { passive: true });
document.addEventListener("touchmove", (e) => {
  if (startY === null) return;
  pulled = Math.max(0, e.touches[0].clientY - startY);
  if (pulled > 10) { ptr.classList.add("show"); ptr.style.transform = `translateY(${Math.min(pulled / 2, 70) - 60}px) rotate(${pulled * 2}deg)`; }
}, { passive: true });
document.addEventListener("touchend", async () => {
  if (startY === null) return;
  startY = null;
  if (pulled < 110) { ptr.classList.remove("show"); return; }
  ptr.classList.add("spin"); ptr.style.transform = "translateY(10px)";
  try { ER.invalidate(); await ER.reload(); } catch (e) { ER.fail(e); }
  ptr.classList.remove("spin", "show");
});
})();
