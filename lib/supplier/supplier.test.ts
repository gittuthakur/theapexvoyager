import { describe, expect, it } from 'vitest';
import { nameKey, parseRateInput, parseSupplierInput } from './validation';
import { validateTransition, AVAILABILITY_TRANSITIONS } from './availability';
import { compareRates, deriveHotelFields, deriveTransportFields, effectiveAvailability, evaluateRate, hotelWindow, rateKey, rangesOverlap, selectSeasonalRate, transportWindow, type AvailabilityLike, type RateRecordLike, type SupplierLike } from './rates';
import { AVAILABILITY_STATES } from './types';
import { buildCustomerView } from '@/lib/quotation/customerView';
import { renderQuotationPdf } from '@/lib/quotation/quotationPdf';
import { buildQuotationEmail, buildWhatsAppMessage } from '@/lib/quotation/share';
import { parseQuotationData, priceQuotationData, readinessErrors } from '@/lib/quotation/validation';
import { makeData } from '@/lib/quotation/fixtures';

const TODAY = '2030-01-15';
const supplierIn = { businessName: 'Himalayan Test Lodge', type: 'hotel', contactPerson: 'Test Person', phone: '+91 98765 43210', email: 'ops@example.test', address: '1 Test Road', operatingLocations: ['Manali'], serviceAreas: ['Kullu'], gst: null, documents: [], internalNotes: '',
  properties: [{ id: 'p1', name: 'Lodge One', destination: 'Manali', location: 'Old Manali', catalogueSlug: '', roomCategories: [{ name: 'Deluxe', maxOccupancy: 3 }, { name: 'Suite', maxOccupancy: 4 }] }] };
const hotelRate = (over: Record<string, unknown> = {}) => ({ kind: 'hotel', destination: 'Manali', seasonLabel: 'Summer', validFrom: '2030-04-01', validTo: '2030-06-30', blackoutDates: [], supplierReference: 'QUOTE-1', notes: '', hotel: { propertyId: 'p1', roomCategory: 'Deluxe', occupancy: 'double', mealPlan: 'MAP', netRatePerRoomNight: 4000, sellingRatePerRoomNight: 5200 }, transport: null, ...over });
const props = supplierIn.properties;

describe('supplier validation', () => {
  it('accepts a complete hotel supplier and invents nothing', () => {
    const r = parseSupplierInput(supplierIn); expect(r.ok).toBe(true);
    const minimal = parseSupplierInput({ businessName: 'X Cabs', type: 'taxi' }); expect(minimal.ok).toBe(true);
    if (minimal.ok) expect(minimal.value).toMatchObject({ contactPerson: '', phone: '', email: '', gst: null, operatingLocations: [], documents: [] });
  });
  it('rejects bad phone, email, GSTIN, type, and missing name', () => {
    for (const bad of [{ ...supplierIn, phone: 'abc' }, { ...supplierIn, email: 'no-at' }, { ...supplierIn, gst: { number: '123', legalName: '' } }, { ...supplierIn, type: 'spaceship' }, { ...supplierIn, businessName: '  ' }]) expect(parseSupplierInput(bad).ok).toBe(false);
    expect(parseSupplierInput({ ...supplierIn, gst: { number: '22AAAAA0000A1Z5', legalName: 'Legal' } }).ok).toBe(true);
  });
  it('only hotels have properties; duplicate rooms/properties are rejected', () => {
    expect(parseSupplierInput({ ...supplierIn, type: 'taxi' }).ok).toBe(false);
    expect(parseSupplierInput({ ...supplierIn, properties: [{ ...props[0], roomCategories: [{ name: 'A', maxOccupancy: 2 }, { name: 'a', maxOccupancy: 2 }] }] }).ok).toBe(false);
    expect(parseSupplierInput({ ...supplierIn, properties: [props[0], { ...props[0], id: 'p2' }] }).ok).toBe(false);
  });
  it('duplicate-detection keys ignore case, spacing and punctuation', () => {
    expect(nameKey('  Hotel  Snow-Peak & Co. ')).toBe(nameKey('hotel snow peak and co'));
    expect(nameKey('A')).not.toBe(nameKey('B'));
  });
  it('drops unknown keys such as injected status or totals', () => {
    const r = parseSupplierInput({ ...supplierIn, status: 'archived', recordVersion: 99, code: 'SUP-X' }); expect(r.ok).toBe(true);
    if (r.ok) expect(Object.keys(r.value)).not.toContain('status');
  });
});

