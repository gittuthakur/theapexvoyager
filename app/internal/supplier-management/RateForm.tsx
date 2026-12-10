'use client';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { MEAL_PLANS, VEHICLE_CATEGORIES } from '@/lib/quotation/types';
import { OCCUPANCIES, TRANSPORT_RATE_BASES } from '@/lib/supplier/types';
import { Area, Card, Grid, Num, Pick, RemoveButton, Text } from '../quotations/builder/forms';
import { api, errorText } from './supplierClient';

const catsFor = (type: string): readonly string[] => (type === 'self_drive' ? ['Self-drive car'] : type === 'bike_rental' ? ['Bike rental'] : VEHICLE_CATEGORIES.filter(c => c !== 'Self-drive car' && c !== 'Bike rental'));
export const blankRate = (supplier: any): any => (supplier.type === 'hotel'
  ? { kind: 'hotel', destination: supplier.properties?.[0]?.destination ?? '', seasonLabel: '', validFrom: '', validTo: '', blackoutDates: [], supplierReference: '', notes: '', hotel: { propertyId: supplier.properties?.[0]?.id ?? '', roomCategory: supplier.properties?.[0]?.roomCategories?.[0]?.name ?? '', occupancy: 'double', mealPlan: 'none', netRatePerRoomNight: 0, sellingRatePerRoomNight: null }, transport: null }
  : { kind: 'transport', destination: supplier.operatingLocations?.[0] ?? '', seasonLabel: '', validFrom: '', validTo: '', blackoutDates: [], supplierReference: '', notes: '', hotel: null, transport: { categoryLabel: '', quoteCategory: catsFor(supplier.type)[0], vehicleModel: '', seating: 4, rateBasis: 'per_day', ratePerDay: null, ratePerKm: null, fixedRouteAmount: null, route: '', extraKmRate: 0, driverAllowancePerDay: 0, tollParkingPerTrip: 0 } });
export const rateToInput = (r: any) => ({ kind: r.kind, destination: r.destination, seasonLabel: r.seasonLabel, validFrom: r.validFrom, validTo: r.validTo, blackoutDates: r.blackoutDates, supplierReference: r.supplierReference, notes: r.notes, hotel: r.hotel, transport: r.transport });

