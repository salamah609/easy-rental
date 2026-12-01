// Inspections (pick-up / return, comparison, PDF report) and contracts (templates, versions, signatures, PDF).
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc, num = ER.num, calc = ER.calc;

const ACCESSORIES = ["spare_tire", "jack", "warning_triangle", "first_aid", "fire_extinguisher", "registration_docs", "child_seat", "phone_charger", "floor_mats", "second_key"];
const ZONES = ["front_bumper", "rear_bumper", "hood", "roof", "trunk", "windshield", "left_front", "left_rear", "right_front", "right_rear", "wheels", "mirrors", "lights", "interior"];
const DTYPES = ["scratch", "dent", "crack", "broken", "paint", "stain", "other"];
const dmgText = (d) => (typeof d === "string" ? d : [t("zone_" + d.zone), t("dmg_" + d.type), d.note].filter(Boolean).join(" – "));
const dmgKey = (d) => (typeof d === "string" ? d.trim().toLowerCase() : `${d.zone}|${d.type}`);

// ---------------------------------------------------------------- inspection form
ER.inspectionForm = async (rentalId, kind, opts = {}) => {
  const r = ER.check(await sb.from("rentals").select("*").eq("id", rentalId).single());
  const car = ER.carById(r.car_id) || {};
  const existing = ER.check(await sb.from("inspections").select("*").eq("rental_id", rentalId).eq("kind", kind).maybeSingle());
  const i = existing || { odometer_km: kind === "pickup" ? car.odometer_km : null, fuel_level: kind === "pickup" ? car.fuel_level : null,
    damages: kind === "pickup" ? (car.damages || []).map((d) => (typeof d === "string" ? { zone: "other", type: "other", note: d } : d)) : [],
    accessories: Object.fromEntries(ACCESSORIES.slice(0, 6).map((a) => [a, true])) };
  ER._insp = { r, kind, damages: (i.damages || []).map((d) => (typeof d === "string" ? { zone: "", type: "other", note: d } : d)), existing };
  ER.sheet(`${t("insp_" + kind)} — #${r.contract_no}`, `<form class="form" id="inspForm" data-rental="${esc(r.id)}" data-kind="${kind}" data-activate="${opts.activate ? 1 : 0}">
    <p>${ER.carLabel(car)} · ${esc(r.customer_name)}</p>
    <div class="grid3">
      ${ER.field(t("dateTime"), `<input type="datetime-local" name="performed_at" required value="${ER.toLocalInput(i.performed_at || new Date().toISOString())}">`, { req: true })}
      ${ER.field(t("odometer"), `<input type="number" name="odometer_km" min="0" required value="${esc(i.odometer_km ?? "")}">`, { req: true })}
      ${ER.field(t("fuel") + " (0–8)", `<input type="number" name="fuel_level" min="0" max="8" required value="${esc(i.fuel_level ?? "")}">`, { req: true })}
      ${ER.field(t("exterior"), ER.select("exterior_condition", ["excellent", "good", "fair", "poor"].map((c) => [c, t("cond_" + c)]), i.exterior_condition || "good"))}
      ${ER.field(t("interior"), ER.select("interior_condition", ["excellent", "good", "fair", "poor"].map((c) => [c, t("cond_" + c)]), i.interior_condition || "good"))}
    </div>
    <div class="f"><span>${tt("damagesScratchesDents")}</span>
      <div id="dmgList" class="chips"></div>
      <div class="grid3 dmg-add">${ER.select("dmg_zone", ZONES.map((z) => [z, t("zone_" + z)]), "front_bumper", `aria-label="${tt("zone")}"`)}
        ${ER.select("dmg_type", DTYPES.map((z) => [z, t("dmg_" + z)]), "scratch", `aria-label="${tt("type")}"`)}
        <div class="row gap-s"><input name="dmg_note" maxlength="80" placeholder="${tt("note")}" aria-label="${tt("note")}"><button type="button" class="btn sm sec" data-act="dmgAdd">＋</button></div></div></div>
    <div class="f"><span>${tt("accessoriesEquipment")}</span><div class="checks">${ACCESSORIES.map((a) => `<label class="check"><input type="checkbox" name="acc" value="${a}" ${i.accessories && i.accessories[a] ? "checked" : ""}> ${tt("acc_" + a)}</label>`).join("")}</div></div>
    ${ER.field(t("photos"), `<input type="file" name="photos" accept="image/*" multiple capture="environment">`, { hint: t("photoAngles") + (existing && existing.photos.length ? ` · ${existing.photos.length} ${t("photosSaved")}` : "") })}
    ${opts.activate && new Date(r.pickup_at) > new Date() ? `<label class="check"><input type="checkbox" name="start_now" checked> ${tt("earlyHandover", { time: ER.fmtDateTimeText(r.pickup_at) })}</label>` : ""}
    ${ER.sigBlock("sigInsp", t("customerSignature"))}
    ${ER.field(t("notes"), `<textarea name="notes" maxlength="2000">${esc(i.notes || "")}</textarea>`)}
    <p class="form-err hidden" role="alert"></p>
    <div class="row end sticky-actions"><button type="button" class="btn sec" data-act="close">${tt("cancel")}</button><button class="btn" type="submit">${tt(opts.activate ? "saveAndHandOver" : "save")}</button></div>
  </form>`, { wide: true, after: () => { ER.initPads(); drawDamages(); } });
};
function drawDamages() {
  const box = ER.$("#dmgList"); if (!box) return;
  box.innerHTML = ER._insp.damages.map((d, i) => `<span class="chip on">${esc(dmgText(d))} <button type="button" class="x-mini" data-act="dmgDel" data-i="${i}" aria-label="${tt("remove")}">×</button></span>`).join("") || `<span class="muted small">${tt("noDamages")}</span>`;
}
ER.actions.dmgAdd = () => { const f = ER.$("#inspForm"); ER._insp.damages.push({ zone: f.dmg_zone.value, type: f.dmg_type.value, note: f.dmg_note.value.trim() }); f.dmg_note.value = ""; drawDamages(); };
ER.actions.dmgDel = (el) => { ER._insp.damages.splice(Number(el.dataset.i), 1); drawDamages(); };
ER.actions.handover = (el) => ER.inspectionForm(el.dataset.id, "pickup", { activate: true });
ER.actions.inspect = (el) => ER.inspectionForm(el.dataset.id, el.dataset.kind, {});

