'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check, Loader2, Save } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import type { QuotationData } from '@/lib/quotation/types';
import { parseTravellerCounts } from '@/lib/tripDetails';
import { api, blankQuotation, errorText, inr, newKey, STATUS_LABEL, STATUS_TONE } from './quotationClient';
import { StepCustomerTrip } from './builder/StepCustomerTrip';
import { StepItinerary } from './builder/StepItinerary';
import { StepStays } from './builder/StepStays';
import { StepTransport } from './builder/StepTransport';
import { StepServices } from './builder/StepServices';
import { StepPricing } from './builder/StepPricing';
import { StepPreview } from './builder/StepPreview';


const STEPS = ['Customer & trip', 'Itinerary', 'Stays', 'Transport', 'Services', 'Costing & price', 'Preview & send'] as const;

export default function QuotationBuilder({ quotationId, leadId }: { quotationId: string | null; leadId?: string }) {
  const router = useRouter();
  const [data, setData] = useState<QuotationData>(blankQuotation());
  const [q, setQ] = useState<any>(null);
  const [enquiryTravellers, setEnquiryTravellers] = useState<{ adults?: number; children?: number; rooms?: number } | null>(null);
  const [revisions, setRevisions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [step, setStep] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const createKey = useRef(newKey());

  const load = useCallback(async () => {
    setLoading(true); setLoadError(''); setEnquiryTravellers(null);
    let linkedLeadId = leadId;
    if (quotationId) {
      const r = await api(`/api/internal/quotations/${quotationId}`);
      if (r.ok) {
        setQ(r.data.quotation); setData(r.data.quotation.data); setRevisions(r.data.revisions ?? []);
        linkedLeadId = r.data.quotation.leadId ?? undefined;
      } else setLoadError(errorText(r));
    } else if (leadId) {
      const r = await api(`/api/internal/quotations?prefillLeadId=${encodeURIComponent(leadId)}`);
      if (r.ok) { setData(r.data.data); setDirty(true); } else setLoadError(errorText(r));
    }
    if (linkedLeadId) {
      // Read the linked enquiry only; the owner applies any correction explicitly in this draft.
      const leadResult = await api<{ lead: { adults?: number; children?: number; rooms?: number; message?: string } }>(`/api/internal/leads/${encodeURIComponent(linkedLeadId)}`);
      if (leadResult.ok) {
        const lead = leadResult.data.lead;
        const parsed = parseTravellerCounts(lead.message);
        setEnquiryTravellers({
          adults: typeof lead.adults === 'number' && lead.adults > 0 ? lead.adults : parsed.adults,
          children: typeof lead.children === 'number' ? lead.children : parsed.children,
          rooms: typeof lead.rooms === 'number' && lead.rooms > 0 ? lead.rooms : parsed.rooms
        });
      }
    }
    setLoading(false);
  }, [quotationId, leadId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!dirty) return; const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); }; window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, [dirty]);

  const update = useCallback((fn: (d: QuotationData) => QuotationData) => { setData(fn); setDirty(true); setNotice(null); }, []);
  const notify = useCallback((kind: 'ok' | 'error', text: string) => setNotice({ kind, text }), []);
  const editable = !q || q.editable;

  const save = useCallback(async (): Promise<boolean> => {
    setBusy(true); setNotice(null);
    try {
      const r = q
        ? await api(`/api/internal/quotations/${q.id}`, { method: 'PUT', body: JSON.stringify({ recordVersion: q.recordVersion, data }) })
        : await api('/api/internal/quotations', { method: 'POST', key: createKey.current, body: JSON.stringify({ data, ...(leadId ? { leadId } : {}) }) });
      if (!r.ok) { notify('error', errorText(r)); return false; }
      const saved = r.data.quotation; setQ(saved); setData(saved.data); setDirty(false); notify('ok', q ? 'Draft saved' : `Draft ${saved.reference} created`);
      if (!q) router.replace(`/internal/quotations/${saved.id}`);
      else { const rev = await api(`/api/internal/quotations/${saved.id}`); if (rev.ok) setRevisions(rev.data.revisions ?? []); }
      return true;
    } finally { setBusy(false); }
  }, [q, data, leadId, router, notify]);

  if (loading) return <div role="status" aria-busy="true" className="space-y-4"><p>Loading quotation…</p><Skeleton className="h-24 animate-none" /><Skeleton className="h-64 animate-none" /></div>;
  if (loadError) return <div role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800"><p>{loadError}</p><Button variant="secondary" size="sm" className="mt-3" onClick={() => void load()}>Retry</Button></div>;

  const effective = q?.effectiveStatus ?? 'draft';
  const props = { data, update };
  const linkedLead = q?.leadId ?? leadId;
  const travellerMismatches = enquiryTravellers ? [
    enquiryTravellers.adults !== undefined && enquiryTravellers.adults !== data.trip.adults
      ? { label: 'Adults', enquiry: enquiryTravellers.adults, quotation: data.trip.adults, format: (n: number) => `${n} adult${n === 1 ? '' : 's'}` }
      : null,
    enquiryTravellers.children !== undefined && enquiryTravellers.children !== data.trip.children
      ? { label: 'Children', enquiry: enquiryTravellers.children, quotation: data.trip.children, format: (n: number) => `${n} child${n === 1 ? '' : 'ren'}` }
      : null,
    enquiryTravellers.rooms !== undefined && enquiryTravellers.rooms !== data.trip.rooms
      ? { label: 'Rooms', enquiry: enquiryTravellers.rooms, quotation: data.trip.rooms, format: (n: number) => `${n} room${n === 1 ? '' : 's'}` }
      : null
  ].filter((item): item is NonNullable<typeof item> => item !== null) : [];
  const hasEnquiryCounts = Boolean(enquiryTravellers && Object.values(enquiryTravellers).some(value => value !== undefined));
  const applyEnquiryCounts = () => update(current => ({
    ...current,
    trip: {
      ...current.trip,
      ...(enquiryTravellers?.adults !== undefined ? { adults: enquiryTravellers.adults } : {}),
      ...(enquiryTravellers?.children !== undefined ? { children: enquiryTravellers.children } : {}),
      ...(enquiryTravellers?.rooms !== undefined ? { rooms: enquiryTravellers.rooms } : {})
    }
  }));
  return <div className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><Link href="/internal/quotations" className="text-xs font-semibold text-apex-600 underline">← All quotations</Link>
        <h1 className="mt-1 break-words text-2xl font-bold sm:text-3xl">{q ? q.reference : 'New quotation'}</h1>
        <p className="mt-1 text-sm text-slate-600">{data.customer.name || 'Unnamed customer'}{q?.pricing ? ` · ${inr(q.pricing.customerTotal)}` : ''}{linkedLead ? <> · <Link className="text-apex-600 underline" href="/internal/leads">Linked CRM lead</Link></> : ' · Manual quotation (no CRM lead)'}</p></div>
      <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_TONE[effective]}`}>{STATUS_LABEL[effective]}</span>
    </header>
    {!editable ? <p role="status" className="rounded-lg bg-amber-100 p-3 text-sm text-amber-900">{q?.status === 'ready_for_review' ? 'This quotation is ready for review and locked. Use “Back to draft to edit” in the last step to change it.' : `This quotation is ${STATUS_LABEL[effective].toLowerCase()} and cannot be edited in place. Use “Create revision” in the last step — the current version and its pricing are preserved.`}</p> : null}
    {linkedLead && hasEnquiryCounts && travellerMismatches.length ? <section role="alert" aria-label="Linked enquiry traveller mismatch" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <div><h2 className="font-semibold">Traveller details differ from the linked enquiry</h2><p className="mt-1">Check the original enquiry before preparing or sharing this quotation. The customer’s explicitly recorded group counts are shown below.</p></div>
      <ul className="list-disc space-y-1 pl-5">{travellerMismatches.map(item => <li key={item.label}>{item.label}: enquiry has {item.format(item.enquiry)}; this quotation has {item.format(item.quotation)}.</li>)}</ul>
      {editable ? <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={applyEnquiryCounts}>Apply traveller counts from enquiry</Button> : <p className="text-xs">This quotation is locked. Create a revision before correcting it.</p>}
    </section> : null}

    <nav aria-label="Quotation steps" className="-mx-1 overflow-x-auto px-1 pb-1"><ol className="flex min-w-max gap-2">{STEPS.map((label, i) => <li key={label}><button type="button" onClick={() => setStep(i)} aria-current={step === i ? 'step' : undefined}
      className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition ${step === i ? 'border-apex-500 bg-apex-500 text-white' : i < step ? 'border-apex-200 bg-apex-50 text-apex-700' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
      <span className={`grid h-6 w-6 place-items-center rounded-full text-xs ${step === i ? 'bg-white/20' : 'bg-slate-100 text-slate-700'}`}>{i < step ? <Check size={14} aria-hidden="true" /> : i + 1}</span>{label}</button></li>)}</ol></nav>
    <div className="h-1.5 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step + 1} aria-label="Quotation progress"><div className="h-full bg-apex-500 transition-all" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} /></div>

    {notice ? <p role={notice.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg p-3 text-sm ${notice.kind === 'error' ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>{notice.text}</p> : null}

    <fieldset disabled={!editable || busy} className="min-w-0 space-y-4 border-0 p-0">
      <legend className="sr-only">{STEPS[step]}</legend>
      {step === 0 ? <StepCustomerTrip {...props} /> : null}
      {step === 1 ? <StepItinerary {...props} /> : null}
      {step === 2 ? <StepStays {...props} /> : null}
      {step === 3 ? <StepTransport {...props} /> : null}
      {step === 4 ? <StepServices {...props} /> : null}
      {step === 5 ? <StepPricing {...props} /> : null}
    </fieldset>
    {step === 6 ? (q ? <StepPreview q={q} revisions={revisions} dirty={dirty} busy={busy} setBusy={setBusy} onQuotation={next => { setQ(next); setData(next.data); void api(`/api/internal/quotations/${next.id}`).then(r => r.ok && setRevisions(r.data.revisions ?? [])); }} onRevision={id => router.push(`/internal/quotations/${id}`)} saveFirst={save} notify={notify} />
      : <div className="rounded-lg bg-slate-50 p-4 text-sm text-slate-700">Save the draft first to preview it and create the customer document.</div>) : null}

    <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
      <div className="flex gap-2"><Button variant="secondary" size="sm" className="min-h-11" disabled={step === 0} onClick={() => setStep(s => s - 1)}><ArrowLeft size={16} aria-hidden="true" />Back</Button>
        <Button variant="secondary" size="sm" className="min-h-11" disabled={step === STEPS.length - 1} onClick={() => setStep(s => s + 1)}>Next<ArrowRight size={16} aria-hidden="true" /></Button></div>
      <div className="flex items-center gap-3">{dirty ? <span className="text-xs font-medium text-amber-700" role="status">Unsaved changes</span> : q ? <span className="text-xs text-slate-500">Saved</span> : null}
        {editable ? <Button size="sm" className="min-h-11" disabled={busy || !data.customer.name.trim()} onClick={() => void save()}>{busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}{q ? 'Save draft' : 'Create draft'}</Button> : null}</div>
    </div>
  </div>;
}
