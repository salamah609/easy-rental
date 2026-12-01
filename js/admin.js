// Notifications center, team & permissions, audit log, branches, settings, platform admin.
(() => {
"use strict";
const ER = window.ER, S = ER.S, sb = ER.sb, t = ER.t, tt = ER.tt, esc = ER.esc, num = ER.num;

// ---------------------------------------------------------------- notifications
const NOTIF_TYPES = ["insurance_expiry", "insurance_expired", "maintenance_due", "maintenance_overdue", "oil_change_due", "return_today", "rental_overdue",
  "pickup_upcoming", "pickup_late", "new_reservation", "reservation_cancelled", "booking_request", "unpaid_balance", "license_expiry", "vehicle_unavailable",
  "payment_voided", "unauthorized_movement", "geofence_exit", "installment_overdue", "subscription_expiring", "invoice_open"];
ER.notifText = (n) => {
  const p = { ...n.params };
  for (const k of ["end_date", "due_date", "license_expiry"]) if (p[k]) p[k] = ER.fmtDate(p[k]);
  for (const k of ["due", "pickup", "return"]) if (p[k]) p[k] = ER.fmtDateTimeText(p[k]);
  if (p.kind) p.kind = t("ins" + p.kind);
  if (p.balance !== undefined) p.balance = ER.moneyText(p.balance);
  if (p.amount !== undefined) p.amount = ER.moneyText(p.amount, p.currency);
  p.category = S.lang === "ar" ? p.category_ar : p.category_en;
  if (p.days !== undefined) p.days = Math.abs(p.days);
  if (p.km_left !== undefined && p.km_left !== null) p.km_left = ER.fmtNum(p.km_left);
  if (p.status) p.status = t("st_" + p.status);
  return t("nt_" + n.type, p);
};
ER.notifLink = (n) => n.entity_type === "car" ? ER.href("vehicles/" + n.entity_id) : n.entity_type === "rental" ? ER.href("rentals/" + n.entity_id)
  : n.entity_type === "customer" ? ER.href("customers/" + n.entity_id) : n.entity_type === "booking_request" ? ER.href("bookings") : n.entity_type === "payment" ? ER.href("finance/payments") : n.entity_type === "company" ? ER.href("settings/subscription") : ER.href("notifications");

function viewNotifications(route) {
  const f = route.query.f || "unread";
  const muted = new Set((S.prefs && S.prefs.muted_types) || []);
  const rows = S.notifications.filter((n) => (f === "all" ? true : f === "resolved" ? !!n.resolved_at : !n.resolved_at && (f === "open" || !S.reads.has(n.id))) && (f === "all" || !muted.has(n.type)));
  const icon = { critical: "⛔", high: "⚠️", normal: "🔔", low: "·" };
  return `<div class="page-head"><h1>${tt("nav_notifications")}</h1><div class="row gap-s">
    <button class="btn sec sm" data-act="notifRefresh">↻ ${tt("refresh")}</button><button class="btn sec sm" data-act="notifReadAll">✓ ${tt("markAllRead")}</button>
    <button class="btn sec sm" data-act="notifPrefs">⚙ ${tt("preferences")}</button></div></div>
  <div class="chips">${[["unread", t("unread")], ["open", t("openAlerts")], ["resolved", t("resolved")], ["all", t("history")]].map(([k, l]) => `<a class="chip ${f === k ? "on" : ""}" href="${ER.href("notifications?f=" + k)}">${esc(l)}</a>`).join("")}</div>
  ${rows.length ? `<ul class="notif-list">${rows.map((n) => `<li class="notif pr-${n.priority} ${S.reads.has(n.id) ? "read" : ""} ${n.resolved_at ? "resolved" : ""}">
    <span class="n-ic" aria-hidden="true">${icon[n.priority]}</span>
    <a class="n-body" href="${esc(ER.notifLink(n))}" data-act="notifOpen" data-id="${esc(n.id)}"><div>${esc(ER.notifText(n))}</div>
      <div class="muted small">${ER.badge(n.priority, t("pr_" + n.priority))} ${ER.fmtDateTime(n.created_at)}${n.resolved_at ? ` · ${tt("resolved")}` : ""}</div></a>
    ${S.reads.has(n.id) ? "" : `<button class="btn xs ghost" data-act="notifRead" data-id="${esc(n.id)}" aria-label="${tt("markRead")}">✓</button>`}</li>`).join("")}</ul>` : ER.empty(t("noNotifications"))}`;
}
async function markRead(ids) {
  ids = ids.filter((id) => !S.reads.has(id)); if (!ids.length) return;
  ER.check(await sb.from("notification_reads").upsert(ids.map((id) => ({ notification_id: id, user_id: S.user.id })), { onConflict: "notification_id,user_id", ignoreDuplicates: true }));
  ids.forEach((id) => S.reads.add(id)); ER.updateBell();
}
Object.assign(ER.actions, {
  notifRead: async (el) => { await markRead([el.dataset.id]); ER.render(); },
  notifOpen: (el) => { markRead([el.dataset.id]).catch(() => {}); },
  notifReadAll: async () => { await markRead(S.notifications.filter((n) => !n.resolved_at).map((n) => n.id)); ER.render(); },
  notifRefresh: async () => { await ER.loadNotifications(true); ER.render(); ER.toast(t("saved"), "ok"); },
  notifPrefs: () => {
    const muted = new Set((S.prefs && S.prefs.muted_types) || []);
    ER.sheet(t("notificationPrefs"), `<form class="form" id="notifPrefsForm"><p class="muted">${tt("notifPrefsHint")}</p>
      <div class="checks cols2">${NOTIF_TYPES.map((k) => `<label class="check"><input type="checkbox" name="t" value="${k}" ${muted.has(k) ? "" : "checked"}> ${tt("ntype_" + k)}</label>`).join("")}</div>
      <fieldset><legend>${tt("channels")}</legend><label class="check"><input type="checkbox" checked disabled> ${tt("inApp")}</label>
        ${S.capabilities && S.capabilities.delivery ? `<label class="check"><input type="checkbox" name="email" ${S.prefs && S.prefs.email_enabled ? "checked" : ""}> ${tt("emailChannel")} <span class="muted small">(${esc(S.user.email || "")})</span></label>
          <p class="muted small">${tt("emailChannelNote")}</p>` : `<input type="hidden" name="email" value=""><p class="muted small">${tt("channelsNote")}</p>`}</fieldset>
      ${S.capabilities && S.capabilities.staffPhone ? waPrefsFieldset() : ""}
      <button class="btn block" type="submit">${tt("save")}</button></form>`);
  },
});
// WhatsApp alerts to the member's own phone (opt-in; the server records the consent time and drops it if the number changes)
const WA_PRIOS = ["low", "normal", "high", "critical"];
function waPrefsFieldset() {
  const me = S.members.find((m) => m.user_id === S.user.id) || {}, p = S.prefs || {};
  return `<fieldset><legend>WhatsApp</legend>
    ${ER.field(t("myMobile"), `<input name="wa_phone" type="tel" inputmode="tel" dir="ltr" maxlength="24" autocomplete="tel" value="${esc(me.phone || "")}" placeholder="+961 70 123 456">`, { hint: t("myMobileHint") })}
    <label class="check"><input type="checkbox" name="wa_on" ${p.whatsapp_enabled ? "checked" : ""}> ${tt("waAlertsOptIn")}</label>
    ${ER.field(t("waMinPriority"), ER.select("wa_prio", WA_PRIOS.map((k) => [k, t("pr_" + k)]), p.whatsapp_min_priority || "high"))}
    <p class="muted small">${tt("waAlertsNote")}${p.whatsapp_opt_in_at ? " · " + tt("optedInOn") + " " + ER.fmtDateTime(p.whatsapp_opt_in_at) : ""}</p></fieldset>`;
}
ER.normPhone = (v) => String(v || "").replace(/[\s().-]/g, "");
ER.actions.memberPhone = (el) => {
  const m = S.members.find((x) => x.user_id === el.dataset.id); if (!m) return;
  ER.sheet(`${t("editPhone")} — ${m.display_name || ""}`, `<form class="form" id="memberPhoneForm" data-id="${esc(m.user_id)}">
    ${ER.field(t("phone"), `<input name="phone" type="tel" inputmode="tel" dir="ltr" maxlength="24" value="${esc(m.phone || "")}" placeholder="+961 70 123 456">`, { hint: t("memberPhoneHint") })}
    <p class="form-err hidden" role="alert"></p><button class="btn block" type="submit">${tt("save")}</button></form>`);
};
ER.forms.memberPhoneForm = async (f) => {
  const ph = ER.normPhone(f.phone.value);
  if (ph && !/^\+?[0-9]{6,15}$/.test(ph)) throw new Error(t("invalidPhone"));
  const v = ER.check(await sb.rpc("set_member_phone", { p_company: S.company.id, p_user: f.dataset.id, p_phone: ph || null }));
  const m = S.members.find((x) => x.user_id === f.dataset.id); if (m) m.phone = v;
  ER.closeSheet(); ER.toast(t("saved"), "ok"); ER.render();
};
ER.forms.notifPrefsForm = async (f) => {
  const on = new Set(ER.$$("input[name=t]:checked", f).map((x) => x.value));
  const row = { company_id: S.company.id, user_id: S.user.id, muted_types: NOTIF_TYPES.filter((k) => !on.has(k)), email_enabled: !!f.email.checked, updated_at: new Date().toISOString() };
  if (f.wa_phone) {
    const me = S.members.find((m) => m.user_id === S.user.id) || {}, ph = ER.normPhone(f.wa_phone.value);
    if (ph && !/^\+?[0-9]{6,15}$/.test(ph)) throw new Error(t("invalidPhone"));
    if (f.wa_on.checked && !ph) throw new Error(t("phoneRequiredForWa"));
    if ((ph || null) !== (me.phone || null)) { me.phone = ER.check(await sb.rpc("set_member_phone", { p_company: S.company.id, p_user: S.user.id, p_phone: ph || null })); }
    row.whatsapp_enabled = f.wa_on.checked; row.whatsapp_min_priority = f.wa_prio.value;
  }
  S.prefs = ER.check(await sb.from("notification_prefs").upsert(row, { onConflict: "company_id,user_id" }).select().single());
  ER.closeSheet(); ER.updateBell(); ER.render(); ER.toast(t("saved"), "ok");
};

// ---------------------------------------------------------------- team, roles, audit
const ROLES = ["manager", "accountant", "receptionist", "maintenance", "staff"];
const PERM_GROUPS = [
  ["grpFleet", ["vehicles.manage", "vehicles.status", "vehicles.delete", "maintenance.manage", "insurance.manage"]],
  ["grpOperations", ["rentals.view", "rentals.create", "rentals.manage", "rentals.delete", "inspections.manage", "booking.manage", "customers.view", "customers.manage", "customers.delete"]],
  ["grpFinance", ["payments.record", "finance.view", "finance.manage", "reports.view"]],
  ["grpAdmin", ["team.manage", "settings.manage", "branches.manage", "audit.view"]],
];
function viewTeam(route) {
  const tab = route.id || (ER.can("team.manage") ? "members" : "audit");
  const tabs = [];
  if (ER.can("team.manage")) tabs.push(["members", t("members")], ["roles", t("rolesPermissions")]);
  if (ER.can("audit.view")) tabs.push(["audit", t("auditLog")]);
  let body = "";
  if (tab === "members") {
    const lim = S.plan && S.plan.max_users;
    const inviteBase = ER.appUrl();
    body = `<div class="row between"><p class="muted">${tt("usersCount")}: <b>${S.members.length}${lim ? " / " + lim : ""}</b></p>
      ${ER.canWrite("team.manage") ? `<button class="btn sm" data-act="inviteForm">＋ ${tt("invite")}</button>` : ""}</div>
    ${ER.table("members", { rows: S.members, defaultSort: ["created_at", 1],
      cols: [{ key: "display_name", label: t("name"), render: (m) => `<b>${esc(m.display_name || "—")}</b>${m.user_id === S.user.id ? ` <span class="muted">(${tt("you")})</span>` : ""}` },
        { key: "role", label: t("role"), render: (m) => ER.canWrite("team.manage") && m.user_id !== S.user.id && (m.role !== "owner" || ER.isOwner())
          ? ER.select("role", (ER.isOwner() ? ["owner", ...ROLES] : ROLES).map((r) => [r, t("role_" + r)]), m.role, `data-change="memberRole" data-id="${esc(m.user_id)}" aria-label="${tt("role")}"`) : tt("role_" + m.role) },
        { key: "branch", label: t("branch"), sort: false, render: (m) => ER.canWrite("team.manage") && m.user_id !== S.user.id && m.role !== "owner" && S.branches.length > 1
          ? ER.select("branch", [["", t("allBranches")], ...S.branches.map((b) => [b.id, b.name])], m.branch_id, `data-change="memberBranch" data-id="${esc(m.user_id)}" aria-label="${tt("branch")}"`) : esc((ER.branchById(m.branch_id) || {}).name || t("allBranches")) },
        ...(S.capabilities && S.capabilities.staffPhone ? [{ key: "phone", label: t("phone"), render: (m) => `${m.phone ? `<a href="tel:${esc(m.phone)}" dir="ltr">${esc(m.phone)}</a>` : `<span class="muted">—</span>`}${(ER.canWrite("team.manage") && (m.role !== "owner" || ER.isOwner())) || m.user_id === S.user.id ? ` <button class="btn xs ghost" data-act="memberPhone" data-id="${esc(m.user_id)}" aria-label="${tt("editPhone")}">✏️</button>` : ""}` }] : []),
        { key: "created_at", label: t("joinedOn"), render: (m) => ER.fmtDate(m.created_at) },
        { key: "act", label: "", sort: false, render: (m) => ER.can("team.manage") && m.user_id !== S.user.id && (m.role !== "owner" || ER.isOwner()) ? `<button class="btn xs danger-ghost" data-act="delMember" data-id="${esc(m.user_id)}">${tt("remove")}</button>` : "" }] })}
    ${S.invites.length ? `<h3>${tt("pendingInvites")}</h3><ul class="plain">${S.invites.map((i) => { const link = inviteBase + "?invite=" + i.token;
      return `<li class="invite"><span>${tt("role_" + i.role)}${i.branch_id ? " · " + esc((ER.branchById(i.branch_id) || {}).name || "") : ""} · ${tt("expires")} ${ER.fmtDate(i.expires_at)}</span>
        <input readonly dir="ltr" value="${esc(link)}" aria-label="${tt("inviteLink")}"><button class="btn xs" data-act="copy" data-v="${esc(link)}">${tt("copy")}</button>
        <button class="btn xs danger-ghost" data-act="delInvite" data-id="${esc(i.id)}">${tt("delete")}</button></li>`; }).join("")}</ul>` : ""}`;
  } else if (tab === "roles") {
    const { data, loading } = ER.useAsync("rolePerms", async () => ER.check(await sb.from("role_permissions").select("role, permission").eq("company_id", S.company.id)));
    if (loading) body = ER.loading();
    else {
      const has = new Set((data || []).map((p) => p.role + ":" + p.permission));
      const editable = ER.isOwner() && ER.companyActive();
      body = `<p class="muted">${tt(editable ? "rolesHint" : "rolesOwnerOnly")}</p><div class="tbl-scroll"><table class="tbl perm-matrix"><thead><tr><th>${tt("permission")}</th><th>${tt("role_owner")}</th>${ROLES.map((r) => `<th>${tt("role_" + r)}</th>`).join("")}</tr></thead><tbody>
      ${PERM_GROUPS.map(([g, perms]) => `<tr class="grp"><th colspan="${ROLES.length + 2}">${tt(g)}</th></tr>${perms.map((p) => `<tr><td>${tt("perm_" + p.replace(".", "_"))}</td><td class="c">✓</td>
        ${ROLES.map((r) => `<td class="c"><input type="checkbox" ${has.has(r + ":" + p) ? "checked" : ""} ${editable ? "" : "disabled"} data-change="perm" data-role="${r}" data-perm="${p}" aria-label="${tt("role_" + r)} — ${tt("perm_" + p.replace(".", "_"))}"></td>`).join("")}</tr>`).join("")}`).join("")}
      </tbody></table></div>`;
    }
  } else body = auditView(route);
  return `<div class="page-head"><h1>${tt("nav_team")}</h1></div>${tabs.length > 1 ? ER.tabsBar(tabs, tab, "team") : ""}<section class="tab-body">${body}</section>`;
}
Object.assign(ER.changes, {
  memberRole: async (el) => { ER.check(await sb.from("memberships").update({ role: el.value }).eq("company_id", S.company.id).eq("user_id", el.dataset.id)); ER.toast(t("saved"), "ok"); await ER.reload(); },
  memberBranch: async (el) => { ER.check(await sb.from("memberships").update({ branch_id: el.value || null }).eq("company_id", S.company.id).eq("user_id", el.dataset.id)); ER.toast(t("saved"), "ok"); await ER.reload(); },
  perm: async (el) => {
    const q = el.checked ? sb.from("role_permissions").insert({ company_id: S.company.id, role: el.dataset.role, permission: el.dataset.perm })
      : sb.from("role_permissions").delete().eq("company_id", S.company.id).eq("role", el.dataset.role).eq("permission", el.dataset.perm);
    try { ER.check(await q); ER.toast(t("saved"), "ok"); } catch (e) { el.checked = !el.checked; throw e; }
    ER.invalidate("rolePerms");
  },
});
Object.assign(ER.actions, {
  inviteForm: () => ER.sheet(t("invite"), `<form class="form" id="inviteForm">
    ${ER.field(t("role"), ER.select("role", ROLES.filter((r) => r !== "staff").map((r) => [r, t("role_" + r)]), "receptionist"))}
    ${S.branches.length > 1 ? ER.field(t("branch"), ER.select("branch_id", [["", t("allBranches")], ...S.branches.map((b) => [b.id, b.name])], "")) : ""}
    <p class="muted small">${tt("inviteHint")}</p><p class="form-err hidden" role="alert"></p><button class="btn block" type="submit">${tt("createInvite")}</button></form>`),
  delMember: async (el) => {
    if (!(await ER.confirm({ title: t("removeMember"), message: t("removeMemberMsg"), danger: true, confirmText: t("remove") }))) return;
    ER.check(await sb.from("memberships").delete().eq("company_id", S.company.id).eq("user_id", el.dataset.id)); ER.toast(t("deleted")); await ER.reload();
  },
  delInvite: async (el) => { ER.check(await sb.from("invitations").delete().eq("id", el.dataset.id)); await ER.reload(); },
});
ER.forms.inviteForm = async (f) => {
  const lim = S.plan && S.plan.max_users; if (lim && S.members.length >= lim) throw new Error(t("errPlanLimit"));
  ER.check(await sb.from("invitations").insert({ company_id: S.company.id, role: f.role.value, branch_id: f.branch_id ? f.branch_id.value || null : null, created_by: S.user.id }));
  ER.closeSheet(); ER.toast(t("inviteCreated"), "ok"); await ER.reload();
};

// audit log (paginated server-side)
const AUDIT_TABLES = ["rentals", "payments", "expenses", "cars", "customers", "maintenance_records", "car_insurances", "inspections", "memberships", "role_permissions", "branches", "companies", "vehicle_transfers", "contract_templates", "rental_contracts", "maintenance_schedules"];
function auditView(route) {
  const tbl = route.query.table || "", page = Number(route.query.page || 0), size = 50;
  const { data, loading } = ER.useAsync(`audit:${tbl}:${page}`, async () => {
    let q = sb.from("audit_log").select("*", { count: "exact" }).eq("company_id", S.company.id).order("created_at", { ascending: false }).range(page * size, page * size + size - 1);
    if (tbl) q = q.eq("table_name", tbl);
    const { data: rows, count, error } = await q; if (error) throw error; return { rows, count };
  });
  const link = (o) => ER.href("team/audit?" + new URLSearchParams({ table: tbl, page, ...o }).toString());
  const pages = data && data.count ? Math.ceil(data.count / size) : 1;
  return `<div class="toolbar">${ER.select("table", [["", t("allRecords")], ...AUDIT_TABLES.map((x) => [x, t("tbl_" + x)])], tbl, `data-change="auditTable" aria-label="${tt("auditTable")}"`)}</div>
    ${loading ? ER.loading() : data && !data.__error ? ER.auditList(data.rows) + (pages > 1 ? `<div class="pager"><a class="btn sm sec ${page ? "" : "disabled"}" href="${link({ page: page - 1 })}">‹</a><span>${page + 1} / ${pages}</span><a class="btn sm sec ${page < pages - 1 ? "" : "disabled"}" href="${link({ page: page + 1 })}">›</a></div>` : "") : ""}`;
}
ER.changes.uiLang = async (el) => { const p = ER.setLang(el.value, "account"); ER.render(); const x = ER.$("#uiLang"); if (x) x.focus({ preventScroll: true }); await p; ER.toast(t("saved"), "ok"); };
ER.changes.theme = (el) => { const v = el.value; ER.lsSet("er_theme", v === "system" ? null : v);
  if (v === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v; };
ER.changes.auditTable = (el) => ER.go("team/audit?table=" + el.value);
const HIDE = new Set(["created_at", "company_id", "id"]);
ER.auditList = (rows) => rows.length ? `<ul class="audit">${rows.map((a) => {
  const fields = a.action === "UPDATE" ? (a.changed_fields || []).filter((k) => !HIDE.has(k)) : [];
  const diff = fields.slice(0, 12).map((k) => `<tr><td>${esc(k)}</td><td class="old">${esc(fmtVal(a.old_data && a.old_data[k]))}</td><td class="new">${esc(fmtVal(a.new_data && a.new_data[k]))}</td></tr>`).join("");
  const title = (a.new_data || a.old_data || {}); const label = title.contract_no ? "#" + title.contract_no : title.name || title.plate || title.receipt_no || "";
  return `<li><div class="row between"><span>${ER.badge(a.action === "DELETE" ? "expired" : a.action === "INSERT" ? "ok" : "new", t("act_" + a.action))} <b>${tt("tbl_" + a.table_name)}</b> ${esc(label)}</span>
    <span class="muted small">${esc(ER.memberName(a.user_id))} · ${ER.fmtDateTime(a.created_at)}</span></div>
    ${diff ? `<details><summary>${fields.length} ${tt("changes")}</summary><table class="tbl compact diff"><thead><tr><th>${tt("field")}</th><th>${tt("before")}</th><th>${tt("after")}</th></tr></thead><tbody>${diff}</tbody></table></details>` : ""}
    ${a.action === "DELETE" ? `<details><summary>${tt("deletedRecord")}</summary><pre class="json">${esc(JSON.stringify(a.old_data, null, 1).slice(0, 3000))}</pre></details>` : ""}</li>`;
}).join("")}</ul>` : ER.empty(t("noAudit"));
const fmtVal = (v) => (v === null || v === undefined ? "∅" : typeof v === "object" ? JSON.stringify(v).slice(0, 120) : String(v).slice(0, 120));

// ---------------------------------------------------------------- branches
function viewBranches() {
  const lim = S.plan && S.plan.max_branches;
  const { data: transfers } = ER.useAsync("transfers", async () => ER.check(await sb.from("vehicle_transfers").select("*").eq("company_id", S.company.id).order("transferred_at", { ascending: false }).limit(200)));
  return `<div class="page-head"><h1>${tt("nav_branches")}</h1>${ER.canWrite("branches.manage") ? `<button class="btn" data-act="branchForm">＋ ${tt("addBranch")}</button>` : ""}</div>
  <p class="muted">${tt("branchesCount")}: <b>${S.branches.length}${lim !== null && lim !== undefined ? " / " + lim : ""}</b>${!ER.hasFeature("multi_branch") ? " · " + tt("multiBranchPlan") : ""}</p>
  ${ER.table("branches", { rows: S.branches, rowAct: ER.can("branches.manage") ? "branchForm" : null,
    cols: [{ key: "name", label: t("name"), render: (b) => `<b>${esc(b.name)}</b> ${b.is_main ? ER.badge("ok", t("mainBranch")) : ""}${b.active ? "" : " " + ER.badge("cancelled", t("inactive"))}` },
      { key: "address", label: t("address"), render: (b) => esc(b.address || "—") }, { key: "phone", label: t("phone"), render: (b) => `<span dir="ltr">${esc(b.phone || "—")}</span>` },
      { key: "vehicles", label: t("nav_vehicles"), render: (b) => S.cars.filter((c) => c.branch_id === b.id && c.status !== "sold").length, sort: (b) => S.cars.filter((c) => c.branch_id === b.id).length, cls: "num" },
      { key: "staff", label: t("members"), render: (b) => S.members.filter((m) => m.branch_id === b.id).length, sort: false, cls: "num" }] })}
  <h3>${tt("transferHistory")}</h3>
  ${transfers && !transfers.__error ? ER.table("transfers", { rows: transfers, empty: t("nothing"), defaultSort: ["transferred_at", -1],
    cols: [{ key: "transferred_at", label: t("date"), render: (x) => ER.fmtDateTime(x.transferred_at) }, { key: "car", label: t("vehicle"), render: (x) => ER.carLabel(ER.carById(x.car_id)), sort: false },
      { key: "from", label: t("from"), render: (x) => esc((ER.branchById(x.from_branch_id) || {}).name || "—"), sort: false }, { key: "to", label: t("to"), render: (x) => esc((ER.branchById(x.to_branch_id) || {}).name || "—"), sort: false },
      { key: "note", label: t("notes"), render: (x) => esc(x.note || "—") }, { key: "by", label: t("by"), render: (x) => esc(ER.memberName(x.created_by)), sort: false }] }) : ER.loading()}`;
}
ER.actions.branchForm = (el) => {
  const b = el.dataset.id ? ER.branchById(el.dataset.id) : { active: true };
  ER.sheet(b.id ? t("editBranch") : t("addBranch"), `<form class="form" id="branchForm" data-id="${esc(b.id || "")}">
    ${ER.field(t("name"), `<input name="name" required maxlength="120" value="${esc(b.name || "")}">`, { req: true })}
    ${ER.field(t("address"), `<input name="address" maxlength="200" value="${esc(b.address || "")}">`)}
    ${ER.field(t("phone"), `<input name="phone" maxlength="40" dir="ltr" value="${esc(b.phone || "")}">`)}
    <label class="f check"><input type="checkbox" name="active" ${b.active ? "checked" : ""}> ${tt("activeLbl")}</label>
    <p class="form-err hidden" role="alert"></p><div class="row end">${b.id && !b.is_main && ER.isOwner() ? `<button type="button" class="btn danger-ghost" data-act="branchDel" data-id="${esc(b.id)}">${tt("delete")}</button>` : ""}<button class="btn" type="submit">${tt("save")}</button></div></form>`);
};
ER.forms.branchForm = async (f) => {
  const row = { name: f.name.value.trim(), address: ER.optStr(f.address.value), phone: ER.optStr(f.phone.value), active: f.active.checked };
  if (f.dataset.id) ER.check(await sb.from("branches").update(row).eq("id", f.dataset.id));
  else ER.check(await sb.from("branches").insert({ ...row, company_id: S.company.id }));
  ER.closeSheet(); ER.toast(t("saved"), "ok"); await ER.reload();
};
ER.actions.branchDel = async (el) => {
  if (S.cars.some((c) => c.branch_id === el.dataset.id)) { ER.toast(t("branchHasVehicles"), "bad"); return; }
  if (!(await ER.confirm({ title: t("deleteBranch"), danger: true, confirmText: t("delete") }))) return;
  ER.check(await sb.from("branches").delete().eq("id", el.dataset.id)); ER.closeSheet(); await ER.reload();
};

// ---------------------------------------------------------------- settings
function viewSettings(route) {
  const can = ER.canWrite("settings.manage");
  const tabs = [["company", t("companyProfile")], ["regional", t("currencyLanguage")], ["rental", t("rentalPolicies")], ["reminders", t("reminders")],
    ["contracts", t("contractTemplates")], ["messages", t("messageTemplates")], ["booking", t("onlineBooking")], ["integrations", t("integrations")], ["subscription", t("subscription")], ["account", t("myAccount")]];
  const visible = ER.can("settings.manage") ? tabs : tabs.filter(([k]) => ["subscription", "account"].includes(k));
  const tab = visible.some(([k]) => k === route.id) ? route.id : visible[0][0];
  const c = S.company, st = ER.settings();
  const v = (x) => esc(x ?? "");
  const save = can ? `<p class="form-err hidden" role="alert"></p><div class="row end"><button class="btn" type="submit">${tt("save")}</button></div>` : "";
  let body = "";
  if (tab === "company") body = `<form class="form card" id="setCompany"><fieldset ${can ? "" : "disabled"}><div class="grid2">
      ${ER.field(t("companyName"), `<input name="name" required maxlength="120" value="${v(c.name)}">`, { req: true })}
      ${ER.field(t("phone"), `<input name="phone" maxlength="40" dir="ltr" value="${v(c.phone)}">`)}
      ${ER.field(t("email"), `<input name="email" type="email" maxlength="120" dir="ltr" value="${v(c.email)}">`)}
      ${ER.field(t("website"), `<input name="website" maxlength="200" dir="ltr" value="${v(c.website)}">`)}
      ${ER.field(t("taxId"), `<input name="tax_id" maxlength="60" value="${v(c.tax_id)}">`)}
      ${ER.field(t("address"), `<input name="address" maxlength="200" value="${v(c.address)}">`)}</div>
      <div class="row gap-s logo-row">${c.logo_path ? `<img class="logo-prev" src="${esc(ER.publicUrl(c.logo_path))}" alt="${tt("logo")}">` : ""}${ER.field(t("logo"), `<input type="file" name="logo" accept="image/png,image/jpeg,image/webp">`, { hint: t("logoHint") })}</div>
      </fieldset>${save}</form>`;
  else if (tab === "regional") {
    const rates = st.exchange_rates || { LBP: 89500 };
    body = `<form class="form card" id="setRegional"><fieldset ${can ? "" : "disabled"}><div class="grid3">
      ${ER.field(t("defaultLanguage"), ER.langSelect("locale", c.locale), { hint: t("defaultLanguageHint") })}
      ${ER.field(t("timezone"), `<input name="timezone" maxlength="60" dir="ltr" value="${v(c.timezone)}" list="tzList"><datalist id="tzList"><option>Asia/Beirut</option><option>Asia/Dubai</option><option>Asia/Riyadh</option><option>Europe/London</option><option>Europe/Paris</option><option>America/New_York</option></datalist>`)}
      ${ER.field(t("currencySymbol"), `<input name="currency" required maxlength="6" value="${v(c.currency)}">`, { req: true })}
      ${ER.field(t("baseCurrency"), `<input name="base_currency" required pattern="[A-Z]{3}" maxlength="3" dir="ltr" value="${v(st.base_currency || "USD")}">`, { hint: t("baseCurrencyHint") })}
      ${ER.field(t("phoneCountryCode"), `<input name="phone_country_code" pattern="[0-9]{1,4}" maxlength="4" dir="ltr" value="${v(st.phone_country_code || "961")}">`)}</div>
      <h3>${tt("exchangeRates")}</h3><p class="muted small">${tt("exchangeRatesHint", { base: st.base_currency || "USD" })}</p>
      <div id="rates">${[...Object.entries(rates), ["", ""]].map(([k, r], i) => `<div class="grid2"><input name="rate_cur_${i}" maxlength="3" pattern="[A-Z]{3}" placeholder="LBP" dir="ltr" value="${v(k)}" aria-label="${tt("currency")}"><input name="rate_val_${i}" type="number" min="0" step="any" value="${v(r)}" aria-label="${tt("exchangeRate")}"></div>`).join("")}</div>
      <h3>${tt("openingBalances")}</h3><div class="grid2">${ER.field(t("openingCash"), `<input name="opening_cash" type="number" step="0.01" value="${v(st.opening_cash ?? 0)}">`)}
      ${ER.field(t("openingBank"), `<input name="opening_bank" type="number" step="0.01" value="${v(st.opening_bank ?? 0)}">`)}</div></fieldset>${save}</form>`;
  } else if (tab === "rental") {
    const lp = st.late_policy || { mode: "hourly" };
    body = `<form class="form card" id="setRental"><fieldset ${can ? "" : "disabled"}><div class="grid3">
      ${ER.field(t("defaultKmPerDay"), `<input name="default_km_per_day" type="number" min="0" value="${v(st.default_km_per_day ?? 200)}">`)}
      ${ER.field(t("defaultExtraKmRate"), `<input name="default_extra_km_rate" type="number" min="0" step="0.01" value="${v(st.default_extra_km_rate ?? 0.2)}">`)}
      ${ER.field(t("graceMinutes"), `<input name="grace_minutes" type="number" min="0" max="600" value="${v(st.grace_minutes ?? 60)}">`, { hint: t("graceHint") })}
      ${ER.field(t("latePolicy"), ER.select("late_mode", [["hourly", t("late_hourly")], ["daily", t("late_daily")], ["none", t("late_none")]], lp.mode))}
      ${ER.field(t("lateHourlyFee"), `<input name="late_hourly_fee" type="number" min="0" step="0.01" value="${v(lp.hourly_fee ?? "")}">`, { hint: t("lateHourlyHint") })}
      ${ER.field(t("fuelChargePerEighth"), `<input name="fuel_charge_per_eighth" type="number" min="0" step="0.01" value="${v(st.fuel_charge_per_eighth ?? "")}">`)}
      ${S.capabilities && S.capabilities.installments ? ER.field(t("revenueRecognition"), ER.select("revenue_recognition", [["completion", t("recCompletion")], ["daily", t("recDaily")]], st.revenue_recognition || "completion"), { hint: t("revenueRecognitionHint") }) : ""}</div>
      <p class="muted small">${tt("contractNumbering")}: #${esc(c.next_contract_no)} · ${tt("receiptNumbering")}: #${esc(c.next_receipt_no)}</p></fieldset>${save}</form>`;
  } else if (tab === "reminders") body = `<form class="form card" id="setReminders"><fieldset ${can ? "" : "disabled"}><div class="grid2">
      ${ER.field(t("insuranceReminderDays"), `<input name="insurance_reminder_days" pattern="[0-9 ,]+" dir="ltr" value="${v((st.insurance_reminder_days || [30, 15, 7, 1]).join(", "))}">`, { hint: t("insuranceReminderHint") })}
      ${ER.field(t("licenseWarnDays"), `<input name="license_warn_days" type="number" min="0" max="365" value="${v(st.license_warn_days ?? 30)}">`)}
      ${ER.field(t("maintenanceWarnKm"), `<input name="maintenance_warn_km" type="number" min="0" value="${v(st.maintenance_warn_km ?? 500)}">`)}
      ${ER.field(t("maintenanceWarnDays"), `<input name="maintenance_warn_days" type="number" min="0" max="365" value="${v(st.maintenance_warn_days ?? 14)}">`)}</div>
      <p class="muted small">${tt("remindersCronNote")}</p></fieldset>${save}</form>`;
  else if (tab === "contracts") {
    const { data, loading } = ER.useAsync("ctTpl", async () => ER.check(await sb.from("contract_templates").select("*").eq("company_id", S.company.id).order("language")));
    body = loading ? ER.loading() : (data || []).map((tp) => `<form class="form card" id="setCt-${esc(tp.id)}" data-tpl="${esc(tp.id)}"><h3>${esc(tp.name)} — ${esc(ER.langName(tp.language))}</h3>
      <fieldset ${can ? "" : "disabled"} dir="${tp.language === "ar" ? "rtl" : "ltr"}">${["payment_terms", "mileage_policy", "fuel_policy", "damage_policy", "late_policy", "additional_terms"].map((k) =>
        ER.field(t("ct_" + k), `<textarea name="${k}" maxlength="${k === "additional_terms" ? 8000 : 3000}" rows="3">${v(tp[k])}</textarea>`)).join("")}</fieldset>${save}</form>`).join("")
      + `<div class="card"><h3>${tt("legacyTerms")}</h3><form class="form" id="setLegacyTerms"><fieldset ${can ? "" : "disabled"}>${ER.field(t("contractTerms"), `<textarea name="contract_terms" maxlength="5000" rows="4">${v(c.contract_terms)}</textarea>`)}</fieldset>${save}</form></div>`;
  } else if (tab === "messages") {
    const { data, loading } = ER.useAsync("msgTplAll", async () => ER.check(await sb.from("message_templates").select("*").eq("company_id", S.company.id).order("key").order("language")));
    body = loading ? ER.loading() : `<form class="form card" id="setMessages"><p class="muted small">${tt("templateVars")}: <code dir="ltr">{customer} {contract_no} {car} {pickup} {return} {total} {balance} {amount} {receipt_no} {company}</code></p>
      <fieldset ${can ? "" : "disabled"}>${(data || []).map((m) => ER.field(`${t("msg_" + m.key)} — ${ER.langName(m.language)}`, `<textarea name="m_${esc(m.id)}" maxlength="2000" rows="2" dir="${m.language === "ar" ? "rtl" : "ltr"}">${v(m.body)}</textarea>`)).join("")}</fieldset>${save}</form>`;
  } else if (tab === "booking") {
    const link = c.slug ? ER.appUrl().replace(/[^/]*$/, "") + "book.html?c=" + c.slug : "";
    body = `<form class="form card" id="setBooking">${ER.hasFeature("online_booking") ? "" : `<div class="banner">${tt("errPlanFeature")}</div>`}
      <fieldset ${can && ER.hasFeature("online_booking") ? "" : "disabled"}>
      <label class="f check"><input type="checkbox" name="booking_enabled" ${c.booking_enabled ? "checked" : ""}> ${tt("enableOnlineBooking")}</label>
      <div class="grid2">${ER.field(t("bookingSlug"), `<input name="slug" pattern="[a-z0-9][a-z0-9\\-]{2,40}" maxlength="41" dir="ltr" value="${v(c.slug)}" placeholder="my-rentals">`, { hint: t("slugHint") })}
      ${ER.field(t("minLeadHours"), `<input name="booking_min_lead_hours" type="number" min="0" max="168" value="${v(st.booking_min_lead_hours ?? 2)}">`)}</div>
      ${link ? `<p>${tt("bookingLink")}: <a href="${esc(link)}" target="_blank" rel="noopener" dir="ltr">${esc(link)}</a></p>` : ""}
      <p class="muted small">${tt("bookingPrivacy")}</p></fieldset>${save}</form>`;
  } else if (tab === "integrations") {
    const { data, loading } = ER.useAsync("integrations", async () => ER.check(await sb.rpc("get_integrations", { p_company: S.company.id })) || []);
    const wa = (data || []).find && (data || []).find((x) => x.provider === "whatsapp_cloud");
    const gps = (data || []).find && (data || []).find((x) => x.provider === "gps_webhook");
    const endpoint = window.EASY_RENTAL_CONFIG.supabaseUrl + "/rest/v1/rpc/gps_ingest";
    const adapter = window.EASY_RENTAL_CONFIG.supabaseUrl + "/functions/v1/gps-adapter";
    // the provider adapter (supabase/functions/gps-adapter) is shown only once it is deployed
    // Checked in the background and inserted into its own placeholder: re-rendering the page here would wipe
    // whatever the user is typing in the forms below.
    if (ER.hasFeature("gps") && !("gpsAdapter" in S.cache) && !S.gpsAdapterProbe) {
      S.gpsAdapterProbe = fetch(adapter, { method: "GET" }).then(async (r) => { const j = await r.json().catch(() => ({})); return r.status === 401 && j.error === "missing token"; }, () => false)
        .then((on) => { S.cache.gpsAdapter = on; S.gpsAdapterProbe = null; const el = ER.$("#gpsAdapterBlock"); if (el && on) el.innerHTML = adapterHtml(); });
    }
    const adapterOn = S.cache.gpsAdapter === true;
    const adapterHtml = () => `<h4>${tt("gpsAdapters")}</h4><p class="muted small">${tt("gpsAdaptersHint")}</p>
      <dl class="kv-list" dir="ltr"><dt>Traccar server (forward.json = true)</dt><dd><code>forward.url = ${esc(adapter)}?format=traccar&amp;token=&lt;token&gt;</code></dd>
      <dt>Traccar Client / OsmAnd</dt><dd><code>${esc(adapter)}?format=osmand&amp;token=&lt;token&gt;</code></dd>
      <dt>JSON (device_id, lat, lng, speed_kmh, heading, recorded_at)</dt><dd><code>POST ${esc(adapter)}?format=generic</code> + <code>x-gps-token: &lt;token&gt;</code></dd></dl>`;
    const adapterBlock = `<div id="gpsAdapterBlock">${adapterOn ? adapterHtml() : ""}</div>`;
    body = loading ? ER.loading() : `<form class="form card" id="setWhatsapp"><h3>WhatsApp Business (Cloud API)</h3>
      <p class="muted small">${tt("waApiHint")}</p>
      <p>${tt("status")}: ${wa && wa.configured ? ER.badge("ok", t("configured")) : ER.badge("cancelled", t("notConfigured"))}</p>
      <fieldset ${can ? "" : "disabled"}><div class="grid2">${ER.field(t("waPhoneNumberId"), `<input name="phone_number_id" maxlength="40" dir="ltr" value="${v(wa && wa.config.phone_number_id)}">`)}
      ${ER.field(t("waAccessToken"), `<input name="token" type="password" autocomplete="off" dir="ltr" placeholder="${wa && wa.configured ? "••••••••" : ""}">`, { hint: t("secretWriteOnly") })}</div></fieldset>
      ${can ? `<div class="row end">${wa ? `<button type="button" class="btn danger-ghost" data-act="removeIntegration" data-p="whatsapp_cloud">${tt("remove")}</button>` : ""}<button class="btn" type="submit">${tt("save")}</button></div>` : ""}</form>
      <div class="card"><h3>${tt("gpsTracking")}</h3><p class="muted small">${tt("gpsIntegrationHint")}</p>
      <p>${tt("status")}: ${gps && gps.configured ? ER.badge("ok", t("configured")) : ER.badge("cancelled", t("notConfigured"))}</p>
      ${ER.hasFeature("gps") ? `<pre class="json" dir="ltr">POST ${esc(endpoint)}
apikey: ${esc(window.EASY_RENTAL_CONFIG.supabaseKey)}
Content-Type: application/json

{"p_token": "&lt;token&gt;", "p_device_id": "&lt;device id&gt;", "p_lat": 33.89, "p_lng": 35.50, "p_speed_kmh": 0, "p_recorded_at": "2026-01-01T10:00:00Z"}</pre>
      ${adapterBlock}
      ${can ? `<button class="btn sm" data-act="rotateGps">${tt(gps ? "rotateToken" : "generateToken")}</button>` : ""}` : `<div class="banner">${tt("errPlanFeature")}</div>`}
      <p class="muted small">${tt("geofenceHint")}</p>${ER.hasFeature("gps") ? geofencesBlock(can) : ""}</div>
      ${S.capabilities && S.capabilities.delivery ? deliveryBlocks(data || [], can) : ""}`;
  } else if (tab === "subscription") {
    const p = S.plan || {};
    const use = (n, lim) => `${n}${lim !== null && lim !== undefined ? " / " + lim : " / ∞"}`;
    body = `<div class="card"><h3>${tt("currentPlan")}: ${esc(ER.planName(S.plan, c.plan))}</h3>${ER.kv([
      [t("status"), ER.companyActive() ? ER.badge("ok", t("activeLbl")) : ER.badge("expired", t("inactive"))],
      ...(c.plan === "trial" ? [[t("trialEnds"), ER.fmtDate(c.trial_ends_at)]] : []), ...(c.subscription_ends_at ? [[t("renewsOn"), ER.fmtDate(c.subscription_ends_at)]] : []),
      [t("nav_vehicles"), use(S.cars.filter((x) => x.status !== "sold").length, p.max_vehicles)], [t("members"), use(S.members.length, p.max_users)], [t("nav_branches"), use(S.branches.length, p.max_branches)],
      [t("features"), (p.features || []).map((f) => tt("feat_" + f)).join(" · ") || "—"]])}
      ${S.capabilities && S.capabilities.billing ? "" : `<p class="muted small">${tt("subscriptionNote")}</p>`}</div>
      ${S.capabilities && S.capabilities.billing && ER.billingSection ? ER.billingSection() : ""}`;
  } else body = `<form class="form card" id="setAccount"><div class="grid2">${ER.field(t("yourName"), `<input name="display_name" maxlength="80" value="${v(S.membership.display_name)}">`)}
      ${ER.field(t("email"), `<input readonly dir="ltr" value="${v(S.user.email)}">`)}${ER.field(t("newPassword"), `<input name="password" type="password" minlength="8" autocomplete="new-password" dir="ltr">`, { hint: t("passwordHint") })}
      ${ER.field(t("theme"), ER.select("theme", [["system", t("themeSystem")], ["light", t("themeLight")], ["dark", t("themeDark")]], ER.lsGet("er_theme") || "system", 'data-change="theme"'))}
      ${ER.field(t("interfaceLanguage"), ER.langSelect("ui_lang", S.lang, 'data-change="uiLang" id="uiLang"'), { hint: t("interfaceLanguageHint") })}</div>
      ${ER.nativeAccountFields ? ER.nativeAccountFields() : ""}
      <p class="form-err hidden" role="alert"></p><div class="row between"><div class="row gap-s"><button type="button" class="btn sec" data-act="newCompany">＋ ${tt("createCompany")}</button></div><button class="btn" type="submit">${tt("save")}</button></div></form>`;
  return `<div class="page-head"><h1>${tt("nav_settings")}</h1></div><div class="settings-layout"><nav class="settings-nav" aria-label="${tt("nav_settings")}">${visible.map(([k, l]) => `<a class="${k === tab ? "on" : ""}" href="${ER.href("settings/" + k)}">${esc(l)}</a>`).join("")}</nav><section>${body}</section></div>`;
}
// e-mail alerts (Resend) and automatic customer WhatsApp reminders (Cloud API templates)
const AUTO_WA_CUSTOMER = ["return_reminder", "overdue_notice", "payment_reminder"];
const autoWaKeys = () => (S.capabilities && S.capabilities.staffPhone ? [...AUTO_WA_CUSTOMER, "staff_alert"] : AUTO_WA_CUSTOMER);
// body variables of each Meta template, in order (must match notify-dispatch TEMPLATE_PARAMS)
const WA_PARAMS = { return_reminder: ["customer", "car", "returnDate"], overdue_notice: ["customer", "car", "returnDate"], payment_reminder: ["customer", "balance", "contractNo"], staff_alert: ["company", "alertText"] };
const waParamsHint = (k) => WA_PARAMS[k].map((v, i) => `{{${i + 1}}} ${t("waVar_" + v)}`).join(t("listSep"));
function deliveryBlocks(integrations, can) {
  const em = integrations.find((x) => x.provider === "email_resend"), wa = integrations.find((x) => x.provider === "whatsapp_cloud");
  const auto = ER.settings().auto_whatsapp || {};
  const { data: log } = ER.useAsync("deliveries", async () => ER.check(await sb.from("notification_deliveries").select("id, channel, audience, recipient, template_key, status, error, created_at, sent_at")
    .eq("company_id", S.company.id).order("created_at", { ascending: false }).limit(50)));
  return `<form class="form card" id="setEmail"><h3>${tt("emailAlerts")}</h3><p class="muted small">${tt("emailAlertsHint")}</p>
    <p>${tt("status")}: ${em && em.configured ? ER.badge("ok", t("configured")) : ER.badge("cancelled", t("notConfigured"))}</p>
    <fieldset ${can ? "" : "disabled"}><div class="grid2">${ER.field(t("emailFrom"), `<input name="from" maxlength="200" dir="ltr" required placeholder="Easy Rental <alerts@your-domain.com>" value="${esc(em && em.config.from || "")}">`, { req: true })}
      ${ER.field(t("resendApiKey"), `<input name="key" type="password" autocomplete="off" dir="ltr" placeholder="${em && em.configured ? "••••••••" : "re_…"}">`, { hint: t("secretWriteOnly") })}</div></fieldset>
    ${can ? `<div class="row end">${em ? `<button type="button" class="btn danger-ghost" data-act="removeIntegration" data-p="email_resend">${tt("remove")}</button>` : ""}<button class="btn" type="submit">${tt("save")}</button></div>` : ""}</form>
  <form class="form card" id="setAutoWa"><h3>${tt("autoWhatsapp")}</h3><p class="muted small">${tt("autoWhatsappHint")}</p>
    ${wa && wa.configured ? "" : `<div class="banner">${tt("autoWhatsappNeedsApi")}</div>`}
    <fieldset ${can && wa && wa.configured ? "" : "disabled"}>${autoWaKeys().map((k) => { const c = auto[k] || {};
      return `<div class="grid3"><label class="check"><input type="checkbox" name="${k}_on" ${c.enabled ? "checked" : ""}> ${tt("msg_" + k)}</label>
        ${ER.field(t("metaTemplateName"), `<input name="${k}_tpl" maxlength="100" dir="ltr" value="${esc(c.template || "")}" placeholder="${k}">`, { hint: waParamsHint(k) })}
        <div class="grid2">${ER.field(t("templateLanguageAr"), `<input name="${k}_lang" maxlength="10" dir="ltr" pattern="[a-z]{2}(_[A-Z]{2})?" value="${esc(c.lang_ar || "ar")}">`)}
        ${ER.field(t("templateLanguageEn"), `<input name="${k}_lang_en" maxlength="10" dir="ltr" pattern="[a-z]{2}(_[A-Z]{2})?" value="${esc(c.lang_en || "en")}">`)}</div></div>`; }).join("")}
      <p class="muted small">${tt("templateLanguageHint")}</p></fieldset>
    ${can ? `<p class="form-err hidden" role="alert"></p><div class="row end"><button class="btn" type="submit">${tt("save")}</button></div>` : ""}</form>
  <div class="card"><h3>${tt("deliveryLog")}</h3>${log && !log.__error ? ER.table("deliveries", { rows: log, empty: t("nothing"), defaultSort: ["created_at", -1],
    cols: [{ key: "created_at", label: t("date"), render: (x) => ER.fmtDateTime(x.created_at) },
      { key: "channel", label: t("channels"), render: (x) => esc(x.channel === "email" ? t("emailChannel") : "WhatsApp") },
      { key: "recipient", label: t("recipient"), render: (x) => `<span dir="ltr">${esc(x.recipient)}</span>` },
      { key: "template_key", label: t("type"), render: (x) => (x.template_key ? tt("msg_" + x.template_key) : tt("alert")) },
      { key: "status", label: t("status"), render: (x) => `${ER.badge(x.status === "sent" ? "ok" : x.status === "pending" ? "new" : "expired", t("ds_" + x.status))}${x.error ? `<div class="muted small">${esc(x.error)}</div>` : ""}` }] }) : ER.loading()}</div>`;
}
Object.assign(ER.forms, {
  setEmail: async (f) => {
    const from = f.from.value.trim();
    if (!/^[^<>]*<?[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+>?$/.test(from)) throw new Error(t("invalidEmail"));
    ER.check(await sb.rpc("set_integration", { p_company: S.company.id, p_provider: "email_resend", p_config: { from }, p_secret: f.key.value.trim() || null }));
    ER.invalidate("integrations"); ER.toast(t("saved"), "ok"); ER.render();
  },
  setAutoWa: async (f) => {
    const auto = {};
    for (const k of autoWaKeys()) {
      const on = f.elements[k + "_on"].checked, tpl = f.elements[k + "_tpl"].value.trim();
      if (on && !/^[a-z0-9_]{1,100}$/.test(tpl)) throw new Error(t("templateNameInvalid") + ": " + t("msg_" + k));
      auto[k] = { enabled: on, template: tpl, lang_ar: f.elements[k + "_lang"].value.trim() || "ar", lang_en: f.elements[k + "_lang_en"].value.trim() || "en" };
    }
    await saveSettings({ auto_whatsapp: auto });
  },
});
function geofencesBlock(can) {
  const { data } = ER.useAsync("geofences", async () => ER.check(await sb.from("geofences").select("*").eq("company_id", S.company.id).order("name")));
  const rows = data && !data.__error ? data : [];
  return `<h3>${tt("geofences")}</h3>${rows.length ? `<ul class="plain">${rows.map((g) => `<li>${esc(g.name)} — <span dir="ltr">${g.center_lat}, ${g.center_lng} · ${ER.fmtNum(g.radius_m)} m</span>
    ${can ? `<button class="btn xs danger-ghost" data-act="geoDel" data-id="${esc(g.id)}">${tt("delete")}</button>` : ""}</li>`).join("")}</ul>` : `<p class="muted small">${tt("nothing")}</p>`}
    ${can ? `<form class="form" id="geoForm"><div class="grid3">${ER.field(t("name"), `<input name="name" required maxlength="80">`)}${ER.field(t("latitude"), `<input name="lat" type="number" step="any" min="-90" max="90" required>`)}
      ${ER.field(t("longitude"), `<input name="lng" type="number" step="any" min="-180" max="180" required>`)}${ER.field(t("radiusM"), `<input name="radius" type="number" min="50" max="2000000" value="20000" required>`)}</div>
      <button class="btn sm" type="submit">＋ ${tt("addGeofence")}</button></form>` : ""}`;
}
ER.forms.geoForm = async (f) => {
  ER.check(await sb.from("geofences").insert({ company_id: S.company.id, name: f.name.value.trim(), center_lat: num(f.lat.value), center_lng: num(f.lng.value), radius_m: num(f.radius.value) }));
  ER.invalidate("geofences"); ER.render(); ER.toast(t("saved"), "ok");
};
ER.actions.geoDel = async (el) => { ER.check(await sb.from("geofences").delete().eq("id", el.dataset.id)); ER.invalidate("geofences"); ER.render(); };
const saveSettings = async (patch, cols = {}) => {
  ER.check(await sb.from("companies").update({ ...cols, settings: { ...ER.settings(), ...patch } }).eq("id", S.company.id));
  await ER.refreshCompany(); ER.toast(t("saved"), "ok"); ER.render();
};
Object.assign(ER.forms, {
  setCompany: async (f) => {
    const row = { name: f.name.value.trim(), phone: ER.optStr(f.phone.value), email: ER.optStr(f.email.value), website: ER.optStr(f.website.value), tax_id: ER.optStr(f.tax_id.value), address: ER.optStr(f.address.value) };
    const file = f.logo.files[0]; if (file) row.logo_path = await ER.upload(file, { entityType: "company", entityId: S.company.id, bucket: "public-assets" });
    ER.check(await sb.from("companies").update(row).eq("id", S.company.id)); await ER.refreshCompany(); ER.toast(t("saved"), "ok"); ER.render();
  },
  setRegional: async (f) => {
    const rates = {};
    for (let i = 0; f.elements["rate_cur_" + i]; i++) { const k = f.elements["rate_cur_" + i].value.trim().toUpperCase(), r = num(f.elements["rate_val_" + i].value); if (/^[A-Z]{3}$/.test(k) && r > 0 && k !== f.base_currency.value) rates[k] = r; }
    await saveSettings({ base_currency: f.base_currency.value.toUpperCase(), exchange_rates: rates, phone_country_code: f.phone_country_code.value, opening_cash: num(f.opening_cash.value), opening_bank: num(f.opening_bank.value) },
      { locale: f.locale.value, timezone: f.timezone.value.trim() || "Asia/Beirut", currency: f.currency.value.trim() });
  },
  setRental: (f) => saveSettings({ default_km_per_day: ER.optNum(f.default_km_per_day.value), default_extra_km_rate: ER.optNum(f.default_extra_km_rate.value), grace_minutes: num(f.grace_minutes.value),
    late_policy: { mode: f.late_mode.value, hourly_fee: ER.optNum(f.late_hourly_fee.value) }, fuel_charge_per_eighth: ER.optNum(f.fuel_charge_per_eighth.value),
    ...(f.revenue_recognition ? { revenue_recognition: f.revenue_recognition.value } : {}) }),
  setReminders: (f) => {
    const days = [...new Set(f.insurance_reminder_days.value.split(/[ ,]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 365))].sort((a, b) => b - a);
    if (!days.length) throw new Error(t("errInvalid"));
    return saveSettings({ insurance_reminder_days: days, license_warn_days: num(f.license_warn_days.value), maintenance_warn_km: num(f.maintenance_warn_km.value), maintenance_warn_days: num(f.maintenance_warn_days.value) });
  },
  setLegacyTerms: async (f) => { ER.check(await sb.from("companies").update({ contract_terms: ER.optStr(f.contract_terms.value) }).eq("id", S.company.id)); await ER.refreshCompany(); ER.toast(t("saved"), "ok"); },
  setMessages: async (f) => {
    for (const el of ER.$$("textarea", f)) { const id = el.name.slice(2); ER.check(await sb.from("message_templates").update({ body: el.value.trim() || "-", updated_at: new Date().toISOString() }).eq("id", id)); }
    ER.invalidate("msg"); delete S.cache.msgTpl; ER.toast(t("saved"), "ok");
  },
  setBooking: async (f) => {
    const slug = f.slug.value.trim().toLowerCase() || null;
    if (f.booking_enabled.checked && !slug) throw new Error(t("slugRequired"));
    await saveSettings({ booking_min_lead_hours: num(f.booking_min_lead_hours.value) }, { slug, booking_enabled: f.booking_enabled.checked });
  },
  setWhatsapp: async (f) => {
    ER.check(await sb.rpc("set_integration", { p_company: S.company.id, p_provider: "whatsapp_cloud", p_config: { phone_number_id: f.phone_number_id.value.trim() }, p_secret: f.token.value.trim() || null }));
    ER.invalidate("integrations"); await saveSettings({ whatsapp_api: !!f.phone_number_id.value.trim() });
  },
  setAccount: async (f) => {
    if (f.display_name.value.trim() !== (S.membership.display_name || "")) {
      ER.check(await sb.rpc("set_display_name", { p_company: S.company.id, p_name: f.display_name.value.trim() }));
      S.membership.display_name = f.display_name.value.trim(); await ER.reload();
    }
    if (f.password.value) { if (f.password.value.length < 8) throw new Error(t("passwordHint")); ER.check(await sb.auth.updateUser({ password: f.password.value })); f.password.value = ""; }
    ER.toast(t("saved"), "ok");
  },
});
// per-template contract forms have dynamic ids
document.addEventListener("submit", async (e) => {
  const f = e.target; if (!f.id || !f.id.startsWith("setCt-")) return; e.preventDefault();
  try {
    const row = Object.fromEntries(["payment_terms", "mileage_policy", "fuel_policy", "damage_policy", "late_policy", "additional_terms"].map((k) => [k, ER.optStr(f.elements[k].value)]));
    ER.check(await sb.from("contract_templates").update({ ...row, updated_at: new Date().toISOString() }).eq("id", f.dataset.tpl)); ER.toast(t("saved"), "ok"); ER.invalidate("ctTpl");
  } catch (err) { ER.fail(err); }
});
Object.assign(ER.actions, {
  removeIntegration: async (el) => { if (!(await ER.confirm({ title: t("removeIntegration"), danger: true, confirmText: t("remove") }))) return;
    ER.check(await sb.rpc("remove_integration", { p_company: S.company.id, p_provider: el.dataset.p })); ER.invalidate("integrations");
    if (el.dataset.p === "whatsapp_cloud") await saveSettings({ whatsapp_api: false }); else ER.render(); },
  rotateGps: async () => {
    if (!(await ER.confirm({ title: t("rotateToken"), message: t("rotateTokenMsg") }))) return;
    const tok = ER.check(await sb.rpc("rotate_gps_token", { p_company: S.company.id }));
    ER.invalidate("integrations"); ER.render();
    ER.sheet(t("gpsToken"), `<p>${tt("tokenShownOnce")}</p><input readonly dir="ltr" value="${esc(tok)}" aria-label="${tt("gpsToken")}"><button class="btn mt-s" data-act="copy" data-v="${esc(tok)}">${tt("copy")}</button>`);
  },
});

// ---------------------------------------------------------------- platform admin (super admin): companies + plans only, no tenant data
function viewAdmin(route) {
  if (!S.isPlatformAdmin) return ER.empty(t("noPermission"));
  const atab = (route && route.id) || "companies";
  const atabs = S.capabilities && S.capabilities.billing ? ER.tabsBar([["companies", t("companies")], ["invoices", t("invoices")], ["plans", t("plansPricing")], ["platform", t("platformSettings")]], atab, "admin") : "";
  if (atab !== "companies" && ER.adminBillingView) return `<div class="page-head"><h1>${tt("nav_admin")}</h1></div>${atabs}<section class="tab-body">${ER.adminBillingView(atab)}</section>`;
  const { data, loading } = ER.useAsync("adminCos", async () => {
    const [cos, plans] = await Promise.all([sb.rpc("admin_companies"), sb.from("plans").select("*").order("sort")]);
    return { cos: ER.check(cos), plans: ER.check(plans) };
  });
  if (loading) return ER.loading();
  if (!data || data.__error) return "";
  return `<div class="page-head"><h1>${tt("nav_admin")}</h1></div>${atabs}<p class="muted">${tt("adminHint")}</p>
  ${ER.table("adminCos", { rows: data.cos, search: (c) => c.name, exportName: "companies",
    cols: [{ key: "name", label: t("company"), render: (c) => `<b>${esc(c.name)}</b>` }, { key: "plan", label: t("plan"), render: (c) => ER.select("plan", data.plans.map((p) => [p.id, ER.planName(p)]), c.plan, `data-change="adminPlan" data-id="${esc(c.id)}" aria-label="${tt("plan")}"`) },
      { key: "trial_ends_at", label: t("trialEnds"), render: (c) => ER.fmtDate(c.trial_ends_at) }, { key: "subscription_ends_at", label: t("renewsOn"), render: (c) => ER.fmtDate(c.subscription_ends_at) },
      { key: "vehicles", label: t("nav_vehicles"), cls: "num" }, { key: "users", label: t("members"), cls: "num" }, { key: "branches", label: t("nav_branches"), cls: "num" },
      { key: "rentals", label: t("rentals"), cls: "num" }, { key: "created_at", label: t("created"), render: (c) => ER.fmtDate(c.created_at) },
      { key: "act", label: "", sort: false, render: (c) => `<button class="btn xs sec" data-act="adminDates" data-id="${esc(c.id)}" data-plan="${esc(c.plan)}">${tt("dates")}</button>` }] })}`;
}
ER.changes.adminPlan = async (el) => { ER.check(await sb.rpc("admin_set_plan", { p_company: el.dataset.id, p_plan: el.value })); ER.invalidate("adminCos"); ER.toast(t("saved"), "ok"); ER.render(); };
ER.actions.adminDates = (el) => ER.sheet(t("dates"), `<form class="form" id="adminDatesForm" data-id="${esc(el.dataset.id)}" data-plan="${esc(el.dataset.plan)}">
  ${ER.field(t("trialEnds"), `<input type="date" name="trial">`)}${ER.field(t("renewsOn"), `<input type="date" name="sub">`, { hint: t("emptyNoExpiry") })}<button class="btn block" type="submit">${tt("save")}</button></form>`);
ER.forms.adminDatesForm = async (f) => {
  ER.check(await sb.rpc("admin_set_plan", { p_company: f.dataset.id, p_plan: f.dataset.plan, p_trial_ends: f.trial.value ? ER.fromLocalInput(f.trial.value + "T23:59") : null,
    p_subscription_ends: f.sub.value ? ER.fromLocalInput(f.sub.value + "T23:59") : null }));
  ER.closeSheet(); ER.invalidate("adminCos"); ER.render();
};

ER.views.notifications = { render: viewNotifications };
ER.views.team = { render: viewTeam };
ER.views.branches = { render: viewBranches };
ER.views.settings = { render: viewSettings };
ER.views.admin = { render: viewAdmin };
})();
