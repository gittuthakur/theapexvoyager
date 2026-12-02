import type { HotelProviderMappingDocument } from '@/models/HotelProviderMapping';
import { mappingCoordinatesForRead } from '@/lib/googlePlacesRetention';
import type { SerializedMapping } from './HotelMappingReviewClient';

/**
 * One mapping row as the review screen shows it. The Google-derived evidence is filtered by the retention rules (lib/googlePlacesRetention.ts):
 *  - Google coordinates and the distance computed from them are shown only while they are under 29 days old (the enforced cutoff; Google's limit is 30), otherwise they are absent and the row
 *    says so (googleCoordinatesUnavailable), so a stale coordinate can never make a row look like a close match;
 *  - the Google business name is NOT stored on a mapping any more: it is read from PlaceCache at display time (`nameByPlaceId`). A row created by an
 *    earlier version may still hold a stored copy until the migration removes it; the live name wins when both exist.
 */
export function serializeMapping(doc: HotelProviderMappingDocument, nameByPlaceId: ReadonlyMap<string, string>, env: Record<string, string | undefined> = process.env, now: Date = new Date()): SerializedMapping {
  const coordinates = mappingCoordinatesForRead(doc, env, now);
  return {
    id: String(doc._id),
    googlePlaceId: doc.googlePlaceId,
    destinationSlug: doc.destinationSlug,
    provider: doc.provider,
    providerHotelId: doc.providerHotelId,
    providerDestinationCode: doc.providerDestinationCode,
    googleHotelName: nameByPlaceId.get(doc.googlePlaceId) ?? doc.googleHotelName,
    providerHotelName: doc.providerHotelName,
    googleLatitude: coordinates.googleLatitude,
    googleLongitude: coordinates.googleLongitude,
    googleCoordinatesUnavailable: coordinates.googleLatitude === undefined || coordinates.googleLongitude === undefined,
    providerLatitude: doc.providerLatitude,
    providerLongitude: doc.providerLongitude,
    nameSimilarity: doc.nameSimilarity,
    distanceMeters: coordinates.distanceMeters,
    hasCoordinateAnomaly: doc.hasCoordinateAnomaly,
    status: doc.status,
    confirmedBy: doc.confirmedBy,
    confirmedAt: doc.confirmedAt ? new Date(doc.confirmedAt).toISOString() : undefined,
    createdAt: new Date(doc.createdAt).toISOString(),
    updatedAt: new Date(doc.updatedAt).toISOString()
  };
}
