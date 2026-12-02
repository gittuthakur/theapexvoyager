import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/mongodb', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

// Coordinates are Google data that may be used for at most 30 days (lib/googlePlacesRetention.ts), so these fixtures carry the clock a real record has.
const FRESH = new Date();
const placeCacheDocs: Array<Record<string, unknown>> = [
  // Exact-name, tight-coordinate match -> should reach HIGH_CONFIDENCE and be persisted.
  { placeId: 'ChIJ_wingait', name: 'Wingait Inn', latitude: 31.10306, longitude: 77.15174, coordinatesCachedAt: FRESH },
  // Genuinely unrelated -> NO_MATCH, must never be persisted.
  { placeId: 'ChIJ_unrelated', name: 'Zzz Totally Unrelated Guesthouse', latitude: 10, longitude: 10, coordinatesCachedAt: FRESH },
  // Same real-world anomaly captured in the 2026-09-24 diagnostic: strong name match,
  // coordinates ~380km away (an HBX data error, not the same property) -> must never be
  // auto-persisted even though the name alone would otherwise look promising.
  { placeId: 'ChIJ_dragon', name: 'The Grand Dragon Hotel', latitude: 32.2, longitude: 77.19, coordinatesCachedAt: FRESH }
];

vi.mock('@/models/PlaceCache', () => ({
  PlaceCache: {
    find: vi.fn(() => ({
      limit: () => ({
        lean: async () => placeCacheDocs
      })
    }))
  }
}));

const hbxHotels = [
  { hbxCode: 344077, name: 'Wingait Inn', destinationCode: 'SLV', latitude: 31.10306, longitude: 77.15174 },
  { hbxCode: 698769, name: 'The Grand Dragon Hotel', destinationCode: 'SLV', latitude: 34.156549, longitude: 77.580444 }
];

vi.mock('./hbxHotels.service', () => ({
  getSampleHotelsForDestination: vi.fn().mockResolvedValue(hbxHotels)
}));

const createPendingCandidateMock = vi.fn().mockResolvedValue({ created: true, refreshed: false, mapping: {} });
vi.mock('../../pricing/hotelMappingRegistry.service', () => ({ createPendingCandidate: createPendingCandidateMock }));

const { generateHbxCandidatesForDestination } = await import('./hbxMappingCandidates.service');

describe('generateHbxCandidatesForDestination', () => {
  beforeEach(() => {
    createPendingCandidateMock.mockClear();
  });

  it('fails safe for a destination with no verified HBX mapping — never guesses a code, never touches the network', async () => {
    const result = await generateHbxCandidatesForDestination('kinnaur');
    expect(result).toEqual({ ok: false, error: expect.stringContaining('kinnaur') });
    expect(createPendingCandidateMock).not.toHaveBeenCalled();
  });

  it('persists the qualifying candidate, skips NO_MATCH, and never persists a coordinate anomaly', async () => {
    const result = await generateHbxCandidatesForDestination('shimla');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.summary.skippedNoMatch).toBe(1);
    expect(result.summary.skippedCoordinateAnomaly).toBe(1);
    expect(result.summary.created).toBe(1);

    expect(createPendingCandidateMock).toHaveBeenCalledTimes(1);
    expect(createPendingCandidateMock).toHaveBeenCalledWith(
      expect.objectContaining({ googlePlaceId: 'ChIJ_wingait', provider: 'hbx', providerHotelId: '344077', hasCoordinateAnomaly: false })
    );
  });

  it('never calls the HBX Booking/Availability endpoint — content mapping only', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    await generateHbxCandidatesForDestination('shimla');

    expect(fetchSpy).not.toHaveBeenCalled(); // getSampleHotelsForDestination is mocked above; a real call would go through fetch.
    vi.unstubAllGlobals();
  });

  it('never uses stored coordinates that are 30 days old or older (Google allows caching them for 30 days only)', async () => {
    const saved = placeCacheDocs.splice(0, placeCacheDocs.length, { placeId: 'ChIJ_wingait', name: 'Wingait Inn', latitude: 31.10306, longitude: 77.15174, coordinatesCachedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) });
    try {
      await generateHbxCandidatesForDestination('shimla');
      for (const call of createPendingCandidateMock.mock.calls) {
        const candidate = call[0] as Record<string, unknown>;
        expect(candidate.googleLatitude).toBeUndefined();
        expect(candidate.googleLongitude).toBeUndefined();
      }
    } finally {
      placeCacheDocs.splice(0, placeCacheDocs.length, ...saved);
    }
  });
});

describe('generateHbxCandidatesForDestination: Google coordinate retention', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const saved: Array<Record<string, unknown>> = [];
  const withDocs = async (docs: Array<Record<string, unknown>>) => {
    saved.splice(0, saved.length, ...placeCacheDocs);
    placeCacheDocs.splice(0, placeCacheDocs.length, ...docs);
    createPendingCandidateMock.mockClear();
    try {
      return await generateHbxCandidatesForDestination('shimla');
    } finally {
      placeCacheDocs.splice(0, placeCacheDocs.length, ...saved);
    }
  };
  const persisted = () => createPendingCandidateMock.mock.calls.map((call) => call[0] as Record<string, unknown>);

  it('a stay whose coordinates expired and whose name is NOT a strong match is not stored for review at all', async () => {
    const result = await withDocs([{ placeId: 'ChIJ_weak', name: 'Wingait Inn Shimla', latitude: 31.10306, longitude: 77.15174, coordinatesCachedAt: new Date(Date.now() - 40 * DAY) }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary.skippedNoCoordinateEvidence).toBe(1);
    expect(persisted()).toHaveLength(0);
  });

  it('an expired-coordinate stay with an exact name is stored for a HUMAN to review, with no coordinates, no distance and no name copied from Google', async () => {
    const result = await withDocs([{ placeId: 'ChIJ_exact', name: 'Wingait Inn', latitude: 31.10306, longitude: 77.15174, coordinatesCachedAt: new Date(Date.now() - 40 * DAY) }]);
    expect(result.ok).toBe(true);
    const [candidate] = persisted();
    expect(candidate).toBeDefined();
    expect(candidate.googleLatitude).toBeUndefined();
    expect(candidate.googleLongitude).toBeUndefined();
    expect(candidate.distanceMeters).toBeUndefined();
    expect(candidate.googleCoordinatesCachedAt).toBeUndefined();
    expect('googleHotelName' in candidate).toBe(false);
    expect(candidate.googlePlaceId).toBe('ChIJ_exact');
  });

  it('a stay with fresh coordinates keeps full evidence, and the stored clock is the time Google\'s coordinates were FETCHED (PlaceCache), not the time of the copy', async () => {
    const fetched = new Date(Date.now() - 12 * DAY);
    await withDocs([{ placeId: 'ChIJ_fresh', name: 'Wingait Inn', latitude: 31.10306, longitude: 77.15174, coordinatesCachedAt: fetched }]);
    const [candidate] = persisted();
    expect(candidate.googleLatitude).toBe(31.10306);
    expect(candidate.distanceMeters).toBe(0);
    expect(candidate.googleCoordinatesCachedAt).toEqual(fetched);
    expect('googleHotelName' in candidate).toBe(false);
  });
});
