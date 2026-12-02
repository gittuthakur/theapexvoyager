import { NextResponse } from 'next/server';
import { withGoogleBudgetShadow } from '@/lib/googleApiBudgetShadow';
import { isLocalDevelopment } from '@/lib/env';
import { PREVIEW_MOCK_JPEG, googlePhotoPreviewMockMode } from '@/lib/googlePhotoPreviewMock';
import { images } from '@/config/images.config';
import { clampPhotoWidth, snapPhotoWidth } from '@/lib/placePhotoUrl';
import {
  InMemoryRateStore,
  classifyUpstreamBadRequest,
  createConcurrencyGate,
  clientKey,
  describeUpstreamError,
  isPhotoProxyDisabled,
  photoMaxConcurrentUpstream,
  photoRateLimits,
  type UpstreamBadRequestKind
} from '@/lib/photoProxyGuard';
import { ExclusionLookupError, getActiveExclusionSet } from '@/services/properties/propertyExclusion.service';
import { createInFlightCoalescer } from '@/lib/photoInFlight';
import { isCrawlerUserAgent, photoBotPolicy, recordPhotoMetric } from '@/lib/photoRouteMetrics';

const PLACES_API_BASE = 'https://places.googleapis.com/v1';

// Local dev never calls Google's Photo Media endpoint — it's billed per request, same
// as Text Search. Picking deterministically off the photo `name` (rather than randomly)
// keeps the same mock place showing the same image across re-renders and reloads.
const LOCAL_PLACEHOLDER_IMAGES = [
  images.destinations.manali,
  images.destinations.kinnaur,
  images.destinations.spitiValley,
  images.destinations.dharamshala,
  images.destinations.shimla,
  images.destinations.kasol
];

function pickLocalPlaceholder(name: string): string {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return LOCAL_PLACEHOLDER_IMAGES[hash % LOCAL_PLACEHOLDER_IMAGES.length];
}

// Photo-cost protection P1. Every check below that can reject a request runs BEFORE any call to
// Google, so a malformed, scripted or over-limit request never becomes a billable upstream request.
//  - Only `name` and `w` are accepted, each at most once. A different query string would otherwise
//    be ignored by this handler but still be a distinct CDN cache key, i.e. a fresh upstream call.
//  - `name` must match a strict Places photo resource-name shape with length limits.
//  - `w` must be an integer. A width that is not one of PHOTO_WIDTH_BUCKETS is redirected to the
//    canonical bucket (no upstream call), so each photo has a small, bounded set of URLs.
//  - Upstream failures are answered once, with a short-lived error response, and never retried here.
const ALLOWED_PARAMS = new Set(['name', 'w']);
const PHOTO_NAME_PATTERN = /^places\/[A-Za-z0-9_.=-]{1,255}\/photos\/[A-Za-z0-9_.=-]{1,2048}$/;

// Per serverless instance only: best-effort burst damping, not a spending cap (see lib/photoProxyGuard.ts).
const rateStore = new InMemoryRateStore();
const MINUTE_MS = 60_000;

// Cost controls that keep nothing (this route sends `no-store`, so every view reaches Google):
//  - at most GOOGLE_PHOTO_PROXY_MAX_CONCURRENT_UPSTREAM (default 8) Google fetches run at once on an instance; the rest get a fast 503, which the
//    page turns into the first-party "Photo unavailable" panel (components/ui/SafeImage.tsx), not a retry storm;
//  - overlapping requests for the same photo and width share ONE Google fetch while it runs (lib/photoInFlight.ts: not a cache, nothing survives the fetch);
//  - one aggregate metrics line per minute (lib/photoRouteMetrics.ts: counts only, never a name, key, URL or user agent).
const upstreamGate = createConcurrencyGate(photoMaxConcurrentUpstream(process.env));
const inFlight = createInFlightCoalescer<{ status: number; headers: [string, string][]; body: ArrayBuffer }>();

const ERROR_CACHE_NOT_FOUND = 'public, max-age=60, s-maxage=300';
const ERROR_CACHE_TRANSIENT = 'public, max-age=15, s-maxage=30';
const ERROR_CACHE_CONFIGURATION = 'public, max-age=0, s-maxage=10';
// An upstream 400 confidently classified as an ordinary bad request, not a configuration fault (see classifyUpstreamBadRequest). Deliberately identical to
// ERROR_CACHE_NOT_FOUND: both mean "Google will not give us this photo reference", and 5 minutes at the CDN (the low end of
// the approved 5-60 minute range) is already proven acceptable for that case. The browser keeps it for 60 seconds.
const ERROR_CACHE_BAD_REFERENCE = ERROR_CACHE_NOT_FOUND;
// Upstream error bodies are tiny; this only bounds what is held in memory while classifying.
const MAX_ERROR_BODY_CHARS = 4096;

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400, headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300' } });
}

