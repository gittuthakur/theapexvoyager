import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeData } from '@/lib/quotation/fixtures';

// ---- minimal in-memory fakes for the four models the service touches -------------------------------
type Doc = Record<string, any>;
const store = vi.hoisted(() => ({ quotations: [] as Doc[], counters: {} as Record<string, number>, leads: [] as Doc[], bookings: [] as Doc[], seq: 0, failBookingCreate: false }));
const oid = () => (++store.seq).toString(16).padStart(24, '0');
const matches = (doc: Doc, filter: Doc): boolean => Object.entries(filter).every(([k, v]) => {
  const actual = doc[k];
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('$exists' in v) return (actual !== undefined && actual !== null) === v.$exists;
    if ('$in' in v) return v.$in.includes(actual);
    if ('$type' in v) return typeof actual === 'string';
  }
  return String(actual) === String(v);
});
const apply = (doc: Doc, update: Doc) => {
  Object.assign(doc, update.$set ?? {});
  for (const [k, n] of Object.entries(update.$inc ?? {})) doc[k] = (doc[k] ?? 0) + (n as number);
  for (const [k, v] of Object.entries(update.$push ?? {})) (doc[k] ??= []).push(v);
};
const query = (rows: Doc[]) => { let result = [...rows]; const q = { sort: (s: Doc) => { const [[k, d]] = Object.entries(s); result.sort((a, b) => (a[k] > b[k] ? 1 : -1) * (d as number)); return q; }, limit: (n: number) => { result = result.slice(0, n); return q; }, lean: async () => result.map(r => structuredClone(r)), then: undefined as unknown }; return q; };
const one = (doc: Doc | undefined) => ({ lean: async () => (doc ? structuredClone(doc) : null) });

vi.mock('@/lib/mongodb', () => ({ connectDB: async () => undefined }));
vi.mock('@/lib/ensureIndexes', () => ({ ensureModelIndexes: async () => undefined })); // the real gate is covered by lib/ensureIndexes*.test.ts
vi.mock('@/models/QuotationCounter', () => ({ QuotationCounter: { findOneAndUpdate: (f: Doc) => ({ lean: async () => ({ seq: (store.counters[f._id] = (store.counters[f._id] ?? 0) + 1) }) }) } }));
vi.mock('@/models/Quotation', () => ({
  Quotation: {
    findOne: (f: Doc) => one(store.quotations.find(d => matches(d, f))),
    findById: (id: string) => one(store.quotations.find(d => d._id === id)),
    find: (f: Doc) => query(store.quotations.filter(d => matches(d, f))),
    create: async (doc: Doc) => {
      if (store.quotations.some(d => d.quotationNumber === doc.quotationNumber && d.revision === doc.revision) || (doc.idempotencyKey && store.quotations.some(d => d.idempotencyKey === doc.idempotencyKey))) throw Object.assign(new Error('dup'), { code: 11000 });
      const created = { _id: oid(), createdAt: new Date(), updatedAt: new Date(), ...structuredClone(doc) }; store.quotations.push(created); return { toObject: () => structuredClone(created) };
    },
    findOneAndUpdate: (f: Doc, update: Doc, opts: Doc = {}) => { const doc = store.quotations.find(d => matches(d, f)); const before = doc ? structuredClone(doc) : null; if (doc) apply(doc, update); return one(opts.new === false ? before ?? undefined : doc); },
    updateOne: async (f: Doc, update: Doc) => { const doc = store.quotations.find(d => matches(d, f)); if (doc) apply(doc, update); }
  }
}));
vi.mock('@/models/Lead', () => ({ Lead: { findById: (id: string) => one(store.leads.find(d => d._id === id)), exists: async (f: Doc) => store.leads.some(d => d._id === f._id), updateOne: async (f: Doc, u: Doc) => { const d = store.leads.find(x => x._id === f._id); if (d) apply(d, u); } } }));
vi.mock('@/models/BookingRequest', () => ({ BookingRequest: { exists: async () => false, findOne: (f: Doc) => one(store.bookings.find(b => b.details?.convertedFromQuotation?.quotationNumber === f['details.convertedFromQuotation.quotationNumber'] && b.details?.convertedFromQuotation?.revision === f['details.convertedFromQuotation.revision'])), create: async (doc: Doc) => { if (store.failBookingCreate) throw new Error('db down'); const created = { _id: oid(), ...doc }; store.bookings.push(created); return created; } } }));

