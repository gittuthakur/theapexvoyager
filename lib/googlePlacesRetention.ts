/**
 * What this site may keep of Google Places content, and for how long. ONE place for the rules and for the field classification.
 *
 * Source: Google Maps Platform Places API policies and Service Specific Terms
 * (https://developers.google.com/maps/documentation/places/web-service/policies,
 *  https://developers.google.com/maps/documentation/places/web-service/place-photos,
 *  https://cloud.google.com/maps-platform/terms/maps-service-terms). Summary the code follows:
 *   1. A Place ID may be stored indefinitely.
 *   2. Latitude / longitude from the Places API may be cached for at most 30 consecutive calendar days, then must be deleted. Enforced at 29 days (see COORDINATE_MAX_AGE_DAYS).
 *   3. Other Google Places content may not be persistently cached unless an explicit exception applies.
 *   4. A photo resource name must never be cached (see lib/photoPersistenceGuard.ts).
 *
 * This module implements (2) and classifies every stored field so (3) can be decided deliberately and tested against drift. It does NOT
 * remove the other Google content (names, addresses, ratings, ...): the stays catalogue is built from it, and removing it is an
 * architectural decision (see the field table and docs/google-places-storage-compliance.md), not a cleanup.
 */

/**
 * Google: coordinates may be cached "for up to 30 consecutive calendar days, after which you must delete the cached coordinates". The page does not say how the days are counted
 * (from which instant, in which time zone). A record kept for 30 x 24 hours can touch 31 calendar dates (fetched at 23:59 on day 1, it is still held at 23:59 on day 31), so the
 * limit is not met under a calendar-date reading. A record kept for 29 x 24 hours touches at most 30 calendar dates in any time zone with a fixed offset, whatever the time of day of
 * the fetch, so THIS is the age at which coordinates are hidden and deleted. (A daylight-saving change inside the window can move that by an hour; if a margin beyond that is wanted,
 * raise COORDINATE_SAFETY_MARGIN_DAYS.) This only ever SHORTENS retention.
 */
export const GOOGLE_COORDINATE_LIMIT_DAYS = 30;
export const COORDINATE_SAFETY_MARGIN_DAYS = 1;
export const COORDINATE_MAX_AGE_DAYS = GOOGLE_COORDINATE_LIMIT_DAYS - COORDINATE_SAFETY_MARGIN_DAYS;
export const COORDINATE_MAX_AGE_MS = COORDINATE_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

export type RetentionClass =
  /** A Google Place ID: may be stored indefinitely. */
  | 'place-id'
  /** Places API latitude / longitude: Google's limit is 30 consecutive calendar days; deleted at 29. Enforced here. */
  | 'coordinates'
  /** The time the coordinates were fetched: our own bookkeeping, needed to enforce the 30-day limit (at 29 days). */
  | 'coordinates-clock'
  /** A Google photo name or a URL built from it: never stored (lib/photoPersistenceGuard.ts). */
  | 'photo-reference'
  /** Other Google Places content (name, address, rating, review count, types, Maps / website URL). NOT permitted to be cached persistently without an exception: OPEN DECISION. */
  | 'google-content'
  /** Computed by this site from Google content (a slug from a name, a classification from an address). Treated as the content it derives from. */
  | 'derived-from-google'
  /** A number or flag computed from Google coordinates (a distance). Expires with them. */
  | 'derived-from-coordinates'
  /** A score or flag computed from Google content, from which none of it can be recovered. Kept as evidence; a judgement call, not a Google permission. */
  | 'derived-score'
  /** Ours: supplied by the business or computed from our own data. Kept. */
  | 'first-party'
  /** Collection plumbing (ids, timestamps). */
  | 'bookkeeping';

export interface FieldRule {
  readonly class: RetentionClass;
  readonly note: string;
}

