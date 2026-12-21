import { NextResponse } from 'next/server';
import { withGoogleBudgetShadow } from '@/lib/googleApiBudgetShadow';
import { isLocalDevelopment } from '@/lib/env';
import { images } from '@/config/images.config';
import { snapPhotoWidth } from '@/lib/placePhotoUrl';
import { InMemoryRateStore, clientKey, isPhotoProxyDisabled, photoRateLimits } from '@/lib/photoProxyGuard';
import { DISPLAY_PLACE_ID_PATTERN, isPlaceIdAllowedForDisplay, isPlaceIdExplicitlyAllowedForDisplay, photoDisplayMode } from '@/lib/photoDisplayMode';
import { createConcurrencyGate, createFreshPhotoFetcher, eligiblePlaceIdForAllowlisted, eligiblePlaceIdFrom, type FreshPhotosFailureReason } from '@/lib/googlePhotoFetch';
import { getStayByPlaceIdResult } from '@/lib/stays';
import { getActiveExclusionSet } from '@/services/properties/propertyExclusion.service';
import { PHOTO_DISPLAY_KEY_PATTERN, findPhotoByDisplayKey } from '@/lib/photoDisplayKey';
import { createInFlightCoalescer } from '@/lib/photoInFlight';
import { isCrawlerUserAgent, photoBotPolicy, recordPhotoMetric } from '@/lib/photoRouteMetrics';

/**
 * DISPLAY-TIME Google photo route for stay listing cards.
 *
 *   GET /api/places/photo/by-place?placeId=<PLACE_ID>&i=<0-9>&w=<width bucket>[&k=<16-hex match key>]
 *
 * Used by the listing cards (no `k`) and by the property detail gallery (with `k`, see lib/photoDisplayKey.ts). Neither ever
 * puts a Google photo name in HTML or in a URL.
 *
 * Google: "You cannot cache a photo name. Also, the name can expire." So no photo name is ever stored. Per request this
 * route (1) checks the Place ID is a public, non-excluded stay we already hold (the same `getStayByPlaceIdResult` check the
 * detail page uses, which fails closed if the owner-exclusion list cannot be read), (2) asks Places API (New) Place Details
 * for ONE field, `photos` (lib/googlePhotoFetch.ts: fixed field mask, 3 s timeout, no retry, nothing cached or stored),
 * (3) requests the media endpoint with `skipHttpRedirect=true`, and (4) redirects the browser to Google's short-lived
 * `photoUri`. The photo bytes never pass through a Vercel Function, reducing Fast Origin Transfer. The photo name and URI
 * live only in local variables / the one redirect response: neither is written to MongoDB, stored in a cache or logged.
 *
 * Only photos whose author credit is fully readable are served (lib/googlePhotoFetch.ts drops the rest), and the credit is
 * returned in `X-Photo-Credit` so the response itself shows the photo is credited. The listing card links to the property
 * page, which shows the full credited gallery (author, photo-specific Google Maps link, report link, Google logo).
 *
 * Caching: the redirect response is `no-store`; the short-lived photo URI is never cached or persisted. The browser
 * follows the redirect to Google's CDN, so image bytes no longer pass through the Vercel Function. Errors carry short
 * lifetimes because they contain no Google content.
 *
 * `&kind=destination|attraction` (absent = Stay, the rules above): a Destination or Region attraction has no Stay record, so the
 * Stay eligibility lookup would always answer "not found". Those two kinds are instead served only when the Place ID is NAMED in
 * GOOGLE_PHOTO_DISPLAY_PILOT_PLACE_IDS (an unset list allows nothing for them, unlike a Stay) and is not owner-excluded (read
 * fail-closed). Everything else about the request (fields, limits, no-store, credit header, key match) is identical, so this is a
 * named-ID allowlist, never an open proxy.
 *
 * Off by default: unless GOOGLE_PHOTO_DISPLAY_MODE=display-time this route answers 404 and does nothing. The existing
 * `/api/places/photo?name=` route is untouched and remains the rollback path.
 */

const PLACES_API_BASE = 'https://places.googleapis.com/v1';
const ALLOWED_PARAMS = new Set(['placeId', 'i', 'w', 'k', 'kind']);
const MINUTE_MS = 60_000;
const MEDIA_TIMEOUT_MS = 8000;
const MAX_CREDIT_CHARS = 200;
const MAX_CONCURRENT = 6;

