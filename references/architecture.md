# Architecture — Saweria QRIS Payments

## Big picture

```
Buyer (logged in)
  │  clicks a paid plan
  ▼
POST /api/payment/create { planCode }
  │  server: session check → plan from DB → price from DB
  │  reuse active pending order for same user+plan+price, else:
  ▼
payment.js createPayment(SAWERIA_USERNAME, basePrice, buyerEmail)
  │  1. GET https://saweria.co/<username>  → extract user UUID
  │  2. POST https://backend.saweria.co/donations/<uuid>
  │     { amount, payment_type: "qris", customer_info }
  │  3. response: { id, qr_string, amount }   ← amount = base + Saweria's 3-digit suffix
  ▼
persist payment_transactions (status pending, expiresAt = now + 15 min)
  │  return transaction + QR data URL (qrcode package)
  ▼
QrisModal (browser): QR, exact finalAmount, countdown 15:00
  │  every ~4.5 s: GET /api/payment/status/<id>
  ▼
verifyAndSyncPaymentStatus
  │  owner/admin check → ask Saweria: GET backend.saweria.co/donations/qris/<saweriaId>
  │  paid when data.qr_string === ''
  ├─ paid  → activateSubscription(user, plan, saweriaId) + mark paid + delete QR file
  ├─ not paid, within expiry+grace → pending
  └─ not paid, after grace             → expired + delete QR file
  ▼
cron every 5 min → POST /api/payment/reconcile (x-reconcile-secret)
     checks all pending orders that are still inside the lookback window
```

## Why reconciliation exists

The browser modal only polls while it is open. If the buyer closes the tab, pays from another device, or pays right around the 15-minute mark, nothing would check the order. The reconcile job closes that gap:

- Pending orders younger than `PAYMENT_GRACE_MINUTES` (default 30) after `expiresAt` are checked against Saweria on every run.
- Orders still unpaid after the grace window become `expired`.
- Orders older than `PAYMENT_LOOKBACK_HOURS` (default 24) are expired without a network call.
- An admin can always mark a transaction paid or failed manually.

Expiry is never decided before asking Saweria during the grace window.

## Money and amount rules

- Prices are integer rupiah from the server plan catalog. Client sends only `planCode`.
- Saweria adds a random suffix of 3 digits (100–999) to every QRIS donation. The real payable amount is the `amount` Saweria returns; the QR encodes that amount.
- Store `originalAmount` (base price paid for this order) and `finalAmount` (what the buyer must pay).
- If Saweria returns no 3-digit suffix, retry once with `basePrice + randomSuffix(100..999)`. Whatever Saweria confirms in that retry is final. If the confirmed amount is still not `base + 100..999` but is `>= base`, accept it as `finalAmount` anyway (never publish an amount that differs from the QR).
- A confirmed amount below `basePrice` is a hard failure.
- Optional upgrade proration: when a user has an active `basic` plan and buys `pro`, charge `pro.price - basic.price` (minimum 0) and record `metadata.isUpgrade`, `metadata.upgradeFrom`, `metadata.upgradeSavings`.

## Transaction states

```
pending ──(Saweria says paid)──▶ paid          (terminal, subscription activated)
pending ──(after grace, not paid)──▶ expired   (terminal)
pending ──(admin)──▶ paid | failed | cancelled | expired
paid ──(admin)──▶ failed | cancelled | expired (subscription from this transaction revoked)
```

- `paidAt` and `activatedAt` are set when paid.
- `transactionId` is the Saweria donation id; `id` is the internal id (`trx_<ts>_<rand>`).
- Mock mode uses `transactionId = mock_<ts>_<rand>` and never calls Saweria.
- Pending reuse: same user, same plan, same `originalAmount`, `status = 'pending'`, `expiresAt > now`.

## Unique suffix selection

- Range 100–999.
- Try up to 40 random candidates; reject a candidate if another unexpired pending transaction already uses that `finalAmount` (`isAmountTakenByPending`).
- This keeps concurrent orders distinguishable in the Saweria dashboard and avoids ambiguous manual matching.

## Database schema

Three tables (see `templates/schema.sql`):

| Table | Purpose |
| --- | --- |
| `payment_plans` | Plan catalog: `code`, `name`, `price`, `durationDays`, `features`, `limits`, `isActive`. |
| `payment_transactions` | Orders, Saweria ids, QR payload, amounts, status, timestamps, metadata. |
| `payment_subscriptions` | One current subscription row per user (`userId` unique), plan, dates, `lastTransactionId`. |

Project with an existing DB: translate the schema to the project's engine and reuse its connection. Project with no DB: `better-sqlite3` with `data/app.db` and the bootstrap in `templates/lib/payment/db.ts`.

## Subscription behavior

- `activateSubscription(userId, planCode, saweriaTransactionId)` in one serialized transaction:
  - If the stored row already has `lastTransactionId === saweriaTransactionId` and is active → return it (no double extension).
  - If the row is active on the same plan and not expired → start the new period at the old `endDate` (renewal).
  - Otherwise start now, replacing the plan.
  - `endDate = startDate + durationDays` (0 days = lifetime/free, `endDate = null`).
- `revokeSubscriptionForTransaction(userId, saweriaTransactionId)` cancels only if `lastTransactionId` matches, so an admin voiding one order cannot cancel a later paid period.
- `getUserSubscriptionSummary(userId)` returns the effective plan; an expired paid plan falls back to `free` limits.
- Quota enforcement uses the plan's `limits` object. Enforce it on the project's paid features (else paid plans have no meaning).

## API contract

| Method + path | Auth | Purpose |
| --- | --- | --- |
| `GET /api/payment/plans` | public | Active plans. |
| `POST /api/payment/create` | session | `{ planCode }` → `{ transaction: { ..., qrDataUrl } }`; reuses active pending. |
| `GET /api/payment/status/[id]` | session, owner or admin | Sync with Saweria and return status + subscription summary when paid. |
| `GET /api/payment/history` | session | Own transactions (newest first). |
| `GET /api/payment/subscription` | session | Own subscription summary. |
| `GET /api/payment/admin` | admin | All transactions + all plans. |
| `PUT /api/payment/admin` | admin | `{ planId, updates }` update plan price/active/etc. |
| `PATCH /api/payment/admin` | admin | `{ id, status }` manual status change; paid activates, failed/cancelled/expired revokes. |
| `POST /api/payment/reconcile` | `x-reconcile-secret` | Check pending orders in batch. |

All handlers are Node.js runtime (`export const runtime = 'nodejs'`).

## Background jobs

| Job | Frequency | Action |
| --- | --- | --- |
| Reconcile | every 5 minutes | `templates/scripts/reconcile.mjs` or cron calling the endpoint. |
| Cleanup | optional daily | Remove `data/qr_codes/*.png` older than 24 h. |
