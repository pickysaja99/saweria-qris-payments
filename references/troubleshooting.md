# Troubleshooting

## "Akun Saweria tidak ditemukan" or "User ID tidak dapat diekstrak"

Cause: the vendor could not find the Saweria user UUID on `https://saweria.co/<username>`. Common reasons:

- Typo in `SAWERIA_USERNAME` (use only the handle from the profile URL, lowercase, no `@`, no spaces).
- The Saweria account has never completed setup/payout, so the profile has no active donation page.
- Saweria changed the profile HTML or blocked the request.

Fix:

1. Run `node scripts/verify-account.mjs <username>`.
2. Log in to saweria.co, open Pengaturan/Cashout, complete bank/e-wallet payout data.
3. Open `https://saweria.co/<username>` in a browser and confirm the donation page loads.
4. Retry. If the page loads in a browser but the script still fails, the vendor extraction regex needs an update from its upstream source; do not fork the logic into app code.

## "Gagal membuat tagihan QRIS via Saweria"

Cause: request to `backend.saweria.co` failed (timeout, 4xx/5xx, rate-limited, or network blocked). Check server logs for the exact error. Verify outbound HTTPS from the server:

```bash
curl -sI -m 15 https://backend.saweria.co | head -n 5
```

If the server cannot reach Saweria, fix networking/firewall first.

## QR created but buyer says amount differs from what they see

The exact amount Saweria returns is `finalAmount`. The UI must show `finalAmount`, never the plan price and never a locally computed suffix. If the modal shows the plan price, it is reading `plan.price` or `originalAmount` instead of `finalAmount`.

## Paid but plan not active

Check in order:

1. Does the Saweria dashboard show the payment with the exact `finalAmount`? If not, the buyer paid another amount or another invoice.
2. Is the transaction still `pending`? Poll `GET /api/payment/status/<id>` as the owner/admin; if the QR was paid, it should become `paid`.
3. Close-tab case: run the reconcile script manually and read counts. Confirm cron is running.
4. Did Saweria return an error during status checks? Search server logs for `[Payment] Error checking status`.
5. Paid after the grace window? Reconciliation stops checking after grace; check the Saweria dashboard and use admin "mark paid" (activating the plan) if the payment is real.

Never "fix" by editing subscription rows blindly; use the admin action so activation stays idempotent.

## Order expired even though buyer paid

The expiry path must ask Saweria first during grace. If this happened, the deployed code is likely a version that checks `expiresAt` before the Saweria call, or grace is 0. Compare with `templates/lib/payment/saweria-service.ts`; fix and let admin mark the paid order `paid` to activate the buyer.

## Duplicate subscription extension

Cause: non-idempotent activation or parallel verify calls without locking. Ensure:

- `verifyAndSyncPaymentStatus` returns early when `status === 'paid'`;
- `activateSubscription` checks `lastTransactionId === saweriaTransactionId` before extending, inside one serialized DB transaction/mutex;
- admin mark-paid uses the same idempotent path.

## Status route returns 403 for the owner

The ownership check compares `transaction.userId` with the session's user id. Confirm the same stable user id is stored at order creation and read at status time (not username or email). Admin flag must come from the server-side role check.

## Reconcile returns 401/503

- 401: header missing or differs. The header is `x-reconcile-secret`; compare with the current `PAYMENT_RECONCILE_SECRET` on the server. Restart the app after changing env.
- 503: `PAYMENT_RECONCILE_SECRET` is not set in the server env. Set it and restart.
- 404: route not deployed; check the path `/api/payment/reconcile` and that the app was rebuilt.

## Next.js build errors around payment.js

- Error "Critical dependency" or module not found: the relative path is wrong. From `src/lib/payment/saweria-service.ts`, `require('../../../payment.js')` points to `<project>/payment.js`. Adjust the number of `../` to the real location and keep it static.
- Error about `fs`, `path`, or `better-sqlite3` in a client bundle: a client component imported the service or store. Move the import to a server-only route/module (`export const runtime = 'nodejs'`), keep env vars server-side, never use `'use client'` there.
- ESM project: load the vendor with `createRequire(import.meta.url)` once at module scope.
- Missing packages: install `axios` and `qrcode` (and `better-sqlite3` for the template DB) in the app's dependencies, then rebuild.

## Permission errors on QR images

`payment.js` runs `mkdirSync(path.join(__dirname, 'data', 'qr_codes'), { recursive: true })` at load. If the app user cannot write `<project>/data`, startup fails or QR creation fails. Make `data/` writable by the app user (or put the whole project under that user). Do not serve `data/` publicly.

## SQLite "database is locked" or missing tables

- Set WAL and `busy_timeout` (the template does: `journal_mode = WAL`, `busy_timeout = 5000`).
- Tables are created by the bootstrap DDL; if using an existing DB, apply `schema.sql` manually and point `PAYMENT_DB_PATH` to that file.
- Keep one process-level connection singleton; do not open a new connection per request.

## Countdown shows expired but DB still pending

Expected during grace: the modal stops at 00:00, the DB keeps `pending` so reconciliation can still confirm a late payment. History displays it as expired for UX, while the backend may still activate it. If the product wants the countdown extended, increase `PAYMENT_EXPIRY_MINUTES` rather than removing the grace window.

## Amount below minimum / plan too cheap

Saweria core requires at least Rp 1.000. Paid plans priced under 1000 are rejected at create time. Raise the price or use a different product model.

## Live purchase test accidentally created invoices

Every successful live `create` call creates a real unpaid donation invoice on the owner's Saweria dashboard. This is expected. Do not create many; one smoke invoice is enough, and tell the owner. Unpaid invoices simply expire.
