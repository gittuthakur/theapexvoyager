/**
 * Core of scripts/googlePlacesRetentionMigration.ts: report and, only when explicitly told to, correct what is ALREADY stored in a MongoDB database
 * against the Google Places storage rules (lib/googlePlacesRetention.ts). The CLI is a thin wrapper; this file is what the tests exercise.
 *
 * WHAT IT CHANGES (apply mode only), and nothing else:
 *   placecaches            photos           Google photo references removed (first-party URLs stay). Photo names are NOT copied anywhere.
 *   placecaches            coordinatesCachedAt  backfilled from updatedAt / createdAt for records that have coordinates but no clock, so the
 *                                           the 29-day cutoff is counted from a real date and cannot be restarted by an unrelated update
 *   placecaches            latitude, longitude, coordinatesCachedAt   deleted when 29 days old or older (Google's limit is 30; see COORDINATE_MAX_AGE_DAYS)
 *   destinationsearchcaches results         photo references removed; a Google-sourced result gets the first-party fallback image
 *   destinations           photos           Google photo references removed
 *   hotelprovidermappings  googleHotelName  UNSET: a Google business name may not be copied and saved (the review screen reads it from PlaceCache)
 *   hotelprovidermappings  googleCoordinatesCachedAt  backfilled from createdAt (never later than the real fetch) where Google coordinates exist without a clock
 *   hotelprovidermappings  googleLatitude, googleLongitude, distanceMeters, googleCoordinatesCachedAt  deleted when 29 days old or older (Google's limit is 30; the distance is computed from the coordinates)
 *
 * WHAT IT NEVER CHANGES: Place IDs, any other field, any first-party / curated content, any document's existence, any index.
 * OTHER GOOGLE CONTENT (names, addresses, ratings, review counts, types, Maps and website links) is COUNTED and reported as "decision required"
 * but never touched: the stays catalogue is built from it, so removing it is an architecture decision, not a cleanup.
 *
 * It talks to the raw driver on purpose: the Mongoose hooks and timestamps must not run (a migration that bumped `updatedAt` would restart the
 * very clocks it is trying to read). It only ever REMOVES Google data; it never writes a Google value anywhere.
 *
 * Idempotent: a second apply finds nothing left to change. The report is counts and field names only: no Place ID, no coordinate, no name.
 */
import type { Collection, Db, Document } from 'mongodb';
import { images } from '@/config/images.config';
import { COORDINATE_MAX_AGE_DAYS, DESTINATION_GOOGLE_ENRICHMENT_FIELDS, PLACE_CACHE_FIELD_RULES, expiredCoordinatesFilter, expiredMappingCoordinatesFilter } from '@/lib/googlePlacesRetention';
import { scrubDeep, storedDestinationForRead, withoutGooglePhotos } from '@/lib/photoPersistenceGuard';
import { judgeServerIdentity, type ServerIdentity } from '@/lib/googlePlacesRetentionSafety';

/** True when a stored photo list still holds a Google photo reference (the same classifier the write guard uses). */
const hasGooglePhotoReference = (photos: unknown[]): boolean => scrubDeep(photos).removed > 0;

export const COLLECTIONS = { placeCache: 'placecaches', destinationSearchCache: 'destinationsearchcaches', destination: 'destinations', hotelProviderMapping: 'hotelprovidermappings' } as const;

const FALLBACK_IMAGE = images.destinations.manali; // the same first-party fallback lib/destinations.ts uses for a Google place without a photo
const BATCH = 500;

export interface FieldReport {
  readonly field: string;
  readonly documents: number;
  readonly action: string;
}
export interface CollectionReport {
  readonly collection: string;
  readonly exists: boolean;
  readonly totalDocuments: number;
  readonly fields: readonly FieldReport[];
}
export interface RetentionReport {
  readonly database: string;
  readonly generatedAt: string;
  readonly coordinateMaxAgeDays: number;
  readonly collections: readonly CollectionReport[];
  readonly summary: {
    /** Sum of the per-field document counts for every action that CHANGES data (a document can be counted once per field). */
    readonly fieldChangesPlanned: number;
    /** Always 0: Place IDs are never changed. */
    readonly placeIdsAffected: 0;
  };
  readonly decisionRequired: readonly string[];
}

