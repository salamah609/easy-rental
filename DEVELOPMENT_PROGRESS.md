# Development progress — Easy Rental SaaS

_Last updated: 2026-11-30 (round 5: verification, production database upgrade)_

## ▶ Resume here
**State (2026-11-30, end of day):** pull request #1 open, **not merged** (the live site still serves the old app from `main`). **Production database upgraded** (approved): migrations `20261130000000_notification_delivery` (sections 1–3), `20261201000000_audit_fixes`, `20261202000000_round4` (applied as 3 parts) and `20261203000000_hardening` are applied and recorded in Supabase; they now live in `supabase/migrations/`. Verified after install: every existing row identical to backup v2 (only approved change: Free Trial allows 2 branches); production schema identical (10-category catalog checksum) to the local twin on which all DB suites pass; live checks as the owner / another user / anonymous pass; Super Admin = Salam.ah owner only. The old app on `main` keeps working (nothing removed or renamed).
**Not done (needs approval):** `supabase/pending/20261204000000_notify_dispatch_schedule.sql` (15-minute alert scheduler) + deploying `notify-dispatch`; merging PR #1. Stripe stays off.
**Rollback:** `supabase/rollback/20261130-20261203_install_rollback.sql` (verified on the twin: restores the previous structure and every existing row; drops the new tables and their data).

**How to run tests:** `npm install` · `npm run build` · `npm test` · `npm run lint` (Deno) · `npm run test:functions` (Deno) · `node tests/e2e/smoke.js` · `npm run test:a11y` · `npm run test:db` (local PostgreSQL; production twin + upgrade on realistic data + 6 suites) · `npm run test:live` (needs network + test account).

## Round 7 (2026-12-01): audit fixes H1, M1–M4 (branch `fix/audit-h1-m1-m4`, stacked on PR #2)
- **H1 exchange rates**: `ER.readRate` (js/maintenance.js) in all 4 money forms (payments, expenses, maintenance, insurance):
  base currency = 1; foreign currency rate required (no more silent 1); >10x from the company rate refused; >25% asks first.
  Database backstop (pending): `private.check_exchange_rate()` on payments, expenses, maintenance_records, car_insurances.
- **M1** settled bookings: amounts/dates/mileage/vehicle/status of a returned booking only by owner, manager or `finance.manage`
  (`private.rentals_settled_guard`, pending). Notes, contact details, signed contract and payments stay open to staff.
- **M2** `rentals_return_after_pickup` constraint (pending); reopening a returned booking is covered by M1.
- **M3** booking an overdue vehicle asks for confirmation (app only; hand-over stays blocked by the database).
- **M4** vehicles with bookings cannot be deleted (`private.cars_delete_guard`, pending); company cascade unaffected.
- Pending file: `supabase/pending/20261206000000_audit_fixes_h1_m1_m4.sql`; rollback `supabase/rollback/20261206_audit_fixes_h1_m1_m4_rollback.sql`
  (verified: structure after rollback identical). NOT applied to production.
- Tests: `tests/db/audit_fixes.sql` (28 checks), `tests/e2e/fixes.js` (24 checks, `npm run test:fixes`), both in CI.
- PR #2 review fix: saving the language preference no longer blocks sign-in on a network failure (committed to PR #2).

## Round 6 (2026-11-30): bilingual interface (Arabic / English)
Built on the existing localization (no new library). Branch `ccr-5594a1c0-un7luy`, PR pending review.
- **One dictionary**: `i18n.js`, one `[English, Arabic]` pair per key (1,206 keys). The booking portal's separate dictionary moved in (`bk_*` keys).
  `ER.t(key, vars)` / `ER.tt` (escaped); `ER.inLang(lang, fn)` builds a document in another language without touching the screen.
- **Per-user language**: saved on the user's account (Supabase Auth user metadata `lang`, no table or migration) and on the device.
  Order at sign-in: choice just made on the sign-in screen → account preference → this device → company default. Switch: header,
  sign-in and setup screens (`[data-act=lang]`), Settings → My account (`#uiLang`). RTL/LTR via `<html dir>`, set before first paint.
- **Documents in their own language**: contracts (per booking, as before), receipts and inspection reports (default: the contract's
  language), subscription invoices (preview with a language choice), CSV exports (menu: Arabic / English; data exported as entered).
- **Messages**: form validation messages and all database / sign-in errors translated (`SERVER_ERRORS` in `core.js`; a unit test fails
  if a new `raise exception` has no translation). Unknown English server messages are never shown in the Arabic interface.
- **Formatting**: Latin digits with `1,234.50` separators in both languages (Lebanese business convention; Arabic-locale separators
  `1.234,5` would be misread), dd/mm/yyyy dates, month names per language (Levantine Arabic: تشرين الثاني). USD/LBP unchanged.
- **Pending (needs approval, not applied)**: `supabase/pending/20261205000000_staff_alert_language.sql`: staff e-mail/WhatsApp alerts
  in each member's own language (today: company default). Only matters once automatic alert delivery is switched on.
- **Tests**: `npm run test:i18n` (306 checks: switching, persistence per user, RTL/LTR, untranslated text on 46 screens and 8
  dialogs in both languages, validation, errors, documents, CSV, portal, phone/tablet layouts, data unchanged); 5 new unit tests;
  DB suite `tests/db/i18n_staff_language.sql`.

