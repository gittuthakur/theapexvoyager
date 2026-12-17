import type { PricingConfig, QuotationData } from './types';

/** Test/demo fixture. SYNTHETIC values only — not supplier rates. */
export const baseConfig: PricingConfig = { mode: 'margin', marginType: 'percentage', marginValue: 10, discountType: 'none', discountValue: 0, taxMode: 'none', taxRules: [], rounding: { mode: 'none', step: 1 }, priceDisplay: 'group' };

export function makeData(overrides: Partial<QuotationData> = {}): QuotationData {
  return {
    customer: { name: 'Test Customer', phone: '9876543210', email: 'test@example.com' },
    trip: { tripType: 'multi_city', adults: 2, children: 2, rooms: 2, startingDestination: 'Delhi', finalDestination: 'Leh', startDate: '2030-06-10', endDate: '2030-06-14', travelStyle: 'Comfort', budgetRange: '', specialRequirements: '' },
    stops: [{ name: 'Manali', arrivalDate: '2030-06-10', departureDate: '2030-06-12' }, { name: 'Leh', arrivalDate: '2030-06-12', departureDate: '2030-06-14' }],
    days: [0, 1, 2, 3, 4].map(i => ({ dayNumber: i + 1, date: `2030-06-${10 + i}`, startLocation: 'A', destination: i < 2 ? 'Manali' : 'Leh', route: '', distanceKm: null, durationText: '', distanceVerified: false, activities: ['Sightseeing'], hotelLineId: 'h1', mealPlan: 'MAP' as const, transportDetails: '', description: `Day ${i + 1} plan`, internalNotes: 'INTERNAL-NOTE-SENTINEL' })),
    hotels: [{ id: 'h1', source: 'catalogue_listing', propertyName: 'Hotel Sample', destination: 'Manali', roomCategory: 'Deluxe', rooms: 2, nights: 3, mealPlan: 'MAP', supplierRatePerRoomNight: 5000, customerPrice: null, availability: 'not_confirmed', supplierReference: '' }],
    transport: [{ id: 't1', vehicleCategory: 'SUV', vehicleCount: 1, days: 4, route: 'Delhi - Leh', rateBasis: 'per_day', supplierRate: 3000, extraKm: 100, extraKmRate: 12, driverAllowancePerDay: 500, parkingTollTotal: 800, customerPrice: null, availability: 'not_confirmed', supplierReference: '' }],
    services: [{ id: 's1', category: 'meals', label: 'Packed lunches', quantity: 10, unitCost: 250, customerPrice: null, approved: true, customerVisible: true }],
    otherExpenses: [{ id: 'e1', label: 'Misc', cost: 1000 }],
    additionalCharges: [{ id: 'c1', label: 'Service fee', amount: 500 }],
    pricingConfig: structuredClone(baseConfig),
    customerContent: { inclusions: ['Accommodation as listed'], exclusions: ['Airfare'], paymentTerms: '50% to confirm; balance before travel', cancellationPolicy: { approved: false, text: 'SHOULD-NOT-APPEAR' }, importantNotes: [], validUntil: '2030-05-01' },
    ...overrides
  };
}