describe('rate validation', () => {
  it('accepts a valid hotel rate and enforces property/room linkage', () => {
    expect(parseRateInput(hotelRate(), 'hotel', props).ok).toBe(true);
    expect(parseRateInput(hotelRate({ hotel: { ...hotelRate().hotel, propertyId: 'nope' } }), 'hotel', props).ok).toBe(false);
    expect(parseRateInput(hotelRate({ hotel: { ...hotelRate().hotel, roomCategory: 'Penthouse' } }), 'hotel', props).ok).toBe(false);
  });
  it('rejects zero/negative/invalid money, reversed dates, selling below net, out-of-validity blackout', () => {
    for (const net of [0, -5, NaN, '4000']) expect(parseRateInput(hotelRate({ hotel: { ...hotelRate().hotel, netRatePerRoomNight: net } }), 'hotel', props).ok).toBe(false);
    expect(parseRateInput(hotelRate({ validFrom: '2030-07-01' }), 'hotel', props).ok).toBe(false);
    expect(parseRateInput(hotelRate({ hotel: { ...hotelRate().hotel, sellingRatePerRoomNight: 3000 } }), 'hotel', props).ok).toBe(false);
    expect(parseRateInput(hotelRate({ blackoutDates: [{ from: '2031-01-01', to: '2031-01-02', reason: '' }] }), 'hotel', props).ok).toBe(false);
  });
  it('hotel rates need a hotel supplier; transport rates need a transport-type supplier', () => {
    expect(parseRateInput(hotelRate(), 'taxi', []).ok).toBe(false);
    expect(parseRateInput({ kind: 'transport' }, 'hotel', []).ok).toBe(false);
  });
  const trans = (over: Record<string, unknown> = {}) => ({ kind: 'transport', destination: 'Manali', seasonLabel: '', validFrom: '2030-04-01', validTo: '2030-06-30', blackoutDates: [], transport: { categoryLabel: 'Innova', quoteCategory: 'Innova or equivalent', vehicleModel: 'Innova Crysta', seating: 6, rateBasis: 'per_day', ratePerDay: 3500, ratePerKm: null, fixedRouteAmount: null, route: '', extraKmRate: 12, driverAllowancePerDay: 300, tollParkingPerTrip: 200, ...over } });
  it('transport: basis-specific rates, and separate self-drive / bike categories', () => {
    expect(parseRateInput(trans(), 'taxi', []).ok).toBe(true);
    expect(parseRateInput(trans({ ratePerDay: null }), 'taxi', []).ok).toBe(false);
    expect(parseRateInput(trans({ rateBasis: 'fixed_route', fixedRouteAmount: 9000, route: '' }), 'taxi', []).ok).toBe(false);
    expect(parseRateInput(trans({ rateBasis: 'fixed_route', fixedRouteAmount: 9000, route: 'Manali - Leh' }), 'taxi', []).ok).toBe(true);
    expect(parseRateInput(trans({ quoteCategory: 'Self-drive car', categoryLabel: 'Scooty' }), 'taxi', []).ok).toBe(false);
    expect(parseRateInput(trans({ quoteCategory: 'Self-drive car' }), 'self_drive', []).ok).toBe(true);
    expect(parseRateInput(trans({ quoteCategory: 'Sedan' }), 'self_drive', []).ok).toBe(false);
    expect(parseRateInput(trans({ quoteCategory: 'Bike rental', categoryLabel: 'Royal Enfield' }), 'bike_rental', []).ok).toBe(true);
    expect(parseRateInput(trans({ quoteCategory: 'SUV' }), 'bike_rental', []).ok).toBe(false);
  });
});