const svc = await import('./quotation.service');
const KEY = (n: number) => `key-${String(n).padStart(16, '0')}`;
const raw = () => JSON.parse(JSON.stringify(makeData()));
const LEAD_ID = 'a'.repeat(24);
beforeEach(() => { Object.assign(store, { quotations: [], counters: {}, leads: [{ _id: LEAD_ID, name: 'Lead Person', phone: '9000000001', email: 'lead@example.com', destination: 'Spiti', travelStartDate: new Date('2030-06-10'), travelEndDate: new Date('2030-06-14'), adults: 3, children: 1, rooms: 2, source: 'meta', utmCampaign: 'summer', status: 'QUOTE_SENT', events: [] }], bookings: [], seq: 0, failBookingCreate: false }); });

async function ready(n = 1) {
  const created = await svc.createQuotation({ data: raw(), idempotencyKey: KEY(n), actor: 'owner@x' });
  if (!created.ok) throw new Error(created.error);
  const id = created.value.quotation.id;
  const moved = await svc.transitionStatus(id, 'ready_for_review', 'owner@x');
  if (!moved.ok) throw new Error(moved.error + (moved.details ?? []).join());
  return id;
}

describe('quotation creation and references', () => {
  it('allocates unique, sequential references', async () => {
    const a = await svc.createQuotation({ data: raw(), idempotencyKey: KEY(1), actor: 'o' });
    const b = await svc.createQuotation({ data: raw(), idempotencyKey: KEY(2), actor: 'o' });
    if (!a.ok || !b.ok) throw new Error('create failed');
    const year = new Date().getUTCFullYear();
    expect(a.value.quotation.quotationNumber).toBe(`QT-${year}-000001`);
    expect(b.value.quotation.quotationNumber).toBe(`QT-${year}-000002`);
  });
  it('is idempotent: the same Idempotency-Key never creates a second quotation', async () => {
    const a = await svc.createQuotation({ data: raw(), idempotencyKey: KEY(1), actor: 'o' });
    const b = await svc.createQuotation({ data: raw(), idempotencyKey: KEY(1), actor: 'o' });
    expect(a.ok && b.ok && a.value.quotation.id === b.value.quotation.id && b.value.replay).toBe(true);
    expect(store.quotations).toHaveLength(1);
    expect(store.counters[`QT-${new Date().getUTCFullYear()}`]).toBe(1);
  });
  it('requires a valid idempotency key and valid data', async () => {
    expect((await svc.createQuotation({ data: raw(), idempotencyKey: 'short', actor: 'o' })).ok).toBe(false);
    const bad = raw(); bad.hotels[0].supplierRatePerRoomNight = -1;
    const r = await svc.createQuotation({ data: bad, idempotencyKey: KEY(3), actor: 'o' });
    expect(!r.ok && r.status).toBe(422);
    expect(store.quotations).toHaveLength(0);
  });
  it('recomputes pricing server-side and ignores client-supplied totals', async () => {
    const data = raw(); data.pricing = { customerTotal: 1 }; data.customerTotal = 1;
    const r = await svc.createQuotation({ data, idempotencyKey: KEY(4), actor: 'o' });
    expect(r.ok && r.value.quotation.pricing?.customerTotal).toBe(54950);
  });
  it('stores incomplete pricing as null with errors instead of inventing numbers', async () => {
    const data = raw(); data.pricingConfig.taxMode = 'excluded'; // no tax rules
    const r = await svc.createQuotation({ data, idempotencyKey: KEY(5), actor: 'o' });
    expect(r.ok && r.value.quotation.pricing).toBeNull();
    expect(r.ok && r.value.quotation.pricingErrors.join()).toMatch(/tax rule/i);
  });
});

