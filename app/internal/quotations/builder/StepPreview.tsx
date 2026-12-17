'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Download, FilePlus2, Mail, MessageCircle } from 'lucide-react';
import { Button, ButtonLink } from '@/components/ui/Button';
import type { CustomerQuotationView } from '@/lib/quotation/customerView';
import { api, errorText, inr, newKey, STATUS_LABEL, STATUS_TONE } from '../quotationClient';
import { CustomerPreview } from './CustomerPreview';
import { Card } from './forms';


interface Props { q: any; revisions: any[]; dirty: boolean; busy: boolean; setBusy: (b: boolean) => void; onQuotation: (q: any) => void; onRevision: (id: string) => void; saveFirst: () => Promise<boolean>; notify: (kind: 'ok' | 'error', text: string) => void }

export function StepPreview({ q, revisions, dirty, busy, setBusy, onQuotation, onRevision, saveFirst, notify }: Props) {
  const [view, setView] = useState<CustomerQuotationView | null>(null); const [viewError, setViewError] = useState(''); const [loading, setLoading] = useState(false);
  const [wa, setWa] = useState<{ message: string; url: string } | null>(null);
  const status: string = q.effectiveStatus;
  const loadView = useCallback(async () => {
    setLoading(true); const r = await api(`/api/internal/quotations/${q.id}/preview`); setLoading(false);
    if (r.ok) { setView(r.data.view); setViewError(''); } else { setView(null); setViewError(errorText(r)); }
  }, [q.id]);
  useEffect(() => { if (!dirty) void loadView(); }, [loadView, dirty, q.recordVersion]);

  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  const setStatus = (to: string, note?: string) => run(async () => {
    if (dirty && !(await saveFirst())) return;
    const r = await api(`/api/internal/quotations/${q.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'set_status', status: to, ...(note ? { note } : {}) }) });
    if (r.ok) { onQuotation(r.data.quotation); notify('ok', `Status: ${STATUS_LABEL[to]}`); } else notify('error', errorText(r));
  });
  const share = (body: Record<string, unknown>, done: (d: any) => void) => run(async () => {
    const r = await api(`/api/internal/quotations/${q.id}/share`, { method: 'POST', body: JSON.stringify(body) });
    if (r.ok) done(r.data); else notify('error', errorText(r));
  });
  const revise = () => run(async () => {
    const r = await api(`/api/internal/quotations/${q.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'revise' }), key: newKey() });
    if (r.ok) { notify('ok', 'Revision created as a new draft; the previous version is preserved.'); onRevision(r.data.quotation.id); } else notify('error', errorText(r));
  });
  const convert = () => run(async () => {
    const r = await api(`/api/internal/quotations/${q.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'convert' }) });
    if (r.ok) { onQuotation(r.data.quotation); notify('ok', `Converted to booking ${r.data.quotation.booking?.reference ?? ''}`); } else notify('error', errorText(r));
  });
  const live = ['ready_for_review', 'shared', 'viewed'].includes(q.status) && status !== 'expired';
  const hasLinkedSuppliers = [...(q.data?.hotels ?? []), ...(q.data?.transport ?? [])].some((line: any) => !!line.supplierLink);
  const refreshSupplierStatus = () => run(async () => {
    const saved = await saveFirst();
    if (saved) {
      notify('ok', 'Supplier rate and availability status refreshed from the linked supplier records.');
      await loadView();
    }
  });

  return <div className="space-y-4">
    <Card title="Status and actions" action={<span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_TONE[status]}`}>{STATUS_LABEL[status]}</span>}>
      <p className="text-sm text-slate-700">Reference <strong>{q.reference}</strong>{q.pricing ? <> · Customer total <strong>{inr(q.pricing.customerTotal)}</strong></> : null}</p>
      {!q.isLatestRevision ? <p role="status" className="mt-2 rounded bg-amber-100 p-2 text-sm text-amber-900">A newer revision exists (Revision {q.supersededByRevision}). This version is kept read-only for history.</p> : null}
      {dirty ? <p role="status" className="mt-2 rounded bg-amber-100 p-2 text-sm text-amber-900">You have unsaved changes. Save before previewing or changing status.</p> : null}
      {q.pricingErrors?.length ? <ul role="alert" className="mt-2 list-disc space-y-1 pl-5 text-sm text-rose-800">{q.pricingErrors.map((e: string) => <li key={e}>{e}</li>)}</ul> : null}
      <div className="mt-4 flex flex-wrap gap-2">
        {q.status === 'draft' && hasLinkedSuppliers ? <Button size="sm" variant="secondary" className="min-h-11" disabled={busy} onClick={refreshSupplierStatus}>Refresh supplier status</Button> : null}
        {q.status === 'draft' ? <Button size="sm" className="min-h-11" disabled={busy} onClick={() => setStatus('ready_for_review')}>Mark ready for review</Button> : null}
        {q.status === 'ready_for_review' ? <Button size="sm" variant="secondary" className="min-h-11" disabled={busy} onClick={() => setStatus('draft')}>Back to draft to edit</Button> : null}
        {live && q.isLatestRevision && q.status === 'shared' ? <Button size="sm" variant="secondary" className="min-h-11" disabled={busy} onClick={() => setStatus('viewed', 'Marked manually: customer confirmed they viewed it')}>Mark viewed</Button> : null}
        {live && q.isLatestRevision && ['shared', 'viewed'].includes(q.status) ? <><Button size="sm" className="min-h-11" disabled={busy} onClick={() => setStatus('accepted')}>Customer accepted</Button><Button size="sm" variant="secondary" className="min-h-11" disabled={busy} onClick={() => setStatus('rejected')}>Customer rejected</Button></> : null}
        {live && q.isLatestRevision ? <Button size="sm" variant="secondary" className="min-h-11" disabled={busy} onClick={() => setStatus('expired')}>Mark expired</Button> : null}
        {q.status === 'accepted' && q.isLatestRevision ? <Button size="sm" className="min-h-11" disabled={busy} onClick={convert}>Convert to booking</Button> : null}
        {q.status !== 'draft' && q.status !== 'converted' && q.isLatestRevision ? <Button size="sm" variant="secondary" className="min-h-11" disabled={busy} onClick={revise}><FilePlus2 size={16} aria-hidden="true" />Create revision</Button> : null}
      </div>
      {q.booking ? <p className="mt-3 text-sm text-emerald-800">Booking reference <strong>{q.booking.reference}</strong>. Lead attribution was preserved on the booking record.</p> : null}
    </Card>

    <Card title="Send to customer" subtitle="Nothing is sent automatically. WhatsApp opens for you to send; email goes only to the customer address on this quotation.">
      <div className="flex flex-wrap gap-2">
        <ButtonLink size="sm" variant="secondary" className={`min-h-11 ${!view || dirty ? 'pointer-events-none opacity-60' : ''}`} href={`/api/internal/quotations/${q.id}/pdf`} aria-disabled={!view || dirty}><Download size={16} aria-hidden="true" />Download PDF</ButtonLink>
        <Button size="sm" variant="secondary" className="min-h-11" disabled={busy || !view || dirty || !['ready_for_review', 'shared', 'viewed'].includes(q.status)} onClick={() => share({ channel: 'whatsapp', action: 'prepare' }, setWa)}><MessageCircle size={16} aria-hidden="true" />Prepare WhatsApp message</Button>
        <Button size="sm" variant="secondary" className="min-h-11" disabled={busy || !view || dirty || !['ready_for_review', 'shared', 'viewed'].includes(q.status) || !q.data.customer.email}
          onClick={() => { if (window.confirm(`Email this quotation (with PDF) to ${q.data.customer.email}?`)) void share({ channel: 'email' }, d => { onQuotation(d.quotation); notify('ok', 'Email sent'); }); }}><Mail size={16} aria-hidden="true" />Email to customer</Button>
      </div>
      {!['ready_for_review', 'shared', 'viewed'].includes(q.status) ? <p className="mt-2 text-xs text-slate-600">Mark the quotation ready for review to enable sharing. A draft PDF can be downloaded for internal review.</p> : null}
      {wa ? <div className="mt-4 space-y-2"><label htmlFor="wa-msg" className="text-sm font-medium text-slate-700">WhatsApp message (customer-safe)</label><textarea id="wa-msg" readOnly rows={9} className="w-full rounded-lg border border-slate-300 bg-slate-50 p-3 text-sm" value={wa.message} />
        <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" className="min-h-11" onClick={() => void navigator.clipboard?.writeText(wa.message).then(() => notify('ok', 'Message copied'))}>Copy text</Button>
          <ButtonLink size="sm" className="min-h-11" href={wa.url} target="_blank" rel="noopener noreferrer">Open WhatsApp</ButtonLink>
          <Button size="sm" variant="secondary" className="min-h-11" disabled={busy} onClick={() => share({ channel: 'whatsapp', action: 'mark_shared' }, d => { onQuotation(d.quotation); setWa(null); notify('ok', 'Recorded as shared via WhatsApp'); })}>I sent it — mark shared</Button></div></div> : null}
      {q.sharing?.length ? <ul className="mt-3 space-y-1 text-xs text-slate-600">{q.sharing.map((s: any, i: number) => <li key={i}>{s.channel} · {new Date(s.at).toLocaleString()} · {s.by}</li>)}</ul> : null}
    </Card>

    <Card title="Revision history">
      <ol className="space-y-2 text-sm">{revisions.map(r => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2"><span>Revision {r.revision} · {r.total === null ? 'pricing incomplete' : inr(r.total)} · <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[r.effectiveStatus]}`}>{STATUS_LABEL[r.effectiveStatus]}</span>{r.isLatestRevision ? ' · latest' : ''}</span>{r.id !== q.id ? <Link className="text-apex-600 underline" href={`/internal/quotations/${r.id}`}>Open</Link> : <span className="text-xs text-slate-500">viewing</span>}</li>)}</ol>
      <details className="mt-3 text-xs text-slate-600"><summary className="cursor-pointer font-medium">Status log</summary><ul className="mt-2 space-y-1">{q.statusHistory.map((h: any, i: number) => <li key={i}>{STATUS_LABEL[h.status]} · {new Date(h.at).toLocaleString()} · {h.by}{h.note ? ` · ${h.note}` : ''}</li>)}</ul></details>
    </Card>

    <div aria-busy={loading}>
      <h3 className="mb-2 font-semibold text-slate-900">Customer preview <span className="text-xs font-normal text-slate-500">— exactly what the customer document contains</span></h3>
      {loading ? <p role="status" className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Building preview…</p> : null}
      {viewError ? <p role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800">{dirty ? 'Save your changes to refresh the preview.' : viewError}</p> : null}
      {view && !dirty ? <CustomerPreview view={view} /> : null}
    </div>
  </div>;
}