ER.forms.inspForm = async (f) => {
  const { r, kind, damages, existing } = ER._insp;
  const photos = existing ? [...existing.photos] : [];
  for (const file of Array.from(f.photos.files).slice(0, 20)) photos.push(await ER.upload(file, { entityType: "inspection", entityId: r.id, kind: "photo", record: false }));
  const sig = ER.pads.sigInsp && ER.pads.sigInsp.value();
  const row = { company_id: S.company.id, rental_id: r.id, car_id: r.car_id, kind, performed_at: ER.fromLocalInput(f.performed_at.value),
    odometer_km: ER.optNum(f.odometer_km.value), fuel_level: ER.optNum(f.fuel_level.value), exterior_condition: f.exterior_condition.value,
    interior_condition: f.interior_condition.value, damages, accessories: Object.fromEntries(ACCESSORIES.map((a) => [a, !!f.querySelector(`input[name=acc][value=${a}]`).checked])),
    photos: photos.slice(0, 40), employee_id: S.user.id, employee_name: S.membership.display_name || S.user.email, notes: ER.optStr(f.notes.value) };
  if (sig) row.customer_signature = sig;
  const car = ER.carById(r.car_id);
  if (row.odometer_km !== null && car && car.odometer_km !== null && kind === "pickup" && row.odometer_km < car.odometer_km - 5) {
    if (!(await ER.confirm({ title: t("odometerLower"), message: t("odometerLowerMsg", { km: ER.fmtNum(car.odometer_km) }) }))) return;
  }
  if (existing) ER.check(await sb.from("inspections").update(row).eq("id", existing.id)); else ER.check(await sb.from("inspections").insert(row));
  if (kind === "pickup") {
    const upd = { out_km: row.odometer_km, out_fuel: row.fuel_level, out_damages: damages.map(dmgText) };
    if (f.dataset.activate === "1" && r.status === "reserved") {
      upd.status = "active";
      // early hand-over: the rental period starts when the car actually leaves (price unchanged)
      if (f.start_now && f.start_now.checked && row.performed_at < r.pickup_at) upd.pickup_at = row.performed_at;
    }
    ER.check(await sb.from("rentals").update(upd).eq("id", r.id));
  }
  ER.closeSheet(); ER.toast(t(f.dataset.activate === "1" ? "handedOver" : "saved"), "ok"); ER.invalidate(); await ER.reload();
};

