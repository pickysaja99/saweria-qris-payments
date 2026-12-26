'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Transaction } from '@/lib/payment/types';

/**
 * Self-contained QRIS checkout modal (React + Tailwind classes only).
 * ADAPT the class names to the project's styling if it does not use Tailwind.
 */
type TrxWithQr = Transaction & { qrDataUrl?: string };
type UiStatus = 'pending' | 'paid' | 'expired';

interface QrisModalProps {
  open: boolean;
  transaction: TrxWithQr;
  onClose: () => void;
  onPaid?: () => void;
}

function initialStatus(trx: Transaction): UiStatus {
  if (trx.status === 'paid') return 'paid';
  if (trx.status === 'expired' || trx.status === 'failed' || trx.status === 'cancelled') return 'expired';
  return 'pending';
}

export function QrisModal({ open, transaction, onClose, onPaid }: QrisModalProps) {
  const [trx, setTrx] = useState<TrxWithQr>(transaction);
  const [status, setStatus] = useState<UiStatus>(initialStatus(transaction));
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [message, setMessage] = useState('Menunggu pembayaran via QRIS...');
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);

  const pollingRef = useRef(false);
  const paidNotifiedRef = useRef(false);
  const hadTimeLeftRef = useRef(false);

  useEffect(() => {
    setTrx(transaction);
    setStatus(initialStatus(transaction));
    paidNotifiedRef.current = false;
    hadTimeLeftRef.current = false;
  }, [transaction]);

  // Countdown
  useEffect(() => {
    if (!open || status !== 'pending') return;
    const tick = () => {
      const exp = new Date(trx.expiresAt).getTime();
      const left = Number.isFinite(exp) ? Math.max(0, Math.floor((exp - Date.now()) / 1000)) : 0;
      setSecondsLeft(left);
      if (left > 0) hadTimeLeftRef.current = true;
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [open, status, trx.expiresAt]);

  const checkStatus = useCallback(async (): Promise<UiStatus | 'error'> => {
    if (pollingRef.current) return 'pending';
    pollingRef.current = true;
    setChecking(true);
    try {
      const res = await fetch(`/api/payment/status/${encodeURIComponent(trx.id)}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (data?.success && data.isPaid) {
        setStatus('paid');
        setMessage('Pembayaran terverifikasi! Paket Anda telah aktif.');
        if (data.transaction) setTrx((prev) => ({ ...prev, ...data.transaction }));
        if (!paidNotifiedRef.current) {
          paidNotifiedRef.current = true;
          onPaid?.();
        }
        return 'paid';
      }
      if (data?.status === 'expired') {
        setStatus('expired');
        setMessage(data.message || 'Waktu pembayaran telah habis.');
        return 'expired';
      }
      setMessage(data?.message || 'Menunggu pembayaran via QRIS...');
      return 'pending';
    } catch {
      setMessage('Koneksi terputus. Mencoba lagi...');
      return 'error';
    } finally {
      pollingRef.current = false;
      setChecking(false);
    }
  }, [trx.id, onPaid]);

  // Poll while open and pending
  useEffect(() => {
    if (!open || status !== 'pending') return;
    void checkStatus();
    const id = setInterval(() => {
      void checkStatus();
    }, 4500);
    return () => clearInterval(id);
  }, [open, status, checkStatus]);

  // Countdown hit zero: one final check before showing the expired screen.
  useEffect(() => {
    if (!open || status !== 'pending' || secondsLeft > 0 || !hadTimeLeftRef.current) return;
    hadTimeLeftRef.current = false;
    void checkStatus().then((result) => {
      if (result !== 'paid' && result !== 'expired') {
        setStatus('expired');
        setMessage(
          'Waktu QRIS habis. Jika Anda sudah membayar, sistem tetap memeriksa otomatis; Anda bisa cek status lagi.',
        );
      }
    });
  }, [open, status, secondsLeft, checkStatus]);

  if (!open) return null;

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;
  const timeLabel = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

  const copyAmount = async () => {
    try {
      await navigator.clipboard.writeText(String(trx.finalAmount));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/60" onClick={onClose} />

      <div className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
        <div className="flex items-center justify-between border-b px-5 py-4">
          <div>
            <h3 className="text-base font-semibold">Pembayaran QRIS</h3>
            <p className="text-xs opacity-70">{trx.planName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="rounded-lg px-2 py-1 text-sm opacity-70 hover:opacity-100"
          >
            Tutup
          </button>
        </div>

        <div className="max-h-[80vh] space-y-4 overflow-y-auto p-5">
          {status === 'paid' && (
            <div className="space-y-3 py-6 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-600">
                ✓
              </div>
              <h4 className="text-lg font-bold">Pembayaran Berhasil!</h4>
              <p className="text-sm opacity-70">
                Paket <span className="font-semibold">{trx.planName}</span> sudah aktif dan bisa
                langsung dipakai.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                Mulai Sekarang
              </button>
            </div>
          )}

          {status === 'expired' && (
            <div className="space-y-3 py-6 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-100 text-2xl text-rose-600">
                !
              </div>
              <h4 className="text-lg font-bold">Waktu Pembayaran Habis</h4>
              <p className="text-sm opacity-70">{message}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void checkStatus()}
                  disabled={checking}
                  className="flex-1 rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  {checking ? 'Memeriksa...' : 'Cek Status Lagi'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 rounded-lg border px-4 py-2 text-sm font-semibold"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          {status === 'pending' && (
            <>
              <div className="rounded-xl border p-3">
                <div className="flex items-center justify-between text-xs">
                  <span>Sisa Waktu Pembayaran</span>
                  <span className="font-mono text-sm font-bold">{timeLabel}</span>
                </div>
              </div>

              <div className="flex flex-col items-center rounded-2xl border bg-white p-4 text-center text-slate-900">
                {trx.qrDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={trx.qrDataUrl}
                    alt="Kode QRIS Saweria"
                    className="h-56 w-56 rounded-lg object-contain"
                  />
                ) : (
                  <div className="flex h-56 w-56 items-center justify-center text-xs text-slate-400">
                    Memuat kode QR...
                  </div>
                )}
                <p className="mt-2 text-[11px] font-semibold tracking-wide text-slate-600">
                  QRIS • SEMUA E-WALLET &amp; BANK
                </p>
              </div>

              <div className="rounded-xl border-2 border-blue-200 bg-blue-50 p-3 text-center text-slate-900">
                <div className="text-xs">Nominal yang Harus Dibayar:</div>
                <div className="mt-1 flex items-center justify-center gap-2">
                  <span className="font-mono text-2xl font-black">
                    Rp {trx.finalAmount.toLocaleString('id-ID')}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyAmount()}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    {copied ? 'Tersalin' : 'Salin'}
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-600">
                  Bayar tepat sesuai nominal agar pembayaran terdeteksi otomatis.
                </p>
              </div>

              <p className="text-center text-xs opacity-70">{message}</p>
              <button
                type="button"
                onClick={() => void checkStatus()}
                disabled={checking}
                className="w-full rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-50"
              >
                {checking ? 'Memeriksa...' : 'Saya Sudah Bayar'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
