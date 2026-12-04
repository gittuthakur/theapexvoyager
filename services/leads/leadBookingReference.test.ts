import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  findOne: vi.fn(), create: vi.fn(), updateOne: vi.fn(), findById: vi.fn(), findByIdAndUpdate: vi.fn(), findOneAndUpdate: vi.fn(),
  find: vi.fn(), aggregate: vi.fn(), countDocuments: vi.fn()
}));
vi.mock('@/lib/mongodb', () => ({ connectDB: vi.fn() }));
vi.mock('@/models/Lead', () => ({ Lead: m }));
const svc = await import('./lead.service');

const ID = 'a'.repeat(24);
const base = { _id: ID, name: 'n', captureKind: 'MANUAL', leadType: 'GENERAL', priority: 'NORMAL', status: 'NEW', source: 'manual', events: [], createdAt: new Date(), updatedAt: new Date() };
beforeEach(() => Object.values(m).forEach(fn => fn.mockReset()));

describe('booking reference on the lead service', () => {
  it('the manual create path stores the reference exactly as validated and never invents one', async () => {
    m.findOne.mockImplementation(() => ({ then: (r: (v: unknown) => unknown) => r(null), sort: () => Promise.resolve(null) }));
    m.create.mockImplementation(async (doc: object) => ({ _id: 'new1', ...doc }));
    await svc.createLead({ name: 'Asha', phone: '9876543210', leadType: 'JOURNEY', captureKind: 'MANUAL', bookingReference: 'TAP-1' }, 'owner@example.com');
    expect(m.create.mock.calls[0][0].bookingReference).toBe('TAP-1');
    m.create.mockClear();
    await svc.createLead({ name: 'Ben', phone: '9876543211', leadType: 'JOURNEY', captureKind: 'MANUAL' }, 'owner@example.com');
    expect(m.create.mock.calls[0][0].bookingReference).toBeUndefined();
  });
  it('serializes the stored reference, preferring it to a derived one, and leaves it absent when there is none', () => {
    expect(svc.serializeLead({ ...base, bookingReference: 'STAFF-1' } as never).bookingReference).toBe('STAFF-1');
    expect(svc.serializeLead({ ...base, bookingReference: 'STAFF-1', legacyRef: { model: 'BookingRequest', id: 'TAP-9' } } as never).bookingReference).toBe('STAFF-1');
    expect(svc.serializeLead({ ...base, legacyRef: { model: 'BookingRequest', id: 'TAP-9' } } as never).bookingReference).toBe('TAP-9');
    expect('bookingReference' in svc.serializeLead(base as never)).toBe(false);
    expect('bookingReference' in svc.serializeLead({ ...base, bookingReference: '' } as never)).toBe(false);
  });
  it('search matches the stored reference (case-insensitive, regex-escaped) next to name, email, destination and package', () => {
    const or = (svc.buildLeadQuery({ q: 'staff-1' }).query.$and as { $or: Record<string, unknown>[] }[])[0].$or;
    const clause = or.find(c => 'bookingReference' in c)!;
    expect((clause.bookingReference as RegExp).test('STAFF-1')).toBe(true);
    expect((clause.bookingReference as RegExp).test('STAFF-2')).toBe(false);
    expect(or.some(c => 'name' in c) && or.some(c => 'email' in c) && or.some(c => 'destination' in c) && or.some(c => 'journeySlug' in c)).toBe(true);
    const dot = (svc.buildLeadQuery({ q: 'S.AFF' }).query.$and as { $or: Record<string, unknown>[] }[])[0].$or.find(c => 'bookingReference' in c)!;
    expect((dot.bookingReference as RegExp).test('STAFF-1')).toBe(false);
  });
  it('records a first reference only where none is stored, with an audit event', async () => {
    m.findById.mockResolvedValue({ ...base });
    m.findOneAndUpdate.mockResolvedValue({ ...base, bookingReference: 'TAP-1' });
    const out = await svc.setLeadBookingReference(ID, '  TAP-1 ', 'owner@example.com');
    expect(out.ok && out.value.bookingReference).toBe('TAP-1');
    const [filter, update] = m.findOneAndUpdate.mock.calls[0];
    expect(JSON.stringify(filter)).toContain('"bookingReference":{"$exists":false}');
    expect(update.$set).toEqual({ bookingReference: 'TAP-1' });
    const audit = update.$push.events.$each[0];
    expect(audit).toMatchObject({ type: 'BOOKING_REFERENCE_SET', actor: 'owner@example.com', to: 'TAP-1' });
    expect(audit.from).toBeUndefined();
  });
  it('corrects an existing reference with a compare-and-set on the previous value and an audit event holding previous and new', async () => {
    m.findById.mockResolvedValue({ ...base, bookingReference: 'TAP-1' });
    m.findOneAndUpdate.mockResolvedValue({ ...base, bookingReference: 'TAP-2' });
    const out = await svc.setLeadBookingReference(ID, 'TAP-2', 'owner@example.com');
    expect(out.ok && out.value.bookingReference).toBe('TAP-2');
    const [filter, update] = m.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: ID, bookingReference: 'TAP-1' });
    expect(update.$set).toEqual({ bookingReference: 'TAP-2' });
    expect(update.$push.events.$each).toHaveLength(1);
    expect(update.$push.events.$each[0]).toMatchObject({ type: 'BOOKING_REFERENCE_CHANGED', actor: 'owner@example.com', from: 'TAP-1', to: 'TAP-2' });
  });
  it('corrects a reference mirrored from a booking request without touching legacyRef; the audit holds the derived previous value', async () => {
    m.findById.mockResolvedValue({ ...base, legacyRef: { model: 'BookingRequest', id: 'TAP-9' } });
    m.findOneAndUpdate.mockResolvedValue({ ...base, legacyRef: { model: 'BookingRequest', id: 'TAP-9' }, bookingReference: 'TAP-10' });
    const out = await svc.setLeadBookingReference(ID, 'TAP-10', 'owner@example.com');
    expect(out.ok && out.value.bookingReference).toBe('TAP-10');
    const [, update] = m.findOneAndUpdate.mock.calls[0];
    expect(Object.keys(update.$set)).toEqual(['bookingReference']); // legacyRef is never written
    expect(update.$push.events.$each[0]).toMatchObject({ type: 'BOOKING_REFERENCE_CHANGED', from: 'TAP-9', to: 'TAP-10' });
    expect(svc.serializeLead({ ...base, legacyRef: { model: 'BookingRequest', id: 'TAP-9' }, bookingReference: 'TAP-10' } as never).bookingReference).toBe('TAP-10');
  });
  it('re-sending the current value is a no-op: nothing is written and no audit event is added', async () => {
    m.findById.mockResolvedValue({ ...base, bookingReference: 'TAP-1' });
    expect(await svc.setLeadBookingReference(ID, ' TAP-1 ')).toMatchObject({ ok: true });
    m.findById.mockResolvedValue({ ...base, legacyRef: { model: 'BookingRequest', id: 'TAP-9' } });
    expect(await svc.setLeadBookingReference(ID, 'TAP-9')).toMatchObject({ ok: true });
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
    expect(m.findByIdAndUpdate).not.toHaveBeenCalled();
  });
  it('cannot clear a reference', async () => {
    m.findById.mockResolvedValue({ ...base, bookingReference: 'TAP-1' });
    for (const empty of ['', '   ', null, undefined]) expect(await svc.setLeadBookingReference(ID, empty)).toMatchObject({ ok: false, status: 400 });
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('loses a race safely: when the compare-and-set matches nothing it reports 409 and the other editor\'s value stands', async () => {
    m.findById.mockResolvedValue({ ...base, bookingReference: 'TAP-1' });
    m.findOneAndUpdate.mockResolvedValue(null);
    expect(await svc.setLeadBookingReference(ID, 'TAP-2')).toMatchObject({ ok: false, status: 409 });
  });
  it('rejects invalid, empty and unknown-lead input without touching the database', async () => {
    expect(await svc.setLeadBookingReference(ID, '<b>')).toMatchObject({ ok: false, status: 400 });
    expect(await svc.setLeadBookingReference(ID, '   ')).toMatchObject({ ok: false, status: 400 });
    expect(await svc.setLeadBookingReference(ID, 123)).toMatchObject({ ok: false, status: 400 });
    m.findById.mockResolvedValue(null);
    expect(await svc.setLeadBookingReference(ID, 'TAP-1')).toMatchObject({ ok: false, status: 404 });
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('public forms and Meta ingestion cannot set or overwrite the booking reference', () => {
  it('captureLead (the public/Meta entry point) never persists a submitted bookingReference', async () => {
    m.findOne.mockImplementation(() => ({ then: (r: (v: unknown) => unknown) => r(null), sort: () => Promise.resolve(null) }));
    m.create.mockImplementation(async (doc: object) => ({ _id: 'new1', ...doc }));
    await svc.captureLead({ name: 'Asha', phone: '9876543210', leadType: 'JOURNEY', bookingReference: 'FORGED-1' });
    expect(m.create.mock.calls[0][0].bookingReference).toBeUndefined();
    m.create.mockClear();
    await svc.captureLead({ name: 'Asha', phone: '9876543210', leadType: 'JOURNEY', captureKind: 'META_LEAD_AD', bookingReference: 'FORGED-2', meta: { leadId: '555000111222331' } }, 'meta', { allowMeta: true });
    expect(m.create.mock.calls[0][0].bookingReference).toBeUndefined();
  });
  it('only the two admin-guarded internal lead routes may reach the write path', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (name === 'node_modules' || name === '.next') continue;
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) && /allowBookingReference|setLeadBookingReference/.test(readFileSync(p, 'utf8'))) hits.push(p.split(String.fromCharCode(92)).join('/'));
      }
    };
    for (const dir of ['app', 'lib', 'services', 'components']) walk(dir);
    expect(hits.sort()).toEqual(['app/api/internal/leads/[id]/route.ts', 'app/api/internal/leads/route.ts', 'lib/leads.ts', 'services/leads/lead.service.ts']);
    for (const route of ['app/api/internal/leads/route.ts', 'app/api/internal/leads/[id]/route.ts']) expect(readFileSync(route, 'utf8')).toContain('requireAdmin');
  });
});
