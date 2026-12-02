import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MONGO_AVAILABLE, REQUIRE_MONGO, startDisposableMongo, type DisposableMongo } from '@/lib/testing/disposableMongo';
import { PhotoPersistenceRejectedError } from '@/lib/photoPersistenceGuard';
import { DestinationSearchCache } from './DestinationSearchCache';
import { PlaceCache } from './PlaceCache';

/**
 * REAL-MONGOOSE, REAL-MONGODB behaviour of the Google photo persistence guard.
 *
 * It starts a DISPOSABLE mongod of its own (lib/testing/disposableMongo.ts: random free port, 127.0.0.1 only, a temporary data directory that is
 * deleted afterwards), runs every Mongoose write operation the models claim to protect, and then reads the RAW stored document straight from the
 * collection (not through Mongoose) to see what was really persisted. It never connects to any configured database: the URI is built there, and a
 * safety gate ("Refusing to run: not connected to the disposable test instance.") refuses to run against anything but the throwaway instance. The database
 * used is named photo-persistence-test.
 *
 * Needs a mongod binary: MONGOD_PATH, a standard install location, or `mongod` on PATH. Without one the suite is SKIPPED, loudly, unless
 * PHOTO_PERSISTENCE_REQUIRE_MONGO=1 (use that in CI to make a missing binary a failure).
 */

const RUN = MONGO_AVAILABLE;
if (!RUN) console.warn('[photoPersistence.integration] no mongod binary found: this suite is SKIPPED (set MONGOD_PATH, or PHOTO_PERSISTENCE_REQUIRE_MONGO=1 to make this a failure).');

let mongo: DisposableMongo | null = null;
beforeAll(async () => {
  if (RUN) mongo = await startDisposableMongo(mongoose, 'photo-persistence-test');
}, 120_000);
afterAll(async () => {
  await mongo?.stop();
}, 60_000);

const BAD = '/api/places/photo?name=places%2FChIJprobe%2Fphotos%2FAUacShPROBE1&w=1200';
const BAD_HOST = 'https://places.googleapis.com/v1/places/ChIJprobe/photos/AUacShPROBE2/media?maxWidthPx=800';
const BAD_NAME = 'places/ChIJprobe/photos/AUacShPROBE3';
const BAD_USERCONTENT = 'https://lh3.googleusercontent.com/places/AUacShPROBE4=s1600';
const OWN = 'https://cdn.example.com/own.jpg';
const LEAK = /AUacShPROBE|api\/places\/photo|places\.googleapis\.com|googleusercontent\.com/;

const place = (id: string, extra: Record<string, unknown> = {}) => ({
  placeId: id, name: 'Hotel', slug: `slug-${id}`, stayType: 'hotel', destinationSlug: 'manali', searchLocation: 'Manali', locationClassification: 'exact', ...extra
});
const placeKey = (id: string) => ({ placeId: id, destinationSlug: 'manali', stayType: 'hotel' });
const rawPlace = (id: string) => mongoose.connection.collection('placecaches').findOne({ placeId: id });
const rawSearch = (location: string) => mongoose.connection.collection('destinationsearchcaches').findOne({ location });
const results = (extra: Record<string, unknown> = {}) => [{ placeId: 'p1', title: 'Spot', image: BAD, photos: [BAD, BAD_HOST, OWN], ...extra }];

type Case = { label: string; id: string; seed?: Record<string, unknown>; run: (id: string) => Promise<unknown>; keepsOwn?: boolean };

