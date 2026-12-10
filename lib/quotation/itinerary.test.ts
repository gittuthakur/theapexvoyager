import { describe, expect, it } from 'vitest';
import { addDaysISO, moveDay, renumberDays, tripDuration, validateDays, validateStops } from './itinerary';
import { makeData } from './fixtures';

describe('trip duration', () => {
  it('derives nights and days from dates', () => { expect(tripDuration('2030-06-10', '2030-06-14')).toEqual({ nights: 4, days: 5 }); });
  it('rejects reversed, invalid or excessive ranges', () => {
    expect(tripDuration('2030-06-14', '2030-06-10')).toBeNull();
    expect(tripDuration('2030-02-30', '2030-03-02')).toBeNull();
    expect(tripDuration('2030-01-01', '2030-12-31')).toBeNull();
  });
  it('adds days across month boundaries', () => { expect(addDaysISO('2030-06-29', 3)).toBe('2030-07-02'); });
});

describe('day renumbering and reordering', () => {
  it('keeps numbers and dates sequential after a move', () => {
    const d = makeData();
    const moved = moveDay(d.days, 0, 1, '2030-06-10');
    expect(moved.map(x => x.dayNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(moved.map(x => x.date)).toEqual(['2030-06-10', '2030-06-11', '2030-06-12', '2030-06-13', '2030-06-14']);
    expect(moved[0].description).toBe('Day 2 plan');
  });
  it('out-of-range moves are a no-op; deleting a day re-sequences', () => {
    const d = makeData();
    expect(moveDay(d.days, 0, -1, '2030-06-10')[0].description).toBe('Day 1 plan');
    expect(renumberDays(d.days.slice(1), '2030-06-10')[0]).toMatchObject({ dayNumber: 1, date: '2030-06-10' });
  });
});

describe('multi-city stops', () => {
  const trip = { tripType: 'multi_city' as const, startDate: '2030-06-10', endDate: '2030-06-14' };
  it('accepts 2-4 ordered stops and preserves their dates', () => {
    const d = makeData();
    expect(validateStops(trip, d.stops)).toEqual([]);
  });
  it('multi-city needs at least two stops and at most four', () => {
    expect(validateStops(trip, [{ name: 'A', arrivalDate: '2030-06-10', departureDate: '2030-06-14' }]).length).toBeGreaterThan(0);
    const five = Array.from({ length: 5 }, (_, i) => ({ name: `S${i}`, arrivalDate: '2030-06-10', departureDate: '2030-06-10' }));
    expect(validateStops(trip, five).length).toBeGreaterThan(0);
  });
  it('rejects overlap, reversed and out-of-window stops', () => {
    expect(validateStops(trip, [{ name: 'A', arrivalDate: '2030-06-10', departureDate: '2030-06-13' }, { name: 'B', arrivalDate: '2030-06-12', departureDate: '2030-06-14' }]).join()).toMatch(/overlaps/);
    expect(validateStops(trip, [{ name: 'A', arrivalDate: '2030-06-12', departureDate: '2030-06-11' }, { name: 'B', arrivalDate: '2030-06-12', departureDate: '2030-06-14' }]).join()).toMatch(/before arrival/);
    expect(validateStops(trip, [{ name: 'A', arrivalDate: '2030-06-09', departureDate: '2030-06-11' }, { name: 'B', arrivalDate: '2030-06-11', departureDate: '2030-06-14' }]).join()).toMatch(/outside/);
  });
  it('one-way trips may have a single stop', () => {
    expect(validateStops({ ...trip, tripType: 'one_way' }, [{ name: 'A', arrivalDate: '2030-06-10', departureDate: '2030-06-14' }])).toEqual([]);
  });
});

describe('day validation', () => {
  it('rejects too many days, date drift and unverified distances', () => {
    const d = makeData();
    const t = { startDate: '2030-06-10', endDate: '2030-06-14' };
    expect(validateDays(t, d.days)).toEqual([]);
    expect(validateDays(t, [...d.days, { ...d.days[0], dayNumber: 6, date: '2030-06-15' }]).length).toBeGreaterThan(0);
    expect(validateDays(t, [{ ...d.days[0], date: '2030-06-11' }]).join()).toMatch(/date/);
    expect(validateDays(t, [{ ...d.days[0], distanceKm: 120, distanceVerified: false }]).join()).toMatch(/verified/);
  });
});