export function RateForm({ supplier, initial, recordVersion, rateId, onDone, onCancel }: { supplier: any; initial: any; recordVersion?: number; rateId?: string; onDone: () => void; onCancel: () => void }) {
  const [r, setR] = useState<any>(initial); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const set = (p: any) => setR((x: any) => ({ ...x, ...p })); const setH = (p: any) => setR((x: any) => ({ ...x, hotel: { ...x.hotel, ...p } })); const setT = (p: any) => setR((x: any) => ({ ...x, transport: { ...x.transport, ...p } }));
  const prop = supplier.properties?.find((p: any) => p.id === r.hotel?.propertyId);
  const save = async () => {
    setBusy(true); setError('');
    const res = rateId ? await api(`/api/internal/supplier-management/${supplier.id}/rates/${rateId}`, { method: 'PUT', body: JSON.stringify({ recordVersion, rate: r }) }) : await api(`/api/internal/supplier-management/${supplier.id}/rates`, { method: 'POST', body: JSON.stringify({ rate: r }) });
    setBusy(false); if (res.ok) onDone(); else setError(errorText(res));
  };
  return <Card title={rateId ? 'Edit rate' : 'Add rate'} subtitle="Net rates are what the supplier charges you (internal). A rate does not mean the service is available — track availability separately.">
    <Grid cols={3}>
      <Text id="rt-dest" label="Destination *" value={r.destination} maxLength={120} onChange={v => set({ destination: v })} />
      <Text id="rt-season" label="Season label" value={r.seasonLabel} maxLength={80} onChange={v => set({ seasonLabel: v })} />
      <Text id="rt-ref" label="Supplier reference (quote no.)" value={r.supplierReference} maxLength={100} onChange={v => set({ supplierReference: v })} />
      <Text id="rt-from" label="Valid from *" type="date" value={r.validFrom} onChange={v => set({ validFrom: v })} />
      <Text id="rt-to" label="Valid to *" type="date" value={r.validTo} onChange={v => set({ validTo: v })} />
    </Grid>
    {r.kind === 'hotel' ? <div className="mt-3"><Grid cols={3}>
      <Pick id="rt-prop" label="Property *" value={r.hotel.propertyId} onChange={v => { const p = supplier.properties.find((x: any) => x.id === v); setH({ propertyId: v, roomCategory: p?.roomCategories?.[0]?.name ?? '' }); if (p) set({ destination: p.destination }); }} options={[['', 'Select property'], ...(supplier.properties ?? []).map((p: any) => [p.id, p.name] as const)] as ReadonlyArray<readonly [string, string]>} />
      <Pick id="rt-room" label="Room category *" value={r.hotel.roomCategory} onChange={v => setH({ roomCategory: v })} options={[['', 'Select room'], ...(prop?.roomCategories ?? []).map((x: any) => [x.name, x.name] as const)] as ReadonlyArray<readonly [string, string]>} />
      <Pick id="rt-occ" label="Occupancy" value={r.hotel.occupancy} onChange={v => setH({ occupancy: v })} options={OCCUPANCIES.map(o => [o, o] as const)} />
      <Pick id="rt-meal" label="Meal plan" value={r.hotel.mealPlan} onChange={v => setH({ mealPlan: v })} options={MEAL_PLANS.map(m => [m, m] as const)} />
      <Num id="rt-net" label="Supplier net rate / room / night (₹) *" value={r.hotel.netRatePerRoomNight} onChange={v => setH({ netRatePerRoomNight: v ?? 0 })} />
      <Num id="rt-sell" label="Selling rate reference (₹, optional)" nullable value={r.hotel.sellingRatePerRoomNight} onChange={v => setH({ sellingRatePerRoomNight: v })} hint="Informational. Quotations are priced by the margin engine, not this." />
    </Grid>{!supplier.properties?.length ? <p className="mt-2 text-sm text-amber-700">Add a property (with room categories) on the Profile tab first.</p> : null}</div> : <div className="mt-3"><Grid cols={3}>
      <Text id="rt-cat" label="Category label * (e.g. Innova, Scooty)" value={r.transport.categoryLabel} maxLength={80} onChange={v => setT({ categoryLabel: v })} />
      <Pick id="rt-qcat" label="Quotation category" value={r.transport.quoteCategory} onChange={v => setT({ quoteCategory: v })} options={catsFor(supplier.type).map(c => [c, c] as const)} />
      <Text id="rt-model" label="Vehicle model" value={r.transport.vehicleModel} maxLength={100} onChange={v => setT({ vehicleModel: v })} />
      <Num id="rt-seat" label="Seating capacity" min={1} step="1" value={r.transport.seating} onChange={v => setT({ seating: v ?? 1 })} />
      <Pick id="rt-basis" label="Rate basis" value={r.transport.rateBasis} onChange={v => setT({ rateBasis: v })} options={TRANSPORT_RATE_BASES.map(b => [b, b === 'per_day' ? 'Per day' : b === 'per_km' ? 'Per kilometre' : 'Fixed route'] as const)} />
      {r.transport.rateBasis === 'per_day' ? <Num id="rt-day" label="Rate per day (₹) *" nullable value={r.transport.ratePerDay} onChange={v => setT({ ratePerDay: v })} /> : null}
      {r.transport.rateBasis === 'per_km' ? <Num id="rt-km" label="Rate per km (₹) *" nullable value={r.transport.ratePerKm} onChange={v => setT({ ratePerKm: v })} /> : null}
      {r.transport.rateBasis === 'fixed_route' ? <><Text id="rt-route" label="Route *" value={r.transport.route} maxLength={300} onChange={v => setT({ route: v })} /><Num id="rt-fixed" label="Route amount (₹) *" nullable value={r.transport.fixedRouteAmount} onChange={v => setT({ fixedRouteAmount: v })} /></> : null}
      <Num id="rt-xkm" label="Extra km charge (₹/km)" value={r.transport.extraKmRate} onChange={v => setT({ extraKmRate: v ?? 0 })} />
      <Num id="rt-allow" label="Driver allowance (₹/day)" value={r.transport.driverAllowancePerDay} onChange={v => setT({ driverAllowancePerDay: v ?? 0 })} />
      <Num id="rt-toll" label="Toll + parking per trip (₹)" value={r.transport.tollParkingPerTrip} onChange={v => setT({ tollParkingPerTrip: v ?? 0 })} />
    </Grid></div>}
    <div className="mt-4"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold">Blackout dates</p><Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => set({ blackoutDates: [...r.blackoutDates, { from: '', to: '', reason: '' }] })}><Plus size={16} aria-hidden="true" />Add blackout</Button></div>
      {r.blackoutDates.map((b: any, i: number) => <div key={i} className="mt-2 grid min-w-0 gap-3 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end"><Text id={`bo-f-${i}`} label="From" type="date" value={b.from} onChange={v => set({ blackoutDates: r.blackoutDates.map((x: any, j: number) => (j === i ? { ...x, from: v } : x)) })} /><Text id={`bo-t-${i}`} label="To" type="date" value={b.to} onChange={v => set({ blackoutDates: r.blackoutDates.map((x: any, j: number) => (j === i ? { ...x, to: v } : x)) })} /><Text id={`bo-r-${i}`} label="Reason" value={b.reason} maxLength={200} onChange={v => set({ blackoutDates: r.blackoutDates.map((x: any, j: number) => (j === i ? { ...x, reason: v } : x)) })} /><RemoveButton label={`Remove blackout ${i + 1}`} onClick={() => set({ blackoutDates: r.blackoutDates.filter((_: any, j: number) => j !== i) })} /></div>)}</div>
    <div className="mt-3"><Area id="rt-notes" label="Notes (internal)" rows={2} value={r.notes} maxLength={2000} onChange={v => set({ notes: v })} /></div>
    {error ? <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p> : null}
    <div className="mt-4 flex flex-wrap gap-2"><Button className="min-h-11" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : rateId ? 'Save rate' : 'Add rate'}</Button><Button variant="secondary" className="min-h-11" onClick={onCancel}>Cancel</Button></div>
  </Card>;
}
