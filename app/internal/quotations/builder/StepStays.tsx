'use client';
import { useEffect, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { hotelLineCostPaise } from '@/lib/quotation/pricing';
import { AVAILABILITY_STATUSES, MEAL_PLANS, STAY_SOURCES, type HotelLine } from '@/lib/quotation/types';
import { api, blankHotel, inr } from '../quotationClient';
import { MEAL_LABELS } from './StepItinerary';
import { Badge, Card, Grid, Num, Pick, RemoveButton, Text } from './forms';
import { SupplierRatePicker } from './SupplierRatePicker';
import type { StepProps } from './types';

const SOURCE_LABEL: Record<HotelLine['source'], string> = { verified_supplier: 'Verified supplier property', catalogue_listing: 'Catalogue listing', manual_entry: 'Manual entry' };
type Hit = { name: string; destination: string; category: string };

export function StepStays({ data, update }: StepProps) {
  const [q, setQ] = useState(''); const [hits, setHits] = useState<Hit[]>([]); const [searching, setSearching] = useState(false); const [searchError, setSearchError] = useState('');
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); setSearchError(''); return; }
    const t = setTimeout(async () => {
      setSearching(true);
      const r = await api<{ hotels: Hit[] }>(`/api/internal/quotations/catalogue?q=${encodeURIComponent(q.trim())}`);
      setSearching(false); setHits(r.ok ? r.data.hotels : []); setSearchError(r.ok ? '' : 'Catalogue search failed');
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const lineMode = data.pricingConfig.mode === 'line_prices';
  const setHotel = (i: number, p: Partial<HotelLine>) => update(d => ({ ...d, hotels: d.hotels.map((h, j) => (j === i ? { ...h, ...p } : h)) }));
  return <div className="space-y-4">
    <SupplierRatePicker kind="hotel" data={data} update={update} />
    <Card title="Find a stay" subtitle="Search results are catalogue listings only. They are not verified partners, carry no supplier rate, and availability is not confirmed.">
      <div className="relative"><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
        <input aria-label="Search the stays catalogue" className="min-h-11 w-full rounded-xl border border-slate-400 bg-slate-50 py-2.5 pl-9 pr-3 text-sm" placeholder="Search property or destination…" value={q} onChange={e => setQ(e.target.value)} /></div>
      <p className="mt-2 text-xs text-slate-600" role="status" aria-live="polite">{searching ? 'Searching…' : searchError || (q.trim().length >= 2 && !hits.length ? 'No catalogue matches. You can still add a stay manually.' : '')}</p>
      {hits.length ? <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">{hits.map((h, i) => <li key={i} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><span className="min-w-0 break-words"><strong>{h.name}</strong> · {h.destination} <Badge tone="slate">Catalogue listing</Badge></span>
        <Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => update(d => ({ ...d, hotels: [...d.hotels, blankHotel({ source: 'catalogue_listing', propertyName: h.name, destination: h.destination, rooms: d.trip.rooms })] }))}>Add</Button></li>)}</ul> : null}
      <div className="mt-3"><Button type="button" size="sm" className="min-h-11" onClick={() => update(d => ({ ...d, hotels: [...d.hotels, blankHotel({ rooms: d.trip.rooms })] }))}><Plus size={16} aria-hidden="true" />Add stay manually</Button></div>
    </Card>
    {data.hotels.length === 0 ? <Card><p className="text-sm text-slate-600">No stays added yet.</p></Card> : null}
    {data.hotels.map((h, i) => {
      const cost = hotelLineCostPaise(h) / 100; const locked = !!h.supplierLink;
      return <Card key={h.id} title={h.propertyName || `Stay ${i + 1}`} action={<RemoveButton label={`Remove stay ${i + 1}`} onClick={() => update(d => ({ ...d, hotels: d.hotels.filter((_, j) => j !== i), days: d.days.map(day => (day.hotelLineId === h.id ? { ...day, hotelLineId: '' } : day)) }))} />}>
        <div className="mb-3 flex flex-wrap gap-2"><Badge tone={h.source === 'verified_supplier' ? 'green' : 'slate'}>{SOURCE_LABEL[h.source]}</Badge>{locked ? <Badge tone="blue">Supplier-linked ({h.supplierLink?.supplierCode}) — rate set by the server</Badge> : null}
          <Badge tone={h.availability === 'confirmed_by_supplier' ? 'green' : 'amber'}>{h.availability === 'confirmed_by_supplier' ? 'Availability confirmed by supplier' : 'Availability not confirmed'}</Badge></div>
        <Grid cols={3}>
          <Text id={`h-name-${i}`} label="Property name *" value={h.propertyName} maxLength={200} disabled={locked} onChange={v => setHotel(i, { propertyName: v })} />
          <Text id={`h-dest-${i}`} label="Destination" value={h.destination} maxLength={120} disabled={locked} onChange={v => setHotel(i, { destination: v })} />
          <Text id={`h-room-${i}`} label="Room category" value={h.roomCategory} maxLength={100} disabled={locked} onChange={v => setHotel(i, { roomCategory: v })} />
          <Num id={`h-rooms-${i}`} label="Rooms" min={1} step="1" value={h.rooms} onChange={v => setHotel(i, { rooms: v ?? 1 })} />
          <Num id={`h-nights-${i}`} label="Nights" min={1} step="1" value={h.nights} onChange={v => setHotel(i, { nights: v ?? 1 })} />
          <Pick id={`h-meal-${i}`} disabled={locked} label="Meal plan" value={h.mealPlan} onChange={v => setHotel(i, { mealPlan: v })} options={MEAL_PLANS.map(m => [m, MEAL_LABELS[m]] as const)} />
          <Num id={`h-rate-${i}`} disabled={locked} label="Supplier cost per room per night (₹) — internal" value={h.supplierRatePerRoomNight} onChange={v => setHotel(i, { supplierRatePerRoomNight: v ?? 0 })} hint="Enter only a rate you have actually been quoted." />
          {lineMode ? <Num id={`h-cp-${i}`} label="Customer selling price, whole line (₹)" nullable value={h.customerPrice} onChange={v => setHotel(i, { customerPrice: v })} /> : null}
          <Pick id={`h-src-${i}`} disabled={locked} label="Source" value={h.source} onChange={v => setHotel(i, { source: v, availability: v === 'verified_supplier' ? h.availability : 'not_confirmed' })} options={STAY_SOURCES.map(s => [s, SOURCE_LABEL[s]] as const)} />
          <Text id={`h-ref-${i}`} disabled={locked} label={h.source === 'verified_supplier' ? 'Supplier reference *' : 'Supplier reference'} value={h.supplierReference} maxLength={100} onChange={v => setHotel(i, { supplierReference: v })} />
          <Pick id={`h-av-${i}`} disabled={locked} label="Availability" value={h.availability} onChange={v => setHotel(i, { availability: v })} options={AVAILABILITY_STATUSES.map(s => [s, s === 'confirmed_by_supplier' ? 'Confirmed by supplier' : 'Not confirmed'] as const)} />
        </Grid>
        {locked ? <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-600"><span>Rate and availability come from supplier {h.supplierLink?.supplierCode} for {h.supplierLink?.windowFrom} → {h.supplierLink?.windowTo}. To change them, unlink and enter a manual line.</span><a className="min-h-11 inline-flex items-center text-apex-700 underline" href={`/internal/supplier-management/${h.supplierLink?.supplierId}`}>Open supplier record</a><Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => setHotel(i, { supplierLink: undefined, source: 'manual_entry', availability: 'not_confirmed', supplierReference: '' })}>Unlink supplier</Button></div> : null}
        <p className="mt-3 text-sm text-slate-700">Line supplier cost: <strong>{inr(cost)}</strong> <span className="text-xs text-slate-500">(rooms × nights × rate)</span></p>
        {h.availability === 'confirmed_by_supplier' && (h.source !== 'verified_supplier' || !h.supplierReference) ? <p role="alert" className="mt-2 text-sm text-rose-700">Confirmed availability needs a verified supplier property and a supplier reference.</p> : null}
      </Card>;
    })}
  </div>;
}
