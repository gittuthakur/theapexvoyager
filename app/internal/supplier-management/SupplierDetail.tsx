'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { AVAILABILITY_TRANSITIONS } from '@/lib/supplier/availability';
import type { AvailabilityState } from '@/lib/supplier/types';
import { Area, Badge, Card, Grid, Pick, Text } from '../quotations/builder/forms';
import { blankRate, RateForm, rateToInput } from './RateForm';
import { fromApi, SupplierFields, toApi, type SupplierDraft } from './SupplierForm';
import { api, AVAIL_TONE, availLabel, dt, errorText, inr, STATUS_TONE, typeLabel } from './supplierClient';
import { SupplierRequestComposer } from './SupplierRequestComposer';

const TABS = [['profile', 'Profile'], ['rates', 'Rates'], ['availability', 'Availability'], ['history', 'History']] as const;
type Tab = (typeof TABS)[number][0];
const rateTitle = (r: any, s: any) => (r.kind === 'hotel' ? `${s.properties?.find((p: any) => p.id === r.hotel.propertyId)?.name ?? 'Property'} · ${r.hotel.roomCategory} · ${r.hotel.occupancy} · ${r.hotel.mealPlan}` : `${r.transport.categoryLabel}${r.transport.vehicleModel ? ` · ${r.transport.vehicleModel}` : ''} · ${r.transport.seating} seats · ${r.transport.rateBasis.replace('_', ' ')}${r.transport.route ? ` · ${r.transport.route}` : ''}`);
const rateAmount = (r: any) => (r.kind === 'hotel' ? `${inr(r.hotel.netRatePerRoomNight)} / room / night` : r.transport.rateBasis === 'per_day' ? `${inr(r.transport.ratePerDay)} / day` : r.transport.rateBasis === 'per_km' ? `${inr(r.transport.ratePerKm)} / km` : `${inr(r.transport.fixedRouteAmount)} / route`);

function Transition({ supplierId, a, onDone }: { supplierId: string; a: any; onDone: () => void }) {
  const next = AVAILABILITY_TRANSITIONS[a.status as AvailabilityState] ?? [];
  const options = next.filter(status => status !== 'inquiry_sent');
  const [to, setTo] = useState<string>(options[0] ?? 'available'); const [resp, setResp] = useState(''); const [ref, setRef] = useState(''); const [hold, setHold] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  if (options.length === 0) return null;
  const go = async () => { setBusy(true); setError(''); const r = await api(`/api/internal/supplier-management/${supplierId}/availability/${a.id}`, { method: 'PATCH', body: JSON.stringify({ recordVersion: a.recordVersion, to, supplierResponse: resp, confirmationReference: ref, holdUntil: hold }) }); setBusy(false); if (r.ok) { setResp(''); setRef(''); setHold(''); onDone(); } else setError(errorText(r)); };
  return <div className="mt-3 rounded-lg bg-slate-50 p-3">
    <Grid cols={3}><Pick id={`tr-to-${a.id}`} label="Change status to" value={to as 'confirmed'} onChange={setTo as (v: string) => void} options={options.map(s => [s, availLabel(s)] as const) as unknown as ReadonlyArray<readonly ['confirmed', string]>} />
      {to === 'confirmed' ? <Text id={`tr-ref-${a.id}`} label="Confirmation reference *" value={ref} maxLength={100} onChange={setRef} /> : null}
      {to === 'temporarily_held' ? <Text id={`tr-hold-${a.id}`} label="Hold until *" type="date" value={hold} onChange={setHold} /> : null}</Grid>
    <div className="mt-3"><Area id={`tr-resp-${a.id}`} label={a.status === 'confirmed' ? 'Cancellation reason / supplier response *' : 'What the supplier said (their words)'} rows={2} value={resp} maxLength={1000} onChange={setResp} /></div>
    {error ? <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p> : null}
    <Button size="sm" className="mt-3 min-h-11" disabled={busy} onClick={() => void go()}>{busy ? 'Saving…' : 'Update availability'}</Button>
  </div>;
}

