import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placePhotoByPlaceUrl } from '@/lib/placePhotoUrl';

// Real route, real URL builders. Only the database-backed lookups and the network are replaced, so nothing can reach Google or MongoDB.
vi.mock('@/lib/env', () => ({ isLocalDevelopment: vi.fn(() => false) }));
const stayLookup = vi.fn();
const exclusions = vi.fn();
vi.mock('@/lib/stays', () => ({ getStayByPlaceIdResult: (...args: unknown[]) => stayLookup(...args) }));
vi.mock('@/services/properties/propertyExclusion.service', () => ({ getActiveExclusionSet: (...args: unknown[]) => exclusions(...args) }));

const DEST = 'ChIJdestHadimba1';
const ATTR = 'ChIJattrRohtang2';
const STAY = 'ChIJstayHotel3';
const NAME = (id: string) => `places/${id}/photos/AVxyzSECRETTOKEN789`;
const KEY = 'test-key-not-real-1234567890';
const ENV_KEYS = ['GOOGLE_PLACES_API_KEY', 'GOOGLE_PHOTO_DISPLAY_MODE', 'GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS', 'GOOGLE_PHOTO_PROXY_MODE'] as const;
const saved: Record<string, string | undefined> = {};
let GET: (request: Request) => Promise<Response>;

