/**
 * Registers the Google-photo persistence guard on a Mongoose schema. Used by exactly the two models that can hold photo data
 * (models/PlaceCache.ts, models/DestinationSearchCache.ts); lib/photoPersistenceRatchet.test.ts pins that, and
 * models/photoPersistence.integration.test.ts proves the behaviour against a real MongoDB.
 *
 * Mongoose 9 hooks registered here (each is a named function so a test can find it on the schema):
 *   query middleware: findOneAndUpdate, findOneAndReplace, updateOne, updateMany, replaceOne
 *   document middleware: save
 *   model middleware: insertMany, bulkWrite
 * (`findByIdAndUpdate`, `findByIdAndReplace`-style helpers and `Model.create` go through those.)
 *
 * NOT covered, and not claimed: the raw driver (`Model.collection.*`, `Model.db.collection(...)`), `Model.bulkSave` on documents that were
 * not loaded through the model, and any other process writing to the database. Production code must not use those APIs on a guarded
 * model; the ratchet fails if it does.
 */
import type { Schema } from 'mongoose';
import { scrubBulkOperations, scrubDocumentsForSave, scrubUpdateDocument } from '@/lib/photoPersistenceGuard';

export const GUARDED_QUERY_OPERATIONS = ['findOneAndUpdate', 'findOneAndReplace', 'updateOne', 'updateMany', 'replaceOne'] as const;
export const GUARDED_DOCUMENT_OPERATIONS = ['save'] as const;
export const GUARDED_MODEL_OPERATIONS = ['insertMany', 'bulkWrite'] as const;
export const GUARD_HOOK_NAME_PREFIX = 'photoPersistenceGuard';

interface UpdatableQuery {
  getUpdate(): unknown;
  setUpdate(update: unknown): unknown;
}

function reportRemoved(operation: string, removed: number): void {
  // Counts only: never a URL, a photo name, a token or a Place ID.
  if (removed > 0) console.warn(`[photo-persistence] ${operation}: removed ${removed} Google photo reference(s) before the write`);
}

export function registerPhotoPersistenceGuard(schema: Schema): void {
  schema.pre([...GUARDED_QUERY_OPERATIONS], function photoPersistenceGuardQuery(this: UpdatableQuery) {
    const update = this.getUpdate();
    if (update === undefined || update === null) return;
    const result = scrubUpdateDocument(update, process.env); // throws PhotoPersistenceRejectedError for an update pipeline
    if (result.value !== update) this.setUpdate(result.value);
    reportRemoved('update', result.removed);
  });

  schema.pre('save', function photoPersistenceGuardSave(this: unknown) {
    reportRemoved('save', scrubDocumentsForSave(this, process.env));
  });

  // Mongoose 9 passes the documents as the first argument (there is no next callback).
  schema.pre('insertMany', function photoPersistenceGuardInsertMany(docs: unknown) {
    reportRemoved('insertMany', scrubDocumentsForSave(docs, process.env));
  });

  // Mongoose 9 passes (operations, options). The operations array is the one the driver reads afterwards, so it is scrubbed in place.
  schema.pre('bulkWrite', function photoPersistenceGuardBulkWrite(operations: unknown) {
    reportRemoved('bulkWrite', scrubBulkOperations(operations, process.env));
  });
}
