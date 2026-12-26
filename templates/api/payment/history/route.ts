import { NextRequest, NextResponse } from 'next/server';
import { getPaymentSession } from '@/lib/payment/auth';
import { getUserTransactions } from '@/lib/payment/transaction-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const session = await getPaymentSession(request);
    if (!session) {
      return NextResponse.json({ success: false, message: 'Harap login terlebih dahulu' }, { status: 401 });
    }

    const transactions = await getUserTransactions(session.userId);
    const now = Date.now();

    // Display-only: a pending order past expiresAt shows as expired, but the DB row
    // stays pending during the grace window so reconciliation can still confirm it.
    const normalized = transactions.map((t) => {
      if (t.status !== 'pending') return t;
      const exp = new Date(t.expiresAt).getTime();
      if (Number.isFinite(exp) && exp <= now) return { ...t, status: 'expired' as const };
      return t;
    });

    return NextResponse.json({ success: true, transactions: normalized });
  } catch (error) {
    console.error('[PaymentAPI] GET /api/payment/history error:', error);
    return NextResponse.json({ success: false, message: 'Gagal mengambil riwayat pembayaran' }, { status: 500 });
  }
}