const call = (path: string) => GET(new Request(`http://localhost${path}`));
const details = (id: string) =>
  new Response(JSON.stringify({ photos: [{ name: NAME(id), authorAttributions: [{ displayName: 'Jane Doe', uri: 'https://maps.google.com/contrib/1' }], googleMapsUri: 'https://www.google.com/maps/photo/1' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
const image = () => new Response(JSON.stringify({ photoUri: 'https://lh3.googleusercontent.com/a-/short-lived-photo' }), { status: 200, headers: { 'content-type': 'application/json' } });
const googleOk = (id: string) => vi.spyOn(global, 'fetch').mockResolvedValueOnce(details(id)).mockResolvedValueOnce(image());

async function load(env: Record<string, string | undefined> = {}) {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.GOOGLE_PLACES_API_KEY = KEY;
  process.env.GOOGLE_PHOTO_DISPLAY_MODE = 'display-time';
  delete process.env.GOOGLE_PHOTO_PROXY_MODE;
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.resetModules();
  ({ GET } = await import('./route'));
}

beforeEach(() => {
  stayLookup.mockReset().mockResolvedValue({ status: 'not-found' }); // a destination/attraction has NO stay record
  exclusions.mockReset().mockResolvedValue(new Set<string>());
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const LIST = `${DEST},${ATTR}`;

describe.each([
  ['destination', DEST, placePhotoByPlaceUrl(DEST, 0, 1200, undefined, 'destination')],
  ['attraction', ATTR, placePhotoByPlaceUrl(ATTR, 0, 640, undefined, 'attraction')]
] as const)('%s request, exactly as the page generates it', (kind, id, url) => {
  it('is served as a real image with the credit header, with no Stay record, no stay lookup and no photo name leaked', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    expect(url).toContain(`kind=${kind}`);
    const fetchSpy = googleOk(id);
    const res = await call(url);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://lh3.googleusercontent.com/a-/short-lived-photo');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(decodeURIComponent(res.headers.get('x-photo-credit') ?? '')).toBe('Jane Doe');
    expect(fetchSpy).toHaveBeenCalledTimes(2); // Place Details + media, nothing more
    expect(String(fetchSpy.mock.calls[0][0])).toContain('/places/' + id);
    expect(stayLookup).not.toHaveBeenCalled();
    const everything = [...res.headers.entries()].flat().join('\n');
    expect(everything).not.toContain('SECRETTOKEN');
    expect(everything).not.toContain(KEY);
  });

  it('answers 404 with no database or Google call when the pilot list is UNSET (a stay would be allowed, this must not be)', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: undefined });
    const fetchSpy = vi.spyOn(global, 'fetch');
    expect((await call(url)).status).toBe(404);
    expect(exclusions).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('answers 404 with no database or Google call when the Place ID is not named in the list', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJsomeoneElse' });
    const fetchSpy = vi.spyOn(global, 'fetch');
    expect((await call(url)).status).toBe(404);
    expect(exclusions).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses an owner-excluded Place ID before Google, with the same 404 an unknown place gets', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    exclusions.mockResolvedValue(new Set([id]));
    const fetchSpy = vi.spyOn(global, 'fetch');
    const res = await call(url);
    expect(res.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fails closed (503, no Google call) when the exclusion list cannot be read', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    exclusions.mockRejectedValue(new Error('db down'));
    const fetchSpy = vi.spyOn(global, 'fetch');
    expect((await call(url)).status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('serves nothing and calls nothing while the display mode is legacy', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_MODE: 'legacy', GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    const fetchSpy = vi.spyOn(global, 'fetch');
    expect((await call(url)).status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a Google photo with an incomplete credit is not served (attribution preserved)', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    const noCredit = new Response(JSON.stringify({ photos: [{ name: NAME(id), authorAttributions: 'garbage' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValueOnce(noCredit);
    expect((await call(url)).status).toBe(404);
    expect(fetchSpy).toHaveBeenCalledTimes(1); // no media request for an uncredited photo
  });
});

// The page picks a photo and its credit from ONE Place Details response and puts the photo's one-way key in the image URL. Google may list
// the photos in another order when the image is requested; the route must find the photo by its key, never by the position the page saw.
describe.each([
  ['destination', DEST, 1200],
  ['attraction', ATTR, 640]
] as const)('%s photo is resolved by its display key when Google reorders the fresh list', (kind, id, width) => {
  const LINK_A = 'https://www.google.com/maps/photo/credited-a';
  const LINK_B = 'https://www.google.com/maps/photo/credited-b';
  const photoA = { name: `places/${id}/photos/AVphotoA_SECRET`, authorAttributions: [{ displayName: 'Author A', uri: 'https://maps.google.com/contrib/a' }], googleMapsUri: LINK_A };
  const photoB = { name: `places/${id}/photos/AVphotoB_SECRET`, authorAttributions: [{ displayName: 'Author B', uri: 'https://maps.google.com/contrib/b' }], googleMapsUri: LINK_B };
  const list = (photos: unknown[]) => new Response(JSON.stringify({ photos }), { status: 200, headers: { 'content-type': 'application/json' } });

  it('serves the keyed photo and its own credit, not the photo now at the old position', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    const { photoDisplayKey } = await import('@/lib/photoDisplayKey');
    // The page showed photo A (position 0, key of A's link). Google now lists B first and A second.
    const url = placePhotoByPlaceUrl(id, 0, width, photoDisplayKey(LINK_A), kind);
    expect(url).toContain('i=0');
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValueOnce(list([photoB, photoA])).mockResolvedValueOnce(image());
    const res = await call(url);
    expect(res.status).toBe(302);
    expect(decodeURIComponent(res.headers.get('x-photo-credit') ?? '')).toBe('Author A');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const mediaUrl = String(fetchSpy.mock.calls[1][0]);
    expect(mediaUrl).toContain('AVphotoA_SECRET/media');
    expect(mediaUrl).not.toContain('AVphotoB_SECRET'); // a stale index did not pick the other photo
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect([...res.headers.entries()].flat().join('\n')).not.toContain('SECRET');
    expect(stayLookup).not.toHaveBeenCalled();
  });

  it('the original order still works, and the key (not the index) decides when the index is stale on purpose', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    const { photoDisplayKey } = await import('@/lib/photoDisplayKey');
    const staleIndex = placePhotoByPlaceUrl(id, 5, width, photoDisplayKey(LINK_B), kind); // position 5 does not exist in a two-photo list
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValueOnce(list([photoA, photoB])).mockResolvedValueOnce(image());
    const res = await call(staleIndex);
    expect(res.status).toBe(302);
    expect(decodeURIComponent(res.headers.get('x-photo-credit') ?? '')).toBe('Author B');
    expect(String(fetchSpy.mock.calls[1][0])).toContain('AVphotoB_SECRET/media');
  });

  it('answers 404 with NO media request when the keyed photo is no longer in the list, even though another photo is at that position', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    const { photoDisplayKey } = await import('@/lib/photoDisplayKey');
    const url = placePhotoByPlaceUrl(id, 0, width, photoDisplayKey(LINK_A), kind);
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValueOnce(list([photoB])); // A is gone; B now sits at position 0
    const res = await call(url);
    expect(res.status).toBe(404);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).not.toContain('/media');
    expect(res.headers.get('x-photo-credit')).toBeNull();
  });

  it('a photo with no Maps link can never be selected by a key', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    const { photoDisplayKey } = await import('@/lib/photoDisplayKey');
    const url = placePhotoByPlaceUrl(id, 0, width, photoDisplayKey(LINK_A), kind);
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValueOnce(list([{ ...photoA, googleMapsUri: undefined }]));
    expect((await call(url)).status).toBe(404);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe('the original bug, pinned: without kind a destination is a Stay lookup and cannot be served', () => {
  it('a destination Place ID requested as a Stay is 404 with no Google call (stays keep their own eligibility)', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    const fetchSpy = vi.spyOn(global, 'fetch');
    const res = await call(`/api/places/photo/by-place?placeId=${DEST}&i=0&w=640`);
    expect(res.status).toBe(404);
    expect(stayLookup).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('Stay requests are unchanged', () => {
  const stayUrl = placePhotoByPlaceUrl(STAY, 0, 640);

  it('the URL carries no kind', () => {
    expect(stayUrl).toBe(`/api/places/photo/by-place?placeId=${STAY}&i=0&w=640`);
  });

  it('an eligible stay is served using the Stay lookup, and an unset pilot list still allows it', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: undefined });
    stayLookup.mockResolvedValue({ status: 'found', stay: { placeId: STAY, source: 'google' } });
    const fetchSpy = googleOk(STAY);
    const res = await call(stayUrl);
    expect(res.status).toBe(302);
    expect(stayLookup).toHaveBeenCalledWith(STAY);
    expect(exclusions).not.toHaveBeenCalled(); // the stay path does its own exclusion check inside getStayByPlaceIdResult
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('a stay that is not eligible stays 404 and an unavailable lookup stays 503, both with no Google call', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: undefined });
    const fetchSpy = vi.spyOn(global, 'fetch');
    expect((await call(stayUrl)).status).toBe(404);
    stayLookup.mockResolvedValue({ status: 'unavailable' });
    expect((await call(stayUrl)).status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a stay outside a SET pilot list is still refused before the database', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: DEST });
    const fetchSpy = vi.spyOn(global, 'fetch');
    expect((await call(stayUrl)).status).toBe(404);
    expect(stayLookup).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a stay Place ID is not served through kind=destination unless it is named in the list', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: undefined });
    const fetchSpy = vi.spyOn(global, 'fetch');
    expect((await call(placePhotoByPlaceUrl(STAY, 0, 640, undefined, 'destination'))).status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('kind parameter validation', () => {
  it.each(['stay', 'hotel', 'Destination', '', 'attraction,destination'])('kind=%j is rejected with 400 before any database or Google call', async (value) => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    const fetchSpy = vi.spyOn(global, 'fetch');
    expect((await call(`/api/places/photo/by-place?placeId=${DEST}&i=0&w=640&kind=${encodeURIComponent(value)}`)).status).toBe(400);
    expect(exclusions).not.toHaveBeenCalled();
    expect(stayLookup).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a duplicate kind is rejected, and a non-bucket width redirect keeps the kind', async () => {
    await load({ GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: LIST });
    expect((await call(`/api/places/photo/by-place?placeId=${DEST}&i=0&w=640&kind=destination&kind=attraction`)).status).toBe(400);
    const redirect = await call(`/api/places/photo/by-place?placeId=${DEST}&i=0&w=600&kind=destination`);
    expect(redirect.status).toBe(307);
    expect(redirect.headers.get('location')).toContain('kind=destination');
  });
});