/** models/PlaceCache.ts: EVERY schema path must appear here (a test fails if a field is added without a decision). */
export const PLACE_CACHE_FIELD_RULES = {
  _id: { class: 'bookkeeping', note: 'document id' },
  __v: { class: 'bookkeeping', note: 'version key' },
  createdAt: { class: 'bookkeeping', note: 'timestamp' },
  updatedAt: { class: 'bookkeeping', note: 'timestamp; also the conservative fallback age for coordinates that have no coordinatesCachedAt' },
  placeId: { class: 'place-id', note: 'kept indefinitely' },
  name: { class: 'google-content', note: 'Google displayName. OPEN DECISION: the catalogue is built from it' },
  slug: { class: 'derived-from-google', note: 'built from the Google name; it is the public stay URL' },
  stayType: { class: 'derived-from-google', note: 'category searched under (our query), not Google data' },
  formattedAddress: { class: 'google-content', note: 'OPEN DECISION' },
  latitude: { class: 'coordinates', note: 'expires 29 days after coordinatesCachedAt (Google\'s limit is 30 consecutive calendar days)' },
  longitude: { class: 'coordinates', note: 'expires 29 days after coordinatesCachedAt (Google\'s limit is 30 consecutive calendar days)' },
  coordinatesCachedAt: { class: 'coordinates-clock', note: 'when latitude/longitude were fetched from Google' },
  rating: { class: 'google-content', note: 'OPEN DECISION' },
  userRatingCount: { class: 'google-content', note: 'OPEN DECISION' },
  photos: { class: 'photo-reference', note: 'never stored in enforce mode; only first-party image URLs may remain' },
  customPrice: { class: 'first-party', note: 'our own price' },
  destinationSlug: { class: 'first-party', note: 'our destination key' },
  searchLocation: { class: 'first-party', note: 'our search text' },
  types: { class: 'google-content', note: 'Google place types. OPEN DECISION' },
  googleMapsUri: { class: 'google-content', note: 'Google Maps link. OPEN DECISION' },
  websiteUri: { class: 'google-content', note: 'the place\'s website as returned by Google. OPEN DECISION' },
  locationClassification: { class: 'derived-from-google', note: 'computed from the Google address' }
} as const satisfies Record<string, FieldRule>;

/** models/DestinationSearchCache.ts. */
export const DESTINATION_SEARCH_CACHE_FIELD_RULES = {
  _id: { class: 'bookkeeping', note: 'document id' },
  __v: { class: 'bookkeeping', note: 'version key' },
  createdAt: { class: 'bookkeeping', note: 'timestamp' },
  updatedAt: { class: 'bookkeeping', note: 'timestamp; the 30-day TTL index deletes the WHOLE document at this age' },
  location: { class: 'first-party', note: 'our search key' },
  results: { class: 'google-content', note: 'normalised Google attraction results (title, address, rating, review count, Place ID); no coordinates, no photo reference in enforce mode. OPEN DECISION; bounded to 30 days by the TTL index' }
} as const satisfies Record<string, FieldRule>;

/** models/Destination.ts: curated, first-party. Only these optional paths mirror Google data (types/destination.ts, GooglePlaceEnrichment). */
export const DESTINATION_GOOGLE_ENRICHMENT_FIELDS = {
  placeId: { class: 'place-id', note: 'kept indefinitely' },
  formattedAddress: { class: 'google-content', note: 'only if a curated destination was enriched; nothing in this repository writes it' },
  photos: { class: 'photo-reference', note: 'curated photos are first-party; any Google reference is removed' },
  rating: { class: 'google-content', note: 'only if enriched; nothing in this repository writes it' },
  userRatingCount: { class: 'google-content', note: 'only if enriched; nothing in this repository writes it' },
  lastSyncedAt: { class: 'google-content', note: 'only if enriched' },
  source: { class: 'google-content', note: 'enrichment provenance marker' }
} as const satisfies Record<string, FieldRule>;

// ---- coordinates: the 30-day limit, enforced at 29 days ----------------------------------------------------------------------------------------------------

export type Timestamp = Date | string | number | null | undefined;

function toMs(value: Timestamp): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export interface CoordinateClock {
  coordinatesCachedAt?: Timestamp;
  updatedAt?: Timestamp;
  createdAt?: Timestamp;
}

