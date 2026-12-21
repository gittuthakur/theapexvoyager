import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveStayGallery } from '@/lib/stayPhotoGallery';

// Stay listing cards show the photo without an author line. Google allows that for a thumbnail only while a larger version with the FULL attribution and the
// link to the individual photo on Google Maps is reachable (https://developers.google.com/maps/documentation/places/web-service/policies). The card links to the
// property page, whose gallery shows a photo only when it has that link. This pins the contract between the two: the card is never served a photo the
// gallery would not show. No Google call, no database.
vi.mock('@/lib/env', () => ({ isLocalDevelopment: vi.fn(() => false) }));
const lookup = vi.fn();
vi.mock('@/lib/stays', () => ({ getStayByPlaceIdResult: (...args: unknown[]) => lookup(...args) }));
vi.mock('@/services/properties/propertyExclusion.service', () => ({
  ExclusionLookupError: class ExclusionLookupError extends Error {},
  getActiveExclusionSet: async () => new Set<string>()
}));

const PLACE = 'ChIJattr123';
const ENV_KEYS = ['GOOGLE_PLACES_API_KEY', 'GOOGLE_PHOTO_DISPLAY_MODE', 'GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS', 'GOOGLE_PHOTO_PROXY_MODE', 'GOOGLE_PHOTO_PROXY_BOT_POLICY'] as const;
const saved: Record<string, string | undefined> = {};
let GET: (request: Request) => Promise<Response>;

const LINK = 'https://www.google.com/maps/place/@1,1,3a/photos/linked';
const photo = (token: string, extra: Record<string, unknown> = {}) => ({
  name: `places/${PLACE}/photos/NAME-${token}`,
  widthPx: 800,
  heightPx: 600,
  authorAttributions: [{ displayName: 'Asha Verma', uri: 'https://www.google.com/maps/contrib/1' }],
  ...extra
});
const LIST = [photo('nolink'), photo('linked', { googleMapsUri: LINK })];

const details = (photos: unknown[]) => new Response(JSON.stringify({ photos }), { status: 200, headers: { 'content-type': 'application/json' } });
const image = () => new Response(JSON.stringify({ photoUri: 'https://lh3.googleusercontent.com/a-/short-lived-photo' }), { status: 200, headers: { 'content-type': 'application/json' } });
const req = (query: string) => new Request(`http://localhost/api/places/photo/by-place?${query}`, { headers: { 'user-agent': 'Mozilla/5.0 Chrome/120', 'x-forwarded-for': '203.0.113.7' } });

function google(photos: unknown[]) {
  return vi.spyOn(global, 'fetch').mockImplementation(async (input) => (String(input).includes('/media') ? image() : details(photos)));
}
const mediaCalls = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter((call) => String(call[0]).includes('/media')).length;

async function load() {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.GOOGLE_PLACES_API_KEY = 'test-key-not-real-1234567890';
  process.env.GOOGLE_PHOTO_DISPLAY_MODE = 'display-time';
  for (const key of ENV_KEYS.slice(2)) delete process.env[key];
  vi.resetModules();
  ({ GET } = await import('./route'));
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

describe('a Stay card photo always has a link to the individual photo on Google Maps to open', () => {
  it('a photo WITH its Google Maps link is served', async () => {
    await load();
    google(LIST);
    expect((await GET(req(`placeId=${PLACE}&i=1&w=640`))).status).toBe(302);
  });

  it('a photo WITHOUT its Google Maps link is not served, and costs no media request (the card shows its own placeholder)', async () => {
    await load();
    const spy = google(LIST);
    const response = await GET(req(`placeId=${PLACE}&i=0&w=640`));
    expect(response.status).toBe(404);
    expect(mediaCalls(spy)).toBe(0);
  });

  it('destination and attraction requests are not filtered here: their pages pick a photo that has its link BEFORE asking for it (lib/destinationPhotoCredit.ts pickCreditedPhoto)', async () => {
    await load();
    process.env.GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS = PLACE;
    vi.resetModules();
    ({ GET } = await import('./route'));
    google(LIST);
    expect((await GET(req(`placeId=${PLACE}&i=1&w=640&kind=destination`))).status).toBe(200);
  });
});

describe('the card and the property-page gallery agree on which photos exist', () => {
  it('every position the card route serves for a stay is a position the gallery shows, with its link; every position it refuses is one the gallery hides', async () => {
    await load();
    google(LIST);
    const served: number[] = [];
    for (let position = 0; position < LIST.length; position += 1) {
      if ((await GET(req(`placeId=${PLACE}&i=${position}&w=640`))).status === 302) served.push(position);
    }

    const gallery = await resolveStayGallery(
      { eligiblePlaceId: PLACE as never },
      {
        env: { GOOGLE_PHOTO_DISPLAY_MODE: 'display-time', GOOGLE_PLACES_API_KEY: 'k', GOOGLE_PHOTO_METADATA_MODE: 'legacy' },
        getClientKey: async () => 'test',
        fetchPhotos: async () => ({
          ok: true as const,
          photos: LIST.map((raw) => ({ ...raw, authorsDropped: 0 })) as never
        })
      } as never
    );
    expect(gallery.kind).toBe('credited');
    if (gallery.kind !== 'credited') return;
    const shownPositions = gallery.photos.map((entry) => Number(new URL(entry.src, 'http://x').searchParams.get('i')));
    expect(shownPositions).toEqual(served); // same set
    for (const entry of gallery.photos) expect(entry.googleMapsUri).toBe(LINK);
  });
});
