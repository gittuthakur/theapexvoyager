import type { ChargeLine, ExpenseLine, HotelLine, PricingConfig, PricingResult, Result, ServiceLine, TransportLine } from './types';

/**
 * Deterministic quotation pricing engine. Pure: no I/O, no clock, no randomness.
 * All arithmetic is done in integer paise (1 INR = 100 paise) so results are exact and
 * repeatable; percentages are rounded half-up to the nearest paisa at each step.
 *
 * FORMULAS
 *   totalSupplierCost = hotel + transport + services + otherExpenses
 *   hotel     = rooms x nights x supplierRatePerRoomNight                       (per line)
 *   transport = vehicles x (days x rate | rate)                                  (per_day | fixed)
 *             + extraKm x extraKmRate + vehicles x days x driverAllowancePerDay + parkingTollTotal
 *   service   = quantity x unitCost
 *   mode "margin":      margin = cost x pct/100 | fixed;  subtotal = cost + margin + additionalCharges
 *   mode "line_prices": subtotal = sum(line customerPrice) + additionalCharges; margin = subtotal - cost
 *   discount  = subtotal x pct/100 | fixed  (never above subtotal)
 *   taxable   = subtotal - discount
 *   tax "excluded": each rule = taxable x rate/100 (rules are NOT compounded); total = taxable + tax
 *   tax "included": prices already contain tax; combined tax = taxable - taxable/(1 + sum(rates)/100),
 *                   split pro rata (remainder to the last rule); total = taxable
 *   tax "none":     no tax applied or shown
 *   rounding  applies to the final total only; the adjustment is reported separately
 *   netRevenue = total - tax (tax is never profit);  grossProfit = netRevenue - totalSupplierCost
 *   grossMarginPercent = grossProfit / netRevenue x 100 (2 dp; 0 when netRevenue is 0)
 *   perPerson = total / (adults + children), 2 dp half-up; indicative when it does not divide exactly
 *
 * No tax rate is assumed: tax applies only when the caller supplies explicit rules.
 */

export const MAX_LINE_AMOUNT_INR = 1e8;
export const MAX_MARGIN_PERCENT = 500;
const MAX_TOTAL_PAISE = 1e11;

const toPaise = (inr: number) => Math.round(inr * 100);
const fromPaise = (paise: number) => paise / 100;
/** paise x percent (2-decimal precision) -> paise, half-up. */
const pct = (paise: number, percent: number) => Math.round((paise * Math.round(percent * 100)) / 10000);

function validAmount(value: unknown, label: string, errors: string[], max = MAX_LINE_AMOUNT_INR): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) { errors.push(`${label}: must be a number between 0 and ${max}`); return 0; }
  if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) { errors.push(`${label}: at most 2 decimal places`); return 0; }
  return value;
}
function validCount(value: unknown, label: string, errors: string[], min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) { errors.push(`${label}: must be a whole number between ${min} and ${max}`); return min; }
  return value;
}

export function hotelLineCostPaise(line: HotelLine, errors: string[] = [], label = 'Hotel'): number {
  const rooms = validCount(line.rooms, `${label} rooms`, errors, 1, 50);
  const nights = validCount(line.nights, `${label} nights`, errors, 1, 60);
  return rooms * nights * toPaise(validAmount(line.supplierRatePerRoomNight, `${label} rate`, errors));
}
export function transportLineCostPaise(line: TransportLine, errors: string[] = [], label = 'Transport'): number {
  const vehicles = validCount(line.vehicleCount, `${label} vehicles`, errors, 1, 50);
  const days = validCount(line.days, `${label} days`, errors, 1, 60);
  const rate = toPaise(validAmount(line.supplierRate, `${label} rate`, errors));
  const base = vehicles * (line.rateBasis === 'fixed' ? rate : days * rate);
  const extra = Math.round(validAmount(line.extraKm, `${label} extra km`, errors, 100000) * toPaise(validAmount(line.extraKmRate, `${label} extra km rate`, errors)));
  const allowance = vehicles * days * toPaise(validAmount(line.driverAllowancePerDay, `${label} driver allowance`, errors));
  return base + extra + allowance + toPaise(validAmount(line.parkingTollTotal, `${label} parking/toll`, errors));
}
export function serviceLineCostPaise(line: ServiceLine, errors: string[] = [], label = 'Service'): number {
  return Math.round(validAmount(line.quantity, `${label} quantity`, errors, 10000) * toPaise(validAmount(line.unitCost, `${label} unit cost`, errors)));
}

