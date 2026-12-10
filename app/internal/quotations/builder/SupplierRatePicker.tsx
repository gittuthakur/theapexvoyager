'use client';
import { useState } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { tripDuration } from '@/lib/quotation/itinerary';
import { AVAILABILITY_LABEL, type AvailabilityState } from '@/lib/supplier/types';
import { REASON_TEXT, type IneligibleReason } from '@/lib/supplier/rates';
import { api, errorText, inr } from '../quotationClient';
import { Badge, Card, Grid, Num, Text } from './forms';
import type { StepProps } from './types';

/**
 * Internal supplier-rate comparison + import. Imports a SUPPLIER-LINKED line: the server re-derives every
 * supplier-cost field from the cited rate on save, and the customer price is recomputed server-side.
 * Nothing shown here is ever customer-facing.
 */
export function SupplierRatePicker({ kind, data, update }: StepProps & { kind: 'hotel' | 'transport' }) {
  const dur = tripDuration(data.trip.startDate, data.trip.endDate);
  const [destination, setDestination] = useState(data.trip.finalDestination); const [from, setFrom] = useState(data.trip.startDate);
  const [len, setLen] = useState(kind === 'hotel' ? dur?.nights ?? 1 : dur?.days ?? 1); const [qty, setQty] = useState(kind === 'hotel' ? data.trip.rooms : 1); const [km, setKm] = useState<number | null>(null);
  const [rows, setRows] = useState<any[] | null>(null); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(''); const [info, setInfo] = useState('');
  const search = async () => {
    setBusy(true); setMsg(''); setInfo(''); setRows(null);
    const p = new URLSearchParams({ kind, destination, from, ...(kind === 'hotel' ? { nights: String(len), rooms: String(qty) } : { days: String(len), vehicles: String(qty) }), ...(km ? { estimatedKm: String(km) } : {}) });
    const r = await api(`/api/internal/supplier-management/search?${p}`); setBusy(false);
    if (r.ok) setRows(r.data.results); else setMsg(errorText(r));
  };
  const importRow = async (rateId: string) => {
    setMsg(''); setInfo('');
    const r = await api('/api/internal/supplier-management/import', { method: 'POST', body: JSON.stringify({ rateId, from, ...(kind === 'hotel' ? { nights: len, rooms: qty } : { days: len, vehicles: qty }), ...(km ? { estimatedKm: km } : {}) }) });
    if (!r.ok) { setMsg(errorText(r)); return; }
    const line = r.data.import.line;
    update(d => (kind === 'hotel' ? { ...d, hotels: [...d.hotels, line] } : { ...d, transport: [...d.transport, line] }));
    setInfo(`Imported. ${(r.data.import.warnings as string[]).join(' ')} Save the draft to recalculate the price.`);
  };
  return <Card title="Supplier rates (internal)" subtitle="Search your verified suppliers by destination and compare current rates for these dates. A supplier rate is not confirmed availability — check availability on the supplier's page.">
    <Grid cols={4}>
      <Text id={`sp-dest-${kind}`} label="Destination *" value={destination} maxLength={120} onChange={setDestination} />
      <Text id={`sp-from-${kind}`} label={kind === 'hotel' ? 'Check-in date *' : 'First day *'} type="date" value={from} onChange={setFrom} />
      <Num id={`sp-len-${kind}`} label={kind === 'hotel' ? 'Nights' : 'Days'} min={1} step="1" value={len} onChange={v => setLen(v ?? 1)} />
      <Num id={`sp-qty-${kind}`} label={kind === 'hotel' ? 'Rooms' : 'Vehicles'} min={1} step="1" value={qty} onChange={v => setQty(v ?? 1)} />
      {kind === 'transport' ? <Num id="sp-km" label="Estimated km (per-km rates only)" nullable value={km} onChange={setKm} /> : null}
    </Grid>
    <div className="mt-3 flex flex-wrap items-center gap-3"><Button type="button" size="sm" className="min-h-11" disabled={busy || !destination.trim() || !from} onClick={() => void search()}><Search size={16} aria-hidden="true" />{busy ? 'Searching…' : 'Compare supplier rates'}</Button>
      <span role="status" aria-live="polite" className="text-sm text-slate-700">{info}</span></div>
    {msg ? <p role="alert" className="mt-2 text-sm text-rose-700">{msg}</p> : null}
    {rows && rows.length === 0 ? <p className="mt-3 text-sm text-slate-600">No supplier rates found for this destination. You can still add a line manually below.</p> : null}
    {rows?.length ? <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">{rows.map(r => <li key={r.rateId} className="min-w-0 p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="break-words font-semibold">{r.supplierName} <span className="font-normal text-slate-600">({r.supplierCode})</span></p><p className="break-words text-slate-700">{r.label}</p><p className="text-xs text-slate-600">Valid {r.validFrom} → {r.validTo}{r.seasonLabel ? ` · ${r.seasonLabel}` : ''}</p></div>
        <div className="text-right">{r.eligible ? <p className="text-base font-bold tabular-nums">{inr(r.totalCost)}</p> : <Badge tone="rose">Not usable</Badge>}</div></div>
      <div className="mt-2 flex flex-wrap items-center gap-2"><Badge tone={r.availability.status === 'confirmed' ? 'green' : r.availability.status === 'unavailable' ? 'rose' : 'amber'}>{AVAILABILITY_LABEL[r.availability.status as AvailabilityState]}</Badge>
        {r.availability.stale ? <Badge tone="amber">Answer is old</Badge> : null}
        {r.reasons.map((x: IneligibleReason) => <Badge key={x} tone="rose">{REASON_TEXT[x]}</Badge>)}
        {r.eligible ? <Button type="button" size="sm" variant="secondary" className="ml-auto min-h-11" onClick={() => void importRow(r.rateId)}>Import into quotation</Button> : null}</div>
      {r.warnings.length ? <p className="mt-1 text-xs text-slate-600">{r.warnings.join(' · ')}</p> : null}
    </li>)}</ul> : null}
  </Card>;
}
