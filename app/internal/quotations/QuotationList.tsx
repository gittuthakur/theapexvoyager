'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { ButtonLink, Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { api, errorText, inr, STATUS_LABEL, STATUS_TONE } from './quotationClient';


export default function QuotationList() {
  const [rows, setRows] = useState<any[] | null>(null); const [error, setError] = useState('');
  const load = async () => { setError(''); setRows(null); const r = await api('/api/internal/quotations'); if (r.ok) setRows(r.data.quotations); else setError(errorText(r)); };
  useEffect(() => { void load(); }, []);
  return <div className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-apex-500">Internal CRM</p><h1 className="mt-1 text-2xl font-bold sm:text-3xl">Quotations</h1><p className="mt-2 text-sm text-slate-600">Build, price and share customer quotations. Create one from a lead, or start a manual quotation.</p></div>
      <div className="flex flex-wrap gap-2"><ButtonLink size="sm" variant="secondary" className="min-h-11" href="/internal/leads">Leads</ButtonLink><ButtonLink size="sm" variant="secondary" className="min-h-11" href="/internal/supplier-management">Suppliers</ButtonLink><ButtonLink size="sm" className="min-h-11" href="/internal/quotations/new"><Plus size={16} aria-hidden="true" />Manual quotation</ButtonLink></div></header>
    {error ? <div role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800"><p>{error}</p><Button variant="secondary" size="sm" className="mt-3" onClick={() => void load()}>Retry</Button></div> : null}
    {!rows && !error ? <div role="status" aria-busy="true"><p className="sr-only">Loading quotations</p><Skeleton className="h-16 animate-none" /><Skeleton className="mt-3 h-16 animate-none" /></div> : null}
    {rows && rows.length === 0 ? <p className="rounded-lg bg-slate-50 p-6 text-center text-sm text-slate-600">No quotations yet.</p> : null}
    {rows?.length ? <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">{rows.map(r => <li key={r.id}><Link href={`/internal/quotations/${r.id}`} className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-4 hover:bg-slate-50">
      <span className="min-w-0"><span className="block break-words font-semibold">{r.quotationNumber}{r.revision > 1 ? ` · Rev ${r.revision}` : ''} — {r.customerName || 'Unnamed'}</span><span className="block text-xs text-slate-600">{r.leadId ? 'From CRM lead' : 'Manual'}{r.validUntil ? ` · valid until ${r.validUntil}` : ''}{r.bookingReference ? ` · booking ${r.bookingReference}` : ''}{!r.isLatestRevision ? ' · superseded' : ''}</span></span>
      <span className="flex items-center gap-3"><span className="font-semibold tabular-nums">{inr(r.total)}</span><span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_TONE[r.effectiveStatus]}`}>{STATUS_LABEL[r.effectiveStatus]}</span></span></Link></li>)}</ul> : null}
  </div>;
}
