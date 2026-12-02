import { describe, expect, it, vi } from 'vitest';
import { createInFlightCoalescer } from './photoInFlight';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createInFlightCoalescer', () => {
  it('overlapping requests for one key share ONE fetch and its result', async () => {
    const coalescer = createInFlightCoalescer<string>();
    const gate = deferred<string>();
    const fetcher = vi.fn(() => gate.promise);
    const results = [coalescer.run('k', fetcher), coalescer.run('k', fetcher), coalescer.run('k', fetcher)];
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(coalescer.size).toBe(1);
    gate.resolve('bytes');
    const settled = await Promise.all(results);
    expect(settled.map((entry) => entry.value)).toEqual(['bytes', 'bytes', 'bytes']);
    expect(settled.map((entry) => entry.coalesced)).toEqual([false, true, true]);
  });

  it('is NOT a cache: once the fetch settles, the entry is gone and the next request fetches again', async () => {
    const coalescer = createInFlightCoalescer<number>();
    let calls = 0;
    const fetcher = async () => ++calls;
    expect((await coalescer.run('k', fetcher)).value).toBe(1);
    expect(coalescer.size).toBe(0);
    expect((await coalescer.run('k', fetcher)).value).toBe(2);
    expect(coalescer.size).toBe(0);
  });

  it('different keys never share', async () => {
    const coalescer = createInFlightCoalescer<string>();
    const fetcher = vi.fn(async () => 'x');
    await Promise.all([coalescer.run('a', fetcher), coalescer.run('b', fetcher)]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('a failure is shared by the overlapping requests, and the entry is still removed afterwards', async () => {
    const coalescer = createInFlightCoalescer<string>();
    const gate = deferred<string>();
    const first = coalescer.run('k', () => gate.promise);
    const second = coalescer.run('k', () => gate.promise);
    gate.reject(new Error('upstream'));
    await expect(first).rejects.toThrow('upstream');
    await expect(second).rejects.toThrow('upstream');
    expect(coalescer.size).toBe(0);
    expect((await coalescer.run('k', async () => 'ok')).value).toBe('ok');
  });

  it('is bounded: with the table full, a new key runs on its own (not rejected, not tracked), so memory cannot grow', async () => {
    const coalescer = createInFlightCoalescer<string>(2);
    const a = deferred<string>();
    const b = deferred<string>();
    const c = deferred<string>();
    const runs = [coalescer.run('a', () => a.promise), coalescer.run('b', () => b.promise), coalescer.run('c', () => c.promise)];
    expect(coalescer.size).toBe(2);
    c.resolve('c');
    a.resolve('a');
    b.resolve('b');
    expect((await Promise.all(runs)).map((entry) => entry.value)).toEqual(['a', 'b', 'c']);
    expect(coalescer.size).toBe(0);
  });
});