const placeCases: Case[] = [
  { label: 'create (save)', id: 'pc-create', run: (id) => PlaceCache.create(place(id, { photos: [BAD, OWN, BAD_NAME] })), keepsOwn: true },
  { label: 'create([...]) array form', id: 'pc-create-array', run: (id) => PlaceCache.create([place(id, { photos: [BAD] })]) },
  { label: 'new + save', id: 'pc-newsave', run: (id) => new PlaceCache(place(id, { photos: [BAD, BAD_USERCONTENT] })).save() },
  { label: 'existing document: assign + save', id: 'pc-docset', seed: { photos: [OWN] }, run: async (id) => { const doc = await PlaceCache.findOne({ placeId: id }); doc!.photos = [BAD, OWN]; await doc!.save(); }, keepsOwn: true },
  { label: 'existing document: push + save', id: 'pc-docpush', seed: { photos: [OWN] }, run: async (id) => { const doc = await PlaceCache.findOne({ placeId: id }); doc!.photos.push(BAD); await doc!.save(); }, keepsOwn: true },
  { label: 'insertMany', id: 'pc-insertmany', run: (id) => PlaceCache.insertMany([place(id, { photos: [BAD, OWN] })]), keepsOwn: true },
  { label: 'insertMany (lean)', id: 'pc-insertmany-lean', run: (id) => PlaceCache.insertMany([place(id, { photos: [BAD] })], { lean: true }) },
  { label: 'findOneAndUpdate (plain, upsert)', id: 'pc-foau-plain', run: (id) => PlaceCache.findOneAndUpdate(placeKey(id), { ...place(id), photos: [BAD, OWN] }, { upsert: true }), keepsOwn: true },
  { label: 'findOneAndUpdate ($set, upsert)', id: 'pc-foau-set', run: (id) => PlaceCache.findOneAndUpdate(placeKey(id), { $set: { ...place(id), photos: [BAD] } }, { upsert: true }) },
  { label: 'findOneAndUpdate ($setOnInsert, upsert)', id: 'pc-foau-soi', run: (id) => PlaceCache.findOneAndUpdate(placeKey(id), { $setOnInsert: { ...place(id), photos: [BAD, OWN] } }, { upsert: true }), keepsOwn: true },
  { label: 'findByIdAndUpdate', id: 'pc-fbiau', seed: { photos: [OWN] }, run: async (id) => { const raw = await rawPlace(id); await PlaceCache.findByIdAndUpdate(raw!._id, { $set: { photos: [BAD] } }); } },
  { label: 'findOneAndReplace (upsert)', id: 'pc-foar', run: (id) => PlaceCache.findOneAndReplace(placeKey(id), place(id, { photos: [BAD, OWN] }), { upsert: true }), keepsOwn: true },
  { label: 'updateOne $set', id: 'pc-uo-set', seed: { photos: [OWN] }, run: (id) => PlaceCache.updateOne({ placeId: id }, { $set: { photos: [BAD] } }) },
  { label: 'updateOne $set dotted photos.0', id: 'pc-uo-dotted', seed: { photos: [OWN] }, run: (id) => PlaceCache.updateOne({ placeId: id }, { $set: { 'photos.0': BAD } }), keepsOwn: true },
  { label: 'updateOne $push', id: 'pc-uo-push', seed: { photos: [OWN] }, run: (id) => PlaceCache.updateOne({ placeId: id }, { $push: { photos: BAD } }), keepsOwn: true },
  { label: 'updateOne $push $each', id: 'pc-uo-pusheach', seed: { photos: [OWN] }, run: (id) => PlaceCache.updateOne({ placeId: id }, { $push: { photos: { $each: [BAD, BAD_HOST, 'https://cdn.example.com/two.jpg'] } } }), keepsOwn: true },
  { label: 'updateOne $addToSet', id: 'pc-uo-addtoset', seed: { photos: [OWN] }, run: (id) => PlaceCache.updateOne({ placeId: id }, { $addToSet: { photos: BAD } }), keepsOwn: true },
  { label: 'updateOne $addToSet $each', id: 'pc-uo-addtoset-each', seed: { photos: [OWN] }, run: (id) => PlaceCache.updateOne({ placeId: id }, { $addToSet: { photos: { $each: [BAD_NAME, BAD_USERCONTENT] } } }), keepsOwn: true },
  { label: 'updateOne $setOnInsert (upsert)', id: 'pc-uo-soi', run: (id) => PlaceCache.updateOne(placeKey(id), { $setOnInsert: { ...place(id), photos: [BAD] } }, { upsert: true }) },
  { label: 'updateMany $set', id: 'pc-um-set', seed: { photos: [OWN] }, run: (id) => PlaceCache.updateMany({ placeId: id }, { $set: { photos: [BAD] } }) },
  { label: 'updateMany dotted + $push', id: 'pc-um-dotted', seed: { photos: [OWN] }, run: (id) => PlaceCache.updateMany({ placeId: id }, { $set: { 'photos.0': BAD }, $push: { photos: BAD_HOST } }), keepsOwn: true },
  { label: 'replaceOne', id: 'pc-ro', seed: { photos: [OWN] }, run: (id) => PlaceCache.replaceOne({ placeId: id }, place(id, { photos: [BAD, OWN] })), keepsOwn: true },
  { label: 'replaceOne (upsert)', id: 'pc-ro-upsert', run: (id) => PlaceCache.replaceOne(placeKey(id), place(id, { photos: [BAD] }), { upsert: true }) },
  { label: 'bulkWrite insertOne', id: 'pc-bw-insert', run: (id) => PlaceCache.bulkWrite([{ insertOne: { document: place(id, { photos: [BAD, OWN] }) } }] as never), keepsOwn: true },
  { label: 'bulkWrite updateOne (upsert)', id: 'pc-bw-updateone', run: (id) => PlaceCache.bulkWrite([{ updateOne: { filter: placeKey(id), update: { $set: { ...place(id), photos: [BAD] } }, upsert: true } }]) },
  { label: 'bulkWrite updateOne $push/$addToSet', id: 'pc-bw-push', seed: { photos: [OWN] }, run: (id) => PlaceCache.bulkWrite([{ updateOne: { filter: { placeId: id }, update: { $push: { photos: BAD }, $addToSet: { photos: BAD_HOST } } as never } }]), keepsOwn: true },
  { label: 'bulkWrite updateMany', id: 'pc-bw-updatemany', seed: { photos: [OWN] }, run: (id) => PlaceCache.bulkWrite([{ updateMany: { filter: { placeId: id }, update: { $set: { 'photos.0': BAD } } } }]), keepsOwn: true },
  { label: 'bulkWrite replaceOne (upsert)', id: 'pc-bw-replace', run: (id) => PlaceCache.bulkWrite([{ replaceOne: { filter: placeKey(id), replacement: place(id, { photos: [BAD, OWN] }), upsert: true } }] as never), keepsOwn: true }
];

