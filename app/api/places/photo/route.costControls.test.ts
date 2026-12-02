import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Cost controls on the legacy proxy that keep NOTHING: in-flight sharing, a concurrency cap, a bot policy and aggregate metrics.
// No database (the exclusion service is mocked), no Google (fetch is mocked).
vi.mock('@/lib/env', () => ({ isLocalDevelopment: vi.fn(() => false) }));
vi.mock('@/services/properties/propertyExclusion.service', () => ({
  ExclusionLookupError: class ExclusionLookupError extends Error {},
  getActiveExclusionSet: async () => new Set<string>()
}));

const NAME = 'places/ChIJabc123/photos/AVxyzSECRET789';
const KEY = 'test-key-not-real-1234567890';
const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const ENV_KEYS = ['GOOGLE_PLACES_API_KEY', 'GOOGLE_PHOTO_PROXY_MAX_CONCURRENT_UPSTREAM', 'GOOGLE_PHOTO_PROXY_BOT_POLICY', 'GOOGLE_PHOTO_PROXY_MODE', 'GOOGLE_API_BUDGET_MODE'] as const;
const saved: Record<string, string | undefined> = {};
let GET: (request: Request) => Promise<Response>;
let metrics: typeof import('@/lib/photoRouteMetrics');

const req = (name = NAME, w = 640, headers: Record<string, string> = { 'user-agent': BROWSER }) =>
  new Request(`http://localhost/api/places/photo?name=${encodeURIComponent(name)}&w=${w}`, { headers: { 'x-forwarded-for': '203.0.113.9', ...headers } });
const image = () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

async function load(env: Record<string, string> = {}) {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.GOOGLE_PLACES_API_KEY = KEY;
  for (const key of ENV_KEYS.slice(1)) delete process.env[key];
  Object.assign(process.env, env);
  vi.resetModules();
  metrics = await import('@/lib/photoRouteMetrics');
  ({ GET } = await import('./route'));
  metrics.resetPhotoMetrics();
}

beforeEach(() => vi.spyOn(console, 'info').mockImplementation(() => undefined));
afterEach(() => {
  vi.restoreAllMocks();
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('in-flight sharing (not a cache)', () => {
  it('three overlapping requests for the same photo and width make ONE Google request and all get the image', async () => {
    await load();
    const gate = deferred<Response>();
    const fetchSpy = vi.spyOn(global, 'fetch').mockReturnValue(gate.promise);
    const pending = [GET(req()), GET(req()), GET(req())];
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    gate.resolve(image());
    const responses = await Promise.all(pending);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3]);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('content-type')).toBe('image/jpeg');
    }
    expect(metrics.photoMetricsSnapshot('legacy')).toMatchObject({ requests: 3, upstreamMedia: 1, served: 1, coalesced: 2 });
  });

  it('it is not a cache: the same request AFTER the first finished reaches Google again', async () => {
    await load();
    const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(async () => image());
    await GET(req());
    await GET(req());
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('a different width or a different photo is a different fetch', async () => {
    await load();
    const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(async () => image());
    await Promise.all([GET(req(NAME, 640)), GET(req(NAME, 1200)), GET(req('places/ChIJabc123/photos/AVother', 640))]);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('a shared FAILURE is shared too (one Google request), and is still never cached', async () => {
    await load();
    const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(async () => new Response('{}', { status: 500 }));
    const responses = await Promise.all([GET(req()), GET(req())]);
    expect(responses.map((response) => response.status)).toEqual([502, 502]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await GET(req());
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe('bounded concurrency', () => {
  it('beyond the cap a request gets a fast, uncacheable 503 and makes NO Google request; capacity returns when the fetches finish', async () => {
    await load({ GOOGLE_PHOTO_PROXY_MAX_CONCURRENT_UPSTREAM: '2' });
    const gates = [deferred<Response>(), deferred<Response>()];
    let call = 0;
    const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(() => (call < 2 ? gates[call++].promise : Promise.resolve(image())));
    const running = [GET(req('places/ChIJabc123/photos/A1')), GET(req('places/ChIJabc123/photos/A2'))];
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    const refused = await GET(req('places/ChIJabc123/photos/A3'));
    expect(refused.status).toBe(503);
    expect(refused.headers.get('cache-control')).toBe('no-store');
    expect(refused.headers.get('retry-after')).toBe('5');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(metrics.photoMetricsSnapshot('legacy').busy).toBe(1);
    gates.forEach((gate) => gate.resolve(image()));
    await Promise.all(running);
    expect((await GET(req('places/ChIJabc123/photos/A3'))).status).toBe(200);
  });

  it('a request that SHARES a running fetch is not refused when the cap is full (it costs no slot)', async () => {
    await load({ GOOGLE_PHOTO_PROXY_MAX_CONCURRENT_UPSTREAM: '1' });
    const gate = deferred<Response>();
    const fetchSpy = vi.spyOn(global, 'fetch').mockReturnValue(gate.promise);
    const first = GET(req());
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const second = GET(req());
    gate.resolve(image());
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe('crawler policy', () => {
  const BOT = { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' };

  it('default (allow): a crawler is served exactly like a visitor and only counted', async () => {
    await load();
    vi.spyOn(global, 'fetch').mockImplementation(async () => image());
    expect((await GET(req(NAME, 640, BOT))).status).toBe(200);
    expect(metrics.photoMetricsSnapshot('legacy')).toMatchObject({ botSeen: 1, botBlocked: 0, served: 1 });
  });

  it('block: a crawler is refused before any database or Google call, with a response no shared cache may keep', async () => {
    await load({ GOOGLE_PHOTO_PROXY_BOT_POLICY: 'block' });
    const fetchSpy = vi.spyOn(global, 'fetch');
    const response = await GET(req(NAME, 640, BOT));
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(metrics.photoMetricsSnapshot('legacy')).toMatchObject({ botSeen: 1, botBlocked: 1, upstreamMedia: 0 });
  });

  it('block: a normal browser is still served', async () => {
    await load({ GOOGLE_PHOTO_PROXY_BOT_POLICY: 'block' });
    vi.spyOn(global, 'fetch').mockImplementation(async () => image());
    expect((await GET(req())).status).toBe(200);
  });
});

describe('metrics never contain a key, name, token, URL or user agent', () => {
  it('the aggregate line carries only the route label and numbers', async () => {
    await load();
    vi.spyOn(global, 'fetch').mockImplementation(async () => image());
    const log = vi.fn();
    await GET(req());
    metrics.recordPhotoMetric('legacy', 'requests', log, Date.now() + metrics.PHOTO_METRICS_WINDOW_MS + 1);
    const text = JSON.stringify(log.mock.calls);
    for (const secret of [KEY, 'AVxyzSECRET789', 'ChIJabc123', 'places/', 'Mozilla', '203.0.113.9']) expect(text).not.toContain(secret);
  });

  it('the route itself logs none of them either', async () => {
    await load();
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    vi.spyOn(global, 'fetch').mockImplementation(async () => new Response('{"error":{"status":"PERMISSION_DENIED"}}', { status: 403 }));
    await GET(req());
    const text = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    for (const secret of [KEY, 'AVxyzSECRET789']) expect(text).not.toContain(secret);
  });
});