// ---------------------------------------------------------------- inspection panel (comparison)
ER.inspectionPanel = (r) => {
  const key = "insp:" + r.id;
  const { data, loading } = ER.useAsync(key, async () => {
    const rows = ER.check(await sb.from("inspections").select("*").eq("rental_id", r.id));
    const paths = rows.flatMap((x) => x.photos || []);
    return { rows, urls: await ER.signedUrls(paths) };
  });
  if (loading) return ER.loading();
  if (!data || data.__error) return "";
  const pick = data.rows.find((x) => x.kind === "pickup"), ret = data.rows.find((x) => x.kind === "return");
  const can = ER.canWrite("inspections.manage");
  const pickKeys = new Set(((pick && pick.damages) || []).map(dmgKey));
  const col = (i, kind) => !i ? `<div class="card"><h3>${tt("insp_" + kind)}</h3><p class="muted">${tt("notDoneYet")}</p>
      ${can && (kind === "pickup" ? ["reserved", "active"].includes(r.status) : r.status === "returned") ? `<button class="btn sm" data-act="inspect" data-id="${esc(r.id)}" data-kind="${kind}">＋ ${tt("insp_" + kind)}</button>` : ""}</div>`
    : `<div class="card"><div class="row between"><h3>${tt("insp_" + kind)}</h3>${can ? `<button class="btn xs sec" data-act="inspect" data-id="${esc(r.id)}" data-kind="${kind}">✏️</button>` : ""}</div>${ER.kv([
      [t("dateTime"), ER.fmtDateTime(i.performed_at)], [t("odometer"), `<span dir="ltr">${ER.fmtNum(i.odometer_km)}</span>`], [t("fuel"), ER.fuelBar(i.fuel_level)],
      [t("exterior"), i.exterior_condition ? tt("cond_" + i.exterior_condition) : "—"], [t("interior"), i.interior_condition ? tt("cond_" + i.interior_condition) : "—"],
      [t("damages"), (i.damages || []).length ? `<ul class="plain">${i.damages.map((d) => `<li class="${kind === "return" && !pickKeys.has(dmgKey(d)) ? "neg" : ""}">${esc(dmgText(d))}${kind === "return" && !pickKeys.has(dmgKey(d)) ? ` <b>(${tt("new")})</b>` : ""}</li>`).join("")}</ul>` : "—"],
      [kind === "pickup" ? t("accessoriesEquipment") : t("missingAccessories"), Object.entries(i.accessories || {}).filter(([, v]) => (kind === "pickup" ? v : !v)).map(([k]) => tt("acc_" + k)).join(", ") || "—"],
      ...(kind === "return" ? [[t("charges"), ER.money(num(i.extra_charges) + num(i.late_fee))]] : []),
      [t("employee"), esc(i.employee_name || "—")], [t("notes"), esc(i.notes || "—")],
    ])}
    ${(i.photos || []).length ? `<div class="photos">${i.photos.map((p) => data.urls[p] ? `<a href="${esc(data.urls[p])}" target="_blank" rel="noopener"><img src="${esc(data.urls[p])}" alt="${tt("photo")}" loading="lazy"></a>` : "").join("")}</div>` : ""}
    ${i.customer_signature ? `<div class="muted small">${tt("customerSignature")}</div><img class="sig-img" src="${esc(i.customer_signature)}" alt="${tt("customerSignature")}">` : ""}</div>`;
  let cmp = "";
  if (pick && ret) {
    const drove = num(ret.odometer_km) - num(pick.odometer_km), fuelD = num(ret.fuel_level) - num(pick.fuel_level);
    const newD = (ret.damages || []).filter((d) => !pickKeys.has(dmgKey(d)));
    cmp = `<div class="card cmp"><h3>${tt("beforeAfter")}</h3><div class="kpis xs">
      ${ER.kpi(t("kmDriven"), `<span dir="ltr">${ER.fmtNum(drove)} km</span>`)}${ER.kpi(t("fuelDiff"), `${fuelD > 0 ? "+" : ""}${fuelD}/8`, { cls: fuelD < 0 ? "neg" : "" })}
      ${ER.kpi(t("newDamages"), newD.length, { cls: newD.length ? "neg" : "pos" })}${ER.kpi(t("missingAccessories"), Object.values(ret.accessories || {}).filter((v) => !v).length)}</div></div>`;
  }
  return `<div class="row end gap-s">${ER.langSelect("insp_lang", r.contract_language || S.lang, `id="inspLang" class="sm" aria-label="${tt("documentLanguage")}" title="${tt("documentLanguage")}"`)}<button class="btn sm sec" data-act="inspPdf" data-id="${esc(r.id)}" ${pick || ret ? "" : "disabled"}>📄 ${tt("inspectionReport")}</button></div>${cmp}<div class="grid-2">${col(pick, "pickup")}${col(ret, "return")}</div>`;
};

// PDF inspection report with photos embedded
ER.actions.inspPdf = async (el) => {
  const r = ER.check(await sb.from("rentals").select("*").eq("id", el.dataset.id).single());
  const rows = ER.check(await sb.from("inspections").select("*").eq("rental_id", r.id));
  const urls = await ER.signedUrls(rows.flatMap((x) => x.photos || []));
  const car = ER.carById(r.car_id) || {}; const co = S.company;
  const L = ER.docLang(el, (ER.$("#inspLang") || {}).value || r.contract_language);
  const sec = (i) => !i ? "" : `<h3>${tt("insp_" + i.kind)} — ${ER.fmtDateTime(i.performed_at)}</h3><table>
    ${[[t("odometer"), ER.fmtNum(i.odometer_km)], [t("fuel"), `${i.fuel_level ?? "—"}/8`], [t("exterior"), i.exterior_condition ? tt("cond_" + i.exterior_condition) : "—"],
      [t("interior"), i.interior_condition ? tt("cond_" + i.interior_condition) : "—"], [t("damages"), esc((i.damages || []).map(dmgText).join(" · ") || "—")],
      [t("accessoriesEquipment"), Object.entries(i.accessories || {}).map(([k, v]) => `${tt("acc_" + k)}: ${v ? "✓" : "✗"}`).join(" · ") || "—"],
      [t("employee"), esc(i.employee_name || "")], [t("notes"), esc(i.notes || "")]].map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join("")}</table>
    <div class="photos">${(i.photos || []).map((p) => (urls[p] ? `<img src="${esc(urls[p])}" crossorigin="anonymous">` : "")).join("")}</div>
    ${i.customer_signature ? `<div class="sig-line">${tt("customerSignature")}<br><img class="sig-img" src="${esc(i.customer_signature)}"></div>` : ""}`;
  const html = ER.inLang(L, () => `<div class="doc" dir="${ER.dir(L)}" lang="${L}"><div class="doc-head"><div><h2>${esc(co.name)}</h2><div>${esc(co.phone || "")}</div></div>
    <div class="doc-no">${tt("inspectionReport")}<br>${tt("contract")} <b>#${esc(r.contract_no)}</b></div></div>
    <table><tr><th>${tt("vehicle")}</th><td>${esc(ER.carName(car))} — ${esc(car.plate || "")}</td></tr><tr><th>${tt("customer")}</th><td>${esc(r.customer_name)}</td></tr></table>
    ${sec(rows.find((x) => x.kind === "pickup"))}${sec(rows.find((x) => x.kind === "return"))}</div>`);
  await ER.pdf(html, `inspection-${r.contract_no}.pdf`, el);
};

