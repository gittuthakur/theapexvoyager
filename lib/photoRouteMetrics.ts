/**
 * Aggregate request metrics for the two Google photo routes, per serverless instance.
 *
 * Purpose: make the Google photo cost measurable (how many image requests, how many were shared, how many reached Google, how many were
 * refused or failed, how many came from crawlers) so quotas and rate limits can be set from data.
 *
 * What it records: a FIXED set of numeric counters per route. What it never records or logs: an API key, a Place ID, a photo name or token,
 * a URL or query string, an IP address, a user agent or any header. At most one log line per `windowMs` per route, carrying only the route
 * label and the counters. The counters are plain numbers in a fixed-size object, so memory use cannot grow with traffic.
 */
export const PHOTO_METRIC_EVENTS = [
  'requests', // every request that reached the route handler past parameter validation
  'served', // an image was returned
  'coalesced', // the request shared another request's in-flight fetch: no extra Google call
  'upstreamDetails', // Place Details calls to Google (by-place route)
  'upstreamMedia', // photo media calls to Google
  'rateLimited', // refused: per-client or per-instance limit
  'busy', // refused: too many Google fetches running at once on this instance
  'botBlocked', // refused: crawler, with GOOGLE_PHOTO_PROXY_BOT_POLICY=block
  'botSeen', // a crawler user agent (counted whether or not it was blocked)
  'notFound', // Google has no such photo / not eligible
  'upstreamFailed' // Google answered with an error or timed out
] as const;
export type PhotoMetricEvent = (typeof PHOTO_METRIC_EVENTS)[number];
export type PhotoMetricRoute = 'by-place' | 'legacy';

export type PhotoMetricCounts = Record<PhotoMetricEvent, number>;

const emptyCounts = (): PhotoMetricCounts => Object.fromEntries(PHOTO_METRIC_EVENTS.map((event) => [event, 0])) as PhotoMetricCounts;

const counters: Record<PhotoMetricRoute, { counts: PhotoMetricCounts; since: number }> = {
  'by-place': { counts: emptyCounts(), since: Date.now() },
  legacy: { counts: emptyCounts(), since: Date.now() }
};

export const PHOTO_METRICS_WINDOW_MS = 60_000;

/** Common crawler / link-preview / headless user agents. A heuristic: it is a user-agent string, which anyone can fake. */
const BOT_USER_AGENT = /bot|crawl|spider|slurp|facebookexternalhit|embedly|preview|fetcher|monitor|headless|lighthouse|python-requests|curl\/|wget\/|httpclient/i;

export function isCrawlerUserAgent(userAgent: string | null | undefined): boolean {
  return typeof userAgent === 'string' && userAgent.length > 0 && BOT_USER_AGENT.test(userAgent);
}

/** `allow` (DEFAULT) changes nothing for crawlers; `block` refuses them before any Google call. Anything else is `allow`. */
export function photoBotPolicy(env: Record<string, string | undefined>): 'allow' | 'block' {
  return env.GOOGLE_PHOTO_PROXY_BOT_POLICY?.trim().toLowerCase() === 'block' ? 'block' : 'allow';
}

export function recordPhotoMetric(route: PhotoMetricRoute, event: PhotoMetricEvent, log: (...args: unknown[]) => void = console.info, now: number = Date.now()): void {
  const entry = counters[route];
  entry.counts[event] += 1;
  if (now - entry.since < PHOTO_METRICS_WINDOW_MS) return;
  const line = { route, windowSeconds: Math.round((now - entry.since) / 1000), ...entry.counts };
  entry.counts = emptyCounts();
  entry.since = now;
  try {
    log('[photo-metrics]', line);
  } catch {
    // metrics must never break a request
  }
}

/** Read-only copy of the current counters (tests, and a future admin view). */
export function photoMetricsSnapshot(route: PhotoMetricRoute): PhotoMetricCounts {
  return { ...counters[route].counts };
}

/** Test hook only. */
export function resetPhotoMetrics(): void {
  for (const route of ['by-place', 'legacy'] as const) counters[route] = { counts: emptyCounts(), since: Date.now() };
}
