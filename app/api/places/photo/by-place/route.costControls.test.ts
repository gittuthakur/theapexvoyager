import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Cost controls on the display-time route that keep NOTHING: overlapping requests for the same photo share one Google fetch pair while it runs,
// a bot policy, and aggregate metrics. Eligibility is still checked for EVERY request. No database, no Google.
vi.mock('@/lib/env', () => ({ isLocalDevelopment: vi.fn(() => false) }));
const lookup = vi.fn();
vi.mock('@/lib/stays', () => ({ getStayByPlaceIdResult: (...args: unknown[]) => lookup(...args) }));
vi.mock('@/services/properties/propertyExclusion.service', () => ({
  ExclusionLookupError: class ExclusionLookupError extends Error {},
  getActiveExclusionSet: async () => new Set<string>()
}));

const PLACE = 'ChIJabc123';
const PHOTO_NAME = 'places/ChIJabc123/photos/AVxyzSECRETTOKEN789';
const KEY = 'test-key-not-real-1234567890';
const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const BOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const ENV_KEYS = ['GOOGLE_PLACES_API_KEY', 'GOOGLE_PHOTO_DISPLAY_MODE', 'GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS', 'GOOGLE_PHOTO_PROXY_MODE', 'GOOGLE_PHOTO_PROXY_BOT_POLICY', 'GOOGLE_PHOTO_PROXY_MAX_PER_CLIENT_PER_MINUTE'] as const;
const saved: Record<string, string | undefined> = {};
let GET: (request: Request) => Promise<Response>;
let metrics: typeof import('@/lib/photoRouteMetrics');

const req = (query = `placeId=${PLACE}&i=0&w=640`, userAgent = BROWSER) => new Request(`http://localhost/api/places/photo/by-place?${query}`, { headers: { 'user-agent': userAgent, 'x-forwarded-for': '203.0.113.9' } });
const details = () =>
  new Response(JSON.stringify({ photos: [{ name: PHOTO_NAME, widthPx: 800, heightPx: 600, googleMapsUri: 'https://www.google.com/maps/place/@1,1,3a/photos/one', authorAttributions: [{ displayName: 'Jane Doe', uri: 'https://maps.google.com/contrib/1' }] }] }), { status: 200, headers: { 'content-type': 'application/json' } });
const image = () => new Response(JSON.stringify({ photoUri: 'https://lh3.googleusercontent.com/a-/short-lived-photo' }), { status: 200, headers: { 'content-type': 'application/json' } });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

/** Routes by URL: Place Details vs photo media. */
function googleBy(handler: { details: () => Promise<Response>; media: () => Promise<Response> }) {
  return vi.spyOn(global, 'fetch').mockImplementation((input) => (String(input).includes('/media') ? handler.media() : handler.details()));
}
const callsTo = (spy: { mock: { calls: unknown[][] } }, part: string) => spy.mock.calls.filter((call) => String(call[0]).includes(part)).length;

async function load(env: Record<string, string> = {}) {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.GOOGLE_PLACES_API_KEY = KEY;
  process.env.GOOGLE_PHOTO_DISPLAY_MODE = 'display-time';
  for (const key of ENV_KEYS.slice(2)) delete process.env[key];
  Object.assign(process.env, env);
  vi.resetModules();
  metrics = await import('@/lib/photoRouteMetrics');
  ({ GET } = await import('./route'));
  metrics.resetPhotoMetrics();
}

beforeEach(() => {
  lookup.mockReset().mockResolvedValue({ status: 'found', stay: { placeId: PLACE, source: 'google' } });
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('in-flight sharing (not a cache)', () => {
  it('overlapping requests for the same photo share ONE Place Details call and ONE media metadata call, and each gets a no-store redirect and credit', async () => {
    await load();
    const gate = deferred<Response>();
    const fetchSpy = googleBy({ details: () => gate.promise, media: async () => image() });
    const pending = [GET(req()), GET(req()), GET(req())];
    await vi.waitFor(() => expect(callsTo(fetchSpy, 'places/' + PLACE)).toBe(1));
    gate.resolve(details());
    const responses = await Promise.all(pending);
    expect(callsTo(fetchSpy, '/media')).toBe(1); // exactly one media call
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    for (const response of responses) {
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('https://lh3.googleusercontent.com/a-/short-lived-photo');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(decodeURIComponent(response.headers.get('x-photo-credit') ?? '')).toBe('Jane Doe');
    }
    expect(metrics.photoMetricsSnapshot('by-place')).toMatchObject({ requests: 3, upstreamDetails: 1, upstreamMedia: 1, served: 1, coalesced: 2 });
  });

  it('eligibility is checked for EVERY request, including the ones that share a fetch (an excluded or unknown place is never served from someone else\'s fetch)', async () => {
    await load();
    const gate = deferred<Response>();
    googleBy({ details: () => gate.promise, media: async () => image() });
    lookup.mockResolvedValueOnce({ status: 'found', stay: { placeId: PLACE, source: 'google' } }).mockResolvedValueOnce({ status: 'not-found' });
    const first = GET(req());
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1));
    const second = GET(req());
    gate.resolve(details());
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(404);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('it is not a cache: the same request after the first finished reaches Google again', async () => {
    await load();
    const fetchSpy = googleBy({ details: async () => details(), media: async () => image() });
    await GET(req());
    await GET(req());
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('a different photo position, width or place is a different fetch', async () => {
    await load();
    const fetchSpy = googleBy({ details: async () => details(), media: async () => image() });
    await Promise.all([GET(req(`placeId=${PLACE}&i=0&w=640`)), GET(req(`placeId=${PLACE}&i=0&w=1200`)), GET(req(`placeId=${PLACE}&i=1&w=640`))]);
    // i=1 has no second photo in the stub, so it stops after details; the other two fetch details + media each
    expect(callsTo(fetchSpy, '/media')).toBe(2);
    expect(fetchSpy.mock.calls.length).toBeGreaterThanOrEqual(5);
  });
});

describe('crawler policy', () => {
  it('default (allow): a crawler is served like a visitor and only counted', async () => {
    await load();
    googleBy({ details: async () => details(), media: async () => image() });
    expect((await GET(req(undefined, BOT))).status).toBe(302);
    expect(metrics.photoMetricsSnapshot('by-place')).toMatchObject({ botSeen: 1, botBlocked: 0 });
  });

  it('block: a crawler is refused before the database and Google, uncacheable; a browser is still served', async () => {
    await load({ GOOGLE_PHOTO_PROXY_BOT_POLICY: 'block' });
    const fetchSpy = googleBy({ details: async () => details(), media: async () => image() });
    const refused = await GET(req(undefined, BOT));
    expect(refused.status).toBe(403);
    expect(refused.headers.get('cache-control')).toBe('no-store');
    expect(lookup).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(metrics.photoMetricsSnapshot('by-place')).toMatchObject({ botSeen: 1, botBlocked: 1 });
    expect((await GET(req())).status).toBe(302);
  });
});

describe('metrics and logs hold no secret', () => {
  it('the route logs no key, photo name or token', async () => {
    await load();
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    googleBy({ details: async () => new Response('{}', { status: 403 }), media: async () => image() });
    await GET(req());
    const text = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    for (const secret of [KEY, 'AVxyzSECRETTOKEN789']) expect(text).not.toContain(secret);
  });
});