## Round 5 (2026-11-30): verification, fixes, deployment
- **Production-twin database** (`tests/db/local/`): a local PostgreSQL 16 with a minimal Supabase stand-in replays the original tables (taken read-only from the production catalog — they were never in the repository), all 10 migrations and the production-only objects of the original app. A catalog fingerprint (columns, constraints, functions, function privileges, indexes, policies, RLS flags, table and column grants) is **identical to production**; triggers differ only by Supabase's internal storage triggers. `run.sh --pending` then seeds realistic data, applies all pending files **in order**, proves every existing row is unchanged (only intended change: Free Trial allows 2 branches) and runs all DB suites (security & tenant isolation 70 checks, analytics, staff WhatsApp 19, phase 6 10). Runs in CI.
- **Migration order**: `migrations/*` (applied) → `pending/20261130000000_notification_delivery.sql` → `20261201000000_audit_fixes.sql` → `20261202000000_round4.sql` → `20261203000000_hardening.sql`. The only function redefined across pending files is `queue_deliveries` (later version is the superset).
- **Backup**: all production app data exported read-only (9 non-empty tables, 120 rows: 1 company, its owner membership, defaults, 45 audit entries; no vehicles, customers, rentals, payments or files). Restored into the twin: **row counts and checksums identical to production** for every table. The full upgrade was then rehearsed on this restored data: all pending files apply, data unchanged (except the trial branch limit), owner functions work. The backup file is kept outside the repository (contains personal data) and was sent to the owner.
- **New hardening file** `pending/20261203000000_hardening.sql`: revokes TRUNCATE/TRIGGER/REFERENCES from the API roles on all app tables (TRUNCATE bypasses RLS), codifies production's restriction of `create_company` / `accept_invitation` to signed-in users and of `private.is_active`, and adds 11 indexes for foreign keys to user accounts (performance advisor).
- **Repo vs production gaps documented**: the original app's tables, RLS, policies, indexes, grants and 3 functions existed only in production; now captured in `tests/db/local/00_base.sql` (generated) and `99_production_only.sql`.
- **Fixes**: `whatsapp-send` also refuses companies whose trial/subscription has ended (redeployed); `gps-adapter` strict-TypeScript fixes (deployed); card-checkout return now handled after a full page load (Stripe redirect) — previously only on in-app navigation; contract versions table overflowed phone screens (all such tables now scroll inside their box); tab bars and the settings menu squeezed their labels on phones (labels overlapped) and the current item could be off-screen — now fixed size, scrollable, current item scrolled into view; a confirm-dialog focus race could throw a JS error.
- **Checks added to CI**: Deno type check of all Edge Functions; the production-twin database run. Browser tests now check every round-4 page at phone width (no horizontal scroll, labels not squeezed, current menu item visible).
- **Super Admin**: console verified in browser tests (plans & prices, invoices, platform settings); production has **no Super Admin yet** — adding one is a database write, awaiting approval.

## Round 4 (complete, 2026-11-30)
Server changes for this round are in `supabase/pending/20261202000000_round4.sql` (apply after the two earlier pending files). Each section is verified on the production schema inside rolled-back transactions; the UI enables each feature only when its table exists.

