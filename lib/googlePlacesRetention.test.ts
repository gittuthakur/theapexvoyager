import { describe, expect, it } from 'vitest';
import { DestinationSearchCache } from '@/models/DestinationSearchCache';
import { PlaceCache } from '@/models/PlaceCache';
import {
  COORDINATE_MAX_AGE_DAYS,
  COORDINATE_MAX_AGE_MS,
  COORDINATE_SAFETY_MARGIN_DAYS,
  COORDINATE_UNSET,
  DESTINATION_GOOGLE_ENRICHMENT_FIELDS,
  DESTINATION_SEARCH_CACHE_FIELD_RULES,
  GOOGLE_COORDINATE_LIMIT_DAYS,
  PLACE_CACHE_FIELD_RULES,
  cleanupExpiredCoordinates,
  coordinatesExpired,
  coordinatesExpiryCutoff,
  coordinatesForRead,
  coordinatesRetentionMode,
  expiredCoordinatesFilter
} from './googlePlacesRetention';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const DAY = 24 * 60 * 60 * 1000;
const LIMIT = COORDINATE_MAX_AGE_MS;

describe('the 30-day limit, enforced at 29 days: exact boundary', () => {
  it('Google allows up to 30 consecutive calendar days; coordinates are deleted at 29 x 24 hours (a one-day margin, never an extension)', () => {
    expect(GOOGLE_COORDINATE_LIMIT_DAYS).toBe(30);
    expect(COORDINATE_SAFETY_MARGIN_DAYS).toBe(1);
    expect(COORDINATE_MAX_AGE_DAYS).toBe(29);
    expect(LIMIT).toBe(29 * DAY);
    expect(LIMIT).toBeLessThan(GOOGLE_COORDINATE_LIMIT_DAYS * DAY); // retention only ever got shorter than the old 30 x 24 h
  });

  it.each([
    ['fetched just now', 0, false],
    ['28 days', 28 * DAY, false],
    ['one millisecond short of the limit (29 days)', LIMIT - 1, false],
    ['exactly the limit (29 days): the boundary counts as expired', LIMIT, true],
    ['one millisecond past the limit', LIMIT + 1, true],
    ['30 days (Google\'s own limit)', 30 * DAY, true],
    ['31 days', 31 * DAY, true],
    ['a year', 365 * DAY, true]
  ])('coordinatesCachedAt %s -> expired = %s', (_label, age, expected) => {
    expect(coordinatesExpired({ coordinatesCachedAt: ago(age) }, NOW)).toBe(expected);
  });

  it('the cutoff is exactly now minus the limit, and a record AT the cutoff is expired', () => {
    expect(NOW.getTime() - coordinatesExpiryCutoff(NOW).getTime()).toBe(LIMIT);
    expect(coordinatesExpired({ coordinatesCachedAt: coordinatesExpiryCutoff(NOW) }, NOW)).toBe(true);
    expect(coordinatesExpired({ coordinatesCachedAt: new Date(coordinatesExpiryCutoff(NOW).getTime() + 1) }, NOW)).toBe(false);
  });

  it('the clock is coordinatesCachedAt first, then updatedAt, then createdAt', () => {
    expect(coordinatesExpired({ coordinatesCachedAt: ago(1 * DAY), updatedAt: ago(90 * DAY), createdAt: ago(90 * DAY) }, NOW)).toBe(false);
    expect(coordinatesExpired({ coordinatesCachedAt: ago(40 * DAY), updatedAt: ago(1 * DAY) }, NOW)).toBe(true); // a later unrelated update does not renew it
    expect(coordinatesExpired({ updatedAt: ago(1 * DAY), createdAt: ago(90 * DAY) }, NOW)).toBe(false);
    expect(coordinatesExpired({ updatedAt: ago(31 * DAY) }, NOW)).toBe(true);
    expect(coordinatesExpired({ createdAt: ago(31 * DAY) }, NOW)).toBe(true);
    expect(coordinatesExpired({ createdAt: ago(2 * DAY) }, NOW)).toBe(false);
  });

  it('accepts ISO strings and numbers as timestamps', () => {
    expect(coordinatesExpired({ coordinatesCachedAt: ago(28 * DAY).toISOString() }, NOW)).toBe(false);
    expect(coordinatesExpired({ coordinatesCachedAt: ago(30 * DAY).getTime() }, NOW)).toBe(true);
  });

  it('with no usable timestamp the age cannot be shown, so the coordinates count as expired (fail closed)', () => {
    expect(coordinatesExpired({}, NOW)).toBe(true);
    expect(coordinatesExpired({ coordinatesCachedAt: 'not a date', updatedAt: null }, NOW)).toBe(true);
  });
});