describe('CRM lead linking', () => {
  it('links to an existing lead, writes only a lead activity note, and never creates or alters lead data', async () => {
    const before = structuredClone({ ...store.leads[0], events: undefined });
    const r = await svc.createQuotation({ data: raw(), leadId: LEAD_ID, idempotencyKey: KEY(1), actor: 'owner@x' });
    expect(r.ok && r.value.quotation.leadId).toBe(LEAD_ID);
    expect(store.leads).toHaveLength(1);
    expect({ ...store.leads[0], events: undefined }).toEqual(before);
    expect(store.leads[0].events[0]).toMatchObject({ type: 'NOTE', actor: 'owner@x' });
  });
  it('rejects an unknown or malformed lead; manual quotations need no lead', async () => {
    expect((await svc.createQuotation({ data: raw(), leadId: 'b'.repeat(24), idempotencyKey: KEY(1), actor: 'o' })).ok).toBe(false);
    expect((await svc.createQuotation({ data: raw(), leadId: 'nope', idempotencyKey: KEY(2), actor: 'o' })).ok).toBe(false);
    const manual = await svc.createQuotation({ data: raw(), idempotencyKey: KEY(3), actor: 'o' });
    expect(manual.ok && manual.value.quotation.leadId).toBeUndefined();
  });
  it('prefill maps lead fields without writing anything', async () => {
    const p = await svc.prefillFromLead(LEAD_ID);
    if (!p.ok) throw new Error(p.error);
    const d = p.value.data as any;
    expect(d.customer).toMatchObject({ name: 'Lead Person', phone: '9000000001', email: 'lead@example.com' });
    expect(d.trip).toMatchObject({ adults: 3, children: 1, rooms: 2, finalDestination: 'Spiti', startDate: '2030-06-10', endDate: '2030-06-14' });
    expect(d.stops).toEqual([{ name: 'Spiti', arrivalDate: '2030-06-10', departureDate: '2030-06-14' }]);
    expect(store.quotations).toHaveLength(0);
    expect(store.leads[0].events).toHaveLength(0);
  });
  it('recovers missing structured traveller fields from the explicitly labelled legacy requirements line', async () => {
    store.leads[0].adults = undefined;
    store.leads[0].children = undefined;
    store.leads[0].rooms = undefined;
    store.leads[0].message = 'Re: Smart Choice — Himachal Pradesh, Manali Travellers: 2 Adults · 1 Child · 1 Room';
    const p = await svc.prefillFromLead(LEAD_ID);
    if (!p.ok) throw new Error(p.error);
    const d = p.value.data as any;
    expect(d.trip).toMatchObject({ adults: 2, children: 1, rooms: 1 });
    expect(store.quotations).toHaveLength(0);
    expect(store.leads[0].events).toHaveLength(0);
  });
  it('keeps structured traveller counts authoritative when the free-text line conflicts', async () => {
    store.leads[0].message = 'Travellers: 9 Adults · 8 Children · 7 Rooms';
    const p = await svc.prefillFromLead(LEAD_ID);
    if (!p.ok) throw new Error(p.error);
    const d = p.value.data as any;
    expect(d.trip).toMatchObject({ adults: 3, children: 1, rooms: 2 });
  });
  it('lists quotations per lead without cost or profit fields', async () => {
    await svc.createQuotation({ data: raw(), leadId: LEAD_ID, idempotencyKey: KEY(1), actor: 'o' });
    await svc.createQuotation({ data: raw(), idempotencyKey: KEY(2), actor: 'o' });
    const list = await svc.listQuotations({ leadId: LEAD_ID });
    expect(list.ok && list.value).toHaveLength(1);
    expect(JSON.stringify(list)).not.toMatch(/supplier|margin|profit|grossProfit|totalSupplierCost/i);
  });
});

