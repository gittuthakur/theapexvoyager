import { randomUUID } from 'node:crypto';
import { isValidCalendarDateISO } from '@/lib/dateValidation';
import { tripDuration, validateDays, validateStops } from './itinerary';
import { calculateQuotePricing, MAX_LINE_AMOUNT_INR } from './pricing';
import { daysBetweenInclusive } from '@/lib/supplier/rates';
import {
  AVAILABILITY_STATUSES, MEAL_PLANS, SERVICE_CATEGORIES, STAY_SOURCES, SUPPLIER_INVENTORY_ONLY_VEHICLES, TRIP_TYPES, VEHICLE_CATEGORIES,
  type PricingResult, type QuotationData, type Result, type SupplierLink
} from './types';

/** Services the business cannot currently arrange must never be quoted or advertised. */
export const UNAVAILABLE_SERVICE_PATTERN = /local guide|tour guide|trek guide|adventure (activit|sport)|paraglid|rafting|bungee|skiing|zorb|scuba/i;

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export class Collector {
  errors: string[] = [];
  text(v: unknown, label: string, max: number, required = false): string {
    if (v === undefined || v === null) v = '';
    if (typeof v !== 'string') { this.errors.push(`${label}: must be text`); return ''; }
    const out = v.replace(CONTROL, ' ').replace(/[ \t]+/g, ' ').trim();
    if (out.length > max) { this.errors.push(`${label}: at most ${max} characters`); return out.slice(0, max); }
    if (required && !out) this.errors.push(`${label}: required`);
    return out;
  }
  int(v: unknown, label: string, min: number, max: number): number {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) { this.errors.push(`${label}: whole number ${min}-${max}`); return min; }
    return v;
  }
  num(v: unknown, label: string, min = 0, max = MAX_LINE_AMOUNT_INR): number {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) { this.errors.push(`${label}: number ${min}-${max}`); return min; }
    return v;
  }
  nullableNum(v: unknown, label: string): number | null { return v === null || v === undefined || v === '' ? null : this.num(v, label); }
  oneOf<T extends string>(v: unknown, choices: readonly T[], label: string, fallback: T): T {
    if (typeof v === 'string' && (choices as readonly string[]).includes(v)) return v as T;
    this.errors.push(`${label}: invalid option`); return fallback;
  }
  date(v: unknown, label: string, allowEmpty = true): string {
    if (v === '' || v === undefined || v === null) { if (!allowEmpty) this.errors.push(`${label}: required`); return ''; }
    if (typeof v !== 'string' || !isValidCalendarDateISO(v)) { this.errors.push(`${label}: invalid date`); return ''; }
    return v;
  }
  list(v: unknown, label: string, max: number): unknown[] {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > max) { this.errors.push(`${label}: at most ${max} items`); return []; }
    return v;
  }
  id(v: unknown): string { return typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : randomUUID().slice(0, 12); }
  obj(v: unknown, label: string): Obj { if (isObj(v)) return v; this.errors.push(`${label}: object required`); return {}; }
}

const HEX24 = /^[a-f\d]{24}$/i;
/** Optional INTERNAL supplier link. Shape only; the service layer verifies it against the database. */
function parseLink(c: Collector, v: unknown, label: string): SupplierLink | undefined {
  if (v === undefined || v === null) return undefined;
  const o = c.obj(v, `${label} supplier link`);
  const supplierId = c.text(o.supplierId, `${label} supplier`, 24, true); const rateId = c.text(o.rateId, `${label} rate`, 24, true);
  if ((supplierId && !HEX24.test(supplierId)) || (rateId && !HEX24.test(rateId))) c.errors.push(`${label}: invalid supplier link`);
  const windowFrom = c.date(o.windowFrom, `${label} link window start`, false); const windowTo = c.date(o.windowTo, `${label} link window end`, false);
  if (windowFrom && windowTo && windowTo < windowFrom) c.errors.push(`${label}: invalid supplier link window`);
  const availabilityId = c.text(o.availabilityId, `${label} availability`, 24);
  if (availabilityId && !HEX24.test(availabilityId)) c.errors.push(`${label}: invalid availability link`);
  const estimatedKm = o.estimatedKm === undefined || o.estimatedKm === null ? undefined : c.num(o.estimatedKm, `${label} estimated km`, 0, 100000);
  return {
    supplierId, supplierCode: c.text(o.supplierCode, `${label} supplier code`, 20), rateId, rateVersion: c.int(o.rateVersion, `${label} rate version`, 1, 100000), windowFrom, windowTo,
    ...(availabilityId ? { availabilityId } : {}), ...(estimatedKm !== undefined ? { estimatedKm } : {}), importedAt: c.text(o.importedAt, `${label} imported at`, 40)
  };
}

