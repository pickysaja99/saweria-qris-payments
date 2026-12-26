import axios from 'axios';
import { getPlanByCode } from './plan-store';
import {
  getLatestPendingTransaction,
  getPendingForReconcile,
  getTransactionById,
  isAmountTakenByPending,
  saveTransaction,
  updateTransaction,
} from './transaction-store';
import { activateSubscription, getUserSubscriptionSummary } from './subscription-store';
import type { PlanCode, Transaction } from './types';

/**
 * Server-only payment service. Never import this from a client component.
 * The vendored core `payment.js` must sit at <project root>/payment.js and stay untouched.
 * ADAPT the relative path below if this file lives elsewhere.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const paymentCore = require('../../../payment.js') as {
  createPayment(
    username: string,
    amount: number,
    email: string,
  ): Promise<{ qrString: string; transactionId: string; qrImagePath: string; finalAmount: number }>;
  checkPaymentStatus(transactionId: string): Promise<boolean>;
  cleanupQRImage(qrImagePath: string): void;
};

const UNIQUE_MIN = 100;
const UNIQUE_MAX = 999;
const MIN_AMOUNT = 1000;

const SAWERIA_BACKEND = 'https://backend.saweria.co';
const STATUS_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Origin: 'https://saweria.co',
  Referer: 'https://saweria.co/',
};

function envMinutes(name: string, fallback: number, min: number, max: number): number {
  const n = Number(process.env[name]);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function expiryMs(): number {
  return envMinutes('PAYMENT_EXPIRY_MINUTES', 15, 1, 120) * 60 * 1000;
}

function graceMs(): number {
  return envMinutes('PAYMENT_GRACE_MINUTES', 30, 0, 24 * 60) * 60 * 1000;
}

function lookbackMs(): number {
  return envMinutes('PAYMENT_LOOKBACK_HOURS', 24, 1, 24 * 30) * 60 * 60 * 1000;
}

export function isMockMode(): boolean {
  return process.env.SAWERIA_MOCK === 'true';
}

function saweriaUsername(): string {
  return String(process.env.SAWERIA_USERNAME || '')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();
}

export interface CreateOrderParams {
  userId: string;
  userName: string;
  userEmail: string;
  planCode: PlanCode;
}

export interface CreateOrderResult {
  success: boolean;
  transaction?: Transaction;
  message?: string;
  alreadyPending?: boolean;
}

export interface PaymentStatusResult {
  success: boolean;
  status: 'pending' | 'paid' | 'expired' | 'failed';
  isPaid: boolean;
  transaction: Transaction | null;
  message?: string;
}

export interface ReconcileResult {
  checked: number;
  paid: number;
  expired: number;
  pending: number;
  errors: number;
}

function randomUniqueSuffix(): number {
  return Math.floor(Math.random() * (UNIQUE_MAX - UNIQUE_MIN + 1)) + UNIQUE_MIN;
}

/** Choose a 3-digit suffix whose final amount is not used by another active pending order. */
async function pickUniqueSuffix(basePrice: number): Promise<number> {
  for (let i = 0; i < 40; i += 1) {
    const candidate = randomUniqueSuffix();
    const taken = await isAmountTakenByPending(basePrice + candidate);
    if (!taken) return candidate;
  }
  return randomUniqueSuffix();
}

/** Simulated EMVCo payload for mock mode (never sent to Saweria). */
function generateMockQRIS(amount: number, trxId: string): string {
  const amountStr = String(amount);
  const len = String(amountStr.length).padStart(2, '0');
  return (
    `00020101021226680014ID.CO.QRIS.WWW01189360091400002234020215ID10200213123450303UMI` +
    `51440014ID.CO.QRIS.WWW0215ID10200213123450303UMI520458125303360540${len}${amountStr}` +
    `5802ID5912MahirBelajar6008Semarang61055012362300726${trxId}` +
    `6304${Math.random().toString(16).slice(2, 6).toUpperCase()}`
  );
}