const searchCases: Case[] = [
  { label: 'create (save)', id: 'dsc-create', run: (id) => DestinationSearchCache.create({ location: id, results: results() }), keepsOwn: true },
  { label: 'new + save, then assign + save', id: 'dsc-save2', run: async (id) => { const doc = await DestinationSearchCache.create({ location: id, results: [] }); doc.results = results() as never; doc.markModified('results'); await doc.save(); }, keepsOwn: true },
  { label: 'insertMany', id: 'dsc-insertmany', run: (id) => DestinationSearchCache.insertMany([{ location: id, results: results() }]), keepsOwn: true },
  { label: 'findOneAndUpdate (plain, upsert) - the production path', id: 'dsc-foau', run: (id) => DestinationSearchCache.findOneAndUpdate({ location: id }, { location: id, results: results() }, { upsert: true }), keepsOwn: true },
  { label: 'updateOne $set results', id: 'dsc-uo-set', seed: { results: [] }, run: (id) => DestinationSearchCache.updateOne({ location: id }, { $set: { results: results() } }), keepsOwn: true },
  { label: 'updateOne $set results.0 (dotted)', id: 'dsc-uo-dotted', seed: { results: [{}] }, run: (id) => DestinationSearchCache.updateOne({ location: id }, { $set: { 'results.0': results()[0] } }), keepsOwn: true },
  { label: 'updateOne $set results.0.image (dotted, leaf)', id: 'dsc-uo-dotted-leaf', seed: { results: [{ image: OWN }] }, run: (id) => DestinationSearchCache.updateOne({ location: id }, { $set: { 'results.0.image': BAD } }), keepsOwn: false },
  { label: 'updateOne $set results.0.photos.1 (dotted, nested)', id: 'dsc-uo-dotted-nested', seed: { results: [{ photos: [OWN, OWN] }] }, run: (id) => DestinationSearchCache.updateOne({ location: id }, { $set: { 'results.0.photos.1': BAD_HOST } }), keepsOwn: true },
  { label: 'updateOne $push results', id: 'dsc-uo-push', seed: { results: [] }, run: (id) => DestinationSearchCache.updateOne({ location: id }, { $push: { results: results()[0] } }), keepsOwn: true },
  { label: 'updateOne $push $each results', id: 'dsc-uo-pusheach', seed: { results: [] }, run: (id) => DestinationSearchCache.updateOne({ location: id }, { $push: { results: { $each: results() } } }), keepsOwn: true },
  { label: 'updateOne $addToSet results', id: 'dsc-uo-addtoset', seed: { results: [] }, run: (id) => DestinationSearchCache.updateOne({ location: id }, { $addToSet: { results: results()[0] } }), keepsOwn: true },
  { label: 'updateOne $setOnInsert (upsert)', id: 'dsc-uo-soi', run: (id) => DestinationSearchCache.updateOne({ location: id }, { $setOnInsert: { location: id, results: results() } }, { upsert: true }), keepsOwn: true },
  { label: 'updateMany $set results', id: 'dsc-um', seed: { results: [] }, run: (id) => DestinationSearchCache.updateMany({ location: id }, { $set: { results: results() } }), keepsOwn: true },
  { label: 'replaceOne', id: 'dsc-ro', seed: { results: [] }, run: (id) => DestinationSearchCache.replaceOne({ location: id }, { location: id, results: results() }), keepsOwn: true },
  { label: 'findOneAndReplace (upsert)', id: 'dsc-foar', run: (id) => DestinationSearchCache.findOneAndReplace({ location: id }, { location: id, results: results() }, { upsert: true }), keepsOwn: true },
  { label: 'bulkWrite insertOne', id: 'dsc-bw-insert', run: (id) => DestinationSearchCache.bulkWrite([{ insertOne: { document: { location: id, results: results() } } }] as never), keepsOwn: true },
  { label: 'bulkWrite updateOne (upsert)', id: 'dsc-bw-updateone', run: (id) => DestinationSearchCache.bulkWrite([{ updateOne: { filter: { location: id }, update: { $set: { results: results() } }, upsert: true } }]), keepsOwn: true },
  { label: 'bulkWrite replaceOne (upsert)', id: 'dsc-bw-replace', run: (id) => DestinationSearchCache.bulkWrite([{ replaceOne: { filter: { location: id }, replacement: { location: id, results: results() }, upsert: true } }] as never), keepsOwn: true },
  { label: 'deeply nested arrays and objects', id: 'dsc-nested', run: (id) => DestinationSearchCache.create({ location: id, results: [{ a: { b: { c: [[BAD, OWN], [{ deep: BAD_HOST, ok: OWN }]] } } }] }), keepsOwn: true }
];