const rate = (over: Partial<RateRecordLike> = {}): RateRecordLike => ({ id: 'r1', supplierId: 's1', status: 'active', recordVersion: 1, kind: 'hotel', destination: 'Manali', seasonLabel: 'Summer', validFrom: '2030-04-01', validTo: '2030-06-30', blackoutDates: [], supplierReference: 'Q1', notes: '',
  hotel: { propertyId: 'p1', roomCategory: 'Deluxe', occupancy: 'double', mealPlan: 'MAP', netRatePerRoomNight: 4000, sellingRatePerRoomNight: null }, transport: null, ...over });
const sup: SupplierLike = { id: 's1', code: 'SUP-000001', businessName: 'Himalayan Test Lodge', status: 'active', properties: [{ id: 'p1', name: 'Lodge One', destination: 'Manali' }] };

describe('rate validity and eligibility', () => {
  it('a rate covering the whole stay is eligible; windows are inclusive of the last NIGHT only', () => {
    expect(hotelWindow('2030-05-01', 3)).toEqual({ from: '2030-05-01', to: '2030-05-03' });
    expect(transportWindow('2030-05-01', 1)).toEqual({ from: '2030-05-01', to: '2030-05-01' });
    expect(evaluateRate(rate(), hotelWindow('2030-05-01', 3), TODAY).eligible).toBe(true);
    expect(evaluateRate(rate(), hotelWindow('2030-06-28', 3), TODAY).eligible).toBe(true);   // last night 06-30
    expect(evaluateRate(rate(), hotelWindow('2030-06-29', 3), TODAY).reasons).toEqual(['partial_coverage']); // last night 07-01
  });
  it('EXPIRED rates are never current, even if the stay dates would fall inside them', () => {
    const r = rate({ validFrom: '2029-01-01', validTo: '2029-12-31' });
    expect(evaluateRate(r, { from: '2029-06-01', to: '2029-06-03' }, TODAY).reasons).toContain('expired');
    expect(evaluateRate(r, { from: '2029-06-01', to: '2029-06-03' }, TODAY).eligible).toBe(false);
    expect(evaluateRate(rate({ validFrom: '2030-01-01', validTo: TODAY }), { from: TODAY, to: TODAY }, TODAY).eligible).toBe(true); // valid through today
    expect(evaluateRate(rate({ validFrom: '2030-01-01', validTo: '2030-01-14' }), { from: TODAY, to: TODAY }, TODAY).eligible).toBe(false);
  });
  it('outside validity, blackout, archived and inactive supplier are all ineligible with distinct reasons', () => {
    expect(evaluateRate(rate(), { from: '2030-08-01', to: '2030-08-03' }, TODAY).reasons).toEqual(['outside_validity']);
    expect(evaluateRate(rate({ blackoutDates: [{ from: '2030-05-02', to: '2030-05-02', reason: 'Fair' }] }), hotelWindow('2030-05-01', 3), TODAY).reasons).toEqual(['blackout']);
    expect(evaluateRate(rate({ status: 'archived' }), hotelWindow('2030-05-01', 3), TODAY).reasons).toContain('archived');
    expect(evaluateRate(rate(), hotelWindow('2030-05-01', 3), TODAY, 'inactive').reasons).toContain('supplier_inactive');
  });
  it('overlap helper and logical rate key', () => {
    expect(rangesOverlap({ from: '2030-01-01', to: '2030-01-10' }, { from: '2030-01-10', to: '2030-01-20' })).toBe(true);
    expect(rangesOverlap({ from: '2030-01-01', to: '2030-01-09' }, { from: '2030-01-10', to: '2030-01-20' })).toBe(false);
    expect(rateKey(rate())).toBe(rateKey(rate({ validFrom: '2030-07-01', validTo: '2030-09-30' })));
    expect(rateKey(rate())).not.toBe(rateKey(rate({ hotel: { ...rate().hotel!, occupancy: 'single' } })));
  });
  it('seasonal selection picks the season that covers the stay and refuses stays spanning two seasons', () => {
    const summer = rate({ id: 'summer', validFrom: '2030-04-01', validTo: '2030-06-30' });
    const monsoon = rate({ id: 'monsoon', validFrom: '2030-07-01', validTo: '2030-09-30', hotel: { ...rate().hotel!, netRatePerRoomNight: 2500 } });
    const key = rateKey(summer);
    expect(selectSeasonalRate([summer, monsoon], key, hotelWindow('2030-05-10', 2), TODAY)?.id).toBe('summer');
    expect(selectSeasonalRate([summer, monsoon], key, hotelWindow('2030-08-10', 2), TODAY)?.id).toBe('monsoon');
    expect(selectSeasonalRate([summer, monsoon], key, hotelWindow('2030-06-29', 4), TODAY)).toBeNull();
    expect(selectSeasonalRate([rate({ id: 'old', validFrom: '2029-01-01', validTo: '2029-12-31' })], key, { from: '2029-05-01', to: '2029-05-02' }, TODAY)).toBeNull();
  });
});

