import { searchPlaces, placeName, placePhotoUrls, type RawGooglePlace } from '@/lib/googlePlaces';
import { isLocalDevelopment } from '@/lib/env';
import { googleRegionAttractionsMode } from '@/lib/googleRegionAttractionsMode';
import { getMockPlaces } from '@/lib/mockPlacesData';
import { normalizeGooglePhoto } from '@/lib/googlePhotoAttribution';
import { isPlaceIdExplicitlyAllowedForDisplay, photoDisplayMode } from '@/lib/photoDisplayMode';
import { photoDisplayKey } from '@/lib/photoDisplayKey';
import { placePhotoByPlaceUrl } from '@/lib/placePhotoUrl';
import { withGoogleFallback } from './google.errors';
import type { GoogleAttraction, GoogleAttractionsResult } from './google.types';

const EMPTY_RESULT: GoogleAttractionsResult = { attractions: [], attribution: undefined };

// Region attractions come from a LIVE Text Search on every render (nothing here is stored), so the photo name in `place.photos`
// is fresh. What was missing was the photo credit Google requires wherever a photo is shown, which the same response already
// carries: it is passed to the card in memory, with no extra Google request.
//
// In `display-time` mode (GOOGLE_PHOTO_DISPLAY_MODE) a photo name is not put into the page at all: an allowlisted place gets the
// by-place URL (one Place Details + one media request when the image is actually viewed, the same cost model as stay cards) and
// every other place gets no image. By default (`legacy`) behaviour is unchanged and no new request is introduced.
function toAttraction(place: RawGooglePlace): GoogleAttraction {
  const first = normalizeGooglePhoto(place.photos?.[0]);
  const credit = first && first.authorAttributions.length > 0 ? { authors: first.authorAttributions.map(({ displayName, uri }) => ({ displayName, ...(uri ? { uri } : {}) })), ...(first.googleMapsUri ? { googleMapsUri: first.googleMapsUri } : {}), ...(first.flagContentUri ? { flagContentUri: first.flagContentUri } : {}) } : undefined;
  const base = { id: place.id, name: placeName(place), rating: place.rating };

  if (photoDisplayMode(process.env) === 'display-time') {
    if (!first || !isPlaceIdExplicitlyAllowedForDisplay(place.id, process.env)) return base;
    return { ...base, photoUrl: placePhotoByPlaceUrl(place.id, 0, 640, first.googleMapsUri ? photoDisplayKey(first.googleMapsUri) : undefined, 'attraction'), ...(credit ? { photoCredit: credit } : {}) };
  }
  const photoUrl = placePhotoUrls(place)[0];
  return { ...base, photoUrl, ...(photoUrl && credit ? { photoCredit: credit } : {}) };
}

/**
 * "Nearby to Explore" context for the Region Hub's Travel Guide section — built
 * directly on the existing, working Places client (lib/googlePlaces.ts), not a new
 * HTTP client. Query text is region-neutral (unlike lib/googlePlaces.ts's own
 * Himachal-flavored searchDestinations/searchStays helpers), since this must work for
 * Kashmir and Uttarakhand too. Self-contained against failure via withGoogleFallback —
 * a Google outage always degrades to an empty, silently-hidden section, never an error
 * surfaced to a visitor.
 */
export async function getRegionAttractions(region: { name: string }): Promise<GoogleAttractionsResult> {
  // Kill switch (GOOGLE_REGION_ATTRACTIONS_MODE=disabled). Both public entry points, the region page and /api/regions/[slug]/hub,
  // reach Google only through this function, so this one early return covers both. It runs before anything else: no Google
  // request, no mock data, no log line. The same empty result a Google outage already produces, so every consumer already handles it.
  if (googleRegionAttractionsMode(process.env) === 'disabled') return EMPTY_RESULT;

  const apiKey = process.env.GOOGLE_PLACES_API_KEY;

  if (isLocalDevelopment()) {
    console.info(`[dev] Serving mock Places data for "${region.name}" attractions — no Google Places credits spent.`);
    const places = getMockPlaces(region.name);
    return { attractions: places.map(toAttraction), attribution: 'Places data by Google' };
  }

  if (!apiKey) {
    console.warn('GOOGLE_PLACES_API_KEY is not set — Region Hub "Nearby to Explore" section will be hidden');
    return EMPTY_RESULT;
  }

  return withGoogleFallback(
    `getRegionAttractions(${region.name})`,
    async () => {
      const places = await searchPlaces(`top tourist attractions in ${region.name}`, apiKey);
      if (places.length === 0) return EMPTY_RESULT;
      return { attractions: places.map(toAttraction), attribution: 'Places data by Google' };
    },
    EMPTY_RESULT
  );
}
