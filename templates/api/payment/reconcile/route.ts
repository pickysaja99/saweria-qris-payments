import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { reconcilePendingPayments } from '@/lib/payment/saweria-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let running = false;

function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * POST /api/payment/reconcile — call from cron every ~5 minutes with header
 * x-reconcile-secret. Optional ?limit=25 (1..100).
 */
export async function POST(request: NextRequest) {
  const expected = process.env.PAYMENT_RECONCILE_SECRET || '';
  if (!expected) {
    return NextResponse.json(
      { success: false, message: 'Reconcile belum dikonfigurasi (PAYMENT_RECONCILE_SECRET kosong)' },
      { status: 503 },
    );
  }

  const provided = request.headers.get('x-reconcile-secret') || '';
  if (!provided || !secretMatches(provided, expected)) {
    return NextResponse.json({ success: false, message: 'Akses ditolak' }, { status: 401 });
  }

  if (running) {
    return NextResponse.json(
      { success: false, message: 'Reconcile lain sedang berjalan', skipped: true },
      { status: 429 },
    );
  }

  const limitParam = Number(new URL(request.url).searchParams.get('limit') ?? 25);
  const limit = Number.isFinite(limitParam) ? Math.min(100, Math.max(1, Math.trunc(limitParam))) : 25;

  running = true;
  try {
    const result = await reconcilePendingPayments({ limit });
    console.info('[PaymentAPI] reconcile:', JSON.stringify(result));
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('[PaymentAPI] POST /api/payment/reconcile error:', error);
    return NextResponse.json({ success: false, message: 'Reconcile gagal' }, { status: 500 });
  } finally {
    running = false;
  }
}
