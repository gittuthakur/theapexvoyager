import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ requireAdmin: vi.fn() }));
const backfill = vi.hoisted(() => ({ backfillUnanalysedLeadAnalyses: vi.fn() }));
vi.mock('@/lib/adminGuard', () => auth);
vi.mock('@/services/leads/leadAnalysis.service', () => backfill);
const { POST } = await import('./route');

const request = () => new Request('http://localhost:3000/api/internal/leads/ai-backfill', { method: 'POST', headers: { host: 'localhost:3000', origin: 'http://localhost:3000' } });

beforeEach(() => {
  auth.requireAdmin.mockReset();
  backfill.backfillUnanalysedLeadAnalyses.mockReset();
  auth.requireAdmin.mockResolvedValue({ identity: { email: 'owner@example.com', role: 'OWNER' } });
  backfill.backfillUnanalysedLeadAnalyses.mockResolvedValue({ enabled: true, processed: 2, completed: 2, skipped: 0, remaining: 0 });
});

describe('POST /api/internal/leads/ai-backfill', () => {
  it('requires an authenticated OWNER before doing any work', async () => {
    const denied = new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401 });
    auth.requireAdmin.mockResolvedValue({ response: denied });
    const response = await POST(request());
    expect(response.status).toBe(401);
    expect(backfill.backfillUnanalysedLeadAnalyses).not.toHaveBeenCalled();
  });
  it('processes the capped deterministic batch and returns counts only', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ enabled: true, processed: 2, completed: 2, skipped: 0, remaining: 0 });
    expect(backfill.backfillUnanalysedLeadAnalyses).toHaveBeenCalledWith({ limit: 25 });
  });
  it('keeps the route closed unless zero-cost rules mode is enabled', async () => {
    backfill.backfillUnanalysedLeadAnalyses.mockResolvedValue({ enabled: false, processed: 0, completed: 0, skipped: 0, remaining: 0 });
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain('customer');
  });
  it('returns a generic error without leaking an exception', async () => {
    backfill.backfillUnanalysedLeadAnalyses.mockRejectedValue(new Error('mongodb://secret-user:password@host'));
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain('password');
  });
});