describe('availability: a rate is not availability', () => {
  const av = (over: Partial<AvailabilityLike> = {}): AvailabilityLike => ({ id: 'a1', status: 'confirmed', confirmationReference: 'CONF-9', windowFrom: '2030-05-01', windowTo: '2030-05-03', lastCheckedAt: new Date(), ...over });
  it('with no availability record a stay is NOT confirmed even though the rate is current', () => {
    const f = deriveHotelFields(rate(), sup, null, hotelWindow('2030-05-01', 3), TODAY)!;
    expect(f.availability).toBe('not_confirmed'); expect(f.source).toBe('verified_supplier'); expect(f.supplierRatePerRoomNight).toBe(4000); expect(f.supplierReference).toBe('SUP-000001 / Q1');
  });
  it('only a confirmed record WITH a reference covering the whole window confirms a stay', () => {
    const w = hotelWindow('2030-05-01', 3);
    expect(deriveHotelFields(rate(), sup, av(), w, TODAY)!.availability).toBe('confirmed_by_supplier');
    for (const status of ['available', 'inquiry_sent', 'temporarily_held', 'unavailable', 'not_checked'] as const) expect(deriveHotelFields(rate(), sup, av({ status }), w, TODAY)!.availability).toBe('not_confirmed');
    expect(deriveHotelFields(rate(), sup, av({ confirmationReference: '' }), w, TODAY)!.availability).toBe('not_confirmed');
    expect(deriveHotelFields(rate(), sup, av({ windowTo: '2030-05-02' }), w, TODAY)!.availability).toBe('not_confirmed');
  });
  it('expired holds revert to not checked and old "available" answers are flagged stale', () => {
    expect(effectiveAvailability({ status: 'temporarily_held', holdUntil: '2030-01-10', lastCheckedAt: new Date() }, TODAY)).toMatchObject({ status: 'not_checked', holdExpired: true });
    expect(effectiveAvailability({ status: 'available', lastCheckedAt: new Date(Date.now() - 10 * 86_400_000) }, TODAY).stale).toBe(true);
    expect(effectiveAvailability({ status: 'confirmed', lastCheckedAt: new Date(Date.now() - 90 * 86_400_000) }, TODAY).stale).toBe(false);
    expect(effectiveAvailability(null, TODAY).status).toBe('not_checked');
  });
  it('state machine: only listed transitions, with required evidence', () => {
    expect(AVAILABILITY_STATES.length).toBe(6);
    for (const from of AVAILABILITY_STATES) for (const to of AVAILABILITY_STATES) {
      const r = validateTransition(from, { to, supplierResponse: 'ok', confirmationReference: 'C1', holdUntil: '2030-02-01' });
      expect(r.ok, `${from}->${to}`).toBe(AVAILABILITY_TRANSITIONS[from].includes(to));
    }
    expect(validateTransition('inquiry_sent', { to: 'available' }).ok).toBe(false);                                 // needs the supplier's response
    expect(validateTransition('available', { to: 'confirmed', supplierResponse: 'yes' }).ok).toBe(false);            // needs a confirmation reference
    expect(validateTransition('available', { to: 'temporarily_held', supplierResponse: 'hold' }).ok).toBe(false);    // needs hold-until
    expect(validateTransition('confirmed', { to: 'unavailable' }).ok).toBe(false);                                   // cancellation needs a reason
    expect(validateTransition('not_checked', { to: 'confirmed', supplierResponse: 'x', confirmationReference: 'y' }).ok).toBe(false); // cannot skip the process
    expect(validateTransition('not_checked', { to: 'bogus' }).ok).toBe(false);
  });
});