/**
 * When the coordinates on a record were fetched: `coordinatesCachedAt`, else (older records) `updatedAt`, else `createdAt`. `updatedAt` is never EARLIER than the real
 * fetch time, so a record that has only `updatedAt` can keep its coordinates longer than the limit if something other than a refresh touched it; the migration
 * (scripts/googlePlacesRetentionMigration.ts) backfills `coordinatesCachedAt` for exactly that reason. With no usable timestamp at all the age cannot be shown,
 * so the coordinates count as expired.
 */
export function coordinatesFetchedAtMs(clock: CoordinateClock): number | null {
  return toMs(clock.coordinatesCachedAt) ?? toMs(clock.updatedAt) ?? toMs(clock.createdAt);
}

/** True when the coordinates are 29 days old or older (the boundary itself counts as expired; Google's limit is 30 consecutive calendar days, see COORDINATE_MAX_AGE_DAYS). */
export function coordinatesExpired(clock: CoordinateClock, now: Date): boolean {
  const fetched = coordinatesFetchedAtMs(clock);
  if (fetched === null) return true;
  return now.getTime() - fetched >= COORDINATE_MAX_AGE_MS;
}

/** Records fetched at or before this instant are expired. */
export function coordinatesExpiryCutoff(now: Date): Date {
  return new Date(now.getTime() - COORDINATE_MAX_AGE_MS);
}

/**
 * GOOGLE_PLACE_COORDINATES_RETENTION: `enforce` (DEFAULT) hides expired coordinates when a record is read and lets the daily job delete them.
 * Only an explicit `off` disables it (for an emergency); anything else is enforce.
 */
export function coordinatesRetentionMode(env: Record<string, string | undefined>): 'enforce' | 'off' {
  return env.GOOGLE_PLACE_COORDINATES_RETENTION?.trim().toLowerCase() === 'off' ? 'off' : 'enforce';
}

/** The coordinates a READ may return: the stored ones while they are under 29 days old, otherwise none. */
export function coordinatesForRead(
  doc: CoordinateClock & { latitude?: number | null; longitude?: number | null },
  env: Record<string, string | undefined>,
  now: Date = new Date()
): { latitude?: number; longitude?: number } {
  const latitude = doc.latitude ?? undefined;
  const longitude = doc.longitude ?? undefined;
  if (latitude === undefined && longitude === undefined) return {};
  if (coordinatesRetentionMode(env) === 'enforce' && coordinatesExpired(doc, now)) return {};
  return { latitude, longitude };
}

/** Mongo filter for PlaceCache documents whose coordinates are present and expired (the same rule as `coordinatesExpired`). */
export function expiredCoordinatesFilter(now: Date): Record<string, unknown> {
  const cutoff = coordinatesExpiryCutoff(now);
  // A filter of { field: null } matches a MISSING field and a null one, so a record written by any driver (which may store null for undefined) is judged the same way.
  return {
    $and: [
      { $or: [{ latitude: { $ne: null } }, { longitude: { $ne: null } }] },
      {
        $or: [
          { coordinatesCachedAt: { $lte: cutoff } },
          { coordinatesCachedAt: null, updatedAt: { $lte: cutoff } },
          { coordinatesCachedAt: null, updatedAt: null, createdAt: { $lte: cutoff } },
          { coordinatesCachedAt: null, updatedAt: null, createdAt: null }
        ]
      }
    ]
  };
}

export const COORDINATE_UNSET = { latitude: '', longitude: '', coordinatesCachedAt: '' } as const;

interface CleanableCollection {
  countDocuments(filter: Record<string, unknown>): PromiseLike<number>;
  updateMany(filter: Record<string, unknown>, update: Record<string, unknown>): PromiseLike<{ modifiedCount?: number }>;
}

export interface CoordinateCleanupResult {
  /** Documents whose coordinates were (or, in a dry run, would be) deleted. */
  expired: number;
  deleted: number;
  dryRun: boolean;
}

/**
 * Deletes expired coordinates and ONLY the coordinates: the Place ID, every other field and the document itself stay. Idempotent: a second run
 * finds nothing. Safe to run any time and as often as wanted. `dryRun` counts without writing.
 */
