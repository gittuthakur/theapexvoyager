import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ONE Destination view, end to end, with every Google request counted. Real code throughout (destination list, credit resolver,
// image route); only MongoDB, the owner-exclusion service and `fetch` itself are replaced, so nothing can reach Google.
vi.mock('@/lib/env', () => ({ isLocalDevelopment: () => false }));
vi.mock('@/lib/stays', () => ({ getStayByPlaceIdResult: vi.fn() }));
vi.mock('@/lib/mongodb', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/models/Destination', () => ({ Destination: { find: vi.fn(), findOne: vi.fn() } }));
const cache = vi.hoisted(() => ({ findOne: vi.fn(), upsert: vi.fn() }));
vi.mock('@/models/DestinationSearchCache', () => ({ DestinationSearchCache: { findOne: cache.findOne, findOneAndUpdate: cache.upsert } }));
vi.mock('@/lib/negativeCache', () => ({ isRecentFailure: () => false, markFailure: vi.fn() }));
vi.mock('@/config/destinations.config', () => ({ destinations: [{ slug: 'manali', title: 'Manali', category: 'x', description: 'x', toursCount: 1, image: '/fallback.jpg' }] }));
const exclusions = vi.hoisted(() => vi.fn());
vi.mock('@/services/properties/propertyExclusion.service', () => ({ ExclusionLookupError: class extends Error {}, getActiveExclusionSet: exclusions }));

const A = 'ChIJviewDestA1';
const B = 'ChIJviewDestB2';
const ENV_KEYS = ['GOOGLE_PLACES_API_KEY', 'GOOGLE_PHOTO_DISPLAY_MODE', 'GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS', 'GOOGLE_PHOTO_PROXY_MODE'] as const;
const saved: Record<string, string | undefined> = {};
const leanOf = (value: unknown) => ({ lean: () => Promise.resolve(value) });
const MAPS = 'https://www.google.com/maps/photo/1';
const detailsBody = (id: string) => ({ photos: [{ name: `places/${id}/photos/AVsecret${id}`, authorAttributions: [{ displayName: 'Jane Doe', uri: 'https://maps.google.com/contrib/1' }], googleMapsUri: MAPS }] });

let urls: string[];
function installGoogle() {
  urls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('/media')) return new Response(JSON.stringify({ photoUri: 'https://lh3.googleusercontent.com/a-/short-lived-photo' }), { status: 200, headers: { 'content-type': 'application/json' } });
      const id = /\/places\/([^/?]+)/.exec(url)?.[1] ?? '';
      return new Response(JSON.stringify(detailsBody(id)), { status: 200, headers: { 'content-type': 'application/json' } });
    })
  );
}
const kind = (url: string) => (url.includes('/media') ? 'photo-media' : url.includes('searchText') ? 'text-search' : 'place-details');
const count = (name: string) => urls.filter((url) => kind(url) === name).length;

async function load(list: string) {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.GOOGLE_PLACES_API_KEY = 'test-key-not-real';
  process.env.GOOGLE_PHOTO_DISPLAY_MODE = 'display-time';
  process.env.GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS = list;
  delete process.env.GOOGLE_PHOTO_PROXY_MODE;
  vi.resetModules();
  const destinations = await import('@/lib/destinations');
  const route = await import('./route');
  return { getDestinationsForLocationResult: destinations.getDestinationsForLocationResult, GET: route.GET };
}

beforeEach(() => {
  installGoogle();
  exclusions.mockReset().mockResolvedValue(new Set<string>());
  // A cached document, as written before this work (stored legacy names): the realistic "return visit" case, so no Text Search.
  cache.findOne.mockReset().mockReturnValue(leanOf({ results: [{ slug: 'a', title: 'A', category: 'x', description: 'x', toursCount: 0, image: '/api/places/photo?name=places%2FX%2Fphotos%2Fold&w=1200', photos: ['x'], placeId: A }, { slug: 'b', title: 'B', category: 'x', description: 'x', toursCount: 0, image: '/fallback.jpg', placeId: B }] }));
  cache.upsert.mockReset();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('Google requests for ONE Destination view (one allowlisted destination)', () => {
  it('server render = 1 Place Details (credit); the browser then loads the image = 1 more Place Details + 1 Place Photos media; 3 in total, no Text Search, no duplicates beyond that', async () => {
    const { getDestinationsForLocationResult, GET } = await load(A);

    // 1) the page/API response is built
    const { destinations } = await getDestinationsForLocationResult('Manali');
    expect({ details: count('place-details'), media: count('photo-media'), search: count('text-search') }).toEqual({ details: 1, media: 0, search: 0 });
    const shown = destinations.find((d) => d.placeId === A)!;
    expect(shown.photoCredit?.authors[0].displayName).toBe('Jane Doe');
    expect(cache.upsert).not.toHaveBeenCalled(); // a cache hit writes nothing

    // 2) the browser requests the image exactly once, using the URL the response gave it
    const res = await GET(new Request(`http://localhost${shown.image}`));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://lh3.googleusercontent.com/a-/short-lived-photo');
    expect({ details: count('place-details'), media: count('photo-media'), search: count('text-search') }).toEqual({ details: 2, media: 1, search: 0 });
    expect(urls).toHaveLength(3);
  });

  it('the destination that is NOT on the list adds no request at all', async () => {
    const { getDestinationsForLocationResult } = await load(A);
    const { destinations } = await getDestinationsForLocationResult('Manali');
    expect(destinations.find((d) => d.placeId === B)!.image).toBe('/fallback.jpg');
    expect(urls.every((url) => url.includes(`/places/${A}`))).toBe(true);
  });

  it('N allowlisted destinations cost N credit lookups per response (+2 per image the browser actually loads)', async () => {
    const { getDestinationsForLocationResult } = await load(`${A},${B}`);
    await getDestinationsForLocationResult('Manali');
    expect({ details: count('place-details'), media: count('photo-media') }).toEqual({ details: 2, media: 0 });
  });

  it('display mode off: zero Google requests for the whole view', async () => {
    const { getDestinationsForLocationResult } = await load(A);
    process.env.GOOGLE_PHOTO_DISPLAY_MODE = 'legacy';
    urls.length = 0;
    await getDestinationsForLocationResult('Manali');
    expect(urls).toHaveLength(0);
  });
});

describe('credit and displayed photo cannot disagree', () => {
  it('if Google reorders its photos between the credit lookup and the image request, the image is refused (404) and no media request is made', async () => {
    const { getDestinationsForLocationResult, GET } = await load(A);
    const { destinations } = await getDestinationsForLocationResult('Manali');
    const shown = destinations.find((d) => d.placeId === A)!;
    urls.length = 0;
    // The photo at that position is now a different one (different Maps link => different key).
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        urls.push(String(input));
        return new Response(JSON.stringify({ photos: [{ name: `places/${A}/photos/AVother`, authorAttributions: [{ displayName: 'Someone Else' }], googleMapsUri: `${MAPS}-different` }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      })
    );
    const res = await GET(new Request(`http://localhost${shown.image}`));
    expect(res.status).toBe(404);
    expect(urls.filter((url) => url.includes('/media'))).toHaveLength(0);
  });
});
