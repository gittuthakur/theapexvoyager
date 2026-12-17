import { hotelLineCostPaise, transportLineCostPaise } from '@/lib/quotation/pricing';
import type { HotelLine, TransportLine } from '@/lib/quotation/types';
import type { AvailabilityState, DateRange, RateInput } from './types';

/**
 * Pure rate rules. A supplier rate NEVER implies availability, and an expired / archived / blacked-out / partially
 * covering rate is never "current". All dates are ISO YYYY-MM-DD strings (lexicographic compare is chronological).
 */
export interface RateRecordLike extends RateInput { id: string; supplierId: string; status: 'active' | 'archived'; recordVersion: number }
export interface SupplierLike { id: string; code: string; businessName: string; status: 'active' | 'inactive' | 'archived'; properties: Array<{ id: string; name: string; destination: string }> }
export interface Window { from: string; to: string }

export const MAX_AVAILABILITY_AGE_DAYS = 7;
const DAY = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const addDaysISO = (iso: string, days: number) => new Date(toMs(iso) + days * DAY).toISOString().slice(0, 10);
export const daysBetweenInclusive = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / DAY) + 1;
export const rangesOverlap = (a: { from: string; to: string }, b: { from: string; to: string }) => a.from <= b.to && b.from <= a.to;
/** Hotel stay of `nights` nights starting `from`: the last night is `from + nights - 1` (check-out day is not a night). */
export const hotelWindow = (from: string, nights: number): Window => ({ from, to: addDaysISO(from, Math.max(1, nights) - 1) });
/** Transport used `days` calendar days starting `from`. */
export const transportWindow = (from: string, days: number): Window => ({ from, to: addDaysISO(from, Math.max(1, days) - 1) });

export type IneligibleReason = 'supplier_inactive' | 'archived' | 'expired' | 'outside_validity' | 'partial_coverage' | 'blackout';
export const REASON_TEXT: Record<IneligibleReason, string> = {
  supplier_inactive: 'Supplier is not active', archived: 'Rate is archived', expired: 'Rate has expired', outside_validity: 'Stay is outside the rate validity',
  partial_coverage: 'Rate covers only part of the stay — split the stay across seasons', blackout: 'Stay overlaps a blackout date'
};

export function evaluateRate(rate: Pick<RateRecordLike, 'status' | 'validFrom' | 'validTo' | 'blackoutDates'>, window: Window, today: string, supplierStatus: SupplierLike['status'] = 'active'): { eligible: boolean; reasons: IneligibleReason[] } {
  const reasons: IneligibleReason[] = [];
  if (supplierStatus !== 'active') reasons.push('supplier_inactive');
  if (rate.status !== 'active') reasons.push('archived');
  if (rate.validTo < today) reasons.push('expired');
  else if (window.to < rate.validFrom || window.from > rate.validTo) reasons.push('outside_validity');
  else if (window.from < rate.validFrom || window.to > rate.validTo) reasons.push('partial_coverage');
  if (rate.blackoutDates.some((b: DateRange) => rangesOverlap(b, window))) reasons.push('blackout');
  return { eligible: reasons.length === 0, reasons };
}

/** Same logical rate (property+room+occupancy+meal, or vehicle+basis+route) — used to forbid overlapping validity. */
export const rateKey = (r: Pick<RateRecordLike, 'supplierId' | 'kind' | 'hotel' | 'transport'>) => (r.kind === 'hotel' && r.hotel
  ? [r.supplierId, 'h', r.hotel.propertyId, r.hotel.roomCategory, r.hotel.occupancy, r.hotel.mealPlan]
  : [r.supplierId, 't', r.transport?.quoteCategory, r.transport?.categoryLabel, r.transport?.vehicleModel, r.transport?.rateBasis, r.transport?.route]).join('|').toLowerCase();

/** Seasonal selection: the single active rate of this key that fully covers the window and is not expired/blacked-out. */
export function selectSeasonalRate<T extends RateRecordLike>(candidates: T[], key: string, window: Window, today: string): T | null {
  const hits = candidates.filter(r => rateKey(r) === key && evaluateRate(r, window, today).eligible);
  return hits.sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null;
}