export function calculateQuotePricing(input: {
  hotels: HotelLine[]; transport: TransportLine[]; services: ServiceLine[]; otherExpenses: ExpenseLine[]; additionalCharges: ChargeLine[];
  config: PricingConfig; adults: number; children: number;
}): Result<PricingResult> {
  const errors: string[] = [];
  const { config } = input;
  const travellers = validCount(input.adults, 'Adults', errors, 1, 100) + validCount(input.children, 'Children', errors, 0, 100);

  const hotel = input.hotels.reduce((sum, l, i) => sum + hotelLineCostPaise(l, errors, `Hotel ${i + 1}`), 0);
  const transport = input.transport.reduce((sum, l, i) => sum + transportLineCostPaise(l, errors, `Transport ${i + 1}`), 0);
  const services = input.services.reduce((sum, l, i) => sum + serviceLineCostPaise(l, errors, `Service ${i + 1}`), 0);
  const other = input.otherExpenses.reduce((sum, l, i) => sum + toPaise(validAmount(l.cost, `Expense ${i + 1}`, errors)), 0);
  const charges = input.additionalCharges.reduce((sum, l, i) => sum + toPaise(validAmount(l.amount, `Additional charge ${i + 1}`, errors)), 0);
  const totalCost = hotel + transport + services + other;

  const warnings: string[] = [];
  let margin = 0;
  let subtotal = 0;
  if (config.mode === 'line_prices') {
    let linesSum = 0;
    const priced: Array<[number | null, string]> = [
      ...input.hotels.map((l, i): [number | null, string] => [l.customerPrice, `Hotel ${i + 1} customer price`]),
      ...input.transport.map((l, i): [number | null, string] => [l.customerPrice, `Transport ${i + 1} customer price`]),
      ...input.services.map((l, i): [number | null, string] => [l.customerPrice, `Service ${i + 1} customer price`])
    ];
    for (const [value, label] of priced) {
      if (value === null || value === undefined) errors.push(`${label}: required in line-price mode`);
      else linesSum += toPaise(validAmount(value, label, errors));
    }
    subtotal = linesSum + charges;
    margin = subtotal - charges - totalCost;
  } else {
    if (config.marginType === 'percentage') {
      const percent = typeof config.marginValue === 'number' && Number.isFinite(config.marginValue) ? config.marginValue : NaN;
      if (!(percent >= 0 && percent <= MAX_MARGIN_PERCENT)) errors.push(`Margin percentage: must be between 0 and ${MAX_MARGIN_PERCENT}`);
      else margin = pct(totalCost, percent);
    } else if (config.marginType === 'fixed') {
      margin = toPaise(validAmount(config.marginValue, 'Fixed margin', errors));
    } else errors.push('Margin type: invalid');
    subtotal = totalCost + margin + charges;
  }

  let discount = 0;
  if (config.discountType === 'percentage') {
    if (!(typeof config.discountValue === 'number' && config.discountValue >= 0 && config.discountValue <= 100)) errors.push('Discount percentage: must be between 0 and 100');
    else discount = pct(subtotal, config.discountValue);
  } else if (config.discountType === 'fixed') {
    discount = toPaise(validAmount(config.discountValue, 'Fixed discount', errors));
    if (discount > subtotal) errors.push('Discount cannot exceed the subtotal');
  } else if (config.discountType !== 'none') errors.push('Discount type: invalid');

  const taxable = subtotal - discount;

  if (!Array.isArray(config.taxRules) || config.taxRules.length > 5) errors.push('Tax rules: at most 5');
  const rules = Array.isArray(config.taxRules) ? config.taxRules : [];
  for (const [i, rule] of rules.entries()) {
    if (typeof rule?.name !== 'string' || !rule.name.trim() || rule.name.length > 40) errors.push(`Tax rule ${i + 1}: name required`);
    if (typeof rule?.ratePercent !== 'number' || !(rule.ratePercent >= 0 && rule.ratePercent <= 100)) errors.push(`Tax rule ${i + 1}: rate must be between 0 and 100`);
  }
  if (config.taxMode !== 'none' && config.taxMode !== 'excluded' && config.taxMode !== 'included') errors.push('Tax mode: invalid');
  if (config.taxMode !== 'none' && rules.length === 0) errors.push('Tax mode requires at least one tax rule (no tax rate is ever assumed)');
  if (config.priceDisplay !== 'group' && config.priceDisplay !== 'per_person') errors.push('Price display: invalid');
  if (!['none', 'nearest', 'up'].includes(config.rounding?.mode) || ![1, 10, 100].includes(config.rounding?.step)) errors.push('Rounding: invalid');

  if (errors.length) return { ok: false, errors: [...new Set(errors)] };

  const taxBreakdown: PricingResult['taxBreakdown'] = [];
  let tax = 0;
  if (config.taxMode === 'excluded') {
    for (const rule of rules) { const amount = pct(taxable, rule.ratePercent); taxBreakdown.push({ name: rule.name.trim(), ratePercent: rule.ratePercent, amount: fromPaise(amount) }); tax += amount; }
  } else if (config.taxMode === 'included') {
    const combined = rules.reduce((sum, r) => sum + r.ratePercent, 0);
    const totalTax = taxable - Math.round((taxable * 100) / (100 + combined));
    let allocated = 0;
    rules.forEach((rule, i) => {
      const amount = i === rules.length - 1 ? totalTax - allocated : combined === 0 ? 0 : Math.round((totalTax * rule.ratePercent) / combined);
      allocated += amount;
      taxBreakdown.push({ name: rule.name.trim(), ratePercent: rule.ratePercent, amount: fromPaise(amount) });
    });
    tax = totalTax;
  }

  const beforeRounding = config.taxMode === 'excluded' ? taxable + tax : taxable;
  const stepPaise = config.rounding.step * 100;
  const total = config.rounding.mode === 'nearest' ? Math.round(beforeRounding / stepPaise) * stepPaise
    : config.rounding.mode === 'up' ? Math.ceil(beforeRounding / stepPaise) * stepPaise : beforeRounding;

  if (total <= 0) return { ok: false, errors: ['Customer total must be greater than zero'] };
  if (total > MAX_TOTAL_PAISE) return { ok: false, errors: ['Customer total exceeds the supported maximum'] };

  const netRevenue = total - tax;
  const grossProfit = netRevenue - totalCost;
  const grossMarginPercent = netRevenue > 0 ? Math.round((grossProfit * 10000) / netRevenue) / 100 : 0;
  if (totalCost === 0) warnings.push('NO_SUPPLIER_COST');
  if (grossProfit < 0) warnings.push('SELLING_BELOW_COST');

  return {
    ok: true,
    value: {
      hotelCost: fromPaise(hotel), transportCost: fromPaise(transport), serviceCost: fromPaise(services), otherExpenseCost: fromPaise(other),
      totalSupplierCost: fromPaise(totalCost), margin: fromPaise(margin), additionalCharges: fromPaise(charges), subtotal: fromPaise(subtotal),
      discount: fromPaise(discount), taxableAmount: fromPaise(taxable), taxMode: config.taxMode, taxBreakdown, taxAmount: fromPaise(tax),
      totalBeforeRounding: fromPaise(beforeRounding), roundingAdjustment: fromPaise(total - beforeRounding), customerTotal: fromPaise(total),
      travellers, perPersonPrice: fromPaise(Math.round(total / travellers)), perPersonIsIndicative: total % travellers !== 0,
      netRevenue: fromPaise(netRevenue), grossProfit: fromPaise(grossProfit), grossMarginPercent, warnings
    }
  };
}