/**
 * WHY 29 AND NOT 30. The policies page says only "up to 30 consecutive calendar days"; it does not say how days are counted. Counting calendar DATES, a record
 * held for 30 x 24 hours can touch 31 dates (fetched 23:59 on day 1, still held at 23:59 on day 31). Held for 29 x 24 hours it touches at most 30, in any time zone with a
 * fixed offset and at any time of day. This test computes it instead of asserting it: every half hour of two days, in every half-hour offset from UTC-12 to UTC+14.
 */
describe('why the cutoff is 29 days: calendar dates touched', () => {
  const HALF_HOUR = 30 * 60 * 1000;
  const datesTouched = (fetchedAt: number, heldFor: number, offsetMs: number) => {
    const first = Math.floor((fetchedAt + offsetMs) / DAY);
    const last = Math.floor((fetchedAt + heldFor - 1 + offsetMs) / DAY); // the last instant the coordinates are still held
    return last - first + 1;
  };
  const worst = (heldFor: number) => {
    let max = 0;
    const start = Date.UTC(2026, 5, 10, 0, 0, 0); // a date with no daylight-saving change in a fixed-offset zone by construction
    for (let offsetHalfHours = -24; offsetHalfHours <= 28; offsetHalfHours += 1) {
      for (let step = 0; step < 96; step += 1) max = Math.max(max, datesTouched(start + step * HALF_HOUR, heldFor, offsetHalfHours * HALF_HOUR));
    }
    return max;
  };

  it('held for the enforced 29 x 24 h, the coordinates touch at most 30 calendar dates, in every zone and at every time of day', () => {
    expect(worst(LIMIT)).toBe(30);
  });

  it('(the control) held for the former 30 x 24 h they could touch 31 dates, which is what the cutoff change removes', () => {
    expect(worst(30 * DAY)).toBe(31);
  });
});

describe('what a read may return', () => {
  const stored = { latitude: 32.24, longitude: 77.19 };
  const enforce = {};

  it('returns the coordinates while they are under the limit (29 days)', () => {
    expect(coordinatesForRead({ ...stored, coordinatesCachedAt: ago(28 * DAY) }, enforce, NOW)).toEqual(stored);
    expect(coordinatesForRead({ ...stored, coordinatesCachedAt: ago(LIMIT - 1) }, enforce, NOW)).toEqual(stored);
  });
  it('returns NO coordinates once they reach the limit, even though the cleanup has not run yet', () => {
    expect(coordinatesForRead({ ...stored, coordinatesCachedAt: ago(LIMIT) }, enforce, NOW)).toEqual({});
    expect(coordinatesForRead({ ...stored, coordinatesCachedAt: ago(30 * DAY) }, enforce, NOW)).toEqual({});
    expect(coordinatesForRead({ ...stored, updatedAt: ago(45 * DAY) }, enforce, NOW)).toEqual({});
  });
  it('a record without coordinates returns nothing, whatever its age', () => {
    expect(coordinatesForRead({ coordinatesCachedAt: ago(1 * DAY) }, enforce, NOW)).toEqual({});
    expect(coordinatesForRead({ latitude: null, longitude: null, updatedAt: ago(100 * DAY) }, enforce, NOW)).toEqual({});
  });
  it('only an explicit GOOGLE_PLACE_COORDINATES_RETENTION=off disables the rule; unset and typos enforce it', () => {
    expect(coordinatesRetentionMode({})).toBe('enforce');
    expect(coordinatesRetentionMode({ GOOGLE_PLACE_COORDINATES_RETENTION: 'of' })).toBe('enforce');
    expect(coordinatesRetentionMode({ GOOGLE_PLACE_COORDINATES_RETENTION: ' OFF ' })).toBe('off');
    expect(coordinatesForRead({ ...stored, coordinatesCachedAt: ago(90 * DAY) }, { GOOGLE_PLACE_COORDINATES_RETENTION: 'off' }, NOW)).toEqual(stored);
  });
});

