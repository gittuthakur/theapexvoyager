import os from 'node:os';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { cleanupExpiredCoordinates, cleanupExpiredMappingCoordinates } from '@/lib/googlePlacesRetention';
import { MigrationRefusedError, applyRetentionMigration, buildRetentionReport, checkServerIdentity } from '@/lib/googlePlacesRetentionMigration';
import { MONGO_AVAILABLE, startDisposableMongo, type DisposableMongo } from '@/lib/testing/disposableMongo';
import { DestinationSearchCache } from './DestinationSearchCache';
import { HotelProviderMapping } from './HotelProviderMapping';
import { PlaceCache } from './PlaceCache';

/**
 * REAL MongoDB behaviour of the 30-day coordinate rule and of the existing-data migration, on a DISPOSABLE mongod (lib/testing/disposableMongo.ts:
 * random port, 127.0.0.1 only, temporary data, deleted afterwards, database "retention-test"). Legacy documents are seeded through the raw driver so they
 * look exactly like data written before these rules existed. Nothing here can reach a configured database.
 */
const RUN = MONGO_AVAILABLE;
let mongo: DisposableMongo | null = null;
beforeAll(async () => {
  if (RUN) mongo = await startDisposableMongo(mongoose, 'retention-test');
}, 120_000);
afterAll(async () => {
  await mongo?.stop();
}, 60_000);

