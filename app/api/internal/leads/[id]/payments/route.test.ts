import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const svc = vi.hoisted(() => ({ listManualLeadPayments: vi.fn(), createManualLeadPayment: vi.fn(), updateManualLeadPaymentStatus: vi.fn() }));
vi.mock('@/services/payments/manualLeadPayment.service', () => svc);
const session = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('@/services/auth/adminSession.service', () => ({
  getSession: session.getSession,
  hasRole: (identity: { role: string } | null, allowed: string[]) => !!identity && allowed.includes(identity.role)
}));
const route = await import('./route');
const ID = 'a'.repeat(24);
const url = `http://localhost:3000/api/internal/leads/${ID}/payments`;
const request = (method: string, body?: unknown, origin = 'http://localhost:3000') => new Request(url, {
  method, headers: { host: 'localhost:3000', origin, cookie: `apex_admin=${'A'.repeat(43)}`, 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body)
});
const ctx = { params: Promise.resolve({ id: ID }) };
beforeEach(() => session.getSession.mockResolvedValue({ userId: 'owner-id', email: 'owner@example.com', role: 'OWNER' }));
afterEach(() => { vi.unstubAllEnvs(); Object.values(svc).forEach(fn => fn.mockReset()); session.getSession.mockReset(); });

describe('manual payment API security', () => {
  it('requires OWNER session for GET, POST and PATCH', async () => {
    session.getSession.mockResolvedValue(null);
    expect((await route.GET(request('GET'), ctx)).status).toBe(401);
    expect((await route.POST(request('POST', {}), ctx)).status).toBe(401);
    expect((await route.PATCH(request('PATCH', {}), ctx)).status).toBe(401);
    for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled();
  });
  it('rejects non-owner and cross-origin writes', async () => {
    session.getSession.mockResolvedValue({ userId: 'staff', email: 'staff@example.com', role: 'EMPLOYEE' });
    expect((await route.POST(request('POST', {}), ctx)).status).toBe(403);
    session.getSession.mockResolvedValue({ userId: 'owner-id', email: 'owner@example.com', role: 'OWNER' });
    expect((await route.PATCH(request('PATCH', { action: 'verify', paymentId: 'b'.repeat(24) }, 'https://evil.invalid'), ctx)).status).toBe(403);
    expect(svc.createManualLeadPayment).not.toHaveBeenCalled();
    expect(svc.updateManualLeadPaymentStatus).not.toHaveBeenCalled();
  });
});

describe('manual payment API validation and dispatch', () => {
  it('rejects unknown payment fields and client-supplied actor', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect((await route.POST(request('POST', { amountRupees: '20', method: 'UPI', paymentDate: '2026-12-15', actor: 'spoofed' }), ctx)).status).toBe(400);
    expect((await route.PATCH(request('PATCH', { action: 'verify', paymentId: 'b'.repeat(24), actor: 'spoofed' }), ctx)).status).toBe(400);
    for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled();
  });
  it('records a customer-reported payment using the session identity, but returns it pending verification', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    svc.createManualLeadPayment.mockResolvedValue({ ok: true, value: { id: 'p1', status: 'PENDING_VERIFICATION' } });
    const response = await route.POST(request('POST', { amountRupees: '250.50', method: 'UPI', paymentDate: '2026-12-15' }), ctx);
    expect(response.status).toBe(201);
    expect(svc.createManualLeadPayment).toHaveBeenCalledWith(ID, { amountRupees: '250.50', method: 'UPI', paymentDate: '2026-12-15' }, 'owner@example.com');
  });
  it('serves no-store data and uses actor from session for verification', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    svc.listManualLeadPayments.mockResolvedValue({ ok: true, value: { payments: [], summary: {} } });
    expect((await route.GET(request('GET'), ctx)).headers.get('cache-control')).toBe('no-store');
    svc.updateManualLeadPaymentStatus.mockResolvedValue({ ok: true, value: { id: 'p1', status: 'VERIFIED' } });
    const response = await route.PATCH(request('PATCH', { action: 'verify', paymentId: 'b'.repeat(24) }), ctx);
    expect(response.status).toBe(200);
    expect(svc.updateManualLeadPaymentStatus).toHaveBeenCalledWith(ID, 'b'.repeat(24), 'verify', 'owner@example.com', undefined);
  });
});
