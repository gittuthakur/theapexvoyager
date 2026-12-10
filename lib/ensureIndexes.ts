import type { Model } from 'mongoose';

/**
 * Initialization gate for models whose correctness depends on a UNIQUE index (quotation numbers /
 * idempotency keys, supplier codes / duplicate-name prevention, availability windows).
 *
 * Mongoose builds indexes in the background after the first connection and does not make writes wait,
 * and a failed build is silent. Awaiting this before the FIRST write of a process guarantees the unique
 * constraints exist (createIndexes is a no-op for an identical existing index) and fails the write safely if
 * they cannot be created (for example, an incompatible same-key index already exists, or missing privileges).
 *
 * Only success is cached, so a transient failure is retried on the next request. It runs only inside the
 * quotation / supplier write paths - public website routes never call it.
 */
export class IndexesNotReadyError extends Error {
  constructor(public readonly modelName: string) { super(`Required database indexes are not ready for ${modelName}`); this.name = 'IndexesNotReadyError'; }
}

type Indexable = Pick<Model<never>, 'modelName'> & { createIndexes: () => Promise<unknown> };
const ready = new WeakSet<object>();
const inflight = new WeakMap<object, Promise<void>>();

async function ensureOne(model: Indexable): Promise<void> {
  if (ready.has(model)) return;
  let running = inflight.get(model);
  if (!running) {
    running = model.createIndexes().then(() => { ready.add(model); }).finally(() => { inflight.delete(model); });
    inflight.set(model, running);
  }
  try { await running; } catch { throw new IndexesNotReadyError(model.modelName); }
}

export async function ensureModelIndexes(...models: Indexable[]): Promise<void> {
  for (const model of models) await ensureOne(model);
}
