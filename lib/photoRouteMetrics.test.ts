import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_METRICS_WINDOW_MS, PHOTO_METRIC_EVENTS, isCrawlerUserAgent, photoBotPolicy, photoMetricsSnapshot, recordPhotoMetric, resetPhotoMetrics } from './photoRouteMetrics';

beforeEach(() => resetPhotoMetrics());

describe('recordPhotoMetric', () => {
  it('counts per route and event, with a fixed set of keys', () => {
    const log = vi.fn();
    recordPhotoMetric('by-place', 'requests', log);
    recordPhotoMetric('by-place', 'requests', log);
    recordPhotoMetric('legacy', 'coalesced', log);
    expect(photoMetricsSnapshot('by-place').requests).toBe(2);
    expect(photoMetricsSnapshot('legacy').coalesced).toBe(1);
    expect(Object.keys(photoMetricsSnapshot('legacy')).sort()).toEqual([...PHOTO_METRIC_EVENTS].sort());
    expect(log).not.toHaveBeenCalled(); // nothing is logged inside the window
  });

  it('logs ONE aggregate line per window, with only the route label and numbers, then starts a new window', () => {
    const log = vi.fn();
    const start = Date.now();
    recordPhotoMetric('legacy', 'requests', log, start);
    recordPhotoMetric('legacy', 'upstreamMedia', log, start + 1000);
    recordPhotoMetric('legacy', 'requests', log, start + PHOTO_METRICS_WINDOW_MS + 5);
    expect(log).toHaveBeenCalledTimes(1);
    const [label, line] = log.mock.calls[0] as [string, Record<string, unknown>];
    expect(label).toBe('[photo-metrics]');
    expect(line.route).toBe('legacy');
    for (const [key, value] of Object.entries(line)) {
      if (key === 'route') continue;
      expect(typeof value, key).toBe('number');
    }
    expect(Object.keys(line).sort()).toEqual(['route', 'windowSeconds', ...PHOTO_METRIC_EVENTS].sort());
    expect(photoMetricsSnapshot('legacy').requests).toBe(0); // the window was reset
  });

  it('a throwing logger can never break a request', () => {
    const start = Date.now();
    recordPhotoMetric('legacy', 'requests', () => undefined, start);
    expect(() => recordPhotoMetric('legacy', 'requests', () => { throw new Error('log down'); }, start + PHOTO_METRICS_WINDOW_MS + 1)).not.toThrow();
  });
});

describe('crawler detection and policy', () => {
  it.each(['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'facebookexternalhit/1.1', 'Mozilla/5.0 AppleWebKit HeadlessChrome/120', 'curl/8.4.0', 'Bytespider; spider-feedback@x.com', 'python-requests/2.31'])(
    'recognises %s',
    (userAgent) => expect(isCrawlerUserAgent(userAgent)).toBe(true)
  );
  it.each(['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1', '', null, undefined])(
    'does not flag a normal browser or a missing agent (%s)',
    (userAgent) => expect(isCrawlerUserAgent(userAgent as string)).toBe(false)
  );
  it('the bot policy defaults to allow; only an explicit block blocks', () => {
    expect(photoBotPolicy({})).toBe('allow');
    expect(photoBotPolicy({ GOOGLE_PHOTO_PROXY_BOT_POLICY: 'garbage' })).toBe('allow');
    expect(photoBotPolicy({ GOOGLE_PHOTO_PROXY_BOT_POLICY: ' BLOCK ' })).toBe('block');
  });
});