const NOW = new Date('2026-12-01T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const db = () => mongoose.connection.db!;
const places = () => db().collection('placecaches');
const searches = () => db().collection('destinationsearchcaches');
const destinations = () => db().collection('destinations');

const GOOGLE_PHOTO = '/api/places/photo?name=places%2FChIJsecret%2Fphotos%2FAUacShRETENTION1&w=1200';
const OWN_PHOTO = 'https://cdn.example.com/own.jpg';
const LAT = 31.7654321;
const LNG = 77.1234567;

const place = (placeId: string, extra: Record<string, unknown> = {}) => ({
  placeId, name: `Hotel ${placeId}`, slug: `manali-${placeId}`, stayType: 'hotel', destinationSlug: 'manali', searchLocation: 'Manali', locationClassification: 'exact',
  formattedAddress: 'Mall Road, Manali', rating: 4.4, userRatingCount: 120, photos: [], createdAt: ago(200 * DAY), updatedAt: ago(1 * DAY), ...extra
});

const described = RUN ? describe : describe.skip;

described('PlaceCache coordinate expiry on a real MongoDB', () => {
  beforeEach(async () => {
    await places().deleteMany({});
  });

  const seedBoundary = async () => {
    await places().insertMany([
      place('keep-28d', { latitude: LAT, longitude: LNG, coordinatesCachedAt: ago(28 * DAY) }),
      place('keep-just-under', { latitude: LAT, longitude: LNG, coordinatesCachedAt: ago(29 * DAY - 1) }),
      place('drop-exactly-29d', { latitude: LAT, longitude: LNG, coordinatesCachedAt: ago(29 * DAY) }),
      place('drop-31d', { latitude: LAT, longitude: LNG, coordinatesCachedAt: ago(31 * DAY) }),
      place('drop-old-clock-new-update', { latitude: LAT, longitude: LNG, coordinatesCachedAt: ago(60 * DAY), updatedAt: ago(1000) }),
      place('legacy-keep', { latitude: LAT, longitude: LNG, updatedAt: ago(2 * DAY) }),
      place('legacy-drop', { latitude: LAT, longitude: LNG, updatedAt: ago(40 * DAY) }),
      place('legacy-no-timestamps', { latitude: LAT, longitude: LNG, updatedAt: undefined, createdAt: undefined }),
      place('legacy-created-only-old', { latitude: LAT, longitude: LNG, updatedAt: undefined, createdAt: ago(35 * DAY) }),
      place('no-coordinates-old', { updatedAt: ago(300 * DAY) }),
      place('only-latitude-old', { latitude: LAT, coordinatesCachedAt: ago(45 * DAY) })
    ]);
  };

  it('deletes exactly the expired coordinates, at the exact 30-day boundary, and nothing else', async () => {
    await seedBoundary();
    const result = await cleanupExpiredCoordinates(PlaceCache, NOW);
    expect(result).toEqual({ expired: 7, deleted: 7, dryRun: false });
    const hasCoordinates = async (id: string) => {
      const doc = await places().findOne({ placeId: id });
      return Boolean(doc && (doc.latitude !== undefined || doc.longitude !== undefined));
    };
    for (const kept of ['keep-28d', 'keep-just-under', 'legacy-keep']) expect(await hasCoordinates(kept), kept).toBe(true);
    for (const dropped of ['drop-exactly-29d', 'drop-31d', 'drop-old-clock-new-update', 'legacy-drop', 'legacy-no-timestamps', 'legacy-created-only-old', 'only-latitude-old']) expect(await hasCoordinates(dropped), dropped).toBe(false);
  });

  it('keeps every Place ID, every document and every other field (the document itself is NEVER deleted)', async () => {
    await seedBoundary();
    const before = await places().find({}).sort({ placeId: 1 }).toArray();
    await cleanupExpiredCoordinates(PlaceCache, NOW);
    const after = await places().find({}).sort({ placeId: 1 }).toArray();
    expect(after.map((doc) => doc.placeId)).toEqual(before.map((doc) => doc.placeId));
    for (let index = 0; index < before.length; index += 1) {
      const { latitude, longitude, coordinatesCachedAt, updatedAt, ...restBefore } = before[index];
      const { latitude: l2, longitude: g2, coordinatesCachedAt: c2, updatedAt: u2, ...restAfter } = after[index];
      void [latitude, longitude, coordinatesCachedAt, updatedAt, l2, g2, c2, u2];
      expect(restAfter).toEqual(restBefore); // name, address, rating, slug, photos ... untouched
    }
  });

  it('is idempotent: a second run finds nothing', async () => {
    await seedBoundary();
    await cleanupExpiredCoordinates(PlaceCache, NOW);
    expect(await cleanupExpiredCoordinates(PlaceCache, NOW)).toEqual({ expired: 0, deleted: 0, dryRun: false });
  });

  it('a dry run counts but changes nothing', async () => {
    await seedBoundary();
    const before = await places().find({}).sort({ placeId: 1 }).toArray();
    expect(await cleanupExpiredCoordinates(PlaceCache, NOW, { dryRun: true })).toEqual({ expired: 7, deleted: 0, dryRun: true });
    expect(await places().find({}).sort({ placeId: 1 }).toArray()).toEqual(before);
  });

  it('there is no TTL index on the collection that could delete a whole document', async () => {
    await PlaceCache.createIndexes();
    const indexes = await places().indexes();
    expect(indexes.filter((index) => 'expireAfterSeconds' in index)).toEqual([]);
    expect(indexes.some((index) => index.key && 'coordinatesCachedAt' in index.key)).toBe(true);
  });

  it('as time passes: the same record is kept on day 29 and loses only its coordinates on day 30', async () => {
    await places().insertOne(place('ages', { latitude: LAT, longitude: LNG, coordinatesCachedAt: NOW }));
    expect((await cleanupExpiredCoordinates(PlaceCache, new Date(NOW.getTime() + 28 * DAY))).deleted).toBe(0);
    expect((await cleanupExpiredCoordinates(PlaceCache, new Date(NOW.getTime() + 29 * DAY))).deleted).toBe(1);
    const doc = await places().findOne({ placeId: 'ages' });
    expect(doc).toMatchObject({ placeId: 'ages', name: 'Hotel ages' });
    expect(doc).not.toHaveProperty('latitude');
    expect(doc).not.toHaveProperty('coordinatesCachedAt');
  });
});

described('existing-data migration on a real MongoDB', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await Promise.all([places().deleteMany({}), searches().deleteMany({}), destinations().deleteMany({})]);
    await places().insertMany([
      place('p-photo-and-coords', { photos: [GOOGLE_PHOTO, OWN_PHOTO], latitude: LAT, longitude: LNG, updatedAt: ago(2 * DAY) }),
      place('p-old-coords', { photos: [], latitude: LAT, longitude: LNG, updatedAt: ago(50 * DAY) }),
      place('p-clean', { photos: [OWN_PHOTO] }),
      place('p-photo-only', { photos: [GOOGLE_PHOTO] })
    ]);
    await searches().insertMany([
      { location: 'manali', results: [{ placeId: 'd1', title: 'Hadimba', image: GOOGLE_PHOTO, photos: [GOOGLE_PHOTO], rating: 4.6 }, { title: 'Curated', image: '/images/x.jpg', photos: [] }], createdAt: ago(1 * DAY), updatedAt: ago(1 * DAY) },
      { location: 'kasol', results: [{ placeId: 'd2', title: 'Kasol', image: '/images/destination-manali.jpg', photos: [] }], createdAt: ago(1 * DAY), updatedAt: ago(1 * DAY) }
    ]);
    await destinations().insertMany([
      { slug: 'manali', title: 'Manali', image: '/images/destination-manali.jpg', photos: [GOOGLE_PHOTO, '/images/m1.jpg'], placeId: 'ChIJmanali', rating: 4.8 },
      { slug: 'kasol', title: 'Kasol', image: '/images/kasol.jpg', photos: ['/images/k1.jpg'] }
    ]);
  });

  const snapshot = async () => ({ p: await places().find({}).sort({ placeId: 1 }).toArray(), s: await searches().find({}).sort({ location: 1 }).toArray(), d: await destinations().find({}).sort({ slug: 1 }).toArray() });
  const options = (lines: string[] = []) => ({ snapshotId: 'atlas-snap-123', confirmDatabase: 'retention-test', writeManifestLine: (line: string) => void lines.push(line) });

  it('the dry-run report counts documents per collection and field, and changes NOTHING', async () => {
    const before = await snapshot();
    const report = await buildRetentionReport(db(), NOW);
    expect(await snapshot()).toEqual(before);
    const count = (collection: string, fieldStart: string) => report.collections.find((entry) => entry.collection === collection)!.fields.find((field) => field.field.startsWith(fieldStart))!.documents;
    expect(report.database).toBe('retention-test');
    expect(count('placecaches', 'photos')).toBe(2);
    expect(count('placecaches', 'latitude/longitude (stored)')).toBe(2);
    expect(count('placecaches', 'coordinatesCachedAt (missing)')).toBe(2);
    expect(count('placecaches', 'latitude+longitude')).toBe(1); // only p-old-coords is 29 days or older
    expect(count('placecaches', 'name')).toBe(4);
    expect(count('destinationsearchcaches', 'results (Google photo references)')).toBe(1);
    expect(count('destinations', 'photos')).toBe(1);
    expect(count('destinations', 'rating')).toBe(1);
    expect(report.summary.placeIdsAffected).toBe(0);
    expect(report.decisionRequired.length).toBeGreaterThan(0);
    for (const entry of report.collections.flatMap((collection) => collection.fields)) expect(entry.action).toMatch(/^(UNSET|REWRITE|BACKFILL|NOT CHANGED|kept)/);
    // the report carries counts and field names only
    const text = JSON.stringify(report);
    for (const secret of ['AUacShRETENTION1', 'ChIJsecret', String(LAT), String(LNG), 'p-photo-and-coords', 'Hadimba']) expect(text).not.toContain(secret);
  });

  it('refuses to apply without a snapshot id, or with the wrong database name, and changes nothing', async () => {
    const before = await snapshot();
    await expect(applyRetentionMigration(db(), NOW, { ...options(), snapshotId: '  ' })).rejects.toBeInstanceOf(MigrationRefusedError);
    await expect(applyRetentionMigration(db(), NOW, { ...options(), confirmDatabase: 'production' })).rejects.toBeInstanceOf(MigrationRefusedError);
    expect(await snapshot()).toEqual(before);
  });

  it('apply: removes Google photo references, expires old coordinates, backfills the clock, and preserves everything else', async () => {
    const lines: string[] = [];
    const result = await applyRetentionMigration(db(), NOW, options(lines));
    expect(result.photosCleared).toEqual({ placeCache: 2, destinationSearchCache: 1, destination: 1 });
    expect(result.coordinatesExpired).toBe(1);

    const byId = async (placeId: string) => places().findOne({ placeId });
    expect((await byId('p-photo-and-coords'))?.photos).toEqual([OWN_PHOTO]);
    expect((await byId('p-photo-only'))?.photos).toEqual([]);
    expect((await byId('p-clean'))?.photos).toEqual([OWN_PHOTO]);
    // the young record keeps coordinates and now has a real clock equal to its updatedAt (updatedAt itself was not bumped)
    const young = await byId('p-photo-and-coords');
    expect(young?.latitude).toBe(LAT);
    expect(young?.coordinatesCachedAt).toEqual(ago(2 * DAY));
    expect(young?.updatedAt).toEqual(ago(2 * DAY));
    // the old record lost ONLY its coordinates
    const old = await byId('p-old-coords');
    expect(old).not.toHaveProperty('latitude');
    expect(old).not.toHaveProperty('longitude');
    expect(old).not.toHaveProperty('coordinatesCachedAt');
    expect(old).toMatchObject({ placeId: 'p-old-coords', name: 'Hotel p-old-coords', formattedAddress: 'Mall Road, Manali', rating: 4.4, userRatingCount: 120, slug: 'manali-p-old-coords' });
    // every Place ID survived and no document was removed
    expect((await places().find({}).toArray()).map((doc) => doc.placeId).sort()).toEqual(['p-clean', 'p-old-coords', 'p-photo-and-coords', 'p-photo-only']);

    // destination search cache: Google result loses its photos and gets the first-party fallback image; the other result and the other document are untouched
    const manali = await searches().findOne({ location: 'manali' });
    expect(JSON.stringify(manali)).not.toMatch(/AUacShRETENTION1|api\/places\/photo/);
    expect(manali?.results[0]).toMatchObject({ placeId: 'd1', title: 'Hadimba', rating: 4.6, photos: [], image: '/images/destination-manali.jpg' });
    expect(manali?.results[1]).toEqual({ title: 'Curated', image: '/images/x.jpg', photos: [] });
    expect(await searches().findOne({ location: 'kasol' })).toMatchObject({ results: [{ placeId: 'd2', title: 'Kasol', image: '/images/destination-manali.jpg', photos: [] }] });

    // curated destination: Google photo removed, curated photo, placeId and rating kept
    expect(await destinations().findOne({ slug: 'manali' })).toMatchObject({ photos: ['/images/m1.jpg'], placeId: 'ChIJmanali', rating: 4.8, title: 'Manali', image: '/images/destination-manali.jpg' });
    expect(await destinations().findOne({ slug: 'kasol' })).toMatchObject({ photos: ['/images/k1.jpg'] });

    // the manifest holds ids and field NAMES, never a value
    expect(lines.length).toBe(result.manifestLines);
    const text = lines.join('\n');
    for (const secret of ['AUacShRETENTION1', String(LAT), String(LNG), 'Hadimba', 'api/places/photo']) expect(text).not.toContain(secret);
    expect(JSON.parse(lines[0])).toMatchObject({ snapshotId: 'atlas-snap-123' });
    expect(Object.keys(JSON.parse(lines[0])).sort()).toEqual(['_id', 'at', 'collection', 'fields', 'snapshotId']);
  });

  it('is idempotent: a second apply changes nothing and the second report has nothing left to change', async () => {
    await applyRetentionMigration(db(), NOW, options());
    const afterFirst = await snapshot();
    const second = await applyRetentionMigration(db(), NOW, options());
    expect(second).toEqual({ photosCleared: { placeCache: 0, destinationSearchCache: 0, destination: 0 }, coordinatesBackfilled: 0, coordinatesExpired: 0, mappings: { namesRemoved: 0, coordinatesBackfilled: 0, coordinatesExpired: 0 }, manifestLines: 0 });
    expect(await snapshot()).toEqual(afterFirst);
    const report = await buildRetentionReport(db(), NOW);
    expect(report.summary.fieldChangesPlanned).toBe(0);
  });

  it('a record whose coordinates have no timestamp at all is treated as expired and loses them', async () => {
    await places().insertOne(place('p-no-dates', { latitude: LAT, longitude: LNG, updatedAt: undefined, createdAt: undefined }));
    await applyRetentionMigration(db(), NOW, options());
    expect(await places().findOne({ placeId: 'p-no-dates' })).not.toHaveProperty('latitude');
  });

  it('a collection that does not exist is reported as such and does not break the run', async () => {
    await destinations().drop();
    const report = await buildRetentionReport(db(), NOW);
    expect(report.collections.find((entry) => entry.collection === 'destinations')).toMatchObject({ exists: false, totalDocuments: 0 });
    await expect(applyRetentionMigration(db(), NOW, options())).resolves.toBeDefined();
  });
});

