import { beforeEach, describe, expect, it, vi } from 'vitest';

const lead = vi.hoisted(() => ({
  serializeLead: vi.fn((x: unknown) => x), getLeadById: vi.fn(), updateLeadStatus: vi.fn(), setLeadPriority: vi.fn(), addLeadNote: vi.fn(), scheduleLeadFollowUp: vi.fn(),
  recordLeadContacted: vi.fn(), setLeadQuote: vi.fn(), setLeadAssignee: vi.fn(), setLeadBookingReference: vi.fn()
}));
const ai = vi.hoisted(() => ({ requestManualAnalysis: vi.fn() }));
vi.mock('@/services/leads/lead.service', () => lead);
vi.mock('@/services/leads/leadAnalysis.service', () => ai);
const session = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('@/services/auth/adminSession.service', () => ({ getSession: session.getSession, hasRole: (i: { role: string } | null, allowed: string[]) => !!i && allowed.includes(i.role) }));
const route = await import('./[id]/route');

const ID = 'a'.repeat(24);
const req = (body: unknown, headers: Record<string, string> = {}) => new Request('http://localhost:3000/api/internal/leads/' + ID, {
  method: 'PATCH', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: 'apex_admin=' + 'A'.repeat(43), 'content-type': 'application/json', ...headers }, body: JSON.stringify(body)
});
const ctx = { params: Promise.resolve({ id: ID }) };

beforeEach(() => {
  [...Object.values(lead), ...Object.values(ai)].forEach(f => f.mockClear());
  session.getSession.mockReset();
  session.getSession.mockResolvedValue({ userId: 'u1', email: 'owner@example.com', role: 'OWNER' });
  ai.requestManualAnalysis.mockResolvedValue({ ok: true, value: { id: ID, status: 'NEW', aiAnalysis: { status: 'COMPLETED' } } });
});

describe('PATCH analyse_ai - OWNER authorization', () => {
  it('runs for the OWNER with the authenticated identity as the actor (never a client-supplied name)', async () => {
    const res = await route.PATCH(req({ action: 'analyse_ai' }), ctx);
    expect(res.status).toBe(200);
    expect(ai.requestManualAnalysis).toHaveBeenCalledWith(ID, 'owner@example.com');
    expect((await res.json()).lead.aiAnalysis.status).toBe('COMPLETED');
  });
  it('rejects an unauthenticated caller (401) before any analysis', async () => {
    session.getSession.mockResolvedValue(null);
    expect((await route.PATCH(req({ action: 'analyse_ai' }), ctx)).status).toBe(401);
    expect(ai.requestManualAnalysis).not.toHaveBeenCalled();
  });
  it('rejects a non-OWNER role (403)', async () => {
    session.getSession.mockResolvedValue({ userId: 'u2', email: 'viewer@example.com', role: 'VIEWER' });
    expect((await route.PATCH(req({ action: 'analyse_ai' }), ctx)).status).toBe(403);
    expect(ai.requestManualAnalysis).not.toHaveBeenCalled();
  });
  it('rejects a cross-site request (CSRF) before anything else', async () => {
    expect((await route.PATCH(req({ action: 'analyse_ai' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }), ctx)).status).toBe(403);
    expect(ai.requestManualAnalysis).not.toHaveBeenCalled();
  });
  it('accepts no extra fields: nothing client-side can steer the analysis or smuggle a status/amount change', async () => {
    for (const extra of [{ status: 'WON' }, { score: 100 }, { finalAmount: 1 }, { actor: 'someone else' }, { prompt: 'x' }]) {
      expect((await route.PATCH(req({ action: 'analyse_ai', ...extra }), ctx)).status).toBe(400);
    }
    expect(ai.requestManualAnalysis).not.toHaveBeenCalled();
  });
  it('maps service errors to their status without leaking detail', async () => {
    ai.requestManualAnalysis.mockResolvedValue({ ok: false, error: 'The daily AI analysis limit has been reached. Try again after it resets.', status: 429 });
    const res = await route.PATCH(req({ action: 'analyse_ai' }), ctx);
    expect(res.status).toBe(429);
    expect(Object.keys(await res.json())).toEqual(['error']);
  });
  it('never calls any status / quote / booking-reference writer - the lead can never become WON through analysis', async () => {
    await route.PATCH(req({ action: 'analyse_ai' }), ctx);
    for (const fn of [lead.updateLeadStatus, lead.setLeadPriority, lead.setLeadQuote, lead.setLeadBookingReference, lead.setLeadAssignee, lead.recordLeadContacted, lead.scheduleLeadFollowUp, lead.addLeadNote]) expect(fn).not.toHaveBeenCalled();
  });
  it('existing actions still route as before', async () => {
    lead.setLeadPriority.mockResolvedValue({ ok: true, value: { id: ID } });
    expect((await route.PATCH(req({ action: 'set_priority', priority: 'HIGH' }), ctx)).status).toBe(200);
    expect(lead.setLeadPriority).toHaveBeenCalledWith(ID, 'HIGH', 'owner@example.com');
    expect(ai.requestManualAnalysis).not.toHaveBeenCalled();
  });
});