const hasField = (field: string) => ({ [field]: { $exists: true, $ne: null } });

async function collectionIfExists(db: Db, name: string): Promise<Collection<Document> | null> {
  const found = await db.listCollections({ name }, { nameOnly: true }).toArray();
  return found.length > 0 ? db.collection(name) : null;
}

/** _id of every PlaceCache document that still holds a Google photo reference, found exactly (the same classifier the guard uses). */
async function placeCacheIdsWithGooglePhotos(collection: Collection<Document>): Promise<Array<{ _id: unknown; photos: string[] }>> {
  const out: Array<{ _id: unknown; photos: string[] }> = [];
  for await (const doc of collection.find({ photos: { $exists: true, $ne: [] } }, { projection: { photos: 1 } })) {
    const photos = Array.isArray(doc.photos) ? (doc.photos as unknown[]) : [];
    if (hasGooglePhotoReference(photos)) out.push({ _id: doc._id, photos: withoutGooglePhotos(photos) });
  }
  return out;
}

/** DestinationSearchCache documents whose `results` hold a Google photo reference, with the corrected results. */
async function searchCacheChanges(collection: Collection<Document>): Promise<Array<{ _id: unknown; results: unknown }>> {
  const out: Array<{ _id: unknown; results: unknown }> = [];
  for await (const doc of collection.find({}, { projection: { results: 1 } })) {
    if (!Array.isArray(doc.results)) continue;
    const corrected = (doc.results as Array<Record<string, unknown>>).map((result) => {
      const base = result && typeof result === 'object' ? (result as { placeId?: string; photos?: string[]; image: string }) : result;
      // A Google-sourced result (it has a Place ID) loses its stored photos and gets the first-party fallback, like every new cache write.
      const rewritten = base && typeof base === 'object' && 'image' in base ? storedDestinationForRead(base as { placeId?: string; photos?: string[]; image: string }, FALLBACK_IMAGE, {}) : result;
      return scrubDeep(rewritten).value;
    });
    if (scrubDeep(doc.results).removed > 0) out.push({ _id: doc._id, results: corrected });
  }
  return out;
}

async function destinationIdsWithGooglePhotos(collection: Collection<Document>): Promise<Array<{ _id: unknown; photos: string[] }>> {
  const out: Array<{ _id: unknown; photos: string[] }> = [];
  for await (const doc of collection.find({ photos: { $exists: true, $ne: [] } }, { projection: { photos: 1 } })) {
    const photos = Array.isArray(doc.photos) ? (doc.photos as unknown[]) : [];
    if (hasGooglePhotoReference(photos)) out.push({ _id: doc._id, photos: withoutGooglePhotos(photos) });
  }
  return out;
}

const PLACE_CACHE_CONTENT_FIELDS = Object.entries(PLACE_CACHE_FIELD_RULES)
  .filter(([, rule]) => rule.class === 'google-content')
  .map(([field]) => field);
const DESTINATION_CONTENT_FIELDS = Object.entries(DESTINATION_GOOGLE_ENRICHMENT_FIELDS)
  .filter(([, rule]) => rule.class === 'google-content')
  .map(([field]) => field);