// ---- HotelProviderMapping: the 30-day rule, the stored business name, and the migration, on a real MongoDB ----------------------------------------------------

const mappings = () => db().collection('hotelprovidermappings');
const mapping = (id: string, extra: Record<string, unknown> = {}) => ({
  googlePlaceId: `ChIJmap${id}`, destinationSlug: 'shimla', provider: 'hbx', providerHotelId: `H${id}`, providerDestinationCode: 'SLV', providerHotelName: `Supplier Hotel ${id}`,
  providerLatitude: 31.1, providerLongitude: 77.1, nameSimilarity: 0.93, hasCoordinateAnomaly: false, status: 'PENDING_REVIEW', createdAt: ago(100 * DAY), updatedAt: ago(100 * DAY), ...extra
});

described('HotelProviderMapping coordinates on a real MongoDB', () => {
  beforeEach(async () => {
    await mappings().deleteMany({});
  });

  const seed = async () => {
    await mappings().insertMany([
      mapping('keep-fresh', { googleHotelName: 'Stored Name', googleLatitude: LAT, googleLongitude: LNG, distanceMeters: 40, googleCoordinatesCachedAt: ago(28 * DAY), status: 'CONFIRMED' }),
      mapping('keep-just-under', { googleLatitude: LAT, googleLongitude: LNG, distanceMeters: 40, googleCoordinatesCachedAt: ago(29 * DAY - 1) }),
      mapping('drop-exactly-29d', { googleLatitude: LAT, googleLongitude: LNG, distanceMeters: 40, googleCoordinatesCachedAt: ago(29 * DAY), status: 'CONFIRMED' }),
      mapping('drop-31d', { googleLatitude: LAT, googleLongitude: LNG, distanceMeters: 40, googleCoordinatesCachedAt: ago(31 * DAY) }),
      mapping('legacy-no-clock-old', { googleLatitude: LAT, googleLongitude: LNG, distanceMeters: 40, createdAt: ago(35 * DAY), updatedAt: ago(1 * DAY) }),
      mapping('legacy-no-clock-young', { googleLatitude: LAT, googleLongitude: LNG, distanceMeters: 40, createdAt: ago(5 * DAY), updatedAt: ago(1 * DAY) }),
      mapping('distance-only-old', { distanceMeters: 40, googleCoordinatesCachedAt: ago(45 * DAY) }),
      mapping('no-evidence', {})
    ]);
  };
  const has = async (id: string) => {
    const doc = await mappings().findOne({ googlePlaceId: `ChIJmap${id}` });
    return Boolean(doc && (doc.googleLatitude != null || doc.googleLongitude != null || doc.distanceMeters != null));
  };

  it('deletes exactly the expired Google coordinates and the distance computed from them, at the exact 30-day boundary', async () => {
    await seed();
    const result = await cleanupExpiredMappingCoordinates(HotelProviderMapping, NOW);
    expect(result).toMatchObject({ expired: 4, deleted: 4, dryRun: false });
    for (const kept of ['keep-fresh', 'keep-just-under', 'legacy-no-clock-young']) expect(await has(kept), kept).toBe(true);
    for (const dropped of ['drop-exactly-29d', 'drop-31d', 'legacy-no-clock-old', 'distance-only-old']) expect(await has(dropped), dropped).toBe(false);
  });

  it('keeps every Place ID, supplier field, score and the review status; the HBX matching data and CONFIRMED mappings are untouched', async () => {
    await seed();
    const before = await mappings().find({}).sort({ googlePlaceId: 1 }).toArray();
    await cleanupExpiredMappingCoordinates(HotelProviderMapping, NOW);
    const after = await mappings().find({}).sort({ googlePlaceId: 1 }).toArray();
    expect(after.map((doc) => doc.googlePlaceId)).toEqual(before.map((doc) => doc.googlePlaceId));
    const keep = ['googlePlaceId', 'destinationSlug', 'provider', 'providerHotelId', 'providerDestinationCode', 'providerHotelName', 'providerLatitude', 'providerLongitude', 'nameSimilarity', 'hasCoordinateAnomaly', 'status', 'googleHotelName'];
    for (let index = 0; index < before.length; index += 1) for (const field of keep) expect(after[index][field], `${before[index].googlePlaceId}.${field}`).toEqual(before[index][field]);
    const confirmed = await mappings().findOne({ googlePlaceId: 'ChIJmapdrop-exactly-29d' });
    expect(confirmed).toMatchObject({ status: 'CONFIRMED', providerHotelId: 'Hdrop-exactly-29d' }); // pricing keys: placeId + provider + providerHotelId + status
  });

  it('is idempotent, and a dry run changes nothing', async () => {
    await seed();
    const before = await mappings().find({}).sort({ googlePlaceId: 1 }).toArray();
    expect(await cleanupExpiredMappingCoordinates(HotelProviderMapping, NOW, { dryRun: true })).toMatchObject({ expired: 4, deleted: 0, dryRun: true });
    expect(await mappings().find({}).sort({ googlePlaceId: 1 }).toArray()).toEqual(before);
    await cleanupExpiredMappingCoordinates(HotelProviderMapping, NOW);
    expect(await cleanupExpiredMappingCoordinates(HotelProviderMapping, NOW)).toMatchObject({ expired: 0, deleted: 0 });
  });

  it('createPendingCandidate writes through the real model: no business name, evidence only with its clock', async () => {
    const { createPendingCandidate } = await import('@/services/pricing/hotelMappingRegistry.service');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // connectDB() reads MONGODB_URI: point it at the disposable mongod this suite started (never anything else), and restore it afterwards.
    const previousUri = process.env.MONGODB_URI;
    process.env.MONGODB_URI = `mongodb://127.0.0.1:${mongo!.port}/retention-test`;
    onTestFinished(() => {
      if (previousUri === undefined) delete process.env.MONGODB_URI;
      else process.env.MONGODB_URI = previousUri;
    });
    await createPendingCandidate({
      googlePlaceId: 'ChIJreal1', destinationSlug: 'shimla', provider: 'hbx', providerHotelId: 'H1', providerDestinationCode: 'SLV', providerHotelName: 'Supplier One', nameSimilarity: 0.95,
      googleHotelName: 'Google Name', googleLatitude: LAT, googleLongitude: LNG, distanceMeters: 12, googleCoordinatesCachedAt: ago(3 * DAY), hasCoordinateAnomaly: false
    });
    const stored = await mappings().findOne({ googlePlaceId: 'ChIJreal1' });
    expect(stored).not.toHaveProperty('googleHotelName');
    expect(stored).toMatchObject({ googleLatitude: LAT, googleLongitude: LNG, distanceMeters: 12, status: 'PENDING_REVIEW' });
    expect(stored?.googleCoordinatesCachedAt).toEqual(ago(3 * DAY));
    // refreshed with no evidence (the source coordinates expired): they are removed, not kept
    await createPendingCandidate({ googlePlaceId: 'ChIJreal1', destinationSlug: 'shimla', provider: 'hbx', providerHotelId: 'H1', providerDestinationCode: 'SLV', providerHotelName: 'Supplier One', nameSimilarity: 0.95, hasCoordinateAnomaly: false });
    const refreshed = await mappings().findOne({ googlePlaceId: 'ChIJreal1' });
    for (const field of ['googleLatitude', 'googleLongitude', 'distanceMeters', 'googleCoordinatesCachedAt', 'googleHotelName']) expect(refreshed, field).not.toHaveProperty(field);
  });
});

