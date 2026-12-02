import { PlaceCache } from '@/models/PlaceCache';
import { HotelProviderMapping } from '@/models/HotelProviderMapping';
import { cleanupExpiredCoordinates, cleanupExpiredMappingCoordinates, coordinatesRetentionMode } from '@/lib/googlePlacesRetention';

/**
 * Daily step of the stays refresh job (app/api/cron/refresh-stays/route.ts): deletes PlaceCache coordinates that are 29 days old or older (Google's limit is 30; see lib/googlePlacesRetention.ts).
 * Also cleans the Google coordinates copied onto HotelProviderMapping rows. Only latitude, longitude and coordinatesCachedAt are removed; the Place ID and every other field stay (lib/googlePlacesRetention.ts).
 * It never throws, so a cleanup problem can never fail or hide a refresh; it reports counts only (no Place ID, no coordinate).
 * GOOGLE_PLACE_COORDINATES_RETENTION=off (explicit) skips it.
 */
export async function runCoordinateCleanup(env: Record<string, string | undefined> = process.env, now: Date = new Date()): Promise<{ expired: number; deleted: number; mappingsExpired: number; mappingsDeleted: number } | undefined> {
  if (coordinatesRetentionMode(env) !== 'enforce') return undefined;
  try {
    const result = await cleanupExpiredCoordinates(PlaceCache, now);
    // The same 29-day cutoff for the copies on supplier-mapping rows (and the distance derived from them). Place IDs, supplier data and status stay.
    const mappings = await cleanupExpiredMappingCoordinates(HotelProviderMapping, now);
    return { expired: result.expired, deleted: result.deleted, mappingsExpired: mappings.expired, mappingsDeleted: mappings.deleted };
  } catch (error) {
    console.error(`[coordinate-cleanup] failed (${error instanceof Error ? error.name : 'unknown error'})`);
    return undefined;
  }
}