export async function buildRetentionReport(db: Db, now: Date = new Date()): Promise<RetentionReport> {
  const collections: CollectionReport[] = [];

  const placeCache = await collectionIfExists(db, COLLECTIONS.placeCache);
  if (!placeCache) {
    collections.push({ collection: COLLECTIONS.placeCache, exists: false, totalDocuments: 0, fields: [] });
  } else {
    const photoDocs = await placeCacheIdsWithGooglePhotos(placeCache);
    const withCoordinates = await placeCache.countDocuments({ $or: [hasField('latitude'), hasField('longitude')] });
    const missingClock = await placeCache.countDocuments({ $and: [{ $or: [hasField('latitude'), hasField('longitude')] }, { coordinatesCachedAt: null }] });
    const expired = await placeCache.countDocuments(expiredCoordinatesFilter(now));
    const fields: FieldReport[] = [
      { field: 'photos', documents: photoDocs.length, action: 'UNSET Google photo references (keep first-party URLs)' },
      { field: 'latitude/longitude (stored)', documents: withCoordinates, action: `kept while under ${COORDINATE_MAX_AGE_DAYS} days` },
      { field: 'coordinatesCachedAt (missing)', documents: missingClock, action: 'BACKFILL from updatedAt/createdAt (no timestamps bump)' },
      { field: `latitude+longitude+coordinatesCachedAt (expired, ${COORDINATE_MAX_AGE_DAYS} days or older)`, documents: expired, action: 'UNSET (Place ID and every other field stay)' }
    ];
    for (const field of PLACE_CACHE_CONTENT_FIELDS) fields.push({ field, documents: await placeCache.countDocuments(hasField(field)), action: 'NOT CHANGED: other Google content, owner decision required' });
    collections.push({ collection: COLLECTIONS.placeCache, exists: true, totalDocuments: await placeCache.countDocuments({}), fields });
  }

  const searchCache = await collectionIfExists(db, COLLECTIONS.destinationSearchCache);
  if (!searchCache) {
    collections.push({ collection: COLLECTIONS.destinationSearchCache, exists: false, totalDocuments: 0, fields: [] });
  } else {
    const changes = await searchCacheChanges(searchCache);
    collections.push({
      collection: COLLECTIONS.destinationSearchCache,
      exists: true,
      totalDocuments: await searchCache.countDocuments({}),
      fields: [
        { field: 'results (Google photo references)', documents: changes.length, action: 'REWRITE: remove photo references, Google-sourced results get the first-party fallback image' },
        { field: 'results (other Google content)', documents: await searchCache.countDocuments(hasField('results')), action: 'NOT CHANGED: owner decision required (the 30-day TTL index already deletes each document at 30 days)' }
      ]
    });
  }

  const destination = await collectionIfExists(db, COLLECTIONS.destination);
  if (!destination) {
    collections.push({ collection: COLLECTIONS.destination, exists: false, totalDocuments: 0, fields: [] });
  } else {
    const photoDocs = await destinationIdsWithGooglePhotos(destination);
    const fields: FieldReport[] = [{ field: 'photos', documents: photoDocs.length, action: 'UNSET Google photo references (curated photos stay)' }];
    for (const field of DESTINATION_CONTENT_FIELDS) fields.push({ field, documents: await destination.countDocuments(hasField(field)), action: 'NOT CHANGED: Google enrichment field, owner decision required' });
    collections.push({ collection: COLLECTIONS.destination, exists: true, totalDocuments: await destination.countDocuments({}), fields });
  }

  const mappings = await collectionIfExists(db, COLLECTIONS.hotelProviderMapping);
  if (!mappings) {
    collections.push({ collection: COLLECTIONS.hotelProviderMapping, exists: false, totalDocuments: 0, fields: [] });
  } else {
    const anyEvidence = { $or: [hasField('googleLatitude'), hasField('googleLongitude'), hasField('distanceMeters')] };
    collections.push({
      collection: COLLECTIONS.hotelProviderMapping,
      exists: true,
      totalDocuments: await mappings.countDocuments({}),
      fields: [
        { field: 'googleHotelName', documents: await mappings.countDocuments(hasField('googleHotelName')), action: 'UNSET (a Google business name may not be copied and saved; the review screen reads it from PlaceCache)' },
        { field: 'googleLatitude/googleLongitude/distanceMeters (stored)', documents: await mappings.countDocuments(anyEvidence), action: `kept while under ${COORDINATE_MAX_AGE_DAYS} days` },
        { field: 'googleCoordinatesCachedAt (missing)', documents: await mappings.countDocuments({ $and: [anyEvidence, { googleCoordinatesCachedAt: null }] }), action: 'BACKFILL from createdAt/updatedAt (no timestamps bump)' },
        { field: `googleLatitude+googleLongitude+distanceMeters+googleCoordinatesCachedAt (expired, ${COORDINATE_MAX_AGE_DAYS} days or older)`, documents: await mappings.countDocuments(expiredMappingCoordinatesFilter(now)), action: 'UNSET (Place ID, supplier data and status stay)' },
        { field: 'nameSimilarity / hasCoordinateAnomaly', documents: await mappings.countDocuments({}), action: 'NOT CHANGED: scores computed from Google data, from which none of it can be recovered (kept as evidence)' }
      ]
    });
  }

  return {
    database: db.databaseName,
    generatedAt: now.toISOString(),
    coordinateMaxAgeDays: COORDINATE_MAX_AGE_DAYS,
    collections,
    summary: { fieldChangesPlanned: collections.flatMap((collection) => collection.fields).filter((field) => /^(UNSET|REWRITE|BACKFILL)/.test(field.action)).reduce((total, field) => total + field.documents, 0), placeIdsAffected: 0 },
    decisionRequired: [
      'PlaceCache name, formattedAddress, rating, userRatingCount, types, googleMapsUri, websiteUri (plus slug and locationClassification derived from them) are Google Places content stored without an expiry.',
      'DestinationSearchCache results hold Google content for up to 30 days (TTL index).',
      'Neither is changed by this migration: removing them removes the stays catalogue. See docs/google-places-storage-compliance.md.'
    ]
  };
}

