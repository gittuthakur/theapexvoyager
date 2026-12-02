/**
 * The ONE place that decides whether a Google photo reference may be written to, or served back from, stored data.
 *
 * Three layers use it:
 *   1. the production call sites (lib/staysRefresh.ts, lib/destinations.ts) and the read paths (lib/stays.ts, lib/destinations.ts);
 *   2. the two cache models (models/PlaceCache.ts, models/DestinationSearchCache.ts), through lib/photoPersistenceHooks.ts, which
 *      applies `scrubUpdateDocument`, `scrubBulkOperations` and `scrubDeep` to every Mongoose write operation listed there;
 *   3. nothing else. A write that does not go through Mongoose middleware (the raw driver: `Model.collection.*`, `Model.db.collection()`,
 *      another client entirely) is NOT covered by any of this, and lib/photoPersistenceRatchet.test.ts forbids production code from
 *      using those APIs on the guarded models.
 *
 * Classification reuses lib/photoProvenance.ts (`isGoogleOriginImageUrl`). In `enforce` mode (the default, see
 * lib/photoPersistenceMode.ts) any string that is Google-origin (the photo proxy path, a Google photo host, a photo resource name,
 * also when percent-encoded) is removed wherever it sits in a document, update, array or nested object, whatever the field is called
 * or how it is addressed (`photos`, `photos.0`, `results.3.image`, `$push`, `$addToSet`, `$each`, `$setOnInsert`, a replacement
 * document, a bulk operation). First-party values pass through untouched. Non-plain values (Date, ObjectId, Buffer) are kept as they are.
 * In `legacy`/`shadow` mode every function returns its input unchanged, and a write in those modes logs a warning (once per process).
 *
 * Nothing here logs a URL, photo name, token or Place ID: only counts.
 */
import { isGoogleOriginImageUrl } from '@/lib/photoProvenance';
import { isPhotoPersistenceEnforced, photoPersistenceMode } from '@/lib/photoPersistenceMode';

type Env = Record<string, string | undefined>;

let warnedOptOutWrite = false;

/** Called by every write path. In an explicit opt-out mode it says so, once per process, with no data in the message. */
export function noteWriteMode(env: Env, warn: (message: string) => void = console.warn): void {
  const mode = photoPersistenceMode(env);
  if (mode === 'enforce' || warnedOptOutWrite) return;
  warnedOptOutWrite = true;
  try {
    warn(`[photo-persistence] GOOGLE_PHOTO_PERSISTENCE_MODE=${mode}: Google photo references are being written to storage unchanged. Remove the variable to enforce.`);
  } catch {
    // logging must never break a write
  }
}

/** Test hook only: lets a test observe the once-per-process warning again. */
export function resetWriteModeWarning(): void {
  warnedOptOutWrite = false;
}

/** Thrown, in enforce mode, for a write whose content cannot be checked (an update pipeline). The write does not happen. */
export class PhotoPersistenceRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhotoPersistenceRejectedError';
  }
}

/** A photo list with every Google-origin entry removed (order of the rest kept). Anything that is not a list becomes []. */
export function withoutGooglePhotos(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && !isGoogleOriginImageUrl(item));
}

/** What a write may store as a photo list: the same list in an opt-out mode, otherwise only first-party entries. */
export function photosForPersistence(photos: string[], env: Env): string[] {
  noteWriteMode(env);
  // An opt-out mode returns the very same value (even a malformed one), so its writes stay byte-for-byte what they always were.
  return isPhotoPersistenceEnforced(env) ? withoutGooglePhotos(photos) : photos;
}

/** What a READ of an older stored record may return as a photo list (a record written before enforcement can still carry names). */
export function storedPhotosForRead(value: unknown, env: Env): string[] {
  if (!Array.isArray(value)) return [];
  if (isPhotoPersistenceEnforced(env)) return withoutGooglePhotos(value);
  // Opt-out: the very same array when it is already a list of strings, so the read is byte-for-byte what it always was.
  return value.every((item) => typeof item === 'string') ? (value as string[]) : value.filter((item): item is string => typeof item === 'string');
}

/** A single stored image URL (e.g. a destination's `image`): a Google-origin one is replaced by `fallback` in enforce mode. */
export function storedImageForRead(image: string, fallback: string, env: Env): string {
  return isPhotoPersistenceEnforced(env) && isGoogleOriginImageUrl(image) ? fallback : image;
}

