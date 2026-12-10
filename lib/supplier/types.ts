/** Supplier Management — shared INTERNAL types. Nothing here is ever customer-facing. */
export const SUPPLIER_TYPES = ['hotel', 'taxi', 'transport', 'self_drive', 'bike_rental', 'other'] as const;
export type SupplierType = (typeof SUPPLIER_TYPES)[number];
export const SUPPLIER_TYPE_LABEL: Record<SupplierType, string> = { hotel: 'Hotel', taxi: 'Taxi', transport: 'Transport', self_drive: 'Self-drive', bike_rental: 'Bike rental', other: 'Other' };
export const TRANSPORT_SUPPLIER_TYPES: readonly SupplierType[] = ['taxi', 'transport', 'self_drive', 'bike_rental'];

export const SUPPLIER_STATUSES = ['active', 'inactive', 'archived'] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

export const AVAILABILITY_STATES = ['not_checked', 'inquiry_sent', 'available', 'unavailable', 'temporarily_held', 'confirmed'] as const;
export type AvailabilityState = (typeof AVAILABILITY_STATES)[number];
export const AVAILABILITY_LABEL: Record<AvailabilityState, string> = { not_checked: 'Not checked', inquiry_sent: 'Inquiry sent', available: 'Available', unavailable: 'Unavailable', temporarily_held: 'Temporarily held', confirmed: 'Confirmed' };

export const OCCUPANCIES = ['single', 'double', 'triple', 'quad'] as const;
export type Occupancy = (typeof OCCUPANCIES)[number];

export const TRANSPORT_RATE_BASES = ['per_day', 'per_km', 'fixed_route'] as const;
export type TransportRateBasis = (typeof TRANSPORT_RATE_BASES)[number];

export const EVENT_KINDS = ['enquiry_sent', 'availability_response', 'confirmed', 'cancelled', 'note'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export interface RoomCategory { name: string; maxOccupancy: number }
export interface SupplierProperty { id: string; name: string; destination: string; location: string; /** Optional reference to a public catalogue slug. The catalogue itself is never modified or trusted as supplier data. */ catalogueSlug: string; roomCategories: RoomCategory[] }
export interface SupplierDocument { label: string; reference: string }
export interface SupplierGst { number: string; legalName: string }

export interface SupplierInput {
  businessName: string; type: SupplierType; contactPerson: string; phone: string; email: string; address: string;
  operatingLocations: string[]; serviceAreas: string[]; gst: SupplierGst | null; documents: SupplierDocument[]; internalNotes: string; properties: SupplierProperty[];
}

export interface DateRange { from: string; to: string; reason: string }
export interface HotelTerms {
  propertyId: string; roomCategory: string; occupancy: Occupancy; mealPlan: 'EP' | 'CP' | 'MAP' | 'AP' | 'none';
  netRatePerRoomNight: number; /** Informational reference only; never imported as the customer price. */ sellingRatePerRoomNight: number | null;
}
export interface TransportTerms {
  categoryLabel: string; quoteCategory: string; vehicleModel: string; seating: number; rateBasis: TransportRateBasis;
  ratePerDay: number | null; ratePerKm: number | null; fixedRouteAmount: number | null; route: string;
  extraKmRate: number; driverAllowancePerDay: number; tollParkingPerTrip: number;
}
export interface RateInput {
  kind: 'hotel' | 'transport'; destination: string; seasonLabel: string; validFrom: string; validTo: string; blackoutDates: DateRange[];
  supplierReference: string; notes: string; hotel: HotelTerms | null; transport: TransportTerms | null;
}
export interface AvailabilityTransitionInput { to: AvailabilityState; supplierResponse?: string; confirmationReference?: string; holdUntil?: string }

export type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };
