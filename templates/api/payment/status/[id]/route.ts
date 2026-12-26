import { NextRequest, NextResponse } from 'next/server';
import { getPaymentSession } from '@/lib/payment/auth';
import { checkRateLimit } from '@/lib/payment/rate-limit';
import { getTransactionById } from '@/lib/payment/transaction-store';
import { getUserSubscriptionSummary } from '@/lib/payment/subscription-store';
import { getQrDataUrl, verifyAndSyncPaymentStatus } from '@/lib/payment/saweria-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getPaymentSession(request);
    if (!session) {
      return NextResponse.json({ success: false, message: 'Harap login terlebih dahulu' }, { status: 401 });
    }

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ success: false, message: 'ID transaksi wajib disertakan' }, { status: 400 });
    }

    if (!checkRateLimit(`status:${session.userId}`, 30, 60_000)) {
      return NextResponse.json(
        { success: false, message: 'Terlalu banyak pengecekan status. Tunggu sebentar.' },
        { status: 429 },
      );
    }

    const trx = await getTransactionById(id);
    if (!trx) {
      return NextResponse.json({ success: false, message: 'Transaksi tidak ditemukan' }, { status: 404 });
    }

    if (trx.userId !== session.userId && !session.isAdmin) {
      return NextResponse.json({ success: false, message: 'Akses ditolak' }, { status: 403 });
    }

    const url = new URL(request.url);
    const isMockId =
      trx.transactionId.startsWith('mock_') ||
      trx.transactionId.startsWith('saweria_') ||
      trx.id.startsWith('mock_');
    // Simulation is for admins or non-production. Non-admins in production cannot
    // simulate, and a live (non-mock) order can never be simulated in production.
    const canSimulate = session.isAdmin || process.env.NODE_ENV !== 'production';
    const simulateSuccess =
      url.searchParams.get('simulate') === 'success' &&
      canSimulate &&
      (isMockId || process.env.NODE_ENV !== 'production' || session.isAdmin);

    const result = await verifyAndSyncPaymentStatus(trx.id, {
      simulatePaid: simulateSuccess,
    });

    let qrDataUrl = '';
    if (result.transaction && result.transaction.status === 'pending' && result.transaction.qrString) {
      try {
        qrDataUrl = await getQrDataUrl(result.transaction.qrString);
      } catch {
        // ignore QR render failure
      }
    }

    const summary = result.isPaid ? await getUserSubscriptionSummary(trx.userId) : null;

    return NextResponse.json({
      success: true,
      status: result.status,
      isPaid: result.isPaid,
      message: result.message,
      transaction: result.transaction ? { ...result.transaction, qrDataUrl } : null,
      subscriptionSummary: summary,
    });
  } catch (error) {
    console.error('[PaymentAPI] GET /api/payment/status/[id] error:', error);
    return NextResponse.json(
      { success: false, message: 'Gagal memeriksa status pembayaran' },
      { status: 500 },
    );
  }
}