/** The destination fields that can carry a stored Google photo reference. */
interface DestinationPhotoFields {
  placeId?: string;
  photos?: string[];
  image: string;
}

/**
 * A Google-sourced destination (one with a Place ID) as it may be CACHED in enforce mode: no stored photo, the existing first-party fallback
 * image. Curated destinations (no Place ID) and opt-out modes are returned as they are. Applied after the display-time stripping, so
 * it changes nothing when that already removed the references.
 */
export function destinationForPersistence<T extends DestinationPhotoFields>(destination: T, fallbackImage: string, env: Env): T {
  noteWriteMode(env);
  if (!destination.placeId || !isPhotoPersistenceEnforced(env)) return destination;
  return { ...destination, photos: [], image: fallbackImage };
}

/**
 * A cached destination as it may be SERVED in enforce mode: a record written before enforcement can still hold Google photo references;
 * they are dropped (photos) or replaced by the fallback (image). First-party photos stay. Curated destinations and opt-out modes are as is.
 */
export function storedDestinationForRead<T extends DestinationPhotoFields>(destination: T, fallbackImage: string, env: Env): T {
  if (!destination.placeId || !isPhotoPersistenceEnforced(env)) return destination;
  return { ...destination, photos: storedPhotosForRead(destination.photos, env), image: storedImageForRead(destination.image, fallbackImage, env) };
}

// ---- deep scrubbing -----------------------------------------------------------------------------------------------------------

const REMOVED = Symbol('removed');
const MAX_DEPTH = 64;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export interface Scrubbed<T> {
  value: T;
  /** How many Google-origin strings were removed (a removed property or array element counts once). */
  removed: number;
}

/**
 * Deep copy with every Google-origin string removed: from arrays (the element is dropped), from objects (the property is dropped), at any depth.
 * Never mutates its input. A cycle or excessive depth cannot be proven safe, so it is dropped too. Not mode-aware: callers decide whether to use it.
 */
export function scrubDeep<T>(input: T): Scrubbed<T> {
  let removed = 0;
  const active = new WeakSet<object>();

  function clean(value: unknown, depth: number): unknown {
    if (typeof value === 'string') {
      if (isGoogleOriginImageUrl(value)) {
        removed += 1;
        return REMOVED;
      }
      return value;
    }
    if (value === null || typeof value !== 'object') return value;
    if (depth > MAX_DEPTH || active.has(value)) {
      removed += 1;
      return REMOVED;
    }
    if (!Array.isArray(value) && !isPlainObject(value)) return value; // Date, ObjectId, Buffer, ...: not text, kept as is
    active.add(value);
    try {
      if (Array.isArray(value)) {
        const out: unknown[] = [];
        for (const item of value) {
          const cleaned = clean(item, depth + 1);
          if (cleaned !== REMOVED) out.push(cleaned);
        }
        return out;
      }
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value)) {
        if (key === '__proto__') continue;
        if (isGoogleOriginImageUrl(key)) {
          removed += 1;
          continue;
        }
        const cleaned = clean(value[key], depth + 1);
        if (cleaned !== REMOVED) out[key] = cleaned;
      }
      return out;
    } finally {
      active.delete(value);
    }
  }

  const result = clean(input, 0);
  return { value: (result === REMOVED ? undefined : result) as T, removed };
}

/** Deep backstop for a document about to be written (e.g. DestinationSearchCache.results). Opt-out modes return it as is. */
export function scrubDocumentForPersistence<T>(doc: T, env: Env): Scrubbed<T> {
  noteWriteMode(env);
  if (!isPhotoPersistenceEnforced(env)) return { value: doc, removed: 0 };
  return scrubDeep(doc);
}

// ---- Mongo write payloads -------------------------------------------------------------------------------------------------------

/**
 * A Mongo update or replacement document. Every operator form is covered because the whole document is scrubbed value by value
 * (`$set`, `$setOnInsert`, `$push`, `$addToSet` with or without `$each`, a dotted path such as `photos.0`, a plain replacement).
 * An operator block left empty is removed so Mongo does not reject the rest of the update. An UPDATE PIPELINE (an array of stages)
 * cannot be checked (a stage can build a value at run time), so in enforce mode it is rejected, not passed through.
 */
