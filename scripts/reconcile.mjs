#!/usr/bin/env node
/**
 * Cron-friendly client for POST /api/payment/reconcile.
 *
 * Env:
 *   APP_URL                       e.g. http://127.0.0.1:3000 or https://app.example.com
 *   PAYMENT_RECONCILE_SECRET      same value as the server env
 * Optional arg: --limit=25
 *
 * Usage: node scripts/reconcile.mjs [--limit=25]
 * Exit 0 on success, 1 on failure.
 */
const args = process.argv.slice(2);
let limit = 25;
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg.startsWith('--limit=')) {
    limit = Number(arg.slice('--limit='.length));
  } else if (arg === '--limit' && args[i + 1]) {
    limit = Number(args[i + 1]);
    i += 1;
  }
}
if (!Number.isFinite(limit)) limit = 25;
limit = Math.min(100, Math.max(1, Math.trunc(limit)));

const appUrl = (process.env.APP_URL || '').replace(/\/+$/, '');
const secret = process.env.PAYMENT_RECONCILE_SECRET || '';

if (!appUrl || !secret) {
  console.error('APP_URL and PAYMENT_RECONCILE_SECRET are required.');
  process.exit(1);
}

async function main() {
  try {
    const res = await fetch(`${appUrl}/api/payment/reconcile?limit=${limit}`, {
      method: 'POST',
      headers: {
        'x-reconcile-secret': secret,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(60000),
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text.slice(0, 500) };
    }
    console.log(JSON.stringify({ httpStatus: res.status, ...json }));
    if (!res.ok || json.failure === true || json.success === false) {
      process.exit(1);
    }
    process.exit(0);
  } catch (err) {
    console.error('Reconcile request failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

main();
