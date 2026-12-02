import { createHash } from 'node:crypto';

/**
 * A short, one-way match key for one Google photo, used by the display-time photo route (server only).
 *
 * WHY: the detail page renders credits (author, photo-specific Google Maps link) from ONE Place Details response, while each
 * gallery image is fetched later through /api/places/photo/by-place, which asks Google again and picks a photo BY POSITION.
 * If Google reordered or changed its photo list in between, a credit could end up beside the wrong picture. The page therefore
 * puts this key (derived from the photo's own Google Maps link, which Google gives for every photo that is shown) in the image
 * URL, and the route finds the photo in the fresh list BY THIS KEY (findPhotoByDisplayKey), never by its position, so a reordered
 * list still serves the right photo and a photo that is gone from the list is not replaced by a different one.
 *
 * It is NOT the photo name: Google's photo name is never put in HTML, a URL, a log or storage. The key is a truncated SHA-256 of
 * the photo's public Google Maps link, so it cannot be turned back into one, and it carries no access to any image.
 */
export const PHOTO_DISPLAY_KEY_PATTERN = /^[0-9a-f]{16}$/;

export function photoDisplayKey(googleMapsUri: string): string {
  return createHash('sha256').update(googleMapsUri, 'utf8').digest('hex').slice(0, 16);
}

/**
 * The photo in a FRESH Google photo list whose display key is `key`, or undefined. Uses photoDisplayKey (the same derivation the
 * page used), so nothing new is stored: only the one-way key is compared. A photo with no Google Maps link has no key and can never
 * match; a malformed key matches nothing. If two photos shared a link the first wins (they are the same photo to the viewer).
 */
export function findPhotoByDisplayKey<T extends { googleMapsUri?: string }>(photos: readonly T[], key: string): T | undefined {
  if (!PHOTO_DISPLAY_KEY_PATTERN.test(key)) return undefined;
  return photos.find((photo) => typeof photo.googleMapsUri === 'string' && photo.googleMapsUri !== '' && photoDisplayKey(photo.googleMapsUri) === key);
}
