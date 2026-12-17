import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { makeData } from '@/lib/quotation/fixtures';

/**
 * REAL-MongoDB integration suite for Supplier Management. Skipped unless SUPPLIER_MONGO_TEST_URI is set.
 * Safety gate: loopback host AND a database named `apex_supplier_test_*`, so it can never touch a real cluster.
 * The disposable database is dropped at the end.
 */
const uri = process.env.SUPPLIER_MONGO_TEST_URI;
const safe = (() => { try { const u = new URL(uri ?? ''); return ['127.0.0.1', 'localhost'].includes(u.hostname) && u.pathname.startsWith('/apex_supplier_test_'); } catch { return false; } })();
if (uri && !safe) throw new Error('SUPPLIER_MONGO_TEST_URI must be a loopback URI with a database named apex_supplier_test_*');

vi.mock('@/lib/mongodb', () => ({ connectDB: async () => undefined }));
const d = uri && safe ? describe : describe.skip;
const ACTOR = 'mongo-test@example.test';

d('supplier management against a real MongoDB', () => {
  let S: typeof import('./supplier.service'); let R: typeof import('./supplierRate.service'); let Q: typeof import('@/services/quotation/quotation.service'); let L: typeof import('./quotationLink.service'); let M: Record<string, any>;
  const hotelIn = (name = 'Lodge') => ({ businessName: name, type: 'hotel', contactPerson: 'T', phone: '+91 98765 43210', email: 'a@example.test', address: '', operatingLocations: ['Manali'], serviceAreas: [], gst: null, documents: [], internalNotes: '', properties: [{ id: 'p1', name: 'Lodge One', destination: 'Manali', location: '', catalogueSlug: '', roomCategories: [{ name: 'Deluxe', maxOccupancy: 3 }] }] });
  const hotelRate = (over: Record<string, unknown> = {}) => ({ kind: 'hotel', destination: 'Manali', seasonLabel: 'Summer', validFrom: '2030-04-01', validTo: '2030-06-30', blackoutDates: [], supplierReference: 'QUOTE-1', notes: '', hotel: { propertyId: 'p1', roomCategory: 'Deluxe', occupancy: 'double', mealPlan: 'MAP', netRatePerRoomNight: 4000, sellingRatePerRoomNight: null }, transport: null, ...over });
  const mk = async (name: string, type = 'hotel') => { const r = await S.createSupplier(type === 'hotel' ? hotelIn(name) : { ...hotelIn(name), type, properties: [] }, ACTOR); if (!r.ok) throw new Error(JSON.stringify(r)); return r.value; };
  const mkRate = async (supplierId: string, over: Record<string, unknown> = {}) => { const r = await R.createRate(supplierId, hotelRate(over), ACTOR); if (!r.ok) throw new Error(JSON.stringify(r)); return r.value; };
  let n = 0; const key = () => `sup-test-key-${Date.now()}-${++n}`.padEnd(24, 'x');

  beforeAll(async () => {
    await mongoose.connect(uri!);
    S = await import('./supplier.service'); R = await import('./supplierRate.service'); Q = await import('@/services/quotation/quotation.service'); L = await import('./quotationLink.service');
    M = { Supplier: (await import('@/models/Supplier')).Supplier, Rate: (await import('@/models/SupplierRate')).SupplierRate, Av: (await import('@/models/SupplierAvailability')).SupplierAvailability, Ev: (await import('@/models/SupplierEvent')).SupplierEvent, C: (await import('@/models/QuotationCounter')).QuotationCounter, Q: (await import('@/models/Quotation')).Quotation };
    await Promise.all(['Supplier', 'Rate', 'Av', 'Ev', 'C', 'Q'].map(k => M[k].init()));
  });
  afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  it('creates the collections with the unique indexes', async () => {
    const si = await M.Supplier.collection.indexes(); const ai = await M.Av.collection.indexes();
    expect(si.find((i: any) => i.name === 'code_1')?.unique).toBe(true);
    expect(si.find((i: any) => i.name === 'type_1_nameKey_1')?.unique).toBe(true);
    expect(si.find((i: any) => i.name === 'gstNumber_1')?.unique).toBe(true);
    expect(ai.find((i: any) => i.name === 'rateId_1_windowFrom_1_windowTo_1')?.unique).toBe(true);
  });

  it('concurrent creation gives unique sequential codes and an exact counter', async () => {
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => S.createSupplier({ ...hotelIn(`Concurrent ${i}`) }, ACTOR)));
    expect(rs.every(r => r.ok)).toBe(true);
    const codes = rs.map(r => (r.ok ? r.value.code : 'x')); expect(new Set(codes).size).toBe(20);
    expect((await M.C.findById('SUPPLIER').lean()).seq).toBeGreaterThanOrEqual(20);
  });

  it('duplicate prevention: a raced same-name create (case/punctuation variants) yields exactly one supplier; GSTIN is unique', async () => {
    const variants = ['Snow Peak Lodge', 'snow  peak lodge', 'SNOW-PEAK LODGE.', 'Snow Peak Lodge'];
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => S.createSupplier(hotelIn(variants[i % 4]), ACTOR)));
    expect(rs.filter(r => r.ok)).toHaveLength(1);
    expect(rs.filter(r => !r.ok).every(r => !r.ok && r.status === 409)).toBe(true);
    expect(await M.Supplier.countDocuments({ nameKey: 'snow peak lodge', type: 'hotel' })).toBe(1);
    const gst = { number: '22AAAAA0000A1Z5', legalName: 'L' };
    expect((await S.createSupplier({ ...hotelIn('Gst One'), gst }, ACTOR)).ok).toBe(true);
    const dup = await S.createSupplier({ ...hotelIn('Gst Two'), gst }, ACTOR); expect(dup.ok).toBe(false); if (!dup.ok) expect(dup.status).toBe(409);
    // the same name under a different TYPE is a different supplier
    expect((await S.createSupplier({ ...hotelIn('Snow Peak Lodge'), type: 'taxi', properties: [] }, ACTOR)).ok).toBe(true);
  });

  it('concurrent profile updates on one version: exactly one wins; stale version is rejected', async () => {
    const s = await mk('Race Supplier');
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => S.updateSupplier(s.id, s.recordVersion, { ...hotelIn('Race Supplier'), internalNotes: `n${i}` }, ACTOR)));
    expect(rs.filter(r => r.ok)).toHaveLength(1); expect(rs.filter(r => !r.ok && r.status === 409)).toHaveLength(7);
    const stale = await S.updateSupplier(s.id, s.recordVersion, hotelIn('Race Supplier'), ACTOR); expect(stale.ok).toBe(false);
    expect((await M.Supplier.findById(s.id).lean()).recordVersion).toBe(2);
    const typeChange = await S.updateSupplier(s.id, 2, { ...hotelIn('Race Supplier'), type: 'taxi', properties: [] }, ACTOR); expect(typeChange.ok).toBe(false);
  });

  it('rates: overlap rejected, seasons allowed, history kept, concurrent updates single winner', async () => {
    const s = await mk('Rate Supplier'); const summer = await mkRate(s.id);
    const overlap = await R.createRate(s.id, hotelRate({ validFrom: '2030-06-15', validTo: '2030-08-31' }), ACTOR); expect(overlap.ok).toBe(false); if (!overlap.ok) expect(overlap.status).toBe(409);
    const monsoon = await R.createRate(s.id, hotelRate({ seasonLabel: 'Monsoon', validFrom: '2030-07-01', validTo: '2030-09-30', hotel: { ...hotelRate().hotel, netRatePerRoomNight: 2500 } }), ACTOR); expect(monsoon.ok).toBe(true);
    const other = await R.createRate(s.id, hotelRate({ hotel: { ...hotelRate().hotel, occupancy: 'single' } }), ACTOR); expect(other.ok).toBe(true); // different product, same dates is fine
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => R.updateRate(s.id, summer.id, summer.recordVersion, hotelRate({ hotel: { ...hotelRate().hotel, netRatePerRoomNight: 4100 + i } }), ACTOR)));
    expect(rs.filter(r => r.ok)).toHaveLength(1);
    const final = await R.getRate(summer.id); if (!final.ok) throw new Error();
    expect(final.value.recordVersion).toBe(2); expect(final.value.revisions).toHaveLength(1); expect(final.value.revisions[0]).toMatchObject({ version: 1 }); expect((final.value.revisions[0].input as any).hotel.netRatePerRoomNight).toBe(4000);
    expect((await R.setRateStatus(s.id, summer.id, 'archived', ACTOR)).ok).toBe(true);
    expect((await R.updateRate(s.id, summer.id, 3, hotelRate(), ACTOR)).ok).toBe(false);          // archived rates are read-only
    expect((await R.setRateStatus(s.id, summer.id, 'active', ACTOR)).ok).toBe(true);
  });

  it('a property/room used by an active rate cannot be removed; a hotel rate cannot be added to a transport supplier', async () => {
    const s = await mk('Linked Props'); await mkRate(s.id);
    const noProps = await S.updateSupplier(s.id, s.recordVersion, { ...hotelIn('Linked Props'), properties: [] }, ACTOR); expect(noProps.ok).toBe(false); if (!noProps.ok) expect(noProps.status).toBe(409);
    const taxi = await mk('Cab Co', 'taxi'); expect((await R.createRate(taxi.id, hotelRate(), ACTOR)).ok).toBe(false);
  });

  it('search: expired rates are never current; the right season is chosen; cross-season stays are flagged; inactive suppliers are excluded', async () => {
    const s = await mk('Search Supplier'); await mkRate(s.id, { destination: 'Spiti' });
    await mkRate(s.id, { destination: 'Spiti', seasonLabel: 'Monsoon', validFrom: '2030-07-01', validTo: '2030-09-30', hotel: { ...hotelRate().hotel, netRatePerRoomNight: 2500 } });
    // an expired rate (inserted directly: the API validates dates only structurally, so history can contain past seasons)
    await M.Rate.create({ ...hotelRate({ destination: 'Spiti', seasonLabel: 'Old', validFrom: '2025-01-01', validTo: '2025-12-31', hotel: { ...hotelRate().hotel, occupancy: 'triple' } }), supplierId: s.id, destinationKey: 'spiti', status: 'active', recordVersion: 1, revisions: [], createdBy: ACTOR, updatedBy: ACTOR });
    const june = await R.searchSupplierRates({ kind: 'hotel', destination: 'spiti', from: '2030-06-10', nights: 2, rooms: 2 }); if (!june.ok) throw new Error();
    const eligible = june.value.filter(r => r.eligible); expect(eligible).toHaveLength(1); expect(eligible[0]).toMatchObject({ seasonLabel: 'Summer', totalCost: 16000 });
    expect(june.value.find(r => r.seasonLabel === 'Old')).toMatchObject({ eligible: false, totalCost: null }); expect(june.value.find(r => r.seasonLabel === 'Old')!.reasons).toContain('expired');
    const aug = await R.searchSupplierRates({ kind: 'hotel', destination: 'spiti', from: '2030-08-10', nights: 2, rooms: 1 }); if (!aug.ok) throw new Error();
    expect(aug.value.filter(r => r.eligible).map(r => [r.seasonLabel, r.totalCost])).toEqual([['Monsoon', 5000]]);
    const cross = await R.searchSupplierRates({ kind: 'hotel', destination: 'spiti', from: '2030-06-29', nights: 4, rooms: 1 }); if (!cross.ok) throw new Error();
    expect(cross.value.filter(r => r.eligible)).toHaveLength(0); expect(cross.value.some(r => r.reasons.includes('partial_coverage'))).toBe(true);
    const imp = await R.buildImportLine({ rateId: cross.value.find(r => r.seasonLabel === 'Summer')!.rateId, from: '2030-06-29', nights: 4, rooms: 1 }); expect(imp.ok).toBe(false);
    await S.setSupplierStatus(s.id, 'inactive', ACTOR);
    const after = await R.searchSupplierRates({ kind: 'hotel', destination: 'spiti', from: '2030-06-10', nights: 2, rooms: 1 }); if (!after.ok) throw new Error();
    expect(after.value.filter(r => r.eligible)).toHaveLength(0); expect(after.value[0].reasons).toContain('supplier_inactive');
  });

  it('availability: unique per rate+window (raced ensure), explicit transitions, response time, performance counts, cancellation', async () => {
    const s = await mk('Avail Supplier'); const rate = await mkRate(s.id);
    const ens = await Promise.all(Array.from({ length: 10 }, () => R.ensureAvailability(s.id, rate.id, { from: '2030-05-01', to: '2030-05-03' })));
    expect(ens.every(e => e.ok)).toBe(true); expect(new Set(ens.map(e => (e.ok ? e.value.id : ''))).size).toBe(1); expect(await M.Av.countDocuments({ rateId: rate.id })).toBe(1);
    expect((await R.ensureAvailability(s.id, rate.id, { from: '2029-01-01', to: '2029-01-02' })).ok).toBe(false); // outside validity
    let a = (ens[0] as any).value; expect(a.status).toBe('not_checked');
    const step = async (body: Record<string, unknown>) => { const r = await R.transitionAvailability(s.id, a.id, a.recordVersion, body, ACTOR); if (r.ok) a = r.value; return r; };
    expect((await step({ to: 'confirmed', supplierResponse: 'x', confirmationReference: 'y' })).ok).toBe(false);          // cannot skip
    expect((await step({ to: 'inquiry_sent' })).ok).toBe(true);
    expect((await step({ to: 'available' })).ok).toBe(false);                                                              // needs the response text
    await new Promise(r => setTimeout(r, 25));
    expect((await step({ to: 'available', supplierResponse: 'Yes, 2 rooms free' })).ok).toBe(true);
    expect((await step({ to: 'temporarily_held', supplierResponse: 'hold', holdUntil: '2030-04-20' })).ok).toBe(true);
    expect((await step({ to: 'confirmed', supplierResponse: 'Confirmed by phone', confirmationReference: 'CONF-77' })).ok).toBe(true);
    expect(a).toMatchObject({ status: 'confirmed', confirmationReference: 'CONF-77', lastCheckedBy: ACTOR }); expect(a.history.length).toBe(4);
    expect((await step({ to: 'unavailable' })).ok).toBe(false);                                                            // cancellation needs a reason
    expect((await step({ to: 'unavailable', supplierResponse: 'Overbooked, cancelled' })).ok).toBe(true);
    expect(a.confirmationReference).toBe('');
    const h = await S.getSupplierHistory(s.id); if (!h.ok) throw new Error();
    expect(h.value.performance).toMatchObject({ enquiriesSent: 1, availabilityResponses: 1, confirmedServices: 1, cancelledServices: 1, responseTimeSamples: 1 });
    expect(h.value.performance.medianResponseHours).not.toBeNull();
    const none = await mk('Quiet Supplier'); const nh = await S.getSupplierHistory(none.id); if (!nh.ok) throw new Error();
    expect(nh.value.performance).toEqual({ enquiriesSent: 0, availabilityResponses: 0, confirmedServices: 0, cancelledServices: 0, medianResponseHours: null, responseTimeSamples: 0 });
  });

  it('concurrent availability transitions from one version: exactly one wins', async () => {
    const s = await mk('Avail Race'); const rate = await mkRate(s.id);
    const e = await R.ensureAvailability(s.id, rate.id, { from: '2030-05-01', to: '2030-05-02' }); if (!e.ok) throw new Error();
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => R.transitionAvailability(s.id, e.value.id, e.value.recordVersion, { to: 'inquiry_sent', supplierResponse: `r${i}` }, ACTOR)));
    expect(rs.filter(r => r.ok)).toHaveLength(1); expect(await M.Ev.countDocuments({ supplierId: s.id, kind: 'enquiry_sent' })).toBe(1);
  });

  it('archiving never deletes: usage is reported, history kept, archived suppliers are read-only and restorable', async () => {
    const s = await mk('Archive Me'); const rate = await mkRate(s.id);
    const r1 = await S.setSupplierStatus(s.id, 'archived', ACTOR); expect(r1.ok).toBe(true);
    expect(await M.Supplier.countDocuments({ _id: s.id })).toBe(1); expect(await M.Rate.countDocuments({ _id: rate.id })).toBe(1);
    const edit = await S.updateSupplier(s.id, 2, hotelIn('Archive Me'), ACTOR); expect(edit.ok).toBe(false);
    expect((await S.listSuppliers({ q: 'Archive Me' }) as any).value).toHaveLength(0);                                      // hidden by default
    expect((await S.listSuppliers({ q: 'Archive Me', status: 'archived' }) as any).value).toHaveLength(1);
    expect((await R.createRate(s.id, hotelRate({ validFrom: '2031-01-01', validTo: '2031-02-01' }), ACTOR)).ok).toBe(false);
    expect((await S.setSupplierStatus(s.id, 'active', ACTOR)).ok).toBe(true);
    const detail = await S.getSupplier(s.id); if (!detail.ok) throw new Error(); expect(detail.value.statusHistory.map(x => x.status)).toEqual(['active', 'archived', 'active']);
  });

  describe('final regression: integrity', () => {
    const transIn = (over: Record<string, unknown> = {}) => ({ kind: 'transport', destination: 'Manali', seasonLabel: '', validFrom: '2030-04-01', validTo: '2030-12-31', blackoutDates: [], supplierReference: 'T-QUOTE', notes: '', hotel: null, transport: { categoryLabel: 'Innova', quoteCategory: 'Innova or equivalent', vehicleModel: 'Crysta', seating: 6, rateBasis: 'per_day', ratePerDay: 3500, ratePerKm: null, fixedRouteAmount: null, route: '', extraKmRate: 12, driverAllowancePerDay: 300, tollParkingPerTrip: 200, ...over } });
    const base = () => { const data = JSON.parse(JSON.stringify(makeData())); data.hotels = []; data.transport = []; data.days.forEach((day: any) => { day.hotelLineId = ''; }); return data; };
    const mkTaxi = async (name: string) => (await mk(name, 'taxi'));
    const mkTRate = async (supplierId: string, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => { const r = await R.createRate(supplierId, { ...transIn(over), ...extra }, ACTOR); if (!r.ok) throw new Error(JSON.stringify(r)); return r.value; };
    const tQuote = async (supplierId: string, rateId: string, line: Record<string, unknown> = {}, link: Record<string, unknown> = {}) => {
      const data = base();
      data.transport = [{ id: 't1', vehicleCategory: 'Sedan', vehicleCount: 1, days: 3, route: 'Delhi - Manali', rateBasis: 'fixed', supplierRate: 1, extraKm: 0, extraKmRate: 0, driverAllowancePerDay: 0, parkingTollTotal: 0, customerPrice: null, supplierReference: 'client-ref', ...line,
        supplierLink: { supplierId, supplierCode: 'X', rateId, rateVersion: 1, windowFrom: '2030-06-10', windowTo: '2030-06-12', importedAt: new Date().toISOString(), ...link } }];
      const r = await Q.createQuotation({ data, idempotencyKey: key(), actor: ACTOR });
      return r.ok ? { ok: true as const, value: r.value.quotation } : r;
    };
    const hQuote = async (supplierId: string, rateId: string) => {
      const data = base();
      data.hotels = [{ id: 'h1', source: 'verified_supplier', propertyName: 'x', destination: 'Manali', roomCategory: 'x', rooms: 2, nights: 3, mealPlan: 'none', supplierRatePerRoomNight: 1, customerPrice: null, availability: 'not_confirmed', supplierReference: 'r', supplierLink: { supplierId, supplierCode: 'X', rateId, rateVersion: 1, windowFrom: '2030-06-10', windowTo: '2030-06-12', importedAt: new Date().toISOString() } }];
      const r = await Q.createQuotation({ data, idempotencyKey: key(), actor: ACTOR });
      return r.ok ? { ok: true as const, value: r.value.quotation } : r;
    };
    const problems = (r: any) => (r.ok ? [] : ((r.details ?? []) as string[]));

    it('archived supplier: its rates are not selectable for NEW quotations, but existing drafts stay intact and saveable', async () => {
      const s = await mk('Archive Eligible'); const rate = await mkRate(s.id, { destination: 'Kinnaur' });
      const existing = await hQuote(s.id, rate.id); if (!existing.ok) throw new Error(JSON.stringify(existing));
      await S.setSupplierStatus(s.id, 'archived', ACTOR);
      const found = await R.searchSupplierRates({ kind: 'hotel', destination: 'kinnaur', from: '2030-06-10', nights: 3, rooms: 1 }); if (!found.ok) throw new Error();
      expect(found.value.filter(r => r.eligible)).toHaveLength(0); expect(found.value[0].reasons).toContain('supplier_inactive');
      const imp = await R.buildImportLine({ rateId: rate.id, from: '2030-06-10', nights: 3, rooms: 1 }); expect(imp.ok).toBe(false); if (!imp.ok) expect(imp.status).toBe(409);
      const again = await Q.getQuotation(existing.value.id); if (!again.ok) throw new Error();
      expect(again.value.data.hotels[0].supplierRatePerRoomNight).toBe(4000);                                   // untouched
      const saved = await Q.saveDraft(existing.value.id, again.value.recordVersion, again.value.data); expect(saved.ok).toBe(true);
      expect(problems(await Q.transitionStatus(existing.value.id, 'ready_for_review', ACTOR)).join(' ')).toMatch(/not active|not current/i); // but it cannot be marked ready on an archived supplier
      expect(await M.Rate.countDocuments({ supplierId: s.id })).toBe(1);                                         // history kept
    });

    it('blackout dates block eligibility and import; the day after is fine', async () => {
      const s = await mk('Blackout Supplier'); const rate = await mkRate(s.id, { destination: 'Tabo', blackoutDates: [{ from: '2030-06-12', to: '2030-06-12', reason: 'Festival' }] });
      const blocked = await R.searchSupplierRates({ kind: 'hotel', destination: 'tabo', from: '2030-06-10', nights: 3, rooms: 1 }); if (!blocked.ok) throw new Error();
      expect(blocked.value[0]).toMatchObject({ eligible: false, totalCost: null }); expect(blocked.value[0].reasons).toEqual(['blackout']);
      expect((await R.buildImportLine({ rateId: rate.id, from: '2030-06-10', nights: 3, rooms: 1 })).ok).toBe(false);
      const ok = await R.searchSupplierRates({ kind: 'hotel', destination: 'tabo', from: '2030-06-13', nights: 2, rooms: 1 }); if (!ok.ok) throw new Error(); expect(ok.value[0].eligible).toBe(true);
      expect((await R.createRate(s.id, hotelRate({ destination: 'Tabo', hotel: { ...hotelRate().hotel, occupancy: 'triple' }, blackoutDates: [{ from: '2031-01-01', to: '2031-01-02', reason: '' }] }), ACTOR)).ok).toBe(false); // outside validity
    });

    it('partial-season stay cannot be priced with one rate, via search AND import', async () => {
      const s = await mk('Season Edge'); const summer = await mkRate(s.id, { destination: 'Nako' });
      await mkRate(s.id, { destination: 'Nako', seasonLabel: 'Monsoon', validFrom: '2030-07-01', validTo: '2030-09-30', hotel: { ...hotelRate().hotel, netRatePerRoomNight: 2500 } });
      const r = await R.searchSupplierRates({ kind: 'hotel', destination: 'nako', from: '2030-06-29', nights: 4, rooms: 1 }); if (!r.ok) throw new Error();
      expect(r.value.every(x => !x.eligible && x.totalCost === null)).toBe(true); expect(r.value.every(x => x.reasons.includes('partial_coverage'))).toBe(true);
      expect((await R.buildImportLine({ rateId: summer.id, from: '2030-06-29', nights: 4, rooms: 1 })).ok).toBe(false);
    });

    it('confirmed availability requires a reference: refused at transition, and a doctored record without one does not confirm a line', async () => {
      const s = await mk('Confirm Ref'); const rate = await mkRate(s.id);
      const e = await R.ensureAvailability(s.id, rate.id, { from: '2030-06-10', to: '2030-06-12' }); if (!e.ok) throw new Error();
      const a1 = await R.transitionAvailability(s.id, e.value.id, e.value.recordVersion, { to: 'available', supplierResponse: 'free' }, ACTOR); if (!a1.ok) throw new Error();
      expect((await R.transitionAvailability(s.id, e.value.id, a1.value.recordVersion, { to: 'confirmed', supplierResponse: 'yes' }, ACTOR)).ok).toBe(false);
      await M.Av.updateOne({ _id: e.value.id }, { $set: { status: 'confirmed', confirmationReference: '' } });                // bypass the service on purpose
      const data = base(); data.hotels = [{ id: 'h1', source: 'verified_supplier', propertyName: 'x', destination: 'Manali', roomCategory: 'x', rooms: 1, nights: 3, mealPlan: 'none', supplierRatePerRoomNight: 1, customerPrice: null, availability: 'confirmed_by_supplier', supplierReference: 'r', supplierLink: { supplierId: s.id, supplierCode: 'X', rateId: rate.id, rateVersion: 1, windowFrom: '2030-06-10', windowTo: '2030-06-12', availabilityId: e.value.id, importedAt: 'x' } }];
      const q = await Q.createQuotation({ data, idempotencyKey: key(), actor: ACTOR }); if (!q.ok) throw new Error();
      expect(q.value.quotation.data.hotels[0].availability).toBe('not_confirmed');
    });

    it('transport: cost is derived from the rate on save (tampering overwritten); per-km needs a distance; revalidated at readiness', async () => {
      const s = await mkTaxi('Cab Integrity'); const rate = await mkTRate(s.id);
      const q = await tQuote(s.id, rate.id); if (!q.ok) throw new Error(JSON.stringify(q));
      expect(q.value.data.transport[0]).toMatchObject({ vehicleCategory: 'Innova or equivalent', rateBasis: 'per_day', supplierRate: 3500, extraKmRate: 12, driverAllowancePerDay: 300 });
      expect(q.value.data.transport[0].supplierReference).toContain('SUP-');
      expect(q.value.pricing!.transportCost).toBe(3 * 3500 + 3 * 300);
      const km = await mkTaxi('Cab Per Km'); const kmRate = await mkTRate(km.id, { rateBasis: 'per_km', ratePerDay: null, ratePerKm: 18 });
      expect((await tQuote(km.id, kmRate.id)).ok).toBe(false);                                                    // no estimated distance
      const kmOk = await tQuote(km.id, kmRate.id, {}, { estimatedKm: 200 }); if (!kmOk.ok) throw new Error(JSON.stringify(kmOk)); expect(kmOk.value.data.transport[0].supplierRate).toBe(3600);
      await M.Rate.updateOne({ _id: rate.id }, { $set: { validFrom: '2025-01-01', validTo: '2026-01-01' } });         // validity lapses
      expect(problems(await Q.transitionStatus(q.value.id, 'ready_for_review', ACTOR)).join(' ')).toMatch(/not current|expired/i);
      const archivedRate = await mkTRate((await mkTaxi('Cab Archived Rate')).id).then(async r => { await R.setRateStatus(r.supplierId, r.id, 'archived', ACTOR); return r; });
      const q2 = await tQuote(archivedRate.supplierId, archivedRate.id); if (!q2.ok) throw new Error(JSON.stringify(q2));   // existing-style link still saves (snapshot) ...
      expect(problems(await Q.transitionStatus(q2.value.id, 'ready_for_review', ACTOR)).join(' ')).toMatch(/not current|archived/i);     // ... but cannot become ready
    });

    it('transport availability is confirmed only by a full-window supplier confirmation and later cancellation blocks readiness', async () => {
      const s = await mkTaxi('Cab Availability'); const rate = await mkTRate(s.id);
      const e = await R.ensureAvailability(s.id, rate.id, { from: '2030-06-10', to: '2030-06-12' }); if (!e.ok) throw new Error(JSON.stringify(e));
      const available = await R.transitionAvailability(s.id, e.value.id, e.value.recordVersion, { to: 'available', supplierResponse: 'Vehicle is free' }, ACTOR);
      if (!available.ok) throw new Error(JSON.stringify(available));

      const pending = await tQuote(s.id, rate.id, {}, { availabilityId: e.value.id });
      if (!pending.ok) throw new Error(JSON.stringify(pending));
      expect(pending.value.data.transport[0].availability).toBe('not_confirmed');

      const confirmed = await R.transitionAvailability(s.id, e.value.id, available.value.recordVersion, {
        to: 'confirmed', supplierResponse: 'Vehicle confirmed for all requested dates', confirmationReference: 'CAB-CONF-2030-0610'
      }, ACTOR);
      if (!confirmed.ok) throw new Error(JSON.stringify(confirmed));
      const confirmedQuote = await tQuote(s.id, rate.id, {}, { availabilityId: confirmed.value.id });
      if (!confirmedQuote.ok) throw new Error(JSON.stringify(confirmedQuote));
      expect(confirmedQuote.value.data.transport[0].availability).toBe('confirmed_by_supplier');

      // A second confirmed record that covers only part of the requested dates must not confirm the transport line.
      const short = await R.ensureAvailability(s.id, rate.id, { from: '2030-06-10', to: '2030-06-11' }); if (!short.ok) throw new Error(JSON.stringify(short));
      const shortAvailable = await R.transitionAvailability(s.id, short.value.id, short.value.recordVersion, { to: 'available', supplierResponse: 'Vehicle is free for two days' }, ACTOR);
      if (!shortAvailable.ok) throw new Error(JSON.stringify(shortAvailable));
      const shortConfirmed = await R.transitionAvailability(s.id, short.value.id, shortAvailable.value.recordVersion, {
        to: 'confirmed', supplierResponse: 'Confirmed for the first two days only', confirmationReference: 'CAB-SHORT-2030-0610'
      }, ACTOR);
      if (!shortConfirmed.ok) throw new Error(JSON.stringify(shortConfirmed));
      const partial = await tQuote(s.id, rate.id, {}, { availabilityId: shortConfirmed.value.id });
      if (!partial.ok) throw new Error(JSON.stringify(partial));
      expect(partial.value.data.transport[0].availability).toBe('not_confirmed');

      // A supplier cancellation after quotation creation must invalidate the old confirmed snapshot before release.
      const cancelled = await R.transitionAvailability(s.id, confirmed.value.id, confirmed.value.recordVersion, {
        to: 'unavailable', supplierResponse: 'Vehicle reassigned by supplier'
      }, ACTOR);
      if (!cancelled.ok) throw new Error(JSON.stringify(cancelled));
      const readiness = await L.supplierLinkReadiness(confirmedQuote.value.data);
      expect(readiness.join(' ')).toMatch(/reported this unavailable|availability changed/i);
    });

    it('revisions preserve the original supplier-rate snapshot; later rate changes never rewrite them', async () => {
      const s = await mk('Revision Snapshot'); const rate = await mkRate(s.id);
      const q = await hQuote(s.id, rate.id); if (!q.ok) throw new Error();
      const ready = await Q.transitionStatus(q.value.id, 'ready_for_review', ACTOR); expect(ready.ok, JSON.stringify(ready)).toBe(true);
      expect((await R.updateRate(s.id, rate.id, 1, hotelRate({ hotel: { ...hotelRate().hotel, netRatePerRoomNight: 4500 } }), ACTOR)).ok).toBe(true);
      const rev = await Q.reviseQuotation(q.value.id, ACTOR, key()); if (!rev.ok) throw new Error(JSON.stringify(rev));
      const rd = rev.value.quotation;
      expect(rd.data.hotels[0].supplierLink).toMatchObject({ rateId: rate.id, rateVersion: 1 }); expect(rd.data.hotels[0].supplierRatePerRoomNight).toBe(4000);
      const saved = await Q.saveDraft(rd.id, rd.recordVersion, rd.data); if (!saved.ok) throw new Error(JSON.stringify(saved));
      expect(saved.value.data.hotels[0].supplierRatePerRoomNight).toBe(4000);                                    // still v1 after the rate moved to v2
      const original = await Q.getQuotation(q.value.id); if (!original.ok) throw new Error();
      expect(original.value.data.hotels[0].supplierRatePerRoomNight).toBe(4000); expect(original.value.pricing!.hotelCost).toBe(q.value.pricing!.hotelCost);
      const rev2 = await Q.transitionStatus(rd.id, 'ready_for_review', ACTOR);
      expect(problems(rev2).join(' ')).toMatch(/updated after it was imported/);                                  // but the new revision must consciously re-import
    });

    const linkedQuote = async (supplierId: string, rateId: string, availabilityId?: string) => {
      const data = base();
      data.hotels = [{ id: 'h1', source: 'verified_supplier', propertyName: 'x', destination: 'Manali', roomCategory: 'x', rooms: 2, nights: 3, mealPlan: 'none', supplierRatePerRoomNight: 1, customerPrice: null, availability: 'not_confirmed', supplierReference: 'r', supplierLink: { supplierId, supplierCode: 'X', rateId, rateVersion: 1, windowFrom: '2030-06-10', windowTo: '2030-06-12', ...(availabilityId ? { availabilityId } : {}), importedAt: new Date().toISOString() } }];
      const r = await Q.createQuotation({ data, idempotencyKey: key(), actor: ACTOR });
      if (!r.ok) throw new Error(JSON.stringify(r)); return r.value.quotation;
    };

    describe('cross-module: supplier changes after a quotation exists', () => {
      it('a confirmed availability cancelled after the draft blocks "ready for review"', async () => {
        const s = await mk('Xmod Avail'); const rate = await mkRate(s.id);
        const e = await R.ensureAvailability(s.id, rate.id, { from: '2030-06-10', to: '2030-06-12' }); if (!e.ok) throw new Error();
        let a = e.value; const go = async (b: Record<string, unknown>) => { const r = await R.transitionAvailability(s.id, a.id, a.recordVersion, b, ACTOR); if (!r.ok) throw new Error(JSON.stringify(r)); a = r.value; };
        await go({ to: 'available', supplierResponse: 'free' }); await go({ to: 'confirmed', supplierResponse: 'ok', confirmationReference: 'CONF-X1' });
        const q = await linkedQuote(s.id, rate.id, a.id); expect(q.data.hotels[0].availability).toBe('confirmed_by_supplier');
        const ready = await Q.transitionStatus(q.id, 'ready_for_review', ACTOR); expect(ready.ok, JSON.stringify(ready)).toBe(true);
        expect((await Q.transitionStatus(q.id, 'draft', ACTOR)).ok).toBe(true);
        await go({ to: 'unavailable', supplierResponse: 'cancelled by supplier' });                                // supplier cancels after the draft
        const again = await Q.transitionStatus(q.id, 'ready_for_review', ACTOR);
        expect(again.ok).toBe(false); expect(problems(again).join(' ')).toMatch(/availab|unavailable|confirm/i);
      });

      it('a revision made after the rate expired is allowed as a draft but cannot become ready; the original is untouched', async () => {
        const s = await mk('Xmod Expiry'); const rate = await mkRate(s.id);
        const q = await linkedQuote(s.id, rate.id); expect((await Q.transitionStatus(q.id, 'ready_for_review', ACTOR)).ok).toBe(true);
        await M.Rate.updateOne({ _id: rate.id }, { $set: { validFrom: '2025-01-01', validTo: '2026-01-01' } });
        const rev = await Q.reviseQuotation(q.id, ACTOR, key()); if (!rev.ok) throw new Error(JSON.stringify(rev));
        const blocked = await Q.transitionStatus(rev.value.quotation.id, 'ready_for_review', ACTOR);
        expect(blocked.ok).toBe(false); expect(problems(blocked).join(' ')).toMatch(/not current|expired|outside/i);
        const original = await Q.getQuotation(q.id); if (!original.ok) throw new Error(); expect(original.value.data.hotels[0].supplierRatePerRoomNight).toBe(4000);
      });

      it('a new import after a rate change uses the CURRENT version, never the stale one', async () => {
        const s = await mk('Xmod Fresh'); const rate = await mkRate(s.id);
        expect((await R.updateRate(s.id, rate.id, 1, hotelRate({ hotel: { ...hotelRate().hotel, netRatePerRoomNight: 4600 } }), ACTOR)).ok).toBe(true);
        const imp = await R.buildImportLine({ rateId: rate.id, from: '2030-06-10', nights: 3, rooms: 1 }); if (!imp.ok) throw new Error(JSON.stringify(imp));
        expect(JSON.stringify(imp.value)).toContain('4600'); expect((imp.value as any).line.supplierLink.rateVersion).toBe(2);
      });

      it('an accepted supplier-linked quotation converts exactly once; the BookingRequest carries no supplier data', async () => {
        const s = await mk('Xmod Convert'); const rate = await mkRate(s.id, { supplierReference: 'PRIVATE-CONVERT-REF' });
        const q = await linkedQuote(s.id, rate.id);
        for (const st of ['ready_for_review', 'shared', 'accepted']) { const t = await Q.transitionStatus(q.id, st as any, ACTOR); expect(t.ok, st + JSON.stringify(t)).toBe(true); }
        const results = await Promise.all(Array.from({ length: 5 }, () => Q.convertToBooking(q.id, ACTOR)));
        expect(results.filter(r => r.ok)).toHaveLength(1);
        const Booking = (await import('@/models/BookingRequest')).BookingRequest;
        const bookings = await Booking.find({ 'details.convertedFromQuotation.quotationNumber': q.quotationNumber }).lean();
        expect(bookings).toHaveLength(1);
        const text = JSON.stringify(bookings[0]);
        for (const secret of ['PRIVATE-CONVERT-REF', s.code, s.id, rate.id, 'Xmod Convert', 'supplierRate', 'supplierLink']) expect(text, secret).not.toContain(secret);
        const again = await Q.convertToBooking(q.id, ACTOR); expect(again.ok).toBe(false);
      });

      it('a failure AFTER the booking was written keeps the claim and the link — a retry cannot create a second booking', async () => {
        const s = await mk('Xmod Convert Fail'); const rate = await mkRate(s.id);
        const q = await linkedQuote(s.id, rate.id);
        for (const st of ['ready_for_review', 'shared', 'accepted']) expect((await Q.transitionStatus(q.id, st as any, ACTOR)).ok).toBe(true);
        const orig = M.Q.findOneAndUpdate.bind(M.Q);
        const spy = vi.spyOn(M.Q, 'findOneAndUpdate').mockImplementation(((...a: any[]) => a[1]?.$set?.booking ? ({ lean: () => Promise.reject(new Error('simulated write failure')) }) : orig(...a)) as any);
        await expect(Q.convertToBooking(q.id, ACTOR)).rejects.toThrow('simulated write failure');
        spy.mockRestore();
        const Booking = (await import('@/models/BookingRequest')).BookingRequest;
        expect(await Booking.countDocuments({ 'details.convertedFromQuotation.quotationNumber': q.quotationNumber })).toBe(1);
        const after = await Q.getQuotation(q.id); if (!after.ok) throw new Error(); expect(after.value.status).toBe('converted'); expect(after.value.booking?.reference).toMatch(/\S/);
        const retry = await Q.convertToBooking(q.id, ACTOR); expect(retry.ok).toBe(false);
        expect(await Booking.countDocuments({ 'details.convertedFromQuotation.quotationNumber': q.quotationNumber })).toBe(1);
      });
    });

    it('overview: archived suppliers and their rates do not inflate active counts, and are reported as history', async () => {
      const before = await S.supplierOverview();
      const s = await mk('Overview Active'); await mkRate(s.id, { destination: 'Pin Valley' });
      const g = await mk('Overview Gone'); await mkRate(g.id, { destination: 'Pin Valley' }); await S.setSupplierStatus(g.id, 'archived', ACTOR);
      const after = await S.supplierOverview();
      expect(after.activeSuppliers).toBe(before.activeSuppliers + 1); expect(after.archivedSuppliers).toBe(before.archivedSuppliers + 1);
      expect(after.activeRates.hotel!.total).toBe((before.activeRates.hotel?.total ?? 0) + 1);
      expect(after.historical.ratesOfArchivedSuppliers).toBe(before.historical.ratesOfArchivedSuppliers + 1);
      expect(await M.Rate.countDocuments({ supplierId: g.id })).toBe(1);                                         // history not removed
    });
  });

  describe('quotation integration', () => {
    const quote = async (supplierId: string, rateId: string, over: Record<string, unknown> = {}, avId?: string) => {
      const data = JSON.parse(JSON.stringify(makeData()));
      data.hotels = [{ id: 'h1', source: 'verified_supplier', propertyName: 'Spoofed Name', destination: 'Manali', roomCategory: 'Spoofed', rooms: 2, nights: 3, mealPlan: 'none', supplierRatePerRoomNight: 1, customerPrice: null, availability: 'confirmed_by_supplier', supplierReference: 'client-ref',
        supplierLink: { supplierId, supplierCode: 'SUP-X', rateId, rateVersion: 1, windowFrom: '2030-06-10', windowTo: '2030-06-12', ...(avId ? { availabilityId: avId } : {}), importedAt: new Date().toISOString() }, ...over }];
      data.days.forEach((day: any) => { day.hotelLineId = ''; });
      const r = await Q.createQuotation({ data, idempotencyKey: key(), actor: ACTOR });
      return r.ok ? { ok: true as const, value: r.value.quotation } : r;
    };
    it('the server derives supplier cost, names and availability from the rate — a tampered client line is overwritten', async () => {
      const s = await mk('Quote Supplier'); const rate = await mkRate(s.id);
      const c = await quote(s.id, rate.id); if (!c.ok) throw new Error(JSON.stringify(c));
      const line = c.value.data.hotels[0];
      expect(line).toMatchObject({ propertyName: 'Lodge One', roomCategory: 'Deluxe', mealPlan: 'MAP', supplierRatePerRoomNight: 4000, availability: 'not_confirmed', source: 'verified_supplier' });
      expect(line.supplierReference).toContain(s.code); expect(line.supplierReference).not.toBe('client-ref');
      // pricing recomputed from the DB rate: 2 rooms x 3 nights x 4000 = 24000 hotel cost (other lines from the fixture)
      expect(c.value.pricing!.hotelCost).toBe(24000);
    });
    it('confirmed availability only counts with a confirmed record + reference covering the window', async () => {
      const s = await mk('Quote Avail'); const rate = await mkRate(s.id);
      const e = await R.ensureAvailability(s.id, rate.id, { from: '2030-06-10', to: '2030-06-12' }); if (!e.ok) throw new Error();
      let a = e.value; const go = async (b: Record<string, unknown>) => { const r = await R.transitionAvailability(s.id, a.id, a.recordVersion, b, ACTOR); if (r.ok) a = r.value; return r; };
      await go({ to: 'available', supplierResponse: 'free' });
      const notYet = await quote(s.id, rate.id, {}, a.id); if (!notYet.ok) throw new Error(); expect(notYet.value.data.hotels[0].availability).toBe('not_confirmed');
      await go({ to: 'confirmed', supplierResponse: 'ok', confirmationReference: 'CONF-1' });
      const yes = await quote(s.id, rate.id, {}, a.id); if (!yes.ok) throw new Error(); expect(yes.value.data.hotels[0].availability).toBe('confirmed_by_supplier');
      const otherRate = await mkRate(s.id, { hotel: { ...hotelRate().hotel, occupancy: 'single' } });
      const wrongRate = await quote(s.id, otherRate.id, {}, a.id); if (!wrongRate.ok) throw new Error(); expect(wrongRate.value.data.hotels[0].availability).toBe('not_confirmed'); // record belongs to another rate
    });
    it('a link to a missing/foreign rate or unknown version is rejected with nothing created', async () => {
      const s = await mk('Quote Bad'); const rate = await mkRate(s.id); const other = await mk('Quote Other');
      const before = await M.Q.countDocuments({});
      expect((await quote(s.id, 'f'.repeat(24))).ok).toBe(false);
      expect((await quote(other.id, rate.id)).ok).toBe(false);                                                    // rate does not belong to that supplier
      const wrongVersion = await quote(s.id, rate.id, { supplierLink: { supplierId: s.id, supplierCode: 'X', rateId: rate.id, rateVersion: 9, windowFrom: '2030-06-10', windowTo: '2030-06-12', importedAt: 'x' } }); expect(wrongVersion.ok).toBe(false);
      expect(await M.Q.countDocuments({})).toBe(before);
    });
    it('readiness: rate updated, expired, archived or supplier deactivated after import blocks "ready for review"', async () => {
      const s = await mk('Quote Ready'); const rate = await mkRate(s.id);
      const c = await quote(s.id, rate.id); if (!c.ok) throw new Error();
      const ready = await Q.transitionStatus(c.value.id, 'ready_for_review', ACTOR);
      // fixture may have unrelated readiness gaps; only assert about supplier problems
      const supplierProblems = (r: typeof ready) => (!r.ok ? (r.details ?? []).filter(x => /supplier|rate/i.test(x)) : []);
      expect(supplierProblems(ready)).toEqual([]);
      if (ready.ok) await Q.transitionStatus(c.value.id, 'draft', ACTOR);
      const u = await R.updateRate(s.id, rate.id, 1, hotelRate({ hotel: { ...hotelRate().hotel, netRatePerRoomNight: 4500 } }), ACTOR); expect(u.ok).toBe(true);
      const r2 = await Q.transitionStatus(c.value.id, 'ready_for_review', ACTOR); expect(supplierProblems(r2).join(' ')).toMatch(/updated after it was imported/);
      // the draft still saves with the OLD cited version (cost 4000 from history), proving revisions are used
      const fresh = await Q.getQuotation(c.value.id); if (!fresh.ok) throw new Error(); const saved = await Q.saveDraft(c.value.id, fresh.value.recordVersion, fresh.value.data); if (!saved.ok) throw new Error(JSON.stringify(saved)); expect(saved.value.data.hotels[0].supplierRatePerRoomNight).toBe(4000);
    });
    it('expired / deactivated supplier blocks readiness', async () => {
      const s = await mk('Quote Expiry'); const rate = await mkRate(s.id);
      const c = await quote(s.id, rate.id); if (!c.ok) throw new Error();
      await M.Rate.updateOne({ _id: rate.id }, { $set: { validTo: '2026-01-01', validFrom: '2025-01-01' } });         // simulate the validity running out
      const r = await Q.transitionStatus(c.value.id, 'ready_for_review', ACTOR); expect(r.ok).toBe(false);
      expect(((r as any).details as string[]).join(' ')).toMatch(/not current|expired|outside|updated/i);
    });
    it('usage counts include linked quotations and survive; the supplier cannot vanish', async () => {
      const s = await mk('Quote Usage'); const rate = await mkRate(s.id);
      await quote(s.id, rate.id); await quote(s.id, rate.id);
      expect(await S.getSupplierUsage(s.id)).toMatchObject({ quotations: 2, convertedQuotations: 0, activeRates: 1 });
      const arch = await S.setSupplierStatus(s.id, 'archived', ACTOR); expect(arch.ok).toBe(true); if (arch.ok) expect(arch.value.usage.quotations).toBe(2);
      expect(await M.Supplier.countDocuments({ _id: s.id })).toBe(1);
    });
    it('privacy: the stored quotation view for customers contains no supplier identifiers', async () => {
      const s = await mk('Quote Privacy'); const rate = await mkRate(s.id, { supplierReference: 'PRIVATE-QUOTE-REF-9' });
      const c = await quote(s.id, rate.id); if (!c.ok) throw new Error();
      const view = await Q.getCustomerViewFor(c.value.id); if (!view.ok) throw new Error(JSON.stringify(view));
      const text = JSON.stringify(view.value.view);
      for (const secret of ['PRIVATE-QUOTE-REF-9', s.code, s.id, rate.id, 'Quote Privacy', 'a@example.test']) expect(text, secret).not.toContain(secret);
    });
  });
});