describe('transport derivation and comparison', () => {
  const trate = (t: Partial<NonNullable<RateRecordLike['transport']>> = {}): RateRecordLike => ({ ...rate({ id: 't1', kind: 'transport', hotel: null }), transport: { categoryLabel: 'Innova', quoteCategory: 'Innova or equivalent', vehicleModel: 'Crysta', seating: 6, rateBasis: 'per_day', ratePerDay: 3500, ratePerKm: null, fixedRouteAmount: null, route: '', extraKmRate: 12, driverAllowancePerDay: 300, tollParkingPerTrip: 200, ...t } });
  it('maps per-day, fixed-route and per-km (needs a distance) onto quotation fields', () => {
    expect(deriveTransportFields(trate(), sup, null)).toMatchObject({ rateBasis: 'per_day', supplierRate: 3500, vehicleCategory: 'Innova or equivalent', driverAllowancePerDay: 300 });
    expect(deriveTransportFields(trate({ rateBasis: 'fixed_route', fixedRouteAmount: 9000, route: 'A-B' }), sup, null)).toMatchObject({ rateBasis: 'fixed', supplierRate: 9000 });
    expect(deriveTransportFields(trate({ rateBasis: 'per_km', ratePerKm: 18.5 }), sup, 200)).toMatchObject({ rateBasis: 'fixed', supplierRate: 3700 });
    expect(deriveTransportFields(trate({ rateBasis: 'per_km', ratePerKm: 18 }), sup, null)?.error).toBeTruthy();
  });
  it('derives transport availability only from a confirmed supplier record covering the full route window', () => {
    const window = transportWindow('2030-05-10', 3);
    expect(deriveTransportFields(trate(), sup, null, null, window, TODAY)?.availability).toBe('not_confirmed');
    const confirmed = { id: 'cab-av-1', status: 'confirmed' as const, confirmationReference: 'CAB-CONF-1', windowFrom: '2030-05-10', windowTo: '2030-05-12', lastCheckedAt: new Date() };
    expect(deriveTransportFields(trate(), sup, null, confirmed, window, TODAY)?.availability).toBe('confirmed_by_supplier');
    expect(deriveTransportFields(trate(), sup, null, { ...confirmed, confirmationReference: '' }, window, TODAY)?.availability).toBe('not_confirmed');
    expect(deriveTransportFields(trate(), sup, null, { ...confirmed, windowTo: '2030-05-11' }, window, TODAY)?.availability).toBe('not_confirmed');
    expect(deriveTransportFields(trate(), sup, null, { ...confirmed, status: 'available' }, window, TODAY)?.availability).toBe('not_confirmed');
  });
  it('compare: eligible first, cheapest first, ineligible listed with reasons and never priced', () => {
    const w = hotelWindow('2030-05-10', 2);
    const cheap = rate({ id: 'cheap', supplierId: 's1', hotel: { ...rate().hotel!, netRatePerRoomNight: 3000 } });
    const dear = rate({ id: 'dear', supplierId: 's2', hotel: { ...rate().hotel!, netRatePerRoomNight: 6000 } });
    const old = rate({ id: 'old', supplierId: 's1', validFrom: '2029-01-01', validTo: '2029-12-31' });
    const s2: SupplierLike = { ...sup, id: 's2', code: 'SUP-000002', businessName: 'Zed Stay' };
    const rows = compareRates([dear, old, cheap], new Map([['s1', sup], ['s2', s2]]), new Map(), { today: TODAY, window: w, rooms: 2, nights: 2 });
    expect(rows.map(r => r.rateId)).toEqual(['cheap', 'dear', 'old']);
    expect(rows[0].totalCost).toBe(12000); expect(rows[1].totalCost).toBe(24000);
    expect(rows[2]).toMatchObject({ eligible: false, totalCost: null }); expect(rows[2].reasons).toContain('expired');
    expect(rows[0].warnings.join(' ')).toMatch(/not confirmed availability/);
  });
});

