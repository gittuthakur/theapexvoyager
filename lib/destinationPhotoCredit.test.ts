import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Real fetcher and resolver; only `fetch` and local-development detection are replaced, so nothing can reach Google.
vi.mock('@/lib/env', () => ({ isLocalDevelopment: () => false }));
const { pickCreditedPhoto, resolveDestinationPhoto } = await import('./destinationPhotoCredit');
const { photoDisplayKey } = await import('./photoDisplayKey');

const PLACE = 'ChIJdestCredit1';
const MAPS = (token: string) => `https://www.google.com/maps/place/@1,1,3a/photos/${token}`;
const AUTHOR = { displayName: 'Asha Verma', uri: 'https://www.google.com/maps/contrib/1' };
const raw = (token: string, extra: Record<string, unknown> = {}) => ({ name: `places/${PLACE}/photos/NAME-${token}`, authorAttributions: [AUTHOR], googleMapsUri: MAPS(token), ...extra });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ENV = { GOOGLE_PHOTO_DISPLAY_MODE: 'display-time', GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: PLACE, GOOGLE_PLACES_API_KEY: 'test-key-not-real' };

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(async () => json({ photos: [raw('a')] }));
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => vi.unstubAllGlobals());

describe('pickCreditedPhoto', () => {
  const photo = (token: string, over: Partial<{ authorAttributions: Array<{ displayName: string }>; googleMapsUri: string | undefined }> = {}) => ({ authorAttributions: [{ displayName: 'A' }], googleMapsUri: MAPS(token), ...over });

  it('picks the first photo that has an author AND its Google Maps link, with the one-way key and its position', () => {
    const picked = pickCreditedPhoto([photo('a')]);
    expect(picked).toEqual({ index: 0, key: photoDisplayKey(MAPS('a')), credit: { authors: [{ displayName: 'A' }], googleMapsUri: MAPS('a') } });
  });

  it('skips a photo with no author or no Maps link and reports the position of the next complete one; invents nothing', () => {
    const picked = pickCreditedPhoto([photo('a', { authorAttributions: [] }), photo('b', { googleMapsUri: undefined }), photo('c')]);
    expect(picked?.index).toBe(2);
    expect(picked?.credit.googleMapsUri).toBe(MAPS('c'));
  });

  it('is null when no photo has a complete credit, and never looks past position 9 (the only ones the route serves)', () => {
    expect(pickCreditedPhoto([photo('a', { authorAttributions: [] })])).toBeNull();
    expect(pickCreditedPhoto([])).toBeNull();
    const late = [...Array.from({ length: 10 }, (_, i) => photo(`x${i}`, { authorAttributions: [] })), photo('late')];
    expect(pickCreditedPhoto(late)).toBeNull();
  });
});

describe('resolveDestinationPhoto', () => {
  it('makes exactly one Place Details request (photos field only) and returns the credit with the photo name nowhere in the result', async () => {
    const result = await resolveDestinationPhoto(PLACE, true, ENV);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(url).toBe(`https://places.googleapis.com/v1/places/${PLACE}`);
    expect(init.headers['X-Goog-FieldMask']).toBe('photos');
    expect(result).toMatchObject({ index: 0, credit: { authors: [{ displayName: 'Asha Verma', uri: AUTHOR.uri }], googleMapsUri: MAPS('a') } });
    expect(JSON.stringify(result)).not.toContain('NAME-a');
  });

  it('makes NO request unless the mode is display-time and the Place ID is NAMED in the list (an unset list allows nothing)', async () => {
    expect(await resolveDestinationPhoto(PLACE, true, { ...ENV, GOOGLE_PHOTO_DISPLAY_MODE: 'legacy' })).toBeNull();
    expect(await resolveDestinationPhoto(PLACE, true, { ...ENV, GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: undefined })).toBeNull();
    expect(await resolveDestinationPhoto(PLACE, true, { ...ENV, GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS: 'ChIJother' })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Production local image mode prevents a server-side Place Details lookup even when display-time is configured', async () => {
    expect(await resolveDestinationPhoto(PLACE, true, {
      ...ENV,
      NODE_ENV: 'production',
      NEXT_PUBLIC_GOOGLE_PHOTOS_MODE: undefined
    })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('makes NO request when the caller has not established the place is not owner-excluded', async () => {
    expect(await resolveDestinationPhoto(PLACE, false, ENV)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('missing attribution: a photo with no author, or an unreadable author, yields no result (never an uncredited photo)', async () => {
    fetchSpy.mockResolvedValueOnce(json({ photos: [raw('a', { authorAttributions: [] })] }));
    expect(await resolveDestinationPhoto(PLACE, true, ENV)).toBeNull();
    fetchSpy.mockResolvedValueOnce(json({ photos: [raw('a', { authorAttributions: 'garbage' })] }));
    expect(await resolveDestinationPhoto(PLACE, true, ENV)).toBeNull();
    fetchSpy.mockResolvedValueOnce(json({ photos: [raw('a', { googleMapsUri: undefined })] }));
    expect(await resolveDestinationPhoto(PLACE, true, ENV)).toBeNull();
  });

  it.each([429, 500, 404])('Google %s -> null (the caller shows the fallback image), with no retry', async (status) => {
    fetchSpy.mockResolvedValue(json({}, status));
    expect(await resolveDestinationPhoto(PLACE, true, ENV)).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('no key configured -> null with no request', async () => {
    expect(await resolveDestinationPhoto(PLACE, true, { ...ENV, GOOGLE_PLACES_API_KEY: undefined })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('the report link (flagContentUri)', () => {
  const REPORT = 'https://www.google.com/local/imagery/report/?image_key=abc';
  const withFlag = (flagContentUri?: string) => ({ authorAttributions: [{ displayName: 'A' }], googleMapsUri: MAPS('a'), ...(flagContentUri === undefined ? {} : { flagContentUri }) });

  it('is carried into the credit exactly as Google supplied it', () => {
    expect(pickCreditedPhoto([withFlag(REPORT)])?.credit).toEqual({ authors: [{ displayName: 'A' }], googleMapsUri: MAPS('a'), flagContentUri: REPORT });
  });

  it('is absent when Google supplied none: no field, no placeholder, nothing invented', () => {
    const credit = pickCreditedPhoto([withFlag()])?.credit;
    expect(credit).toEqual({ authors: [{ displayName: 'A' }], googleMapsUri: MAPS('a') });
    expect(credit).not.toHaveProperty('flagContentUri');
  });

  it('belongs to the photo that is picked (a skipped photo\'s link is never borrowed)', () => {
    const skipped = { authorAttributions: [], googleMapsUri: MAPS('x'), flagContentUri: 'https://www.google.com/local/imagery/report/?image_key=skipped' };
    expect(pickCreditedPhoto([skipped, withFlag()])?.credit).not.toHaveProperty('flagContentUri');
  });
});
