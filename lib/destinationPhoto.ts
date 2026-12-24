import type { Destination } from '@/types/destination';
import { shouldUseLocalGooglePhotoFallback } from '@/lib/googlePhotoDisplay';

/**
 * How a destination's `image` may be rendered. A curated image (anything that is not a display-time Google photo URL) is
 * always fine. A display-time Google photo (`/api/places/photo/by-place`) may be shown ONLY together with its credit, so:
 *   'curated'  - render as before;
 *   'credited' - a Google photo WITH its credit: render it where the credit can be shown next to it (cards, hero);
 *   'blocked'  - a Google photo WITHOUT a credit: never render it, show the placeholder instead.
 * Places that cannot carry a visible credit (thumbnails, whole-card links with their own overlay) treat 'credited' like 'blocked'.
 */
export type DestinationImageState = 'curated' | 'credited' | 'blocked';

const BY_PLACE_PREFIX = '/api/places/photo/by-place';

export function destinationImageState(destination: Pick<Destination, 'image' | 'photoCredit'>): DestinationImageState {
  if (typeof destination.image !== 'string' || !destination.image.startsWith(BY_PLACE_PREFIX)) return 'curated';
  // In local-fallback mode SafeImage replaces this Google URL with an editorial asset, so no Google credit is needed.
  if (shouldUseLocalGooglePhotoFallback()) return 'curated';
  return destination.photoCredit && destination.photoCredit.authors.length > 0 && destination.photoCredit.googleMapsUri ? 'credited' : 'blocked';
}

/** For a thumbnail or any slot that cannot show a credit: true only for a curated image. */
export function canShowImageWithoutCredit(destination: Pick<Destination, 'image' | 'photoCredit'>): boolean {
  return destinationImageState(destination) === 'curated';
}
