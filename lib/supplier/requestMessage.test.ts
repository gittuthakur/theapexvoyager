import { describe, expect, it } from 'vitest';
import { buildSupplierAvailabilityRequest, supplierMailtoUrl, supplierWhatsAppUrl } from './requestMessage';

const fixture = () => ({
  supplier: {
    businessName: 'Snow Peak Hotel',
    contactPerson: 'Amit',
    phone: '+91 98765 43210',
    email: 'reservations@example.com',
    internalNotes: 'DO NOT SHARE INTERNAL NOTE'
  },
  rate: {
    kind: 'hotel' as const,
    destination: 'Manali',
    hotel: { propertyId: 'p1', roomCategory: 'Deluxe Room', occupancy: 'double', mealPlan: 'CP' },
    supplierRatePerRoomNight: 9999,
    netRatePerRoomNight: 7777
  },
  availability: { windowFrom: '2027-01-12', windowTo: '2027-01-15' }
});

describe('supplier availability request message', () => {
  it('includes only the service and date details needed for an enquiry', () => {
    const f = fixture();
    f.supplier.properties = [{ id: 'p1', name: 'Snow Peak Manali' }];
    const result = buildSupplierAvailabilityRequest(f);
    expect(result.subject).toContain('Manali');
    expect(result.message).toContain('Amit');
    expect(result.message).toContain('Snow Peak Manali');
    expect(result.message).toContain('Deluxe Room');
    expect(result.message).toContain('2027-01-12 to 2027-01-15');
    expect(result.message).not.toMatch(/9999|7777|internal note|supplierRate|margin|profit/i);
  });

  it('creates WhatsApp and email compose links without sending a message', () => {
    const f = fixture();
    const { subject, message } = buildSupplierAvailabilityRequest(f);
    expect(supplierWhatsAppUrl(f.supplier.phone, message)).toContain('https://wa.me/919876543210?text=');
    expect(supplierMailtoUrl(f.supplier.email, subject, message)).toContain('mailto:reservations%40example.com?subject=');
  });

  it('does not guess a WhatsApp number or create a mailto link for invalid contacts', () => {
    const message = 'Availability enquiry';
    expect(supplierWhatsAppUrl('12345', message)).toBeNull();
    expect(supplierMailtoUrl('not-an-email', 'Subject', message)).toBeNull();
  });

  it('supports transport requests without exposing rate values', () => {
    const result = buildSupplierAvailabilityRequest({
      supplier: { businessName: 'Himalayan Cabs', contactPerson: 'Ravi' },
      rate: { kind: 'transport', destination: 'Spiti', transport: { categoryLabel: 'SUV', vehicleModel: 'Innova', seating: 6, route: 'Shimla - Kaza' } },
      availability: { windowFrom: '2027-03-01', windowTo: '2027-03-05' }
    });
    expect(result.message).toContain('SUV · Innova · 6 seats · Shimla - Kaza');
    expect(result.message).not.toMatch(/net rate|supplierRatePer|margin|profit/i);
  });
});