export function scrubUpdateDocument(update: unknown, env: Env): Scrubbed<unknown> {
  noteWriteMode(env);
  if (!isPhotoPersistenceEnforced(env)) return { value: update, removed: 0 };
  if (Array.isArray(update)) {
    throw new PhotoPersistenceRejectedError('Update pipelines are not allowed on collections that must not store Google photo references. Use a plain update document.');
  }
  if (!isPlainObject(update)) return { value: update, removed: 0 };
  const { value, removed } = scrubDeep(update);
  const result = value as Record<string, unknown>;
  for (const key of Object.keys(result)) {
    const block = result[key];
    if (key.startsWith('$') && isPlainObject(block) && Object.keys(block).length === 0) delete result[key];
  }
  return { value: result, removed };
}

type BulkOperation = Record<string, unknown>;

/**
 * Scrubs a `bulkWrite` operation list IN PLACE (the driver reads the same array afterwards): `insertOne.document`, `replaceOne.replacement`,
 * `updateOne.update` and `updateMany.update`. Returns how many Google-origin values were removed. Delete operations carry no content.
 */
export function scrubBulkOperations(operations: unknown, env: Env): number {
  noteWriteMode(env);
  if (!isPhotoPersistenceEnforced(env) || !Array.isArray(operations)) return 0;
  let removed = 0;
  for (const operation of operations as BulkOperation[]) {
    if (!isPlainObject(operation)) continue;
    const insert = operation.insertOne;
    if (isPlainObject(insert) && 'document' in insert) {
      const result = scrubDeepInPlaceOrReplace(insert, 'document');
      removed += result;
    }
    const replace = operation.replaceOne;
    if (isPlainObject(replace) && 'replacement' in replace) removed += scrubDeepInPlaceOrReplace(replace, 'replacement');
    for (const kind of ['updateOne', 'updateMany'] as const) {
      const block = operation[kind];
      if (isPlainObject(block) && 'update' in block) {
        const result = scrubUpdateDocument(block.update, env);
        block.update = result.value;
        removed += result.removed;
      }
    }
  }
  return removed;
}

function scrubDeepInPlaceOrReplace(holder: Record<string, unknown>, key: string): number {
  const value = holder[key];
  // A Mongoose document inside a bulk operation exposes its own data; scrub its top-level paths through the document API.
  if (isMongooseDocument(value)) return scrubMongooseDocument(value);
  const result = scrubDeep(value);
  holder[key] = result.value;
  return result.removed;
}

// ---- documents (save, insertMany) ------------------------------------------------------------------------------------------------

interface MongooseDocumentLike {
  toObject(options?: Record<string, unknown>): Record<string, unknown>;
  set(path: string, value: unknown): unknown;
  markModified(path: string): void;
}

function isMongooseDocument(value: unknown): value is MongooseDocumentLike {
  return value !== null && typeof value === 'object' && typeof (value as MongooseDocumentLike).toObject === 'function' && typeof (value as MongooseDocumentLike).set === 'function' && typeof (value as MongooseDocumentLike).markModified === 'function';
}

/** Scrubs a Mongoose document through its own API (`set` + `markModified`), top-level path by top-level path. Returns the count removed. */
export function scrubMongooseDocument(doc: MongooseDocumentLike): number {
  const plain = doc.toObject({ depopulate: true, virtuals: false, getters: false });
  let removed = 0;
  for (const path of Object.keys(plain)) {
    const result = scrubDeep(plain[path]);
    if (result.removed === 0) continue;
    removed += result.removed;
    doc.set(path, result.value);
    doc.markModified(path);
  }
  return removed;
}

/** `save` and `insertMany` input: a Mongoose document is scrubbed through its API, a plain object is scrubbed in place. Returns the count removed. */
export function scrubDocumentsForSave(docs: unknown, env: Env): number {
  noteWriteMode(env);
  if (!isPhotoPersistenceEnforced(env)) return 0;
  const list = Array.isArray(docs) ? docs : [docs];
  let removed = 0;
  for (const doc of list) {
    if (isMongooseDocument(doc)) {
      removed += scrubMongooseDocument(doc);
    } else if (isPlainObject(doc)) {
      for (const key of Object.keys(doc)) {
        const result = scrubDeep(doc[key]);
        if (result.removed > 0) {
          doc[key] = result.value;
          removed += result.removed;
        }
      }
    }
  }
  return removed;
}
