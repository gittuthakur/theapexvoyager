import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sweep = vi.hoisted(() => ({ sweepLeadAnalyses: vi.fn() }));
vi.mock('@/services/leads/leadAnalysis.service', () => ({ ...sweep, SWEEP_BUDGET_MS: 60_000, SWEEP_DEFAULT_BATCH: 3 }));
const { GET } = await import('./route');
const call = (headers: Record<string, string> = {}, url = 'http://localhost:3000/api/cron/lead-analysis') => GET(new Request(url, { headers }));

beforeEach(() => { sweep.sweepLeadAnalyses.mockReset(); sweep.sweepLeadAnalyses.mockResolvedValue({ processed: 2, completed: 2, failed: 0 }); process.env.CRON_SECRET = 'cron-secret-value'; });
afterEach(() => { delete process.env.CRON_SECRET; });

describe('/api/cron/lead-analysis', () => {
  it('fails closed when CRON_SECRET is not configured', async () => {
    delete process.env.CRON_SECRET;
    expect((await call({ authorization: 'Bearer undefined' })).status).toBe(401);
    expect((await call()).status).toBe(401);
    expect(sweep.sweepLeadAnalyses).not.toHaveBeenCalled();
  });
  it('rejects a missing/wrong secret and never accepts one in the query string', async () => {
    expect((await call()).status).toBe(401);
    expect((await call({ authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await call({}, 'http://localhost:3000/api/cron/lead-analysis?secret=cron-secret-value')).status).toBe(401);
    expect(sweep.sweepLeadAnalyses).not.toHaveBeenCalled();
  });
  it('runs the sweep for the Vercel cron header and returns counts only', async () => {
    const res = await call({ authorization: 'Bearer cron-secret-value' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, processed: 2, completed: 2, failed: 0 });
    expect(sweep.sweepLeadAnalyses).toHaveBeenCalledWith({ limit: 3, budgetMs: 60_000 }); // conservative batch + time budget
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
  it('a sweep failure is a generic 503', async () => {
    sweep.sweepLeadAnalyses.mockRejectedValue(new Error('mongodb://user:pass@host secret'));
    const res = await call({ authorization: 'Bearer cron-secret-value' });
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain('mongodb');
  });
});
