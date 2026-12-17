'use client';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { transportLineCostPaise } from '@/lib/quotation/pricing';
import { AVAILABILITY_STATUSES, SUPPLIER_INVENTORY_ONLY_VEHICLES, VEHICLE_CATEGORIES, type TransportLine } from '@/lib/quotation/types';
import { blankTransport, inr } from '../quotationClient';
import { Badge, Card, Grid, Num, Pick, RemoveButton, Text } from './forms';
import { SupplierRatePicker } from './SupplierRatePicker';
import type { StepProps } from './types';

export function StepTransport({ data, update }: StepProps) {
  const lineMode = data.pricingConfig.mode === 'line_prices';
  const set = (i: number, p: Partial<TransportLine>) => update(d => ({ ...d, transport: d.transport.map((t, j) => (j === i ? { ...t, ...p } : t)) }));
  return <div className="space-y-4">
    <SupplierRatePicker kind="transport" data={data} update={update} />
    <Card title="Transport costing" subtitle="Use only supplier rates you have actually been quoted — nothing is pre-filled. Self-drive and bike rental can only be quoted from real supplier inventory."
      action={<Button type="button" size="sm" className="min-h-11" onClick={() => update(d => ({ ...d, transport: [...d.transport, { ...blankTransport(), days: Math.max(1, d.days.length || 1) }] }))}><Plus size={16} aria-hidden="true" />Add vehicle</Button>}>
      {data.transport.length === 0 ? <p className="text-sm text-slate-600">No transport added yet.</p> : null}
    </Card>
    {data.transport.map((t, i) => { const locked = !!t.supplierLink; return <Card key={t.id} title={`${t.vehicleCategory} × ${t.vehicleCount}`} action={<RemoveButton label={`Remove transport ${i + 1}`} onClick={() => update(d => ({ ...d, transport: d.transport.filter((_, j) => j !== i) }))} />}>
      {locked ? <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-slate-600"><Badge tone="blue">Supplier-linked ({t.supplierLink?.supplierCode}) — rate set by the server</Badge><Badge tone={t.availability === 'confirmed_by_supplier' ? 'green' : 'amber'}>{t.availability === 'confirmed_by_supplier' ? 'Supplier confirmed' : 'Availability to be confirmed'}</Badge><span>{t.supplierLink?.windowFrom} → {t.supplierLink?.windowTo}</span><a className="min-h-11 inline-flex items-center text-apex-700 underline" href={`/internal/supplier-management/${t.supplierLink?.supplierId}`}>Open supplier record</a><Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => set(i, { supplierLink: undefined, supplierReference: '' })}>Unlink supplier</Button></div> : null}
      <Grid cols={3}>
        <Pick id={`v-cat-${i}`} disabled={locked} label="Vehicle category" value={t.vehicleCategory as (typeof VEHICLE_CATEGORIES)[number]} onChange={v => set(i, { vehicleCategory: v })} options={VEHICLE_CATEGORIES.map(v => [v, v] as const)} />
        <Num id={`v-count-${i}`} label="Vehicle count" min={1} step="1" value={t.vehicleCount} onChange={v => set(i, { vehicleCount: v ?? 1 })} />
        <Num id={`v-days-${i}`} label="Number of days" min={1} step="1" value={t.days} onChange={v => set(i, { days: v ?? 1 })} />
        <Text id={`v-route-${i}`} label="Route" value={t.route} maxLength={300} onChange={v => set(i, { route: v })} />
        <Pick id={`v-basis-${i}`} disabled={locked} label="Rate basis" value={t.rateBasis} onChange={v => set(i, { rateBasis: v })} options={[['per_day', 'Per vehicle per day'], ['fixed', 'Fixed per vehicle (whole trip)']]} />
        <Num id={`v-rate-${i}`} disabled={locked} label="Supplier rate (₹) — internal" value={t.supplierRate} onChange={v => set(i, { supplierRate: v ?? 0 })} />
        <Num id={`v-xkm-${i}`} label="Extra kilometres" value={t.extraKm} onChange={v => set(i, { extraKm: v ?? 0 })} />
        <Num id={`v-xrate-${i}`} disabled={locked} label="Extra km rate (₹/km)" value={t.extraKmRate} onChange={v => set(i, { extraKmRate: v ?? 0 })} />
        <Num id={`v-allow-${i}`} disabled={locked} label="Driver allowance (₹/day)" value={t.driverAllowancePerDay} onChange={v => set(i, { driverAllowancePerDay: v ?? 0 })} />
        <Num id={`v-toll-${i}`} label="Parking / toll total (₹)" value={t.parkingTollTotal} onChange={v => set(i, { parkingTollTotal: v ?? 0 })} />
        <Text id={`v-ref-${i}`} disabled={locked} label={SUPPLIER_INVENTORY_ONLY_VEHICLES.includes(t.vehicleCategory) || t.availability === 'confirmed_by_supplier' ? 'Supplier reference *' : 'Supplier reference'} value={t.supplierReference} maxLength={100} onChange={v => set(i, { supplierReference: v })} />
        <Pick id={`v-availability-${i}`} disabled={locked} label="Availability" value={t.availability ?? 'not_confirmed'} onChange={v => set(i, { availability: v })} options={AVAILABILITY_STATUSES.map(s => [s, s === 'confirmed_by_supplier' ? 'Confirmed by supplier' : 'Not confirmed'] as const)} />
        {lineMode ? <Num id={`v-cp-${i}`} label="Customer selling price, whole line (₹)" nullable value={t.customerPrice} onChange={v => set(i, { customerPrice: v })} /> : null}
      </Grid>
      <p className="mt-3 text-sm text-slate-700">Line supplier cost: <strong>{inr(transportLineCostPaise(t) / 100)}</strong></p>
    </Card>; })}
  </div>;
}
