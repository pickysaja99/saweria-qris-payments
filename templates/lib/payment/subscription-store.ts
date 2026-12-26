import { getPaymentDb } from './db';
import { getPlanByCode } from './plan-store';
import type { PlanCode, Subscription, SubscriptionStatus, UserSubscriptionSummary } from './types';

/**
 * Subscription persistence. One current subscription per user.
 * Activation is idempotent per Saweria transaction id and serialized by an
 * IMMEDIATE SQLite transaction, so parallel polls cannot extend twice.
 * ADAPT: for other DB engines use a transaction/row lock and keep the same checks.
 */

interface SubRow {
  id: string;
  userId: string;
  planId: string;
  planCode: string;
  status: string;
  startDate: string;
  endDate: string | null;
  lastTransactionId: string;
  createdAt: string;
  updatedAt: string;
}

function rowToSubscription(row: SubRow): Subscription {
  return {
    id: row.id,
    userId: row.userId,
    planId: row.planId,
    planCode: row.planCode,
    status: row.status as SubscriptionStatus,
    startDate: row.startDate,
    endDate: row.endDate ?? null,
    lastTransactionId: row.lastTransactionId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function getRow(userId: string): SubRow | undefined {
  return getPaymentDb()
    .prepare('SELECT * FROM payment_subscriptions WHERE userId = ? LIMIT 1')
    .get(userId) as SubRow | undefined;
}

async function freeFallback(userId: string): Promise<Subscription> {
  const now = new Date().toISOString();
  const freePlan = await getPlanByCode('free');
  return {
    id: `sub_free_${userId}`,
    userId,
    planId: freePlan?.id ?? 'plan_free',
    planCode: 'free',
    status: 'active',
    startDate: now,
    endDate: null,
    lastTransactionId: 'initial',
    createdAt: now,
    updatedAt: now,
  };
}

export async function getUserSubscription(userId: string): Promise<Subscription> {
  const row = getRow(userId);
  const now = Date.now();
  if (row) {
    const sub = rowToSubscription(row);
    if (sub.status === 'active' && sub.endDate && new Date(sub.endDate).getTime() < now) {
      const nowIso = new Date().toISOString();
      getPaymentDb()
        .prepare(`UPDATE payment_subscriptions SET status = 'expired', updatedAt = ? WHERE id = ?`)
        .run(nowIso, sub.id);
      return { ...sub, status: 'expired', updatedAt: nowIso };
    }
    return sub;
  }
  return freeFallback(userId);
}

function findActivation(saweriaTransactionId: string): boolean {
  const row = getPaymentDb()
    .prepare('SELECT 1 AS ok FROM payment_activations WHERE transactionId = ? LIMIT 1')
    .get(saweriaTransactionId) as { ok: number } | undefined;
  return Boolean(row?.ok);
}

function markActivated(saweriaTransactionId: string, userId: string): void {
  getPaymentDb()
    .prepare(
      'INSERT OR IGNORE INTO payment_activations (transactionId, userId, activatedAt) VALUES (?, ?, ?)',
    )
    .run(saweriaTransactionId, userId, new Date().toISOString());
}

/**
 * Activate or renew a subscription after a verified payment.
 * Idempotent per saweriaTransactionId: the same Saweria transaction never extends twice.
 */
export async function activateSubscription(
  userId: string,
  planCode: PlanCode,
  saweriaTransactionId: string,
): Promise<Subscription> {
  const db = getPaymentDb();
  const plan = await getPlanByCode(planCode);
  if (!plan) throw new Error(`Paket ${planCode} tidak valid`);

  const run = db.transaction((): Subscription => {
    if (findActivation(saweriaTransactionId)) {
      const row = getRow(userId);
      if (row) return rowToSubscription(row);
      // Activation exists but the row is missing (manual DB edit): fall through safely.
    }

    const now = new Date();
    const existingRow = getRow(userId);
    const existing = existingRow ? rowToSubscription(existingRow) : null;

    let startDate = now;
    if (
      existing &&
      existing.planCode === planCode &&
      existing.status === 'active' &&
      existing.endDate &&
      new Date(existing.endDate).getTime() > now.getTime()
    ) {
      startDate = new Date(existing.endDate);
    }

    const endDate =
      plan.durationDays > 0
        ? new Date(startDate.getTime() + plan.durationDays * 24 * 60 * 60 * 1000).toISOString()
        : null;

    const newSub: Subscription = {
      id: existing ? existing.id : `sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      userId,
      planId: plan.id,
      planCode,
      status: 'active',
      startDate:
        existing && existing.status === 'active' ? existing.startDate : now.toISOString(),
      endDate,
      lastTransactionId: saweriaTransactionId,
      createdAt: existing ? existing.createdAt : now.toISOString(),
      updatedAt: now.toISOString(),
    };

    db.prepare(
      `INSERT INTO payment_subscriptions
         (id, userId, planId, planCode, status, startDate, endDate, lastTransactionId, createdAt, updatedAt)
       VALUES (@id, @userId, @planId, @planCode, @status, @startDate, @endDate, @lastTransactionId, @createdAt, @updatedAt)
       ON CONFLICT(userId) DO UPDATE SET
         planId = excluded.planId,
         planCode = excluded.planCode,
         status = excluded.status,
         endDate = excluded.endDate,
         lastTransactionId = excluded.lastTransactionId,
         updatedAt = excluded.updatedAt`,
    ).run({
      id: newSub.id,
      userId: newSub.userId,
      planId: newSub.planId,
      planCode: newSub.planCode,
      status: newSub.status,
      startDate: newSub.startDate,
      endDate: newSub.endDate,
      lastTransactionId: newSub.lastTransactionId,
      createdAt: newSub.createdAt,
      updatedAt: newSub.updatedAt,
    });

    markActivated(saweriaTransactionId, userId);
    return newSub;
  });

  return run.immediate();
}

/**
 * Cancel the active subscription only when it came from this Saweria transaction.
 * Also removes the activation record so an admin can re-activate the same payment.
 */
export async function revokeSubscriptionForTransaction(
  userId: string,
  saweriaTransactionId: string,
): Promise<boolean> {
  const db = getPaymentDb();
  const run = db.transaction((): boolean => {
    const row = getRow(userId);
    db.prepare('DELETE FROM payment_activations WHERE transactionId = ?').run(saweriaTransactionId);
    if (!row) return false;
    if (row.lastTransactionId !== saweriaTransactionId || row.status !== 'active') return false;
    db.prepare(`UPDATE payment_subscriptions SET status = 'cancelled', updatedAt = ? WHERE userId = ?`).run(
      new Date().toISOString(),
      userId,
    );
    return true;
  });
  return run.immediate();
}

export async function getUserSubscriptionSummary(userId: string): Promise<UserSubscriptionSummary> {
  const sub = await getUserSubscription(userId);
  const plan =
    (await getPlanByCode(sub.planCode)) ?? (await getPlanByCode('free')) ?? {
      id: 'plan_free',
      code: 'free',
      name: 'Paket Gratis',
      price: 0,
      durationDays: 0,
      description: '',
      features: [],
      limits: {},
      isActive: true,
      updatedAt: new Date().toISOString(),
    };

  const now = Date.now();
  let timeExpired = false;
  let daysRemaining = 999; // free / lifetime
  if (sub.endDate) {
    const endMs = new Date(sub.endDate).getTime();
    if (endMs < now) {
      timeExpired = true;
      daysRemaining = 0;
    } else {
      daysRemaining = Math.max(0, Math.ceil((endMs - now) / (1000 * 60 * 60 * 24)));
    }
  }

  // Cancelled or time-expired subscriptions fall back to the free plan.
  const isExpired = timeExpired || sub.status === 'cancelled';
  if (isExpired) daysRemaining = 0;
  const effectiveCode = isExpired ? 'free' : sub.planCode;
  const effectivePlan = isExpired ? ((await getPlanByCode('free')) ?? plan) : plan;

  return {
    subscription: sub,
    plan: effectivePlan,
    isPro: effectiveCode === 'pro',
    isBasic: effectiveCode === 'basic',
    isFree: effectiveCode === 'free',
    isExpired,
    daysRemaining: effectiveCode === 'free' && !isExpired ? 999 : daysRemaining,
    limits: effectivePlan.limits,
  };
}