describe('quotation integration: parsing, readiness, privacy', () => {
  const link = { supplierId: 'a'.repeat(24), supplierCode: 'SUP-000001', rateId: 'b'.repeat(24), rateVersion: 1, windowFrom: '2030-06-10', windowTo: '2030-06-12', importedAt: '2030-01-01T00:00:00.000Z' };
  const linked = () => { const d = JSON.parse(JSON.stringify(makeData())); d.hotels[0].source = 'verified_supplier'; d.hotels[0].supplierReference = 'SUP-000001 / SECRET-QUOTE-REF'; d.hotels[0].supplierLink = { ...link }; return d; };
  it('keeps a well-formed link and rejects malformed ones or links on non-supplier stays', () => {
    const ok = parseQuotationData(linked()); expect(ok.ok).toBe(true); if (ok.ok) expect(ok.value.hotels[0].supplierLink?.rateId).toBe('b'.repeat(24));
    const bad = linked(); bad.hotels[0].supplierLink.rateId = 'not-an-id'; expect(parseQuotationData(bad).ok).toBe(false);
    const manual = linked(); manual.hotels[0].source = 'manual_entry'; expect(parseQuotationData(manual).ok).toBe(false);
  });
  it('readiness: link window must match nights and sit inside the trip', () => {
    const run = (from: string, to: string) => { const d = linked(); d.hotels[0].supplierLink.windowFrom = from; d.hotels[0].supplierLink.windowTo = to; const parsed = parseQuotationData(d); if (!parsed.ok) throw new Error(parsed.errors.join()); const pr = priceQuotationData(parsed.value); return readinessErrors(parsed.value, pr.ok ? pr.value : null, '2030-01-01').join(' | '); };
    expect(run('2030-06-10', '2030-06-12')).not.toMatch(/supplier rate/);                       // 3 nights, inside 06-10..06-14
    expect(run('2030-06-10', '2030-06-11')).toMatch(/different number of nights/);
    expect(run('2030-07-01', '2030-07-03')).toMatch(/outside the trip dates/);
  });
  it('supplier cost, reference, link and contact never reach the customer view, PDF, WhatsApp or email', () => {
    const d = linked(); d.hotels[0].supplierRatePerRoomNight = 4321.5; const parsed = parseQuotationData(d); if (!parsed.ok) throw new Error(parsed.errors.join());
    const priced = priceQuotationData(parsed.value); if (!priced.ok) throw new Error(priced.errors.join());
    const view = buildCustomerView({ quotationNumber: 'QT-2030-000001', revision: 1, issueDate: '2030-01-02', data: parsed.value, pricing: priced.value });
    const pdf = Buffer.from(renderQuotationPdf(view)).toString('latin1');
    const text = [JSON.stringify(view), pdf, buildWhatsAppMessage(view), JSON.stringify(buildQuotationEmail(view))].join('\n');
    for (const s of ['SECRET-QUOTE-REF', 'SUP-000001', 'supplierLink', 'b'.repeat(24), 'a'.repeat(24), '4321.5']) expect(text, s).not.toContain(s);
  });
});
