// Persistence enforcement (GOOGLE_PHOTO_PERSISTENCE_MODE, default enforce) for the destination search cache: what is WRITTEN and what is SERVED from an
// older stored record. Owned by the persistence work; the display-time behaviour it sits next to is tested in destinations.displayTime.test.ts.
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

describe('persistence enforcement (the default): no Google photo reference is stored or served from a stored record, whatever the display mode', () => {
  const STORED_OLD = { slug: 'manali', title: 'Manali', placeId: 'ChIJold', image: legacyUrl, photos: [legacyUrl, 'https://cdn.example.com/own.jpg'], category: 'x', description: 'x', toursCount: 1 };

  it.each([undefined, '', 'enforce', 'garbage'])('persistence mode %j with legacy display: the cache write has no photo name, keeps the place ID, and the response shows the fallback', async (mode) => {
    vi.stubEnv('GOOGLE_PHOTO_PERSISTENCE_MODE', mode as string);
    setEnv({});
    const { destinations } = await getDestinationsForLocationResult('Manali');
    const stored = (m.cacheUpsert.mock.calls[0][1] as { results: Array<Record<string, unknown>> }).results;
    for (const forbidden of ['AUacShDestToken', 'api/places/photo']) expect(JSON.stringify(stored)).not.toContain(forbidden);
    expect(stored[0]).toMatchObject({ placeId: 'ChIJdest1', photos: [], image: '/fallback.jpg' });
    expect(JSON.stringify(destinations)).not.toContain('AUacShDestToken');
    expect(destinations[0].image).toBe('/fallback.jpg');
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it('a cache hit on an OLDER stored record drops its stored Google photo name and keeps first-party photos', async () => {
    setEnv({});
    m.cacheFindOne.mockReturnValue(leanOf({ location: 'manali', results: [STORED_OLD] }));
    const { destinations } = await getDestinationsForLocationResult('Manali');
    expect(JSON.stringify(destinations)).not.toContain('AUacShDestToken');
    expect(destinations[0].photos).toEqual(['https://cdn.example.com/own.jpg']);
    expect(destinations[0].image).toBe('/fallback.jpg');
    expect(m.cacheUpsert).not.toHaveBeenCalled();
    expect(m.searchDestinations).not.toHaveBeenCalled();
  });

  it('a cache hit in display-time mode on an older record also serves no stored name (existing behaviour, still true)', async () => {
    setEnv(DISPLAY);
    m.cacheFindOne.mockReturnValue(leanOf({ location: 'manali', results: [STORED_OLD] }));
    const { destinations } = await getDestinationsForLocationResult('Manali');
    expect(JSON.stringify(destinations)).not.toContain('AUacShDestToken');
  });

  it('a curated destination (no place ID) is returned untouched', async () => {
    const curated = { slug: 'x', title: 'X', image: '/images/x.jpg', photos: ['/images/x1.jpg'], category: 'c', description: 'd', toursCount: 1 };
    expect(await presentAtDisplayTime(curated as never, new Set())).toEqual(curated);
    expect(withoutStoredPhotoNames(curated as never)).toEqual(curated);
  });

  it('explicit legacy opt-out still stores what it always did, and says so in the log once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { resetWriteModeWarning } = await import('./photoPersistenceGuard');
    resetWriteModeWarning();
    vi.stubEnv('GOOGLE_PHOTO_PERSISTENCE_MODE', 'legacy');
    setEnv({});
    await getDestinationsForLocationResult('Manali');
    const stored = (m.cacheUpsert.mock.calls[0][1] as { results: Array<{ photos: string[] }> }).results;
    expect(stored[0].photos).toEqual([legacyUrl]);
    const messages = warn.mock.calls.map((call) => String(call[0])).filter((text) => text.includes('[photo-persistence]'));
    expect(messages).toHaveLength(1);
    expect(messages[0]).not.toContain('AUacSh');
    warn.mockRestore();
  });
});
