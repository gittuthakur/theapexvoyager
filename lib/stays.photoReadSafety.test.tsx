import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Same mocks as lib/stays.test.ts: no MongoDB and no Google, so these tests cannot read or write real data or call any API.
const {
  placeCacheFindMock,
  placeCacheFindOneAndUpdateMock,
  placeCacheAggregateMock,
  searchStaysMock,
  isLocalDevelopmentMock,
  classifyVerifiedStayTypeMock,
  filterOutExcludedPlacesMock,
  getActiveExclusionSetMock,
  getPublishedRefsMock,
  fetchMock
} = vi.hoisted(() => ({
  placeCacheFindMock: vi.fn(),
  placeCacheFindOneAndUpdateMock: vi.fn(),
  placeCacheAggregateMock: vi.fn(),
  searchStaysMock: vi.fn(),
  isLocalDevelopmentMock: vi.fn(),
  classifyVerifiedStayTypeMock: vi.fn(),
  filterOutExcludedPlacesMock: vi.fn(),
  getActiveExclusionSetMock: vi.fn(),
  getPublishedRefsMock: vi.fn(),
  fetchMock: vi.fn()
}));

vi.mock('@/lib/mongodb', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/models/PlaceCache', () => ({
  PlaceCache: {
    find: placeCacheFindMock,
    findOneAndUpdate: placeCacheFindOneAndUpdateMock,
    aggregate: placeCacheAggregateMock,
    collection: { name: 'placecaches' }
  }
}));
vi.mock('@/lib/googlePlaces', () => ({
  searchStays: searchStaysMock,
  placeName: (place: { name?: string }) => place.name ?? 'Unnamed',
  placePhotoUrls: () => [],
  placeCoordinates: () => ({ latitude: undefined, longitude: undefined })
}));
vi.mock('@/lib/env', () => ({ isLocalDevelopment: isLocalDevelopmentMock }));
vi.mock('@/lib/stayClassification', () => ({
  classifyVerifiedStayType: classifyVerifiedStayTypeMock,
  verifiedStayTypeMongoExpr: () => ({}),
  hasTreehouseNameEvidence: () => false,
  treehouseNameMongoPattern: () => '.*'
}));
vi.mock('@/lib/destinations', () => ({ getPublishedDestinationRefs: getPublishedRefsMock }));
vi.mock('@/services/properties/propertyExclusion.service', () => ({
  ExclusionLookupError: class ExclusionLookupError extends Error {},
  isPropertyExcluded: vi.fn().mockResolvedValue(false),
  filterOutExcludedPlaces: filterOutExcludedPlacesMock,
  getActiveExclusionSet: getActiveExclusionSetMock
}));

const { toStay, getStaysForDestination, getStayByPlaceIdResult, getCachedStaysCatalog } = await import('./stays');
const { hotelToStay } = await import('./stayMerge');
const { StayCard } = await import('@/components/modules/StaysGrid');

const proxy = (token: string) => `/api/places/photo?name=${encodeURIComponent(`places/ChIJreadsafety/photos/${token}`)}&w=1200`;

function cacheDoc(overrides: Record<string, unknown> = {}) {
  return {
    placeId: 'id',
    name: 'name',
    slug: 'slug',
    stayType: 'hotel',
    photos: [],
    destinationSlug: 'manali',
    updatedAt: new Date('2026-10-01T00:00:00Z'),
    locationClassification: 'exact',
    types: ['lodging'],
    ...overrides
  };
}

/** A stored document with the `photos` field removed entirely (what .lean() returns for a document that never had it). */
function docWithoutPhotos(overrides: Record<string, unknown> = {}) {
  const doc: Record<string, unknown> = cacheDoc(overrides);
  delete doc.photos;
  return doc;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  // The tests above this point pin how stored photos are read in the explicit legacy opt-out; enforcement has its own tests at the end.
  vi.stubEnv('GOOGLE_PHOTO_PERSISTENCE_MODE', 'legacy');
  placeCacheFindMock.mockReset();
  placeCacheFindOneAndUpdateMock.mockReset();
  placeCacheAggregateMock.mockReset();
  searchStaysMock.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  isLocalDevelopmentMock.mockReset().mockReturnValue(false);
  classifyVerifiedStayTypeMock.mockReset().mockReturnValue('hotel');
  filterOutExcludedPlacesMock.mockReset().mockImplementation(async (_provider, items) => items);
  getActiveExclusionSetMock.mockReset().mockResolvedValue(new Set());
  getPublishedRefsMock.mockReset().mockResolvedValue([{ slug: 'manali', title: 'Manali', state: 'Himachal Pradesh' }]);
});

