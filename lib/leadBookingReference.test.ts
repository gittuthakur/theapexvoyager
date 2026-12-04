import { describe, expect, it } from 'vitest';
import { BOOKING_REFERENCE_MAX, normalizeBookingReference, validateLeadInput } from './leads';

const base = { name: 'Asha', phone: '9876543210', leadType: 'JOURNEY' };

describe('normalizeBookingReference', () => {
  it('trims, keeps case and treats empty / absent as not provided', () => {
    expect(normalizeBookingReference('  TAP-73325  ')).toBe('TAP-73325');
    expect(normalizeBookingReference('apx/2026_01.a')).toBe('apx/2026_01.a');
    for (const empty of [undefined, null, '', '   ']) expect(normalizeBookingReference(empty)).toBeUndefined();
  });
  it('rejects non-strings, unsafe characters and over-long values', () => {
    for (const bad of [42, {}, ['x'], '<b>', 'a b', 'a\nb', '-leading', '$ne', 'a;drop', 'x'.repeat(BOOKING_REFERENCE_MAX + 1)]) expect(normalizeBookingReference(bad), String(bad)).toBeNull();
    expect(normalizeBookingReference('x'.repeat(BOOKING_REFERENCE_MAX))).toBe('x'.repeat(BOOKING_REFERENCE_MAX));
  });
});

describe('validateLeadInput booking reference', () => {
  it('is optional: leads without one stay valid and carry no value', () => {
    const out = validateLeadInput({ ...base, captureKind: 'MANUAL' }, { allowBookingReference: true });
    expect(out.ok && out.value.bookingReference).toBeUndefined();
  });
  it('keeps a trimmed value only when the caller is the internal manual route', () => {
    const out = validateLeadInput({ ...base, captureKind: 'MANUAL', bookingReference: ' TAP-1 ' }, { allowBookingReference: true });
    expect(out.ok && out.value.bookingReference).toBe('TAP-1');
  });
  it('rejects an invalid value from the internal route', () => {
    expect(validateLeadInput({ ...base, captureKind: 'MANUAL', bookingReference: '<script>' }, { allowBookingReference: true })).toEqual({ ok: false, error: 'Invalid booking reference' });
  });
  it('a Meta lead-ad payload cannot carry a booking reference even with allowMeta', () => {
    const out = validateLeadInput({ ...base, captureKind: 'META_LEAD_AD', bookingReference: 'FORGED-1', meta: { leadId: '555000111222331' } }, { allowMeta: true });
    expect(out.ok && out.value.bookingReference).toBeUndefined();
  });
  it('ignores a booking reference sent through any public / Meta path (never persisted)', () => {
    for (const options of [undefined, {}, { allowMeta: true }]) {
      const out = validateLeadInput({ ...base, bookingReference: 'FORGED-1' }, options);
      expect(out.ok && 'bookingReference' in out.value && out.value.bookingReference).toBeFalsy();
    }
  });
});
