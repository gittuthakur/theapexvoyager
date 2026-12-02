import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Google, mock data and the network are mocked: nothing here can reach Google or spend a credit.
const m = vi.hoisted(() => ({ searchPlaces: vi.fn(), fetch: vi.fn() }));
vi.mock('@/lib/googlePlaces', () => ({
  searchPlaces: m.searchPlaces,
  placeName: (place: { name?: string }) => place.name ?? 'Untitled place',
  placePhotoUrls: (place: { photos?: Array<{ name: string }> }) => (place.photos ?? []).map((photo) => `/api/places/photo?name=${encodeURIComponent(photo.name)}&w=1200`)
}));
vi.mock('@/lib/env', () => ({ isLocalDevelopment: () => false }));
vi.mock('@/lib/mockPlacesData', () => ({ getMockPlaces: vi.fn() }));

const { getRegionAttractions } = await import('./googlePlaces.attractions');
const { default: RegionTravelGuide } = await import('@/components/modules/regions/RegionTravelGuide');

const MAPS = 'https://www.google.com/maps/place/@1,1,3a/photos/one';
const rawPhoto = (token: string, extra: Record<string, unknown> = {}) => ({
  name: `places/ChIJattr1/photos/NAME-${token}`,
  authorAttributions: [{ displayName: 'Asha Verma', uri: 'https://www.google.com/maps/contrib/1' }],
  googleMapsUri: MAPS,
  ...extra
});
const PLACES = [
  { id: 'ChIJattr1', name: 'Rohtang Pass', rating: 4.7, photos: [rawPhoto('a')] },
  { id: 'ChIJattr2', name: 'Solang Valley', rating: 4.5, photos: [] }
];

function setEnv(env: Record<string, string | undefined>) {
  for (const key of ['GOOGLE_PHOTO_DISPLAY_MODE', 'GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS']) vi.stubEnv(key, env[key] as string);
}