describe('toStay — stored photos are read safely', () => {
  const convert = (photos: unknown, extra: Record<string, unknown> = {}) => toStay({ ...cacheDoc(extra), photos } as never);

  it('a missing photos property becomes []', () => {
    expect(toStay(docWithoutPhotos() as never).photos).toEqual([]);
  });

  it('null becomes []', () => {
    expect(convert(null).photos).toEqual([]);
  });

  it('undefined becomes []', () => {
    expect(convert(undefined).photos).toEqual([]);
  });

  it('an empty array stays an empty array', () => {
    expect(convert([]).photos).toEqual([]);
  });

  it.each([
    ['a string', proxy('a')],
    ['a number', 42],
    ['true', true],
    ['an object', { 0: proxy('a'), length: 1 }],
    ['a nested array-like object', { photos: [proxy('a')] }],
    ['a function', () => proxy('a')]
  ])('a non-array value (%s) becomes [] and cannot crash a consumer', (_label, value) => {
    const stay = convert(value);
    expect(stay.photos).toEqual([]);
    expect(() => renderToStaticMarkup(<StayCard stay={stay} />)).not.toThrow();
  });

  it('a valid array is returned untouched: same array, same URLs, same order', () => {
    const photos = [proxy('first'), proxy('second'), proxy('third'), proxy('fourth')];
    const snapshot = [...photos];
    const stay = convert(photos);
    expect(stay.photos).toBe(photos);
    expect(stay.photos).toEqual(snapshot);
  });

  it('keeps unchanged Google proxy URLs byte for byte (no rewriting, no re-encoding, no width change)', () => {
    const photos = [proxy('a=b'), '/api/places/photo?name=places%2FChIJx%2Fphotos%2FAbC_-.&w=640'];
    expect(convert(photos).photos).toEqual(photos);
  });

  it('keeps valid photos and their order when an array contains junk entries', () => {
    const stay = convert([proxy('one'), null, undefined, 7, { url: 'x' }, proxy('two'), ['nested'], proxy('three')]);
    expect(stay.photos).toEqual([proxy('one'), proxy('two'), proxy('three')]);
  });

  it('never mutates a frozen document or its photo array', () => {
    const photos = Object.freeze([proxy('a'), proxy('b')]);
    const doc = Object.freeze({ ...cacheDoc(), photos });
    expect(() => toStay(doc as never)).not.toThrow();
    expect(doc.photos).toEqual([proxy('a'), proxy('b')]);
    const mixed = Object.freeze([proxy('a'), null]);
    expect(() => toStay(Object.freeze({ ...cacheDoc(), photos: mixed }) as never)).not.toThrow();
    expect(mixed).toEqual([proxy('a'), null]);
  });

  it('does not change any other field of the Stay', () => {
    const doc = cacheDoc({ placeId: 'ChIJabc', name: 'Hotel Alpha', rating: 4.4, userRatingCount: 80, googleMapsUri: 'https://maps.google.com/?cid=1', photos: [proxy('a')] });
    const stay = toStay(doc as never);
    expect(stay).toMatchObject({ placeId: 'ChIJabc', name: 'Hotel Alpha', rating: 4.4, userRatingCount: 80, googleMapsUri: 'https://maps.google.com/?cid=1', source: 'google', photos: [proxy('a')] });
  });
});

describe('a valid record renders exactly its own photo (no unexpected fallback)', () => {
  it('shows the first stored photo and the thumbnails, and no "No photo available" box', () => {
    const photos = [proxy('main'), proxy('t1'), proxy('t2'), proxy('t3')];
    const html = renderToStaticMarkup(<StayCard stay={toStay(cacheDoc({ photos }) as never)} />);
    expect(html).not.toContain('No photo available');
    expect((html.match(/<img[^>]+api(?:%2F|\/)places(?:%2F|\/)photo/g) ?? []).length).toBe(4);
  });

  it('a record with no photos shows the existing "No photo available" box, as before', () => {
    const html = renderToStaticMarkup(<StayCard stay={toStay(docWithoutPhotos() as never)} />);
    expect(html).toContain('No photo available');
  });
});

