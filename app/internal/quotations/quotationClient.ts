import type { HotelLine, QuotationData, QuoteDay, ServiceLine, TransportLine } from '@/lib/quotation/types';

export const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12);
export const newKey = () => `qt-${crypto.randomUUID()}`;

export function blankQuotation(): QuotationData {
  return {
    customer: { name: '', phone: '', email: '' },
    trip: { tripType: 'round_trip', adults: 2, children: 0, rooms: 1, startingDestination: '', finalDestination: '', startDate: '', endDate: '', travelStyle: '', budgetRange: '', specialRequirements: '' },
    stops: [], days: [], hotels: [], transport: [], services: [], otherExpenses: [], additionalCharges: [],
    pricingConfig: { mode: 'margin', marginType: 'percentage', marginValue: 0, discountType: 'none', discountValue: 0, taxMode: 'none', taxRules: [], rounding: { mode: 'none', step: 1 }, priceDisplay: 'group' },
    customerContent: { inclusions: [], exclusions: [], paymentTerms: '', cancellationPolicy: { approved: false, text: '' }, importantNotes: [], validUntil: '' }
  };
}

export const blankDay = (): QuoteDay => ({ dayNumber: 1, date: '', startLocation: '', destination: '', route: '', distanceKm: null, durationText: '', distanceVerified: false, activities: [], hotelLineId: '', mealPlan: 'none', transportDetails: '', description: '', internalNotes: '' });
export const blankHotel = (over: Partial<HotelLine> = {}): HotelLine => ({ id: newId(), source: 'manual_entry', propertyName: '', destination: '', roomCategory: '', rooms: 1, nights: 1, mealPlan: 'none', supplierRatePerRoomNight: 0, customerPrice: null, availability: 'not_confirmed', supplierReference: '', ...over });
export const blankTransport = (): TransportLine => ({ id: newId(), vehicleCategory: 'SUV', vehicleCount: 1, days: 1, route: '', rateBasis: 'per_day', supplierRate: 0, extraKm: 0, extraKmRate: 0, driverAllowancePerDay: 0, parkingTollTotal: 0, customerPrice: null, availability: 'not_confirmed', supplierReference: '' });
export const blankService = (): ServiceLine => ({ id: newId(), category: 'transfers', label: '', quantity: 1, unitCost: 0, customerPrice: null, approved: true, customerVisible: true });

export interface ApiResult<T = any> { ok: boolean; status: number; data: T }
export async function api<T = any>(path: string, init: RequestInit & { key?: string } = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.key ? { 'idempotency-key': init.key } : {}) };
  try {
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: 'Network error. Check your connection and retry.' } as T };
  }
}
export const errorText = (r: ApiResult) => [r.data?.error, ...(Array.isArray(r.data?.details) ? r.data.details : [])].filter(Boolean).join(' — ') || 'Something went wrong';

export const STATUS_LABEL: Record<string, string> = { draft: 'Draft', ready_for_review: 'Ready for review', shared: 'Shared with customer', viewed: 'Viewed', accepted: 'Accepted', rejected: 'Rejected', expired: 'Expired', converted: 'Converted to booking' };
export const STATUS_TONE: Record<string, string> = { draft: 'bg-slate-100 text-slate-700', ready_for_review: 'bg-amber-100 text-amber-800', shared: 'bg-apex-100 text-apex-800', viewed: 'bg-sky-100 text-sky-800', accepted: 'bg-emerald-100 text-emerald-800', rejected: 'bg-rose-100 text-rose-800', expired: 'bg-slate-200 text-slate-600', converted: 'bg-emerald-600 text-white' };
export const inr = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`);