const described = RUN ? describe : describe.skip;

described('Google photo persistence guard against a real MongoDB (enforce, the default)', () => {
  beforeEach(() => {
    vi.stubEnv('GOOGLE_PHOTO_PERSISTENCE_MODE', '');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    return () => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    };
  });

  describe('PlaceCache', () => {
    it.each(placeCases)('$label: the stored document holds no Google photo reference', async ({ id, seed, run, keepsOwn }) => {
      if (seed) await PlaceCache.create(place(id, seed));
      await run(id);
      const stored = await rawPlace(id);
      expect(stored, 'the write must still have happened').not.toBeNull();
      expect(JSON.stringify(stored)).not.toMatch(LEAK);
      if (keepsOwn) expect(JSON.stringify(stored)).toContain('cdn.example.com');
    });

    it('a non-photo field is stored untouched (the guard does not mangle other data)', async () => {
      await PlaceCache.create(place('pc-other', { photos: [BAD], rating: 4.5, userRatingCount: 12, formattedAddress: 'Mall Road, Manali', websiteUri: 'https://hotel.example.com' }));
      const stored = await rawPlace('pc-other');
      expect(stored).toMatchObject({ name: 'Hotel', rating: 4.5, userRatingCount: 12, formattedAddress: 'Mall Road, Manali', websiteUri: 'https://hotel.example.com', photos: [] });
    });

    it('an update PIPELINE is rejected (it cannot be checked), and nothing is written', async () => {
      await PlaceCache.create(place('pc-pipeline', { photos: [OWN] }));
      await expect(PlaceCache.updateOne({ placeId: 'pc-pipeline' }, [{ $set: { photos: [BAD] } }] as never, { updatePipeline: true } as never)).rejects.toBeInstanceOf(PhotoPersistenceRejectedError);
      expect(await rawPlace('pc-pipeline')).toMatchObject({ photos: [OWN] });
    });

    it('a bulkWrite pipeline update is rejected as well', async () => {
      await PlaceCache.create(place('pc-bw-pipeline', { photos: [OWN] }));
      await expect(PlaceCache.bulkWrite([{ updateOne: { filter: { placeId: 'pc-bw-pipeline' }, update: [{ $set: { photos: [BAD] } }] } }] as never)).rejects.toBeInstanceOf(PhotoPersistenceRejectedError);
      expect(await rawPlace('pc-bw-pipeline')).toMatchObject({ photos: [OWN] });
    });
  });

  describe('DestinationSearchCache', () => {
    it.each(searchCases)('$label: the stored document holds no Google photo reference', async ({ id, seed, run, keepsOwn }) => {
      if (seed) await DestinationSearchCache.create({ location: id, ...seed });
      await run(id);
      const stored = await rawSearch(id);
      expect(stored, 'the write must still have happened').not.toBeNull();
      expect(JSON.stringify(stored)).not.toMatch(LEAK);
      if (keepsOwn) expect(JSON.stringify(stored)).toContain('cdn.example.com');
    });

    it('the production write keeps every non-photo field of every result', async () => {
      await DestinationSearchCache.findOneAndUpdate({ location: 'dsc-fields' }, { location: 'dsc-fields', results: [{ placeId: 'p9', title: 'Hadimba', rating: 4.6, image: '/images/destination-manali.jpg', photos: [] }] }, { upsert: true });
      const stored = await rawSearch('dsc-fields');
      expect(stored?.results).toEqual([{ placeId: 'p9', title: 'Hadimba', rating: 4.6, image: '/images/destination-manali.jpg', photos: [] }]);
    });

    it('an update pipeline is rejected', async () => {
      await DestinationSearchCache.create({ location: 'dsc-pipeline', results: [] });
      await expect(DestinationSearchCache.updateOne({ location: 'dsc-pipeline' }, [{ $set: { results: [{ image: BAD }] } }] as never, { updatePipeline: true } as never)).rejects.toBeInstanceOf(PhotoPersistenceRejectedError);
      expect((await rawSearch('dsc-pipeline'))?.results).toEqual([]);
    });
  });

  describe('what is NOT protected, stated so it is never assumed', () => {
    it('the raw driver bypasses Mongoose middleware entirely (Model.collection): this IS stored, which is why production code must not use it', async () => {
      await PlaceCache.collection.insertOne(place('pc-raw', { photos: [BAD] }) as never);
      expect(JSON.stringify(await rawPlace('pc-raw'))).toMatch(LEAK);
    });
  });

  describe('explicit opt-out modes keep the legacy behaviour (and warn)', () => {
    it.each(['legacy', 'shadow'])('GOOGLE_PHOTO_PERSISTENCE_MODE=%s: a Mongoose write stores the reference unchanged', async (mode) => {
      vi.stubEnv('GOOGLE_PHOTO_PERSISTENCE_MODE', mode);
      await PlaceCache.create(place(`pc-optout-${mode}`, { photos: [BAD, OWN] }));
      expect((await rawPlace(`pc-optout-${mode}`))?.photos).toEqual([BAD, OWN]);
    });
  });
});

describe('integration suite availability', () => {
  it(RUN ? 'ran against a disposable mongod' : 'was skipped: no mongod binary (set MONGOD_PATH, or PHOTO_PERSISTENCE_REQUIRE_MONGO=1 to make this a failure)', () => {
    expect(RUN || !REQUIRE_MONGO).toBe(true);
  });
});
