import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';

const { destinationExistsMock, regionExistsMock, journeyExistsMock } = vi.hoisted(() => ({
  destinationExistsMock: vi.fn(),
  regionExistsMock: vi.fn(),
  journeyExistsMock: vi.fn()
}));

vi.mock('@/lib/mongodb', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/models/Destination', () => ({ Destination: { exists: destinationExistsMock } }));
vi.mock('@/models/Region', () => ({ Region: { exists: regionExistsMock } }));
vi.mock('@/models/Journey', () => ({ Journey: { exists: journeyExistsMock } }));

const proxy = (await import('./proxy')).default;
const originalCloudRunPreview = process.env.CLOUD_RUN_PREVIEW;

afterEach(() => {
  if (originalCloudRunPreview === undefined) delete process.env.CLOUD_RUN_PREVIEW;
  else process.env.CLOUD_RUN_PREVIEW = originalCloudRunPreview;
});

beforeEach(() => {
  destinationExistsMock.mockReset();
  regionExistsMock.mockReset();
  journeyExistsMock.mockReset();
});

describe('proxy — Destination existence check filters by status: published (Phase 3B draft/publish workflow)', () => {
  it('queries Destination.exists with an explicit { status: "published" } filter alongside the slug', async () => {
    destinationExistsMock.mockResolvedValue(null);
    const request = new NextRequest('https://example.com/destinations/leh');

    await proxy(request);

    expect(destinationExistsMock).toHaveBeenCalledWith({ slug: 'leh', status: 'published' });
  });

  it('a draft Destination slug (e.g. the Ladakh foundation) rewrites to the real not-found page, not a soft-404', async () => {
    destinationExistsMock.mockResolvedValue(null);
    const request = new NextRequest('https://example.com/destinations/leh');

    const response = await proxy(request);

    expect(response?.headers.get('x-middleware-rewrite')).toContain('__not-found__');
  });

  it('a published Destination slug passes through untouched', async () => {
    destinationExistsMock.mockResolvedValue({ _id: 'x' });
    const request = new NextRequest('https://example.com/destinations/manali');

    const response = await proxy(request);

    expect(response?.headers.get('x-middleware-rewrite')).toBeNull();
  });
});

describe('proxy — Journey existence check filters by status: published (Phase 2 draft/publish workflow)', () => {
  it('queries Journey.exists with an explicit { status: "published" } filter alongside the slug', async () => {
    journeyExistsMock.mockResolvedValue(null);
    const request = new NextRequest('https://example.com/journeys/some-slug');

    await proxy(request);

    expect(journeyExistsMock).toHaveBeenCalledWith({ slug: 'some-slug', status: 'published' });
  });

  it('a draft Journey slug (excluded by the query) rewrites to the real not-found page, not a soft-404', async () => {
    // Simulates what { status: 'published' } does for a draft: no match.
    journeyExistsMock.mockResolvedValue(null);
    const request = new NextRequest('https://example.com/journeys/a-draft-journey-slug');

    const response = await proxy(request);

    expect(response?.headers.get('x-middleware-rewrite')).toContain('__not-found__');
  });

  it('a published Journey slug passes through untouched', async () => {
    journeyExistsMock.mockResolvedValue({ _id: 'x' });
    const request = new NextRequest('https://example.com/journeys/manali-premium-escape');

    const response = await proxy(request);

    expect(response?.headers.get('x-middleware-rewrite')).toBeNull();
  });
});


describe('proxy — Cloud Run preview is strictly read-only', () => {
  it('blocks API mutation methods in preview before any database or provider work', async () => {
    process.env.CLOUD_RUN_PREVIEW = 'true';
    const request = new NextRequest('https://preview.example/api/contact', { method: 'POST' });

    const response = await proxy(request);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'This preview environment is read-only.' });
    expect(destinationExistsMock).not.toHaveBeenCalled();
    expect(regionExistsMock).not.toHaveBeenCalled();
    expect(journeyExistsMock).not.toHaveBeenCalled();
  });

  it('allows the separately CRON_SECRET-protected scheduler endpoint through the proxy', async () => {
    process.env.CLOUD_RUN_PREVIEW = 'true';
    const request = new NextRequest('https://preview.example/api/cron/cloud-run-scheduler', { method: 'POST' });

    const response = await proxy(request);

    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('leaves normal production API requests unchanged', async () => {
    delete process.env.CLOUD_RUN_PREVIEW;
    const request = new NextRequest('https://www.theapexvoyager.in/api/contact', { method: 'POST' });

    const response = await proxy(request);

    expect(response.headers.get('x-middleware-next')).toBe('1');
  });
});
