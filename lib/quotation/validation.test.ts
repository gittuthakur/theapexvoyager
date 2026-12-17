import { describe, expect, it } from 'vitest';
import { parseQuotationData, priceQuotationData, readinessErrors } from './validation';
import { makeData } from './fixtures';

const clone = () => JSON.parse(JSON.stringify(makeData()));
const errors = (raw: unknown) => { const r = parseQuotationData(raw); return r.ok ? [] : r.errors; };

describe('server-side input validation', () => {
  it('accepts a complete quotation', () => { expect(parseQuotationData(clone()).ok).toBe(true); });
  it('drops unknown/untrusted keys such as client totals and status', () => {
    const raw = clone(); raw.customerTotal = 1; raw.status = 'accepted'; raw.pricing = { customerTotal: 1 }; raw.hotels[0].customerTotal = 5;
    const r = parseQuotationData(raw);
    expect(r.ok && JSON.stringify(r.value)).not.toMatch(/customerTotal|accepted/);
  });
  it('rejects negative and invalid numbers and bad enums', () => {
    const a = clone(); a.hotels[0].supplierRatePerRoomNight = -10; expect(errors(a).join()).toMatch(/rate/);
    const b = clone(); b.trip.adults = 0; expect(errors(b).join()).toMatch(/Adults/);
    const c = clone(); c.trip.tripType = 'teleport'; expect(errors(c).join()).toMatch(/Trip type/);
    const d = clone(); d.trip.startDate = '2030-13-40'; expect(errors(d).join()).toMatch(/start date/);
    expect(errors(null)[0]).toMatch(/object required/);
  });
  it('requires a customer name and sane contact format', () => {
    const a = clone(); a.customer.name = '  '; expect(errors(a).join()).toMatch(/Customer name/);
    const b = clone(); b.customer.email = 'not-an-email'; expect(errors(b).join()).toMatch(/Email/);
  });
  it('strips control characters from text', () => {
    const a = clone(); a.customer.name = 'Anu\u0000bis'; const r = parseQuotationData(a);
    expect(r.ok && r.value.customer.name).toBe('Anu bis');
  });
  it('rejects bad multi-city dates and a day referencing an unknown hotel', () => {
    const a = clone(); a.stops[1].arrivalDate = '2030-06-11'; expect(errors(a).join()).toMatch(/overlaps/);
    const b = clone(); b.days[0].hotelLineId = 'nope'; expect(errors(b).join()).toMatch(/unknown hotel/);
  });
});

describe('stay source integrity', () => {
  it('confirmed availability needs a verified supplier property with a reference', () => {
    const a = clone(); a.hotels[0].availability = 'confirmed_by_supplier'; expect(errors(a).join()).toMatch(/confirmed availability/);
    const b = clone(); Object.assign(b.hotels[0], { source: 'verified_supplier', supplierReference: 'REF-1', availability: 'confirmed_by_supplier' }); expect(errors(b)).toEqual([]);
    const c = clone(); c.hotels[0].source = 'verified_supplier'; expect(errors(c).join()).toMatch(/supplier reference/);
  });
  it('a catalogue listing can never be parsed as confirmed', () => {
    const a = clone(); a.hotels[0].source = 'catalogue_listing'; a.hotels[0].supplierReference = 'X'; a.hotels[0].availability = 'confirmed_by_supplier';
    expect(errors(a).join()).toMatch(/confirmed availability/);
  });
});

describe('transport and services', () => {
  it('defaults legacy transport lines with no availability field to unconfirmed', () => {
    const legacy = clone();
    delete legacy.transport[0].availability;
    const parsed = parseQuotationData(legacy);
    expect(parsed.ok && parsed.value.transport[0].availability).toBe('not_confirmed');
  });
  it('requires a supplier reference before transport can be marked confirmed', () => {
    const a = clone(); a.transport[0].availability = 'confirmed_by_supplier';
    expect(errors(a).join()).toMatch(/confirmed availability requires a supplier reference/i);
    const b = clone(); b.transport[0].availability = 'confirmed_by_supplier'; b.transport[0].supplierReference = 'CAB-REF-1';
    expect(errors(b)).toEqual([]);
    const c = clone(); c.transport[0].availability = 'not-available';
    expect(errors(c).join()).toMatch(/transport 1 availability/i);
  });

  it('self-drive and bike rental need real supplier inventory', () => {
    const a = clone(); a.transport[0].vehicleCategory = 'Bike rental'; expect(errors(a).join()).toMatch(/supplier inventory/);
    a.transport[0].supplierReference = 'INV-9'; expect(errors(a)).toEqual([]);
  });
  it('rejects services the business cannot arrange and unapproved "other"', () => {
    const a = clone(); a.services[0].label = 'Local guide for Spiti'; expect(errors(a).join()).toMatch(/currently arrange/);
    const b = clone(); b.services[0].label = 'Paragliding'; expect(errors(b).join()).toMatch(/currently arrange/);
    const c = clone(); c.services[0].category = 'other'; c.services[0].approved = false; expect(errors(c).join()).toMatch(/approved/);
    c.services[0].approved = true; expect(errors(c)).toEqual([]);
  });
});

describe('readiness gate', () => {
  const today = '2030-01-01';
  it('passes a complete, profitable quotation', () => {
    const d = makeData(); const p = priceQuotationData(d);
    expect(p.ok && readinessErrors(d, p.value, today)).toEqual([]);
  });
  it('blocks missing pricing, past validity and below-cost selling', () => {
    const d = makeData();
    expect(readinessErrors(d, null, today).join()).toMatch(/Pricing/);
    d.customerContent.validUntil = '2029-12-31';
    const p = priceQuotationData(d);
    expect(p.ok && readinessErrors(d, p.value, today).join()).toMatch(/validity/);
    const e = makeData(); e.hotels[0].customerPrice = 1; e.transport[0].customerPrice = 1; e.services[0].customerPrice = 1; e.pricingConfig.mode = 'line_prices';
    const q = priceQuotationData(e);
    expect(q.ok && readinessErrors(e, q.value, today).join()).toMatch(/below supplier cost/);
  });
  it('blocks incomplete trips', () => {
    const d = makeData({ days: [], stops: [] }); const p = priceQuotationData(d);
    expect(p.ok).toBe(true);
    expect(p.ok ? readinessErrors(d, p.value, today).join() : '').toMatch(/itinerary day/);
  });
});
