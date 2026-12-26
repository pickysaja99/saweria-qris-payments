# Security Checklist — Saweria QRIS Payments

Apply every item before shipping. Items marked **MUST** are hard requirements.

## Secrets and configuration

- **MUST** keep `SAWERIA_USERNAME`, `SAWERIA_MOCK`, `PAYMENT_RECONCILE_SECRET` server-side only. Do not prefix them with `NEXT_PUBLIC_`, `VITE_`, `PUBLIC_`, or expose them in client bundles, HTML, logs, or error messages.
- **MUST** never commit real env values. Add a `PAYMENT_*` block with placeholders to `.env.example` only.
- **MUST** generate `PAYMENT_RECONCILE_SECRET` with at least 32 random bytes (for example `openssl rand -hex 32`). Compare it with a timing-safe equality check.
- **MUST** keep `SAWERIA_MOCK=false` in production. If mock mode is left on, orders are fake and cannot be paid.
- **SHOULD** store the secret in the hosting platform's env/secret manager, not in a file committed to git.

## Authorization matrix

| Endpoint | Anonymous | Logged-in user | Admin | Wrong secret |
| --- | --- | --- | --- | --- |
| `GET /api/payment/plans` | 200 | 200 | 200 | n/a |
| `POST /api/payment/create` | 401 | 200/400 | 200/400 | n/a |
| `GET /api/payment/status/[id]` | 401 | own transaction only, other → 403 | any | n/a |
| `GET /api/payment/history` | 401 | own rows only | own rows (or admin list) | n/a |
| `GET /api/payment/subscription` | 401 | own summary | own summary | n/a |
| `GET/PUT/PATCH /api/payment/admin` | 401 | 403 | 200 | n/a |
| `POST /api/payment/reconcile` | 401 | 401 | 401 (unless also secret) | 401 |

- **MUST** derive `userId` from the verified session only. Never read a user id from the request body or query string.
- **MUST** use server-side admin flags from the project's role system. Do not trust a client `isAdmin` field.
- **MUST** check transaction ownership before returning it. Returning another user's transaction leaks names, emails, and payment amounts.

## Input validation

- **MUST** validate `planCode` against the DB catalog: exists, active, `price >= 1000`, `durationDays > 0`. Reject everything else with 400.
- **MUST** take the price from the DB. Ignore any amount/price in the request body.
- **MUST** validate admin plan updates with a whitelist (`name`, `description`, `price`, `durationDays`, `features`, `limits`, `badge`, `popular`, `isActive`) and coerce types: price integer ≥ 0 and ≤ a sane cap, durationDays integer ≥ 0, booleans only.
- **MUST** validate admin transaction status against the allowed set.
- **SHOULD** bound request bodies (small JSON only).
- **MUST** sanitize/limit `next` redirects if a login redirect is involved (reject `\\`, protocol-relative `//`, external URLs).

## Payment integrity

- **MUST** treat `paid` only from: (a) Saweria status check returning `qr_string === ''` for the stored `transactionId`, or (b) an explicit admin action. Never from client input, a query parameter, or a local flag.
- **MUST** restrict `simulate=success` to admins or non-production. In production, ignore it for normal users.
- **MUST** keep activation idempotent on the Saweria transaction id and serialize subscription writes. Two parallel polls must not produce two extensions.
- **SHOULD** verify the confirmed Saweria amount is `>= originalAmount` before saving. Never display an amount different from the QR's amount.
- **MUST** revoke a subscription only when its `lastTransactionId` matches the voided transaction.
- **SHOULD** record an audit entry for admin changes (transaction status, plan price) when the project has audit logging.

## Abuse resistance

- **SHOULD** rate-limit `POST /api/payment/create` per user (for example 6 new orders per 10 minutes; reusing an active pending order can be exempt or cheap). The template includes a small in-memory limiter; replace it with Redis/DB-backed limiter for multi-instance deployments.
- **SHOULD** rate-limit `GET /api/payment/status/[id]` per user/transaction (for example 20 per minute) because each call triggers an outbound Saweria request. The UI polls at 4.5 s, which stays inside the limit.
- **SHOULD** bound reconcile batch size (`limit`, default 25) and prevent overlapping runs.
- **MUST** not allow an unbounded number of pending transactions per user: reuse existing pending, and stale ones expire via reconciliation.
- **SHOULD** set outbound HTTP timeouts (the vendor uses 15 s for profile fetch; axios default for others) and never hold a request open longer than necessary.

## Error handling and logging

- **MUST** return generic messages for unexpected errors (for example "Gagal membuat tagihan QRIS") and log details server-side.
- **MUST** not leak the Saweria account state details beyond the actionable "account not active" message shown to the logged-in buyer.
- **MUST** not log QR strings, emails, or session cookies.
- **SHOULD** log payment state transitions (id, from → to) without sensitive fields.

## Files and runtime

- **MUST** keep `payment.js`, the service, DB stores, and route handlers server-only (`export const runtime = 'nodejs'` in Next.js; no `'use client'` in those modules).
- **MUST** ensure the app process can write `data/` and `data/qr_codes/`; serve QR images as data URLs from the server, never expose the `data/` directory over HTTP.
- **SHOULD** delete QR image files when a transaction becomes paid or expired.
- **MUST** keep the vendor file unchanged and pinned; review updates before replacing it.
- **SHOULD** enforce HTTPS and `Secure`, `HttpOnly`, `SameSite=Lax` cookies on the app session (existing project responsibility).

## Privacy

- **SHOULD** send only the buyer's email (or a fallback) to Saweria, since the vendor requires a donor email. Do not send passwords, phone numbers, or extra profile data.
- **SHOULD** show the buyer's name/email only to admins and to the buyer themselves.

## Pre-ship grep checks

Run these in the project root before reporting done:

```bash
grep -rn "SAWERIA_USERNAME\|PAYMENT_RECONCILE_SECRET" src app pages components lib 2>/dev/null
grep -rn "payment.js" --include="*.ts" --include="*.tsx" --include="*.js" --include="*.mjs" . | grep -v node_modules
grep -rn "use client" <payment service files> 2>/dev/null
```

Confirm: env vars appear only in server files; `payment.js` is imported only from the server payment service; no client component imports the service or the vendor file.
