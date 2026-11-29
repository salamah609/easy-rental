// Customer CRM: list with alerts, profile (stats, rentals, payments, documents), duplicate-safe form.
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc, num = ER.num;

const statsMap = () => {
  if (!ER.can("rentals.view")) return {};
  const { data } = ER.useAsync("custStats", async () => Object.fromEntries((ER.check(await sb.rpc("customer_stats", { p_company: S.company.id })) || []).map((s) => [s.customer_id, s])));
  return data && !data.__error ? data : {};
};
function custAlerts(c, st) {
  const out = [];
  if (c.blacklisted) out.push(ER.badge("cancelled", "⛔ " + t("blacklisted")));
  if (c.license_expiry && c.license_expiry < ER.today()) out.push(ER.badge("expired", t("licenseExpired")));
  else if (c.license_expiry && ER.diffDays(ER.today(), c.license_expiry) <= num(ER.settings().license_warn_days ?? 30)) out.push(ER.badge("expiring", t("licenseExpiring")));
  if (!c.license_no || !c.id_number) out.push(ER.badge("due", t("missingDocs")));
  if (st && num(st.outstanding) > 0.009) out.push(ER.badge("overdue", t("owes") + " " + ER.moneyText(st.outstanding)));
  return out.join(" ");
}

function viewCustomers(route) {
  if (route.id) return customerProfile(route);
  const stats = statsMap();
  const f = route.query.f || "all";
  const sq = (route.query.q || "").trim();
  if (sq && S.customersTruncated) {
    const { data } = ER.useAsync("custSearch:" + sq, () => ER.searchCustomers(sq));
    if (!data) return ER.loading();
  }
  const pool = sq ? S.customers.filter((c) => [c.name, c.phone, c.id_number, c.license_no].join(" ").toLowerCase().includes(sq.toLowerCase())) : S.customers;
  const rows = pool.filter((c) => f === "all" ? true : f === "alerts" ? !!custAlerts(c, stats[c.id]) : f === "debt" ? num((stats[c.id] || {}).outstanding) > 0.009 : f === "blacklisted" ? c.blacklisted : true);
  return `<div class="page-head"><h1>${tt("nav_customers")}</h1>${ER.canWrite("customers.manage") ? `<button class="btn" data-act="custForm">＋ ${tt("addCustomer")}</button>` : ""}</div>
  <div class="chips">${[["all", t("all")], ["alerts", t("withAlerts")], ["debt", t("withBalance")], ["blacklisted", t("blacklisted")]].map(([k, l]) => `<a class="chip ${f === k ? "on" : ""}" href="${ER.href("customers?f=" + k)}">${esc(l)}</a>`).join("")}</div>
  ${S.customersTruncated ? `<form class="toolbar" id="custSearchForm"><div class="info-box">${tt("customersTruncated", { n: ER.CUSTOMER_PAGE })}</div>
    <input type="search" name="q" value="${esc(sq)}" placeholder="${tt("searchCustomer")}" aria-label="${tt("searchCustomer")}"><button class="btn sm sec" type="submit">${tt("search")}</button></form>` : ""}
  ${ER.table("customers", { rows, rowAct: "openCust", exportName: "customers", defaultSort: ["name", 1], empty: t("noCustomersYet"),
    search: (c) => [c.name, c.phone, c.email, c.id_number, c.license_no, c.nationality].join(" "),
    cols: [
      { key: "name", label: t("name"), render: (c) => `<b>${esc(c.name)}</b>${c.nationality ? `<div class="muted small">${esc(c.nationality)}</div>` : ""}` },
      { key: "phone", label: t("phone"), render: (c) => `<span dir="ltr">${esc(c.phone || "—")}</span>` },
      { key: "id_number", label: t("idNumber"), render: (c) => esc(c.id_number || "—") },
      { key: "license_expiry", label: t("licenseExpiry"), render: (c) => ER.fmtDate(c.license_expiry) },
      { key: "rentals", label: t("rentals"), render: (c) => esc((stats[c.id] || {}).rentals_count || 0), sort: (c) => num((stats[c.id] || {}).rentals_count), cls: "num" },
      { key: "billed", label: t("totalSpent"), render: (c) => ER.money((stats[c.id] || {}).billed || 0), sort: (c) => num((stats[c.id] || {}).billed), cls: "num", csv: (c) => (stats[c.id] || {}).billed || 0 },
      { key: "alerts", label: t("alerts"), render: (c) => custAlerts(c, stats[c.id]), sort: (c) => (custAlerts(c, stats[c.id]) ? 0 : 1), csv: (c) => custAlerts(c, stats[c.id]).replace(/<[^>]+>/g, " ") },
    ] })}`;
}