/**
 * Strict allowlist parser. Unknown keys (including any client-supplied totals/prices/status) are dropped,
 * never trusted. Drafts may be incomplete (empty dates etc.); readiness is checked separately.
 */
export function parseQuotationData(raw: unknown): Result<QuotationData> {
  const c = new Collector();
  const root = c.obj(raw, 'Quotation');
  const cu = c.obj(root.customer, 'Customer');
  const tr = c.obj(root.trip, 'Trip');
  const pc = c.obj(root.pricingConfig, 'Pricing');
  const cc = c.obj(root.customerContent, 'Customer content');

  const customer = { name: c.text(cu.name, 'Customer name', 200, true), phone: c.text(cu.phone, 'Phone', 30), email: c.text(cu.email, 'Email', 200) };
  if (customer.phone && !/^[+\d\s().-]{7,30}$/.test(customer.phone)) c.errors.push('Phone: invalid format');
  if (customer.email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(customer.email)) c.errors.push('Email: invalid format');

  const trip = {
    tripType: c.oneOf(tr.tripType, TRIP_TYPES, 'Trip type', 'round_trip'),
    adults: c.int(tr.adults, 'Adults', 1, 100), children: c.int(tr.children ?? 0, 'Children', 0, 100), rooms: c.int(tr.rooms, 'Rooms', 1, 50),
    startingDestination: c.text(tr.startingDestination, 'Starting destination', 120), finalDestination: c.text(tr.finalDestination, 'Final destination', 120),
    startDate: c.date(tr.startDate, 'Travel start date'), endDate: c.date(tr.endDate, 'Travel end date'),
    travelStyle: c.text(tr.travelStyle, 'Travel style', 100), budgetRange: c.text(tr.budgetRange, 'Budget range', 100),
    specialRequirements: c.text(tr.specialRequirements, 'Special requirements', 2000)
  };
  if (trip.startDate && trip.endDate && !tripDuration(trip.startDate, trip.endDate)) c.errors.push('Travel end date must be on or after the start date (max 90 nights)');

  const stops = c.list(root.stops, 'Stops', 4).map((s, i) => { const o = c.obj(s, `Stop ${i + 1}`); return { name: c.text(o.name, `Stop ${i + 1} name`, 120), arrivalDate: c.date(o.arrivalDate, `Stop ${i + 1} arrival`), departureDate: c.date(o.departureDate, `Stop ${i + 1} departure`) }; });

  const days = c.list(root.days, 'Days', 90).map((d, i) => {
    const o = c.obj(d, `Day ${i + 1}`); const L = `Day ${i + 1}`;
    const distanceKm = c.nullableNum(o.distanceKm, `${L} distance`);
    return {
      dayNumber: c.int(o.dayNumber, `${L} number`, 1, 90), date: c.date(o.date, `${L} date`), startLocation: c.text(o.startLocation, `${L} start`, 120), destination: c.text(o.destination, `${L} destination`, 120),
      route: c.text(o.route, `${L} route`, 300), distanceKm, durationText: c.text(o.durationText, `${L} duration`, 60), distanceVerified: o.distanceVerified === true && distanceKm !== null,
      activities: c.list(o.activities, `${L} activities`, 20).map((a, j) => c.text(a, `${L} activity ${j + 1}`, 200)).filter(Boolean),
      hotelLineId: c.text(o.hotelLineId, `${L} hotel`, 40), mealPlan: c.oneOf(o.mealPlan ?? 'none', MEAL_PLANS, `${L} meal plan`, 'none'),
      transportDetails: c.text(o.transportDetails, `${L} transport`, 300), description: c.text(o.description, `${L} description`, 2000), internalNotes: c.text(o.internalNotes, `${L} internal notes`, 2000)
    };
  });

  const hotels = c.list(root.hotels, 'Hotels', 30).map((h, i) => {
    const o = c.obj(h, `Hotel ${i + 1}`); const L = `Hotel ${i + 1}`;
    const source = c.oneOf(o.source ?? 'manual_entry', STAY_SOURCES, `${L} source`, 'manual_entry');
    const supplierReference = c.text(o.supplierReference, `${L} supplier reference`, 100);
    let availability = c.oneOf(o.availability ?? 'not_confirmed', AVAILABILITY_STATUSES, `${L} availability`, 'not_confirmed');
    // Availability can only be "confirmed" for a verified supplier property that carries a supplier reference.
    if (availability === 'confirmed_by_supplier' && (source !== 'verified_supplier' || !supplierReference)) { c.errors.push(`${L}: confirmed availability requires a verified supplier property and a supplier reference`); availability = 'not_confirmed'; }
    if (source === 'verified_supplier' && !supplierReference) c.errors.push(`${L}: verified supplier property requires a supplier reference`);
    const supplierLink = parseLink(c, o.supplierLink, L);
    if (supplierLink && source !== 'verified_supplier') c.errors.push(`${L}: a supplier-linked stay must be a verified supplier property`);
    return {
      id: c.id(o.id), source, propertyName: c.text(o.propertyName, `${L} name`, 200, true), destination: c.text(o.destination, `${L} destination`, 120), roomCategory: c.text(o.roomCategory, `${L} room category`, 100),
      rooms: c.int(o.rooms, `${L} rooms`, 1, 50), nights: c.int(o.nights, `${L} nights`, 1, 60), mealPlan: c.oneOf(o.mealPlan ?? 'none', MEAL_PLANS, `${L} meal plan`, 'none'),
      supplierRatePerRoomNight: c.num(o.supplierRatePerRoomNight, `${L} rate`), customerPrice: c.nullableNum(o.customerPrice, `${L} customer price`), availability, supplierReference, ...(supplierLink ? { supplierLink } : {})
    };
  });

  const transport = c.list(root.transport, 'Transport', 30).map((t, i) => {
    const o = c.obj(t, `Transport ${i + 1}`); const L = `Transport ${i + 1}`;
    const vehicleCategory = c.oneOf(o.vehicleCategory, VEHICLE_CATEGORIES, `${L} vehicle`, 'Other');
    const supplierReference = c.text(o.supplierReference, `${L} supplier reference`, 100);
    if (SUPPLIER_INVENTORY_ONLY_VEHICLES.includes(vehicleCategory) && !supplierReference) c.errors.push(`${L}: ${vehicleCategory} is only quotable from real supplier inventory — supplier reference required`);
    const supplierLink = parseLink(c, o.supplierLink, L);
    let availability = c.oneOf(o.availability ?? 'not_confirmed', AVAILABILITY_STATUSES, `${L} availability`, 'not_confirmed');
    if (availability === 'confirmed_by_supplier' && !supplierReference) { c.errors.push(`${L}: confirmed availability requires a supplier reference`); availability = 'not_confirmed'; }
    return {
      id: c.id(o.id), vehicleCategory, vehicleCount: c.int(o.vehicleCount, `${L} vehicles`, 1, 50), days: c.int(o.days, `${L} days`, 1, 60), route: c.text(o.route, `${L} route`, 300),
      rateBasis: c.oneOf(o.rateBasis ?? 'per_day', ['per_day', 'fixed'] as const, `${L} rate basis`, 'per_day'), supplierRate: c.num(o.supplierRate, `${L} rate`),
      extraKm: c.num(o.extraKm ?? 0, `${L} extra km`, 0, 100000), extraKmRate: c.num(o.extraKmRate ?? 0, `${L} extra km rate`), driverAllowancePerDay: c.num(o.driverAllowancePerDay ?? 0, `${L} driver allowance`),
      parkingTollTotal: c.num(o.parkingTollTotal ?? 0, `${L} parking/toll`), customerPrice: c.nullableNum(o.customerPrice, `${L} customer price`), availability, supplierReference, ...(supplierLink ? { supplierLink } : {})
    };
  });

  const services = c.list(root.services, 'Services', 40).map((s, i) => {
    const o = c.obj(s, `Service ${i + 1}`); const L = `Service ${i + 1}`;
    const category = c.oneOf(o.category, SERVICE_CATEGORIES, `${L} category`, 'other');
    const label = c.text(o.label, `${L} label`, 200, true);
    if (UNAVAILABLE_SERVICE_PATTERN.test(label)) c.errors.push(`${L}: local guides and adventure activities are not services the business can currently arrange`);
    const approved = o.approved === true;
    if (category === 'other' && !approved) c.errors.push(`${L}: "other" services must be explicitly approved as arrangeable`);
    return { id: c.id(o.id), category, label, quantity: c.num(o.quantity, `${L} quantity`, 0, 10000), unitCost: c.num(o.unitCost, `${L} unit cost`), customerPrice: c.nullableNum(o.customerPrice, `${L} customer price`), approved, customerVisible: o.customerVisible !== false };
  });

  const otherExpenses = c.list(root.otherExpenses, 'Other expenses', 30).map((e, i) => { const o = c.obj(e, `Expense ${i + 1}`); return { id: c.id(o.id), label: c.text(o.label, `Expense ${i + 1} label`, 200, true), cost: c.num(o.cost, `Expense ${i + 1} cost`) }; });
  const additionalCharges = c.list(root.additionalCharges, 'Additional charges', 20).map((e, i) => { const o = c.obj(e, `Charge ${i + 1}`); return { id: c.id(o.id), label: c.text(o.label, `Charge ${i + 1} label`, 200, true), amount: c.num(o.amount, `Charge ${i + 1} amount`) }; });

  const rounding = c.obj(pc.rounding ?? { mode: 'none', step: 1 }, 'Rounding');
  const pricingConfig = {
    mode: c.oneOf(pc.mode ?? 'margin', ['margin', 'line_prices'] as const, 'Pricing mode', 'margin'),
    marginType: c.oneOf(pc.marginType ?? 'percentage', ['percentage', 'fixed'] as const, 'Margin type', 'percentage'),
    marginValue: c.num(pc.marginValue ?? 0, 'Margin value', 0, 1e8),
    discountType: c.oneOf(pc.discountType ?? 'none', ['none', 'percentage', 'fixed'] as const, 'Discount type', 'none'),
    discountValue: c.num(pc.discountValue ?? 0, 'Discount value', 0, 1e8),
    taxMode: c.oneOf(pc.taxMode ?? 'none', ['none', 'excluded', 'included'] as const, 'Tax mode', 'none'),
    taxRules: c.list(pc.taxRules, 'Tax rules', 5).map((r, i) => { const o = c.obj(r, `Tax rule ${i + 1}`); return { name: c.text(o.name, `Tax rule ${i + 1} name`, 40, true), ratePercent: c.num(o.ratePercent, `Tax rule ${i + 1} rate`, 0, 100) }; }),
    rounding: { mode: c.oneOf(rounding.mode, ['none', 'nearest', 'up'] as const, 'Rounding mode', 'none'), step: (([1, 10, 100] as const).find(s => s === rounding.step) ?? 1) as 1 | 10 | 100 },
    priceDisplay: c.oneOf(pc.priceDisplay ?? 'group', ['group', 'per_person'] as const, 'Price display', 'group')
  };

  const cancel = c.obj(cc.cancellationPolicy ?? { approved: false, text: '' }, 'Cancellation policy');
  const customerContent = {
    inclusions: c.list(cc.inclusions, 'Inclusions', 40).map((x, i) => c.text(x, `Inclusion ${i + 1}`, 300)).filter(Boolean),
    exclusions: c.list(cc.exclusions, 'Exclusions', 40).map((x, i) => c.text(x, `Exclusion ${i + 1}`, 300)).filter(Boolean),
    paymentTerms: c.text(cc.paymentTerms, 'Payment terms', 2000),
    cancellationPolicy: { approved: cancel.approved === true, text: c.text(cancel.text, 'Cancellation policy', 3000) },
    importantNotes: c.list(cc.importantNotes, 'Important notes', 20).map((x, i) => c.text(x, `Note ${i + 1}`, 500)).filter(Boolean),
    validUntil: c.date(cc.validUntil, 'Valid until')
  };

  // Structural itinerary checks only once the dates are usable (drafts may omit them).
  if (trip.startDate && trip.endDate && tripDuration(trip.startDate, trip.endDate)) {
    c.errors.push(...validateDays(trip, days));
    if (stops.length) c.errors.push(...validateStops(trip, stops));
  }
  const hotelIds = new Set(hotels.map(h => h.id));
  days.forEach((d, i) => { if (d.hotelLineId && !hotelIds.has(d.hotelLineId)) c.errors.push(`Day ${i + 1}: references an unknown hotel line`); });

  if (c.errors.length) return { ok: false, errors: [...new Set(c.errors)] };
  return { ok: true, value: { customer, trip, stops, days, hotels, transport, services, otherExpenses, additionalCharges, pricingConfig, customerContent } };
}

