# Easy Rental 🚗

Car-rental management SaaS (Arabic & English), built on Supabase (project **salams-cars**). Many rental companies can use the same app. Each company's data is isolated by Row Level Security.

App la idaret charikat ta2jir l siyyarat, bel 3arabe w English. Kell sharike btshuf l bayanet taba3a bas.

## Features
- **Fleet**: vehicle profiles, statuses, branch transfers, QR codes, depreciation, profit per vehicle
- **Maintenance**: service records, schedules per vehicle and category, due/overdue reminders
- **Insurance**: CP / MO / FC policies, history, renewals, expiry reminders (30/15/7/1 days, configurable)
- **Bookings**: availability calendar, reservations with conflict prevention, hourly/daily/weekly/monthly pricing, extensions, cancellations, late fees
- **Inspections**: pick-up and return checks with photos, damages, accessories, signature, before/after comparison, PDF
- **Contracts**: Arabic/English templates, versioned PDF contracts, digital signatures
- **Customers**: CRM with documents, alerts (licence expiry, missing documents, unpaid balance), duplicate protection
- **Finance**: payments ledger (USD/LBP/any currency), deposits kept separate from revenue, refunds, receipts, expenses, cash and bank balances, reports
- **Team**: roles (owner, manager, accountant, receptionist, maintenance), configurable permissions, audit log
- **Notifications**: in-app center with priorities, generated automatically every 15 minutes
- **WhatsApp**: message templates, click-to-chat, and optional official Cloud API
- **Branches**, **public online booking page**, **subscription plans and limits**, **GPS webhook**

The full status of each feature, test results and known issues are in [`DEVELOPMENT_PROGRESS.md`](DEVELOPMENT_PROGRESS.md).

## Running it
Static files, no build step.
1. GitHub: **Settings → Pages → Branch: `main` / `(root)` → Save**. Open `https://salamah609.github.io/easy-rental/`.
2. Supabase: **Authentication → URL Configuration** → put that link in **Site URL** and **Redirect URLs**.
3. Public booking page: `https://salamah609.github.io/easy-rental/book.html?c=<your-slug>` (enable it in Settings → Online booking).

Locally: `npm run serve` then open http://localhost:8080.

**Install on a phone:** open the link. iPhone: Share → *Add to Home Screen*. Android: menu → *Install app*.

## Tests
Install once with `npm install` (Playwright's Chromium is needed for browser tests).
- `npm test`: business logic, time zones, translations, notification dispatcher (Node).
- `node tests/e2e/smoke.js`: browser workflows with Playwright against an in-memory Supabase mock.
- `npm run test:a11y`: accessibility audit (axe-core), Arabic/English, light/dark.
- `npm run test:i18n`: Arabic/English interface: language switching and per-user persistence, RTL/LTR, untranslated text, documents, booking portal.
- `npm run test:live`: the same workflow against the real Supabase project (needs network access and `E2E_EMAIL` / `E2E_PASSWORD`).
- `tests/db/*.sql`: database security, logic and analytics. Run them in the Supabase SQL editor; each runs inside a transaction and rolls back.
- GitHub Actions runs the first three on every push.

Server changes waiting for approval are in `supabase/pending/` (not applied). See `DEVELOPMENT_PROGRESS.md`.

## Files
| Path | Contents |
|---|---|
| `index.html`, `style.css`, `i18n.js`, `config.js` | App page, design, Arabic/English text, Supabase URL + publishable key |
| `js/core.js`, `js/app.js` | State, data loading, router, tables, dialogs, uploads; app shell, login, navigation |
| `js/fleet.js`, `js/maintenance.js` | Vehicles; maintenance and insurance |
| `js/rentals.js`, `js/calendar.js`, `js/docs.js` | Bookings, payments, returns, online requests; calendar; inspections and contracts |
| `js/customers.js`, `js/finance.js`, `js/dashboard.js`, `js/admin.js` | CRM; finance and charts; dashboard and reports; notifications, team, branches, settings, platform admin |
| `js/calc.js` | Pricing, fees, ledger and depreciation logic (unit tested) |
| `book.html`, `js/book.js` | Public online booking page |
| `supabase/migrations/`, `supabase/functions/` | Database migrations (already applied) and the WhatsApp Edge Function |
| `sw.js`, `manifest.webmanifest`, `icons/`, `vendor/` | Installable app; Supabase, html2pdf and QR libraries |