describe('drafts and optimistic locking', () => {
  it('saves a draft, bumps the version, and rejects a stale write without overwriting', async () => {
    const c = await svc.createQuotation({ data: raw(), idempotencyKey: KEY(1), actor: 'o' }); if (!c.ok) throw new Error();
    const id = c.value.quotation.id; const edit = raw(); edit.customer.name = 'Edited';
    const saved = await svc.saveDraft(id, 1, edit);
    expect(saved.ok && saved.value.recordVersion).toBe(2);
    const stale = raw(); stale.customer.name = 'Stale';
    const r = await svc.saveDraft(id, 1, stale);
    expect(!r.ok && r.status).toBe(409);
    expect(store.quotations[0].data.customer.name).toBe('Edited');
  });
});

describe('status workflow', () => {
  it('walks draft -> ready -> shared -> accepted, with history', async () => {
    const id = await ready();
    expect((await svc.transitionStatus(id, 'shared', 'o')).ok).toBe(true);
    expect((await svc.transitionStatus(id, 'accepted', 'o')).ok).toBe(true);
    expect(store.quotations[0].statusHistory.map((h: Doc) => h.status)).toEqual(['draft', 'ready_for_review', 'shared', 'accepted']);
  });
  it('rejects illegal jumps, unknown statuses, and "converted" via the status endpoint', async () => {
    const c = await svc.createQuotation({ data: raw(), idempotencyKey: KEY(1), actor: 'o' }); if (!c.ok) throw new Error();
    const id = c.value.quotation.id;
    for (const to of ['shared', 'accepted', 'converted', 'bogus']) expect((await svc.transitionStatus(id, to, 'o')).ok).toBe(false);
  });
  it('blocks ready/shared when the quotation is not ready (below cost, no validity)', async () => {
    const data = raw(); data.customerContent.validUntil = '';
    const c = await svc.createQuotation({ data, idempotencyKey: KEY(1), actor: 'o' }); if (!c.ok) throw new Error();
    const r = await svc.transitionStatus(c.value.quotation.id, 'ready_for_review', 'o');
    expect(!r.ok && r.status).toBe(422);
  });
  it('blocks release when explicit linked-enquiry traveller counts disagree with the quotation', async () => {
    store.leads[0].adults = undefined;
    store.leads[0].children = undefined;
    store.leads[0].rooms = undefined;
    store.leads[0].message = 'Re: Smart Choice — Himachal Pradesh, Manali Travellers: 2 Adults · 1 Child · 1 Room';

    const data = raw();
    data.trip.adults = 1;
    data.trip.children = 0;
    data.trip.rooms = 1;
    const created = await svc.createQuotation({ data, leadId: LEAD_ID, idempotencyKey: KEY(21), actor: 'o' });
    if (!created.ok) throw new Error(created.error);

    const moved = await svc.transitionStatus(created.value.quotation.id, 'ready_for_review', 'o');
    expect(!moved.ok && moved.status).toBe(422);
    expect(!moved.ok && moved.details?.join(' ')).toContain('enquiry 2 adults, quotation 1 adult');
    expect(!moved.ok && moved.details?.join(' ')).toContain('enquiry 1 child, quotation 0 children');
    expect(store.quotations[0].status).toBe('draft');
  });
  it('allows release when the quotation agrees with the explicit linked-enquiry traveller counts', async () => {
    store.leads[0].adults = undefined;
    store.leads[0].children = undefined;
    store.leads[0].rooms = undefined;
    store.leads[0].message = 'Re: Smart Choice — Himachal Pradesh, Manali Travellers: 2 Adults · 1 Child · 1 Room';

    const data = raw();
    data.trip.adults = 2;
    data.trip.children = 1;
    data.trip.rooms = 1;
    const created = await svc.createQuotation({ data, leadId: LEAD_ID, idempotencyKey: KEY(22), actor: 'o' });
    if (!created.ok) throw new Error(created.error);

    const moved = await svc.transitionStatus(created.value.quotation.id, 'ready_for_review', 'o');
    expect(moved.ok && moved.value.status).toBe('ready_for_review');
  });
  it('derives expiry from the validity date and refuses to accept an expired quotation', async () => {
    const id = await ready(); await svc.transitionStatus(id, 'shared', 'o');
    store.quotations[0].data.customerContent.validUntil = '2020-01-01';
    const r = await svc.transitionStatus(id, 'accepted', 'o');
    expect(!r.ok && r.error).toMatch(/expired/);
    expect((await svc.getQuotation(id)).ok && (await svc.getQuotation(id) as any).value.effectiveStatus).toBe('expired');
  });
  it('a shared quotation cannot be edited in place', async () => {
    const id = await ready(); await svc.transitionStatus(id, 'shared', 'o');
    const r = await svc.saveDraft(id, store.quotations[0].recordVersion, raw());
    expect(!r.ok && r.status).toBe(409);
  });
});

