import { siteConfig } from '@/config/site.config';
import { tripDuration } from './itinerary';
import type { MealPlan, PricingResult, QuotationData } from './types';

/**
 * The ONLY path from an internal quotation to anything a customer can see (preview, PDF,
 * WhatsApp text, email). It is a field-by-field allowlist: it never spreads or forwards an
 * internal object, so supplier rates, margin, profit, rounding adjustments, supplier
 * references and internal notes cannot be carried across by accident.
 */

export interface CustomerQuotationView {
  agency: { name: string; tagline: string; phone: string; email: string; website: string };
  reference: string;
  issueDate: string;
  validUntil: string;
  customer: { name: string };
  trip: { tripTypeLabel: string; route: string; startDate: string; endDate: string; nights: number; days: number; adults: number; children: number; rooms: number; travelStyle: string; specialRequirements: string };
  stops: Array<{ name: string; arrivalDate: string; departureDate: string }>;
  itinerary: Array<{ dayNumber: number; date: string; destination: string; startLocation: string; route: string; distance: string; activities: string[]; stay: string; meals: string; transport: string; description: string }>;
  stays: Array<{ property: string; destination: string; roomCategory: string; rooms: number; nights: number; meals: string; availabilityNote: string }>;
  transport: Array<{ vehicle: string; count: number; days: number; route: string; availabilityNote: string }>;
  services: string[];
  inclusions: string[];
  exclusions: string[];
  price: {
    headlineLabel: string;
    headlineAmount: number;
    groupTotal: number;
    perPerson: number;
    perPersonIsIndicative: boolean;
    travellers: number;
    lines: Array<{ label: string; amount: number }>;
    taxNote: string;
  };
  paymentTerms: string;
  cancellationPolicy: string;
  importantNotes: string[];
  disclaimer: string;
}

const MEAL_LABEL: Record<MealPlan, string> = { EP: 'Room only', CP: 'Breakfast', MAP: 'Breakfast and dinner', AP: 'All meals', none: 'Not included' };
const TRIP_LABEL = { one_way: 'One Way', round_trip: 'Round Trip', multi_city: 'Multi City' } as const;
const FORBIDDEN_KEY = /supplier|margin|profit|internal|unitcost|rateperroom|customerprice|rounding/i;

export function buildCustomerView(input: { quotationNumber: string; revision: number; issueDate: string; data: QuotationData; pricing: PricingResult }): CustomerQuotationView {
  const { data, pricing } = input;
  const duration = tripDuration(data.trip.startDate, data.trip.endDate) ?? { nights: 0, days: 0 };
  const hotelNames = new Map(data.hotels.map(h => [h.id, `${h.propertyName}${h.destination ? `, ${h.destination}` : ''}`]));
  const route = [data.trip.startingDestination, ...data.stops.map(s => s.name), data.trip.tripType === 'round_trip' ? data.trip.startingDestination : data.trip.finalDestination].filter((v, i, a) => v && v !== a[i - 1]).join(' → ');
  const lines: Array<{ label: string; amount: number }> = [];
  if (pricing.discount > 0) { lines.push({ label: 'Package price before discount', amount: pricing.subtotal }); lines.push({ label: 'Discount', amount: -pricing.discount }); }
  if (pricing.taxMode === 'excluded') for (const t of pricing.taxBreakdown) lines.push({ label: `${t.name} (${t.ratePercent}%)`, amount: t.amount });
  const taxNote = pricing.taxMode === 'excluded' ? 'Taxes are shown separately and added to the package price.'
    : pricing.taxMode === 'included' ? `Price is inclusive of ${pricing.taxBreakdown.map(t => `${t.name} ${t.ratePercent}%`).join(', ')}.` : 'Tax treatment is not itemised in this quotation.';
  const display = data.pricingConfig.priceDisplay;
  const cancel = data.customerContent.cancellationPolicy;

  const view: CustomerQuotationView = {
    agency: { name: siteConfig.name, tagline: siteConfig.tagline, phone: siteConfig.contactPhone, email: siteConfig.contactEmail, website: siteConfig.url },
    reference: input.revision > 1 ? `${input.quotationNumber} (Revision ${input.revision})` : input.quotationNumber,
    issueDate: input.issueDate,
    validUntil: data.customerContent.validUntil,
    customer: { name: data.customer.name },
    trip: { tripTypeLabel: TRIP_LABEL[data.trip.tripType], route, startDate: data.trip.startDate, endDate: data.trip.endDate, nights: duration.nights, days: duration.days, adults: data.trip.adults, children: data.trip.children, rooms: data.trip.rooms, travelStyle: data.trip.travelStyle, specialRequirements: data.trip.specialRequirements },
    stops: data.stops.map(s => ({ name: s.name, arrivalDate: s.arrivalDate, departureDate: s.departureDate })),
    itinerary: data.days.map(d => ({
      dayNumber: d.dayNumber, date: d.date, destination: d.destination, startLocation: d.startLocation, route: d.route,
      distance: d.distanceVerified && d.distanceKm !== null ? `${d.distanceKm} km${d.durationText ? ` · approx. ${d.durationText}` : ''}` : '',
      activities: [...d.activities], stay: hotelNames.get(d.hotelLineId) ?? '', meals: d.mealPlan === 'none' ? '' : MEAL_LABEL[d.mealPlan], transport: d.transportDetails, description: d.description
    })),
    stays: data.hotels.map(h => ({ property: h.propertyName, destination: h.destination, roomCategory: h.roomCategory, rooms: h.rooms, nights: h.nights, meals: MEAL_LABEL[h.mealPlan], availabilityNote: h.availability === 'confirmed_by_supplier' ? 'Availability confirmed by supplier at the time of quotation' : 'Availability to be confirmed' })),
    transport: data.transport.map(t => ({ vehicle: t.vehicleCategory, count: t.vehicleCount, days: t.days, route: t.route, availabilityNote: t.availability === 'confirmed_by_supplier' ? 'Availability confirmed by supplier at the time of quotation' : 'Availability to be confirmed' })),
    services: data.services.filter(s => s.customerVisible).map(s => s.label),
    inclusions: [...data.customerContent.inclusions],
    exclusions: [...data.customerContent.exclusions],
    price: {
      headlineLabel: display === 'per_person' ? 'Price per person' : 'Total package price (group)',
      headlineAmount: display === 'per_person' ? pricing.perPersonPrice : pricing.customerTotal,
      groupTotal: pricing.customerTotal, perPerson: pricing.perPersonPrice, perPersonIsIndicative: pricing.perPersonIsIndicative, travellers: pricing.travellers, lines, taxNote
    },
    paymentTerms: data.customerContent.paymentTerms,
    cancellationPolicy: cancel.approved ? cancel.text : '',
    importantNotes: [...data.customerContent.importantNotes],
    disclaimer: 'This quotation is not a booking confirmation. Prices and availability are subject to change until confirmed in writing, and this quotation is valid only until the date shown.'
  };
  assertCustomerSafe(view);
  return view;
}

/** Defence in depth: fail closed if an internal-looking key ever reaches a customer view. */
export function assertCustomerSafe(value: unknown, path = 'view'): void {
  if (Array.isArray(value)) { value.forEach((v, i) => assertCustomerSafe(v, `${path}[${i}]`)); return; }
  if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { if (FORBIDDEN_KEY.test(k)) throw new Error(`Internal field "${k}" reached a customer view at ${path}`); assertCustomerSafe(v, `${path}.${k}`); }
}

export const formatInr = (amount: number, symbol = 'Rs. ') => `${amount < 0 ? '-' : ''}${symbol}${Math.abs(amount).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;
