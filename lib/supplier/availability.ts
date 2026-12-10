import { isValidCalendarDateISO } from '@/lib/dateValidation';
import { AVAILABILITY_STATES, type AvailabilityState, type AvailabilityTransitionInput } from './types';

/** Explicit availability state machine. Cancelling a confirmed service is `confirmed -> unavailable`. */
export const AVAILABILITY_TRANSITIONS: Record<AvailabilityState, readonly AvailabilityState[]> = {
  not_checked: ['inquiry_sent', 'available', 'unavailable'],
  inquiry_sent: ['inquiry_sent', 'available', 'unavailable', 'not_checked'],
  available: ['inquiry_sent', 'temporarily_held', 'confirmed', 'unavailable'],
  unavailable: ['inquiry_sent', 'not_checked'],
  temporarily_held: ['inquiry_sent', 'available', 'confirmed', 'unavailable'],
  confirmed: ['unavailable']
};

export function validateTransition(from: AvailabilityState, input: unknown): { ok: true; value: AvailabilityTransitionInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const o = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const to = o.to;
  if (typeof to !== 'string' || !(AVAILABILITY_STATES as readonly string[]).includes(to)) return { ok: false, errors: ['Invalid availability status'] };
  const target = to as AvailabilityState;
  if (!AVAILABILITY_TRANSITIONS[from].includes(target)) errors.push(`Cannot change availability from "${from}" to "${target}"`);
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max) : '');
  const supplierResponse = text(o.supplierResponse, 1000); const confirmationReference = text(o.confirmationReference, 100);
  if ((target === 'available' || target === 'unavailable') && !supplierResponse) errors.push('Record what the supplier said (supplier response is required)');
  if (target === 'confirmed' && !confirmationReference) errors.push('A confirmation reference is required to mark a service confirmed');
  if (target === 'confirmed' && !supplierResponse) errors.push('Record the supplier confirmation (supplier response is required)');
  if (from === 'confirmed' && target === 'unavailable' && !supplierResponse) errors.push('Record the cancellation reason (supplier response is required)');
  let holdUntil = '';
  if (o.holdUntil !== undefined && o.holdUntil !== '') { if (typeof o.holdUntil === 'string' && isValidCalendarDateISO(o.holdUntil)) holdUntil = o.holdUntil; else errors.push('Hold-until date is invalid'); }
  if (target === 'temporarily_held' && !holdUntil) errors.push('A temporary hold needs a hold-until date');
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { to: target, supplierResponse, confirmationReference, holdUntil } };
}
