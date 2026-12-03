import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({ isLocalDevelopment: vi.fn(() => false) }));
// Owner exclusions are covered in route.exclusion.test.ts; here nothing is excluded, so no database is reached.
vi.mock('@/services/properties/propertyExclusion.service', () => ({
  ExclusionLookupError: class ExclusionLookupError extends Error {},
  getActiveExclusionSet: async () => new Set<string>()
}));

const NAME = 'places/ChIJabc123/photos/AVxyz789';
const TEST_KEY = 'test-key-not-real-1234567890';
const ENV_KEYS = ['GOOGLE_PLACES_API_KEY', 'GOOGLE_PHOTO_DISPLAY_MODE', 'GOOGLE_PHOTO_PROXY_MODE'] as const;
const saved: Record<string, string | undefined> = {};

let GET: (request: Request) => Promise<Response>;
const req = (query: string) => new Request(`http://localhost/api/places/photo?${query}`);
const validQuery = `name=${encodeURIComponent(NAME)}&w=640`;
const okImage = () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });

beforeEach(async () => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.GOOGLE_PLACES_API_KEY = TEST_KEY;
  delete process.env.GOOGLE_PHOTO_PROXY_MODE;
  vi.resetModules();
  ({ GET } = await import('./route'));
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('legacy photo route in display-time mode', () => {
  it.each(['display-time', ' Display-Time ', 'DISPLAY-TIME'])('answers 404 at once, cached for the CDN, with no Google call and no logging (mode %j)', async (mode) => {
    process.env.GOOGLE_PHOTO_DISPLAY_MODE = mode;
    const fetchSpy = vi.spyOn(global, 'fetch');
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const infoLog = vi.spyOn(console, 'info').mockImplementation(() => {});

    const res = await GET(req(validQuery));

    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=60, s-maxage=300');
    expect(await res.json()).toEqual({ error: 'Not found' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(errorLog).not.toHaveBeenCalled();
    expect(infoLog).not.toHaveBeenCalled();
  });

  it('answers before request validation, so even a malformed or missing name makes no Google call', async () => {
    process.env.GOOGLE_PHOTO_DISPLAY_MODE = 'display-time';
    const fetchSpy = vi.spyOn(global, 'fetch');
    for (const query of ['w=200', 'name=not-valid', `${validQuery}&x=1`]) {
      const res = await GET(req(query));
      expect(res.status).toBe(404);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not depend on the API key or the proxy kill switch', async () => {
    process.env.GOOGLE_PHOTO_DISPLAY_MODE = 'display-time';
    delete process.env.GOOGLE_PLACES_API_KEY;
    process.env.GOOGLE_PHOTO_PROXY_MODE = 'disabled';
    const res = await GET(req(validQuery));
    expect(res.status).toBe(404);
  });
});

describe('legacy photo route in legacy mode (the rollback path) is unchanged', () => {
  it.each([undefined, 'legacy', '', 'something-else'])('still proxies the photo from Google (mode %j)', async (mode) => {
    if (mode === undefined) delete process.env.GOOGLE_PHOTO_DISPLAY_MODE;
    else process.env.GOOGLE_PHOTO_DISPLAY_MODE = mode;
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue(okImage());

    const res = await GET(req(validQuery));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('still turns an expired-name Google 400 into the same cached 502 and a single status log line', async () => {
    delete process.env.GOOGLE_PHOTO_DISPLAY_MODE;
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 400, message: 'Request contains an invalid argument.', status: 'INVALID_ARGUMENT' } }), { status: 400 })
    );

    const res = await GET(req(validQuery));

    expect(res.status).toBe(502);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=60, s-maxage=300');
    expect(errorLog.mock.calls.map((call) => String(call[0]))).toEqual(['[photo-proxy] upstream responded with status 400 (bad-request)']);
  });

  it('still rejects a malformed name with 400 before any Google call', async () => {
    delete process.env.GOOGLE_PHOTO_DISPLAY_MODE;
    const fetchSpy = vi.spyOn(global, 'fetch');
    const res = await GET(req('name=not-valid'));
    expect(res.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