describe('revisions', () => {
  it('creates revision 2 as a new draft and preserves revision 1 and its pricing untouched', async () => {
    const id = await ready(); await svc.transitionStatus(id, 'shared', 'o');
    const original = structuredClone(store.quotations[0].pricing); const originalData = structuredClone(store.quotations[0].data);
    const r = await svc.reviseQuotation(id, 'o', KEY(9));
    if (!r.ok) throw new Error(r.error);
    expect(r.value.quotation).toMatchObject({ revision: 2, status: 'draft', quotationNumber: store.quotations[0].quotationNumber });
    expect(store.quotations).toHaveLength(2);
    expect(store.quotations[0].pricing).toEqual(original);
    expect(store.quotations[0].data).toEqual(originalData);
    expect(store.quotations[0].status).toBe('shared');
    expect(store.quotations[0].supersededByRevision).toBe(2);
    expect(r.value.quotation.data.customerContent.validUntil).toBe(''); // fresh validity required
  });
  it('editing the revision never touches the original; history lists both', async () => {
    const id = await ready(); await svc.transitionStatus(id, 'shared', 'o');
    const r = await svc.reviseQuotation(id, 'o', KEY(9)); if (!r.ok) throw new Error();
    const edit = raw(); edit.hotels[0].supplierRatePerRoomNight = 9999;
    await svc.saveDraft(r.value.quotation.id, 1, edit);
    expect(store.quotations[0].data.hotels[0].supplierRatePerRoomNight).toBe(5000);
    const hist = await svc.listRevisions(id);
    expect(hist.ok && hist.value.map(h => h.revision)).toEqual([1, 2]);
  });
  it('is idempotent and refuses to revise a draft, a converted quotation, or an already-superseded revision', async () => {
    const id = await ready(); await svc.transitionStatus(id, 'shared', 'o');
    const a = await svc.reviseQuotation(id, 'o', KEY(9)); const b = await svc.reviseQuotation(id, 'o', KEY(9));
    expect(a.ok && b.ok && a.value.quotation.id === b.value.quotation.id && b.value.replay).toBe(true);
    expect(store.quotations).toHaveLength(2);
    const again = await svc.reviseQuotation(id, 'o', KEY(10));
    expect(!again.ok && again.status).toBe(409);
    expect(store.quotations).toHaveLength(2);
    const draftRevision = a.ok ? a.value.quotation.id : '';
    expect((await svc.reviseQuotation(draftRevision, 'o', KEY(11))).ok).toBe(false);
  });
  it('revision numbers stay unique under a racing double revise', async () => {
    const id = await ready(); await svc.transitionStatus(id, 'shared', 'o');
    const [x, y] = await Promise.all([svc.reviseQuotation(id, 'o', KEY(20)), svc.reviseQuotation(id, 'o', KEY(21))]);
    expect([x.ok, y.ok].filter(Boolean).length).toBe(1);
    expect(new Set(store.quotations.map(q => q.revision)).size).toBe(store.quotations.length);
  });
});