export async function cleanupExpiredCoordinates(collection: CleanableCollection, now: Date = new Date(), options: { dryRun?: boolean } = {}): Promise<CoordinateCleanupResult> {
  const filter = expiredCoordinatesFilter(now);
  const expired = await collection.countDocuments(filter);
  if (options.dryRun || expired === 0) return { expired, deleted: 0, dryRun: Boolean(options.dryRun) };
  const result = await collection.updateMany(filter, { $unset: { ...COORDINATE_UNSET } });
  return { expired, deleted: result.modifiedCount ?? 0, dryRun: false };
}

// ---- HotelProviderMapping (supplier <-> Google Place links) -----------------------------------------------------------------------------

/**
 * models/HotelProviderMapping.ts. A mapping is OUR human-reviewed fact, keyed by the Google Place ID (allowed) and the supplier's hotel id. Pricing
 * reads only `googlePlaceId`, `provider`, `providerHotelId` and `status` (services/pricing/hotelMappingRegistry.service.ts getConfirmedMapping), so
 * nothing below the Place ID is needed for a confirmed mapping to keep working. The Google-derived fields are evidence shown to the reviewer.
 */
export const HOTEL_PROVIDER_MAPPING_FIELD_RULES = {
  _id: { class: 'bookkeeping', note: 'document id' },
  __v: { class: 'bookkeeping', note: 'version key' },
  createdAt: { class: 'bookkeeping', note: 'timestamp; the conservative fallback age for a row that has no googleCoordinatesCachedAt (never later than the real fetch)' },
  updatedAt: { class: 'bookkeeping', note: 'timestamp' },
  googlePlaceId: { class: 'place-id', note: 'kept indefinitely: it is the key of the mapping' },
  destinationSlug: { class: 'first-party', note: 'our destination key' },
  provider: { class: 'first-party', note: 'supplier id' },
  providerHotelId: { class: 'first-party', note: 'supplier data (HBX)' },
  providerDestinationCode: { class: 'first-party', note: 'supplier data (HBX)' },
  providerHotelName: { class: 'first-party', note: 'supplier data (HBX)' },
  providerLatitude: { class: 'first-party', note: 'supplier coordinates (HBX content), not Google data' },
  providerLongitude: { class: 'first-party', note: 'supplier coordinates (HBX content), not Google data' },
  googleHotelName: { class: 'google-content', note: 'Google displayName ("business names" may not be copied and saved). NO LONGER WRITTEN: the review screen reads the name from the live source (PlaceCache) at display time, and the migration unsets stored copies' },
  googleLatitude: { class: 'coordinates', note: 'expires 29 days after googleCoordinatesCachedAt (Google\'s limit is 30), which inherits the time the coordinates were originally fetched from Google (never the time they were copied)' },
  googleLongitude: { class: 'coordinates', note: 'same clock as googleLatitude' },
  googleCoordinatesCachedAt: { class: 'coordinates-clock', note: 'when the Google coordinates stored on this row were fetched from Google' },
  distanceMeters: { class: 'derived-from-coordinates', note: 'computed from the Google coordinates, so it expires with them (it would otherwise be a lasting trace of a coordinate)' },
  nameSimilarity: { class: 'derived-score', note: 'a 0..1 score; no Google text can be recovered from it. KEPT as evidence. Judgement call, not a Google permission: see docs' },
  hasCoordinateAnomaly: { class: 'derived-score', note: 'a boolean computed at scoring time; KEPT because confirmMapping refuses an anomaly-flagged row' },
  status: { class: 'first-party', note: 'our review decision' },
  confirmedBy: { class: 'first-party', note: 'our reviewer' },
  confirmedAt: { class: 'first-party', note: 'our review time' }
} as const satisfies Record<string, { readonly class: string; readonly note: string }>;

/**
 * Mongo filter for HotelProviderMapping rows holding Google coordinates (or a distance derived from them) that are 29 days old or older.
 * The clock is googleCoordinatesCachedAt; a row without one is judged by createdAt (never later than the real fetch, so the row can only expire
 * EARLIER than strictly necessary, never later), then updatedAt, and with no timestamp at all it counts as expired.
 */