described('migration on HotelProviderMapping rows', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await Promise.all([places().deleteMany({}), searches().deleteMany({}), destinations().deleteMany({}), mappings().deleteMany({})]);
    await mappings().insertMany([
      mapping('a', { googleHotelName: 'Stored Name A', googleLatitude: LAT, googleLongitude: LNG, distanceMeters: 30, createdAt: ago(10 * DAY), updatedAt: ago(1 * DAY), status: 'CONFIRMED' }),
      mapping('b', { googleHotelName: 'Stored Name B', googleLatitude: LAT, googleLongitude: LNG, distanceMeters: 30, createdAt: ago(50 * DAY), updatedAt: ago(1 * DAY) }),
      mapping('c', { googleHotelName: 'Stored Name C' }),
      mapping('d', {})
    ]);
  });
  const snap = async () => mappings().find({}).sort({ googlePlaceId: 1 }).toArray();
  const options = (lines: string[] = []) => ({ snapshotId: 'atlas-snap-9', confirmDatabase: 'retention-test', writeManifestLine: (line: string) => void lines.push(line) });

  it('the dry-run report counts the mapping fields and changes nothing', async () => {
    const before = await snap();
    const report = await buildRetentionReport(db(), NOW);
    expect(await snap()).toEqual(before);
    const entry = report.collections.find((collection) => collection.collection === 'hotelprovidermappings')!;
    const count = (start: string) => entry.fields.find((field) => field.field.startsWith(start))!.documents;
    expect(entry.totalDocuments).toBe(4);
    expect(count('googleHotelName')).toBe(3);
    expect(count('googleLatitude/googleLongitude/distanceMeters (stored)')).toBe(2);
    expect(count('googleCoordinatesCachedAt (missing)')).toBe(2);
    expect(count('googleLatitude+googleLongitude+distanceMeters+googleCoordinatesCachedAt (expired')).toBe(1);
    const text = JSON.stringify(report);
    for (const secret of ['Stored Name', 'ChIJmap', String(LAT), String(LNG), 'Supplier Hotel']) expect(text).not.toContain(secret);
  });

  it('apply: removes the stored Google name, backfills the clock from createdAt, deletes expired coordinates and the distance, and keeps everything else', async () => {
    const lines: string[] = [];
    const result = await applyRetentionMigration(db(), NOW, options(lines));
    expect(result.mappings).toEqual({ namesRemoved: 3, coordinatesBackfilled: 2, coordinatesExpired: 1 });
    const a = await mappings().findOne({ googlePlaceId: 'ChIJmapa' });
    expect(a).not.toHaveProperty('googleHotelName');
    expect(a).toMatchObject({ googleLatitude: LAT, distanceMeters: 30, status: 'CONFIRMED', providerHotelId: 'Ha' });
    expect(a?.googleCoordinatesCachedAt).toEqual(ago(10 * DAY)); // createdAt, never later than the real fetch
    const b = await mappings().findOne({ googlePlaceId: 'ChIJmapb' });
    for (const field of ['googleLatitude', 'googleLongitude', 'distanceMeters', 'googleCoordinatesCachedAt']) expect(b, field).not.toHaveProperty(field);
    expect(b).toMatchObject({ googlePlaceId: 'ChIJmapb', providerHotelId: 'Hb', providerHotelName: 'Supplier Hotel b', nameSimilarity: 0.93, hasCoordinateAnomaly: false, status: 'PENDING_REVIEW' });
    expect((await mappings().find({}).toArray()).map((doc) => doc.googlePlaceId).sort()).toEqual(['ChIJmapa', 'ChIJmapb', 'ChIJmapc', 'ChIJmapd']);
    const text = lines.join('\n');
    for (const secret of ['Stored Name', String(LAT), String(LNG), 'Supplier Hotel']) expect(text).not.toContain(secret);
  });

  it('is idempotent on the mapping rows too', async () => {
    await applyRetentionMigration(db(), NOW, options());
    const afterFirst = await snap();
    const second = await applyRetentionMigration(db(), NOW, options());
    expect(second.mappings).toEqual({ namesRemoved: 0, coordinatesBackfilled: 0, coordinatesExpired: 0 });
    expect(await snap()).toEqual(afterFirst);
    expect((await buildRetentionReport(db(), NOW)).summary.fieldChangesPlanned).toBe(0);
  });
});

