import { NextRequest, NextResponse } from 'next/server';
import { getPaymentSession } from '@/lib/payment/auth';
import { getPlans, updatePlan } from '@/lib/payment/plan-store';
import { getTransactionById, getTransactions, updateTransaction } from '@/lib/payment/transaction-store';
import { activateSubscription, revokeSubscriptionForTransaction } from '@/lib/payment/subscription-store';
import type { Plan, TransactionStatus } from '@/lib/payment/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_STATUS: TransactionStatus[] = ['pending', 'paid', 'failed', 'cancelled', 'expired'];

/** GET /api/payment/admin — all transactions + all plans. */
export async function GET(request: NextRequest) {
  try {
    const session = await getPaymentSession(request);
    if (!session) return NextResponse.json({ success: false, message: 'Harap login terlebih dahulu' }, { status: 401 });
    if (!session.isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak' }, { status: 403 });

    const limitParam = Number(new URL(request.url).searchParams.get('limit') ?? 200);
    const limit = Number.isFinite(limitParam) ? limitParam : 200;
    const [transactions, plans] = await Promise.all([getTransactions(limit), getPlans()]);
    return NextResponse.json({ success: true, transactions, plans });
  } catch (error) {
    console.error('[PaymentAPI] GET /api/payment/admin error:', error);
    return NextResponse.json({ success: false, message: 'Gagal memuat data admin' }, { status: 500 });
  }
}

/** PUT /api/payment/admin — { planId, updates } update a plan. */
export async function PUT(request: NextRequest) {
  try {
    const session = await getPaymentSession(request);
    if (!session) return NextResponse.json({ success: false, message: 'Harap login terlebih dahulu' }, { status: 401 });
    if (!session.isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak' }, { status: 403 });

    let body: { planId?: unknown; updates?: unknown };
    try {
      body = (await request.json()) as { planId?: unknown; updates?: unknown };
    } catch {
      return NextResponse.json({ success: false, message: 'Body permintaan tidak valid' }, { status: 400 });
    }

    const planId = typeof body?.planId === 'string' ? body.planId.trim() : '';
    const updates =
      body?.updates && typeof body.updates === 'object' && !Array.isArray(body.updates)
        ? (body.updates as Partial<Plan>)
        : null;
    if (!planId || !updates) {
      return NextResponse.json({ success: false, message: 'planId dan updates wajib diisi' }, { status: 400 });
    }

    const plan = await updatePlan(planId, updates);
    return NextResponse.json({ success: true, message: `Paket ${plan.name} berhasil diperbarui`, plan });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Gagal memperbarui paket';
    console.error('[PaymentAPI] PUT /api/payment/admin error:', error);
    return NextResponse.json({ success: false, message }, { status: 400 });
  }
}

/** PATCH /api/payment/admin — { id, status } manual transaction status change. */
export async function PATCH(request: NextRequest) {
  try {
    const session = await getPaymentSession(request);
    if (!session) return NextResponse.json({ success: false, message: 'Harap login terlebih dahulu' }, { status: 401 });
    if (!session.isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak' }, { status: 403 });

    let body: { id?: unknown; status?: unknown };
    try {
      body = (await request.json()) as { id?: unknown; status?: unknown };
    } catch {
      return NextResponse.json({ success: false, message: 'Body permintaan tidak valid' }, { status: 400 });
    }

    const id = typeof body?.id === 'string' ? body.id.trim() : '';
    const status = typeof body?.status === 'string' ? (body.status.trim().toLowerCase() as TransactionStatus) : null;
    if (!id || !status || !ALLOWED_STATUS.includes(status)) {
      return NextResponse.json({ success: false, message: 'id dan status yang valid wajib diisi' }, { status: 400 });
    }

    const trx = await getTransactionById(id);
    if (!trx) {
      return NextResponse.json({ success: false, message: 'Transaksi tidak ditemukan' }, { status: 404 });
    }

    const nowIso = new Date().toISOString();
    if (status === 'paid') {
      // Same idempotent activation path as Saweria verification.
      await activateSubscription(trx.userId, trx.planCode, trx.transactionId);
      await updateTransaction(trx.id, {
        status: 'paid',
        paidAt: trx.paidAt ?? nowIso,
        activatedAt: trx.activatedAt ?? nowIso,
      });
    } else {
      await updateTransaction(trx.id, { status });
      if (status === 'failed' || status === 'cancelled' || status === 'expired') {
        await revokeSubscriptionForTransaction(trx.userId, trx.transactionId);
      }
    }

    console.info(
      `[PaymentAPI] admin ${session.userId} changed transaction ${trx.id} status: ${trx.status} -> ${status}`,
    );
    return NextResponse.json({ success: true, previous: trx.status, status });
  } catch (error) {
    console.error('[PaymentAPI] PATCH /api/payment/admin error:', error);
    return NextResponse.json({ success: false, message: 'Gagal mengubah status transaksi' }, { status: 500 });
  }
}
