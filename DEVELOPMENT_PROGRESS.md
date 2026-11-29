# Development progress — Easy Rental SaaS

_Last updated: 2026-11-29_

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

## In progress / remaining
- **Email delivery** of notifications: preferences are stored and the architecture is ready, but no email provider is connected yet (needs a provider such as Resend or SES, plus an Edge Function).
- **Automatic WhatsApp alerts** (sending reminders without a click): manual sending works (link or Cloud API); scheduled sending still needs a job. Outside Meta's 24-hour window the Cloud API requires pre-approved template messages, which are not implemented yet.
- **Subscription billing**: architecture only (plans, limits, `subscription_ends_at`); no payment gateway, by design.
- **GPS provider adapters**: the generic webhook works for providers that can forward HTTP; provider-specific integrations and an embedded map are not built (links open OpenStreetMap).
- **Real-backend browser tests**: see Known issues.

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
| Business logic (pricing tiers, grace, late fees, mileage, totals, ledger, currency, depreciation, conflicts, reminders, maintenance status, templates, WhatsApp numbers) | `npm test` | 17/17 pass |
| i18n completeness (every key in both languages, matching placeholders) | `npm test` | 3/3 pass |
| Database security & logic (~65 assertions: tenant isolation, plan self-upgrade blocked, overlapping/contained/back-to-back bookings, extension conflicts, maintenance blocks hand-over, legacy client path, LBP conversion, deposits ≠ revenue, payment immutability/no delete/void, receipts, return flow, maintenance schedules → expenses, notifications incl. auto-resolve, audit, receptionist and maintenance-employee permissions, public booking as anon) | `tests/db/security_and_logic.sql` (runs in a transaction and rolls back) | Pass |
| Analytics figures vs hand-computed values | `tests/db/analytics.sql` | Pass |
| UI workflows (308 checks): add vehicle with insurance → booking with new customer, discount, advance and deposit → hand-over inspection → LBP payment → extension → return with mileage and deposit settlement → contract version + signature → maintenance → expense → customer alert → invite → settings; every route in Arabic and English; mobile overflow; public booking page | `node tests/e2e/smoke.js` | 308/308 pass |
| Supabase security advisor | MCP | Only intentional security-definer RPC warnings (each checks permissions internally) + one dashboard setting (below) |

## Known issues
- **The browser tests use an in-memory mock of supabase-js**: the build container's network could not reach the Supabase host, so the UI was verified against a mock and the database logic separately against the real database. Before selling, run one manual pass against the real project (sign-up → company → vehicle → booking → return → payment).
- **Enable leaked-password protection** in Supabase Dashboard → Authentication → Passwords (advisor warning; dashboard-only setting).
- **Super Admin** accounts are added by SQL: `insert into platform_admins (user_id) values ('<auth user id>');`
- **Revenue recognition**: a rental's full revenue is recognised in the period it is returned; long rentals spanning months are not pro-rated.
- **Time zones**: times are entered and shown in the browser's time zone; day boundaries in reports use the company time zone (default Asia/Beirut). Staff working from another time zone would see shifted times.
- **Early hand-over**: picking a car up before the scheduled time keeps the scheduled pick-up time for pricing.
- **Contract PDFs** are rendered as images (html2pdf), so text in the PDF is not selectable. Arabic shaping is correct.
- The customer list loads up to 5,000 customers in the browser (booking form search); larger tenants would need server-side search.
- No dark mode.

## Deployment
1. Merge this branch into `main`. GitHub Pages serves the static files; no build step.
2. The database is already migrated and the Edge Function is deployed.
3. For online booking: Settings → Online booking (choose an address, enable).
4. For WhatsApp Cloud API: Settings → Integrations (phone number ID + access token from Meta).
5. For GPS: Settings → Integrations → generate a token, then configure the provider to POST positions to the shown endpoint.
