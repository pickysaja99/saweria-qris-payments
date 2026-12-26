# Reconciliation and Expiry

## Why the browser poll is not enough

Payments are confirmed by asking Saweria about the saweria transaction id. The QR modal polls `/api/payment/status/<id>` every ~4.5 s, but it stops when:

- the buyer closes the modal or tab,
- the buyer's network drops,
- the countdown reaches 15 minutes.

Without a server-side job, a buyer who pays after closing the modal (or right at the end of the countdown) would not get the plan until an admin marks it paid. The reconcile job fixes this.

## Rules

1. **Always ask Saweria before expiring.** During the grace window (`expiresAt + PAYMENT_GRACE_MINUTES`, default 30 min), an unpaid order stays `pending` in the DB and every reconcile run queries Saweria. If Saweria says paid, the order activates even though the countdown shows 00:00.
2. **Expire only when Saweria answered "not paid".** If the Saweria request failed (network error/5xx), keep it pending and retry next run. Do not expire on an error.
3. **Old orders expire without network calls.** A pending order older than `PAYMENT_LOOKBACK_HOURS` (default 24) is marked `expired` and its QR file deleted. A real QRIS payment cannot land after that.
4. **Mock orders are skipped** by reconcile. They only become paid through admin simulation in tests.
5. **Overlapping runs must not double-process.** Use an in-process flag at minimum; for multiple server instances use a DB claim or an external scheduler lock.
6. **Batch size is bounded** (default 25) so each run is fast. Run every 5 minutes; more pending orders simply span several batches.

## Reconcile endpoint

`POST /api/payment/reconcile` with header `x-reconcile-secret: <PAYMENT_RECONCILE_SECRET>`.

Response:

```json
{ "success": true, "checked": 3, "paid": 1, "expired": 0, "pending": 2, "errors": 0 }
```

- Missing/wrong secret → 401.
- `PAYMENT_RECONCILE_SECRET` unset → 503 (refuse to run unprotected).
- Uses timing-safe comparison.

## Setting up the scheduler

Pick the option that matches the deployment. All call the script or endpoint with the same secret.

### Option A — script + cron (Linux VPS, recommended)

`templates/scripts/reconcile.mjs` needs two env vars: `APP_URL` (for example `http://127.0.0.1:3000` or `https://app.example.com`) and `PAYMENT_RECONCILE_SECRET`.

```bash
APP_URL=http://127.0.0.1:3000 PAYMENT_RECONCILE_SECRET=change-me node /opt/app/scripts/reconcile.mjs
```

Crontab entry (every 5 minutes):

```cron
*/5 * * * * cd /opt/app && APP_URL=http://127.0.0.1:3000 PAYMENT_RECONCILE_SECRET=replace-with-secret /usr/bin/node scripts/reconcile.mjs >> /var/log/app-reconcile.log 2>&1
```

Keep the secret in a root/app-only env file (mode 600) instead of inline when possible, and never in git.

### Option B — direct curl cron

```cron
*/5 * * * * curl -fsS -m 60 -X POST -H "x-reconcile-secret: replace-with-secret" http://127.0.0.1:3000/api/payment/reconcile >> /var/log/app-reconcile.log 2>&1
```

### Option C — systemd timer (Linux)

`/etc/systemd/system/app-reconcile.service`:

```ini
[Unit]
Description=App payment reconcile

[Service]
Type=oneshot
User=app
WorkingDirectory=/opt/app
Environment=APP_URL=http://127.0.0.1:3000
EnvironmentFile=/opt/app/.env.reconcile
ExecStart=/usr/bin/node /opt/app/scripts/reconcile.mjs
```

`/etc/systemd/system/app-reconcile.timer`:

```ini
[Unit]
Description=Run payment reconcile every 5 minutes

[Timer]
OnCalendar=*:0/5
Persistent=true

[Install]
WantedBy=timers.target
```

Enable: `systemctl enable --now app-reconcile.timer`.

### Option D — Windows Task Scheduler

Run PowerShell (adjust paths):

```powershell
$action = New-ScheduledTaskAction -Execute "node.exe" -Argument "C:\opt\app\scripts\reconcile.mjs" -WorkingDirectory "C:\opt\app"
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName "AppPaymentReconcile" -Action $action -Trigger $trigger -Settings $settings
```

Set `APP_URL` and `PAYMENT_RECONCILE_SECRET` as machine/user environment variables or pass them in the task action. Verify with `Start-ScheduledTask -TaskName "AppPaymentReconcile"` and inspect the last run result.

### Option E — Vercel Cron

`vercel.json` supports GET crons with a `CRON_SECRET` Authorization header. Either:

- add a `GET` handler to the reconcile route that accepts `Authorization: Bearer <PAYMENT_RECONCILE_SECRET>` and configure the cron there, or
- call the same service logic from the cron route.

Schedule example: `*/5 * * * *`.

## Monitoring

- Log one line per run with counts (`checked`, `paid`, `expired`, `errors`).
- Alert if `errors > 0` for several consecutive runs, or if runs stop (cron dead-man check).
- Admin page should show pending orders older than the grace window so a human can investigate.
- Manual fallback: admin marks a transaction `paid` (activates) or `failed` (revokes) from the admin panel; check the Saweria dashboard for the matching amount before doing so.

## Manual verification without waiting

Use mock mode in dev to test the flow; in production, the steps are:

1. Create a real order (smallest plan) while logged in as a test user.
2. Close the modal.
3. Pay the exact `finalAmount` from any e-wallet/bank QRIS scanner (or ask the owner to check the Saweria dashboard).
4. Wait up to 5 minutes for the reconcile run.
5. Confirm the transaction became `paid`, the subscription active, and the QR file removed.
6. If it does not, run the reconcile script manually and read its JSON output; check server logs for Saweria errors.
