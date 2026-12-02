/** Region-Hub-facing shapes — decoupled from RawGooglePlace (lib/googlePlaces.ts) so a
 *  Places API response-shape change never ripples into components. */
export interface GoogleAttraction {
  id: string;
  name: string;
  photoUrl?: string;
  /** Who the photo must be credited to, taken from the SAME Text Search response that produced the attraction (in memory
   *  only, never stored). Absent when Google supplied no usable author, or when there is no photo. */
  photoCredit?: { authors: Array<{ displayName: string; uri?: string }>; googleMapsUri?: string; flagContentUri?: string };
  rating?: number;
  category?: string;
}

export interface GoogleAttractionsResult {
  attractions: GoogleAttraction[];
  attribution?: string;
}
