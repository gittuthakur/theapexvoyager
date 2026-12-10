'use client';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { moveDay, renumberDays, tripDuration } from '@/lib/quotation/itinerary';
import { MEAL_PLANS } from '@/lib/quotation/types';
import { blankDay } from '../quotationClient';
import { Area, Card, Check, Grid, LinesArea, Num, Pick, Text } from './forms';
import type { StepProps } from './types';

export const MEAL_LABELS: Record<(typeof MEAL_PLANS)[number], string> = { none: 'None', EP: 'Room only (EP)', CP: 'Breakfast (CP)', MAP: 'Breakfast + dinner (MAP)', AP: 'All meals (AP)' };

export function StepItinerary({ data, update }: StepProps) {
  const { days, trip, hotels, stops } = data;
  const duration = tripDuration(trip.startDate, trip.endDate);
  const setDays = (fn: (d: typeof days) => typeof days) => update(d => ({ ...d, days: renumberDays(fn(d.days), d.trip.startDate) }));
  const setDay = (i: number, p: Partial<(typeof days)[number]>) => setDays(ds => ds.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const generate = () => setDays(ds => {
    const total = duration?.days ?? 0;
    return [...ds, ...Array.from({ length: Math.max(0, total - ds.length) }, (_, k) => {
      const date = new Date(Date.parse(`${trip.startDate}T00:00:00Z`) + (ds.length + k) * 86_400_000).toISOString().slice(0, 10);
      const stop = stops.find(s => s.arrivalDate <= date && date <= s.departureDate);
      return { ...blankDay(), destination: stop?.name ?? '' };
    })];
  });
  if (!duration) return <Card><p className="text-sm text-slate-700">Enter valid travel start and end dates in step 1 to build the day-wise itinerary.</p></Card>;
  return <div className="space-y-4">
    <Card title={`Day-wise itinerary (${days.length} of ${duration.days} days)`} subtitle="Day numbers and dates follow the order and the travel start date. Distances are never auto-filled — enter one only if you have verified it."
      action={<div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="secondary" className="min-h-11" disabled={days.length >= duration.days} onClick={generate}>Generate day slots</Button><Button type="button" size="sm" className="min-h-11" disabled={days.length >= duration.days} onClick={() => setDays(ds => [...ds, blankDay()])}><Plus size={16} aria-hidden="true" />Add day</Button></div>}>
      {days.length === 0 ? <p className="text-sm text-slate-600">No days yet. Use “Generate day slots” to create one per travel day.</p> : null}
    </Card>
    {days.map((day, i) => <Card key={i} title={`Day ${day.dayNumber} · ${day.date}`} action={<div className="flex gap-2">
      <Button type="button" variant="secondary" size="sm" className="min-h-11 min-w-11 px-2" disabled={i === 0} aria-label={`Move day ${day.dayNumber} up`} onClick={() => update(d => ({ ...d, days: moveDay(d.days, i, -1, d.trip.startDate) }))}><ArrowUp size={16} /></Button>
      <Button type="button" variant="secondary" size="sm" className="min-h-11 min-w-11 px-2" disabled={i === days.length - 1} aria-label={`Move day ${day.dayNumber} down`} onClick={() => update(d => ({ ...d, days: moveDay(d.days, i, 1, d.trip.startDate) }))}><ArrowDown size={16} /></Button>
      <Button type="button" variant="secondary" size="sm" className="min-h-11 min-w-11 px-2" aria-label={`Delete day ${day.dayNumber}`} onClick={() => setDays(ds => ds.filter((_, j) => j !== i))}><Trash2 size={16} /></Button></div>}>
      <Grid cols={3}>
        <Text id={`d-start-${i}`} label="Starting location" value={day.startLocation} maxLength={120} onChange={v => setDay(i, { startLocation: v })} />
        <Text id={`d-dest-${i}`} label="Destination" value={day.destination} maxLength={120} onChange={v => setDay(i, { destination: v })} />
        <Text id={`d-route-${i}`} label="Route" value={day.route} maxLength={300} onChange={v => setDay(i, { route: v })} />
        <Num id={`d-km-${i}`} label="Distance (km)" nullable value={day.distanceKm} onChange={v => setDay(i, { distanceKm: v, distanceVerified: v === null ? false : day.distanceVerified })} />
        <Text id={`d-dur-${i}`} label="Approx. travel time" value={day.durationText} maxLength={60} onChange={v => setDay(i, { durationText: v })} />
        <Check id={`d-ver-${i}`} label="Distance verified (shown to customer only if ticked)" checked={day.distanceVerified} onChange={v => setDay(i, { distanceVerified: v && day.distanceKm !== null })} />
        <Pick id={`d-hotel-${i}`} label="Stay" value={day.hotelLineId} onChange={v => setDay(i, { hotelLineId: v })} options={[['', 'No stay selected'], ...hotels.map(h => [h.id, h.propertyName || 'Unnamed stay'] as const)]} />
        <Pick id={`d-meal-${i}`} label="Meal plan" value={day.mealPlan} onChange={v => setDay(i, { mealPlan: v })} options={MEAL_PLANS.map(m => [m, MEAL_LABELS[m]] as const)} />
        <Text id={`d-trans-${i}`} label="Transport details" value={day.transportDetails} maxLength={300} onChange={v => setDay(i, { transportDetails: v })} />
      </Grid>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <LinesArea id={`d-act-${i}`} label="Activities and sightseeing (one per line)" max={20} value={day.activities} onChange={v => setDay(i, { activities: v })} />
        <Area id={`d-desc-${i}`} label="Customer-facing description" rows={4} maxLength={2000} value={day.description} onChange={v => setDay(i, { description: v })} />
      </div>
      <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3"><Area id={`d-int-${i}`} label="Internal operational notes — never shown to the customer" rows={2} maxLength={2000} value={day.internalNotes} onChange={v => setDay(i, { internalNotes: v })} /></div>
    </Card>)}
  </div>;
}
