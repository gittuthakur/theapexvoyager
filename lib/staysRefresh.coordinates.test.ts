import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The stays refresh starts the 30-day coordinate clock exactly when Google's coordinates are written (lib/googlePlacesRetention.ts).
// Same mocks as lib/staysRefresh.photoShadow.test.ts: no MongoDB and no Google.
const { placeCacheFindOneAndUpdateMock, searchStaysMock, classifyPlaceLocationMock, filterOutExcludedPlacesMock, getCuratedDestinationsMock, comboStateFindMock, comboStateFindOneAndUpdateMock, connectDBMock } = vi.hoisted(() => ({
  placeCacheFindOneAndUpdateMock: vi.fn(),
  searchStaysMock: vi.fn(),
  classifyPlaceLocationMock: vi.fn(),
  filterOutExcludedPlacesMock: vi.fn(),
  getCuratedDestinationsMock: vi.fn(),
  comboStateFindMock: vi.fn(),
  comboStateFindOneAndUpdateMock: vi.fn(),
  connectDBMock: vi.fn()
}));

vi.mock('@/lib/mongodb', () => ({ connectDB: connectDBMock }));
vi.mock('@/models/PlaceCache', () => ({ PlaceCache: { findOneAndUpdate: placeCacheFindOneAndUpdateMock } }));
vi.mock('@/models/StaysRefreshComboState', () => ({ StaysRefreshComboState: { find: comboStateFindMock, findOneAndUpdate: comboStateFindOneAndUpdateMock } }));
vi.mock('@/lib/googlePlaces', () => ({
  searchStays: searchStaysMock,
  placeName: (place: { name?: string }) => place.name ?? 'Unnamed',
  placePhotoUrls: () => [],
  placeCoordinates: (place: { location?: { latitude: number; longitude: number } }) => ({ latitude: place.location?.latitude, longitude: place.location?.longitude })
}));
vi.mock('@/lib/placeLocationSafety', () => ({ classifyPlaceLocation: classifyPlaceLocationMock }));
vi.mock('@/services/properties/propertyExclusion.service', () => ({ filterOutExcludedPlaces: filterOutExcludedPlacesMock }));
vi.mock('@/lib/destinations', () => ({ getCuratedDestinations: getCuratedDestinationsMock }));

const { refreshAllConfiguredStays } = await import('./staysRefresh');

const NOW = new Date('2026-12-01T12:00:00.000Z');
const MANALI = { slug: 'manali', title: 'Manali', state: 'Himachal Pradesh', isPopular: false };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv('GOOGLE_PLACES_API_KEY', 'test-key');
  vi.stubEnv('GOOGLE_PLACES_DAILY_REFRESH_REQUEST_BUDGET', '');
  vi.stubEnv('GOOGLE_PLACES_REFRESH_MAX_PAGES', '');
  placeCacheFindOneAndUpdateMock.mockReset().mockReturnValue({ lean: vi.fn().mockResolvedValue({}) });
  classifyPlaceLocationMock.mockReset().mockReturnValue('exact');
  filterOutExcludedPlacesMock.mockReset().mockImplementation(async (_provider, items) => items);
  getCuratedDestinationsMock.mockReset().mockResolvedValue([MANALI]);
  comboStateFindMock.mockReset().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) });
  comboStateFindOneAndUpdateMock.mockReset().mockResolvedValue({});
  connectDBMock.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function refresh(places: unknown[]) {
  searchStaysMock.mockReset().mockResolvedValue({ places, pagesFetched: 1, saturated: true });
  await refreshAllConfiguredStays();
  return placeCacheFindOneAndUpdateMock.mock.calls.map((call) => call[1] as Record<string, unknown>);
}

describe('coordinatesCachedAt on the refresh write', () => {
  it('a place Google returned WITH a location is written with its coordinates and a clock set to the moment of the write', async () => {
    const writes = await refresh([{ id: 'p1', name: 'Hotel', formattedAddress: 'Manali', location: { latitude: 32.24, longitude: 77.19 } }]);
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) {
      expect(write.latitude).toBe(32.24);
      expect(write.longitude).toBe(77.19);
      expect(write.coordinatesCachedAt).toEqual(NOW);
    }
  });

  it('a place with NO location is written without coordinates and without a clock, so an older stored pair keeps its original (older) clock and still expires on time', async () => {
    const writes = await refresh([{ id: 'p2', name: 'Hotel', formattedAddress: 'Manali' }]);
    for (const write of writes) {
      expect(write.latitude).toBeUndefined();
      expect(write.longitude).toBeUndefined();
      expect(write.coordinatesCachedAt).toBeUndefined();
    }
  });

  it('half a location (one coordinate) does not restart the clock', async () => {
    const writes = await refresh([{ id: 'p3', name: 'Hotel', formattedAddress: 'Manali', location: { latitude: 32.24 } }]);
    for (const write of writes) expect(write.coordinatesCachedAt).toBeUndefined();
  });

  it('the Place ID is always written', async () => {
    const writes = await refresh([{ id: 'ChIJkeep', name: 'Hotel', formattedAddress: 'Manali' }]);
    for (const write of writes) expect(write.placeId).toBe('ChIJkeep');
  });
});
