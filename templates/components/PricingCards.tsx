'use client';

import React, { useState } from 'react';
import { QrisModal } from './QrisModal';
import type { Plan, Transaction, UserSubscriptionSummary } from '@/lib/payment/types';

/**
 * Minimal plan grid + checkout starter. ADAPT the markup to the project's design.
 * Prices shown are informational; the server always recalculates the real charge.
 */
type TrxWithQr = Transaction & { qrDataUrl?: string };

interface PricingCardsProps {
  plans: Plan[];
  currentSubscription?: UserSubscriptionSummary | null;
  onSubscriptionUpdated?: () => void;
}

const rupiah = (n: number) => `Rp ${n.toLocaleString('id-ID')}`;

export function PricingCards({ plans, currentSubscription, onSubscriptionUpdated }: PricingCardsProps) {
  const [loadingCode, setLoadingCode] = useState<string | null>(null);
  const [activeTrx, setActiveTrx] = useState<TrxWithQr | null>(null);
  const [error, setError] = useState<string | null>(null);

  const currentCode = currentSubscription?.plan.code || 'free';
  const isExpired = currentSubscription?.isExpired || false;
  const basicPrice = plans.find((p) => p.code === 'basic')?.price ?? 0;

  const startCheckout = async (plan: Plan) => {
    if (plan.code === 'free') return;
    setError(null);
    setLoadingCode(plan.code);
    try {
      const res = await fetch('/api/payment/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planCode: plan.code }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success || !data?.transaction) {
        throw new Error(data?.message || 'Gagal memulai transaksi QRIS');
      }
      setActiveTrx(data.transaction as TrxWithQr);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Terjadi kesalahan saat memproses pembayaran');
    } finally {
      setLoadingCode(null);
    }
  };

  return (
    <div className="w-full space-y-5">
      {error && (
        <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {plans.map((plan) => {
          const isCurrent = currentCode === plan.code && !isExpired;
          const isUpgrade = plan.code === 'pro' && currentCode === 'basic' && !isExpired;
          const price = isUpgrade ? Math.max(0, plan.price - basicPrice) : plan.price;
          const canBuy = plan.code !== 'free' && plan.isActive;

          return (
            <div key={plan.id} className="flex h-full flex-col rounded-2xl border p-5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-base font-bold">{plan.name}</h3>
                {plan.badge ? (
                  <span className="rounded-full border px-2 py-0.5 text-[11px] font-semibold">
                    {isUpgrade ? 'Opsi Upgrade' : plan.badge}
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-xs opacity-70">
                {plan.durationDays > 0 ? `${plan.durationDays} hari akses` : 'Akses gratis'}
              </p>
              <div className="mt-4 flex flex-wrap items-baseline gap-2">
                <span className="text-2xl font-extrabold">{rupiah(price)}</span>
                {!plan.code.startsWith('free') && plan.price > 0 ? (
                  <span className="text-xs opacity-60">/ {plan.durationDays} hari</span>
                ) : null}
                {isUpgrade ? (
                  <span className="text-xs line-through opacity-50">{rupiah(plan.price)}</span>
                ) : null}
              </div>
              <p className="mt-2 text-sm opacity-70">{plan.description}</p>

              <ul className="mt-3 flex-1 space-y-1 text-sm">
                {plan.features.map((feature) => (
                  <li key={feature}>• {feature}</li>
                ))}
              </ul>

              <button
                type="button"
                disabled={!canBuy || isCurrent || loadingCode === plan.code}
                onClick={() => void startCheckout(plan)}
                className="mt-4 w-full rounded-lg border-2 px-4 py-2 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isCurrent
                  ? 'Paket Aktif'
                  : !canBuy
                    ? 'Gratis'
                    : loadingCode === plan.code
                      ? 'Membuat QRIS...'
                      : isUpgrade
                        ? 'Upgrade Sekarang'
                        : 'Pilih Paket'}
              </button>
            </div>
          );
        })}
      </div>

      {activeTrx && (
        <QrisModal
          open={Boolean(activeTrx)}
          transaction={activeTrx}
          onClose={() => setActiveTrx(null)}
          onPaid={() => onSubscriptionUpdated?.()}
        />
      )}
    </div>
  );
}
