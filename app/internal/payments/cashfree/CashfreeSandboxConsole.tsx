'use client';

import Script from 'next/script';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

interface SandboxOrder {
  bookingReference: string;
  orderId: string;
  paymentSessionId: string;
  environment: 'sandbox';
  currency: 'INR';
  amountMinorUnits: number;
  amountFormatted: string;
  status: string;
}

interface Reconciliation {
  bookingReference: string;
  orderId: string;
  environment: 'sandbox';
  status: string;
  lastPaymentStatus?: string;
  paymentId?: string;
  amountMinorUnits: number;
  reconciled: true;
}

declare global {
  interface Window {
    Cashfree?: (options: { mode: 'sandbox' }) => {
      checkout: (options: { paymentSessionId: string; redirectTarget: '_self' | '_modal' }) => Promise<unknown>;
    };
  }
}

async function postJson<T>(url: string, payload: Record<string, unknown>): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const body = await response.json();
  if (response.status === 401) {
    window.location.href = '/internal/login';
    throw new Error('Owner session expired');
  }
  if (!response.ok) throw new Error(body.error ?? 'Request failed');
  return body as T;
}

export default function CashfreeSandboxConsole() {
  const params = useSearchParams();
  const [bookingReference, setBookingReference] = useState('');
  const [order, setOrder] = useState<SandboxOrder | null>(null);
  const [reconciliation, setReconciliation] = useState<Reconciliation | null>(null);
  const [busy, setBusy] = useState<'create' | 'reconcile' | 'checkout' | null>(null);
  const [error, setError] = useState('');
  const [sdkReady, setSdkReady] = useState(false);

  const bookingFromReturn = params.get('booking');
  const orderFromReturn = params.get('order_id');

  useEffect(() => {
    if (bookingFromReturn) setBookingReference(bookingFromReturn);
    if (bookingFromReturn && orderFromReturn) {
      void postJson<{ reconciliation: Reconciliation }>('/api/internal/payments/cashfree/reconcile', { bookingReference: bookingFromReturn })
        .then(data => setReconciliation(data.reconciliation))
        .catch(err => setError(err instanceof Error ? err.message : 'Unable to reconcile payment return'));
    }
  }, [bookingFromReturn, orderFromReturn]);

  async function createOrder() {
    if (busy) return;
    setBusy('create');
    setError('');
    setOrder(null);
    setReconciliation(null);
    try {
      const result = await postJson<{ order: SandboxOrder }>('/api/internal/payments/cashfree/orders', {
        bookingReference: bookingReference.trim().toUpperCase()
      });
      setOrder(result.order);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create sandbox order');
    } finally {
      setBusy(null);
    }
  }

  async function reconcile() {
    if (busy) return;
    setBusy('reconcile');
    setError('');
    try {
      const result = await postJson<{ reconciliation: Reconciliation }>('/api/internal/payments/cashfree/reconcile', {
        bookingReference: bookingReference.trim().toUpperCase()
      });
      setReconciliation(result.reconciliation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reconcile payment');
    } finally {
      setBusy(null);
    }
  }

  async function openCheckout() {
    if (busy || !order) return;
    if (!window.Cashfree) {
      setError('Cashfree Checkout SDK is still loading. Please try again.');
      return;
    }
    setBusy('checkout');
    setError('');
    try {
      const cashfree = window.Cashfree({ mode: 'sandbox' });
      await cashfree.checkout({ paymentSessionId: order.paymentSessionId, redirectTarget: '_self' });
    } catch {
      setError('Cashfree sandbox checkout could not be opened.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <Script
        src="https://sdk.cashfree.com/js/v3/cashfree.js"
        strategy="afterInteractive"
        onLoad={() => setSdkReady(true)}
        onError={() => setError('Cashfree Checkout SDK could not be loaded.')}
      />

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-semibold text-slate-900">Create sandbox payment session</h2>
        <p className="mt-1 text-sm leading-6 text-slate-600">Enter the reference of a pending booking in the Preview database. Only Cashfree sandbox credentials are accepted by this endpoint.</p>
        <label htmlFor="booking-reference" className="mt-4 block text-sm font-medium text-slate-700">Booking reference</label>
        <input
          id="booking-reference"
          value={bookingReference}
          onChange={event => setBookingReference(event.target.value.toUpperCase())}
          placeholder="TAV-XXXXXXXXXXXXXXXXXXXXXXXX"
          autoComplete="off"
          spellCheck={false}
          className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-apex-500 focus:ring-2 focus:ring-apex-100"
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => void createOrder()} disabled={!!busy || !bookingReference.trim()} className="min-h-11 rounded-lg bg-apex-700 px-4 text-sm font-semibold text-white disabled:opacity-50">
            {busy === 'create' ? 'Creating…' : 'Create sandbox order'}
          </button>
          <button type="button" onClick={() => void reconcile()} disabled={!!busy || !bookingReference.trim()} className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 disabled:opacity-50">
            {busy === 'reconcile' ? 'Checking…' : 'Reconcile with Cashfree'}
          </button>
        </div>
        <p className="mt-3 text-xs text-slate-500">Checkout SDK: {sdkReady ? 'loaded' : 'loading'} · Environment: sandbox only</p>
      </section>

      {error ? <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div> : null}

      {order ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">Cashfree order created</h2>
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">SANDBOX</span>
          </div>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-xs text-slate-500">Booking reference</dt><dd className="mt-1 break-all font-medium">{order.bookingReference}</dd></div>
            <div><dt className="text-xs text-slate-500">Cashfree order ID</dt><dd className="mt-1 break-all font-medium">{order.orderId}</dd></div>
            <div><dt className="text-xs text-slate-500">Sandbox amount</dt><dd className="mt-1 font-semibold">{order.amountFormatted}</dd></div>
            <div><dt className="text-xs text-slate-500">Local attempt state</dt><dd className="mt-1 font-medium">{order.status}</dd></div>
          </dl>
          <button type="button" onClick={() => void openCheckout()} disabled={!!busy || !sdkReady} className="mt-4 min-h-11 rounded-lg bg-apex-700 px-4 text-sm font-semibold text-white disabled:opacity-50">
            {busy === 'checkout' ? 'Opening checkout…' : 'Open Cashfree sandbox checkout'}
          </button>
        </section>
      ) : null}

      {reconciliation ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">Cashfree reconciliation result</h2>
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">SANDBOX ONLY</span>
          </div>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-xs text-slate-500">Booking reference</dt><dd className="mt-1 font-medium">{reconciliation.bookingReference}</dd></div>
            <div><dt className="text-xs text-slate-500">Attempt state</dt><dd className="mt-1 font-medium">{reconciliation.status}</dd></div>
            <div><dt className="text-xs text-slate-500">Cashfree payment state</dt><dd className="mt-1 font-medium">{reconciliation.lastPaymentStatus ?? 'No payment returned yet'}</dd></div>
            <div><dt className="text-xs text-slate-500">Cashfree payment ID</dt><dd className="mt-1 break-all font-medium">{reconciliation.paymentId ?? '—'}</dd></div>
          </dl>
          <p className="mt-3 text-xs leading-5 text-slate-500">This result is recorded in the sandbox payment ledger only. It does not change the underlying Booking status or paid-booking revenue.</p>
        </section>
      ) : null}

      <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">Sandbox and business-policy boundary</p>
        <p className="mt-1 leading-6">No live payment orders are created from this page. The test amount is taken from the existing Booking payable-now snapshot, which is currently a provisional FULL placeholder, not an approved FULL-vs-ADVANCE policy. Sandbox payments never set a real Booking to PAID and are excluded from paid revenue.</p>
      </section>
    </div>
  );
}