export function effectiveAvailability(rec: { status: AvailabilityState; lastCheckedAt?: Date | string | null; holdUntil?: string; windowFrom?: string; windowTo?: string } | null, today: string, now = new Date()): { status: AvailabilityState; stale: boolean; holdExpired: boolean } {
  if (!rec) return { status: 'not_checked', stale: false, holdExpired: false };
  const holdExpired = rec.status === 'temporarily_held' && !!rec.holdUntil && rec.holdUntil < today;
  const checked = rec.lastCheckedAt ? new Date(rec.lastCheckedAt).getTime() : 0;
  const stale = (rec.status === 'available' || rec.status === 'temporarily_held') && now.getTime() - checked > MAX_AVAILABILITY_AGE_DAYS * DAY;
  return { status: holdExpired ? 'not_checked' : rec.status, stale, holdExpired };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const supplierRef = (s: Pick<SupplierLike, 'code'>, rate: Pick<RateInput, 'supplierReference'>) => (rate.supplierReference ? `${s.code} / ${rate.supplierReference}` : s.code).slice(0, 100);

export interface AvailabilityLike { id: string; status: AvailabilityState; confirmationReference?: string; windowFrom: string; windowTo: string; lastCheckedAt?: Date | string | null; holdUntil?: string }
const covers = (a: AvailabilityLike | null, w: Window) => !!a && a.windowFrom <= w.from && a.windowTo >= w.to;

/** Fields the SERVER derives for a hotel line linked to a supplier rate. The client can never set these. */
export function deriveHotelFields(rate: RateRecordLike, supplier: SupplierLike, avail: AvailabilityLike | null, window: Window, today: string): Pick<HotelLine, 'source' | 'propertyName' | 'destination' | 'roomCategory' | 'mealPlan' | 'supplierRatePerRoomNight' | 'availability' | 'supplierReference'> | null {
  if (!rate.hotel) return null;
  const property = supplier.properties.find(p => p.id === rate.hotel!.propertyId);
  if (!property) return null;
  const eff = effectiveAvailability(avail, today);
  const confirmed = eff.status === 'confirmed' && covers(avail, window) && !!avail?.confirmationReference;
  return { source: 'verified_supplier', propertyName: property.name, destination: rate.destination, roomCategory: rate.hotel.roomCategory, mealPlan: rate.hotel.mealPlan, supplierRatePerRoomNight: rate.hotel.netRatePerRoomNight, availability: confirmed ? 'confirmed_by_supplier' : 'not_confirmed', supplierReference: supplierRef(supplier, rate) };
}

export function deriveTransportFields(
  rate: RateRecordLike,
  supplier: SupplierLike,
  estimatedKm: number | null,
  availability: AvailabilityLike | null = null,
  window?: Window,
  today = new Date().toISOString().slice(0, 10)
): Pick<TransportLine, 'vehicleCategory' | 'rateBasis' | 'supplierRate' | 'extraKmRate' | 'driverAllowancePerDay' | 'supplierReference' | 'availability'> & { error?: string } | null {
  const t = rate.transport; if (!t) return null;
  const confirmed = !!window
    && effectiveAvailability(availability, today).status === 'confirmed'
    && covers(availability, window)
    && !!availability?.confirmationReference;
  const base = {
    vehicleCategory: t.quoteCategory,
    extraKmRate: t.extraKmRate,
    driverAllowancePerDay: t.driverAllowancePerDay,
    supplierReference: supplierRef(supplier, rate),
    availability: confirmed ? 'confirmed_by_supplier' as const : 'not_confirmed' as const
  };
  if (t.rateBasis === 'per_day') return { ...base, rateBasis: 'per_day', supplierRate: t.ratePerDay ?? 0 };
  if (t.rateBasis === 'fixed_route') return { ...base, rateBasis: 'fixed', supplierRate: t.fixedRouteAmount ?? 0 };
  if (!estimatedKm || estimatedKm <= 0) return { ...base, rateBasis: 'fixed', supplierRate: 0, error: 'A per-km rate needs an estimated distance' };
  return { ...base, rateBasis: 'fixed', supplierRate: r2((t.ratePerKm ?? 0) * estimatedKm) };
}

export interface CompareContext { today: string; window: Window; rooms?: number; nights?: number; vehicles?: number; days?: number; estimatedKm?: number | null }
export interface CompareRow { rateId: string; supplierId: string; supplierCode: string; supplierName: string; kind: 'hotel' | 'transport'; label: string; seasonLabel: string; validFrom: string; validTo: string; availability: { status: AvailabilityState; stale: boolean; holdExpired: boolean; confirmationReference?: string; availabilityId?: string }; totalCost: number | null; eligible: boolean; reasons: IneligibleReason[]; warnings: string[] }

/** Compares candidate rates for one window. Ineligible rates are returned with reasons but are never priced as current. */
export function compareRates(rates: RateRecordLike[], suppliers: Map<string, SupplierLike>, availability: Map<string, AvailabilityLike | null>, ctx: CompareContext): CompareRow[] {
  const rows = rates.map((rate): CompareRow | null => {
    const supplier = suppliers.get(rate.supplierId); if (!supplier) return null;
    const ev = evaluateRate(rate, ctx.window, ctx.today, supplier.status);
    const avail = availability.get(rate.id) ?? null;
    const eff = effectiveAvailability(covers(avail, ctx.window) ? avail : null, ctx.today);
    const warnings: string[] = [];
    if (eff.status !== 'confirmed') warnings.push('A rate is not confirmed availability');
    if (eff.stale) warnings.push(`Availability last checked more than ${MAX_AVAILABILITY_AGE_DAYS} days ago`);
    if (eff.holdExpired) warnings.push('The temporary hold has expired');
    let totalCost: number | null = null; let label = '';
    if (rate.kind === 'hotel' && rate.hotel) {
      const prop = supplier.properties.find(p => p.id === rate.hotel!.propertyId);
      label = `${prop?.name ?? 'Property'} · ${rate.hotel.roomCategory} · ${rate.hotel.occupancy} · ${rate.hotel.mealPlan}`;
      const f = deriveHotelFields(rate, supplier, avail, ctx.window, ctx.today);
      if (f && ev.eligible) totalCost = hotelLineCostPaise({ rooms: ctx.rooms ?? 1, nights: ctx.nights ?? 1, supplierRatePerRoomNight: f.supplierRatePerRoomNight } as HotelLine) / 100;
    } else if (rate.transport) {
      label = `${rate.transport.categoryLabel}${rate.transport.vehicleModel ? ` · ${rate.transport.vehicleModel}` : ''} · ${rate.transport.seating} seats · ${rate.transport.rateBasis.replace('_', ' ')}${rate.transport.route ? ` · ${rate.transport.route}` : ''}`;
      const f = deriveTransportFields(rate, supplier, ctx.estimatedKm ?? null, avail, ctx.window, ctx.today);
      if (f?.error) warnings.push(f.error);
      else if (f && ev.eligible) totalCost = transportLineCostPaise({ vehicleCount: ctx.vehicles ?? 1, days: ctx.days ?? 1, rateBasis: f.rateBasis, supplierRate: f.supplierRate, extraKm: 0, extraKmRate: f.extraKmRate, driverAllowancePerDay: f.driverAllowancePerDay, parkingTollTotal: rate.transport.tollParkingPerTrip } as TransportLine) / 100;
    }
    return { rateId: rate.id, supplierId: rate.supplierId, supplierCode: supplier.code, supplierName: supplier.businessName, kind: rate.kind, label, seasonLabel: rate.seasonLabel, validFrom: rate.validFrom, validTo: rate.validTo, availability: { ...eff, ...(avail?.confirmationReference && eff.status === 'confirmed' ? { confirmationReference: avail.confirmationReference } : {}), ...(avail ? { availabilityId: avail.id } : {}) }, totalCost, eligible: ev.eligible && totalCost !== null, reasons: ev.reasons, warnings };
  }).filter((r): r is CompareRow => r !== null);
  return rows.sort((a, b) => Number(b.eligible) - Number(a.eligible) || (a.totalCost ?? Infinity) - (b.totalCost ?? Infinity) || a.supplierName.localeCompare(b.supplierName));
}

export const newLineId = () => globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12);
