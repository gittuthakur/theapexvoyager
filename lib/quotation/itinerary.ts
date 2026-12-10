import { isValidCalendarDateISO } from '@/lib/dateValidation';
import type { QuoteDay, QuoteStop, QuoteTrip } from './types';

const DAY_MS = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

export const addDaysISO = (iso: string, days: number): string => new Date(utc(iso) + days * DAY_MS).toISOString().slice(0, 10);

export function tripDuration(startDate: string, endDate: string): { nights: number; days: number } | null {
  if (!isValidCalendarDateISO(startDate) || !isValidCalendarDateISO(endDate)) return null;
  const nights = Math.round((utc(endDate) - utc(startDate)) / DAY_MS);
  return nights >= 0 && nights <= 90 ? { nights, days: nights + 1 } : null;
}

/** Day numbers and dates are derived from position + trip start, so add/delete/reorder can never leave gaps or duplicates. */
export function renumberDays(days: QuoteDay[], startDate: string): QuoteDay[] {
  return days.map((day, index) => ({ ...day, dayNumber: index + 1, date: addDaysISO(startDate, index) }));
}

/** Move a day up (-1) or down (+1); out-of-range moves are a no-op. */
export function moveDay(days: QuoteDay[], index: number, direction: -1 | 1, startDate: string): QuoteDay[] {
  const target = index + direction;
  if (index < 0 || index >= days.length || target < 0 || target >= days.length) return renumberDays(days, startDate);
  const next = [...days];
  [next[index], next[target]] = [next[target], next[index]];
  return renumberDays(next, startDate);
}

/**
 * Multi-city stop dates. Each stop's arrival/departure is preserved as entered; they must be
 * valid, ordered, inside the trip window, and consecutive stops may not overlap in time.
 */
export function validateStops(trip: Pick<QuoteTrip, 'tripType' | 'startDate' | 'endDate'>, stops: QuoteStop[]): string[] {
  const errors: string[] = [];
  const min = trip.tripType === 'multi_city' ? 2 : 1;
  if (stops.length < min || stops.length > 4) errors.push(trip.tripType === 'multi_city' ? 'Multi City needs 2 to 4 destination stops' : 'Add 1 to 4 destination stops');
  let previousDeparture = trip.startDate;
  stops.forEach((stop, i) => {
    const label = `Stop ${i + 1}`;
    if (!stop.name.trim()) errors.push(`${label}: destination required`);
    if (!isValidCalendarDateISO(stop.arrivalDate) || !isValidCalendarDateISO(stop.departureDate)) { errors.push(`${label}: valid arrival and departure dates required`); return; }
    if (stop.departureDate < stop.arrivalDate) errors.push(`${label}: departure is before arrival`);
    if (stop.arrivalDate < trip.startDate || stop.departureDate > trip.endDate) errors.push(`${label}: dates fall outside the travel dates`);
    if (isValidCalendarDateISO(previousDeparture) && stop.arrivalDate < previousDeparture) errors.push(`${label}: overlaps the previous stop`);
    previousDeparture = stop.departureDate;
  });
  return errors;
}

export function validateDays(trip: Pick<QuoteTrip, 'startDate' | 'endDate'>, days: QuoteDay[]): string[] {
  const errors: string[] = [];
  const duration = tripDuration(trip.startDate, trip.endDate);
  if (!duration) return errors;
  if (days.length > duration.days) errors.push(`Itinerary has ${days.length} days but the trip is ${duration.days} days`);
  days.forEach((day, i) => {
    if (day.dayNumber !== i + 1) errors.push(`Day ${i + 1}: day number out of sequence`);
    if (day.date !== addDaysISO(trip.startDate, i)) errors.push(`Day ${i + 1}: date does not follow the travel start date`);
    if (day.distanceKm !== null && !day.distanceVerified) errors.push(`Day ${i + 1}: distance must be marked verified or left blank`);
  });
  return errors;
}
