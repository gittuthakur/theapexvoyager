import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// No Google, no MongoDB, no network: every dependency is mocked, `placePhotoUrls` returns whatever URLs a test attaches, and the
// credit resolver (lib/destinationPhotoCredit.ts, tested on its own) is replaced so each test chooses what Google "returned".
const m = vi.hoisted(() => {
  class ExclusionLookupError extends Error {}
  return {
    ExclusionLookupError,
    searchDestinations: vi.fn(),
    cacheFindOne: vi.fn(),
    cacheUpsert: vi.fn(),
    getActiveExclusionSet: vi.fn(),
    resolve: vi.fn(),
    fetch: vi.fn()
  };
});

vi.mock('@/lib/mongodb', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/models/Destination', () => ({ Destination: { find: vi.fn(), findOne: vi.fn() } }));
vi.mock('@/models/DestinationSearchCache', () => ({ DestinationSearchCache: { findOne: m.cacheFindOne, findOneAndUpdate: m.cacheUpsert } }));
vi.mock('@/lib/googlePlaces', () => ({
  searchDestinations: m.searchDestinations,
  placeName: (place: { displayName?: { text: string } }) => place.displayName?.text ?? 'Untitled place',
  placePhotoUrls: (place: { photoUrls?: string[] }) => place.photoUrls ?? []
}));
vi.mock('@/lib/destinationPhotoCredit', () => ({ resolveDestinationPhoto: m.resolve }));
vi.mock('@/lib/negativeCache', () => ({ isRecentFailure: () => false, markFailure: vi.fn() }));
vi.mock('@/lib/env', () => ({ isLocalDevelopment: () => false }));
vi.mock('@/services/properties/propertyExclusion.service', () => ({ ExclusionLookupError: m.ExclusionLookupError, getActiveExclusionSet: m.getActiveExclusionSet }));
vi.mock('@/config/destinations.config', () => ({
  destinations: [{ slug: 'manali', title: 'Manali', category: 'Most Popular', description: 'x', toursCount: 1, image: '/fallback.jpg' }]
}));

const { getDestinationsForLocationResult, presentAtDisplayTime, withoutStoredPhotoNames } = await import('./destinations');

const NAME = 'places/ChIJsecretDest/photos/AUacShDestTokenAAAA';
const legacyUrl = `/api/places/photo?name=${encodeURIComponent(NAME)}&w=1200`;
const leanOf = (value: unknown) => ({ lean: () => Promise.resolve(value) });
const place = (id: string, title: string, photoUrls: string[]) => ({ id, displayName: { text: title }, formattedAddress: `${title}, Himachal Pradesh`, rating: 4.5, userRatingCount: 10, photoUrls });
const DISPLAY = { GOOGLE_PHOTO_DISPLAY_MODE: 'display-time' };
const CREDIT = { authors: [{ displayName: 'Asha Verma', uri: 'https://www.google.com/maps/contrib/1' }], googleMapsUri: 'https://www.google.com/maps/photo/1' };
const RESOLVED = { index: 2, key: '0123456789abcdef', credit: CREDIT };

function setEnv(env: Record<string, string>) {
  for (const key of ['GOOGLE_PHOTO_DISPLAY_MODE', 'GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS']) vi.stubEnv(key, env[key] ?? (undefined as unknown as string));
}

beforeEach(() => {
  vi.stubEnv('GOOGLE_PLACES_API_KEY', 'test-key-not-real');
  vi.stubGlobal('fetch', m.fetch);
  m.searchDestinations.mockReset().mockResolvedValue([place('ChIJdest1', 'Hadimba Temple', [legacyUrl]), place('ChIJdest2', 'Mall Road', [])]);
  m.cacheUpsert.mockReset().mockResolvedValue(undefined);
  m.cacheFindOne.mockReset().mockReturnValue(leanOf(null));
  m.getActiveExclusionSet.mockReset().mockResolvedValue(new Set<string>());
  m.resolve.mockReset().mockResolvedValue(null);
  m.fetch.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('destination photos in display-time mode', () => {
  it('never writes a Google photo name or a credit into the cache; keeps the place ID, rating and review count', async () => {
    setEnv({ ...DISPLAY, GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJdest1' });
    m.resolve.mockResolvedValue(RESOLVED);
    await getDestinationsForLocationResult('Manali');
    const stored = (m.cacheUpsert.mock.calls[0][1] as { results: Array<Record<string, unknown>> }).results;
    const text = JSON.stringify(stored);
    for (const forbidden of ['AUacShDestToken', 'api/places/photo', 'Asha Verma', 'photoCredit', 'googleMapsUri']) expect(text).not.toContain(forbidden);
    expect(stored.map((d) => d.photos)).toEqual([[], []]);
    expect(stored[0]).toMatchObject({ placeId: 'ChIJdest1', rating: 4.5, userRatingCount: 10, image: '/fallback.jpg' });
  });

  it('an allowlisted place gets the by-place image at the credited photo position WITH its credit', async () => {
    setEnv({ ...DISPLAY, GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJdest1' });
    m.resolve.mockResolvedValue(RESOLVED);
    const { destinations } = await getDestinationsForLocationResult('Manali');
    expect(destinations[0].image).toBe('/api/places/photo/by-place?placeId=ChIJdest1&i=2&w=1200&k=0123456789abcdef&kind=destination');
    expect(destinations[0].photoCredit).toEqual(CREDIT);
    expect(destinations[0]).toMatchObject({ rating: 4.5, userRatingCount: 10, photos: [] });
    // the other place is not on the list: fallback image, no credit, and the resolver is asked about the listed place only
    expect(destinations[1].image).toBe('/fallback.jpg');
    expect(destinations[1].photoCredit).toBeUndefined();
    expect(m.resolve.mock.calls.map((call) => call[0])).toEqual(['ChIJdest1']);
    expect(JSON.stringify(destinations)).not.toContain('AUacShDestToken');
  });

  it('missing attribution: when the resolver finds no credited photo the fallback image is used and NO Google photo URL is returned', async () => {
    setEnv({ ...DISPLAY, GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJdest1' });
    m.resolve.mockResolvedValue(null);
    const { destinations } = await getDestinationsForLocationResult('Manali');
    expect(destinations[0].image).toBe('/fallback.jpg');
    expect(destinations[0].photoCredit).toBeUndefined();
    expect(JSON.stringify(destinations)).not.toContain('by-place');
  });

  it('without a pilot list, or outside it: no resolver call, no Google request, fallback image', async () => {
    for (const env of [DISPLAY, { ...DISPLAY, GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJsomeoneElse' }]) {
      setEnv(env);
      m.resolve.mockClear();
      const { destinations } = await getDestinationsForLocationResult('Manali');
      expect(destinations.map((d) => d.image)).toEqual(['/fallback.jpg', '/fallback.jpg']);
      expect(m.resolve).not.toHaveBeenCalled();
      expect(m.fetch).not.toHaveBeenCalled();
    }
  });

  it('an owner-excluded place is withheld before the resolver is ever called for it', async () => {
    setEnv({ ...DISPLAY, GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJdest1,ChIJdest2' });
    m.getActiveExclusionSet.mockResolvedValue(new Set(['ChIJdest1']));
    m.resolve.mockResolvedValue(RESOLVED);
    const { destinations } = await getDestinationsForLocationResult('Manali');
    expect(destinations.map((d) => d.placeId)).toEqual(['ChIJdest2']);
    expect(m.resolve.mock.calls.map((call) => call[0])).toEqual(['ChIJdest2']);
  });

  it('a destination cached BEFORE this change (stored legacy photo name) is served without that name and without a stale credit', async () => {
    setEnv({ ...DISPLAY, GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJdest1' });
    m.resolve.mockResolvedValue(RESOLVED);
    const legacyCached = [
      { slug: 'a', title: 'A', placeId: 'ChIJdest1', image: legacyUrl, photos: [legacyUrl], rating: 4.1, userRatingCount: 5, photoCredit: { authors: [{ displayName: 'Stale Person' }], googleMapsUri: 'https://x.test/' } },
      { slug: 'b', title: 'B', placeId: 'ChIJdest9', image: legacyUrl, photos: [legacyUrl] }
    ];
    m.cacheFindOne.mockReturnValue(leanOf({ results: legacyCached }));
    const { destinations } = await getDestinationsForLocationResult('Manali');
    expect(JSON.stringify(destinations)).not.toContain('AUacShDestToken');
    expect(JSON.stringify(destinations)).not.toContain('Stale Person');
    expect(destinations[0]).toMatchObject({ image: expect.stringContaining('/api/places/photo/by-place?placeId=ChIJdest1&i=2'), photos: [], rating: 4.1, userRatingCount: 5, photoCredit: CREDIT });
    expect(destinations[1]).toMatchObject({ image: '/fallback.jpg', photos: [] });
    expect(destinations[1].photoCredit).toBeUndefined();
    expect(m.searchDestinations).not.toHaveBeenCalled();
    expect(m.cacheUpsert).not.toHaveBeenCalled();
  });

  it('Production local image mode scrubs stored photo names and bypasses the server-side photo credit resolver', async () => {
    setEnv({ ...DISPLAY, GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJdest1' });
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_PHOTOS_MODE', '');
    m.resolve.mockResolvedValue(RESOLVED);
    const google = { slug: 'a', title: 'Hadimba Temple', category: 'x', description: 'x', toursCount: 0, image: legacyUrl, photos: [legacyUrl], placeId: 'ChIJdest1' };
    const result = await presentAtDisplayTime(google, new Set());
    expect(result).toMatchObject({ image: '/fallback.jpg', photos: [] });
    expect(result).not.toHaveProperty('photoCredit');
    expect(m.resolve).not.toHaveBeenCalled();
  });

  it('presentAtDisplayTime without the exclusion set resolves nothing (fail closed); curated destinations are untouched', async () => {
    setEnv({ ...DISPLAY, GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJdest1' });
    const google = { slug: 'a', title: 'A', category: 'x', description: 'x', toursCount: 0, image: legacyUrl, placeId: 'ChIJdest1' };
    expect((await presentAtDisplayTime(google)).image).toBe('/fallback.jpg');
    expect(m.resolve).not.toHaveBeenCalled();
    const curated = { slug: 'manali', title: 'Manali', category: 'x', description: 'x', toursCount: 1, image: '/curated.jpg' };
    expect(await presentAtDisplayTime(curated, new Set())).toBe(curated);
    expect(withoutStoredPhotoNames(curated)).toBe(curated);
  });
});

describe('legacy mode (the default) is exactly as before', () => {
  it.each([undefined, 'legacy', 'typo'])('mode %j stores and returns the same photo URLs, with no credit lookup and no request', async (mode) => {
    vi.stubEnv('GOOGLE_PHOTO_PERSISTENCE_MODE', 'legacy'); // persistence enforcement (the default) is a separate switch: this block is about display mode
    setEnv(mode ? { GOOGLE_PHOTO_DISPLAY_MODE: mode } : {});
    const { destinations } = await getDestinationsForLocationResult('Manali');
    expect(destinations[0]).toMatchObject({ image: legacyUrl, photos: [legacyUrl] });
    expect(destinations[0].photoCredit).toBeUndefined();
    const stored = (m.cacheUpsert.mock.calls[0][1] as { results: Array<{ photos: string[] }> }).results;
    expect(stored[0].photos).toEqual([legacyUrl]);
    expect(m.resolve).not.toHaveBeenCalled();
    expect(m.fetch).not.toHaveBeenCalled();
  });
});
