import { eligiblePlaceIdForAllowlisted, fetchFreshPlacePhotos } from '@/lib/googlePhotoFetch';
import { photoDisplayKey } from '@/lib/photoDisplayKey';
import { isPlaceIdExplicitlyAllowedForDisplay } from '@/lib/photoDisplayMode';
import type { DestinationPhotoCredit } from '@/types/destination';
import { shouldUseLocalGooglePhotoFallback } from '@/lib/googlePhotoDisplay';

/**
 * Resolves WHICH Google photo a destination shows and WHO it must be credited to, in memory, for one response. Nothing here is
 * stored, logged or cached; the photo name never leaves this function (only its position and a one-way key do).
 *
 * Why a live lookup rather than reusing the destination search response: the image the browser loads comes from
 * /api/places/photo/by-place, which finds the photo in its own Place Details `photos` list by the one-way key below. Credit and image must describe the SAME photo,
 * and Google does not document that Text Search and Place Details list identical photos in identical order, so the credit is read
 * from the same source the image route uses. This costs ONE Place Details request (`photos` field only) per allowlisted
 * destination per response, and none for any other destination or while GOOGLE_PHOTO_DISPLAY_MODE is not `display-time`.
 */
export interface ResolvedDestinationPhoto {
  /** Position in the list the by-place route indexes into (only credit-complete photos are in that list). */
  index: number;
  /** One-way match key (lib/photoDisplayKey.ts). Photo identity is established by this key: the route finds the photo in its fresh Place
   *  Details list by the key and rejects the request (404, no image request) if no photo there has it. `index` is only the position seen
   *  when the credit was read; it is never what identifies the photo. */
  key: string;
  credit: DestinationPhotoCredit;
}

interface CreditablePhoto {
  authorAttributions: Array<{ displayName: string; uri?: string }>;
  googleMapsUri?: string;
  flagContentUri?: string;
}

const MAX_INDEX = 9;

/** First photo that can be shown with a COMPLETE credit: at least one author name and the photo's own Google Maps link.
 *  Nothing is invented: a photo missing either is skipped, and if none qualifies the destination shows no Google photo. */
export function pickCreditedPhoto(photos: ReadonlyArray<CreditablePhoto>): ResolvedDestinationPhoto | null {
  for (let index = 0; index < photos.length && index <= MAX_INDEX; index += 1) {
    const photo = photos[index];
    if (!photo.googleMapsUri || photo.authorAttributions.length === 0) continue;
    return {
      index,
      key: photoDisplayKey(photo.googleMapsUri),
      credit: {
        authors: photo.authorAttributions.map(({ displayName, uri }) => ({ displayName, ...(uri ? { uri } : {}) })),
        googleMapsUri: photo.googleMapsUri,
        // The report link is carried only when Google supplied one for THIS photo.
        ...(photo.flagContentUri ? { flagContentUri: photo.flagContentUri } : {})
      }
    };
  }
  return null;
}

/**
 * `notExcluded` must be true only when the caller has already filtered the destination against the owner-exclusion list (read
 * fail-closed). The Place ID must also be NAMED in GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS; otherwise no request is made.
 * Any failure (rate limit, timeout, no photos, no complete credit) is null: the caller then shows the fallback image.
 */
export async function resolveDestinationPhoto(placeId: string, notExcluded: boolean, env: Record<string, string | undefined> = process.env): Promise<ResolvedDestinationPhoto | null> {
  // Local imagery mode is a hard no-Google-photos policy, including server-side credit resolution.
  if (shouldUseLocalGooglePhotoFallback(env.NODE_ENV, env.NEXT_PUBLIC_GOOGLE_PHOTOS_MODE)) return null;
  if (!isPlaceIdExplicitlyAllowedForDisplay(placeId, env)) return null;
  const eligible = eligiblePlaceIdForAllowlisted(placeId, { explicitlyAllowlisted: true, notExcluded });
  if (!eligible) return null;
  const result = await fetchFreshPlacePhotos({ placeId: eligible, apiKey: env.GOOGLE_PLACES_API_KEY, mode: 'fresh', clientKey: 'destination-credit' });
  return result.ok ? pickCreditedPhoto(result.photos) : null;
}