const rateStore = new InMemoryRateStore();
const gate = createConcurrencyGate(MAX_CONCURRENT);
// Overlapping requests for the same photo share ONE Google fetch while it runs (lib/photoInFlight.ts). Not a cache: nothing survives the fetch,
// so the `no-store` rule below is unchanged. The per-instance allowance, the concurrency gate and both Google calls belong to the leader only.
const inFlight = createInFlightCoalescer<{ status: number; headers: [string, string][]; body: ArrayBuffer }>();
const limits = photoRateLimits(process.env);
// The fetcher keeps its own per-client/per-instance counters; they are set to the same limits as the route's so neither is the tighter one.
const fetchFreshPhotos = createFreshPhotoFetcher({ perClientPerMinute: limits.perClient, perInstancePerMinute: limits.perInstance, maxConcurrent: MAX_CONCURRENT });

const NO_STORE = 'no-store';
const SHORT_ERROR = 'public, max-age=15, s-maxage=30';
const SHORT_NOT_FOUND = 'public, max-age=60, s-maxage=60';

const LOCAL_PLACEHOLDER_IMAGES = [images.destinations.manali, images.destinations.kinnaur, images.destinations.spitiValley, images.destinations.dharamshala, images.destinations.shimla, images.destinations.kasol];

function pickLocalPlaceholder(seed: string): string {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  return LOCAL_PLACEHOLDER_IMAGES[hash % LOCAL_PLACEHOLDER_IMAGES.length];
}

function error(status: number, message: string, cacheControl: string, extra: Record<string, string> = {}) {
  return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': cacheControl, ...extra } });
}

function failureResponse(reason: FreshPhotosFailureReason) {
  switch (reason) {
    case 'rate-limited':
      recordPhotoMetric('by-place', 'rateLimited');
      return error(429, 'Too many photo requests', NO_STORE, { 'Retry-After': '30' });
    case 'busy':
      recordPhotoMetric('by-place', 'busy');
      return error(503, 'Photo service busy', NO_STORE, { 'Retry-After': '5' });
    case 'not-found':
    case 'no-photos':
    case 'unusable-photos':
      recordPhotoMetric('by-place', 'notFound');
      return error(404, 'Photo not found', SHORT_NOT_FOUND);
    case 'not-configured':
    case 'disabled':
    case 'legacy':
      return error(503, 'Photo service unavailable', NO_STORE);
    default:
      recordPhotoMetric('by-place', 'upstreamFailed');
      return error(502, 'Photo temporarily unavailable', SHORT_ERROR);
  }
}

