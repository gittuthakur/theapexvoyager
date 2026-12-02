import { describe, expect, it } from 'vitest';
import { GUARDED_DOCUMENT_OPERATIONS, GUARDED_MODEL_OPERATIONS, GUARDED_QUERY_OPERATIONS, GUARD_HOOK_NAME_PREFIX } from '@/lib/photoPersistenceHooks';
import { DestinationSearchCache } from './DestinationSearchCache';
import { PlaceCache } from './PlaceCache';

// Registration check on the REAL schemas (no database needed): every operation the guard claims to cover has a guard hook on both models.
// Whether the hook actually keeps a Google reference out of a stored document is proved against a real MongoDB in
// photoPersistence.integration.test.ts; this test only makes the claimed list impossible to drift from what is registered.
type HookHost = { schema: { s: { hooks: { _pres: Map<string, Array<{ fn: { name: string } }>> } } } };
const guardHooks = (model: unknown, operation: string) => ((model as HookHost).schema.s.hooks._pres.get(operation) ?? []).filter((hook) => hook.fn.name.startsWith(GUARD_HOOK_NAME_PREFIX));

const ALL_CLAIMED = [...GUARDED_QUERY_OPERATIONS, ...GUARDED_DOCUMENT_OPERATIONS, ...GUARDED_MODEL_OPERATIONS];

describe('the claimed list', () => {
  it('names every Mongoose write operation that carries content, and nothing else', () => {
    expect([...ALL_CLAIMED].sort()).toEqual(['bulkWrite', 'findOneAndReplace', 'findOneAndUpdate', 'insertMany', 'replaceOne', 'save', 'updateMany', 'updateOne']);
  });
});

describe.each([
  ['PlaceCache', PlaceCache],
  ['DestinationSearchCache', DestinationSearchCache]
])('%s', (_name, model) => {
  it.each(ALL_CLAIMED)('has exactly one guard hook registered for %s', (operation) => {
    expect(guardHooks(model, operation)).toHaveLength(1);
  });
});