/** Server-side authoritative pricing. Client-supplied totals are never read. */
export const priceQuotationData = (data: QuotationData): Result<PricingResult> =>
  calculateQuotePricing({ hotels: data.hotels, transport: data.transport, services: data.services, otherExpenses: data.otherExpenses, additionalCharges: data.additionalCharges, config: data.pricingConfig, adults: data.trip.adults, children: data.trip.children });

/** Gate for Draft -> Ready for Review (and therefore for sharing). */
export function readinessErrors(data: QuotationData, pricing: PricingResult | null, today: string): string[] {
  const e: string[] = [];
  if (!data.customer.phone && !data.customer.email) e.push('Customer phone or email is required');
  const d = tripDuration(data.trip.startDate, data.trip.endDate);
  if (!d) e.push('Valid travel start and end dates are required');
  if (!data.trip.startingDestination || !data.trip.finalDestination) e.push('Starting and final destinations are required');
  if (d && data.trip.startDate < today) e.push('Travel start date is in the past');
  if (!data.days.length) e.push('Add at least one itinerary day');
  if (!data.stops.length) e.push('Add at least one destination stop');
  if (!pricing) e.push('Pricing is incomplete or invalid');
  else if (pricing.warnings.includes('SELLING_BELOW_COST')) e.push('Selling price is below supplier cost — adjust margin or discount');
  // Supplier-linked lines must be priced for dates inside the trip and for the same number of nights/days.
  const inTrip = (from: string, to: string) => !d || (from >= data.trip.startDate && to <= data.trip.endDate);
  data.hotels.forEach((h, i) => { const l = h.supplierLink; if (!l) return; if (daysBetweenInclusive(l.windowFrom, l.windowTo) !== h.nights) e.push(`Stay ${i + 1}: supplier rate was checked for a different number of nights — re-import the rate`); if (!inTrip(l.windowFrom, l.windowTo)) e.push(`Stay ${i + 1}: supplier rate dates are outside the trip dates — re-import the rate`); });
  data.transport.forEach((t, i) => { const l = t.supplierLink; if (!l) return; if (daysBetweenInclusive(l.windowFrom, l.windowTo) !== t.days) e.push(`Transport ${i + 1}: supplier rate was checked for a different number of days — re-import the rate`); if (!inTrip(l.windowFrom, l.windowTo)) e.push(`Transport ${i + 1}: supplier rate dates are outside the trip dates — re-import the rate`); });
  if (!data.customerContent.validUntil) e.push('Quotation validity date is required');
  else if (data.customerContent.validUntil < today) e.push('Quotation validity date has passed');
  if (data.customerContent.cancellationPolicy.approved && !data.customerContent.cancellationPolicy.text) e.push('Approved cancellation policy needs text');
  return e;
}
