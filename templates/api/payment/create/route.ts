import { NextRequest, NextResponse } from 'next/server';
import { getPaymentSession } from '@/lib/payment/auth';
import { checkRateLimit } from '@/lib/payment/rate-limit';
import { getPlanByCode } from '@/lib/payment/plan-store';
import { createSubscriptionOrder, getQrDataUrl } from '@/lib/payment/saweria-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const session = await getPaymentSession(request);
    if (!session) {
      return NextResponse.json({ success: false, message: 'Harap login terlebih dahulu' }, { status: 401 });
    }

    if (!checkRateLimit(`create:${session.userId}`, 8, 10 * 60 * 1000)) {
      return NextResponse.json(
        { success: false, message: 'Terlalu banyak permintaan. Coba lagi beberapa menit lagi.' },
        { status: 429 },
      );
    }

    let body: { planCode?: unknown };
    try {
      body = (await request.json()) as { planCode?: unknown };
    } catch {
      return NextResponse.json({ success: false, message: 'Body permintaan tidak valid' }, { status: 400 });
    }

    const rawCode = typeof body?.planCode === 'string' ? body.planCode.trim().toLowerCase() : '';
    if (!rawCode || rawCode.length > 50) {
      return NextResponse.json({ success: false, message: 'Kode paket tidak valid.' }, { status: 400 });
    }

    // Price and availability come from the server catalog, never from the client.
    const plan = await getPlanByCode(rawCode);
    if (!plan) {
      return NextResponse.json({ success: false, message: 'Kode paket tidak valid.' }, { status: 400 });
    }
    if (!plan.isActive) {
      return NextResponse.json(
        { success: false, message: 'Paket ini sedang tidak tersedia untuk pembelian.' },
        { status: 400 },
      );
    }
    if (plan.price <= 0) {
      return NextResponse.json(
        { success: false, message: 'Paket gratis tidak memerlukan pembayaran.' },
        { status: 400 },
      );
    }

    const result = await createSubscriptionOrder({
      userId: session.userId,
      userName: session.name || session.userId,
      userEmail: session.email || '',
      planCode: plan.code,
    });

    if (!result.success || !result.transaction) {
      return NextResponse.json(
        { success: false, message: result.message || 'Gagal membuat tagihan QRIS' },
        { status: 400 },
      );
    }

    let qrDataUrl = '';
    try {
      if (result.transaction.qrString) {
        qrDataUrl = await getQrDataUrl(result.transaction.qrString);
      }
    } catch (qrErr) {
      console.warn('[PaymentAPI] Gagal generate qrDataUrl:', qrErr);
    }

    return NextResponse.json({
      success: true,
      message: result.message,
      alreadyPending: Boolean(result.alreadyPending),
      transaction: { ...result.transaction, qrDataUrl },
    });
  } catch (error) {
    console.error('[PaymentAPI] POST /api/payment/create error:', error);
    return NextResponse.json(
      { success: false, message: 'Terjadi kesalahan saat memproses pembayaran' },
      { status: 500 },
    );
  }
}