function customerProfile(route) {
  if (!ER.custById(route.id) && S.customersTruncated) {
    const { data, loading } = ER.useAsync("cust:" + route.id, async () => ER.check(await sb.from("customers").select("*").eq("id", route.id).maybeSingle()));
    if (loading) return ER.loading();
    if (data && !data.__error) S.customers.push(data);
  }
  const c = ER.custById(route.id);
  if (!c) return ER.empty(t("notFound"), `<a class="btn sec" href="${ER.href("customers")}">${tt("back")}</a>`);
  const tab = route.sub || "overview";
  const st = statsMap()[c.id] || {};
  const tabs = [["overview", t("overview")]];
  if (ER.can("rentals.view")) tabs.push(["rentals", t("rentalHistory")], ["payments", t("payments")]);
  tabs.push(["documents", t("documents")]);
  let body = "";
  if (tab === "rentals" || tab === "payments") {
    const { data, loading } = ER.useAsync("custRent:" + c.id, async () => {
      const rentals = ER.check(await sb.from("rentals").select("*").eq("company_id", S.company.id).eq("customer_id", c.id).order("pickup_at", { ascending: false }).limit(500));
      const pays = ER.check(await sb.from("payments").select("*").eq("company_id", S.company.id).eq("customer_id", c.id).order("paid_at", { ascending: false }).limit(1000));
      return { rentals, pays };
    });
    body = loading ? ER.loading() : !data || data.__error ? "" : tab === "rentals" ? ER.rentalsTable("custRentals-" + c.id, data.rentals, { hideCustomer: true }) : ER.paymentsTable("custPays-" + c.id, data.pays);
  } else if (tab === "documents") body = ER.docsPanel("customer", c.id, ["id_card", "passport", "license", "contract", "other"]);
  else body = `<div class="grid-2"><div class="card"><h3>${tt("details")}</h3>${ER.kv([
      [t("phone"), `<span dir="ltr">${esc(c.phone || "—")}</span>`], [t("email"), `<span dir="ltr">${esc(c.email || "—")}</span>`],
      [t("nationality"), esc(c.nationality || "—")], [t("address"), esc(c.address || "—")], [t("dateOfBirth"), ER.fmtDate(c.date_of_birth)],
      [t("idNumber"), esc(c.id_number || "—")], [t("idExpiry"), ER.fmtDate(c.id_expiry)],
      [t("license"), esc(c.license_no || "—")], [t("licenseCountry"), esc(c.license_country || "—")], [t("licenseExpiry"), ER.fmtDate(c.license_expiry)],
      [t("notes"), esc(c.notes || "—")], ...(c.blacklisted ? [[t("blacklisted"), `<b class="neg">${esc(c.blacklist_reason || "✓")}</b>`]] : []),
      [t("customerSince"), ER.fmtDate(c.created_at)],
    ])}</div>
    ${ER.can("rentals.view") ? `<div class="card"><h3>${tt("activity")}</h3><div class="kpis sm">
      ${ER.kpi(t("rentals"), esc(st.rentals_count || 0))}${ER.kpi(t("totalSpent"), ER.money(st.billed || 0))}${ER.kpi(t("totalPaid"), ER.money(st.paid || 0))}
      ${ER.kpi(t("outstanding"), ER.money(st.outstanding || 0), { cls: num(st.outstanding) > 0.009 ? "neg" : "" })}${ER.kpi(t("openBookings"), esc(st.open_rentals || 0))}
      ${ER.kpi(t("lastRental"), ER.fmtDate(st.last_rental))}</div></div>` : ""}</div>`;
  return `<div class="crumbs"><a href="${ER.href("customers")}">${tt("nav_customers")}</a> / ${esc(c.name)}</div>
  <div class="profile-head card"><div class="grow"><h1>${esc(c.name)}</h1><div class="row wrap gap-s">${custAlerts(c, st) || ER.badge("ok", t("noAlerts"))}</div></div>
    <div class="row wrap gap-s">${ER.canWrite("rentals.create") && !c.blacklisted ? `<button class="btn" data-act="newRental" data-customer="${esc(c.id)}">＋ ${tt("newBooking")}</button>` : ""}
      ${ER.canWrite("customers.manage") ? `<button class="btn sec" data-act="custForm" data-id="${esc(c.id)}">✏️ ${tt("edit")}</button>` : ""}
      ${c.phone ? `<button class="btn sec" data-act="waTo" data-phone="${esc(c.phone)}">💬 WhatsApp</button>` : ""}
      ${ER.can("customers.delete") ? `<button class="btn danger-ghost" data-act="custDelete" data-id="${esc(c.id)}">${tt("delete")}</button>` : ""}</div></div>
  ${ER.tabsBar(tabs, tab, "customers/" + c.id)}<section class="tab-body">${body}</section>`;
}