described('server identity against a real MongoDB (the tunnel loophole)', () => {
  it('a database on THIS machine reports this machine\'s name, so it is verified (the real hostInfo answer, "<machine>:<port>", is understood)', async () => {
    expect(await checkServerIdentity(db(), os.hostname())).toEqual({ status: 'verified' });
  });

  it('the same real server, asked from a machine with another name (what a tunnel to it would look like), is a mismatch and says so', async () => {
    const verdict = await checkServerIdentity(db(), 'some-other-machine');
    expect(verdict.status).toBe('mismatch');
    if (verdict.status !== 'verified') expect(verdict.explanation).toContain('tunnel');
  });

  it('it can be acknowledged only with exactly the name the server reports', async () => {
    const reported = String(((await db().admin().command({ hostInfo: 1 })) as { system: { hostname: string } }).system.hostname).replace(/:\d+$/, '');
    expect((await checkServerIdentity(db(), 'some-other-machine', reported)).status).toBe('verified');
    expect((await checkServerIdentity(db(), 'some-other-machine', 'not-the-name')).status).toBe('mismatch');
  });

  it('a server that cannot answer hostInfo is "unverifiable", never verified', async () => {
    const broken = { admin: () => ({ command: async () => { throw new Error('not authorized'); } }) } as unknown as Parameters<typeof checkServerIdentity>[0];
    expect((await checkServerIdentity(broken, os.hostname())).status).toBe('unverifiable');
  });
});

describe('integration suite availability', () => {
  it(RUN ? 'ran against a disposable mongod' : 'was skipped: no mongod binary (set MONGOD_PATH, or PHOTO_PERSISTENCE_REQUIRE_MONGO=1 to make this a failure)', () => {
    expect(true).toBe(true);
  });
});