describe('the public read paths survive missing photo arrays', () => {
  it('getStaysForDestination: missing, null, empty and valid photos in one listing, order preserved', async () => {
    const valid = [proxy('v1'), proxy('v2')];
    placeCacheFindMock.mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        docWithoutPhotos({ placeId: 'a', name: 'A' }),
        cacheDoc({ placeId: 'b', name: 'B', photos: null }),
        cacheDoc({ placeId: 'c', name: 'C', photos: [] }),
        cacheDoc({ placeId: 'd', name: 'D', photos: valid })
      ])
    });
    const { stays } = await getStaysForDestination('manali', 'Manali', ['hotel']);
    expect(stays.map((s) => s.placeId)).toEqual(['a', 'b', 'c', 'd']);
    expect(stays.map((s) => s.photos)).toEqual([[], [], [], valid]);
  });

  it('getStayByPlaceIdResult: a property page for a record without photos still resolves', async () => {
    placeCacheFindMock.mockReturnValue({ lean: vi.fn().mockResolvedValue([docWithoutPhotos({ placeId: 'only', name: 'Only' })]) });
    const result = await getStayByPlaceIdResult('only');
    expect(result.status).toBe('found');
    if (result.status === 'found') expect(result.stay.photos).toEqual([]);
  });

  it('getCachedStaysCatalog: a catalog row without photos becomes []', async () => {
    placeCacheAggregateMock.mockResolvedValue([
      { data: [{ ...docWithoutPhotos({ placeId: 'cat', name: 'Cat' }), verifiedStayType: 'hotel' }, { ...cacheDoc({ placeId: 'cat2', photos: [proxy('k')] }), verifiedStayType: 'hotel' }], totalCount: [{ count: 2 }] }
    ]);
    const page = await getCachedStaysCatalog({});
    expect(page.stays.map((s) => s.photos)).toEqual([[], [proxy('k')]]);
  });

  it('makes no Google call and no write on any of these paths', async () => {
    placeCacheFindMock.mockReturnValue({ lean: vi.fn().mockResolvedValue([docWithoutPhotos({ placeId: 'a' })]) });
    placeCacheAggregateMock.mockResolvedValue([{ data: [{ ...docWithoutPhotos({ placeId: 'z' }), verifiedStayType: 'hotel' }], totalCount: [{ count: 1 }] }]);
    await getStaysForDestination('manali', 'Manali', ['hotel']);
    await getStayByPlaceIdResult('a');
    await getCachedStaysCatalog({});
    expect(searchStaysMock).not.toHaveBeenCalled();
    expect(placeCacheFindOneAndUpdateMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('owner exclusions are unaffected', () => {
  it('an excluded property without a photos field is still removed from a listing', async () => {
    placeCacheFindMock.mockReturnValue({
      lean: vi.fn().mockResolvedValue([docWithoutPhotos({ placeId: 'excluded-id', name: 'Excluded' }), cacheDoc({ placeId: 'ok-id', name: 'Ok', photos: [proxy('x')] })])
    });
    filterOutExcludedPlacesMock.mockImplementation(async (_provider, items) => items.filter((item: { placeId: string }) => item.placeId !== 'excluded-id'));
    const { stays } = await getStaysForDestination('manali', 'Manali', ['hotel']);
    expect(stays.map((s) => s.placeId)).toEqual(['ok-id']);
    expect(stays[0].photos).toEqual([proxy('x')]);
  });

  it('an excluded property\'s direct lookup still returns nothing and never queries the cache', async () => {
    getActiveExclusionSetMock.mockResolvedValue(new Set(['excluded-id']));
    const result = await getStayByPlaceIdResult('excluded-id');
    expect(result.status).not.toBe('found');
    expect(placeCacheFindMock).not.toHaveBeenCalled();
  });
});

describe('curated stays are unaffected', () => {
  it('hotelToStay keeps the curated hotel images exactly as they are', () => {
    const hotel = { slug: 'curated-hotel', title: 'Curated Hotel', images: ['/images/a.jpg', '/images/b.jpg'], location: 'Manali', pricePerNight: 100 } as never;
    const stay = hotelToStay(hotel, 'manali');
    expect(stay.photos).toEqual(['/images/a.jpg', '/images/b.jpg']);
    expect(stay.source).toBe('curated');
  });
});

describe('persistence enforcement (the default): a record stored BEFORE enforcement never serves a Google photo reference', () => {
  const NAME = 'places/ChIJold/photos/AUacShStoredTokenAAAA';
  const google = '/api/places/photo?name=' + encodeURIComponent(NAME) + '&w=1200';
  const own = 'https://cdn.example.com/own.jpg';

  it.each([undefined, '', 'enforce', 'garbage'])('mode %j: toStay drops stored Google photo URLs, keeps first-party ones in order', (mode) => {
    vi.stubEnv('GOOGLE_PHOTO_PERSISTENCE_MODE', mode as string);
    const stay = toStay({ ...cacheDoc(), photos: [google, own, '/images/local.jpg', google] } as never);
    expect(stay.photos).toEqual([own, '/images/local.jpg']);
    expect(JSON.stringify(stay)).not.toContain('AUacSh');
  });

  it('a record with only Google photo URLs becomes photo-less, and renders the existing no-photo panel instead of a dead image', () => {
    vi.stubEnv('GOOGLE_PHOTO_PERSISTENCE_MODE', '');
    const html = renderToStaticMarkup(<StayCard stay={toStay(cacheDoc({ photos: [google] }) as never)} />);
    expect(html).not.toContain('AUacSh');
    expect(html).not.toContain('api/places/photo');
    expect(html).toContain('No photo available');
  });

  it('getStaysForDestination (cache hit) returns the same scrubbed photos', async () => {
    vi.stubEnv('GOOGLE_PHOTO_PERSISTENCE_MODE', '');
    placeCacheFindMock.mockReturnValue({ lean: () => Promise.resolve([cacheDoc({ photos: [google, own] })]) });
    const { stays } = await getStaysForDestination('manali', 'Manali', ['hotel']);
    expect(JSON.stringify(stays)).not.toContain('AUacSh');
    expect(stays[0].photos).toEqual([own]);
  });
});

describe('Places API coordinates are served for at most 30 days (lib/googlePlacesRetention.ts)', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const aged = (ms: number) => new Date(Date.now() - ms);
  const coords = { latitude: 32.2396, longitude: 77.1887 };

  it('a record whose coordinates were fetched under 29 days ago (the enforced limit; the Google limit is 30) keeps them', () => {
    const stay = toStay({ ...cacheDoc(coords), coordinatesCachedAt: aged(28 * DAY) } as never);
    expect(stay).toMatchObject(coords);
  });

  it('a record whose coordinates are 29 days old or older serves NONE, even though the daily cleanup has not deleted them yet; the rest of the Stay is unchanged', () => {
    const fresh = toStay({ ...cacheDoc(coords), coordinatesCachedAt: aged(1 * DAY) } as never);
    const stale = toStay({ ...cacheDoc(coords), coordinatesCachedAt: aged(29 * DAY) } as never);
    expect(stale.latitude).toBeUndefined();
    expect(stale.longitude).toBeUndefined();
    const { latitude, longitude, ...restFresh } = fresh;
    const { latitude: l2, longitude: g2, ...restStale } = stale;
    void [latitude, longitude, l2, g2];
    expect(restStale).toEqual(restFresh);
  });

  it('an older record with no coordinatesCachedAt is judged by its updatedAt', () => {
    expect(toStay(cacheDoc({ ...coords, updatedAt: aged(5 * DAY) }) as never).latitude).toBe(coords.latitude);
    expect(toStay(cacheDoc({ ...coords, updatedAt: aged(45 * DAY) }) as never).latitude).toBeUndefined();
  });

  it('only an explicit GOOGLE_PLACE_COORDINATES_RETENTION=off serves old coordinates', () => {
    vi.stubEnv('GOOGLE_PLACE_COORDINATES_RETENTION', 'off');
    expect(toStay({ ...cacheDoc(coords), coordinatesCachedAt: aged(90 * DAY) } as never).latitude).toBe(coords.latitude);
  });
});
