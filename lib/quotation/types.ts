/**
 * Advanced Quotation Builder — shared types. INTERNAL data model.
 *
 * Everything under QuotationData.hotels/transport/services/otherExpenses/pricingConfig and the
 * computed `pricing` result is INTERNAL (supplier cost, margin, profit). Customer-facing output
 * (preview, PDF, WhatsApp, email) is produced ONLY through lib/quotation/customerView.ts, a
 * field-by-field allowlist projection. Never spread a quotation into a customer response.
 */

export const QUOTATION_STATUSES = ['draft', 'ready_for_review', 'shared', 'viewed', 'accepted', 'rejected', 'expired', 'converted'] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

export const TRIP_TYPES = ['one_way', 'round_trip', 'multi_city'] as const;
export type TripType = (typeof TRIP_TYPES)[number];

export const MEAL_PLANS = ['EP', 'CP', 'MAP', 'AP', 'none'] as const;
export type MealPlan = (typeof MEAL_PLANS)[number];

/** How a stay was sourced. Only `verified_supplier` may be presented as a partner property. */
export const STAY_SOURCES = ['verified_supplier', 'catalogue_listing', 'manual_entry'] as const;
export type StaySource = (typeof STAY_SOURCES)[number];

export const AVAILABILITY_STATUSES = ['not_confirmed', 'confirmed_by_supplier'] as const;
export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number];

export const VEHICLE_CATEGORIES = ['Sedan', 'SUV', 'Innova or equivalent', 'Tempo Traveller', 'Premium SUV', 'Mini Bus', 'Coach', 'Self-drive car', 'Bike rental', 'Other'] as const;
/** Categories that are only valid when a real supplier inventory reference is recorded. */
export const SUPPLIER_INVENTORY_ONLY_VEHICLES: readonly string[] = ['Self-drive car', 'Bike rental'];

export const SERVICE_CATEGORIES = ['meals', 'permits', 'transfers', 'sightseeing', 'other'] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

export interface QuoteCustomer { name: string; phone: string; email: string }

export interface QuoteTrip {
  tripType: TripType;
  adults: number;
  children: number;
  rooms: number;
  startingDestination: string;
  finalDestination: string;
  startDate: string; // ISO YYYY-MM-DD
  endDate: string;
  travelStyle: string;
  budgetRange: string;
  specialRequirements: string;
}

export interface QuoteStop { name: string; arrivalDate: string; departureDate: string }

export interface QuoteDay {
  dayNumber: number;
  date: string;
  startLocation: string;
  destination: string;
  route: string;
  /** Only ever displayed when `distanceVerified` is true. Never auto-filled. */
  distanceKm: number | null;
  durationText: string;
  distanceVerified: boolean;
  activities: string[];
  hotelLineId: string;
  mealPlan: MealPlan;
  transportDetails: string;
  /** Customer-facing. */
  description: string;
  /** INTERNAL — never leaves the admin boundary. */
  internalNotes: string;
}

export interface HotelLine {
  id: string;
  source: StaySource;
  propertyName: string;
  destination: string;
  roomCategory: string;
  rooms: number;
  nights: number;
  mealPlan: MealPlan;
  /** INTERNAL supplier cost per room per night (INR). */
  supplierRatePerRoomNight: number;
  /** Used only in `line_prices` pricing mode (INR, line total). */
  customerPrice: number | null;
  availability: AvailabilityStatus;
  supplierReference: string;
  supplierLink?: SupplierLink;
}

/**
 * INTERNAL link from a quotation line to a Supplier Management rate. Never customer-facing (the customer view is an
 * allowlist projection). When present, the SERVER derives the supplier-cost fields from the cited rate version.
 */
export interface SupplierLink {
  supplierId: string; supplierCode: string; rateId: string; rateVersion: number;
  /** Dates the rate was validated for (hotel: first..last night; transport: first..last day). */
  windowFrom: string; windowTo: string; availabilityId?: string; estimatedKm?: number; importedAt: string;
}

export interface TransportLine {
  id: string;
  vehicleCategory: string;
  vehicleCount: number;
  days: number;
  route: string;
  /** `per_day`: rate applies per vehicle per day. `fixed`: rate is the total per vehicle. */
  rateBasis: 'per_day' | 'fixed';
  supplierRate: number;
  extraKm: number;
  extraKmRate: number;
  driverAllowancePerDay: number;
  parkingTollTotal: number;
  customerPrice: number | null;
  /** Supplier confirmation is derived by the server for linked transport lines. */
  availability: AvailabilityStatus;
  supplierReference: string;
  supplierLink?: SupplierLink;
}

export interface ServiceLine {
  id: string;
  category: ServiceCategory;
  label: string;
  quantity: number;
  unitCost: number;
  customerPrice: number | null;
  /** `other` services must be explicitly approved as something the business can arrange. */
  approved: boolean;
  /** Shown to the customer as an inclusion when true. */
  customerVisible: boolean;
}

export interface ExpenseLine { id: string; label: string; cost: number }
export interface ChargeLine { id: string; label: string; amount: number }

export interface TaxRule { name: string; ratePercent: number }
export interface RoundingRule { mode: 'none' | 'nearest' | 'up'; step: 1 | 10 | 100 }

export interface PricingConfig {
  /** `margin`: selling = cost + margin + charges. `line_prices`: selling subtotal = sum of line customer prices. */
  mode: 'margin' | 'line_prices';
  marginType: 'percentage' | 'fixed';
  marginValue: number;
  discountType: 'none' | 'percentage' | 'fixed';
  discountValue: number;
  /** `excluded`: tax added on top. `included`: price already contains tax. `none`: no tax shown/applied. */
  taxMode: 'none' | 'excluded' | 'included';
  taxRules: TaxRule[];
  rounding: RoundingRule;
  /** Headline presentation on the customer document. */
  priceDisplay: 'group' | 'per_person';
}

export interface CustomerContent {
  inclusions: string[];
  exclusions: string[];
  paymentTerms: string;
  /** Included in customer output only when `approved` and text is non-empty. */
  cancellationPolicy: { approved: boolean; text: string };
  importantNotes: string[];
  /** ISO date; required before the quotation can be shared. */
  validUntil: string;
}

export interface QuotationData {
  customer: QuoteCustomer;
  trip: QuoteTrip;
  stops: QuoteStop[];
  days: QuoteDay[];
  hotels: HotelLine[];
  transport: TransportLine[];
  services: ServiceLine[];
  otherExpenses: ExpenseLine[];
  additionalCharges: ChargeLine[];
  pricingConfig: PricingConfig;
  customerContent: CustomerContent;
}

export interface PricingResult {
  /** All amounts in INR, 2 decimals. */
  hotelCost: number;
  transportCost: number;
  serviceCost: number;
  otherExpenseCost: number;
  totalSupplierCost: number;
  margin: number;
  additionalCharges: number;
  subtotal: number;
  discount: number;
  taxableAmount: number;
  taxMode: PricingConfig['taxMode'];
  taxBreakdown: Array<{ name: string; ratePercent: number; amount: number }>;
  taxAmount: number;
  totalBeforeRounding: number;
  roundingAdjustment: number;
  /** The customer quotation total (group price). */
  customerTotal: number;
  travellers: number;
  perPersonPrice: number;
  perPersonIsIndicative: boolean;
  /** Revenue excluding tax (tax is never profit). */
  netRevenue: number;
  grossProfit: number;
  grossMarginPercent: number;
  warnings: string[];
}

export type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };

/** Max JSON body for quotation save/create (a long itinerary exceeds the 20 KB CRM default). */
export const QUOTATION_MAX_BODY = 400_000;
