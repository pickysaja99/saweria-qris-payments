import { NextRequest, NextResponse } from 'next/server';
import { getPaymentSession } from '@/lib/payment/auth';
import { getUserSubscriptionSummary } from '@/lib/payment/subscription-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const session = await getPaymentSession(request);
    if (!session) {
      return NextResponse.json({ success: false, message: 'Harap login terlebih dahulu' }, { status: 401 });
    }

    const summary = await getUserSubscriptionSummary(session.userId);
    return NextResponse.json({ success: true, summary });
  } catch (error) {
    console.error('[PaymentAPI] GET /api/payment/subscription error:', error);
    return NextResponse.json({ success: false, message: 'Gagal mengambil status langganan' }, { status: 500 });
  }
}
