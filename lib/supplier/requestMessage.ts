/**
 * Builds an Owner-reviewed supplier availability request.
 * Deliberately excludes customer PII, internal notes, net rates, margins and quotation totals.
 */
export interface SupplierRequestSupplier {
  businessName: string;
  contactPerson?: string;
  properties?: Array<{ id: string; name: string }>;
}
export interface SupplierRequestRate {
  kind: 'hotel' | 'transport';
  destination?: string;
  hotel?: { propertyId: string; roomCategory: string; occupancy: string; mealPlan: string };
  transport?: { categoryLabel: string; vehicleModel?: string; seating: number; route?: string };
}
export interface SupplierRequestAvailability {
  windowFrom: string;
  windowTo: string;
}

const clean = (value: unknown, max = 140): string =>
  typeof value === 'string'
    ? value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
    : '';

export function buildSupplierAvailabilityRequest(input: {
  supplier: SupplierRequestSupplier;
  rate: SupplierRequestRate;
  availability: SupplierRequestAvailability;
}) {
  const supplierName = clean(input.supplier.businessName, 120) || 'Supplier';
  const contact = clean(input.supplier.contactPerson, 80);
  const destination = clean(input.rate.destination, 100) || 'the requested destination';
  const from = clean(input.availability.windowFrom, 10);
  const to = clean(input.availability.windowTo, 10);
  const service = input.rate.kind === 'hotel'
    ? (() => {
        const property = input.supplier.properties?.find(p => p.id === input.rate.hotel?.propertyId)?.name;
        const parts = [
          clean(property, 100),
          clean(input.rate.hotel?.roomCategory, 80),
          clean(input.rate.hotel?.occupancy, 30),
          clean(input.rate.hotel?.mealPlan, 20)
        ].filter(Boolean);
        return `Hotel: ${parts.join(' · ') || 'Property / room details to be confirmed'}`;
      })()
    : (() => {
        const t = input.rate.transport;
        const parts = [
          clean(t?.categoryLabel, 70),
          clean(t?.vehicleModel, 70),
          t?.seating ? `${t.seating} seats` : '',
          clean(t?.route, 120)
        ].filter(Boolean);
        return `Transport: ${parts.join(' · ') || 'Vehicle details to be confirmed'}`;
      })();

  const subject = `Availability enquiry | ${destination} | ${from} to ${to}`;
  const message = [
    `Namaste ${contact || supplierName},`,
    '',
    'The Apex Voyager India is checking supplier availability for an upcoming customer enquiry.',
    `Supplier: ${supplierName}`,
    `Destination: ${destination}`,
    service,
    `Required dates: ${from} to ${to}`,
    '',
    'Please confirm:',
    '1. Availability for the complete date window.',
    '2. Your current rate and what it includes (including applicable taxes, if any).',
    '3. How long the availability and quoted rate can be held.',
    '4. Any advance, payment or cancellation conditions we should communicate.',
    '',
    'Please share your written response and a confirmation/reference number where applicable. We will not treat the service as confirmed until your response is received and recorded by our team.',
    '',
    'Regards,',
    'The Apex Voyager India'
  ].join('\n');

  return { subject, message };
}

/** Returns null for an unusable phone number; it never guesses an arbitrary country code. */
export function supplierWhatsAppUrl(phone: string | undefined, message: string): string | null {
  const digits = clean(phone, 40).replace(/\D/g, '');
  const international = digits.length === 10 ? `91${digits}` : digits;
  if (international.length < 11 || international.length > 15 || international.startsWith('0')) return null;
  return `https://wa.me/${international}?text=${encodeURIComponent(message)}`;
}

export function supplierMailtoUrl(email: string | undefined, subject: string, message: string): string | null {
  const address = clean(email, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return null;
  return `mailto:${encodeURIComponent(address)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
}