ER.forms.custSearchForm = (f) => ER.go("customers?q=" + encodeURIComponent(f.q.value.trim()));
ER.actions.openCust = (el) => ER.go("customers/" + el.dataset.id);
ER.actions.custForm = (el) => {
  const c = el.dataset.id ? ER.custById(el.dataset.id) : {};
  const v = (k) => esc(c[k] ?? "");
  ER.sheet(c.id ? t("editCustomer") : t("addCustomer"), `<form class="form" id="custForm" data-id="${esc(c.id || "")}">
    <div class="grid3">
      ${ER.field(t("customerName"), `<input name="name" required maxlength="120" value="${v("name")}" autocomplete="off">`, { req: true })}
      ${ER.field(t("phone"), `<input name="phone" type="tel" maxlength="40" dir="ltr" value="${v("phone")}">`)}
      ${ER.field(t("email"), `<input name="email" type="email" maxlength="120" dir="ltr" value="${v("email")}">`)}
      ${ER.field(t("nationality"), `<input name="nationality" maxlength="60" value="${v("nationality")}">`)}
      ${ER.field(t("dateOfBirth"), `<input name="date_of_birth" type="date" value="${v("date_of_birth")}">`)}
      ${ER.field(t("address"), `<input name="address" maxlength="200" value="${v("address")}">`)}
      ${ER.field(t("idNumber"), `<input name="id_number" maxlength="60" value="${v("id_number")}">`)}
      ${ER.field(t("idExpiry"), `<input name="id_expiry" type="date" value="${v("id_expiry")}">`)}
      ${ER.field(t("license"), `<input name="license_no" maxlength="60" value="${v("license_no")}">`)}
      ${ER.field(t("licenseCountry"), `<input name="license_country" maxlength="60" value="${v("license_country")}">`)}
      ${ER.field(t("licenseExpiry"), `<input name="license_expiry" type="date" value="${v("license_expiry")}">`)}
    </div>
    ${c.id ? "" : ER.field(t("documentPhotos"), `<input type="file" name="docs" accept="image/*,application/pdf" multiple>`, { hint: t("docPhotosHint") })}
    ${ER.field(t("notes"), `<textarea name="notes" maxlength="2000">${v("notes")}</textarea>`)}
    <label class="f check"><input type="checkbox" name="blacklisted" ${c.blacklisted ? "checked" : ""}> ${tt("blacklistCustomer")}</label>
    ${ER.field(t("blacklistReason"), `<input name="blacklist_reason" maxlength="500" value="${v("blacklist_reason")}">`)}
    <div id="dupWarn"></div>
    <p class="form-err hidden" role="alert"></p>
    <div class="row end"><button type="button" class="btn sec" data-act="close">${tt("cancel")}</button><button class="btn" type="submit">${tt("save")}</button></div>
  </form>`, { wide: true });
};
ER.changes["form:custForm"] = async (el) => {
  if (!["phone", "id_number", "license_no"].includes(el.name)) return;
  const f = el.form; const d = await ER.findDuplicates({ phone: f.phone.value, id_number: f.id_number.value, license_no: f.license_no.value }, f.dataset.id || null);
  ER.$("#dupWarn").innerHTML = d.length ? `<div class="banner">${tt("possibleDuplicate")}: ${d.map((x) => `<a href="${ER.href("customers/" + x.id)}">${esc(x.name)}</a> <span dir="ltr">${esc(x.phone || "")}</span>`).join(", ")}</div>` : "";
};
ER.forms.custForm = async (f) => {
  const fd = new FormData(f); const id = f.dataset.id; const g = (k) => ER.optStr(fd.get(k));
  const row = { name: g("name"), phone: g("phone"), email: g("email"), nationality: g("nationality"), date_of_birth: g("date_of_birth"), address: g("address"),
    id_number: g("id_number"), id_expiry: g("id_expiry"), license_no: g("license_no"), license_country: g("license_country"), license_expiry: g("license_expiry"),
    notes: g("notes"), blacklisted: fd.get("blacklisted") === "on", blacklist_reason: g("blacklist_reason") };
  if (!row.name) throw new Error(t("required"));
  if (row.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(row.email)) throw new Error(t("invalidEmail"));
  let cid = id;
  if (id) ER.check(await sb.from("customers").update(row).eq("id", id));
  else {
    const d = await ER.findDuplicates(row);
    if (d.length && !(await ER.confirm({ title: t("possibleDuplicate"), message: t("duplicateCreateMsg", { name: d[0].name }), confirmText: t("createAnyway") }))) return;
    cid = ER.check(await sb.from("customers").insert({ ...row, company_id: S.company.id, created_by: S.user.id }).select("id").single()).id;
    for (const file of Array.from(f.docs.files).slice(0, 6)) await ER.upload(file, { entityType: "customer", entityId: cid, kind: "id_card" });
  }
  ER.closeSheet(); ER.toast(t("saved"), "ok"); ER.invalidate("custStats"); await ER.reload();
  if (!id) ER.go("customers/" + cid);
};
ER.actions.custDelete = async (el) => {
  const { count } = await sb.from("rentals").select("id", { count: "exact", head: true }).eq("customer_id", el.dataset.id);
  if (count) { ER.toast(t("customerHasHistory"), "bad"); return; }
  if (!(await ER.confirm({ title: t("deleteCustomer"), danger: true, confirmText: t("delete") }))) return;
  ER.check(await sb.from("customers").delete().eq("id", el.dataset.id)); ER.toast(t("deleted")); await ER.reload(); ER.go("customers");
};

ER.views.customers = { render: viewCustomers };
})();