- **Phase 1 — Installments & revenue recognition: done (pending server install).** Monthly payment plans on bookings (count, first due date, optional upfront; equal amounts with the rounding remainder on the last; month-end clamping), payments allocated to installments by due date (paid / partly paid / due soon / overdue / upcoming), "pay next / pay overdue" buttons, plan editing and removal, automatic re-planning after extensions, finance tab of open installments with WhatsApp reminders, overdue-installments KPI. Company setting to recognise revenue on completion (default) or spread daily across the months a rental covers, in the finance summary, monthly chart and vehicle profitability. Customer-credits tab for cancelled bookings with unrefunded money (works now, no server change). Tests: 3 new unit tests (schedules, allocation, recognition), 12 new browser checks, rolled-back DB probe (plans, overdue = 500, daily revenue = 800/1800, isolation from other companies and the maintenance role).
- **Phase 2 — Subscription billing: done (pending server install + provider keys).** Prices per plan (monthly / yearly, currency; empty = "price on request"), editable by the Super Admin together with limits and features. Company owners choose a plan and cycle → an invoice is created (an open invoice for the same plan is reused, superseded ones voided). Payment by bank transfer (instructions + reference shown on the invoice, Super Admin marks it paid with the transfer reference) or by card through Stripe Checkout when the Super Admin enables it. Paying extends `subscription_ends_at` from the later of now / current end / trial end and sets the plan; payment is idempotent (webhook event ids recorded, an invoice can only be paid once, amount must match). Printable invoice, invoice history, billing e-mail. Super Admin console tabs: companies, invoices (filter, mark paid, void), plans & pricing, platform settings. Card checkout: Edge Function `supabase/pending/functions/billing/` (creates the Checkout session as the signed-in owner under RLS, validates the return URL against `APP_ORIGINS`; webhook verifies the Stripe signature with a 5-minute replay window). Needs secrets `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `APP_ORIGINS`, deployed with JWT verification off (the webhook authenticates by signature). Bank-transfer billing works without any provider. Tests: billing unit suite (signature valid / tampered / replayed / wrong secret, checkout form, return-URL allow-list, duplicate and amount-mismatch events), 18 new browser checks, rolled-back DB probe (owner-only plan choice, no self-activation, other-company isolation, double payment does not extend twice, yearly adds 1 year, webhook RPC refused to signed-in users).
- **Phase 3 — Text (selectable, searchable) PDF contracts: done (no server change).** New engine `js/textpdf.js` (loaded only when a PDF is requested) draws real text with pdf-lib, shapes Arabic with fontkit and the embedded, subsetted Cairo font (OFL; Arabic + Latin in one font), and orders mixed Arabic / English / number runs with a bidi implementation (weak types, bracket pairs, neutrals, isolates for phones/plates/amounts, mirroring). Right-to-left layout of tables and headers in Arabic, word wrapping, automatic page breaks, page numbers ("Page n of N"), embedded logo (PNG/JPEG) and signature images, PDF title/author/language metadata. Lam-alef ligature mapped so copy/search returns the right letters; runs written in reading order so search finds "البند 40"-style mixed phrases. Contract PDF button now produces this text PDF (old image PDF kept as automatic fallback); receipts got a PDF button too. Print → "Save as PDF" still works. Tests: 4 unit tests (bidi cases, wrapping, Arabic render extracted again with pdf.js — searchable phrases, 2+ pages, page numbers, no page images, metadata; English render with symbol fallback and image), 4 browser checks (Arabic contract, English contract, receipt — text extracted from the downloaded files). Visual check of rendered pages done. Limits: WebP logos are skipped in the PDF (PNG/JPEG only); characters outside the font (emoji) are dropped.
- **Phase 4 — Staff phone numbers + WhatsApp alerts to staff: done (pending server install).** Mobile number per team member (`memberships.phone`, international format, normalized; set by the member or by a team manager — never the owner's by a non-owner — only through `set_member_phone`; no direct column write). Each member opts in to WhatsApp alerts in their notification preferences, with a minimum priority and the existing muted types; the server records the consent time (cannot be forged by the client) and withdraws the opt-in when the number changes. Company enables a Meta-approved "staff_alert" template ({{1}} company, {{2}} alert text) in Settings → Integrations. `queue_deliveries` queues one WhatsApp per notification per eligible member (permission, branch, priority, opt-in, no duplicates); `notify-dispatch` sends it with the same alert text as the in-app notification (parameters sanitized for Meta). Team list shows phones (tap to call). Tests: dispatcher unit test (staff template, language, sanitizing, send + log), 10 browser checks, rolled-back DB suite `tests/db/round4_staff_whatsapp.sql` (20 checks: normalization, invalid numbers, colleague/other-company refusals, no direct writes, consent time, opt-in without number refused, priority/permission filtering, no duplicates, consent withdrawn on number change, delivery log hidden from staff). Needs: the notification-delivery install, the company's WhatsApp Cloud API credentials, and an approved "staff_alert" template in Meta Business Manager. Note: team members' phone numbers are visible to colleagues in the same company (team directory).
- **Phase 5 — GPS provider integrations + in-app tracking map: done (map works now; provider adapter pending deploy).** In-app maps with Leaflet 1.9.4 (vendored, BSD-2, loaded only on map pages) and OpenStreetMap tiles (attribution shown; OSM tile policy: fine for normal fleet use, a commercial tile provider can be swapped in for heavy use). Vehicle → GPS tab: map with the last position and the recent track (plus the existing history table). New **Live tracking** page (menu shown when the plan has GPS and at least one vehicle has a device ID): latest position of every tracked vehicle on one map, colour by status, speed, "last position … min ago", vehicles without a recent signal (>30 min or never) flagged, auto-refresh every 30 s while open, links to each vehicle; respects the branch filter; works on the current schema (no server change). Provider adapter Edge Function `supabase/functions/gps-adapter/` (pending deploy, JWT verification off, authenticated by the company GPS token inside `gps_ingest`): Traccar server forwarding (JSON), OsmAnd protocol / Traccar Client (query, form, and Traccar Client 9 JSON), generic JSON (single or batch ≤100); knots and m/s converted to km/h, headings normalized, invalid/no-fix points rejected, stops on bad token (401) or plan without GPS (403). Settings → Integrations shows the device URLs only when the function answers (deployed). Tests: 4 unit tests (formats, conversions, validation, ingest loop), 9 browser checks (menu visibility, fleet map + markers, speed, no-signal flag, vehicle track, adapter URLs hidden/shown), accessibility of both map pages. Positions are never simulated: everything shown comes from `vehicle_locations`.
- **Phase 6 — Remaining audit items: done (pending server install).** (1) Free Trial now allows 2 branches, matching its "multiple branches" feature (only if the limit was never changed; editable in Super Admin → Plans & pricing). (2) One free trial per account: an owner's second and later companies start with the trial already used and can subscribe immediately (the 5-companies cap stays). (3) New alerts generated every 15 minutes and resolved automatically: **overdue installments** (amount due to date minus payments; high after 14 days; payments.record), **subscription / trial ending within 7 days** (high within 3 days; owners and settings managers) and **open subscription invoices**; shown in-app, by e-mail and on staff WhatsApp like the other alerts, linked to the booking or the subscription page. The `refresh_company_notifications` replacement was built from the repository copy, whose body is byte-identical to production once comments are removed (checked by checksum). Customer credits for unrefunded cancelled bookings were already completed in Phase 1. Tests: rolled-back DB suite `tests/db/round4_phase6.sql` (10 checks: first/second company trial, trial branches, overdue 600 − 100 = 500 high → resolved after payment, trial ending → high alert → resolved when extended, open invoice alert → resolved, existing overdue-rental alert unchanged), dispatcher text test, browser checks for the three alert texts and links. Left as documented business rules: early return charges the booked amount by default (editable at return); vehicle average daily revenue edge case for rentals spanning the period boundary.
- **Phase 7 — Security, database, functionality and regression audit: done.** Database (read-only on production): RLS enabled on every public table; every SECURITY DEFINER function has a fixed `search_path`; `anon` has no table privileges and can execute only the 5 intended functions (GPS webhook, 3 public-booking functions, permission catalog); Supabase security advisor shows only the intentional definer-RPC warnings (each function checks permissions itself) and leaked-password protection (dashboard setting). Pending SQL: the only function defined in two pending files is `queue_deliveries`, and the later (round-4) version is the complete superset; `refresh_company_notifications` rebuilt from a copy proven identical to production. Combined end-to-end check written as `tests/db/pending_all_rollback.sql` (generator `scripts/build_pending_check.py`). Code: no secrets in the repository (only the public publishable key in `config.js`); no `eval`/`new Function`; new modules escape all user data (XSS browser test still passes); `npm audit` 0 vulnerabilities after moving the test-only PDF reader to pdf.js 4.10.38. Regression: full unit, browser-workflow and accessibility suites pass (numbers above).

## Phase 1 — Audit (done)

**Starting point**
- Static PWA (vanilla JS, no build step) deployed on GitHub Pages; one 1,100-line `app.js`; Arabic/English with RTL.
- Supabase project `salams-cars`: `companies`, `memberships` (owner/staff), `invitations`, `cars`, `customers`, `rentals`, `car_insurances`, private `contracts` storage bucket.
- Already multi-tenant with RLS on every table, security-definer helper functions, column-level UPDATE grants.
- Production data at audit time: 1 company, no cars, rentals or customers.

**Issues found and fixed**
| Issue | Severity | Fix |
|---|---|---|
| Owners could update their own `plan` / `trial_ends_at` (self-upgrade to a paid plan) | High (security) | Trigger blocks subscription fields for tenant roles; only platform admins (`admin_set_plan`) can change them |
| `rentals.signed_contract_path` had no UPDATE grant → "upload signed contract" always failed | Bug | Grant added |
| Only one open rental per car (`returned_at is null` unique index) → future reservations impossible | Functional | Replaced with a reservation lifecycle + time-range exclusion constraint |
| Advance and deposit stored as plain numbers on the rental; deposits mixed into totals | Accounting | Immutable payments ledger with separate deposit kinds |
| New tables inherited default `anon` grants incl. `TRUNCATE` | Hardening | Explicit table/column grants on every new table |
| Binary owner/staff permissions | Functional | Configurable role permissions |

## Completed features

All items below persist to the database and are covered by tests (see "Tests performed").

### Database & security (Phase 2)
- Plans (Free Trial, Basic, Professional, Enterprise + legacy) with vehicle/user/branch limits enforced by triggers, and feature flags.
- Platform super-admins (`platform_admins`), who see company/plan/usage counts only, never tenant data.
- Branches; branch-scoped members (RLS hides other branches' vehicles, rentals, payments, expenses).
- Roles: owner, manager, accountant, receptionist, maintenance, staff (legacy). 22 permissions, configurable per company and enforced in RLS (`private.has_perm`).
- Audit log trigger on 16 tables (user, action, time, record, old/new values, changed fields). Read-only; survives deletions.
- Payments cannot be edited or deleted, only voided with a reason (audited, raises a notification).
- Column-level grants: server-maintained fields (`paid_total`, `deposit_held`, `contract_no`, receipt numbers, plan) cannot be written by clients.
- Storage: private `documents` bucket (company-folder RLS, 15 MB, images/PDF), public `public-assets` bucket for logos and vehicle photos (booking page).

### Fleet, maintenance, insurance (Phase 3)
- Vehicle profile: brand, model, trim, year, color, VIN, plate, engine, transmission, fuel type, seats, odometer, fuel, hourly/daily/weekly/monthly rates, deposit, km policy, purchase date/price, photo, documents.
- Status lifecycle: available / reserved / rented (automatic from bookings) and maintenance / out of service / sold (manual, `set_car_status` RPC for maintenance staff).
- Branch transfers with history; QR code per vehicle (`#/qr/<token>` opens the profile only for signed-in members of the owning company).
- Per-vehicle financials (`vehicle_stats`): revenue, maintenance, insurance, registration, cleaning, other, net profit, rental days, utilization, average daily revenue; rental, maintenance, insurance, inspection and GPS history tabs.
- Depreciation: straight-line or declining balance, salvage value, schedule, book value, shown separately from cash expenses.
- Maintenance: default categories (oil, filters, brakes, tires, battery, engine, transmission, repairs) plus custom ones; records with mileage, cost (multi-currency), garage, invoice upload, next due date/km; per-vehicle, per-category schedules; due/overdue reminders by km and date.
- Insurance: CP / MO / FC policies with insurer, policy no., dates, payment date, cost, document, notes, history and one-click renewal; configurable reminder intervals (default 30/15/7/1 days).
- Maintenance and insurance costs flow automatically into the expense ledger (single source for reports).