describe('the Mongo filter and the cleanup', () => {
  it('the filter only matches records that have coordinates, and never mentions the Place ID', () => {
    const text = JSON.stringify(expiredCoordinatesFilter(NOW));
    expect(text).toContain('latitude');
    expect(text).toContain('longitude');
    expect(text).not.toContain('placeId');
  });

  it('what the cleanup removes is only latitude, longitude and the clock', () => {
    expect(Object.keys(COORDINATE_UNSET).sort()).toEqual(['coordinatesCachedAt', 'latitude', 'longitude']);
  });

  it('a dry run counts and writes nothing; a real run unsets exactly those three fields', async () => {
    const calls: unknown[] = [];
    const collection = {
      countDocuments: async () => 7,
      updateMany: async (filter: unknown, update: unknown) => {
        calls.push({ filter, update });
        return { modifiedCount: 7 };
      }
    };
    expect(await cleanupExpiredCoordinates(collection, NOW, { dryRun: true })).toEqual({ expired: 7, deleted: 0, dryRun: true });
    expect(calls).toHaveLength(0);
    expect(await cleanupExpiredCoordinates(collection, NOW)).toEqual({ expired: 7, deleted: 7, dryRun: false });
    expect(calls).toHaveLength(1);
    expect((calls[0] as { update: unknown }).update).toEqual({ $unset: { latitude: '', longitude: '', coordinatesCachedAt: '' } });
  });

  it('nothing to clean: no write is attempted', async () => {
    const collection = { countDocuments: async () => 0, updateMany: async () => { throw new Error('must not be called'); } };
    expect(await cleanupExpiredCoordinates(collection, NOW)).toEqual({ expired: 0, deleted: 0, dryRun: false });
  });
});

describe('every stored field has a retention decision (a new field cannot be added without one)', () => {
  const schemaPaths = (model: unknown) => Object.keys((model as { schema: { paths: Record<string, unknown> } }).schema.paths).sort();

  it('PlaceCache: every schema path is classified, and every classified path exists', () => {
    expect(schemaPaths(PlaceCache)).toEqual(Object.keys(PLACE_CACHE_FIELD_RULES).sort());
  });

  it('DestinationSearchCache: every schema path is classified, and every classified path exists', () => {
    expect(schemaPaths(DestinationSearchCache)).toEqual(Object.keys(DESTINATION_SEARCH_CACHE_FIELD_RULES).sort());
  });

  it('the Place ID is the only field kept indefinitely among the Google fields; coordinates are time-limited', () => {
    const byClass = (rules: Record<string, { class: string }>, cls: string) => Object.entries(rules).filter(([, rule]) => rule.class === cls).map(([field]) => field).sort();
    expect(byClass(PLACE_CACHE_FIELD_RULES, 'place-id')).toEqual(['placeId']);
    expect(byClass(PLACE_CACHE_FIELD_RULES, 'coordinates')).toEqual(['latitude', 'longitude']);
    expect(byClass(PLACE_CACHE_FIELD_RULES, 'coordinates-clock')).toEqual(['coordinatesCachedAt']);
    expect(byClass(PLACE_CACHE_FIELD_RULES, 'photo-reference')).toEqual(['photos']);
  });

  it('Destination enrichment fields all exist on the Destination model', async () => {
    const { Destination } = await import('@/models/Destination');
    const paths = Object.keys((Destination as unknown as { schema: { paths: Record<string, unknown> } }).schema.paths);
    for (const field of Object.keys(DESTINATION_GOOGLE_ENRICHMENT_FIELDS)) expect(paths, field).toContain(field);
  });

  it('PlaceCache has a coordinatesCachedAt Date field and a SPARSE index on it that is NOT a TTL index (a TTL index would delete the whole document, Place ID included)', () => {
    const schema = (PlaceCache as unknown as { schema: { path(name: string): { instance: string } | undefined; indexes(): Array<[Record<string, number>, Record<string, unknown>]> } }).schema;
    expect(schema.path('coordinatesCachedAt')?.instance).toBe('Date');
    const index = schema.indexes().find(([keys]) => 'coordinatesCachedAt' in keys);
    expect(index).toBeDefined();
    expect(index?.[1]).not.toHaveProperty('expireAfterSeconds');
    expect(index?.[1].sparse).toBe(true);
    // and no TTL index of any kind on this collection
    expect(schema.indexes().filter(([, options]) => 'expireAfterSeconds' in options)).toEqual([]);
  });
});

