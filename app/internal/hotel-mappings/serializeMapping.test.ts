import { describe, expect, it } from 'vitest';
import type { HotelProviderMappingDocument } from '@/models/HotelProviderMapping';
import { serializeMapping } from './serializeMapping';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-01T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const row = (extra: Record<string, unknown> = {}) =>
  ({
    _id: 'm1', googlePlaceId: 'ChIJ_x', destinationSlug: 'shimla', provider: 'hbx', providerHotelId: '1', providerDestinationCode: 'SLV', providerHotelName: 'Wingait Inn',
    nameSimilarity: 1, hasCoordinateAnomaly: false, status: 'PENDING_REVIEW', createdAt: ago(60 * DAY), updatedAt: ago(60 * DAY),
    googleLatitude: 31.1, googleLongitude: 77.1, distanceMeters: 20, googleCoordinatesCachedAt: ago(5 * DAY), ...extra
  }) as unknown as HotelProviderMappingDocument;
const names = new Map([['ChIJ_x', 'Live Name From PlaceCache']]);

describe('serializeMapping (the review screen)', () => {
  it('shows fresh Google coordinates and the distance, and marks them available', () => {
    const out = serializeMapping(row(), names, {}, NOW);
    expect(out).toMatchObject({ googleLatitude: 31.1, googleLongitude: 77.1, distanceMeters: 20, googleCoordinatesUnavailable: false });
  });

  it('hides expired Google coordinates AND the distance derived from them, and says the evidence is unavailable', () => {
    const out = serializeMapping(row({ googleCoordinatesCachedAt: ago(31 * DAY) }), names, {}, NOW);
    expect(out.googleLatitude).toBeUndefined();
    expect(out.googleLongitude).toBeUndefined();
    expect(out.distanceMeters).toBeUndefined();
    expect(out.googleCoordinatesUnavailable).toBe(true);
  });

  it('a row with no clock is judged by createdAt (never later than the real fetch)', () => {
    expect(serializeMapping(row({ googleCoordinatesCachedAt: undefined, createdAt: ago(40 * DAY), updatedAt: ago(1 * DAY) }), names, {}, NOW).googleLatitude).toBeUndefined();
    expect(serializeMapping(row({ googleCoordinatesCachedAt: undefined, createdAt: ago(10 * DAY) }), names, {}, NOW).googleLatitude).toBe(31.1);
  });

  it('the name comes from the live source (PlaceCache); a legacy stored copy is only a fallback; neither present means no name', () => {
    expect(serializeMapping(row({ googleHotelName: 'Old stored copy' }), names, {}, NOW).googleHotelName).toBe('Live Name From PlaceCache');
    expect(serializeMapping(row({ googleHotelName: 'Old stored copy' }), new Map(), {}, NOW).googleHotelName).toBe('Old stored copy');
    expect(serializeMapping(row(), new Map(), {}, NOW).googleHotelName).toBeUndefined();
  });

  it('supplier data, scores, status and the Place ID are untouched', () => {
    const out = serializeMapping(row(), names, {}, NOW);
    expect(out).toMatchObject({ googlePlaceId: 'ChIJ_x', providerHotelName: 'Wingait Inn', providerHotelId: '1', nameSimilarity: 1, status: 'PENDING_REVIEW' });
  });
});