### Reservations, rentals, customers (Phase 4)
- Reservation lifecycle: reserved → active → returned, or cancelled. Date and time for pick-up and return, pick-up/return locations, return branch.
- Double-booking prevention on three levels: live conflict display in the form, trigger check (also treats overdue cars as still out), and a GiST exclusion constraint (race-safe).
- Pricing: automatic best tier (hourly capped at daily, weekly blocks + days, monthly + remainder), manual tier, per-contract custom rate or custom total, discount, additional charges.
- Extensions (repriced, history kept, conflict-checked), cancellations with reason, late-return fees (hourly capped per day, or daily, with grace period), extra-km charges, fuel charges.
- Availability calendar: day / week / month timeline per vehicle, click an empty slot to book, overdue and maintenance highlighting.
- Customer CRM: full profile (nationality, address, ID and licence with expiry dates, documents, blacklist), statistics (rentals, spent, paid, outstanding), rental and payment history, alerts (expired licence, missing documents, unpaid balance). Duplicate protection: warning on phone/ID/licence matches plus unique indexes on ID and licence number.

### Inspections & contracts (Phase 5)
- Pick-up and return inspections: date/time, odometer, fuel, exterior/interior condition, damages by area and type, accessories checklist, multiple photos (compressed client-side), customer signature, employee.
- Before/after comparison (new damages highlighted, km, fuel, missing accessories) and PDF inspection report with photos.
- Contracts: Arabic and English templates (payment, mileage, fuel, damage, late-return and additional terms), company logo, automatic numbering, versioned snapshots (a generated contract never changes), digital signatures (customer + company representative), PDF download/print, scanned signed-copy upload kept.