export async function GET(request: Request) {
  // Off by default: nothing below this line runs, and no Google or database call is made.
  if (photoDisplayMode(process.env) !== 'display-time') return error(404, 'Not found', NO_STORE);

  const { searchParams } = new URL(request.url);
  for (const key of new Set(searchParams.keys())) {
    if (!ALLOWED_PARAMS.has(key) || searchParams.getAll(key).length > 1) return error(400, 'Unsupported query parameter', 'public, max-age=60, s-maxage=300');
  }

  const placeId = searchParams.get('placeId');
  if (!placeId || !DISPLAY_PLACE_ID_PATTERN.test(placeId)) return error(400, 'Invalid or missing place', 'public, max-age=60, s-maxage=300');

  const rawIndex = searchParams.get('i') ?? '0';
  if (!/^[0-9]$/.test(rawIndex)) return error(400, 'Invalid photo index', 'public, max-age=60, s-maxage=300');
  const index = Number(rawIndex);

  // Optional match key (detail page): the photo is found in the fresh list by this key, so it is the one whose credit the page showed.
  const matchKey = searchParams.get('k');
  if (matchKey !== null && !PHOTO_DISPLAY_KEY_PATTERN.test(matchKey)) return error(400, 'Invalid photo key', 'public, max-age=60, s-maxage=300');

  // Absent = a Stay (the original contract, unchanged). `destination` / `attraction` select the stricter rule further down.
  const rawKind = searchParams.get('kind');
  if (rawKind !== null && rawKind !== 'destination' && rawKind !== 'attraction') return error(400, 'Invalid kind', 'public, max-age=60, s-maxage=300');
  const kind: 'stay' | 'destination' | 'attraction' = rawKind ?? 'stay';

  const rawWidth = searchParams.get('w');
  if (rawWidth !== null && !/^\d{1,6}$/.test(rawWidth)) return error(400, 'Invalid width', 'public, max-age=60, s-maxage=300');
  const width = snapPhotoWidth(rawWidth);
  if (rawWidth !== null && String(width) !== rawWidth) {
    const target = new URL(request.url);
    target.search = '';
    target.searchParams.set('placeId', placeId);
    target.searchParams.set('i', String(index));
    target.searchParams.set('w', String(width));
    if (matchKey !== null) target.searchParams.set('k', matchKey);
    if (rawKind !== null) target.searchParams.set('kind', rawKind);
    return NextResponse.redirect(target, { status: 307, headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=3600' } });
  }

  // The pilot allowlist is enforced here, before the database and before Google. A Stay follows the original rule (no list = every
  // eligible stay). A destination or attraction has no stored record to prove eligibility, so it must be NAMED in the list.
  const allowed = kind === 'stay' ? isPlaceIdAllowedForDisplay(placeId, process.env) : isPlaceIdExplicitlyAllowedForDisplay(placeId, process.env);
  if (!allowed) return error(404, 'Not found', NO_STORE);

  if (isLocalDevelopment()) return NextResponse.redirect(new URL(pickLocalPlaceholder(placeId), request.url));
  if (isPhotoProxyDisabled(process.env)) return error(503, 'Photo service unavailable', 'public, max-age=30, s-maxage=60');
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) return error(503, 'Photo service unavailable', NO_STORE);

  // Crawlers: counted always; refused before any database read or Google call only when GOOGLE_PHOTO_PROXY_BOT_POLICY=block (default allow).
  // The refusal is not cacheable: a shared cache cannot tell a crawler from a visitor.
  if (isCrawlerUserAgent(request.headers.get('user-agent'))) {
    recordPhotoMetric('by-place', 'botSeen');
    if (photoBotPolicy(process.env) === 'block') {
      recordPhotoMetric('by-place', 'botBlocked');
      return error(403, 'Not available', NO_STORE);
    }
  }
  recordPhotoMetric('by-place', 'requests');

  // Per-client allowance first, so one over-limit client cannot starve everyone else on the instance.
  const client = clientKey(request.headers);
  if (!rateStore.hit(`client:${client}`, limits.perClient, MINUTE_MS)) return failureResponse('rate-limited');

  // Eligibility + owner exclusions (fail closed), BEFORE the shared limit and any Google call.
  let eligible;
  if (kind === 'stay') {
    let lookup;
    try {
      lookup = await getStayByPlaceIdResult(placeId);
    } catch {
      return error(503, 'Photo temporarily unavailable', NO_STORE);
    }
    if (lookup.status === 'unavailable') return error(503, 'Photo temporarily unavailable', NO_STORE);
    eligible = eligiblePlaceIdFrom(lookup);
  } else {
    // Destination / attraction: explicitly allowlisted (checked above) AND not owner-excluded. The exclusion list is read
    // fail-closed exactly as the Stay path does: if it cannot be read, nothing is fetched from Google.
    let excluded: Set<string>;
    try {
      excluded = await getActiveExclusionSet('google');
    } catch {
      return error(503, 'Photo temporarily unavailable', NO_STORE);
    }
    eligible = eligiblePlaceIdForAllowlisted(placeId, { explicitlyAllowlisted: true, notExcluded: !excluded.has(placeId) });
  }
  if (!eligible) return error(404, 'Photo not found', SHORT_NOT_FOUND);

  const fetchPhoto = async (): Promise<NextResponse> => {
  if (!rateStore.hit('instance', limits.perInstance, MINUTE_MS)) return failureResponse('rate-limited');

  const release = gate.tryAcquire();
  if (!release) return failureResponse('busy');
  try {
    // Request 1 of 2: Place Details, `photos` field only. Counted for the validation budget by this single line.
    console.info('[photo-display] google-request kind=place-details');
    recordPhotoMetric('by-place', 'upstreamDetails');
    const details = await withGoogleBudgetShadow('place-details-metadata', () => fetchFreshPhotos({ placeId: eligible, apiKey, mode: 'fresh', clientKey: client }));
    if (!details.ok) {
      console.error(`[photo-display] place-details failed reason=${details.reason}${details.upstreamStatus ? ` status=${details.upstreamStatus}` : ''}`);
      return failureResponse(details.reason);
    }
    // With a match key (detail page) the photo is found in the FRESH list by its key, not by the position the page saw: Google may
    // reorder its list between the page render and this request, and the position would then name a different photo. Without a key
    // (listing cards, destinations) the original position-based rule is unchanged.
    const photo = matchKey !== null ? findPhotoByDisplayKey(details.photos, matchKey) : details.photos[index];
    if (!photo) {
      recordPhotoMetric('by-place', 'notFound');
      return error(404, 'Photo not found', SHORT_NOT_FOUND);
    }
    // Attribution precondition (a Stay card request: no match key, no destination / attraction kind; those pick a photo that has its link before they ask). A listing card shows this image WITHOUT an author line, which Google allows for a thumbnail only while the user can open a
    // larger version that carries the full attribution and the link to the individual photo on Google Maps (googleMapsUri). The property page's gallery shows a
    // photo only when it has that link (lib/stayPhotoGallery.ts), so a photo with no link is never served here: there would be nothing to open. A
    // 404 costs no media request; the card shows its own placeholder.
    if (kind === 'stay' && matchKey === null && !photo.googleMapsUri) {
      recordPhotoMetric('by-place', 'notFound');
      return error(404, 'Photo not found', SHORT_NOT_FOUND);
    }
    // Detail-page images: `photo` was selected by its key above, so it is exactly the photo whose credit the page displayed (and it
    // has its Maps link, since only such a photo has a key). If it is no longer in the list, the 404 above is returned before any
    // media request, so that case costs no Place Photos request.

    // Request 2 of 2: ask Google for its short-lived photoUri instead of downloading the image into this Vercel Function.
    // The browser then fetches the image directly from Google's CDN; only the small JSON/redirect crosses Vercel's origin.
    console.info('[photo-display] google-request kind=photo-media');
    recordPhotoMetric('by-place', 'upstreamMedia');
    let res: Response;
    try {
      res = await withGoogleBudgetShadow('photo-media', () =>
        fetch(`${PLACES_API_BASE}/${photo.name}/media?maxWidthPx=${width}&skipHttpRedirect=true`, {
          signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS),
          cache: 'no-store',
          headers: { 'X-Goog-Api-Key': apiKey }
        })
      );
    } catch (failure) {
      console.error(`[photo-display] photo-media request failed (${failure instanceof Error ? failure.name : 'unknown error'})`);
      return error(502, 'Photo temporarily unavailable', SHORT_ERROR);
    }
    if (!res.ok) {
      console.error(`[photo-display] photo-media failed status=${res.status}`);
      return error(res.status === 404 ? 404 : 502, res.status === 404 ? 'Photo not found' : 'Photo temporarily unavailable', res.status === 404 ? SHORT_NOT_FOUND : SHORT_ERROR);
    }

    // Google documents photoUri as a short-lived URI for rendering. Never persist it, cache it, or log it.
    let photoUri: unknown;
    try {
      const media = await res.json() as { photoUri?: unknown };
      photoUri = media?.photoUri;
    } catch {
      return error(502, 'Photo temporarily unavailable', SHORT_ERROR);
    }
    if (typeof photoUri !== 'string' || photoUri.length > 2048) return error(502, 'Photo temporarily unavailable', SHORT_ERROR);

    let destination: URL;
    try {
      destination = new URL(photoUri);
    } catch {
      return error(502, 'Photo temporarily unavailable', SHORT_ERROR);
    }
    // Prevent this endpoint from ever becoming an open redirect: only HTTPS Google photo CDN URLs are accepted.
    if (destination.protocol !== 'https:' || !destination.hostname.toLowerCase().endsWith('.googleusercontent.com') || destination.username || destination.password || destination.port) {
      return error(502, 'Photo temporarily unavailable', SHORT_ERROR);
    }

    recordPhotoMetric('by-place', 'served');
    const credit = photo.authorAttributions
      .map((author) => author.displayName)
      .join(', ')
      .slice(0, MAX_CREDIT_CHARS);
    return NextResponse.redirect(destination, {
      status: 302,
      headers: {
        'Cache-Control': NO_STORE,
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        ...(credit ? { 'X-Photo-Credit': encodeURIComponent(credit) } : {})
      }
    });
  } finally {
    release();
  }
  };

  // The shared response is rebuilt per request from the shared bytes (headers included, so the credit header is the same). Followers make no
  // Google call and use neither the instance allowance nor a gate slot.
  const { value: shared, coalesced } = await inFlight.run(`${kind}|${eligible}|${index}|${width}|${matchKey ?? ''}`, async () => {
    const response = await fetchPhoto();
    return { status: response.status, headers: Array.from(response.headers.entries()), body: await response.arrayBuffer() };
  });
  if (coalesced) recordPhotoMetric('by-place', 'coalesced');
  return new NextResponse(shared.body, { status: shared.status, headers: shared.headers });
}