// ---------------------------------------------------------------- PDF helper (html2pdf, loaded on demand)
let pdfLib;
ER.loadPdfLib = () => {
  if (window.html2pdf) return Promise.resolve();
  if (!pdfLib) pdfLib = new Promise((res, rej) => { const s = document.createElement("script"); s.src = "vendor/html2pdf.bundle.min.js"; s.onload = res; s.onerror = () => { pdfLib = null; rej(new Error(t("error"))); }; document.head.appendChild(s); });
  return pdfLib;
};
ER.pdf = async (html, filename, btn) => {
  const old = btn ? btn.innerHTML : ""; if (btn) { btn.disabled = true; btn.textContent = "…"; }
  const holder = document.createElement("div"); holder.className = "pdf-holder"; holder.innerHTML = html; document.body.appendChild(holder);
  try {
    await ER.loadPdfLib();
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    await Promise.all(Array.from(holder.querySelectorAll("img")).map((im) => (im.complete ? null : new Promise((r) => { im.onload = im.onerror = r; }))));
    await window.html2pdf().set({ margin: [10, 10, 12, 10], filename, image: { type: "jpeg", quality: 0.92 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff" }, jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
      pagebreak: { mode: ["css", "legacy"], avoid: ["tr", ".sig", "h3", "img"] } }).from(holder.firstElementChild).save();
  } finally { holder.remove(); if (btn) { btn.disabled = false; btn.innerHTML = old; } }
};

// ---------------------------------------------------------------- text PDF (pdf-lib + fontkit + Cairo font, loaded on demand)
const loadScript = (src) => new Promise((res, rej) => { const el = document.createElement("script"); el.src = src; el.onload = res; el.onerror = () => rej(new Error(t("error"))); document.head.appendChild(el); });
let textPdfEnv;
ER.loadTextPdf = () => textPdfEnv || (textPdfEnv = (async () => {
  if (!window.PDFLib) await loadScript("vendor/pdf-lib.min.js");
  if (!window.fontkit) await loadScript("vendor/fontkit.umd.min.js");
  if (!window.TextPdf) await loadScript("js/textpdf.js");
  const font = async (f) => { const r = await fetch("vendor/fonts/" + f); if (!r.ok) throw new Error(t("error")); return new Uint8Array(await r.arrayBuffer()); };
  const [regular, bold] = await Promise.all([font("Cairo-Regular.ttf"), font("Cairo-Bold.ttf")]);
  return { PDFLib: window.PDFLib, fontkit: window.fontkit, fonts: { regular, bold } };
})().catch((e) => { textPdfEnv = null; throw e; }));
// PNG / JPEG bytes from a data URL or a URL (other formats and failures are skipped: the document still renders)
async function imageBytes(src) {
  try {
    let bytes;
    if (src.startsWith("data:")) bytes = Uint8Array.from(atob(src.slice(src.indexOf(",") + 1)), (c) => c.charCodeAt(0));
    else { const r = await fetch(src); if (!r.ok) return null; bytes = new Uint8Array(await r.arrayBuffer()); }
    const type = bytes[0] === 0x89 && bytes[1] === 0x50 ? "png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpg" : null;
    return type ? { bytes, type } : null;
  } catch { return null; }
}
ER.saveBlob = (blob, filename) => { // replaced in tests
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};
ER.textPdf = async (model, filename, btn) => {
  const old = btn ? btn.innerHTML : ""; if (btn) { btn.disabled = true; btn.textContent = "…"; }
  try {
    const env = await ER.loadTextPdf(), images = {};
    await Promise.all(Object.entries(model.images || {}).map(async ([k, src]) => { const im = src && (await imageBytes(src)); if (im) images[k] = im; }));
    const bytes = await window.TextPdf.render(model, { ...env, images });
    ER.saveBlob(new Blob([bytes], { type: "application/pdf" }), filename);
  } finally { if (btn) { btn.disabled = false; btn.innerHTML = old; } }
};

// ---------------------------------------------------------------- contracts
const tl = (lang, k, vars) => { let s = (window.I18N[lang] && window.I18N[lang][k]) ?? window.I18N.en[k] ?? k; if (vars) s = s.replace(/\{(\w+)\}/g, (m, x) => vars[x] ?? m); return s; };

async function buildSnapshot(r, lang) {
  const tpls = ER.check(await sb.from("contract_templates").select("*").eq("company_id", S.company.id).eq("language", lang).order("is_default", { ascending: false }));
  const tpl = tpls[0] || {};
  const car = ER.carById(r.car_id) || {}; const co = S.company;
  const cust = r.customer_id ? (ER.custById(r.customer_id) || ER.check(await sb.from("customers").select("*").eq("id", r.customer_id).maybeSingle()) || {}) : {};
  const ins = ER.INS_KINDS.map((k) => ER.latestIns(r.car_id, k)).filter(Boolean).map((i) => ({ kind: i.kind, insurer: i.insurer, policy_no: i.policy_no, start: i.start_date, end: i.end_date }));
  return {
    language: lang, template_id: tpl.id || null,
    snapshot: {
      generated_at: new Date().toISOString(), currency: ER.curSymbol(),
      company: { name: co.name, address: co.address, phone: co.phone, email: co.email, tax_id: co.tax_id, logo_url: co.logo_path ? ER.publicUrl(co.logo_path) : null },
      customer: { name: r.customer_name, phone: r.customer_phone, email: cust.email || null, id_number: r.customer_id_number, license: r.customer_license,
        license_expiry: cust.license_expiry || null, nationality: cust.nationality || null, address: cust.address || null },
      car: { name: ER.carName(car), brand: car.brand, model: car.model, year: car.year, color: car.color, plate: car.plate, vin: car.vin },
      rental: { contract_no: r.contract_no, pickup_at: r.pickup_at, return_due_at: r.return_due_at, actual_return_at: r.actual_return_at, pickup_location: r.pickup_location,
        return_location: r.return_location, pricing_mode: r.pricing_mode, unit_rate: r.unit_rate, units: r.units, rental_amount: r.rental_amount, discount: r.discount,
        charges: r.charges || [], extra_km_charge: r.extra_km_charge, late_fee: r.late_fee, total: r.total ?? ER.expectedTotal(r), paid: r.paid_total, deposit: r.deposit,
        km_per_day: r.km_per_day, extra_km_rate: r.extra_km_rate, out_km: r.out_km, out_fuel: r.out_fuel, out_damages: r.out_damages, status: r.status },
      insurance: ins,
      terms: { payment: tpl.payment_terms, mileage: tpl.mileage_policy, fuel: tpl.fuel_policy, damage: tpl.damage_policy, late: tpl.late_policy,
        additional: [tpl.additional_terms, co.contract_terms].filter(Boolean).join("\n\n") },
    },
  };
}

function contractHtml(v) {
  const s = v.snapshot, L = v.language, R = s.rental, C = s.customer, V = s.car, Co = s.company;
  const m = (n) => `<span dir="ltr">${esc(s.currency)} ${ER.fmtNum(n)}</span>`;
  const row = (k, val) => `<tr><th>${esc(tl(L, k))}</th><td>${val}</td></tr>`;
  const days = calc.duration(R.pickup_at, R.return_due_at, num(ER.settings().grace_minutes ?? 60)).days;
  const pol = [["payment", "termsPayment"], ["mileage", "termsMileage"], ["fuel", "termsFuel"], ["damage", "termsDamage"], ["late", "termsLate"], ["additional", "termsAdditional"]]
    .filter(([k]) => s.terms[k]).map(([k, lbl]) => `<h4>${esc(tl(L, lbl))}</h4><div class="terms">${esc(s.terms[k])}</div>`).join("");
  return `<div class="contract-doc doc" dir="${L === "ar" ? "rtl" : "ltr"}" lang="${L}">
    <div class="doc-head"><div>${Co.logo_url ? `<img class="doc-logo" src="${esc(Co.logo_url)}" crossorigin="anonymous" alt="">` : ""}<h2>${esc(Co.name)}</h2>
      <div>${esc([Co.address, Co.phone, Co.email].filter(Boolean).join(" · "))}</div>${Co.tax_id ? `<div>${esc(tl(L, "taxId"))}: ${esc(Co.tax_id)}</div>` : ""}</div>
      <div class="doc-no">${esc(tl(L, "rentalAgreement"))}<br><b>#${esc(R.contract_no)}</b><br>${esc(tl(L, "version"))} ${esc(v.version || "")} · ${ER.fmtDate(s.generated_at)}</div></div>
    <h3>${esc(tl(L, "customer"))}</h3><table>
      ${row("customerName", esc(C.name))}${row("phone", `<span dir="ltr">${esc(C.phone || "")}</span>`)}${C.email ? row("email", esc(C.email)) : ""}
      ${row("idNumber", esc(C.id_number || ""))}${row("license", esc(C.license || "") + (C.license_expiry ? ` (${esc(tl(L, "expires"))} ${ER.fmtDate(C.license_expiry)})` : ""))}
      ${C.nationality ? row("nationality", esc(C.nationality)) : ""}${C.address ? row("address", esc(C.address)) : ""}</table>
    <h3>${esc(tl(L, "vehicle"))}</h3><table>
      ${row("vehicle", esc([V.name, V.year, V.color].filter(Boolean).join(" · ")))}${row("plate", `<span dir="ltr">${esc(V.plate || "")}</span>`)}${V.vin ? row("vin", `<span dir="ltr">${esc(V.vin)}</span>`) : ""}
      ${row("outKm", esc(R.out_km ?? "—"))}${row("outFuel", R.out_fuel !== null && R.out_fuel !== undefined ? esc(R.out_fuel) + "/8" : "—")}
      ${row("outDamages", esc(ER.damagesToText(R.out_damages) || "—"))}
      ${s.insurance.map((i) => row("ins" + i.kind, `${ER.fmtDate(i.start)} → ${ER.fmtDate(i.end)}${i.insurer ? " · " + esc(i.insurer) : ""}`)).join("")}</table>
    <h3>${esc(tl(L, "rentalDetails"))}</h3><table>
      ${row("pickup", ER.fmtDateTimeText(R.pickup_at) + (R.pickup_location ? " · " + esc(R.pickup_location) : ""))}
      ${row("return", ER.fmtDateTimeText(R.return_due_at) + (R.return_location ? " · " + esc(R.return_location) : ""))}
      ${row("duration", `${days} ${esc(tl(L, "days"))}`)}${row("pricingMode", esc(tl(L, "pmode_" + R.pricing_mode)) + (R.unit_rate ? " · " + m(R.unit_rate) : ""))}
      ${row("rentalAmount", m(R.rental_amount))}${num(R.discount) ? row("discount", "− " + m(R.discount)) : ""}
      ${(R.charges || []).map((c) => `<tr><th>${esc(c.label)}</th><td>${m(c.amount)}</td></tr>`).join("")}
      ${num(R.extra_km_charge) ? row("extraKm", m(R.extra_km_charge)) : ""}${num(R.late_fee) ? row("lateFee", m(R.late_fee)) : ""}
      ${row("total", `<b>${m(R.total)}</b>`)}${row("paid", m(R.paid))}${row("deposit", R.deposit !== null && R.deposit !== undefined ? m(R.deposit) : "—")}
      ${row("kmPerDay", R.km_per_day ? esc(R.km_per_day) : esc(tl(L, "unlimited")))}${row("extraKmRate", R.extra_km_rate !== null && R.extra_km_rate !== undefined ? m(R.extra_km_rate) : "—")}</table>
    ${pol ? `<h3>${esc(tl(L, "termsTitle"))}</h3>${pol}` : ""}
    <p class="cd-agree">${esc(tl(L, "agreeLine"))}</p>
    <div class="sig"><div>${esc(tl(L, "customer"))} — ${esc(tl(L, "signature"))}<br>${v.customer_signature ? `<img class="sig-img" src="${esc(v.customer_signature)}" alt="">` : "<br><br>"}<br>${esc(C.name)}${v.signed_at ? `<br><small>${ER.fmtDateTimeText(v.signed_at)}</small>` : ""}</div>
      <div>${esc(tl(L, "companyRep"))} — ${esc(tl(L, "signature"))}<br>${v.company_signature ? `<img class="sig-img" src="${esc(v.company_signature)}" alt="">` : "<br><br>"}<br>${esc(Co.name)}</div></div>
  </div>`;
}

// Same content as contractHtml, as a model for the text PDF engine (js/textpdf.js): selectable, searchable text.
const iso = (x) => "\u2066" + x + "\u2069"; // keep numbers, phones, plates and amounts left-to-right
function contractModel(v) {
  const s = v.snapshot, L = v.language, R = s.rental, C = s.customer, V = s.car, Co = s.company, T = (k) => tl(L, k);
  const m = (n) => iso(`${s.currency} ${ER.fmtNum(n)}`), d = (x) => (x ? iso(ER.fmtDate(x)) : "—"), dt = (x) => (x ? iso(ER.fmtDateTimeText(x)) : "—");
  const has = (x) => x !== null && x !== undefined && x !== "";
  const days = calc.duration(R.pickup_at, R.return_due_at, num(ER.settings().grace_minutes ?? 60)).days;
  const terms = [["payment", "termsPayment"], ["mileage", "termsMileage"], ["fuel", "termsFuel"], ["damage", "termsDamage"], ["late", "termsLate"], ["additional", "termsAdditional"]].filter(([k]) => s.terms[k]);
  return {
    lang: L, title: `${T("rentalAgreement")} #${R.contract_no} — ${Co.name}`, author: Co.name, subject: `${T("rentalAgreement")} #${R.contract_no}`,
    footer: `${Co.name} · ${T("rentalAgreement")} #${R.contract_no} · ${T("version")} ${v.version || ""}`, pageLabel: tl(L, "pdfPage"),
    images: { logo: Co.logo_url, sigCust: v.customer_signature, sigCo: v.company_signature },
    blocks: [
      { t: "header", logo: "logo", start: [{ text: Co.name, size: 15, bold: true }, { text: [Co.address, Co.phone && iso(Co.phone), Co.email && iso(Co.email)].filter(Boolean).join(" · "), muted: true },
        ...(Co.tax_id ? [{ text: `${T("taxId")}: ${iso(Co.tax_id)}`, muted: true }] : [])],
        end: [{ text: T("rentalAgreement"), bold: true, size: 12 }, { text: iso("#" + R.contract_no), bold: true, size: 14 }, { text: `${T("version")} ${v.version || ""} · ${d(s.generated_at)}`, muted: true }] },
      { t: "h", text: T("customer") },
      { t: "kv", rows: [[T("customerName"), C.name || ""], [T("phone"), iso(C.phone || "")], ...(C.email ? [[T("email"), iso(C.email)]] : []), [T("idNumber"), C.id_number || ""],
        [T("license"), (C.license || "") + (C.license_expiry ? ` (${T("expires")} ${d(C.license_expiry)})` : "")],
        ...(C.nationality ? [[T("nationality"), C.nationality]] : []), ...(C.address ? [[T("address"), C.address]] : [])] },
      { t: "h", text: T("vehicle") },
      { t: "kv", rows: [[T("vehicle"), [V.name, V.year, V.color].filter(Boolean).join(" · ")], [T("plate"), iso(V.plate || "")], ...(V.vin ? [[T("vin"), iso(V.vin)]] : []),
        [T("outKm"), has(R.out_km) ? iso(ER.fmtNum(R.out_km)) : "—"], [T("outFuel"), has(R.out_fuel) ? iso(R.out_fuel + "/8") : "—"],
        [T("outDamages"), ER.damagesToText(R.out_damages) || "—"],
        ...s.insurance.map((i) => [T("ins" + i.kind), `${d(i.start)} – ${d(i.end)}${i.insurer ? " · " + i.insurer : ""}${i.policy_no ? " · " + iso(i.policy_no) : ""}`])] },
      { t: "h", text: T("rentalDetails") },
      { t: "kv", rows: [[T("pickup"), dt(R.pickup_at) + (R.pickup_location ? " · " + R.pickup_location : "")], [T("return"), dt(R.return_due_at) + (R.return_location ? " · " + R.return_location : "")],
        [T("duration"), `${days} ${T("days")}`], [T("pricingMode"), T("pmode_" + R.pricing_mode) + (R.unit_rate ? " · " + m(R.unit_rate) : "")],
        [T("rentalAmount"), m(R.rental_amount)], ...(num(R.discount) ? [[T("discount"), iso(`- ${s.currency} ${ER.fmtNum(R.discount)}`)]] : []),
        ...(R.charges || []).map((c) => [c.label || "", m(c.amount)]),
        ...(num(R.extra_km_charge) ? [[T("extraKm"), m(R.extra_km_charge)]] : []), ...(num(R.late_fee) ? [[T("lateFee"), m(R.late_fee)]] : []),
        [T("total"), m(R.total), { bold: true }], [T("paid"), m(R.paid)], [T("deposit"), has(R.deposit) ? m(R.deposit) : "—"],
        [T("kmPerDay"), R.km_per_day ? iso(String(R.km_per_day)) : T("unlimited")], [T("extraKmRate"), has(R.extra_km_rate) ? m(R.extra_km_rate) : "—"]] },
      ...(terms.length ? [{ t: "h", text: T("termsTitle") }, ...terms.flatMap(([k, lbl]) => [{ t: "sub", text: T(lbl) }, { t: "p", text: s.terms[k] }])] : []),
      { t: "keep", h: 175 }, { t: "gap", h: 6 }, { t: "p", text: T("agreeLine"), bold: true },
      { t: "sigs", items: [{ label: `${T("customer")} — ${T("signature")}`, image: "sigCust", name: C.name, sub: v.signed_at ? dt(v.signed_at) : "" },
        { label: `${T("companyRep")} — ${T("signature")}`, image: "sigCo", name: Co.name }] },
    ],
  };
}
ER.contractModel = contractModel;

ER.contractPanel = (r) => {
  const key = "contracts:" + r.id;
  const { data, loading } = ER.useAsync(key, async () => ER.check(await sb.from("rental_contracts").select("*").eq("rental_id", r.id).order("version", { ascending: false })));
  if (loading) return ER.loading();
  const list = (data && !data.__error) ? data : [];
  const canGen = ER.canWrite() && ER.canAny("rentals.create", "rentals.manage");
  return `<div class="card"><div class="row between"><h3>${tt("digitalContracts")}</h3>
    ${canGen ? `<div class="row gap-s">${ER.langSelect("ctLang", r.contract_language || S.company.locale || S.lang, `id="ctLang" aria-label="${tt("documentLanguage")}"`)}
      <button class="btn sm" data-act="genContract" data-id="${esc(r.id)}">＋ ${tt("generateContract")}</button></div>` : ""}</div>
    <p class="muted small">${tt("contractVersionsHint")}</p>
    ${list.length ? `<table class="tbl"><thead><tr><th>${tt("version")}</th><th>${tt("date")}</th><th>${tt("language")}</th><th>${tt("status")}</th><th></th></tr></thead><tbody>
      ${list.map((v) => `<tr><td>v${v.version}</td><td>${ER.fmtDateTime(v.created_at)}</td><td>${esc(ER.langName(v.language))}</td>
        <td>${v.signed_at ? ER.badge("ok", t("signedOn") + " " + ER.fmtDate(v.signed_at)) : ER.badge("due", t("unsigned"))}</td>
        <td><div class="row gap-s nowrap"><button class="btn xs" data-act="ctPdf" data-id="${esc(v.id)}">📄 PDF</button><button class="btn xs sec" data-act="ctPrint" data-id="${esc(v.id)}">🖨</button>
        ${!v.signed_at && canGen ? `<button class="btn xs sec" data-act="ctSign" data-id="${esc(v.id)}">✍️ ${tt("sign")}</button>` : ""}
        ${r.customer_phone ? `<button class="btn xs ghost" data-act="sendMsg" data-key="contract_sent" data-id="${esc(r.id)}">💬</button>` : ""}</div></td></tr>`).join("")}</tbody></table>`
      : `<p class="muted">${tt("noContractsYet")}</p>`}
  </div>
  <div class="card"><h3>✍️ ${tt("signedContract")} (${tt("scanned")})</h3><p class="muted small">${tt(r.signed_contract_path ? "signedHint2" : "signedHint")}</p>
    <div class="row gap-s">${r.signed_contract_path ? `<button class="btn sm sec" data-act="openDoc" data-bucket="contracts" data-path="${esc(r.signed_contract_path)}">👁 ${tt("viewSigned")}</button>` : ""}
    ${ER.canWrite() ? `<label class="btn sm ${r.signed_contract_path ? "sec" : ""}">⬆ ${tt(r.signed_contract_path ? "replaceSigned" : "uploadSigned")}<input type="file" hidden accept="application/pdf,image/*" data-change="uploadSigned" data-id="${esc(r.id)}"></label>` : ""}</div></div>`;
};
ER.actions.genContract = async (el) => {
  const r = ER.check(await sb.from("rentals").select("*").eq("id", el.dataset.id).single());
  const lang = (ER.$("#ctLang") || {}).value || r.contract_language || "ar";
  const s = await buildSnapshot(r, lang);
  ER.check(await sb.from("rental_contracts").insert({ company_id: S.company.id, rental_id: r.id, version: 0, language: s.language, template_id: s.template_id, snapshot: s.snapshot, generated_by: S.user.id }));
  ER.toast(t("contractGenerated"), "ok"); ER.invalidate("contracts:" + r.id); ER.render();
};
const getVersion = async (id) => ER.check(await sb.from("rental_contracts").select("*").eq("id", id).single());
ER.actions.ctPdf = async (el) => {
  const v = await getVersion(el.dataset.id), name = `contract-${v.snapshot.rental.contract_no}-v${v.version}.pdf`;
  try { await ER.textPdf(contractModel(v), name, el); }
  catch (e) { console.warn("text PDF unavailable, using the image PDF", e); await ER.pdf(contractHtml(v), name, el); }
};
ER.actions.ctPrint = async (el) => { const v = await getVersion(el.dataset.id); ER.$("#printArea").innerHTML = contractHtml(v); window.print(); };
ER.actions.ctSign = async (el) => {
  const v = await getVersion(el.dataset.id);
  ER.sheet(`${t("sign")} — v${v.version}`, `<form class="form" id="ctSignForm" data-id="${esc(v.id)}" data-rental="${esc(v.rental_id)}">
    <details><summary>${tt("previewContract")}</summary><div class="ct-preview">${contractHtml(v)}</div></details>
    <p class="muted small">${tt("signConsent")}</p>
    ${ER.sigBlock("sigCust", t("customerSignature"))}${ER.sigBlock("sigCo", t("companyRepSignature"))}
    <p class="form-err hidden" role="alert"></p><button class="btn block" type="submit">${tt("saveSignatures")}</button></form>`, { wide: true, after: ER.initPads });
};
ER.forms.ctSignForm = async (f) => {
  const c = ER.pads.sigCust.value(), co = ER.pads.sigCo.value();
  if (!c) throw new Error(t("signatureRequired"));
  ER.check(await sb.from("rental_contracts").update({ customer_signature: c, company_signature: co }).eq("id", f.dataset.id));
  ER.closeSheet(); ER.toast(t("saved"), "ok"); ER.invalidate("contracts:" + f.dataset.rental); ER.render();
};
// scanned signed contract (existing feature, kept): private "contracts" bucket
ER.changes.uploadSigned = async (el) => {
  const file = el.files[0]; if (!file) return;
  if (file.size > 15 * 1024 * 1024) throw new Error(t("fileTooBig"));
  const ext = (file.name.split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "bin";
  const path = `${S.company.id}/${el.dataset.id}/signed-${Date.now()}.${ext}`;
  const up = await sb.storage.from("contracts").upload(path, file, { contentType: file.type || undefined, upsert: false }); if (up.error) throw up.error;
  ER.check(await sb.from("rentals").update({ signed_contract_path: path, signed_uploaded_at: new Date().toISOString() }).eq("id", el.dataset.id));
  ER.toast(t("saved"), "ok"); ER.invalidate("rental:"); await ER.reload();
};
})();