export default function SupplierDetail({ id }: { id: string }) {
  const [data, setData] = useState<any>(null); const [error, setError] = useState(''); const [tab, setTab] = useState<Tab>('profile');
  const [draft, setDraft] = useState<SupplierDraft | null>(null); const [saveMsg, setSaveMsg] = useState(''); const [busy, setBusy] = useState(false);
  const [rateEdit, setRateEdit] = useState<{ initial: any; rateId?: string; version?: number } | null>(null);
  const [trackRate, setTrackRate] = useState(''); const [trackFrom, setTrackFrom] = useState(''); const [trackTo, setTrackTo] = useState(''); const [trackMsg, setTrackMsg] = useState('');
  const [note, setNote] = useState(''); const [noteMsg, setNoteMsg] = useState(''); const [statusMsg, setStatusMsg] = useState('');
  const load = useCallback(async () => { const r = await api(`/api/internal/supplier-management/${id}`); if (r.ok) { setData(r.data); setDraft(fromApi(r.data.supplier)); setError(''); } else setError(errorText(r)); }, [id]);
  useEffect(() => { void load(); }, [load]);
  if (error) return <div role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800"><p>{error}</p><Link className="mt-2 inline-block underline" href="/internal/supplier-management">Back to suppliers</Link></div>;
  if (!data || !draft) return <div role="status" aria-busy="true"><p className="sr-only">Loading supplier</p><Skeleton className="h-24 animate-none" /></div>;
  const s = data.supplier; const archived = s.status === 'archived';
  const saveProfile = async () => { setBusy(true); setSaveMsg(''); const r = await api(`/api/internal/supplier-management/${id}`, { method: 'PUT', body: JSON.stringify({ recordVersion: s.recordVersion, supplier: toApi(draft) }) }); setBusy(false); if (r.ok) { setSaveMsg('Saved'); await load(); } else setSaveMsg(errorText(r)); };
  const setStatus = async (to: 'active' | 'inactive' | 'archived') => {
    const u = data.usage; const warn = to !== 'active' && (u.quotations > 0 || u.activeRates > 0) ? ` It is linked to ${u.quotations} quotation(s) (${u.convertedQuotations} converted) and has ${u.activeRates} active rate(s); those records are kept, but it will no longer appear in quotation search.` : '';
    if (!window.confirm(`${to === 'active' ? 'Reactivate' : to === 'inactive' ? 'Deactivate' : 'Archive'} ${s.businessName}?${warn}`)) return;
    const r = await api(`/api/internal/supplier-management/${id}`, { method: 'PATCH', body: JSON.stringify({ action: 'set_status', status: to }) }); if (r.ok) { setStatusMsg(''); await load(); } else setStatusMsg(errorText(r));
  };
  const rateAction = async (rateId: string, action: 'archive' | 'restore') => { const r = await api(`/api/internal/supplier-management/${id}/rates/${rateId}`, { method: 'PATCH', body: JSON.stringify({ action }) }); if (r.ok) await load(); else setStatusMsg(errorText(r)); };
  const startTracking = async () => { setTrackMsg(''); const r = await api(`/api/internal/supplier-management/${id}/availability`, { method: 'POST', body: JSON.stringify({ rateId: trackRate, from: trackFrom, to: trackTo }) }); if (r.ok) { setTrackMsg('Tracking started'); await load(); } else setTrackMsg(errorText(r)); };
  const addNote = async () => { setNoteMsg(''); const r = await api(`/api/internal/supplier-management/${id}`, { method: 'PATCH', body: JSON.stringify({ action: 'add_event', kind: 'note', note }) }); if (r.ok) { setNote(''); await load(); } else setNoteMsg(errorText(r)); };
  const perf = data.history?.performance;

  return <div className="space-y-5">
    <header className="space-y-2"><Link href="/internal/supplier-management" className="text-sm text-apex-600 underline">← Suppliers</Link>
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h1 className="break-words text-2xl font-bold">{s.businessName}</h1><p className="mt-1 text-sm text-slate-600">{s.code} · {typeLabel(s.type)} · <Badge tone={STATUS_TONE[s.status]}>{s.status}</Badge></p></div>
        <div className="flex flex-wrap gap-2">{s.status === 'active' ? <Button size="sm" variant="secondary" className="min-h-11" onClick={() => void setStatus('inactive')}>Deactivate</Button> : <Button size="sm" variant="secondary" className="min-h-11" onClick={() => void setStatus('active')}>{archived ? 'Restore' : 'Reactivate'}</Button>}{!archived ? <Button size="sm" variant="secondary" className="min-h-11" onClick={() => void setStatus('archived')}>Archive</Button> : null}</div></div>
      <p className="text-xs text-slate-600">Linked to {data.usage.quotations} quotation(s), {data.usage.convertedQuotations} converted to booking. Suppliers are archived, never deleted.</p>
      {statusMsg ? <p role="alert" className="text-sm text-rose-700">{statusMsg}</p> : null}</header>
    <div role="tablist" aria-label="Supplier sections" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">{TABS.map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={tab === k} id={`dtab-${k}`} onClick={() => setTab(k)} className={`min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold ${tab === k ? 'border-apex-600 bg-apex-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{l}</button>)}</div>

    {tab === 'profile' ? <div role="tabpanel" aria-labelledby="dtab-profile" className="space-y-4">
      {archived ? <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Archived suppliers are read-only. Restore to edit.</p> : null}
      <fieldset disabled={archived} className="min-w-0"><SupplierFields d={draft} set={p => setDraft(x => (x ? { ...x, ...p } : x))} lockType /></fieldset>
      {!archived ? <div className="sticky bottom-3 flex flex-wrap items-center justify-end gap-3"><span role="status" className="text-sm text-slate-700">{saveMsg}</span><Button className="min-h-11" disabled={busy} onClick={() => void saveProfile()}>{busy ? 'Saving…' : 'Save profile'}</Button></div> : null}
    </div> : null}

    {tab === 'rates' ? <div role="tabpanel" aria-labelledby="dtab-rates" className="space-y-4">
      {s.type === 'other' ? <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Rates are supported for hotel, taxi, transport, self-drive and bike-rental suppliers.</p> : <>
        {!rateEdit && s.status === 'active' ? <div><Button className="min-h-11" onClick={() => setRateEdit({ initial: blankRate(s) })}><Plus size={16} aria-hidden="true" />Add rate</Button></div> : null}
        {s.status !== 'active' ? <p className="text-sm text-amber-800">Reactivate the supplier to add rates.</p> : null}
        {rateEdit ? <RateForm key={rateEdit.rateId ?? 'new'} supplier={s} initial={rateEdit.initial} rateId={rateEdit.rateId} recordVersion={rateEdit.version} onCancel={() => setRateEdit(null)} onDone={() => { setRateEdit(null); void load(); }} /> : null}
        {data.rates.length === 0 ? <p className="rounded-lg bg-slate-50 p-6 text-center text-sm text-slate-600">No active rates.</p> : null}
        <ul className="space-y-3">{data.rates.map((r: any) => <li key={r.id} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="break-words font-semibold">{rateTitle(r, s)}</p><p className="mt-1 text-sm text-slate-700">{r.destination} · {r.validFrom} → {r.validTo}{r.seasonLabel ? ` · ${r.seasonLabel}` : ''} · <strong>{rateAmount(r)}</strong> net</p></div>
            <div className="flex flex-wrap gap-2">{r.expired ? <Badge tone="rose">Expired — not a current rate</Badge> : r.notYetValid ? <Badge tone="blue">Starts later</Badge> : <Badge tone="green">Current</Badge>}<Badge tone="slate">v{r.recordVersion}</Badge></div></div>
          {r.blackoutDates.length ? <p className="mt-1 text-xs text-slate-600">Blackout: {r.blackoutDates.map((b: any) => `${b.from}–${b.to}`).join(', ')}</p> : null}
          <p className="mt-2 text-xs text-slate-600">A rate does not confirm availability. Updated {dt(r.updatedAt)} by {r.updatedBy}.</p>
          <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="secondary" className="min-h-11" onClick={() => setRateEdit({ initial: rateToInput(r), rateId: r.id, version: r.recordVersion })}>Edit</Button><Button size="sm" variant="secondary" className="min-h-11" onClick={() => void rateAction(r.id, 'archive')}>Archive</Button></div>
          {r.revisions.length ? <details className="mt-3 text-sm"><summary className="min-h-11 cursor-pointer py-2 font-semibold text-apex-700">Rate history ({r.revisions.length})</summary><ul className="mt-1 space-y-1 text-xs text-slate-700">{r.revisions.map((v: any) => <li key={v.version}>v{v.version} · {dt(v.at)} · changed by {v.by} · was {v.input.hotel ? inr(v.input.hotel.netRatePerRoomNight) : inr(v.input.transport.ratePerDay ?? v.input.transport.ratePerKm ?? v.input.transport.fixedRouteAmount)} · {v.input.validFrom} → {v.input.validTo}</li>)}</ul></details> : null}
        </li>)}</ul></>}
    </div> : null}

    {tab === 'availability' ? <div role="tabpanel" aria-labelledby="dtab-availability" className="space-y-4">
      <Card title="Track availability" subtitle="Pick a rate and the dates you are asking about. Status starts as “Not checked”; only an explicit update changes it."><Grid cols={3}>
        <Pick id="tk-rate" label="Rate" value={trackRate} onChange={setTrackRate} options={[['', 'Select a rate'], ...data.rates.map((r: any) => [r.id, rateTitle(r, s)] as const)] as ReadonlyArray<readonly [string, string]>} />
        <Text id="tk-from" label="From" type="date" value={trackFrom} onChange={setTrackFrom} /><Text id="tk-to" label="To" type="date" value={trackTo} onChange={setTrackTo} /></Grid>
        <div className="mt-3 flex flex-wrap items-center gap-3"><Button className="min-h-11" disabled={!trackRate || !trackFrom || !trackTo} onClick={() => void startTracking()}>Start tracking</Button><span role="status" className="text-sm text-slate-700">{trackMsg}</span></div></Card>
      {data.availability.length === 0 ? <p className="rounded-lg bg-slate-50 p-6 text-center text-sm text-slate-600">No availability records for this supplier.</p> : null}
      <ul className="space-y-3">{data.availability.map((a: any) => <li key={a.id} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{a.windowFrom} → {a.windowTo}</p><div className="flex flex-wrap gap-2"><Badge tone={AVAIL_TONE[a.effectiveStatus]}>{availLabel(a.effectiveStatus)}</Badge>{a.stale ? <Badge tone="amber">Last answer is old — re-check</Badge> : null}{a.holdExpired ? <Badge tone="rose">Hold expired</Badge> : null}</div></div>
        <p className="mt-1 break-words text-sm text-slate-700">{(() => { const r = data.rates.find((x: any) => x.id === a.rateId); return r ? rateTitle(r, s) : 'Archived rate'; })()}</p>
        <p className="mt-1 text-xs text-slate-600">Last checked {dt(a.lastCheckedAt)}{a.lastCheckedBy ? ` by ${a.lastCheckedBy}` : ''}{a.confirmationReference ? ` · confirmation ${a.confirmationReference}` : ''}{a.holdUntil ? ` · hold until ${a.holdUntil}` : ''}</p>
        {a.supplierResponse ? <p className="mt-1 break-words text-sm text-slate-800">Supplier response: “{a.supplierResponse}”</p> : null}
        {(() => {
          const linkedRate = data.rates.find((r: any) => r.id === a.rateId);
          const canEnquire = !!AVAILABILITY_TRANSITIONS[a.status as AvailabilityState]?.includes('inquiry_sent');
          return linkedRate && s.status === 'active' && canEnquire
            ? <SupplierRequestComposer supplier={s} rate={linkedRate} availability={a} onSent={() => void load()} />
            : null;
        })()}
        <Transition key={`${a.id}-${a.status}`} supplierId={id} a={a} onDone={() => void load()} />
        {a.history.length ? <details className="mt-3 text-sm"><summary className="min-h-11 cursor-pointer py-2 font-semibold text-apex-700">History ({a.history.length})</summary><ul className="mt-1 space-y-1 text-xs text-slate-700">{a.history.map((h: any, i: number) => <li key={i}>{dt(h.at)} · {availLabel(h.from)} → {availLabel(h.to)} · {h.by}{h.supplierResponse ? ` · “${h.supplierResponse}”` : ''}</li>)}</ul></details> : null}
      </li>)}</ul>
    </div> : null}

    {tab === 'history' ? <div role="tabpanel" aria-labelledby="dtab-history" className="space-y-4">
      <Card title="Activity counts" subtitle="Counts of recorded events only. There are no ratings or scores, and nothing is estimated.">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[['Enquiries sent', perf?.enquiriesSent], ['Availability responses', perf?.availabilityResponses], ['Confirmed services', perf?.confirmedServices], ['Cancelled services', perf?.cancelledServices]].map(([l, v]) => <div key={l as string} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-600">{l}</p><p className="text-xl font-semibold tabular-nums">{v ?? 0}</p></div>)}</div>
        <p className="mt-3 text-sm text-slate-700">Median response time: {perf?.medianResponseHours === null || perf?.medianResponseHours === undefined ? 'No data yet' : `${perf.medianResponseHours} h (from ${perf.responseTimeSamples} response${perf.responseTimeSamples === 1 ? '' : 's'})`}</p></Card>
      <Card title="Internal service note"><Area id="ev-note" label="Note (internal)" rows={2} value={note} maxLength={1000} onChange={setNote} /><div className="mt-3 flex flex-wrap items-center gap-3"><Button className="min-h-11" disabled={!note.trim()} onClick={() => void addNote()}>Add note</Button><span role="alert" className="text-sm text-rose-700">{noteMsg}</span></div></Card>
      <Card title="Recent activity">{(data.history?.events ?? []).length === 0 ? <p className="text-sm text-slate-600">No activity recorded.</p> : <ul className="divide-y divide-slate-100 text-sm">{data.history.events.map((e: any) => <li key={e.id} className="py-2"><span className="font-semibold">{e.kind.replace('_', ' ')}</span> · {dt(e.at)} · {e.by}{e.note ? <span className="block break-words text-slate-700">{e.note}</span> : null}</li>)}</ul>}</Card>
    </div> : null}
  </div>;
}
