'use client';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { tripDuration } from '@/lib/quotation/itinerary';
import { TRIP_TYPES } from '@/lib/quotation/types';
import { Area, Card, Grid, Num, Pick, RemoveButton, Text } from './forms';
import type { StepProps } from './types';

const TRIP_LABELS: Record<(typeof TRIP_TYPES)[number], string> = { one_way: 'One Way', round_trip: 'Round Trip', multi_city: 'Multi City' };

export function StepCustomerTrip({ data, update }: StepProps) {
  const { customer, trip, stops } = data;
  const duration = tripDuration(trip.startDate, trip.endDate);
  const setTrip = (p: Partial<typeof trip>) => update(d => ({ ...d, trip: { ...d.trip, ...p } }));
  const setStop = (i: number, p: Partial<(typeof stops)[number]>) => update(d => ({ ...d, stops: d.stops.map((s, j) => (j === i ? { ...s, ...p } : s)) }));
  return <div className="space-y-4">
    <Card title="Customer" subtitle="Prefilled from the CRM lead when one is linked. Changes here never overwrite the lead.">
      <Grid cols={3}>
        <Text id="c-name" label="Customer name *" value={customer.name} maxLength={200} onChange={v => update(d => ({ ...d, customer: { ...d.customer, name: v } }))} />
        <Text id="c-phone" label="Phone" type="tel" value={customer.phone} maxLength={30} onChange={v => update(d => ({ ...d, customer: { ...d.customer, phone: v } }))} />
        <Text id="c-email" label="Email" type="email" value={customer.email} maxLength={200} onChange={v => update(d => ({ ...d, customer: { ...d.customer, email: v } }))} />
      </Grid>
    </Card>
    <Card title="Trip details">
      <Grid cols={3}>
        <Pick id="t-type" label="Trip type" value={trip.tripType} onChange={v => setTrip({ tripType: v })} options={TRIP_TYPES.map(t => [t, TRIP_LABELS[t]] as const)} />
        <Text id="t-from" label="Starting destination" value={trip.startingDestination} maxLength={120} onChange={v => setTrip({ startingDestination: v })} />
        <Text id="t-to" label="Final destination" value={trip.finalDestination} maxLength={120} onChange={v => setTrip({ finalDestination: v })} />
        <Text id="t-start" label="Travel start date" type="date" value={trip.startDate} onChange={v => setTrip({ startDate: v })} />
        <Text id="t-end" label="Travel end date" type="date" value={trip.endDate} onChange={v => setTrip({ endDate: v })} />
        <div className="flex min-w-0 items-end"><p className="rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-700" aria-live="polite">{duration ? <><strong>{duration.nights}</strong> nights / <strong>{duration.days}</strong> days</> : 'Enter valid dates to see duration'}</p></div>
        <Num id="t-adults" label="Adults" min={1} step="1" value={trip.adults} onChange={v => setTrip({ adults: v ?? 1 })} />
        <Num id="t-children" label="Children" step="1" value={trip.children} onChange={v => setTrip({ children: v ?? 0 })} />
        <Num id="t-rooms" label="Rooms" min={1} step="1" value={trip.rooms} onChange={v => setTrip({ rooms: v ?? 1 })} />
        <Text id="t-style" label="Travel style" value={trip.travelStyle} maxLength={100} onChange={v => setTrip({ travelStyle: v })} />
        <Text id="t-budget" label="Budget range" value={trip.budgetRange} maxLength={100} onChange={v => setTrip({ budgetRange: v })} />
      </Grid>
      <div className="mt-3"><Area id="t-special" label="Special requirements and notes" value={trip.specialRequirements} maxLength={2000} onChange={v => setTrip({ specialRequirements: v })} /></div>
    </Card>
    <Card title="Destination stops" subtitle={trip.tripType === 'multi_city' ? 'Multi City needs 2 to 4 stops. Each stop keeps its own arrival and departure dates.' : 'Add 1 to 4 stops.'}
      action={<Button type="button" size="sm" variant="secondary" className="min-h-11" disabled={stops.length >= 4} onClick={() => update(d => ({ ...d, stops: [...d.stops, { name: '', arrivalDate: d.stops[d.stops.length - 1]?.departureDate ?? d.trip.startDate, departureDate: d.trip.endDate }] }))}><Plus size={16} aria-hidden="true" />Add stop</Button>}>
      {stops.length ? <ol className="space-y-3">{stops.map((stop, i) => <li key={i} className="grid min-w-0 gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1.4fr_1fr_1fr_auto] sm:items-end">
        <Text id={`s-name-${i}`} label={`Stop ${i + 1} destination`} value={stop.name} maxLength={120} onChange={v => setStop(i, { name: v })} />
        <Text id={`s-arr-${i}`} label="Arrival" type="date" value={stop.arrivalDate} onChange={v => setStop(i, { arrivalDate: v })} />
        <Text id={`s-dep-${i}`} label="Departure" type="date" value={stop.departureDate} onChange={v => setStop(i, { departureDate: v })} />
        <RemoveButton label={`Remove stop ${i + 1}`} onClick={() => update(d => ({ ...d, stops: d.stops.filter((_, j) => j !== i) }))} />
      </li>)}</ol> : <p className="text-sm text-slate-600">No stops yet.</p>}
    </Card>
  </div>;
}