export function expiredMappingCoordinatesFilter(now: Date): Record<string, unknown> {
  const cutoff = coordinatesExpiryCutoff(now);
  return {
    $and: [
      { $or: [{ googleLatitude: { $ne: null } }, { googleLongitude: { $ne: null } }, { distanceMeters: { $ne: null } }] },
      {
        $or: [
          { googleCoordinatesCachedAt: { $lte: cutoff } },
          { googleCoordinatesCachedAt: null, createdAt: { $lte: cutoff } },
          { googleCoordinatesCachedAt: null, createdAt: null, updatedAt: { $lte: cutoff } },
          { googleCoordinatesCachedAt: null, createdAt: null, updatedAt: null }
        ]
      }
    ]
  };
}

export const MAPPING_COORDINATE_UNSET = { googleLatitude: '', googleLongitude: '', googleCoordinatesCachedAt: '', distanceMeters: '' } as const;

export interface MappingCoordinateClock {
  googleCoordinatesCachedAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

/** True when the Google coordinates (and the distance derived from them) on a mapping row are 29 days old or older. Same rule and boundary as `coordinatesExpired`. */
export function mappingCoordinatesExpired(clock: MappingCoordinateClock, now: Date): boolean {
  const fetched = toMs(clock.googleCoordinatesCachedAt) ?? toMs(clock.createdAt) ?? toMs(clock.updatedAt);
  if (fetched === null) return true;
  return now.getTime() - fetched >= COORDINATE_MAX_AGE_MS;
}

/** What a READ of a mapping row may show of the Google coordinates: the stored values while under 29 days old, otherwise nothing (and no distance). */
export function mappingCoordinatesForRead(
  row: MappingCoordinateClock & { googleLatitude?: number | null; googleLongitude?: number | null; distanceMeters?: number | null },
  env: Record<string, string | undefined>,
  now: Date = new Date()
): { googleLatitude?: number; googleLongitude?: number; distanceMeters?: number } {
  const hasAny = row.googleLatitude != null || row.googleLongitude != null || row.distanceMeters != null;
  if (!hasAny) return {};
  if (coordinatesRetentionMode(env) === 'enforce' && mappingCoordinatesExpired(row, now)) return {};
  return {
    ...(row.googleLatitude != null ? { googleLatitude: row.googleLatitude } : {}),
    ...(row.googleLongitude != null ? { googleLongitude: row.googleLongitude } : {}),
    ...(row.distanceMeters != null ? { distanceMeters: row.distanceMeters } : {})
  };
}

/**
 * The time Google's coordinates on a PlaceCache record were actually fetched, for a copy of them to inherit (a copy must never get a newer clock
 * than its source, or the limit would be doubled). Undefined when the record has no coordinates or its coordinates are already expired.
 */
export function coordinatesFetchedAt(
  doc: CoordinateClock & { latitude?: number | null; longitude?: number | null },
  env: Record<string, string | undefined>,
  now: Date = new Date()
): Date | undefined {
  if (Object.keys(coordinatesForRead(doc, env, now)).length === 0) return undefined;
  const ms = coordinatesFetchedAtMs(doc);
  return ms === null ? undefined : new Date(ms);
}

/** Deletes expired Google coordinates and the derived distance from mapping rows. Place ID, supplier data, status and every other field stay. Idempotent. */
export async function cleanupExpiredMappingCoordinates(collection: CleanableCollection, now: Date = new Date(), options: { dryRun?: boolean } = {}): Promise<CoordinateCleanupResult> {
  const filter = expiredMappingCoordinatesFilter(now);
  const expired = await collection.countDocuments(filter);
  if (options.dryRun || expired === 0) return { expired, deleted: 0, dryRun: Boolean(options.dryRun) };
  const result = await collection.updateMany(filter, { $unset: { ...MAPPING_COORDINATE_UNSET } });
  return { expired, deleted: result.modifiedCount ?? 0, dryRun: false };
}
