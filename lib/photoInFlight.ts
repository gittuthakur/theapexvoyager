/**
 * In-flight request coalescing for Google photo requests. NOT A CACHE.
 *
 * Google's terms say a photo name cannot be cached and nothing here permits keeping photo bytes, so this keeps nothing: while one
 * upstream fetch for a key is RUNNING, further requests for the same key wait for that same fetch and share its result; the moment the
 * fetch settles (success or failure) the entry is deleted, so the next request for that key starts a new fetch. A visitor who reloads a
 * second later pays again. It only removes duplicate work between requests that overlap in time (a page with the same photo twice, many
 * visitors landing on a hot page at once, a crawler plus a visitor).
 *
 * Bounds: at most `maxEntries` fetches are tracked at once (default 200, i.e. at most 200 results alive at a time, each only until its
 * fetch finishes). A request that arrives when the table is full is not coalesced and not rejected; it simply runs on its own, so the
 * table can never grow or block anything.
 *
 * The key and the shared value live in this process's memory only for the duration of the fetch. They are never logged or written anywhere.
 */
export interface InFlightCoalescer<T> {
  /** Runs `fetcher` unless one for `key` is already running, in which case its result is shared. `coalesced` is true for the sharer. */
  run(key: string, fetcher: () => Promise<T>): Promise<{ value: T; coalesced: boolean }>;
  /** Number of fetches currently running (for tests and metrics). */
  readonly size: number;
}

export function createInFlightCoalescer<T>(maxEntries = 200): InFlightCoalescer<T> {
  const running = new Map<string, Promise<T>>();
  return {
    async run(key, fetcher) {
      const existing = running.get(key);
      if (existing) return { value: await existing, coalesced: true };
      const promise = fetcher();
      if (running.size >= maxEntries) return { value: await promise, coalesced: false };
      running.set(key, promise);
      try {
        return { value: await promise, coalesced: false };
      } finally {
        // Deleted as soon as it settles, whatever the outcome: nothing outlives the fetch.
        if (running.get(key) === promise) running.delete(key);
      }
    },
    get size() {
      return running.size;
    }
  };
}