beforeEach(() => {
  m.searchPlaces.mockReset().mockResolvedValue(PLACES);
  m.fetch.mockReset();
  vi.stubGlobal('fetch', m.fetch);
  vi.stubEnv('GOOGLE_PLACES_API_KEY', 'test-key-not-real');
  vi.stubEnv('GOOGLE_REGION_ATTRACTIONS_MODE', undefined as unknown as string);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('region attractions photo credit (legacy mode, the default)', () => {
  it('carries the author and the photo Maps link from the same Text Search response, with ONE search and no other request', async () => {
    setEnv({});
    const { attractions } = await getRegionAttractions({ name: 'Himachal Pradesh' });
    expect(m.searchPlaces).toHaveBeenCalledTimes(1);
    expect(m.fetch).not.toHaveBeenCalled();
    expect(attractions[0]).toMatchObject({ id: 'ChIJattr1', rating: 4.7, photoCredit: { authors: [{ displayName: 'Asha Verma', uri: 'https://www.google.com/maps/contrib/1' }], googleMapsUri: MAPS } });
    expect(attractions[0].photoUrl).toContain('/api/places/photo?name=');
  });

  it('a place without a photo has no image and no credit; nothing is invented', async () => {
    setEnv({});
    const { attractions } = await getRegionAttractions({ name: 'Himachal Pradesh' });
    expect(attractions[1].photoUrl).toBeUndefined();
    expect(attractions[1].photoCredit).toBeUndefined();
  });

  it('a photo Google gave no author for is shown without a credit line, not with a made-up one', async () => {
    setEnv({});
    m.searchPlaces.mockResolvedValue([{ id: 'ChIJattr1', name: 'X', photos: [rawPhoto('a', { authorAttributions: [] })] }]);
    const { attractions } = await getRegionAttractions({ name: 'Himachal Pradesh' });
    expect(attractions[0].photoUrl).toBeDefined();
    expect(attractions[0].photoCredit).toBeUndefined();
  });
});

describe('region attractions in display-time mode', () => {
  it('puts no photo name in the result; an allowlisted place gets the by-place URL and its credit', async () => {
    setEnv({ GOOGLE_PHOTO_DISPLAY_MODE: 'display-time', GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJattr1' });
    const result = await getRegionAttractions({ name: 'Himachal Pradesh' });
    expect(JSON.stringify(result)).not.toContain('NAME-a');
    expect(JSON.stringify(result)).not.toContain('api/places/photo?name');
    expect(result.attractions[0].photoUrl).toMatch(/^\/api\/places\/photo\/by-place\?placeId=ChIJattr1&i=0&w=640&k=[0-9a-f]{16}&kind=attraction$/);
    expect(result.attractions[0].photoCredit?.authors[0].displayName).toBe('Asha Verma');
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it('a place outside the allowlist has no image, no credit and no request', async () => {
    setEnv({ GOOGLE_PHOTO_DISPLAY_MODE: 'display-time', GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJother' });
    const { attractions } = await getRegionAttractions({ name: 'Himachal Pradesh' });
    expect(attractions[0]).toEqual({ id: 'ChIJattr1', name: 'Rohtang Pass', rating: 4.7 });
    expect(m.fetch).not.toHaveBeenCalled();
  });
});

describe('RegionTravelGuide credit rendering', () => {
  const region = { name: 'Himachal', travelGuide: {} } as never;
  const html = (attractions: unknown[]) => renderToStaticMarkup(RegionTravelGuide({ region, googleContext: { attractions, attribution: 'Places data by Google' } as never }));

  it('shows the author (linked), the Maps link and the existing Google attribution', () => {
    const out = html([{ id: 'a', name: 'Rohtang Pass', photoUrl: '/p.jpg', photoCredit: { authors: [{ displayName: 'Asha Verma', uri: 'https://www.google.com/maps/contrib/1' }], googleMapsUri: MAPS } }]);
    expect(out).toContain('Photo by');
    expect(out).toContain('href="https://www.google.com/maps/contrib/1"');
    expect(out).toContain('Asha Verma');
    expect(out).toContain(`href="${MAPS}"`);
    expect(out).toContain('Places data by Google');
  });

  it('shows no credit line for an attraction without a photo or without a credit', () => {
    expect(html([{ id: 'a', name: 'Solang Valley' }])).not.toContain('Photo by');
    expect(html([{ id: 'a', name: 'Solang Valley', photoUrl: '/p.jpg' }])).not.toContain('Photo by');
  });
});

describe('region attractions: the report link (flagContentUri)', () => {
  const REPORT = 'https://www.google.com/local/imagery/report/?image_key=abc';

  it('is carried when the SAME Text Search response supplied it, and is absent when it did not', async () => {
    setEnv({});
    m.searchPlaces.mockResolvedValue([
      { id: 'ChIJattr1', name: 'Rohtang Pass', rating: 4.7, photos: [rawPhoto('a', { flagContentUri: REPORT })] },
      { id: 'ChIJattr2', name: 'Solang Valley', rating: 4.5, photos: [rawPhoto('b')] }
    ]);
    const { attractions } = await getRegionAttractions({ name: 'Himachal Pradesh' });
    expect(attractions[0].photoCredit?.flagContentUri).toBe(REPORT);
    expect(attractions[1].photoCredit).not.toHaveProperty('flagContentUri');
  });

  it('an unsafe report link (not https) is dropped by the normalizer, never rendered', async () => {
    setEnv({});
    m.searchPlaces.mockResolvedValue([{ id: 'ChIJattr1', name: 'Rohtang Pass', rating: 4.7, photos: [rawPhoto('a', { flagContentUri: 'javascript:alert(1)' })] }]);
    const { attractions } = await getRegionAttractions({ name: 'Himachal Pradesh' });
    expect(attractions[0].photoCredit).not.toHaveProperty('flagContentUri');
  });
});
