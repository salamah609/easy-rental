// Android app (Capacitor) adapters. Loaded last; does nothing on the website.
// Replaces the platform hooks from core.js with native equivalents:
//   files (PDF, CSV, QR)  -> saved to the app cache and handed to the Android share sheet (Save to Files, Drive, WhatsApp, e-mail…)
//   printing              -> Android print dialog (WebPrint plugin in MainActivity; uses the page's print styles)
//   external links        -> in-app browser tab (Custom Tab); wa.me opens WhatsApp, tel: is handled by Android
//   back button           -> closes the open dialog / menu first, then goes back, then minimises the app
(() => {
"use strict";
const ER = window.ER, C = window.Capacitor;
if (!C || !C.isNativePlatform || !C.isNativePlatform()) return;
const plugin = (name) => C.registerPlugin(name);
const Filesystem = plugin("Filesystem"), Share = plugin("Share"), Browser = plugin("Browser"), App = plugin("App"), WebPrint = plugin("WebPrint");
document.documentElement.classList.add("native-app");

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] || "");
  r.onerror = () => reject(r.error || new Error(ER.t("error")));
  r.readAsDataURL(blob);
});
const cancelled = (e) => /cancel/i.test(String((e && (e.message || e.errorMessage)) || e || ""));

// files: write to the app's cache (private, cleared by Android when needed) and open the share sheet
ER.saveBlob = async (blob, filename) => {
  const name = String(filename || "file").replace(/[^\w.\-\u0600-\u06FF]+/g, "_").slice(0, 120);
  const { uri } = await Filesystem.writeFile({ path: name, data: await toBase64(blob), directory: "CACHE" });
  try { await Share.share({ title: name, files: [uri] }); } catch (e) { if (!cancelled(e)) throw e; }
};

ER.print = () => WebPrint.print({ name: document.title || ER.t("appName") }).catch((e) => { if (!cancelled(e)) ER.fail(e); });

ER.openExternal = (url) => { Browser.open({ url }).catch(() => { location.href = url; }); };
// links that open a new tab on the website (maps, booking page, photos, documents) open in the in-app browser
document.addEventListener("click", (e) => {
  const a = e.target && e.target.closest && e.target.closest('a[target="_blank"]');
  if (!a || !/^https?:/i.test(a.getAttribute("href") || "")) return;
  e.preventDefault(); e.stopPropagation();
  ER.openExternal(a.href);
}, true);

// Android back button / gesture
App.addListener("backButton", ({ canGoBack }) => {
  const confirmNo = document.querySelector("#confirmRoot button[data-act=confirmNo]");
  if (confirmNo) { confirmNo.click(); return; }
  if (document.querySelector("#modalRoot .modal")) { ER.closeSheet(); return; }
  const menu = document.querySelector("details.menu[open]"); if (menu) { menu.open = false; return; }
  if (ER.S.navOpen) { ER.S.navOpen = false; ER.render(); return; }
  if (canGoBack && location.hash && !/^#\/?(dashboard)?$/.test(location.hash)) { history.back(); return; }
  App.minimizeApp();
});
})();
