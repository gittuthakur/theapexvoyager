import { redactContactDetails, REDACTED } from '@/lib/assistant/redact';
import type { AiLeadInput } from '@/lib/leadAgent/types';
import { parseTravellerCounts } from '@/lib/tripDetails';

/** The structural subset of a Lead that sanitisation reads. Customer identity fields are accepted ONLY so they can be scrubbed out of free text. */
export interface LeadFacts {
  captureKind: string;
  source?: string;
  leadType: string;
  name?: string;
  destination?: string;
  journeySlug?: string;
  propertyRef?: string;
  travelStartDate?: Date | string | null;
  travelEndDate?: Date | string | null;
  duration?: string;
  adults?: number;
  children?: number;
  infants?: number;
  rooms?: number;
  budget?: string;
  pickupLocation?: string;
  travelStyle?: string;
  message?: string;
}

const CONTROL = /[\u0000-\u001F\u007F]/g;
const URL_LIKE = /\b(?:https?:\/\/|www\.)\S+/gi;
const HANDLE = /(?<![\w])@[A-Za-z0-9_.]{2,}/g;
const PAN_LIKE = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
const LONG_ID = /\b[A-Za-z0-9]{16,}\b/g; // tokens / opaque ids (Meta lead ids are 15-17 digits; also covers hashes)
const MAX_TEXT = 1200;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Free text -> short, contact-free text. Removes email/phone/URLs/@handles/PAN/opaque ids and any word of the customer's own name. */
export function sanitizeText(text: string | undefined, name?: string, max = MAX_TEXT): string | undefined {
  if (!text) return undefined;
  let out = redactContactDetails(text.replace(CONTROL, ' '));
  out = out.replace(URL_LIKE, REDACTED).replace(HANDLE, REDACTED).replace(PAN_LIKE, REDACTED).replace(LONG_ID, REDACTED);
  for (const part of (name ?? '').split(/\s+/).filter(p => p.length >= 3)) out = out.replace(new RegExp(`\\b${escape(part)}\\b`, 'gi'), REDACTED);
  out = out.replace(/\s+/g, ' ').trim();
  return out ? out.slice(0, max) : undefined;
}

const dateOnly = (value: Date | string | null | undefined): string | undefined => {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
};

const nightsBetween = (start?: string, end?: string): number | undefined => {
  if (!start || !end) return undefined;
  const diff = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000);
  return diff >= 1 && diff <= 60 ? diff : undefined;
};

const slugLabel = (slug?: string) => (slug ? sanitizeText(slug.replace(/[-_]+/g, ' '), undefined, 120) : undefined);

function sourceChannelForLead(lead: LeadFacts): AiLeadInput['sourceChannel'] {
  const source = lead.source?.trim().toLowerCase();
  if (lead.captureKind === 'WHATSAPP_CHAT' || source === 'whatsapp') return 'whatsapp';
  if (lead.captureKind === 'GOOGLE_LEAD_AD' || source === 'google') return 'google';
  if (source === 'instagram') return 'instagram';
  if (lead.captureKind === 'META_LEAD_AD' || source === 'meta') return 'meta';
  if (source === 'referral') return 'referral';
  if (source === 'direct') return 'direct';
  if (source === 'other') return 'other';
  return 'website';
}

/**
 * The single, allowlisted bridge from a Lead to the AI provider. Customer-written message text, exact pickup locations, names,
 * phone numbers, emails, Meta ids, attribution URLs and legacy refs never reach the model. Only presence flags are sent for free-text fields.
 */
export function buildAiLeadInput(lead: LeadFacts, now: Date = new Date()): AiLeadInput {
  const travelStart = dateOnly(lead.travelStartDate);
  const travelEnd = dateOnly(lead.travelEndDate);
  const parsedTravellers = parseTravellerCounts(lead.message);
  const out: AiLeadInput = {
    sourceChannel: sourceChannelForLead(lead),
    leadType: lead.leadType,
    destination: sanitizeText(lead.destination, lead.name, 200),
    package: slugLabel(lead.journeySlug) ?? sanitizeText(lead.propertyRef, lead.name, 120),
    travelStart, travelEnd,
    nights: nightsBetween(travelStart, travelEnd),
    duration: sanitizeText(lead.duration, lead.name, 60),
    // Keep structured fields authoritative; parse only a clearly labelled legacy traveller line as a fallback.
    adults: lead.adults ?? parsedTravellers.adults,
    children: lead.children ?? parsedTravellers.children,
    infants: lead.infants ?? parsedTravellers.infants,
    rooms: lead.rooms ?? parsedTravellers.rooms,
    budget: sanitizeText(lead.budget, lead.name, 100),
    // Exact pickup addresses and customer-authored free text may contain third-party PII; send presence only.
    pickupLocationProvided: Boolean(lead.pickupLocation?.trim()),
    travelStyleProvided: Boolean(lead.travelStyle?.trim()),
    requirementsProvided: Boolean(lead.message?.trim()),
    today: now.toISOString().slice(0, 10)
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as unknown as AiLeadInput;
}
