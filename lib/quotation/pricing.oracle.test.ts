import { describe, expect, it } from 'vitest';
import { calculateQuotePricing } from './pricing';
import { makeData } from './fixtures';
import type { PricingConfig } from './types';

/**
 * Independent oracle: a second, separately written implementation (BigInt, exact rational arithmetic with
 * explicit half-up rounding) compared with the production engine over many seeded random inputs.
 */
const paise = (x: number) => BigInt(Math.round(x * 100));
const halfUp = (num: bigint, den: bigint) => (num * 2n + den) / (den * 2n); // num,den >= 0
function oracle(d: ReturnType<typeof makeData>, cfg: PricingConfig) {
  let cost = 0n;
  for (const h of d.hotels) cost += BigInt(h.rooms) * BigInt(h.nights) * paise(h.supplierRatePerRoomNight);
  for (const t of d.transport) {
    const rate = paise(t.supplierRate); const v = BigInt(t.vehicleCount); const days = BigInt(t.days);
    cost += v * (t.rateBasis === 'fixed' ? rate : days * rate) + halfUp(BigInt(Math.round(t.extraKm * 1000)) * paise(t.extraKmRate), 1000n) + v * days * paise(t.driverAllowancePerDay) + paise(t.parkingTollTotal);
  }
  for (const s of d.services) cost += halfUp(BigInt(Math.round(s.quantity * 1000)) * paise(s.unitCost), 1000n);
  for (const e of d.otherExpenses) cost += paise(e.cost);
  const charges = d.additionalCharges.reduce((n, c) => n + paise(c.amount), 0n);
  const margin = cfg.marginType === 'percentage' ? halfUp(cost * BigInt(Math.round(cfg.marginValue * 100)), 10000n) : paise(cfg.marginValue);
  const subtotal = cost + margin + charges;
  const discount = cfg.discountType === 'percentage' ? halfUp(subtotal * BigInt(Math.round(cfg.discountValue * 100)), 10000n) : cfg.discountType === 'fixed' ? paise(cfg.discountValue) : 0n;
  const taxable = subtotal - discount;
  let tax = 0n;
  if (cfg.taxMode === 'excluded') for (const r of cfg.taxRules) tax += halfUp(taxable * BigInt(Math.round(r.ratePercent * 100)), 10000n);
  if (cfg.taxMode === 'included') { const R = BigInt(Math.round(cfg.taxRules.reduce((n, r) => n + r.ratePercent, 0) * 100)); tax = taxable - halfUp(taxable * 10000n, 10000n + R); }
  const before = cfg.taxMode === 'excluded' ? taxable + tax : taxable;
  const step = BigInt(cfg.rounding.step) * 100n;
  const total = cfg.rounding.mode === 'nearest' ? halfUp(before, step) * step : cfg.rounding.mode === 'up' ? ((before + step - 1n) / step) * step : before;
  const net = total - tax; const profit = net - cost;
  return { cost, margin, subtotal, discount, tax, total, profit };
}

let seed = 123456789; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
const money = () => Math.round(rnd() * 2_000_000) / 100;       // 0..20000.00
const m2 = (v: number) => Math.round(v * 100) / 100;
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];

describe('pricing engine vs independent BigInt oracle (2000 seeded cases)', () => {
  it('matches exactly for cost, margin, subtotal, discount, tax, total and profit', () => {
    let compared = 0;
    for (let i = 0; i < 2000; i++) {
      const d = makeData();
      d.hotels = Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, k) => ({ ...makeData().hotels[0], id: `h${k}`, rooms: 1 + Math.floor(rnd() * 4), nights: 1 + Math.floor(rnd() * 6), supplierRatePerRoomNight: money() }));
      d.transport = Array.from({ length: Math.floor(rnd() * 3) }, (_, k) => ({ ...makeData().transport[0], id: `t${k}`, vehicleCount: 1 + Math.floor(rnd() * 3), days: 1 + Math.floor(rnd() * 8), rateBasis: pick(['per_day', 'fixed'] as const), supplierRate: money(), extraKm: Math.floor(rnd() * 500), extraKmRate: Math.round(rnd() * 3000) / 100, driverAllowancePerDay: m2(money() / 20), parkingTollTotal: m2(money() / 10) }));
      d.services = Array.from({ length: Math.floor(rnd() * 3) }, (_, k) => ({ ...makeData().services[0], id: `s${k}`, quantity: Math.floor(rnd() * 20), unitCost: m2(money() / 10) }));
      d.otherExpenses = Array.from({ length: Math.floor(rnd() * 2) }, (_, k) => ({ id: `e${k}`, label: 'x', cost: money() }));
      d.additionalCharges = Array.from({ length: Math.floor(rnd() * 2) }, (_, k) => ({ id: `c${k}`, label: 'x', amount: m2(money() / 5) }));
      const taxMode = pick(['none', 'excluded', 'included'] as const);
      const cfg: PricingConfig = {
        mode: 'margin', marginType: pick(['percentage', 'fixed'] as const), marginValue: 0, discountType: pick(['none', 'percentage', 'fixed'] as const), discountValue: 0, taxMode,
        taxRules: taxMode === 'none' ? [] : Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, k) => ({ name: `T${k}`, ratePercent: Math.round(rnd() * 2800) / 100 })),
        rounding: { mode: pick(['none', 'nearest', 'up'] as const), step: pick([1, 10, 100] as const), }, priceDisplay: 'group'
      };
      cfg.marginValue = cfg.marginType === 'percentage' ? Math.round(rnd() * 4000) / 100 : m2(money() / 4);
      cfg.discountValue = cfg.discountType === 'percentage' ? Math.round(rnd() * 3000) / 100 : cfg.discountType === 'fixed' ? m2(money() / 20) : 0;
      const r = calculateQuotePricing({ hotels: d.hotels, transport: d.transport, services: d.services, otherExpenses: d.otherExpenses, additionalCharges: d.additionalCharges, config: cfg, adults: 2, children: 1 });
      const o = oracle(d, cfg);
      if (!r.ok) { expect(o.total <= 0n || o.discount > o.subtotal).toBe(true); continue; }
      const p = (n: number) => BigInt(Math.round(n * 100));
      expect({ cost: p(r.value.totalSupplierCost), margin: p(r.value.margin), subtotal: p(r.value.subtotal), discount: p(r.value.discount), tax: p(r.value.taxAmount), total: p(r.value.customerTotal), profit: p(r.value.grossProfit) }).toEqual(o);
      compared++;
    }
    expect(compared).toBeGreaterThan(1900);
  });
});
