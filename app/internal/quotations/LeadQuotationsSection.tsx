'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ButtonLink } from '@/components/ui/Button';
import { api, inr, STATUS_LABEL, STATUS_TONE } from './quotationClient';


/** CRM lead drawer section: linked quotations, their status/revisions, and "Create quotation". Read-only on the lead. */
export function LeadQuotationsSection({ leadId }: { leadId: string }) {
  const [rows, setRows] = useState<any[] | null>(null); const [failed, setFailed] = useState(false);
  useEffect(() => { let live = true; void api(`/api/internal/quotations?leadId=${leadId}`).then(r => { if (!live) return; if (r.ok) setRows(r.data.quotations); else setFailed(true); }); return () => { live = false; }; }, [leadId]);
  return <section className="space-y-3 border-b border-slate-200 pb-5"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Quotations</h3><ButtonLink size="sm" className="min-h-11" href={`/internal/quotations/new?leadId=${leadId}`}>Create quotation</ButtonLink></div>
    {failed ? <p role="alert" className="text-sm text-rose-700">Unable to load quotations.</p> : rows === null ? <p role="status" className="text-sm text-slate-600">Loading quotations…</p> : rows.length === 0 ? <p className="text-sm text-slate-600">No quotations for this lead yet.</p>
      : <ul className="space-y-2">{rows.map(r => <li key={r.id}><Link href={`/internal/quotations/${r.id}`} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-sm hover:bg-slate-50"><span className="min-w-0 break-words font-medium">{r.quotationNumber} · Rev {r.revision}{r.bookingReference ? ` · ${r.bookingReference}` : ''}</span><span className="flex items-center gap-2"><span className="tabular-nums">{inr(r.total)}</span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[r.effectiveStatus]}`}>{STATUS_LABEL[r.effectiveStatus]}</span></span></Link></li>)}</ul>}
  </section>;
}
