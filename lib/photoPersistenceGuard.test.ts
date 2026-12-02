import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PhotoPersistenceRejectedError,
  noteWriteMode,
  photosForPersistence,
  resetWriteModeWarning,
  scrubBulkOperations,
  scrubDeep,
  scrubDocumentForPersistence,
  scrubDocumentsForSave,
  scrubUpdateDocument,
  storedImageForRead,
  storedPhotosForRead,
  withoutGooglePhotos
} from './photoPersistenceGuard';

const NAME = 'places/ChIJsecretGuardA/photos/AUacShGuardTokenAAAA';
const PROXY = `/api/places/photo?name=${encodeURIComponent(NAME)}&w=1200`;
const BY_PLACE = '/api/places/photo/by-place?placeId=ChIJx&i=0&w=640';
const GOOGLE_HOST = 'https://places.googleapis.com/v1/' + NAME + '/media?maxWidthPx=800';
const USERCONTENT = 'https://lh3.googleusercontent.com/places/AAAA=s1600';
const OWN = 'https://cdn.example.com/own.jpg';
const LOCAL = '/images/destination-manali.jpg';

const ENFORCE = {};
const LEGACY = { GOOGLE_PHOTO_PERSISTENCE_MODE: 'legacy' };
const SHADOW = { GOOGLE_PHOTO_PERSISTENCE_MODE: 'shadow' };
const noGoogle = (value: unknown) => expect(JSON.stringify(value)).not.toMatch(/AUacSh|api\/places\/photo|places\.googleapis\.com|googleusercontent/);

beforeEach(() => resetWriteModeWarning());

describe('withoutGooglePhotos', () => {
  it('removes every Google-origin form and keeps first-party values in order', () => {
    expect(withoutGooglePhotos([PROXY, OWN, BY_PLACE, LOCAL, GOOGLE_HOST, USERCONTENT, NAME, encodeURIComponent(PROXY)])).toEqual([OWN, LOCAL]);
  });
  it('a non-array becomes []; non-strings are dropped', () => {
    expect(withoutGooglePhotos(undefined)).toEqual([]);
    expect(withoutGooglePhotos('x')).toEqual([]);
    expect(withoutGooglePhotos([OWN, 5, null, { a: 1 }])).toEqual([OWN]);
  });
});

