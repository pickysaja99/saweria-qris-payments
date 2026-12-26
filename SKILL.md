---
name: saweria-qris-payments
description: Add QRIS payment gateway with only a Saweria username.
version: 1.0.0
author: MahirBelajar
license: MIT
platforms: [linux, macos, windows]
compatibility: Node.js 18+ server (Next.js App Router or any Node HTTP framework); outbound HTTPS to saweria.co and backend.saweria.co.
metadata:
  hermes:
    tags: [payments, payment-gateway, qris, saweria, subscription, checkout]
    category: web-development
---

# Saweria QRIS Payments Skill

This skill adds a complete QRIS payment gateway (plans, checkout, QR modal, automatic activation, admin tools, and background reconciliation) to a web app using one Saweria username. It uses the vendored `payment.js` Saweria gateway and a proven server design. It is not a generic payment provider, does not create a Saweria account, and cannot withdraw money for the owner.

## When to Use

Use this skill when the user asks to add payments, a payment gateway, QRIS checkout, subscriptions, top-ups, or paid plans with Saweria. Trigger phrases: "tambah payment gateway", "integrasi saweria", "pembayaran QRIS otomatis", "jual paket langganan", "add Saweria payments". Do not use it for Stripe, Midtrans, Xendit, or manual bank transfer requests.

## Prerequisites

- Runtime: Node.js 18+ server. `assets/payment.js` is CommonJS and needs the `axios` and `qrcode` packages.
- Outbound HTTPS access to `https://saweria.co` and `https://backend.saweria.co`.
- One Saweria username owned by the site owner (the merchant). The owner's Saweria account must be active and have a payout bank/e-wallet set at saweria.co, or invoice creation fails.
- Project access: existing auth/session logic, a database or other persistent store, and a way to style one modal.
- Optional: a scheduler (cron, systemd timer, Vercel Cron, or Windows Task Scheduler) for background reconciliation.

## How to Run

1. Ask the user for the Saweria username only if it is not already in the request. Validate it matches `^[a-z0-9_-]{3,30}$` (case-insensitive, stored lowercase).
2. Read `references/architecture.md` and `references/integration-contract.md` before writing code. Read `references/security.md` before writing routes and `references/reconciliation.md` before wiring the scheduler.
3. Follow the Procedure section in order. Use files in `templates/` as the starting code and adapt them to the project's stack, auth, database, and UI.
4. Run every check in the Verification section before you report back.

