import { NextResponse } from 'next/server';
import { getActivePlans } from '@/lib/payment/plan-store';

export const runtime = 'nodejs';
// Prices can change at any time from admin: never cache.
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  try {
    const plans = await getActivePlans();
    return NextResponse.json(
      { success: true, plans },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } },
    );
  } catch (error) {
    console.error('[PaymentAPI] GET /api/payment/plans error:', error);
    return NextResponse.json({ success: false, message: 'Gagal mengambil daftar paket' }, { status: 500 });
  }
}
