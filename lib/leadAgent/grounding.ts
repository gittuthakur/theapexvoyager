import type { AiLeadInput } from '@/lib/leadAgent/types';

/**
 * Anti-invention guard for every sentence the model writes. The model is told never to state prices, dates, availability or
 * supplier confirmations; this check enforces it. A number is accepted only if it already appears in the (sanitised) lead input;
 * links, contact details, offers and confirmation/availability promises are rejected outright. Any failure means the caller
 * discards the model text and uses the deterministic fallback.
 */
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const BANNED: RegExp[] = [
  /https?:\/\/|www\./i,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/,
  /\bguarantee(?:d|s)?\b/i,
  /\b(?:is|are|was|were|has been|have been|will be|been)\s+(?:confirmed|booked|reserved|guaranteed|sold out)\b/i,
  /\b(?:rooms?|seats?|vehicles?|cabs?|packages?|dates?|stays?)\s+(?:is|are)\s+available\b/i,
  /\b(?:discount|cashback|coupon|promo(?:tion)?|free upgrade|best price|lowest price|special offer)\b/i
];

const digitsOf = (text: string | undefined): string[] => (text?.match(NUMBER) ?? []).map(n => n.replace(/,/g, '').replace(/\.0+$/, ''));

export function allowedNumbers(input: AiLeadInput): Set<string> {
  const allowed = new Set<string>();
  const add = (n: number | string | undefined) => {
    if (n === undefined) return;
    const s = String(n).replace(/^0+(?=\d)/, '');
    allowed.add(s);
    allowed.add(String(n));
  };
  [input.adults, input.children, input.infants, input.rooms, input.nights].forEach(add);
  for (const d of [input.travelStart, input.travelEnd, input.today]) d?.split('-').forEach(add);
  // Anything the customer wrote or selected is theirs to quote back.
  for (const t of [input.budget, input.duration, input.enquiryText, input.destination, input.package, input.pickupLocation, input.travelStyle]) digitsOf(t).forEach(add);
  // "<n> nights / <n+1> days" is arithmetic on a stated duration, not an invention.
  if (input.nights !== undefined) add(input.nights + 1);
  return allowed;
}

const PHONE_LIKE = /(?<![\w])\+?\(?\d[\d\s().-]{5,}\d(?![\w])/;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;

export function isGrounded(text: string, input: AiLeadInput): boolean {
  // An ISO date is not a phone number; every date's numbers are still checked against the input below.
  if (BANNED.some(rx => rx.test(text)) || PHONE_LIKE.test(text.replace(ISO_DATE, ' '))) return false;
  const allowed = allowedNumbers(input);
  return digitsOf(text).every(n => allowed.has(n) || allowed.has(n.replace(/^0+(?=\d)/, '')));
}