Commands used below (run from the skill directory; use the project's package manager):

```bash
cp assets/payment.js <PROJECT_ROOT>/payment.js
node scripts/verify-account.mjs <saweria_username>
node scripts/install.mjs --target=all
```

## Quick Reference

| Path | Purpose |
| --- | --- |
| `assets/payment.js` | Vendored Saweria gateway core. Copy unchanged. Do not edit. |
| `templates/env.example` | Environment variables to add (server-side only). |
| `templates/schema.sql` | Tables: `payment_plans`, `payment_transactions`, `payment_subscriptions`. |
| `templates/lib/payment/db.ts` | SQLite connection + schema bootstrap (adapt to project DB). |
| `templates/lib/payment/types.ts` | Shared TypeScript types. |
| `templates/lib/payment/plan-store.ts` | Plan catalog, seed, price updates. |
| `templates/lib/payment/transaction-store.ts` | Transaction persistence. |
| `templates/lib/payment/subscription-store.ts` | Idempotent activation, renewal, revocation, summary. |
| `templates/lib/payment/saweria-service.ts` | Order creation, status sync, reconciliation. |
| `templates/lib/payment/auth.ts` | The one auth adapter file to implement. |
| `templates/api/payment/*` | Next.js App Router handlers: create, status, history, subscription, plans, admin, reconcile. |
| `templates/components/QrisModal.tsx` | Checkout modal with countdown and polling. |
| `templates/components/PricingCards.tsx` | Plan cards that start checkout. |
| `templates/scripts/reconcile.mjs` | Cron-friendly client for the reconcile endpoint. |
| `scripts/verify-account.mjs` | Read-only check that the Saweria username resolves to a user ID. |
| `scripts/install.mjs` | Copy this skill into Hermes, Claude Code, Codex, OpenCode, and `.agents` skill folders. |
| `references/*.md` | Architecture, contract, security, reconciliation, testing, troubleshooting. |

Key rules:

- The Saweria username is the **site owner's** account (`SAWERIA_USERNAME`). Buyers never type a Saweria username.
- Prices come from the server catalog, never from the request body.
- Show and store the exact `finalAmount` returned by Saweria (it adds a 3-digit unique suffix).
- Paid means the Saweria QRIS status endpoint returns `qr_string === ''`. Confirm before marking a transaction expired.
- Activation is idempotent on the Saweria transaction ID and must survive repeated polls and concurrent requests.

## Procedure

1. **Collect the only required input.** Use the Saweria username given by the user. If it is missing, ask exactly one question for it. Do not ask for passwords, OTP codes, emails, API keys, or buyer data. Read plan prices, auth, DB, and UI conventions from the repository. If the repository has no plans yet, seed `free` (price 0) and `pro` (price 19000, 30 days) from the template, then tell the user they can change them later.
2. **Inspect the stack.** Find the framework and router, auth/session helper (`userId`, name, email, admin flag), database layer, existing plans/pricing page, component styling, package manager, and test runner. Decide the smallest set of files to add or change. Use the project's existing DB and auth; never add a second auth system.
3. **Install the gateway core.** Copy `assets/payment.js` to the project root unchanged. Install `axios` and `qrcode` (and `better-sqlite3` only if the project has no database). Keep the relative `require('../../../payment.js')` next to the service file or update the path to match the real location. Never import it in client code. In ESM-only projects load it with `createRequire(import.meta.url)`.
4. **Create the data layer.** Apply `templates/schema.sql` or translate it to the project's DB engine. Seed the plan catalog from existing pricing; otherwise use the template defaults. Keep plan prices in integer rupiah and never accept a price from the client. Implement the plan, transaction, and subscription stores with the behavior in `templates/lib/payment/` and `references/integration-contract.md`.
5. **Implement the payment service.** Port `templates/lib/payment/saweria-service.ts`: create order with server price, reuse an active pending order, pick a unique 3-digit suffix, call Saweria, keep the confirmed `finalAmount`, save with 15-minute expiry, verify with Saweria before expiring, activate idempotently, clean QR files, and reconcile pending orders in a batch. Keep the mock mode (`SAWERIA_MOCK=true`) for tests only; mock transactions must never query Saweria and can only become paid through an admin simulation.
6. **Add the auth adapter and API routes.** Implement `templates/lib/payment/auth.ts` with the project's real session lookup. Add the handlers from `templates/api/payment/`: create, status by id, history, subscription summary, active plans, admin list/update, and reconcile. Every route except `plans` requires a session. Status and payment history check ownership or admin. Reconcile requires the `x-reconcile-secret` header. Keep `simulate=success` disabled in production and allowed only for admins. Add a simple per-user rate limit on create and reconcile.
7. **Build the checkout UI.** Add a plan grid (from `templates/components/PricingCards.tsx`) and the QR modal (`templates/components/QrisModal.tsx`) adapted to the project's styling. The modal shows the exact final amount, a 15-minute countdown, the QR image, and polls the status endpoint about every 4.5 seconds. Also let users reopen an active pending order from their history. Show the server error message in the page when order creation fails. The modal calls a refresh callback after payment.
8. **Wire background reconciliation.** Add `templates/scripts/reconcile.mjs` or a cron job that calls `/api/payment/reconcile` every 5 minutes with the secret header. This catches payments made after the modal is closed or after the 15-minute countdown. Configure per `references/reconciliation.md` (cron, systemd timer, Vercel Cron, or Windows Task Scheduler).
9. **Configure environment.** Add the variables from `templates/env.example` to the server env file (`.env.local` or the platform's secret store): `SAWERIA_USERNAME=<username>`, `SAWERIA_MOCK=false`, `PAYMENT_RECONCILE_SECRET=<random>`, optional `PAYMENT_EXPIRY_MINUTES=15`, `PAYMENT_GRACE_MINUTES=30`, `PAYMENT_DB_PATH`. Keep them server-only; never commit real values or use a public prefix (`NEXT_PUBLIC_`, `VITE_`). Add a `PAYMENT_*` block to `.env.example` with placeholders.
10. **Verify and report.** Run all checks in the Verification section, fix every failure, then report: files changed, env vars the owner must set, how to change plan prices, how the scheduler is installed, and what was not tested live. State clearly that creating a live order shows a real invoice on the owner's Saweria dashboard and that real money is only received when a buyer pays.

## Pitfalls

- **Wrong username vs buyer.** Never ask the buyer for a Saweria username. `SAWERIA_USERNAME` is the owner's account and lives on the server.
- **Inactive Saweria account.** Errors like `Akun Saweria tidak ditemukan` or `User ID tidak dapat diekstrak` mean the profile page gave no user ID. Fix: log in to saweria.co, complete payout settings, then run `node scripts/verify-account.mjs <username>`.
- **Amount mismatch.** Saweria adds its own 3-digit suffix and encodes it in the QR. Always store and display the confirmed amount from Saweria. Never recompute the QR amount from the base price. If the confirmed amount is lower than the base price, fail the order.
- **Expiring a paid order.** Never mark an order expired before asking Saweria. Keep checking during the grace window, and only mark expired when Saweria answered "not paid" and the grace period ended.
- **Client-only polling.** Polling stops when the user closes the modal or reloads. The reconcile job is mandatory; without it paid orders stay pending until an admin fixes them.
- **Double activation.** Keep activation idempotent by Saweria transaction ID. Use a DB transaction or a per-store mutex. Renew only when the same plan is still active; extend from the old `endDate`.
- **Lost updates.** Write authoritative state to the database first. If a JSON mirror is kept, use unique temp names and atomic rename, and never let the mirror overwrite DB truth.
- **Client input trusted.** Validate `planCode` against active paid plans in the DB. Reject free plans. Ignore any amount sent by the browser.
- **Next.js bundling.** Route handlers that touch `payment.js`, files, or the DB must declare `export const runtime = 'nodejs'`. Keep the vendor call in a server-only module with a static relative path; a dynamic path breaks bundling.
- **Mock mode in production.** `SAWERIA_MOCK=true` only for tests. Mock IDs (`mock_...`) and the admin simulation flag must never activate a real plan in production except through an explicit admin action.
- **Leaking details.** Return generic messages for unexpected errors; log details server-side only. Do not expose secret headers, stack traces, or the Saweria account data to clients.
- **Time zones.** Store ISO UTC timestamps. Compute expiry with epoch milliseconds. Use the local zone only for display.
- **File permissions.** `payment.js` creates `data/qr_codes` next to it at load time. Ensure the app user can write `data/` and clean up QR files after paid/expired.
- **Unofficial endpoints.** `payment.js` uses Saweria's web endpoints (no official API key or webhook). If Saweria changes its HTML or endpoints, the vendor file must be updated at its source; do not fork its logic in your own code.

## Verification

Run these checks and keep the outputs; fix and rerun any failure.

1. **Skill input check.** `SAWERIA_USERNAME` is set server-side and not exposed in client code. Run `node scripts/verify-account.mjs <username>`: it must print `OK` with a user ID. If it reports "not found", the flow cannot work; report the Saweria payout/account issue to the user.
2. **Static checks.** Project typecheck and build pass. The `payment.js` file in the project is byte-identical to `assets/payment.js` (compare hashes).
3. **Unit-level checks (mock mode).** With `SAWERIA_MOCK=true` and a temporary DB: create order gives `finalAmount = price + (100..999)`; a second request reuses the pending order; invalid/free/inactive plans are rejected; status before payment is pending; simulated paid activation is idempotent (calling twice does not extend twice); upgrading basic to pro charges the difference; unpaid orders expire after grace and QR files are removed.
4. **API auth checks.** All endpoints return 401 without a session. A logged-in user cannot read another user's transaction (403). Non-admin cannot call admin or reconcile routes (403/401). The reconcile route returns 401 without `x-reconcile-secret`. `simulate=success` has no effect for non-admin users in production.
5. **Live smoke (creates a real unpaid invoice in the owner's Saweria dashboard).** With the real username: log in as a test user, create an order, confirm the response has a QR data URL and a `finalAmount` between price + 100 and price + 999, confirm the modal shows the same amount and counts down, and confirm the transaction row is `pending`. Do not simulate payment in production. Do not ask for or enter real payment credentials. Report that you created one unpaid invoice so the owner can ignore or cancel it on Saweria.
6. **Reconcile check.** Call `/api/payment/reconcile` with the secret; response includes `checked` count and no errors. Confirm the scheduler is installed and prints logs on a manual run.
7. **Regression check.** Existing pages that use the plan limits still work, and free users keep free access. Admin price change updates the public plans endpoint and the checkout amount.
8. **Report unverified items.** If no scheduler, no real buyer payment, or no live Saweria payout exists, say so explicitly in the final message.