function cleanupQr(filePath?: string): void {
  if (!filePath) return;
  try {
    paymentCore.cleanupQRImage(filePath);
  } catch {
    // ignore cleanup errors
  }
}

/**
 * Strict Saweria status check against the same public endpoint the vendor uses.
 * Unlike the vendor helper (which returns false on any error), this throws on
 * network/response errors so callers never mark an order expired just because
 * Saweria was unreachable. Paid === qr_string is empty.
 */
async function checkSaweriaPaid(saweriaTransactionId: string): Promise<boolean> {
  const res = await axios.get(
    `${SAWERIA_BACKEND}/donations/qris/${encodeURIComponent(saweriaTransactionId)}`,
    { headers: STATUS_HEADERS, timeout: 15000 },
  );
  const data = res?.data?.data;
  if (!data || typeof data.qr_string !== 'string') {
    throw new Error('Unexpected Saweria status response');
  }
  return data.qr_string === '';
}

/**
 * Create a subscription order. The price always comes from the plan catalog.
 * - Reuses an active pending order for the same user, plan and base amount.
 * - Keeps the exact confirmed Saweria amount (base + Saweria's 3-digit suffix).
 */
export async function createSubscriptionOrder(params: CreateOrderParams): Promise<CreateOrderResult> {
  const { userId, userName, userEmail, planCode } = params;
  const username = saweriaUsername();
  const mock = isMockMode();

  if (!mock && !/^[a-z0-9_-]{3,30}$/.test(username)) {
    return {
      success: false,
      message: 'SAWERIA_USERNAME belum dikonfigurasi dengan benar di server.',
    };
  }

  const plan = await getPlanByCode(planCode);
  if (!plan || !plan.isActive) {
    return { success: false, message: 'Paket langganan tidak valid atau tidak aktif' };
  }
  if (plan.price <= 0) {
    return { success: false, message: 'Paket gratis tidak memerlukan pembayaran' };
  }
  if (plan.durationDays <= 0) {
    return { success: false, message: 'Paket berbayar harus memiliki durasi' };
  }

  // Optional upgrade proration: active basic → pro pays the difference.
  const summary = await getUserSubscriptionSummary(userId);
  const isUpgradingFromBasic = planCode === 'pro' && summary.isBasic && !summary.isExpired;
  let basePrice = plan.price;
  let upgradeSavings = 0;
  if (isUpgradingFromBasic) {
    const basic = await getPlanByCode('basic');
    const basicPrice = basic?.price ?? 0;
    basePrice = Math.max(0, plan.price - basicPrice);
    upgradeSavings = basicPrice;
  }
  if (basePrice < MIN_AMOUNT) {
    return { success: false, message: 'Nominal pembayaran di bawah minimum Rp 1.000' };
  }

  const existingPending = await getLatestPendingTransaction(userId, planCode, basePrice);
  if (existingPending) {
    return {
      success: true,
      transaction: existingPending,
      alreadyPending: true,
      message: 'Transaksi sebelumnya masih aktif. Silakan selesaikan pembayaran.',
    };
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + expiryMs()).toISOString();
  const internalTrxId = `trx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  let transactionId = '';
  let finalAmount = basePrice;
  let qrString = '';
  let qrImagePath = '';
  let suffix = 0;

  if (mock) {
    suffix = await pickUniqueSuffix(basePrice);
    transactionId = `mock_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    finalAmount = basePrice + suffix;
    qrString = generateMockQRIS(finalAmount, transactionId);
  } else {
    try {
      const first = await paymentCore.createPayment(
        username,
        basePrice,
        userEmail || 'buyer@example.com',
      );
      let confirmed = Math.trunc(Number(first.finalAmount) || basePrice);
      let chosen = first;

      if (!Number.isFinite(confirmed) || confirmed < basePrice) {
        cleanupQr(first.qrImagePath);
        return { success: false, message: 'Nominal dari Saweria tidak valid' };
      }

      let diff = confirmed - basePrice;
      if (diff < UNIQUE_MIN || diff > UNIQUE_MAX) {
        // Saweria gave no 3-digit suffix: retry once with our own unique amount.
        const ownSuffix = await pickUniqueSuffix(basePrice);
        let retry: typeof first;
        try {
          retry = await paymentCore.createPayment(
            username,
            basePrice + ownSuffix,
            userEmail || 'buyer@example.com',
          );
        } catch (retryErr) {
          cleanupQr(first.qrImagePath);
          throw retryErr;
        }
        const confirmedRetry = Math.trunc(Number(retry.finalAmount) || basePrice + ownSuffix);
        if (!Number.isFinite(confirmedRetry) || confirmedRetry < basePrice) {
          cleanupQr(first.qrImagePath);
          cleanupQr(retry.qrImagePath);
          return { success: false, message: 'Nominal dari Saweria tidak valid' };
        }
        if (first.qrImagePath && first.qrImagePath !== retry.qrImagePath) {
          cleanupQr(first.qrImagePath);
        }
        chosen = retry;
        confirmed = confirmedRetry;
        diff = confirmed - basePrice;
      }

      if (!chosen.transactionId || !chosen.qrString) {
        cleanupQr(chosen.qrImagePath);
        return { success: false, message: 'Gagal mendapatkan QRIS dari Saweria' };
      }

      transactionId = chosen.transactionId;
      qrString = chosen.qrString;
      qrImagePath = chosen.qrImagePath || '';
      finalAmount = confirmed;
      suffix = diff;
    } catch (saweriaErr: unknown) {
      const errMsg = saweriaErr instanceof Error ? saweriaErr.message : String(saweriaErr);
      console.error(`[SaweriaService] Gagal membuat tagihan Saweria: ${errMsg}`);

      if (
        errMsg.includes('Akun Saweria tidak ditemukan') ||
        errMsg.includes('User ID tidak dapat diekstrak')
      ) {
        return {
          success: false,
          message:
            `Akun Saweria "${username}" belum aktif di saweria.co. ` +
            'Login ke saweria.co lalu lengkapi rekening/e-wallet pencairan di menu Pengaturan/Cashout.',
        };
      }
      return { success: false, message: 'Gagal membuat tagihan QRIS. Coba lagi beberapa saat.' };
    }
  }

  const transaction: Transaction = {
    id: internalTrxId,
    transactionId,
    userId,
    userName,
    userEmail,
    planId: plan.id,
    planCode: plan.code,
    planName: isUpgradingFromBasic ? 'Upgrade ke Paket Pro' : plan.name,
    originalAmount: basePrice,
    finalAmount,
    qrString,
    qrImagePath: qrImagePath || undefined,
    status: 'pending',
    createdAt: now.toISOString(),
    expiresAt,
    metadata: {
      uniqueSuffix: suffix,
      ...(isUpgradingFromBasic
        ? { isUpgrade: true, upgradeFrom: 'basic', upgradeSavings }
        : {}),
    },
  };

  await saveTransaction(transaction);
  return { success: true, transaction, message: 'Kode QRIS berhasil dibuat' };
}