### Finance & analytics (Phase 6)
- Ledger kinds: payment, refund, deposit received, deposit returned, deposit applied. Methods: cash, bank transfer, card, cheque, other. Multi-currency with stored exchange rate (base currency + configurable rates, e.g. LBP 89,500).
- Receipts with automatic numbering, printable and sendable by WhatsApp.
- Expenses: registration, cleaning, salaries, fuel, rent, utilities, marketing, vehicle purchase (capital, excluded from profit), taxes, fines, other; linked to vehicle/branch/employee; receipts; void instead of edit for linked entries.
- `finance_summary` RPC: revenue earned (recognised when a rental is completed), collected (today/period), refunds, deposits received and held (liability), expenses by category, net profit, outstanding balances, cash and bank balances (with opening balances), monthly series.
- Dashboard: fleet status, today's pick-ups/returns, overdue, upcoming, important alerts, month financials, revenue/expenses chart, utilization.
- Reports: vehicle profitability (most/least profitable), utilization, depreciation, customer statistics, branch comparison; CSV export on every table; charts have hover tooltips and a table view.

### Team, permissions, audit (Phase 7)
- Members list with role and branch assignment, invitations by link (role + branch), removal.
- Roles & permissions matrix editable by the owner.
- Audit log viewer with filters, field-level diffs and deleted-record copies; per-booking change history.

### Notifications & integrations (Phase 8)
- Notification center: insurance expiring/expired (per reminder bucket), maintenance due/overdue, oil change, returns today, overdue rentals, upcoming and missed pick-ups, new reservations, cancellations, online booking requests, unpaid balances, licence expiry, vehicle unavailable for a booking, voided payments, GPS unauthorized movement and geofence exit.
- Priorities, read/unread per user, history, auto-resolution when the condition clears, per-user muted types, unread counter in the top bar. Generated server-side every 15 minutes by `pg_cron` and on app load.
- WhatsApp: editable Arabic/English templates; click-to-chat links (works without setup, logged); official WhatsApp Business Cloud API through the `whatsapp-send` Edge Function using each company's own credentials (secret stored write-only in the `private` schema). API errors are shown as-is; nothing is simulated.
- GPS: generic webhook endpoint (`gps_ingest` RPC with a per-company token), last location, tracking history, geofences, unauthorized-movement alerts. No positions are shown unless a real provider sends them.

### Multi-branch, online booking, SaaS (Phase 9)
- Branch management, branch switcher, branch-scoped staff, branch revenue/expense reports.
- Public booking page per company (`book.html?c=<slug>`): real availability, photos, prices and estimates, request submission with validation and rate limiting. It never exposes plates, customers or finances. Staff accept a request (pre-filled booking form, customer matched by phone) or reject it.
- Subscription page (plan, limits, usage); platform admin console to change plans and dates.

### UI/UX (Phase 10)
- Responsive layout: sidebar on desktop, drawer and bottom navigation on phones, tables that turn into cards on small screens, no horizontal page scroll (tested at 390 px).
- RTL/LTR with logical CSS properties; Arabic and English throughout (every key tested in both languages).
- Loading, empty and error states; confirmation dialogs (with a required reason for voids and cancellations); keyboard support (Esc, Enter on rows); focus management in dialogs; skip link.

### Round 2 (no live Supabase connection; no changes to the production project)
- **Company time zone everywhere**: dates, times, day boundaries, calendar columns, date filters and the public booking page use the company's time zone (default Asia/Beirut), not the browser's. DST-safe conversion, unit-tested; browser tests run with the browser set to New York.
- **Early hand-over**: handing a car over before its scheduled time starts the rental at the actual hand-over time (price unchanged, optional checkbox).
- **Fix**: the return form used an empty rental amount for bookings created by the previous app version (total would have been understated); it now defaults to rate × days and is required.
- **Large companies**: customers beyond the first 5,000 are found with server-side search (booking form and customer list); profiles of not-yet-loaded customers load on demand.
- **Booking form** defaults to a vehicle that is actually free for the proposed period.
- **Dark mode**: follows the device setting or a manual choice (Settings → My account). Contracts, receipts and PDFs stay white.
- **Accessibility**: automated axe-core audit of 17 screens × 2 languages × 2 themes + the booking dialog. All serious/critical issues fixed (text contrast to WCAG AA, underlined in-text links, calendar ARIA, landmark names, sortable-column state).
- **Security test**: script/HTML payloads in customer, vehicle, booking and notification fields are rendered as text everywhere (XSS test).
- **E-mail alerts and automatic WhatsApp reminders**: fully written and unit-tested, but **pending your approval** (server changes) — see below. The settings screens for them stay hidden until the server part is installed, so no non-working buttons are shown.
- **Real-backend test script** (`npm run test:live`) ready for when network access to Supabase is allowed.
- **CI**: GitHub Actions workflow runs unit, browser-workflow and accessibility tests on every push (no secrets, no access to Supabase).

