import { beforeEach, describe, expect, it, vi } from 'vitest';

const svc = vi.hoisted(() => ({
  listLeads: vi.fn(), listLeadPage: vi.fn(), getLeadSummary: vi.fn(), createLead: vi.fn(), serializeLead: vi.fn((x: unknown) => x), getLeadById: vi.fn(),
  updateLeadStatus: vi.fn(), setLeadPriority: vi.fn(), addLeadNote: vi.fn(), scheduleLeadFollowUp: vi.fn(),
  recordLeadContacted: vi.fn(), setLeadQuote: vi.fn(), setLeadAssignee: vi.fn(), setLeadBookingReference: vi.fn()
}));
vi.mock('@/services/leads/lead.service', () => svc);
const session = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('@/services/auth/adminSession.service', () => ({ getSession: session.getSession, hasRole: (i: { role: string } | null, allowed: string[]) => !!i && allowed.includes(i.role) }));
const list = await import('./route');
const one = await import('./[id]/route');

const ID = 'a'.repeat(24);
const url = 'http://localhost:3000/api/internal/leads';
const req = (method: string, body?: unknown) =>
  new Request(url, { method, headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: 'apex_admin=' + 'A'.repeat(43), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = { params: Promise.resolve({ id: ID }) };
beforeEach(() => {
  Object.values(svc).forEach(f => f.mockClear());
  session.getSession.mockResolvedValue({ userId: 'u1', email: 'owner@example.com', role: 'OWNER' });
  svc.createLead.mockResolvedValue({ ok: true, value: { lead: { id: ID }, created: true } });
});

describe('booking reference through the internal lead API', () => {
  const manual = { name: 'Asha', phone: '9876543210', source: 'manual', message: 'Needs a quote' };
  it('creates a manual lead with a trimmed booking reference', async () => {
    expect((await list.POST(req('POST', { ...manual, bookingReference: '  TAP-1 ' }))).status).toBe(201);
    expect(svc.createLead.mock.calls[0][0].bookingReference).toBe('TAP-1');
  });
  it('creates a lead without one (optional) and rejects an invalid one with 400 before any write', async () => {
    expect((await list.POST(req('POST', manual))).status).toBe(201);
    expect(svc.createLead.mock.calls[0][0].bookingReference).toBeUndefined();
    svc.createLead.mockClear();
    expect((await list.POST(req('POST', { ...manual, bookingReference: '<b>x' }))).status).toBe(400);
    expect(svc.createLead).not.toHaveBeenCalled();
  });
  it('PATCH set_booking_reference calls the write-once service with the authenticated actor and nothing else', async () => {
    svc.setLeadBookingReference.mockResolvedValue({ ok: true, value: { id: ID, bookingReference: 'TAP-1' } });
    const response = await one.PATCH(req('PATCH', { action: 'set_booking_reference', bookingReference: 'TAP-1' }), ctx);
    expect(response.status).toBe(200);
    expect((await response.json()).lead.bookingReference).toBe('TAP-1');
    expect(svc.setLeadBookingReference).toHaveBeenCalledWith(ID, 'TAP-1', 'owner@example.com');
  });
  it('PATCH can correct an existing reference, reports a concurrent edit as 409, and rejects stray fields', async () => {
    svc.setLeadBookingReference.mockResolvedValue({ ok: true, value: { id: ID, bookingReference: 'TAP-2' } });
    expect((await one.PATCH(req('PATCH', { action: 'set_booking_reference', bookingReference: 'TAP-2' }), ctx)).status).toBe(200);
    svc.setLeadBookingReference.mockResolvedValue({ ok: false, error: 'The booking reference was changed by someone else. Reload the lead and try again.', status: 409 });
    expect((await one.PATCH(req('PATCH', { action: 'set_booking_reference', bookingReference: 'TAP-2' }), ctx)).status).toBe(409);
    svc.setLeadBookingReference.mockClear();
    expect((await one.PATCH(req('PATCH', { action: 'set_booking_reference', bookingReference: 'TAP-2', status: 'WON' }), ctx)).status).toBe(400);
    expect(svc.setLeadBookingReference).not.toHaveBeenCalled();
  });
  it('requires an admin session for the new action', async () => {
    session.getSession.mockResolvedValue(null);
    expect((await one.PATCH(req('PATCH', { action: 'set_booking_reference', bookingReference: 'TAP-1' }), ctx)).status).toBe(401);
    expect(svc.setLeadBookingReference).not.toHaveBeenCalled();
  });
});