/**
 * Verify a transaction with Saweria and sync status.
 * - Always asks Saweria first (even after expiresAt, during grace).
 * - Paid → idempotent activation + mark paid + remove QR file.
 * - Not paid and past expiresAt + grace (with a valid Saweria answer) → expired.
 * - Saweria unreachable → stays pending, never expired.
 */
export async function verifyAndSyncPaymentStatus(
  transactionIdentifier: string,
  options?: { simulatePaid?: boolean },
): Promise<PaymentStatusResult> {
  const trx = await getTransactionById(transactionIdentifier);
  if (!trx) {
    return {
      success: false,
      status: 'failed',
      isPaid: false,
      transaction: null,
      message: 'Transaksi tidak ditemukan',
    };
  }

  if (trx.status === 'paid') {
    return {
      success: true,
      status: 'paid',
      isPaid: true,
      transaction: trx,
      message: 'Pembayaran sudah terverifikasi',
    };
  }

  const isMockId =
    trx.transactionId.startsWith('mock_') ||
    trx.transactionId.startsWith('saweria_') ||
    trx.id.startsWith('mock_');

  let isPaid = false;
  let checkFailed = false;

  if (options?.simulatePaid) {
    isPaid = true;
  } else if (!isMockId && trx.transactionId) {
    try {
      isPaid = await checkSaweriaPaid(trx.transactionId);
    } catch (err) {
      checkFailed = true;
      console.error(
        `[SaweriaService] Gagal cek status ${trx.transactionId}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  if (isPaid) {
    const paidAt = new Date().toISOString();
    await activateSubscription(trx.userId, trx.planCode, trx.transactionId);
    const updated = await updateTransaction(trx.id, {
      status: 'paid',
      paidAt,
      activatedAt: paidAt,
    });
    cleanupQr(trx.qrImagePath);
    return {
      success: true,
      status: 'paid',
      isPaid: true,
      transaction: updated || trx,
      message: 'Pembayaran berhasil diverifikasi. Paket langganan Anda aktif.',
    };
  }

  if (!checkFailed) {
    const expMs = new Date(trx.expiresAt).getTime();
    if (Number.isFinite(expMs) && Date.now() > expMs + graceMs()) {
      await updateTransaction(trx.id, { status: 'expired' });
      cleanupQr(trx.qrImagePath);
      return {
        success: true,
        status: 'expired',
        isPaid: false,
        transaction: { ...trx, status: 'expired' },
        message: 'Batas waktu pembayaran QRIS telah berakhir',
      };
    }
  }

  return {
    success: true,
    status: 'pending',
    isPaid: false,
    transaction: trx,
    message: checkFailed
      ? 'Status pembayaran belum dapat diperiksa. Coba lagi beberapa saat.'
      : 'Menunggu pembayaran via aplikasi QRIS Anda...',
  };
}

/**
 * Background reconciliation: call from a protected endpoint every ~5 minutes.
 * Pending orders older than the lookback window expire without network calls.
 */
export async function reconcilePendingPayments(options?: { limit?: number }): Promise<ReconcileResult> {
  const limit = Math.min(100, Math.max(1, Math.round(options?.limit ?? 25)));
  const candidates = await getPendingForReconcile(limit);
  const result: ReconcileResult = {
    checked: candidates.length,
    paid: 0,
    expired: 0,
    pending: 0,
    errors: 0,
  };
  const now = Date.now();
  const lookback = lookbackMs();

  for (const trx of candidates) {
    const createdMs = new Date(trx.createdAt).getTime();
    if (Number.isFinite(createdMs) && now - createdMs > lookback) {
      await updateTransaction(trx.id, { status: 'expired' });
      cleanupQr(trx.qrImagePath);
      result.expired += 1;
      continue;
    }

    const isMockId =
      trx.transactionId.startsWith('mock_') ||
      trx.transactionId.startsWith('saweria_') ||
      trx.id.startsWith('mock_');
    if (isMockId) {
      result.pending += 1;
      continue;
    }

    try {
      const status = await verifyAndSyncPaymentStatus(trx.id);
      if (status.status === 'paid') result.paid += 1;
      else if (status.status === 'expired') result.expired += 1;
      else result.pending += 1;
    } catch (err) {
      result.errors += 1;
      console.error(
        `[SaweriaService] Reconcile error ${trx.id}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  return result;
}

/** Generate a base64 PNG data URL from a QRIS payload for direct rendering. */
export async function getQrDataUrl(qrString: string): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const QRCode = require('qrcode') as {
    toDataURL(text: string, opts: Record<string, unknown>): Promise<string>;
  };
  return QRCode.toDataURL(qrString, {
    errorCorrectionLevel: 'H',
    margin: 2,
    width: 320,
    color: { dark: '#0B132B', light: '#FFFFFF' },
  });
}
