# Integration Contract — what each layer must do

The agent adapts the project; this file lists the non-negotiable behavior. Template code under `templates/` already implements it for Next.js App Router + TypeScript + SQLite (`better-sqlite3`).

## 1. Inputs and configuration

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `SAWERIA_USERNAME` | yes | — | Owner's Saweria username, lowercase. Ask user only for this. |
| `SAWERIA_MOCK` | no | `false` | `true` only in tests/dev. Never production. |
| `PAYMENT_RECONCILE_SECRET` | yes (prod) | — | Random 32+ chars. Header `x-reconcile-secret`. |
| `PAYMENT_EXPIRY_MINUTES` | no | `15` | QR countdown. |
| `PAYMENT_GRACE_MINUTES` | no | `30` | Continue checking unpaid orders after `expiresAt`. |
| `PAYMENT_LOOKBACK_HOURS` | no | `24` | Older pending orders are expired without a network call. |
| `PAYMENT_DB_PATH` | no | `data/app.db` | Only for the template SQLite layer. |

Server-only. No public env prefixes.

## 2. Auth adapter (`auth.ts`)

Implement exactly one adapter:

```ts
export interface PaymentSession {
  userId: string;
  name: string;
  email: string;
  isAdmin: boolean;
}
export async function getPaymentSession(request: Request): Promise<PaymentSession | null>;
```

Rules:

- `userId` must be stable and unique (DB user id, not username/email).
- `isAdmin` comes from the project's own admin/role check, not from request data.
- Return `null` for no/invalid session; routes answer 401.
- `email` may be empty; then the Saweria call uses a fallback like `buyer@example.com`.

## 3. Plan catalog

- Existing pricing in the project: keep it as the source of truth, map it into `payment_plans` (one free plan + at least one paid plan).
- No existing pricing: seed `free` (0, 0 days) and `pro` (19000, 30 days). Tell the user they can change it via admin or DB.
- A plan is purchasable only if `isActive && price > 0 && durationDays > 0`.
- Minimum payable amount is Rp 1.000 (Saweria core limit). Reject cheaper paid plans at create time.
- Admin plan update changes `price`, `isActive`, `name`, `description`, `features`, `limits`, `badge`, `popular`. Never `id` or `code`.

## 4. Order creation

`createOrder({ userId, userName, userEmail, planCode })`:

1. Load plan by code from DB; reject missing, inactive, free, or price < 1000.
2. Compute `basePrice`: normal price, or `plan.price - basic.price` when the user has an active `basic` subscription and buys `pro` (clamp at 0).
3. If an active pending transaction exists for this user, plan and same `originalAmount`, return it (`alreadyPending: true`) with a fresh QR data URL.
4. Pick a unique suffix (100–999) not used by another active pending transaction.
5. Call Saweria:
   - Mock mode: build a fake `mock_...` QR string and `finalAmount = basePrice + suffix`. Never touch the network.
   - Live: `paymentCore.createPayment(SAWERIA_USERNAME, basePrice, fallbackEmail)`.
     - Confirmed `amount` from Saweria. If `amount < basePrice` → fail.
     - If `amount - basePrice` is not in 100..999 → retry once with `basePrice + ownSuffix`. Use the second confirmed amount as long as it is `>= basePrice`.
6. Insert transaction: `id = trx_<ms>_<rand>`, `transactionId = Saweria id`, amounts, `qrString`, `qrImagePath`, status `pending`, `createdAt`, `expiresAt = now + expiry`, `metadata.uniqueSuffix`, upgrade metadata if applicable.
7. Return transaction plus `qrDataUrl` generated with `qrcode`. `qrDataUrl` is not persisted.
8. Saweria errors: map "Akun Saweria tidak ditemukan" / "User ID tidak dapat diekstrak" to a clear owner-facing message about activating the Saweria account and payout settings; other errors return a generic create failure. Full detail goes to server logs only.

## 5. Status verification

`verifyAndSyncPaymentStatus(id, { simulatePaid? })`:

