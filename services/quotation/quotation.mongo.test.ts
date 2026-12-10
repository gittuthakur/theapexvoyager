import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { makeData } from '@/lib/quotation/fixtures';

/**
 * REAL-MongoDB integration suite. Skipped unless QUOTATION_MONGO_TEST_URI is set.
 * Safety gate: the URI must be a loopback host and the database name must start with `apex_quotation_test_`,
 * so it can never run against a real/production cluster. The disposable database is dropped at the end.
 */
const uri = process.env.QUOTATION_MONGO_TEST_URI;
const safe = (() => { try { const u = new URL(uri ?? ''); return ['127.0.0.1', 'localhost'].includes(u.hostname) && u.pathname.startsWith('/apex_quotation_test_'); } catch { return false; } })();
if (uri && !safe) throw new Error('QUOTATION_MONGO_TEST_URI must be a loopback URI with a database named apex_quotation_test_*');

vi.mock('@/lib/mongodb', () => ({ connectDB: async () => undefined }));
const d = uri && safe ? describe : describe.skip;

d('quotation service against a real MongoDB', () => {
  let svc: typeof import('./quotation.service'); let Q: any, C: any, L: any, B: any;
  const raw = () => JSON.parse(JSON.stringify(makeData()));
  let n = 0; const key = () => `mongo-test-key-${Date.now()}-${++n}`.padEnd(24, 'x');
  beforeAll(async () => {
    await mongoose.connect(uri!);
    svc = await import('./quotation.service');
    Q = (await import('@/models/Quotation')).Quotation; C = (await import('@/models/QuotationCounter')).QuotationCounter; L = (await import('@/models/Lead')).Lead; B = (await import('@/models/BookingRequest')).BookingRequest;
    await Promise.all([Q.init(), C.init(), L.init(), B.init()]);
  });
  afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  it('creates the collections with the unique indexes', async () => {
    const idx = await Q.collection.indexes();
    expect(idx.find((i: any) => i.name === 'quotationNumber_1_revision_1')?.unique).toBe(true);
    expect(idx.find((i: any) => i.name === 'idempotencyKey_1')?.unique).toBe(true);
  });

  it('concurrent creation yields unique sequential references and an exact counter', async () => {
    const results = await Promise.all(Array.from({ length: 25 }, () => svc.createQuotation({ data: raw(), idempotencyKey: key(), actor: 'mongo-test' })));
    const numbers = results.map(r => (r.ok ? r.value.quotation.quotationNumber : 'FAIL'));
    expect(new Set(numbers).size).toBe(25);
    expect(numbers).not.toContain('FAIL');
    const year = new Date().getUTCFullYear();
    expect((await C.findById(`QT-${year}`).lean()).seq).toBe(25);
    expect(await Q.countDocuments({})).toBe(25);
  });

  it('the same idempotency key creates exactly one document even when raced', async () => {
    const k = key(); const before = await Q.countDocuments({});
    const rs = await Promise.all(Array.from({ length: 10 }, () => svc.createQuotation({ data: raw(), idempotencyKey: k, actor: 'mongo-test' })));
    expect(rs.every(r => r.ok)).toBe(true);
    expect(new Set(rs.map(r => (r.ok ? r.value.quotation.id : ''))).size).toBe(1);
    expect(await Q.countDocuments({})).toBe(before + 1);
    await expect(Q.create({ quotationNumber: 'QT-X-1', revision: 1, idempotencyKey: k, data: {}, createdBy: 'mongo-test' })).rejects.toMatchObject({ code: 11000 });
  });

  it('rejects a duplicate {quotationNumber, revision} at the database', async () => {
    const c = await svc.createQuotation({ data: raw(), idempotencyKey: key(), actor: 'mongo-test' }); if (!c.ok) throw new Error();
    await expect(Q.create({ quotationNumber: c.value.quotation.quotationNumber, revision: 1, data: {}, createdBy: 'mongo-test' })).rejects.toMatchObject({ code: 11000 });
  });

  it('concurrent draft saves on one version: exactly one wins, the rest get 409; stale is rejected', async () => {
    const c = await svc.createQuotation({ data: raw(), idempotencyKey: key(), actor: 'mongo-test' }); if (!c.ok) throw new Error();
    const id = c.value.quotation.id;
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => { const e = raw(); e.customer.name = `Writer ${i}`; return svc.saveDraft(id, 1, e); }));
    expect(rs.filter(r => r.ok)).toHaveLength(1);
    expect(rs.filter(r => !r.ok).every(r => !r.ok && r.status === 409)).toBe(true);
    const doc = await Q.findById(id).lean(); expect(doc.recordVersion).toBe(2);
    const stale = await svc.saveDraft(id, 1, raw()); expect(!stale.ok && stale.status).toBe(409);
  });

  it('revisions preserve the original; a racing double revise creates one; lead activity is recorded', async () => {
    const lead = await L.create({ name: 'Mongo Lead', phone: '9000000099', captureKind: 'MANUAL', leadType: 'GENERAL', source: 'meta', utmCampaign: 'mongo-camp', status: 'QUOTE_SENT', events: [] });
    const c = await svc.createQuotation({ data: raw(), leadId: String(lead._id), idempotencyKey: key(), actor: 'mongo-test' }); if (!c.ok) throw new Error();
    const id = c.value.quotation.id;
    for (const s of ['ready_for_review', 'shared']) { const t = await svc.transitionStatus(id, s, 'mongo-test'); if (!t.ok) throw new Error(t.error + t.details); }
    const before = await Q.findById(id).lean();
    const [a, b] = await Promise.all([svc.reviseQuotation(id, 'mongo-test', key()), svc.reviseQuotation(id, 'mongo-test', key())]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const revs = await Q.find({ quotationNumber: before.quotationNumber }).sort({ revision: 1 }).lean();
    expect(revs.map((r: any) => r.revision)).toEqual([1, 2]);
    expect(revs[0].pricing).toEqual(before.pricing); expect(revs[0].data).toEqual(before.data); expect(revs[0].supersededByRevision).toBe(2);
    const fresh = await L.findById(lead._id).lean();
    expect(fresh.events.length).toBeGreaterThanOrEqual(3);
    expect(fresh.events.every((e: any) => e.type === 'NOTE')).toBe(true);
    expect(fresh.status).toBe('QUOTE_SENT'); expect(fresh.name).toBe('Mongo Lead');
  });

  it('concurrent conversion creates exactly one BookingRequest with lead attribution', async () => {
    const lead = await L.create({ name: 'Conv Lead', captureKind: 'MANUAL', leadType: 'GENERAL', source: 'meta', utmCampaign: 'conv-camp', events: [] });
    const c = await svc.createQuotation({ data: raw(), leadId: String(lead._id), idempotencyKey: key(), actor: 'mongo-test' }); if (!c.ok) throw new Error();
    const id = c.value.quotation.id;
    for (const s of ['ready_for_review', 'shared', 'accepted']) { const t = await svc.transitionStatus(id, s, 'mongo-test'); if (!t.ok) throw new Error(t.error); }
    const before = await B.countDocuments({});
    const rs = await Promise.all(Array.from({ length: 6 }, () => svc.convertToBooking(id, 'mongo-test')));
    expect(rs.filter(r => r.ok)).toHaveLength(1);
    expect(await B.countDocuments({})).toBe(before + 1);
    const q = await Q.findById(id).lean(); const bk = await B.findOne({ referenceId: q.booking.reference }).lean();
    expect(q.status).toBe('converted'); expect(bk.details.leadAttribution).toMatchObject({ source: 'meta', utmCampaign: 'conv-camp' }); expect(bk.details.leadId).toBe(String(lead._id));
  });
});
