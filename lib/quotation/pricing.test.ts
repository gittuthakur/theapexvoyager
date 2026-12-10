import { describe, expect, it } from 'vitest';
import { calculateQuotePricing } from './pricing';
import { baseConfig, makeData } from './fixtures';
import type { PricingConfig } from './types';

const run = (config: Partial<PricingConfig> = {}, patch: Partial<ReturnType<typeof makeData>> = {}) => {
  const d = makeData(patch);
  return calculateQuotePricing({ hotels: d.hotels, transport: d.transport, services: d.services, otherExpenses: d.otherExpenses, additionalCharges: d.additionalCharges, config: { ...baseConfig, ...config }, adults: d.trip.adults, children: d.trip.children });
};
const ok = (r: ReturnType<typeof run>) => { if (!r.ok) throw new Error(r.errors.join('; ')); return r.value; };

describe('internal cost calculation', () => {
  it('sums hotel + transport + services + other expenses exactly', () => {
    const p = ok(run());
    expect(p.hotelCost).toBe(30000);            // 2 rooms x 3 nights x 5000
    expect(p.transportCost).toBe(16000);        // 4d x 3000 + 100km x 12 + 4d x 500 + 800
    expect(p.serviceCost).toBe(2500);           // 10 x 250
    expect(p.otherExpenseCost).toBe(1000);
    expect(p.totalSupplierCost).toBe(49500);
  });
  it('fixed-basis transport ignores days', () => {
    const d = makeData(); d.transport[0] = { ...d.transport[0], rateBasis: 'fixed', supplierRate: 9000, extraKm: 0, driverAllowancePerDay: 0, parkingTollTotal: 0, vehicleCount: 2 };
    const p = ok(calculateQuotePricing({ ...d, config: baseConfig, adults: 2, children: 0 }));
    expect(p.transportCost).toBe(18000);
  });
});

describe('margin and selling price', () => {
  it('percentage margin: cost 49500 + 10% + 500 charges', () => {
    const p = ok(run());
    expect(p.margin).toBe(4950);
    expect(p.subtotal).toBe(54950);
    expect(p.customerTotal).toBe(54950);
    expect(p.grossProfit).toBe(5450);        // revenue 54950 - cost 49500 (additional charges are revenue)
    expect(p.grossMarginPercent).toBe(9.92); // 5450/54950
  });
  it('fixed margin', () => {
    const p = ok(run({ marginType: 'fixed', marginValue: 7000 }));
    expect(p.margin).toBe(7000);
    expect(p.customerTotal).toBe(57000);
  });
  it('line_prices mode derives margin from line customer prices', () => {
    const d = makeData(); d.hotels[0].customerPrice = 36000; d.transport[0].customerPrice = 20000; d.services[0].customerPrice = 3000;
    const p = ok(calculateQuotePricing({ ...d, config: { ...baseConfig, mode: 'line_prices' }, adults: 2, children: 0 }));
    expect(p.subtotal).toBe(59500);              // 36000+20000+3000+500
    expect(p.margin).toBe(9500);                 // line prices 59000 - cost 49500
    expect(p.grossProfit).toBe(10000);           // revenue 59500 - cost 49500 (charges are revenue)
  });
  it('line_prices mode requires every line to carry a customer price', () => {
    const r = run({ mode: 'line_prices' });
    expect(r.ok).toBe(false);
  });
  it('flags selling below cost', () => {
    const d = makeData(); d.hotels[0].customerPrice = 1; d.transport[0].customerPrice = 1; d.services[0].customerPrice = 1;
    const p = ok(calculateQuotePricing({ ...d, config: { ...baseConfig, mode: 'line_prices' }, adults: 2, children: 0 }));
    expect(p.warnings).toContain('SELLING_BELOW_COST');
    expect(p.grossProfit).toBeLessThan(0);
  });
});

describe('per-person vs group price', () => {
  it('divides by adults+children and marks inexact results indicative', () => {
    const p = ok(run({ marginType: 'fixed', marginValue: 0 })); // total 50000, 4 travellers
    expect(p.travellers).toBe(4);
    expect(p.perPersonPrice).toBe(12500);
    expect(p.perPersonIsIndicative).toBe(false);
    const q = ok(run({ marginType: 'fixed', marginValue: 1 })); // 50001 / 4
    expect(q.perPersonPrice).toBe(12500.25);
    expect(q.perPersonIsIndicative).toBe(false);
    const r = ok(run({ marginType: 'fixed', marginValue: 0.01 })); // 5000001 paise / 4
    expect(r.perPersonIsIndicative).toBe(true);
  });
});

