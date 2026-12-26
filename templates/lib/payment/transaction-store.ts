import { getPaymentDb } from './db';
import type { Transaction, TransactionStatus } from './types';

/**
 * Transaction persistence — SQLite is the source of truth.
 * ADAPT: swap the SQL calls for the project's DB client if different.
 */

function rowToTransaction(r: Record<string, unknown>): Transaction {
  let metadata: Record<string, unknown> | undefined;
  if (r.metadata) {
    try {
      const parsed = JSON.parse(String(r.metadata));
      metadata = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined;
    } catch {
      metadata = undefined;
    }
  }
  return {
    id: String(r.id),
    transactionId: String(r.transactionId ?? ''),
    userId: String(r.userId ?? ''),
    userName: String(r.userName ?? ''),
    userEmail: String(r.userEmail ?? ''),
    planId: String(r.planId ?? ''),
    planCode: String(r.planCode ?? ''),
    planName: String(r.planName ?? ''),
    originalAmount: Number(r.originalAmount ?? 0),
    finalAmount: Number(r.finalAmount ?? 0),
    qrString: String(r.qrString ?? ''),
    qrImagePath: r.qrImagePath ? String(r.qrImagePath) : undefined,
    status: String(r.status ?? 'pending') as TransactionStatus,
    createdAt: String(r.createdAt ?? ''),
    expiresAt: String(r.expiresAt ?? ''),
    paidAt: r.paidAt ? String(r.paidAt) : undefined,
    activatedAt: r.activatedAt ? String(r.activatedAt) : undefined,
    failureReason: r.failureReason ? String(r.failureReason) : undefined,
    metadata,
  };
}

function toParams(t: Transaction): Record<string, unknown> {
  return {
    id: t.id,
    transactionId: t.transactionId ?? '',
    userId: t.userId,
    userName: t.userName ?? '',
    userEmail: t.userEmail ?? '',
    planId: t.planId,
    planCode: t.planCode,
    planName: t.planName,
    originalAmount: t.originalAmount,
    finalAmount: t.finalAmount,
    qrString: t.qrString ?? '',
    qrImagePath: t.qrImagePath ?? null,
    status: t.status,
    createdAt: t.createdAt,
    expiresAt: t.expiresAt,
    paidAt: t.paidAt ?? null,
    activatedAt: t.activatedAt ?? null,
    failureReason: t.failureReason ?? null,
    metadata: t.metadata === undefined ? null : JSON.stringify(t.metadata),
  };
}

export async function saveTransaction(trx: Transaction): Promise<Transaction> {
  getPaymentDb()
    .prepare(
      `INSERT INTO payment_transactions (
         id, transactionId, userId, userName, userEmail, planId, planCode, planName,
         originalAmount, finalAmount, qrString, qrImagePath, status, createdAt, expiresAt,
         paidAt, activatedAt, failureReason, metadata
       ) VALUES (
         @id, @transactionId, @userId, @userName, @userEmail, @planId, @planCode, @planName,
         @originalAmount, @finalAmount, @qrString, @qrImagePath, @status, @createdAt, @expiresAt,
         @paidAt, @activatedAt, @failureReason, @metadata
       )
       ON CONFLICT(id) DO UPDATE SET
         transactionId = excluded.transactionId,
         userId = excluded.userId,
         userName = excluded.userName,
         userEmail = excluded.userEmail,
         planId = excluded.planId,
         planCode = excluded.planCode,
         planName = excluded.planName,
         originalAmount = excluded.originalAmount,
         finalAmount = excluded.finalAmount,
         qrString = excluded.qrString,
         qrImagePath = excluded.qrImagePath,
         status = excluded.status,
         expiresAt = excluded.expiresAt,
         paidAt = excluded.paidAt,
         activatedAt = excluded.activatedAt,
         failureReason = excluded.failureReason,
         metadata = excluded.metadata`,
    )
    .run(toParams(trx));
  return trx;
}

export async function getTransactionById(id: string): Promise<Transaction | null> {
  if (!id) return null;
  const row = getPaymentDb()
    .prepare('SELECT * FROM payment_transactions WHERE id = ? OR transactionId = ? LIMIT 1')
    .get(id, id) as Record<string, unknown> | undefined;
  return row ? rowToTransaction(row) : null;
}

export async function getTransactionBySaweriaId(saweriaId: string): Promise<Transaction | null> {
  if (!saweriaId) return null;
  const row = getPaymentDb()
    .prepare('SELECT * FROM payment_transactions WHERE transactionId = ? LIMIT 1')
    .get(saweriaId) as Record<string, unknown> | undefined;
  return row ? rowToTransaction(row) : null;
}

export async function getUserTransactions(userId: string): Promise<Transaction[]> {
  const rows = getPaymentDb()
    .prepare('SELECT * FROM payment_transactions WHERE userId = ? ORDER BY createdAt DESC')
    .all(userId) as Record<string, unknown>[];
  return rows.map(rowToTransaction);
}

export async function getTransactions(limit = 200): Promise<Transaction[]> {
  const safeLimit = Math.min(1000, Math.max(1, Math.round(limit)));
  const rows = getPaymentDb()
    .prepare('SELECT * FROM payment_transactions ORDER BY createdAt DESC LIMIT ?')
    .all(safeLimit) as Record<string, unknown>[];
  return rows.map(rowToTransaction);
}

/** Active pending transaction for this user/plan/base amount (not yet expired by time). */
export async function getLatestPendingTransaction(
  userId: string,
  planCode?: string,
  originalAmount?: number,
): Promise<Transaction | null> {
  const list = await getUserTransactions(userId);
  const now = Date.now();
  const pending = list.find((t) => {
    if (t.status !== 'pending') return false;
    if (planCode && t.planCode !== planCode) return false;
    if (originalAmount !== undefined && t.originalAmount !== originalAmount) return false;
    const exp = new Date(t.expiresAt).getTime();
    return Number.isFinite(exp) && exp > now;
  });
  return pending || null;
}

export async function updateTransaction(
  id: string,
  updates: Partial<Transaction>,
): Promise<Transaction | null> {
  const existing = await getTransactionById(id);
  if (!existing) return null;
  const merged: Transaction = {
    ...existing,
    ...updates,
    id: existing.id, // primary key never changes
    transactionId: updates.transactionId ?? existing.transactionId,
  };
  await saveTransaction(merged);
  return merged;
}

/** True when another active pending transaction already uses this final amount. */
export async function isAmountTakenByPending(
  finalAmount: number,
  excludeTransactionId?: string,
): Promise<boolean> {
  const now = new Date().toISOString();
  const row = getPaymentDb()
    .prepare(
      `SELECT COUNT(*) AS c FROM payment_transactions
       WHERE finalAmount = ? AND status = 'pending' AND expiresAt > ?
         AND (? IS NULL OR transactionId != ?)`,
    )
    .get(finalAmount, now, excludeTransactionId ?? null, excludeTransactionId ?? null) as { c: number };
  return row.c > 0;
}

/** Newest-first pending orders for the reconcile job. */
export async function getPendingForReconcile(limit = 25): Promise<Transaction[]> {
  const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
  const rows = getPaymentDb()
    .prepare(`SELECT * FROM payment_transactions WHERE status = 'pending' ORDER BY createdAt DESC LIMIT ?`)
    .all(safeLimit) as Record<string, unknown>[];
  return rows.map(rowToTransaction);
}