1. Load transaction; not found → `{ success: false, status: 'failed' }`.
2. Already `paid` → return paid immediately.
3. Mock or `mock_`/`saweria_` id: never query Saweria. Paid only when `simulatePaid === true` (admin-only in production).
4. Live: **always** ask Saweria, even when past `expiresAt`:
   - Use the vendor `checkPaymentStatus`. Treat a thrown error as "unknown" (not as "unpaid").
5. If paid:
   - `activateSubscription(userId, planCode, transactionId)` (idempotent).
   - Update transaction: `status='paid'`, `paidAt`, `activatedAt`.
   - Delete QR image file.
6. If not paid:
   - If `now > expiresAt + grace` and the Saweria check did not error → mark `expired`, delete QR file.
   - Otherwise keep `pending`.
7. Never expose internal paths or stack traces in API responses.

## 6. Reconciliation

`reconcilePendingPayments({ limit = 25 })`:

- Select `status='pending'` ordered by `createdAt ASC` limit N.
- For each: skip mock ids; if `now - createdAt > lookback` → mark expired, clean QR; else verify as above.
- Return `{ checked, paid, expired, pending, errors }`.
- Endpoint `POST /api/payment/reconcile` requires header `x-reconcile-secret === PAYMENT_RECONCILE_SECRET` using a timing-safe compare; 401 otherwise. If the secret is unset, return 503 (disabled), never run open.
- Rate limit / serialize: avoid overlapping runs (in-process flag or DB claim). Batches keep each run short.

## 7. Admin endpoints

- Lists: all transactions and plans.
- Plan update: whitelist fields; price rounded to integer ≥ 0.
- Transaction status: `allowed = ['paid','failed','cancelled','expired','pending']`.
  - Set to `paid` → activate subscription idempotently, set `paidAt`/`activatedAt` if empty.
  - Set to `failed|cancelled|expired` → revoke subscription only if it came from this`transactionId`.
  - Changes to other statuses just update the row.
- Admin simulation for mock orders may use `?simulate=success` on the status route; allowed only when `session.isAdmin || NODE_ENV !== 'production'`.
- Every admin mutation should be logged if the project has an audit log.

## 8. UI contract

- Pricing area lists active plans from `GET /api/payment/plans`; shows upgrade proration for active `basic` users.
- Clicking a paid plan calls `POST /api/payment/create`; errors display on the page.
- Modal shows: plan name, QR image, exact `finalAmount`, countdown to `expiresAt`, status. Poll status every 4.5 s. Stop polling at paid/expired.
- When countdown reaches 0: do one last status check before showing expired, because reconciliation may still confirm a payment.
- On paid: show success and refresh subscription/history.
- History lists own transactions; pending ones (not yet past `expiresAt`) have a "Bayar" button reopening the modal. The history endpoint reports pending rows past `expiresAt` as `expired` for display only; the DB row stays `pending` during grace so reconciliation can still confirm it.
- Labels: show currency as `Rp 19.000` etc. Never show the raw Saweria transaction id as the only identifier to end users if a friendlier id exists; showing it to admins is fine.

## 9. Non-Next.js projects

- `payment.js` requires a Node.js server. Keep the same service functions and expose them through the framework's routes (Express, Fastify, Hono, SvelteKit `+server.ts`, Remix loader/action, NestJS controller).
- Map the route contract 1:1: same paths, methods, JSON shapes, status codes.
- For non-SQLite DB (Postgres, MySQL, Prisma, Drizzle): translate `schema.sql`, use the project's client. Use a transaction/row lock for `activateSubscription` so two concurrent verifies cannot extend twice; keep an idempotency check on `lastTransactionId`.
- For projects already having JSON-only storage: prefer adding a DB table. If unavoidable, serialize reads/writes with a mutex and use unique temp files + atomic rename; DB is still preferred.

## 10. Done criteria

- Types/build pass; tests pass; all `## Verification` checks in `SKILL.md` pass.
- No secret committed; no Saweria call from client code; no amount/price trusted from client.
- Reconcile scheduler configured or explicitly flagged as still needed.