// ONE response for "this photo does not exist for you": used for a genuine Google 404 AND for a photo that belongs
// to an owner-excluded property, so the two are byte-for-byte indistinguishable to a caller.
function photoNotFound() {
  return NextResponse.json({ error: 'Photo not found' }, { status: 404, headers: { 'Cache-Control': ERROR_CACHE_NOT_FOUND } });
}

// Fix B: the Place ID of a validated resource name `places/<PLACE_ID>/photos/<TOKEN>` (PHOTO_NAME_PATTERN above
// guarantees exactly this shape, so the second segment is always the Place ID).
function placeIdOf(photoName: string): string {
  return photoName.split('/')[1];
}

// Proxies the Google Places (New) Photo Media endpoint so the API key never has to
// appear in a URL sent to the browser — the client only ever sees /api/places/photo?name=...
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);

  for (const key of new Set(searchParams.keys())) {
    if (!ALLOWED_PARAMS.has(key) || searchParams.getAll(key).length > 1) return badRequest('Unsupported query parameter');
  }

  const name = searchParams.get('name');
  if (!name || !PHOTO_NAME_PATTERN.test(name) || name.includes('..')) {
    return badRequest('Invalid or missing photo name');
  }

  // `w` omitted keeps today's behaviour (800). A present `w` must be a plain integer.
  const rawWidth = searchParams.get('w');
  if (rawWidth !== null && !/^-?\d{1,6}$/.test(rawWidth)) {
    return badRequest('Invalid width');
  }
  const maxWidthPx = clampPhotoWidth(rawWidth);
  if (rawWidth !== null) {
    const canonical = snapPhotoWidth(rawWidth);
    if (String(canonical) !== rawWidth) {
      const target = new URL(request.url);
      target.search = '';
      target.searchParams.set('name', name);
      target.searchParams.set('w', String(canonical));
      return NextResponse.redirect(target, { status: 307, headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=3600' } });
    }
  }

  if (isLocalDevelopment()) {
    return NextResponse.redirect(new URL(pickLocalPlaceholder(name), request.url));
  }

  // Server-side kill switch: GOOGLE_PHOTO_PROXY_MODE=disabled stops every upstream call. Callers
  // already fall back to a placeholder on any non-image response, and the message reveals nothing.
  if (isPhotoProxyDisabled(process.env)) {
    return NextResponse.json({ error: 'Photo service unavailable' }, { status: 503, headers: { 'Cache-Control': 'public, max-age=30, s-maxage=60' } });
  }

  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: 'Photo service unavailable' }, { status: 503 });
  }

  // Crawlers: counted always; refused before any database read or Google call only when GOOGLE_PHOTO_PROXY_BOT_POLICY=block (default allow).
  // The refusal is not cacheable: a shared cache cannot tell a crawler from a visitor, so it must never store it.
  if (isCrawlerUserAgent(request.headers.get('user-agent'))) {
    recordPhotoMetric('legacy', 'botSeen');
    if (photoBotPolicy(process.env) === 'block') {
      recordPhotoMetric('legacy', 'botBlocked');
      return NextResponse.json({ error: 'Not available' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
    }
  }
  recordPhotoMetric('legacy', 'requests');

  const limits = photoRateLimits(process.env);
  // The per-client allowance is checked and counted FIRST. Only a request that passes it may consume the shared
  // per-instance allowance, so one over-limit client cannot exhaust the instance budget and starve other visitors.
  // (Limits: per serverless instance only, and clients behind one shared address, e.g. carrier-grade NAT, share a
  // per-client allowance. See lib/photoProxyGuard.ts.)
  const tooManyRequests = () => {
    recordPhotoMetric('legacy', 'rateLimited');
    return NextResponse.json({ error: 'Too many photo requests' }, { status: 429, headers: { 'Retry-After': '30', 'Cache-Control': 'no-store' } });
  };
  if (!rateStore.hit(`client:${clientKey(request.headers)}`, limits.perClient, MINUTE_MS)) return tooManyRequests();

  // Fix B — owner exclusions. A property owner's takedown must hold for a direct photo request too, not only for the
  // pages that link to it. Runs AFTER the per-client check (so an abusive client cannot drive unlimited database
  // reads) and BEFORE the shared per-instance check and any Google call: an excluded or unverifiable request
  // never consumes the instance allowance and never becomes an upstream request. The exclusion list is read fresh
  // each time (no in-memory copy, so no stale answer), through the same service every Stays surface uses.
  // FAILS CLOSED: if the list cannot be read, nothing is fetched from Google. (The service logs the failure itself;
  // this route logs neither the photo name nor the Place ID.)
  // KNOWN LIMIT: this only governs requests that reach this function. A photo already stored in the Vercel CDN, or in a
  // visitor's browser, under an older 30-day success `Cache-Control` (no longer sent) is served from that cache without running this
  // code, so an exclusion does not remove already-cached bytes. Purging them is a separate, owner-approved operation.
  let excluded: Set<string>;
  try {
    excluded = await getActiveExclusionSet('google');
  } catch (error) {
    if (error instanceof ExclusionLookupError) {
      return NextResponse.json({ error: 'Photo temporarily unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    throw error;
  }
  if (excluded.has(placeIdOf(name))) return photoNotFound();

  // Everything from here reaches Google, so it runs once per photo while overlapping requests share it (see inFlight above). The per-instance
  // allowance, the concurrency cap and the Google call are the leader's; a request that shares the fetch makes no Google call and uses neither.
  const fetchPhotoUpstream = async (): Promise<NextResponse> => {
  if (!rateStore.hit('instance', limits.perInstance, MINUTE_MS)) return tooManyRequests();
  const releaseUpstream = upstreamGate.tryAcquire();
  if (!releaseUpstream) {
    recordPhotoMetric('legacy', 'busy');
    return NextResponse.json({ error: 'Photo service busy' }, { status: 503, headers: { 'Retry-After': '5', 'Cache-Control': 'no-store' } });
  }

  // No public request input can select this path. An explicit setting is valid only in
  // Vercel Preview; a mistaken setting elsewhere fails closed before the budget boundary
  // and before any Google request.
  const previewMockMode = googlePhotoPreviewMockMode(process.env);
  if (previewMockMode === 'refused') {
    return NextResponse.json(
      { error: 'Photo service unavailable' },
      { status: 503, headers: { 'Cache-Control': ERROR_CACHE_CONFIGURATION } }
    );
  }

  try {
    if (previewMockMode !== 'enabled') recordPhotoMetric('legacy', 'upstreamMedia');
    // The key travels only in the X-Goog-Api-Key request header (same convention as
    // lib/googlePlaces.ts's Text Search calls) — never in the URL itself, so it can't
    // leak into server logs, error messages, or Referer headers the way a `?key=...`
    // query string can.
    const googleUrl = `${PLACES_API_BASE}/${name}/media?maxWidthPx=${maxWidthPx}`;
    // cache: 'no-store' — Next.js's Data Cache caps a single entry at 2MB, and Places
    // photo bytes routinely exceed that (logged as "items over 2MB cannot be cached").
    // Opting this one binary fetch out of the Data Cache avoids that warning. The response itself is `no-store` (see the
    // Cache-Control header below): nothing is cached by Next, the CDN or the browser.
    const res = await withGoogleBudgetShadow('photo-media', () =>
      previewMockMode === 'enabled'
        ? Promise.resolve(new Response(PREVIEW_MOCK_JPEG, { headers: { 'content-type': 'image/jpeg' } }))
        : fetch(googleUrl, {
            signal: AbortSignal.timeout(8000),
            cache: 'no-store',
            headers: { 'X-Goog-Api-Key': apiKey }
          })
    );

    if (!res.ok) {
      // One attempt only, never retried here. Error bodies below are not photo content.
      //  - Google 404 (the photo reference is missing or expired): a genuine "not found", short-cached so
      //    repeated requests for the same dead reference do not each reach Google.
      //  - Google 401/403, and any 400 that is not confidently an ordinary bad request (see below): NOT a missing
      //    photo. Reported as a temporary failure and cached for only seconds, so a fix takes effect almost at once
      //    instead of being masked as "not found".
      //  - Google 429 and 5xx, and anything else: temporary failure, briefly cached.
      // Logging: only the status code is logged, plus, for a 400, one of two fixed labels of our own ('bad-request' or
      // 'ambiguous'). Never the URL, query string, photo name, headers, key or any part of the response body.
      if (res.status === 404) {
        recordPhotoMetric('legacy', 'notFound');
        return photoNotFound();
      }
      // Google 400 is ambiguous by nature: it is how Google reports an unusable request, and also how it can report an invalid
      // API key. The body is read (bounded, in memory only) solely to tell the two apart; it is never logged or returned.
      //  - 400 CONFIDENTLY classified 'bad-request' (positive evidence required, see classifyUpstreamBadRequest): cached for
      //    minutes (ERROR_CACHE_BAD_REFERENCE) so a dead reference does not trigger a function run and an upstream call on
      //    every view.
      //  - Any other 400 ('ambiguous': names a configuration problem, carries a machine-readable reason, or is empty,
      //    unreadable, malformed or not a Google error): stays on the seconds-long configuration TTL.
      //  - 401/403: unchanged, seconds-long.
      let badRequestKind: UpstreamBadRequestKind | undefined;
      let bodyText = '';
      try {
        bodyText = (await res.text()).slice(0, MAX_ERROR_BODY_CHARS);
      } catch {
        bodyText = '';
      }
      if (res.status === 400) badRequestKind = classifyUpstreamBadRequest(bodyText);
      // TEMPORARY DIAGNOSTIC (photo 400 investigation; remove once the cause is known). Only for an upstream error: the
      // HTTP status, Google's error status enum and its message with keys, photo names/tokens and URLs removed, capped at
      // 300 characters. Never the raw body, URL, query string, photo name, header or key, and never returned to a client.
      try {
        const diagnostic = describeUpstreamError(bodyText, [apiKey, name, placeIdOf(name), name.slice(name.lastIndexOf('/') + 1)]);
        console.error(`[photo-proxy][diagnostic] ${JSON.stringify({ upstreamStatus: res.status, ...diagnostic })}`);
      } catch {
        // Diagnostics must never be able to change the response.
      }
      const configurationProblem = res.status === 401 || res.status === 403 || badRequestKind === 'ambiguous';
      console.error(`[photo-proxy] upstream responded with status ${res.status}${badRequestKind ? ` (${badRequestKind})` : ''}`);
      const cacheControl = badRequestKind === 'bad-request' ? ERROR_CACHE_BAD_REFERENCE : configurationProblem ? ERROR_CACHE_CONFIGURATION : ERROR_CACHE_TRANSIENT;
      recordPhotoMetric('legacy', 'upstreamFailed');
      return NextResponse.json({ error: 'Photo temporarily unavailable' }, { status: 502, headers: { 'Cache-Control': cacheControl } });
    }

    const contentType = res.headers.get('content-type') ?? 'image/jpeg';
    const buffer = await res.arrayBuffer();

    recordPhotoMetric('legacy', 'served');
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        // Google's Place Photos terms say a photo name cannot be cached and can expire, and nothing in them permits keeping the
        // bytes for 30 days as `immutable`. The photo bytes are therefore not stored by the CDN or the browser (same as the
        // display-time by-place route), so an exclusion or a withdrawn photo takes effect immediately. Cost: every view of an image
        // served by this proxy is a Google request (bounded by the route's rate limits).
        'Cache-Control': 'no-store'
      }
    });
  } catch (error) {
    // Only the error class is logged: fetch errors can carry request details, and none may reach the logs.
    console.error(`[photo-proxy] upstream request failed (${error instanceof Error ? error.name : 'unknown error'})`);
    recordPhotoMetric('legacy', 'upstreamFailed');
    return NextResponse.json({ error: 'Photo temporarily unavailable' }, { status: 502, headers: { 'Cache-Control': ERROR_CACHE_TRANSIENT } });
  } finally {
    releaseUpstream();
  }
  };

  // Share one Google fetch between overlapping requests for the same photo and width. The response is rebuilt per request from the shared
  // bytes; nothing is kept once the fetch has finished.
  const { value: shared, coalesced } = await inFlight.run(`${name}|${maxWidthPx}`, async () => {
    const response = await fetchPhotoUpstream();
    return { status: response.status, headers: Array.from(response.headers.entries()), body: await response.arrayBuffer() };
  });
  if (coalesced) recordPhotoMetric('legacy', 'coalesced');
  return new NextResponse(shared.body, { status: shared.status, headers: shared.headers });
}
