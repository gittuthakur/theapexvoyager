import { describe, expect, it, vi } from 'vitest';
import { ensureModelIndexes, IndexesNotReadyError } from '@/lib/ensureIndexes';

const model = (name: string, create: () => Promise<unknown>) => ({ modelName: name, createIndexes: vi.fn(create) });

describe('ensureModelIndexes (initialization gate for unique-index-dependent writes)', () => {
  it('builds the indexes once per model, then never again', async () => {
    const m = model('A', async () => undefined);
    await ensureModelIndexes(m); await ensureModelIndexes(m); await ensureModelIndexes(m);
    expect(m.createIndexes).toHaveBeenCalledTimes(1);
  });
  it('concurrent first writes share ONE index build and all wait for it', async () => {
    let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    const m = model('B', () => gate); const order: string[] = [];
    const writes = Array.from({ length: 5 }, (_, i) => ensureModelIndexes(m).then(() => order.push(`write-${i}`)));
    await Promise.resolve(); expect(order).toEqual([]);                   // nobody may write before the index exists
    release(); await Promise.all(writes);
    expect(m.createIndexes).toHaveBeenCalledTimes(1); expect(order).toHaveLength(5);
  });
  it('fails safely when indexes cannot be created: throws a generic error, leaks no driver detail', async () => {
    const m = model('C', async () => { throw new Error('IndexOptionsConflict mongodb://user:secret@host/db'); });
    const err = await ensureModelIndexes(m).catch(e => e);
    expect(err).toBeInstanceOf(IndexesNotReadyError); expect(err.message).toBe('Required database indexes are not ready for C'); expect(String(err.message)).not.toMatch(/secret|mongodb:/);
  });
  it('does not cache a failure: the next request retries, and succeeds once the problem is fixed', async () => {
    let fail = true; const m = model('D', async () => { if (fail) throw new Error('boom'); });
    await expect(ensureModelIndexes(m)).rejects.toBeInstanceOf(IndexesNotReadyError);
    fail = false; await expect(ensureModelIndexes(m)).resolves.toBeUndefined();
    await ensureModelIndexes(m); expect(m.createIndexes).toHaveBeenCalledTimes(2);
  });
  it('checks every model passed and stops at the first that is not ready', async () => {
    const ok = model('E1', async () => undefined); const bad = model('E2', async () => { throw new Error('x'); }); const after = model('E3', async () => undefined);
    await expect(ensureModelIndexes(ok, bad, after)).rejects.toBeInstanceOf(IndexesNotReadyError);
    expect(after.createIndexes).not.toHaveBeenCalled();
  });
});