describe('photosForPersistence (write)', () => {
  it('enforce (default): strips Google references', () => {
    expect(photosForPersistence([PROXY, OWN], ENFORCE)).toEqual([OWN]);
  });
  it.each([LEGACY, SHADOW])('explicit opt-out %j: the same value back, and a warning is logged once with no data in it', (env) => {
    const warn = vi.fn();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const input = [PROXY, OWN];
    expect(photosForPersistence(input, env)).toBe(input);
    resetWriteModeWarning();
    noteWriteMode(env, warn);
    noteWriteMode(env, warn);
    expect(warn).toHaveBeenCalledTimes(1);
    noGoogle(warn.mock.calls[0][0]);
  });
  it('enforce never warns', () => {
    const warn = vi.fn();
    noteWriteMode(ENFORCE, warn);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('read of an older stored record', () => {
  it('enforce: drops stored Google references, keeps first-party; opt-out: the same array', () => {
    expect(storedPhotosForRead([PROXY, OWN], ENFORCE)).toEqual([OWN]);
    const stored = [PROXY, OWN];
    expect(storedPhotosForRead(stored, LEGACY)).toBe(stored);
    expect(storedPhotosForRead(undefined, ENFORCE)).toEqual([]);
  });
  it('a stored image: a Google-origin one becomes the fallback in enforce mode only', () => {
    expect(storedImageForRead(PROXY, '/fallback.jpg', ENFORCE)).toBe('/fallback.jpg');
    expect(storedImageForRead(OWN, '/fallback.jpg', ENFORCE)).toBe(OWN);
    expect(storedImageForRead(PROXY, '/fallback.jpg', LEGACY)).toBe(PROXY);
  });
});

describe('scrubDeep', () => {
  it('removes a Google string from arrays, objects, nested arrays and objects, at any depth, without mutating the input', () => {
    const input = { a: [PROXY, OWN, [GOOGLE_HOST, [NAME, LOCAL]]], b: { c: { d: [{ e: USERCONTENT, keep: OWN }] }, f: BY_PLACE }, g: 7, h: null, [PROXY]: 'x' };
    const copy = structuredClone(input);
    const { value, removed } = scrubDeep(input);
    noGoogle(value);
    expect(value).toEqual({ a: [OWN, [[LOCAL]]], b: { c: { d: [{ keep: OWN }] } }, g: 7, h: null });
    expect(removed).toBe(6);
    expect(input).toEqual(copy);
  });
  it('keeps non-text values (Date, Buffer) as they are', () => {
    const date = new Date('2026-01-01T00:00:00Z');
    const buffer = Buffer.from('x');
    const { value } = scrubDeep({ date, buffer, list: [date] });
    expect(value.date).toEqual(date);
    expect(value.buffer).toBe(buffer);
  });
  it('drops a cycle and "__proto__" rather than following them', () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    expect(scrubDeep(cyclic).value).toEqual({ a: 1 });
    const evil = JSON.parse('{"__proto__": {"polluted": true}, "ok": 1}');
    expect(scrubDeep(evil).value).toEqual({ ok: 1 });
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });
});

describe('scrubDocumentForPersistence (deep backstop)', () => {
  it('removes a Google reference at any depth and reports a count', () => {
    const doc = [{ placeId: 'a', image: PROXY, nested: { photos: [PROXY, OWN] } }];
    const { value, removed } = scrubDocumentForPersistence(doc, ENFORCE);
    noGoogle(value);
    expect(JSON.stringify(value)).toContain(OWN);
    expect(removed).toBe(2);
  });
  it('opt-out: returned as-is', () => {
    const doc = [{ image: PROXY }];
    expect(scrubDocumentForPersistence(doc, LEGACY)).toEqual({ value: doc, removed: 0 });
  });
});

describe('scrubUpdateDocument: every operator form', () => {
  const scrub = (update: unknown) => scrubUpdateDocument(update, ENFORCE).value as Record<string, Record<string, unknown>>;

  it('plain, $set and $setOnInsert (arrays and strings)', () => {
    const out = scrub({ photos: [PROXY, OWN], name: 'Hotel', image: BY_PLACE, $set: { photos: [GOOGLE_HOST, LOCAL], rating: 4 }, $setOnInsert: { photos: [PROXY], title: 't' } });
    expect(out).toMatchObject({ photos: [OWN], name: 'Hotel', $set: { photos: [LOCAL], rating: 4 }, $setOnInsert: { photos: [], title: 't' } });
    expect(out).not.toHaveProperty('image');
    noGoogle(out);
  });
  it('dotted paths: a Google value at photos.0 / results.0.image / results.2.photos.1 is dropped, siblings kept', () => {
    const out = scrub({ $set: { 'photos.0': PROXY, 'results.0.image': BY_PLACE, 'results.2.photos.1': GOOGLE_HOST, 'photos.1': OWN, location: 'm' } });
    expect(out.$set).toEqual({ 'photos.1': OWN, location: 'm' });
  });
  it('$push and $addToSet, plain and with $each', () => {
    const out = scrub({ $push: { photos: PROXY, other: { $each: [OWN, BY_PLACE] } }, $addToSet: { photos: { $each: [GOOGLE_HOST, OWN] }, tags: 't' } });
    expect(out.$push).toEqual({ other: { $each: [OWN] } });
    expect(out.$addToSet).toEqual({ photos: { $each: [OWN] }, tags: 't' });
  });
  it('an operator block that ends up empty is removed (so Mongo does not reject the rest of the update)', () => {
    const out = scrub({ $push: { photos: PROXY }, $set: { name: 'n' } });
    expect(out).toEqual({ $set: { name: 'n' } });
  });
  it('a replacement document, and nested arrays and objects inside it', () => {
    const out = scrub({ placeId: 'a', photos: [PROXY, OWN], results: [{ a: [[PROXY, OWN]], b: { c: USERCONTENT } }] });
    expect(out).toEqual({ placeId: 'a', photos: [OWN], results: [{ a: [[OWN]], b: {} }] });
  });
  it('does not mutate its input, and keeps Date values', () => {
    const update = { $set: { photos: [PROXY], updatedAt: new Date('2026-01-01T00:00:00Z') } };
    const copy = structuredClone(update);
    const out = scrub(update);
    expect(update).toEqual(copy);
    expect(out.$set.updatedAt).toEqual(new Date('2026-01-01T00:00:00Z'));
  });
  it('an update PIPELINE is rejected in enforce mode (it cannot be checked), never passed through', () => {
    expect(() => scrubUpdateDocument([{ $set: { photos: [PROXY] } }], ENFORCE)).toThrow(PhotoPersistenceRejectedError);
    expect(() => scrubUpdateDocument([], ENFORCE)).toThrow(PhotoPersistenceRejectedError);
  });
  it('opt-out modes pass everything, a pipeline included, unchanged', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const pipeline = [{ $set: { photos: [PROXY] } }];
    expect(scrubUpdateDocument(pipeline, LEGACY).value).toBe(pipeline);
    const update = { $set: { photos: [PROXY] } };
    expect(scrubUpdateDocument(update, SHADOW).value).toBe(update);
  });
});

describe('scrubBulkOperations (in place)', () => {
  it('scrubs insertOne, replaceOne, updateOne and updateMany; leaves deletes alone', () => {
    const ops: Record<string, unknown>[] = [
      { insertOne: { document: { photos: [PROXY, OWN] } } },
      { replaceOne: { filter: { a: 1 }, replacement: { photos: [BY_PLACE, OWN] } } },
      { updateOne: { filter: { a: 1 }, update: { $set: { 'photos.0': PROXY }, $push: { photos: GOOGLE_HOST }, $addToSet: { x: OWN } } } },
      { updateMany: { filter: {}, update: { $set: { photos: [USERCONTENT, OWN] } } } },
      { deleteOne: { filter: { photos: PROXY } } }
    ];
    const removed = scrubBulkOperations(ops, ENFORCE);
    expect(removed).toBe(5);
    expect(ops[0]).toEqual({ insertOne: { document: { photos: [OWN] } } });
    expect(ops[1]).toEqual({ replaceOne: { filter: { a: 1 }, replacement: { photos: [OWN] } } });
    expect(ops[2]).toEqual({ updateOne: { filter: { a: 1 }, update: { $addToSet: { x: OWN } } } });
    expect(ops[3]).toEqual({ updateMany: { filter: {}, update: { $set: { photos: [OWN] } } } });
    expect(JSON.stringify(ops[4])).toContain('AUacSh'); // a delete's FILTER is not content and is not touched
  });
  it('a pipeline inside a bulk operation is rejected', () => {
    expect(() => scrubBulkOperations([{ updateOne: { filter: {}, update: [{ $set: { photos: [PROXY] } }] } }], ENFORCE)).toThrow(PhotoPersistenceRejectedError);
  });
  it('opt-out and non-array input: nothing happens', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ops = [{ insertOne: { document: { photos: [PROXY] } } }];
    expect(scrubBulkOperations(ops, LEGACY)).toBe(0);
    expect(ops[0].insertOne.document.photos).toEqual([PROXY]);
    expect(scrubBulkOperations(undefined, ENFORCE)).toBe(0);
  });
});

describe('scrubDocumentsForSave', () => {
  it('scrubs plain documents in place, nested too', () => {
    const docs = [{ photos: [PROXY, OWN], results: [{ image: PROXY }] }, { photos: 'x' }];
    expect(scrubDocumentsForSave(docs, ENFORCE)).toBe(2);
    expect(docs).toEqual([{ photos: [OWN], results: [{}] }, { photos: 'x' }]);
  });
  it('scrubs a Mongoose-like document through set + markModified, only for the paths that changed', () => {
    const state: Record<string, unknown> = { photos: [PROXY, OWN], name: 'Hotel' };
    const modified: string[] = [];
    const doc = { toObject: () => structuredClone(state), set: (path: string, value: unknown) => (state[path] = value), markModified: (path: string) => modified.push(path) };
    expect(scrubDocumentsForSave(doc, ENFORCE)).toBe(1);
    expect(state).toEqual({ photos: [OWN], name: 'Hotel' });
    expect(modified).toEqual(['photos']);
  });
  it('opt-out: untouched', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const docs = [{ photos: [PROXY] }];
    expect(scrubDocumentsForSave(docs, LEGACY)).toBe(0);
    expect(docs[0].photos).toEqual([PROXY]);
  });
});