## Implementation audit (round 3)
Method: full diff review (49 files vs `main`), every test suite, read-only production checks, and probes on the
production schema inside transactions that were **rolled back** (verified afterwards: no data or schema left behind).

### Bugs found and fixed in code (committed)
| Finding | Impact | Fix |
|---|---|---|
| Timestamps and search text placed unquoted inside PostgREST `or()` filters (`.` and `:` are reserved) | Lists, calendar, notifications and searches could fail against the real API (the mock accepted them) | All `or()` values quoted/escaped (`ER.pgq`); mock now parses quotes like PostgREST |
| Applying more deposit than the balance was allowed in the UI | Overpayment hidden inside the deposit | Refused with a clear message (browser test added) |
| Validation messages logged as console errors | Noise; looked like crashes | Logged as warnings; real exceptions still errors |
| `whatsapp-send` Edge Function accepted any member (e.g. maintenance staff) | Insider could send arbitrary messages from the company's WhatsApp account | Permission check (bookings or customers) — **code fixed, needs redeploy** |

### Issues confirmed on the real database (fix written, pending approval: `supabase/pending/20261201000000_audit_fixes.sql`)
| Finding | Severity | Verified fix (rolled-back test) |
|---|---|---|
| Members without customer access (e.g. maintenance) could read customer ID/passport document records and download those files; any member could download scanned signed contracts | Medium (PII, within one company — other companies never had access) | Documents and files follow the permission of their owner record: maintenance sees car docs (1/1) but no customer docs (0) or signed contracts (0); owner still sees all |
| Database accepted deposit returns above the deposit held and refunds above the amount paid (UI checked, API did not) — probe drove a deposit to −900 | Medium (ledger integrity) | Trigger refuses both (row-locked against races); valid movements and LBP conversions unaffected |
| Branch-restricted staff could move a booking to another branch | Low | `WITH CHECK` keeps rows in the user's branch; own-branch edits still work |

### Other findings (not fixed — need a decision)
- Free Trial plan lists "multiple branches" but allows 1 branch (adding a second shows the plan-limit message). Decide: trial `max_branches = 2`, or remove the feature from the trial.
- Any account can create up to 5 trial companies, and sign-ups are unlimited: trial abuse is possible. Consider e-mail confirmation (Supabase setting) and one trial per account.
- Password length is enforced as 8 in the app; the server-side minimum is the Supabase Auth setting (not visible from here).
- Payments on a cancelled booking that were not refunded stay as "collected" with no revenue; they are visible on the booking but not listed as customer credit anywhere.
- Early return: the booked rental amount is charged by default (editable in the return form) — a business policy, now documented.
- Vehicle "average daily revenue" divides revenue of rentals *completed* in the period by days rented *during* the period; rentals spanning the period edge skew it slightly.

### Verified on the real schema (rolled back)
Full security/logic suite (≈60 assertions) still passes after all migrations; GPS webhook (valid/invalid token, unknown device, unauthorized-movement and geofence alerts); pending e-mail/WhatsApp outbox (queueing, de-duplication, disabled types, permission filtering of staff e-mails, outbox visibility); read-only catalog checks: RLS enabled with policies on every public table, no `anon` table privileges, all security-definer functions pin `search_path`, `anon` can execute only the booking/GPS endpoints. Production data: 1 company, 0 cars/rentals/payments.

