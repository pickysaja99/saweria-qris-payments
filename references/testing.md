# Testing Guide

Never test against live Saweria with real money automatically. Use mock mode for logic and one unpaid live invoice for a smoke check.

## Test levels

| Level | Network | Purpose |
| --- | --- | --- |
| Unit (mock mode) | none | Store logic, amounts, reuse, activation idempotency, expiry, upgrades. |
| Route/handler | none (mock mode) | Auth, ownership, validation, status codes. |
| Build/typecheck | none | Compilation and bundling of server-only modules. |
| Live smoke | yes, creates unpaid QR only | Real username resolves and invoice creation returns a QR. |
| Reconcile | depends | Batch endpoint with secret works and reports counts. |

## Environment for tests

```env
SAWERIA_MOCK=true
PAYMENT_DB_PATH=./data/test-payments.db
PAYMENT_RECONCILE_SECRET=test-secret
```

Use a throwaway DB per test run and delete it afterwards. Do not point tests at the production DB.

## Unit test matrix (minimum)

1. **Plan seed**: default plans exist; `getPlanByCode('pro')` returns price and duration; inactive plan is excluded from the public plans list.
2. **Create order (mock)**:
   - free/inactive/unknown/price<1000 plan rejected with a 400-class result;
   - `finalAmount - originalAmount` is in 100..999;
   - `transactionId` starts with `mock_`;
   - `expiresAt` is about 15 minutes after `createdAt`;
   - QR data URL is a valid `data:image/png;base64,...` string (the `qrcode` package produces it).
3. **Pending reuse**: two consecutive creates for the same user+plan+price return the same `transaction.id` and `alreadyPending: true`; different plan creates a new order.
4. **Unique suffix**: with an active pending order using amount X, a new order does not reuse X (force deterministic randomness in the test if needed).
5. **Upgrade proration**: active `basic` user creating `pro` gets `originalAmount = pro.price - basic.price` and metadata `isUpgrade`.
6. **Status pending**: verify without paid simulation returns `pending`; transaction stays pending; no subscription activation.
7. **Simulated paid**: verify with `simulatePaid: true` returns `paid`, sets `paidAt`/`activatedAt`, activates subscription; calling verify again returns paid without extending `endDate` again.
8. **Renewal**: active same-plan user buying again extends `endDate` from the old `endDate`, not from now.
9. **Upgrade switch**: active `basic` user paying `pro` gets plan `pro` starting now, duration of pro.
10. **Expiry**: a pending transaction with `expiresAt` older than grace (and a mock id, so no Saweria query) becomes `expired`; QR file is deleted. A non-mock transaction within grace stays pending and queries Saweria (mock the vendor call).
11. **Unknown status**: if the Saweria check throws, the transaction stays `pending` after expiry (never treated as unpaid).
12. **Revoke**: revoking a transaction cancels the subscription only when `lastTransactionId` matches; a newer transaction's subscription is untouched.
13. **Admin plan price update**: changing price updates the public plans response and subsequent order `originalAmount`; free/inactive cannot be bought.
14. **Reconcile**: with a mixed set of pending/paid/old/mock transactions, counts are correct and old rows expire without vendor calls.

## Route tests

- Anonymous → 401 on create, status, history, subscription, admin, reconcile.
- User A requesting User B's status → 403; admin → 200.
- Non-admin on admin routes and on reconcile → 403/401.
- Reconcile with wrong/missing secret → 401; with unset secret configured → 503.
- Invalid `planCode` (`""`, `"free"`, `"../../etc"`, `"unknown"`) → 400.
- `simulate=success` for non-admin in production → ignored (still pending).
- Large/oversized or wrong-type JSON → 400, not 500.

## Live smoke procedure (manual, safe)

1. Set `SAWERIA_MOCK=false`, real `SAWERIA_USERNAME`, keep `PAYMENT_RECONCILE_SECRET`.
2. Run `node scripts/verify-account.mjs <username>`; must print `OK`.
3. Build and start the app.
4. Log in as a test user and create an order for the cheapest plan.
5. Check: response contains a QR data URL and a `finalAmount` between price + 100 and price + 999; modal shows the same amount; the DB row is `pending`.
6. Do **not** pay. This created a real unpaid invoice on the owner's Saweria dashboard. Tell the owner so they can ignore it.
7. Optionally run reconcile manually; the order stays pending, no errors.
8. Delete the test transaction row? Only if the owner wants a clean log; never delete paid rows or subscription data.

## Regression checks

- Free users can still access all previously free features.
- Any quota/limit checks tied to plans reject over-limit and allow within-limit; admin/env-admin bypass still works.
- Existing auth login/logout and profile pages are unchanged.
- Existing payment/checkout pages, if the project had one, are replaced cleanly with no dead links.

## What to report

- Commands run and their results (typecheck/build/tests).
- The live smoke result and whether an unpaid invoice was created.
- Anything not tested (real paid flow, scheduler, alternate DB engine).