describe('sharing', () => {
  it('moves ready -> shared on a WhatsApp/email share record, downloads do not change status', async () => {
    const id = await ready();
    await svc.recordShare(id, 'download', 'o');
    expect(store.quotations[0].status).toBe('ready_for_review');
    const r = await svc.recordShare(id, 'whatsapp', 'o');
    expect(r.ok && r.value.status).toBe('shared');
    expect(store.quotations[0].sharing.map((s: Doc) => s.channel)).toEqual(['download', 'whatsapp']);
  });
  it('refuses to share a draft; the customer view requires valid pricing', async () => {
    const c = await svc.createQuotation({ data: raw(), idempotencyKey: KEY(1), actor: 'o' }); if (!c.ok) throw new Error();
    expect((await svc.recordShare(c.value.quotation.id, 'email', 'o')).ok).toBe(false);
    const bad = raw(); bad.pricingConfig.taxMode = 'excluded';
    const d = await svc.createQuotation({ data: bad, idempotencyKey: KEY(2), actor: 'o' }); if (!d.ok) throw new Error();
    expect((await svc.getCustomerViewFor(d.value.quotation.id)).ok).toBe(false);
  });
  it('customer view exposes no internal data', async () => {
    const id = await ready(); const v = await svc.getCustomerViewFor(id);
    expect(JSON.stringify(v)).not.toMatch(/supplier|margin|profit|INTERNAL-NOTE-SENTINEL|SHOULD-NOT-APPEAR/i);
  });
});

describe('conversion to booking', () => {
  async function accepted() { const id = await ready(); await svc.transitionStatus(id, 'shared', 'o'); await svc.transitionStatus(id, 'accepted', 'o'); return id; }
  it('creates exactly one booking with lead attribution and preserves the booking reference', async () => {
    const data = raw();
    data.trip.adults = 3; data.trip.children = 1; data.trip.rooms = 2; // match the linked lead's recorded group
    const created = await svc.createQuotation({ data, leadId: LEAD_ID, idempotencyKey: KEY(1), actor: 'o' }); if (!created.ok) throw new Error();
    const id = created.value.quotation.id;
    for (const s of ['ready_for_review', 'shared', 'accepted']) { const t = await svc.transitionStatus(id, s, 'o'); if (!t.ok) throw new Error(t.error + (t.details ?? []).join()); }
    const [a, b] = await Promise.all([svc.convertToBooking(id, 'o'), svc.convertToBooking(id, 'o')]);
    expect([a.ok, b.ok].filter(Boolean).length).toBe(1);
    expect(store.bookings).toHaveLength(1);
    expect(store.bookings[0].details).toMatchObject({ leadId: LEAD_ID, leadAttribution: { source: 'meta', utmCampaign: 'summer' }, convertedFromQuotation: { revision: 1 } });
    const q = store.quotations[0];
    expect(q.status).toBe('converted');
    expect(q.booking.reference).toBe(store.bookings[0].referenceId);
    expect(store.leads[0].status).toBe('QUOTE_SENT'); // lead status untouched
  });
  it('only an accepted quotation converts', async () => {
    const id = await ready();
    const r = await svc.convertToBooking(id, 'o');
    expect(!r.ok && r.status).toBe(409);
    expect(store.bookings).toHaveLength(0);
  });
  it('releases the claim if booking creation fails so it can be retried', async () => {
    const id = await accepted(); store.failBookingCreate = true;
    await expect(svc.convertToBooking(id, 'o')).rejects.toThrow('db down');
    expect(store.quotations[0].status).toBe('accepted');
    store.failBookingCreate = false;
    expect((await svc.convertToBooking(id, 'o')).ok).toBe(true);
    expect(store.bookings).toHaveLength(1);
  });
});
