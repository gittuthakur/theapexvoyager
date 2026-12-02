// Enrichment shared by Destination and Hotel — populated from the Google Places API
// (New) Text Search response, cached in MongoDB for up to 30 days. `photos` are URLs
// into our own /api/places/photo proxy, never the raw Google media URL (that would
// leak the API key to the browser).
export interface GooglePlaceEnrichment {
  placeId: string;
  formattedAddress?: string;
  photos?: string[];
  rating?: number;
  userRatingCount?: number;
  lastSyncedAt?: string;
  source: 'google-places' | 'cache' | 'mock';
}

export interface DestinationPick {
  title: string;
  description: string;
}

export interface DestinationApexPicks {
  view?: DestinationPick;
  stay?: DestinationPick;
  experience?: DestinationPick;
  taste?: DestinationPick;
  moment?: DestinationPick;
}

/** Editorial 0-100 scores used by the transparent (non-ML) preference-matching heuristic in /api/destinations/match. */
export interface DestinationMatchScores {
  adventure: number;
  nature: number;
  luxury: number;
  crowds: number;
  slowTravel: number;
}

/** How a destination's final point is actually reached — lets the detail page distinguish
 *  a place a car can drive straight to from one that requires a trek/helicopter leg beyond
 *  the last road head, so "Getting Around" never implies road access that doesn't exist. */
export type DestinationAccessType = 'road' | 'trek-gated' | 'trek-and-helicopter';

/** Points at the one authoritative registration channel for a destination (e.g. a Char Dham
 *  yatra registration portal) — never a form The Apex Voyager India itself collects submissions
 *  through. `required` and `note` are editorial, not live status. */
export interface DestinationRegistrationInfo {
  required: boolean;
  url: string;
  note?: string;
}

/** One stage in a destination's staged access sequence — same shape as
 *  components/modules/detail/AccessJourney's `AccessJourneyStage` prop, so this is a direct
 *  data source for that component, not a parallel schema needing its own translation. */
export interface DestinationAccessJourneyStage {
  title: string;
  description?: string;
  note?: string;
}

/** Present only when a destination's access is genuinely staged (e.g. a road head short of
 *  a trek-gated shrine) — generic across any future staged-access destination (Hemkund Sahib
 *  included), never named after one place. Absent for the ordinary drive-straight-there
 *  majority of the catalogue. */
export interface DestinationAccessJourney {
  heading?: string;
  stages: DestinationAccessJourneyStage[];
}

/** Credit for a Google photo shown as a destination's `image`. In memory only: resolved per response by
 *  lib/destinationPhotoCredit.ts, never written to MongoDB or any cache. Absent unless Google supplied the author AND the
 *  photo's Google Maps link; a Google photo is never rendered without it (see lib/destinationPhoto.ts). */
export interface DestinationPhotoCredit {
  authors: Array<{ displayName: string; uri?: string }>;
  googleMapsUri: string;
  /** Google's link for reporting a problem with this photo. Present ONLY when Google supplied it; never made up. */
  flagContentUri?: string;
}

export interface Destination extends Partial<GooglePlaceEnrichment> {
  id?: string;
  photoCredit?: DestinationPhotoCredit;
  slug: string;
  title: string;
  category: string;
  description: string;
  toursCount: number;
  image: string;
  link?: string;
  region?: string;
  state?: string;
  /** ObjectId (as a string) of the MongoDB Region document this destination belongs to — see models/Region.ts. */
  regionId?: string;
  editorialDescription?: string;
  bestTime?: string;
  idealDuration?: string;
  altitude?: string;
  travelStyles?: string[];
  seasons?: string[];
  highlights?: Array<{ title: string; description: string }>;
  places?: Array<{ title: string; description: string }>;
  experiences?: string[];
  relatedSlugs?: string[];
  seo?: { title: string; description: string };
  /** Homepage "Popular Destinations" curation — selection and ordering driven by these
   *  flags instead of a hardcoded slug list. */
  isPopular?: boolean;
  priority?: number;
  /** Short editorial tag, e.g. "RAW • REMOTE • ADVENTUROUS". */
  personality?: string;
  /** Overlay badge on the popular-destination card, e.g. "MOST LOVED". */
  badge?: string;
  /** Demand/social-proof signal (distinct from the Google-Places `rating` on GooglePlaceEnrichment). */
  popularityScore?: number;
  /** Editorial curation quality score, assigned by our team. */
  apexScore?: number;
  apexPicks?: DestinationApexPicks;
  hiddenGems?: Array<{ title: string; description: string }>;
  travelTips?: string[];
  matchScores?: DestinationMatchScores;
  /** Editorial one-liner per entry in `seasons`, for the "When Does It Feel Right?" toggle. */
  seasonalNotes?: Record<string, string>;
  /** Who this destination suits best, e.g. "Couples", "Families" — powers the explorer's Best For filter. */
  bestFor?: string[];
  /** Map-ready; optional since most curated entries don't have it authored yet. */
  coordinates?: { lat: number; lng: number };
  /** How the final point is reached — see DestinationAccessType. Absent for the ordinary
   *  leisure-destination majority of the catalogue; only meaningful once a destination's
   *  access genuinely isn't a straightforward drive. */
  accessType?: DestinationAccessType;
  /** Present only when a destination has one real, official registration requirement to
   *  surface (e.g. a yatra registration portal) — never populated with a guess. */
  registrationInfo?: DestinationRegistrationInfo;
  /** A single outbound link to the relevant official advisory authority (road/weather/permit
   *  status). Presence of this URL is never itself a status claim — see components/modules/detail/OfficialLinkCallout. */
  officialAdvisoryUrl?: string;
  /** Staged access sequence for a trek-gated (or otherwise multi-leg) destination — see
   *  DestinationAccessJourney. Absent for the ordinary single-hop majority of the catalogue. */
  accessJourney?: DestinationAccessJourney;
  /** The town where normal road transport (a private vehicle/taxi, as opposed to a
   *  government-authorized shuttle-only stretch or the trek/pony/helicopter leg beyond it)
   *  actually terminates — used as the Transport search target instead of `title` so a
   *  trek-gated destination's "Getting Around" section never implies a vehicle reaches the
   *  shrine itself. Generic across any future staged-access destination; absent for the
   *  ordinary drive-straight-there majority of the catalogue, where `title` already is the
   *  correct search target. */
  roadHead?: string;
  /** Real overnight-stay base town(s) for a destination whose own accommodation is limited,
   *  seasonal, or nonexistent — used as the Stays search target instead of `title` so results
   *  aren't mislabeled as physically at the destination. Ordered by how commonly travelers
   *  actually book there; only the first entry is used as the live search location today, but
   *  the full list is kept so a future fallback search doesn't need another schema change.
   *  Absent for the ordinary majority of the catalogue, where `title` already is correct. */
  stayBaseLocations?: string[];
  /** Always 'published' on any Destination that reaches app code — lib/destinations.ts's
   *  getCuratedDestinations()/getCuratedDestinationBySlug() filter on this at the
   *  database query itself, so a draft Destination is never fetched into this shape at
   *  all. See models/Destination.ts (Phase 3B). */
  status?: 'draft' | 'published';
}