export interface ApplyOptions {
  /** The operator's confirmation that a database snapshot exists (an Atlas snapshot id or a mongodump label). Required. */
  readonly snapshotId: string;
  /** Must equal the connected database name. Required. */
  readonly confirmDatabase: string;
  /** Receives one JSON line per changed document: collection, _id and the NAMES of the changed fields. Never a value. */
  readonly writeManifestLine: (line: string) => void;
}

export interface ApplyResult {
  readonly photosCleared: { readonly placeCache: number; readonly destinationSearchCache: number; readonly destination: number };
  readonly coordinatesBackfilled: number;
  readonly coordinatesExpired: number;
  readonly mappings: { readonly namesRemoved: number; readonly coordinatesBackfilled: number; readonly coordinatesExpired: number };
  readonly manifestLines: number;
}

export class MigrationRefusedError extends Error {}

export async function applyRetentionMigration(db: Db, now: Date, options: ApplyOptions): Promise<ApplyResult> {
  if (!options.snapshotId.trim()) throw new MigrationRefusedError('A snapshot id is required: take a database snapshot first and pass its id.');
  if (options.confirmDatabase !== db.databaseName) throw new MigrationRefusedError(`--confirm-database must equal the connected database name ("${db.databaseName}").`);
  let manifestLines = 0;
  const note = (collection: string, id: unknown, fields: string[]) => {
    options.writeManifestLine(JSON.stringify({ collection, _id: String(id), fields, at: now.toISOString(), snapshotId: options.snapshotId }));
    manifestLines += 1;
  };

  let placePhotos = 0;
  let backfilled = 0;
  let expired = 0;
  const placeCache = await collectionIfExists(db, COLLECTIONS.placeCache);
  if (placeCache) {
    const photoDocs = await placeCacheIdsWithGooglePhotos(placeCache);
    for (let index = 0; index < photoDocs.length; index += BATCH) {
      for (const doc of photoDocs.slice(index, index + BATCH)) {
        await placeCache.updateOne({ _id: doc._id } as Document, { $set: { photos: doc.photos } });
        note(COLLECTIONS.placeCache, doc._id, ['photos']);
        placePhotos += 1;
      }
    }
    // 1. a real clock for every record that has coordinates (raw driver: updatedAt is NOT bumped)
    const needsClock = { $and: [{ $or: [hasField('latitude'), hasField('longitude')] }, { coordinatesCachedAt: null }, { $or: [hasField('updatedAt'), hasField('createdAt')] }] };
    for await (const doc of placeCache.find(needsClock, { projection: { _id: 1 } })) note(COLLECTIONS.placeCache, doc._id, ['coordinatesCachedAt']);
    const backfill = await placeCache.updateMany(needsClock, [{ $set: { coordinatesCachedAt: { $ifNull: ['$updatedAt', '$createdAt'] } } }]);
    backfilled = backfill.modifiedCount;
    // 2. delete what is old enough to be expired (coordinates only)
    const expiredFilter = expiredCoordinatesFilter(now);
    for await (const doc of placeCache.find(expiredFilter, { projection: { _id: 1 } })) note(COLLECTIONS.placeCache, doc._id, ['latitude', 'longitude', 'coordinatesCachedAt']);
    const removal = await placeCache.updateMany(expiredFilter, { $unset: { latitude: '', longitude: '', coordinatesCachedAt: '' } });
    expired = removal.modifiedCount;
  }

  let searchDocs = 0;
  const searchCache = await collectionIfExists(db, COLLECTIONS.destinationSearchCache);
  if (searchCache) {
    for (const change of await searchCacheChanges(searchCache)) {
      await searchCache.updateOne({ _id: change._id } as Document, { $set: { results: change.results } });
      note(COLLECTIONS.destinationSearchCache, change._id, ['results']);
      searchDocs += 1;
    }
  }

  let destinationDocs = 0;
  const destination = await collectionIfExists(db, COLLECTIONS.destination);
  if (destination) {
    for (const doc of await destinationIdsWithGooglePhotos(destination)) {
      await destination.updateOne({ _id: doc._id } as Document, { $set: { photos: doc.photos } });
      note(COLLECTIONS.destination, doc._id, ['photos']);
      destinationDocs += 1;
    }
  }

  let mappingNames = 0;
  let mappingBackfilled = 0;
  let mappingExpired = 0;
  const mappings = await collectionIfExists(db, COLLECTIONS.hotelProviderMapping);
  if (mappings) {
    // 1. the stored Google business name (the review screen now reads it from PlaceCache)
    const named = hasField('googleHotelName');
    for await (const doc of mappings.find(named, { projection: { _id: 1 } })) note(COLLECTIONS.hotelProviderMapping, doc._id, ['googleHotelName']);
    mappingNames = (await mappings.updateMany(named, { $unset: { googleHotelName: '' } })).modifiedCount;
    // 2. a real clock for Google coordinates that have none: createdAt first, because it is never later than the real fetch, so a row can only expire
    //    EARLIER than strictly necessary, never later (raw driver: updatedAt is NOT bumped)
    const needsClock = {
      $and: [
        { $or: [hasField('googleLatitude'), hasField('googleLongitude'), hasField('distanceMeters')] },
        { googleCoordinatesCachedAt: null },
        { $or: [hasField('createdAt'), hasField('updatedAt')] }
      ]
    };
    for await (const doc of mappings.find(needsClock, { projection: { _id: 1 } })) note(COLLECTIONS.hotelProviderMapping, doc._id, ['googleCoordinatesCachedAt']);
    mappingBackfilled = (await mappings.updateMany(needsClock, [{ $set: { googleCoordinatesCachedAt: { $ifNull: ['$createdAt', '$updatedAt'] } } }])).modifiedCount;
    // 3. delete what is old enough to be expired: the Google coordinates and the distance computed from them
    const expiredFilter = expiredMappingCoordinatesFilter(now);
    for await (const doc of mappings.find(expiredFilter, { projection: { _id: 1 } })) note(COLLECTIONS.hotelProviderMapping, doc._id, ['googleLatitude', 'googleLongitude', 'distanceMeters', 'googleCoordinatesCachedAt']);
    mappingExpired = (await mappings.updateMany(expiredFilter, { $unset: { googleLatitude: '', googleLongitude: '', distanceMeters: '', googleCoordinatesCachedAt: '' } })).modifiedCount;
  }

  return {
    photosCleared: { placeCache: placePhotos, destinationSearchCache: searchDocs, destination: destinationDocs },
    coordinatesBackfilled: backfilled,
    coordinatesExpired: expired,
    mappings: { namesRemoved: mappingNames, coordinatesBackfilled: mappingBackfilled, coordinatesExpired: mappingExpired },
    manifestLines
  };
}

/** The document count of every collection in a report (a missing collection counts as 0): what --expect-counts is checked against. */
export function reportCounts(report: RetentionReport): Record<string, number> {
  return Object.fromEntries(report.collections.map((entry) => [entry.collection, entry.totalDocuments]));
}

/**
 * Asks the connected server for its own host name (the read-only hostInfo command) and judges it against `machine`. A failure to ask (no permission, an old server)
 * is "unverifiable", never "verified". Reads nothing from any collection.
 */
export async function checkServerIdentity(db: Db, machine: string, acknowledged?: string): Promise<ServerIdentity> {
  try {
    const info = (await db.admin().command({ hostInfo: 1 })) as { system?: { hostname?: unknown } };
    return judgeServerIdentity({ reported: info?.system?.hostname, machine, acknowledged });
  } catch {
    return judgeServerIdentity({ reported: undefined, machine, acknowledged });
  }
}