describe('HotelProviderMapping: the mapping evidence rules', () => {
  const mappingDay = 24 * 60 * 60 * 1000;
  const mappingNow = new Date('2026-12-01T12:00:00.000Z');
  const ago2 = (ms: number) => new Date(mappingNow.getTime() - ms);

  it('every HotelProviderMapping schema path is classified, and every classified path exists', async () => {
    const { HotelProviderMapping } = await import('@/models/HotelProviderMapping');
    const { HOTEL_PROVIDER_MAPPING_FIELD_RULES } = await import('./googlePlacesRetention');
    const paths = Object.keys((HotelProviderMapping as unknown as { schema: { paths: Record<string, unknown> } }).schema.paths).sort();
    expect(paths).toEqual(Object.keys(HOTEL_PROVIDER_MAPPING_FIELD_RULES).sort());
  });

  it('the Place ID is the only indefinitely kept Google field; the Google coordinates and the derived distance share the 30-day clock; the Google name is google-content (not written)', async () => {
    const { HOTEL_PROVIDER_MAPPING_FIELD_RULES: rules } = await import('./googlePlacesRetention');
    const byClass = (cls: string) => Object.entries(rules).filter(([, rule]) => rule.class === cls).map(([field]) => field).sort();
    expect(byClass('place-id')).toEqual(['googlePlaceId']);
    expect(byClass('coordinates')).toEqual(['googleLatitude', 'googleLongitude']);
    expect(byClass('coordinates-clock')).toEqual(['googleCoordinatesCachedAt']);
    expect(byClass('derived-from-coordinates')).toEqual(['distanceMeters']);
    expect(byClass('google-content')).toEqual(['googleHotelName']);
  });

  it.each([
    ['28 days', 28 * mappingDay, false],
    ['one millisecond short of the limit (29 days)', 29 * mappingDay - 1, false],
    ['exactly the limit (29 days)', 29 * mappingDay, true],
    ['30 days (Google\'s own limit)', 30 * mappingDay, true],
    ['45 days', 45 * mappingDay, true]
  ])('the clock %s -> expired = %s', async (_label, age, expected) => {
    const { mappingCoordinatesExpired } = await import('./googlePlacesRetention');
    expect(mappingCoordinatesExpired({ googleCoordinatesCachedAt: ago2(age) }, mappingNow)).toBe(expected);
  });

  it('with no clock the row is judged by createdAt, then updatedAt, and with nothing it is expired (fail closed)', async () => {
    const { mappingCoordinatesExpired } = await import('./googlePlacesRetention');
    expect(mappingCoordinatesExpired({ createdAt: ago2(31 * mappingDay), updatedAt: ago2(1 * mappingDay) }, mappingNow)).toBe(true);
    expect(mappingCoordinatesExpired({ createdAt: ago2(2 * mappingDay) }, mappingNow)).toBe(false);
    expect(mappingCoordinatesExpired({ updatedAt: ago2(31 * mappingDay) }, mappingNow)).toBe(true);
    expect(mappingCoordinatesExpired({}, mappingNow)).toBe(true);
  });

  it('a read returns the evidence while fresh and nothing (no distance either) once expired; the retention switch off shows it', async () => {
    const { mappingCoordinatesForRead } = await import('./googlePlacesRetention');
    const stored = { googleLatitude: 1, googleLongitude: 2, distanceMeters: 30 };
    expect(mappingCoordinatesForRead({ ...stored, googleCoordinatesCachedAt: ago2(1 * mappingDay) }, {}, mappingNow)).toEqual(stored);
    expect(mappingCoordinatesForRead({ ...stored, googleCoordinatesCachedAt: ago2(31 * mappingDay) }, {}, mappingNow)).toEqual({});
    expect(mappingCoordinatesForRead({ ...stored, googleCoordinatesCachedAt: ago2(31 * mappingDay) }, { GOOGLE_PLACE_COORDINATES_RETENTION: 'off' }, mappingNow)).toEqual(stored);
    expect(mappingCoordinatesForRead({}, {}, mappingNow)).toEqual({});
  });

  it('a copy inherits the SOURCE clock: coordinatesFetchedAt returns when Google was asked, and nothing when the source is expired or has no coordinates', async () => {
    const { coordinatesFetchedAt } = await import('./googlePlacesRetention');
    const fetched = ago2(12 * mappingDay);
    expect(coordinatesFetchedAt({ latitude: 1, longitude: 2, coordinatesCachedAt: fetched }, {}, mappingNow)).toEqual(fetched);
    expect(coordinatesFetchedAt({ latitude: 1, longitude: 2, coordinatesCachedAt: ago2(31 * mappingDay) }, {}, mappingNow)).toBeUndefined();
    expect(coordinatesFetchedAt({ coordinatesCachedAt: fetched }, {}, mappingNow)).toBeUndefined();
  });

  it('the mapping cleanup unsets exactly the Google coordinates, their clock and the derived distance', async () => {
    const { MAPPING_COORDINATE_UNSET } = await import('./googlePlacesRetention');
    expect(Object.keys(MAPPING_COORDINATE_UNSET).sort()).toEqual(['distanceMeters', 'googleCoordinatesCachedAt', 'googleLatitude', 'googleLongitude']);
  });
});