### Incomplete items — what exactly is missing
- **Monthly rentals paid in installments across months**: monthly *pricing* works (months + remaining days), and partial payments can be recorded at any time. Missing: an installment schedule (due dates and amounts per month), allocation of payments to installments, overdue-installment alerts and reminders, per-installment receipts/invoices, and revenue recognised month by month (today the whole rental is recognised in the month it is returned). Needs: `rental_installments` table + generation when a monthly booking is created/extended, ledger allocation, notification type, UI on the booking page, and pro-rata changes in `finance_summary` / `vehicle_stats` (server changes).
- **Subscription payment gateway**: plans, limits, trial/end dates and a super-admin console exist; payment is manual. Missing: a payment provider account (Stripe is not available to Lebanese entities directly — options: a foreign entity with Stripe, Paddle/Lemon Squeezy as merchant of record, or a local acquirer such as Areeba/Network International), a checkout/upgrade page, a webhook Edge Function that sets `plan` and `subscription_ends_at` via `admin_set_plan` logic with the service role, invoices, failed-payment handling and cancellation. Needs provider credentials and your choice of provider.
- **GPS providers and in-app map** _(done in round 4, Phase 5 — kept for history)_: the generic webhook works (verified), with last location, history, geofences and alerts; locations open in OpenStreetMap. Missing: adapters for real devices/platforms whose payloads differ (e.g. Traccar event forwarding, Teltonika via a platform, Google/Apple shared locations are not usable), unit conversion (knots vs km/h) per provider, an embedded map (e.g. Leaflet + OSM tiles, tile usage policy) and live refresh. Needs: which provider you use and its forwarding format/credentials.
- **Selectable/searchable PDF contracts** _(done in round 4, Phase 3 — kept for history)_: the "PDF" buttons rendered pages as images (html2pdf/html2canvas) so text cannot be selected or searched. Workaround available today: the **Print** button → "Save as PDF" in the browser produces a text PDF with correct Arabic. Missing for a true one-click text PDF: either server-side rendering (headless Chromium in an Edge Function/Cloud Run producing PDF from the same HTML — best Arabic shaping) or client-side jsPDF/pdfmake with an embedded Arabic font (Amiri/Noto Naskh) and a bidi/shaping step (pdfmake has no Arabic shaping; jsPDF's is limited). Recommended: server-side Chromium.
- **WhatsApp notifications to staff** and **staff phone numbers** _(done in round 4, Phase 4 — kept for history)_: memberships have no phone number, so staff alerts go in-app and (once installed) by e-mail only. Missing: a phone field per member (column + "my account" form + team view), number verification/opt-in (Meta requires opt-in), a staff alert template approved by Meta, and a staff branch in the dispatcher (`queue_deliveries` + `notify-dispatch`). Needs a DB migration and a Meta template.

## Pending your approval (written, tested locally, NOT applied/deployed)
Nothing below has touched the production Supabase project.

| Item | Files | What you need to do |
|---|---|---|
| E-mail alerts to staff + automatic WhatsApp reminders to customers (return reminder, overdue notice, payment reminder) | `supabase/pending/20261130000000_notification_delivery.sql`, `supabase/pending/functions/notify-dispatch/` | 1. Create a Vault secret: `select vault.create_secret('<random 40+ chars>', 'notify_dispatch_secret');` 2. Set the same value as Edge Function secret `DISPATCH_SECRET`. 3. Deploy `notify-dispatch` **with JWT verification off** (it authenticates with the secret header; it is called by pg_cron). 4. Apply the SQL file (enables `pg_net`, adds the outbox table, queue function and a 15-minute cron job). 5. Each company then enters its Resend API key + sender in Settings → Integrations, and (for WhatsApp reminders) creates Meta-approved templates and enters their names. |
| Audit fixes (document access by role, ledger limits, branch check) | `supabase/pending/20261201000000_audit_fixes.sql` | Apply the file (policy and trigger changes only; tested in a rolled-back transaction). |
| WhatsApp function permission fix | `supabase/functions/whatsapp-send/index.ts` | Redeploy `whatsapp-send` (JWT verification stays on). |
| Network access for end-to-end tests | — | Allow host `ovvfncpbasnerrpqngkh.supabase.co` in the cloud environment's network settings (declined earlier while you were away; not requested again). |
| Leaked-password protection | — | Supabase Dashboard → Authentication → Passwords → enable. |
| Super Admin account | — | `insert into platform_admins (user_id) values ('<your auth user id>');` |
| Round 4 server update: installments + revenue recognition, subscription billing, staff phones + WhatsApp alerts, trial rules, new alerts | `supabase/pending/20261202000000_round4.sql` | Apply after the two files above (check first with `tests/db/pending_all_rollback.sql`). |
| Card payments for subscriptions (optional; bank transfer works without it) | `supabase/pending/functions/billing/` | Create a Stripe account, deploy `billing` with `--no-verify-jwt`, set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `APP_ORIGINS` (your app URL), add a Stripe webhook to `…/functions/v1/billing?webhook=stripe` for `checkout.session.completed`, then enable card payments in Super Admin → Platform settings. |
| GPS platforms / tracker apps | `supabase/functions/gps-adapter/` | Deploy with `--no-verify-jwt`; the device URLs then appear in Settings → Integrations → GPS. |
| Staff WhatsApp alerts | — | Each company creates a Meta-approved utility template ({{1}} company, {{2}} alert) and enters its name in Settings → Integrations; staff opt in from their notification preferences. |
| Go live | — | Merge branch `ccr-5594a1c0-un7luy` into `main` (GitHub Pages deploys it). |

## In progress / remaining
- **E-mail alerts / automatic WhatsApp reminders / staff WhatsApp alerts**: implemented, waiting for approval to install (see above).
- **Revenue recognition option**: implemented in round 4 (Phase 1), pending server install.
- **Subscription billing**: implemented in round 4 (Phase 2), pending server install; card payments need Stripe keys.
- **GPS provider adapters**: implemented in round 4 (Phase 5); the adapter function needs deploying (`supabase functions deploy gps-adapter --no-verify-jwt`).
- **Real-backend browser tests**: blocked, see "Blocked tests".

## Database changes (migrations in `supabase/migrations/`, all applied to `salams-cars`)
| Migration | Summary |
|---|---|
| `20261129100000_roles_enum` | New roles: manager, accountant, receptionist, maintenance |
| `20261129100100_saas_core` | plans, platform_admins, branches, role_permissions, permission helpers, plan limits, subscription field protection |
| `20261129100200_fleet` | vehicle columns and status, vehicle_transfers, maintenance_categories/records/schedules, insurance columns, documents table, storage buckets/policies |
| `20261129100300_rentals_finance` | customer CRM columns and duplicate indexes, reservation lifecycle, conflict trigger and exclusion constraint, payments ledger, expenses ledger, inspections, contract_templates, rental_contracts |
| `20261129100400_audit_notifications_booking` | audit_log, notifications (+ reads, prefs), message templates/log, integration credentials, GPS (locations, geofences, ingest), booking_requests and public RPCs, default data seeding |
| `20261129100500_notifications_cron` | pg_cron job every 15 minutes |
| `20261129100600_grants_hardening` | table and column privileges on all new tables; insert guards |
| `20261129100700_analytics` | `finance_summary`, `vehicle_stats`, `customer_stats` |
| `20261129100800_set_display_name` | members can rename themselves |
| `20261129100900_perf_indexes` | covering FK indexes; single SELECT policy per table |

All migrations are additive: no table was dropped and no data deleted. The only removed object is the old `rentals_one_open_per_car` index, replaced by stricter constraints. The previous app version on `main` keeps working against the new schema (date-only rentals, `advance_paid` is mirrored into the ledger, the `maintenance` flag stays in sync with status).

Edge Function: `supabase/functions/whatsapp-send` (deployed, JWT required).

## Tests performed
| Suite | How to run | Result |
|---|---|---|
| Business logic (pricing tiers, grace, late fees, mileage, totals, ledger, currency, depreciation, conflicts, reminders, maintenance status, templates, WhatsApp numbers, time zones incl. DST) | `npm test` | 18/18 pass |
| i18n completeness (every key in both languages, matching placeholders) + service-worker cache list | `npm test` | 4/4 pass |
| E-mail/WhatsApp dispatcher (pending feature) with mocked Resend and Meta APIs: rendering, escaping, template parameters, retries, permanent failures, texts identical to the app | `npm test` | 6/6 pass |
| Database security & logic (~65 assertions: tenant isolation, plan self-upgrade blocked, overlapping/contained/back-to-back bookings, extension conflicts, maintenance blocks hand-over, legacy client path, LBP conversion, deposits ≠ revenue, payment immutability/no delete/void, receipts, return flow, maintenance schedules → expenses, notifications incl. auto-resolve, audit, receptionist and maintenance-employee permissions, public booking as anon) | `tests/db/security_and_logic.sql` (runs in a transaction and rolls back) | Pass |
| Analytics figures vs hand-computed values | `tests/db/analytics.sql` | Pass |
| UI workflows (320 checks, browser in a foreign time zone): add vehicle with insurance → booking with new customer, discount, advance and deposit → early hand-over inspection → LBP payment → extension → return with mileage and deposit settlement → contract version + signature → maintenance → expense → customer alert → large-tenant customer search → invite → settings → pending-feature gating → XSS payloads; every route in Arabic and English; mobile overflow; public booking page | `node tests/e2e/smoke.js` | 320/320 pass |
| Accessibility (axe-core): 17 screens × Arabic/English × light/dark + booking dialog | `node tests/e2e/a11y.js` | 0 serious/critical |
| Round 4 unit suites: installments, allocation, revenue recognition; billing (Stripe signature, replay, checkout, return-URL allow-list, idempotent events); text PDF (bidi, wrapping, Arabic/English render read back with pdf.js); GPS adapter formats; staff WhatsApp + new alert texts | `npm test` | 44/44 pass (all unit suites) |
| Round 4 browser checks (425 total): installments, subscription billing + Super Admin console, contract/receipt PDFs (text extracted from the downloaded file), staff phones + WhatsApp opt-in, live tracking map + vehicle track + adapter URLs, new alert texts | `node tests/e2e/smoke.js` | 425/425 pass |
| Round 4 database suites (rolled back on the production schema) | `tests/db/round4_staff_whatsapp.sql`, `tests/db/round4_phase6.sql`, phase 1/2 probes | Pass |
| Supabase security advisor | MCP | Only intentional security-definer RPC warnings (each checks permissions internally) + one dashboard setting (below) |

## Blocked tests (need network access to Supabase from the build environment)
| Test | Why blocked | How to run once allowed |
|---|---|---|
| Real-backend browser workflow (`tests/e2e/live.js`): sign in → create company → vehicle → booking → server double-booking rejection → hand-over → return settlement → finance summary → audit log → notifications RPC → plan self-upgrade rejected | The network proxy refuses `ovvfncpbasnerrpqngkh.supabase.co`; the script detects this and exits with "BLOCKED" | `E2E_EMAIL=… E2E_PASSWORD=… npm run test:live` with a confirmed test account. Cleanup: `delete from companies where name like 'E2E %';` |
| Re-running the SQL suites after round 2 | Not needed for round 2 (no SQL changed) and not run, per instruction not to touch the project | Paste `tests/db/*.sql` into the SQL editor (each rolls back) |
| `notify-dispatch` Edge Function against real Resend/Meta | Not deployed (pending approval); no provider credentials | After installing (see "Pending your approval"): configure a company, enable e-mail in your notification preferences, wait one cron cycle, check Settings → Integrations → Delivery log |
| `whatsapp-send` Edge Function against Meta | Needs a company's real Meta credentials | Configure WhatsApp in Settings → Integrations and send a message from a booking |
| Storage uploads (photos, invoices, signed contracts) against real buckets | Mocked in browser tests | Covered by the live script's flow when run manually; upload a document from a vehicle's Documents tab |

The UI tests use an isolated in-memory mock of supabase-js (`tests/e2e/mock-supabase.js`, served only to the test browser); database behaviour was verified separately on the real database in round 1 with transactional tests that roll back.

## Known issues
- **Browser tests run against a mock** (see "Blocked tests"). Before selling, run `npm run test:live` or one manual pass against the real project.
- **Enable leaked-password protection** in Supabase Dashboard → Authentication → Passwords (advisor warning; dashboard-only setting).
- **Super Admin** accounts are added by SQL: `insert into platform_admins (user_id) values ('<auth user id>');`
- **Revenue recognition**: default is on completion; a company setting (round 4) spreads revenue daily across the months a rental covers (needs the round-4 server update).
- **Contract PDFs** are now real text (round 4); the image renderer remains only as an automatic fallback and for the inspection report with photos.
- The automatic 15-minute notification job covers alerts; e-mail/WhatsApp delivery needs the pending install.

## Deployment
1. Merge this branch into `main`. GitHub Pages serves the static files; no build step.
2. The database is already migrated and the Edge Function is deployed.
3. For online booking: Settings → Online booking (choose an address, enable).
4. For WhatsApp Cloud API: Settings → Integrations (phone number ID + access token from Meta).
5. For GPS: Settings → Integrations → generate a token, then configure the provider to POST positions to the shown endpoint.
