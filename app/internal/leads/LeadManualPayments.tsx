'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';

type PaymentStatus = 'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED';
type PaymentMethod = 'UPI' | 'BANK_TRANSFER' | 'CASH' | 'OTHER';
interface PaymentRow {
  id: string;
  amountMinorUnits: number;
  method: PaymentMethod;
  paymentDate: string;
  reference?: string;
  note?: string;
  status: PaymentStatus;
  recordedBy: string;
  verifiedBy?: string;
  verifiedAt?: string;
  rejectionReason?: string;
  createdAt: string;
}
interface PaymentSummary {
  verifiedMinorUnits: number;
  pendingMinorUnits: number;
  rejectedMinorUnits: number;
  agreedTotalMinorUnits: number | null;
  balanceMinorUnits: number | null;
  overpaidMinorUnits: number;
}
const money = (minor: number | null) => minor === null ? 'Not set' : `₹${(minor / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateValue = () => new Date().toISOString().slice(0, 10);
const statusLabel: Record<PaymentStatus, string> = {
  PENDING_VERIFICATION: 'Verification pending',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected'
};
const statusTone: Record<PaymentStatus, string> = {
  PENDING_VERIFICATION: 'bg-amber-100 text-amber-900',
  VERIFIED: 'bg-emerald-100 text-emerald-900',
  REJECTED: 'bg-rose-100 text-rose-900'
};

async function request<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; data: T & { error?: string } }> {
  try {
    const response = await fetch(url, {
      ...init,
      cache: 'no-store',
      headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers }
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, data };
  } catch {
    return { ok: false, data: { error: 'Network error. Check your connection and retry.' } as T & { error: string } };
  }
}

export function LeadManualPayments({ leadId, finalAmount, onSetFinalAmount }: { leadId: string; finalAmount?: number; onSetFinalAmount: (amount: number) => Promise<boolean> }) {
  const [payments, setPayments] = useState<PaymentRow[] | null>(null);
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState('');
  const [finalAmountDraft, setFinalAmountDraft] = useState(finalAmount && finalAmount > 0 ? String(finalAmount) : '');
  const [method, setMethod] = useState<PaymentMethod>('UPI');
  const [paymentDate, setPaymentDate] = useState(dateValue);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [rejection, setRejection] = useState<Record<string, string>>({});
  const endpoint = useMemo(() => `/api/internal/leads/${leadId}/payments`, [leadId]);

  const load = useCallback(async () => {
    const result = await request<{ payments?: PaymentRow[]; summary?: PaymentSummary }>(endpoint);
    if (!result.ok || !result.data.payments || !result.data.summary) {
      setError(result.data.error || 'Unable to load payment records.');
      return;
    }
    setPayments(result.data.payments);
    setSummary(result.data.summary);
    setError('');
  }, [endpoint]);

  useEffect(() => { let live = true; setFinalAmountDraft(finalAmount && finalAmount > 0 ? String(finalAmount) : ''); void request<{ payments?: PaymentRow[]; summary?: PaymentSummary }>(endpoint).then(result => { if (!live) return; if (!result.ok || !result.data.payments || !result.data.summary) { setError(result.data.error || 'Unable to load payment records.'); return; } setPayments(result.data.payments); setSummary(result.data.summary); }); return () => { live = false; }; }, [endpoint, finalAmount]);

  async function saveFinalAmount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = finalAmountDraft.trim();
    if (!/^(0|[1-9]\\d{0,9})(?:\\.\\d{1,2})?$/.test(value) || Number(value) <= 0 || Number(value) > 1000000000) { setError('Enter a valid agreed final amount in rupees.'); return; }
    setBusy(true); setError('');
    const saved = await onSetFinalAmount(Number(value));
    if (!saved) setError('Unable to save the agreed final amount.');
    setBusy(false);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    const result = await request<{ payment?: PaymentRow; error?: string }>(endpoint, {
      method: 'POST',
      body: JSON.stringify({ amountRupees: amount, method, paymentDate, reference, note })
    });
    if (!result.ok || !result.data.payment) setError(result.data.error || 'Unable to record payment.');
    else {
      setAmount(''); setReference(''); setNote(''); setPaymentDate(dateValue());
      await load();
    }
    setBusy(false);
  }

  async function update(paymentId: string, action: 'verify' | 'reject') {
    if (busy) return;
    const rejectionReason = rejection[paymentId]?.trim() ?? '';
    if (action === 'reject' && !rejectionReason) { setError('Enter a rejection reason first.'); return; }
    if (action === 'verify' && !window.confirm('Have you checked the bank statement or cash receipt and confirmed the money was actually received?')) return;
    setBusy(true); setError('');
    const result = await request<{ payment?: PaymentRow; error?: string }>(endpoint, {
      method: 'PATCH',
      body: JSON.stringify({ paymentId, action, ...(action === 'reject' ? { rejectionReason } : {}) })
    });
    if (!result.ok) setError(result.data.error || 'Unable to update payment.');
    else { setRejection(current => ({ ...current, [paymentId]: '' })); await load(); }
    setBusy(false);
  }

  const totals = summary ?? { verifiedMinorUnits: 0, pendingMinorUnits: 0, rejectedMinorUnits: 0, agreedTotalMinorUnits: finalAmount ? Math.round(finalAmount * 100) : null, balanceMinorUnits: null, overpaidMinorUnits: 0 };

  return <section className="space-y-3 border-b border-slate-200 pb-5" aria-label="Manual payment tracking">
    <div><h3 className="font-semibold">Manual payments</h3><p className="mt-1 text-xs text-slate-600">Record UPI, bank transfer or cash payments while online checkout is unavailable. New entries always remain pending until you verify receipt.</p></div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div className="rounded-lg border border-slate-200 p-3"><p className="text-xs text-slate-600">Verified received</p><p className="mt-1 font-semibold tabular-nums">{money(totals.verifiedMinorUnits)}</p></div>
      <div className="rounded-lg border border-slate-200 p-3"><p className="text-xs text-slate-600">Awaiting verification</p><p className="mt-1 font-semibold tabular-nums">{money(totals.pendingMinorUnits)}</p></div>
      <div className="rounded-lg border border-slate-200 p-3"><p className="text-xs text-slate-600">Agreed total</p><p className="mt-1 font-semibold tabular-nums">{money(totals.agreedTotalMinorUnits)}</p></div>
      <div className="rounded-lg border border-slate-200 p-3"><p className="text-xs text-slate-600">Balance due</p><p className="mt-1 font-semibold tabular-nums">{money(totals.balanceMinorUnits)}</p></div>
    </div>
    {totals.overpaidMinorUnits > 0 ? <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Verified payments exceed the agreed total by {money(totals.overpaidMinorUnits)}. Review the booking before collecting more.</p> : null}
    {!totals.agreedTotalMinorUnits ? <form onSubmit={saveFinalAmount} className="space-y-2 rounded-lg border border-slate-200 p-3"><Input id="payment-final-total" label="Agreed final package amount (₹)" type="number" min="0.01" max="1000000000" step="0.01" required value={finalAmountDraft} disabled={busy} onChange={e => setFinalAmountDraft(e.target.value)} /><p className="text-xs text-slate-600">Enter the amount agreed with the customer. This is used only to calculate the outstanding balance.</p><Button size="sm" type="submit" disabled={busy || !finalAmountDraft.trim()}>Save agreed total</Button></form> : <p className="text-xs text-slate-600">Agreed package total: {money(totals.agreedTotalMinorUnits)}. Only verified receipts reduce the balance.</p>}
    {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
    <form onSubmit={create} className="space-y-3 rounded-xl border border-slate-200 p-3">
      <p className="text-sm font-semibold">Record a customer payment</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input id={`payment-amount-${leadId}`} label="Amount received (₹)" inputMode="decimal" type="number" min="0.01" max="1000000000" step="0.01" required value={amount} disabled={busy} onChange={e => setAmount(e.target.value)} />
        <Select id={`payment-method-${leadId}`} label="Payment method" value={method} disabled={busy} onChange={e => setMethod(e.target.value as PaymentMethod)}>
          <option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CASH">Cash</option><option value="OTHER">Other</option>
        </Select>
        <Input id={`payment-date-${leadId}`} label="Payment date" type="date" required value={paymentDate} disabled={busy} onChange={e => setPaymentDate(e.target.value)} />
        <Input id={`payment-reference-${leadId}`} label="UTR / transaction reference (optional)" maxLength={100} value={reference} disabled={busy} onChange={e => setReference(e.target.value)} />
      </div>
      <Textarea id={`payment-note-${leadId}`} label="Internal note (optional)" rows={2} maxLength={500} value={note} disabled={busy} onChange={e => setNote(e.target.value)} />
      <p className="text-xs text-slate-600">This records the customer's reported payment only. Check your bank account or cash receipt before using Verify below. A screenshot alone is not proof of receipt.</p>
      <Button type="submit" size="sm" disabled={busy || !amount || !paymentDate}>{busy ? 'Saving…' : 'Record as pending verification'}</Button>
    </form>
    <div className="space-y-2">
      <p className="text-sm font-semibold">Payment history</p>
      {payments === null ? <p role="status" className="text-sm text-slate-600">Loading payments…</p> : payments.length === 0 ? <p className="text-sm text-slate-600">No manual payments recorded for this enquiry.</p> : payments.map(payment => <article key={payment.id} className="space-y-2 rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-semibold tabular-nums">{money(payment.amountMinorUnits)} · {payment.method.replace('_', ' ')}</p><p className="text-xs text-slate-600">{new Date(payment.paymentDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })} · Recorded by {payment.recordedBy}</p></div><span className={`rounded-full px-2 py-1 text-xs font-semibold ${statusTone[payment.status]}`}>{statusLabel[payment.status]}</span></div>
        {payment.reference ? <p className="break-all text-xs text-slate-700">Reference: {payment.reference}</p> : null}
        {payment.note ? <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{payment.note}</p> : null}
        {payment.verifiedBy ? <p className="text-xs text-emerald-800">Verified by {payment.verifiedBy}{payment.verifiedAt ? ` · ${new Date(payment.verifiedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}` : ''}</p> : null}
        {payment.rejectionReason ? <p className="text-xs text-rose-800">Reason: {payment.rejectionReason}</p> : null}
        {payment.status === 'PENDING_VERIFICATION' ? <div className="space-y-2 border-t border-slate-100 pt-2">
          <Button size="sm" disabled={busy} onClick={() => void update(payment.id, 'verify')}>Verify bank / cash receipt</Button>
          <Input id={`reject-payment-${payment.id}`} label="Rejection reason" maxLength={500} value={rejection[payment.id] ?? ''} disabled={busy} onChange={e => setRejection(current => ({ ...current, [payment.id]: e.target.value }))} />
          <Button size="sm" variant="secondary" disabled={busy || !rejection[payment.id]?.trim()} onClick={() => void update(payment.id, 'reject')}>Reject payment entry</Button>
        </div> : null}
      </article>)}
      <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void load()}>Refresh payment history</Button>
    </div>
  </section>;
}