describe('discounts', () => {
  it('percentage discount applies to the subtotal', () => {
    const p = ok(run({ discountType: 'percentage', discountValue: 10 }));
    expect(p.discount).toBe(5495);
    expect(p.customerTotal).toBe(49455);
  });
  it('fixed discount applies and cannot exceed the subtotal', () => {
    expect(ok(run({ discountType: 'fixed', discountValue: 1000 })).customerTotal).toBe(53950);
    expect(run({ discountType: 'fixed', discountValue: 99999 }).ok).toBe(false);
  });
  it('rejects discounts over 100% and a 100% discount (zero total)', () => {
    expect(run({ discountType: 'percentage', discountValue: 101 }).ok).toBe(false);
    expect(run({ discountType: 'percentage', discountValue: 100 }).ok).toBe(false);
  });
});

describe('tax configuration', () => {
  const gst: PricingConfig['taxRules'] = [{ name: 'GST', ratePercent: 5 }];
  it('never assumes tax: mode none adds nothing', () => {
    const p = ok(run());
    expect(p.taxAmount).toBe(0);
    expect(p.taxBreakdown).toEqual([]);
  });
  it('requires explicit rules when a tax mode is set', () => {
    expect(run({ taxMode: 'excluded', taxRules: [] }).ok).toBe(false);
  });
  it('excluded: added on top of the taxable amount; tax is not profit', () => {
    const p = ok(run({ taxMode: 'excluded', taxRules: gst }));
    expect(p.taxAmount).toBe(2747.5);
    expect(p.customerTotal).toBe(57697.5);
    expect(p.netRevenue).toBe(54950);
    expect(p.grossProfit).toBe(5450);
  });
  it('excluded: multiple rules are summed, not compounded', () => {
    const p = ok(run({ taxMode: 'excluded', taxRules: [{ name: 'A', ratePercent: 2.5 }, { name: 'B', ratePercent: 2.5 }] }));
    expect(p.taxAmount).toBe(2747.5);
  });
  it('included: tax is extracted from the price, total unchanged', () => {
    const p = ok(run({ taxMode: 'included', taxRules: [{ name: 'GST', ratePercent: 5 }] }));
    expect(p.customerTotal).toBe(54950);
    expect(p.taxAmount).toBe(2616.67); // 54950 - 54950/1.05
    expect(p.netRevenue).toBeCloseTo(52333.33, 2);
  });
  it('included: split across rules sums exactly to the extracted tax', () => {
    const p = ok(run({ taxMode: 'included', taxRules: [{ name: 'A', ratePercent: 2.5 }, { name: 'B', ratePercent: 2.5 }] }));
    expect(Math.round(p.taxBreakdown.reduce((s, t) => s + t.amount, 0) * 100)).toBe(Math.round(p.taxAmount * 100));
  });
  it('rejects invalid tax rates', () => {
    expect(run({ taxMode: 'excluded', taxRules: [{ name: 'X', ratePercent: -1 }] }).ok).toBe(false);
    expect(run({ taxMode: 'excluded', taxRules: [{ name: 'X', ratePercent: 101 }] }).ok).toBe(false);
  });
});

describe('rounding', () => {
  it('rounds the final total up/nearest and reports the adjustment', () => {
    const up = ok(run({ marginType: 'fixed', marginValue: 1234.5, rounding: { mode: 'up', step: 100 } }));
    expect(up.totalBeforeRounding).toBe(51234.5 + 0); // 49500+1234.5+500
    expect(up.customerTotal).toBe(51300);
    expect(up.roundingAdjustment).toBe(65.5);
    const near = ok(run({ marginType: 'fixed', marginValue: 1234.5, rounding: { mode: 'nearest', step: 10 } }));
    expect(near.customerTotal).toBe(51230);
    expect(near.roundingAdjustment).toBe(-4.5);
  });
});

describe('invalid and negative pricing is rejected', () => {
  it('negative / NaN / over-limit amounts', () => {
    for (const bad of [-1, NaN, Infinity, 1e9]) {
      const d = makeData(); d.hotels[0].supplierRatePerRoomNight = bad;
      expect(calculateQuotePricing({ ...d, config: baseConfig, adults: 2, children: 0 }).ok).toBe(false);
    }
    const d = makeData(); d.otherExpenses[0].cost = -5;
    expect(calculateQuotePricing({ ...d, config: baseConfig, adults: 2, children: 0 }).ok).toBe(false);
    const e = makeData(); e.additionalCharges[0].amount = -5;
    expect(calculateQuotePricing({ ...e, config: baseConfig, adults: 2, children: 0 }).ok).toBe(false);
  });
  it('negative or absurd margin, fractional paise, zero adults', () => {
    expect(run({ marginValue: -1 }).ok).toBe(false);
    expect(run({ marginValue: 501 }).ok).toBe(false);
    expect(run({ marginType: 'fixed', marginValue: 1.005 }).ok).toBe(false);
    const d = makeData();
    expect(calculateQuotePricing({ ...d, config: baseConfig, adults: 0, children: 2 }).ok).toBe(false);
  });
  it('is deterministic', () => {
    expect(run()).toEqual(run());
  });
});
