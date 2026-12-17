import { MISSING_FIELD_LABEL, type AiLeadInput, type MissingField, type Qualification } from '@/lib/leadAgent/types';
const where = (i: AiLeadInput) => i.package ?? i.destination ?? 'a trip';
const CHANNEL_LABEL: Record<AiLeadInput['sourceChannel'], string> = { website: 'Website form', meta: 'Meta lead form', instagram: 'Instagram enquiry', whatsapp: 'WhatsApp conversation', google: 'Google lead form', referral: 'Referral enquiry', direct: 'Direct enquiry', other: 'Other-channel enquiry' };
export function fallbackSummary(i: AiLeadInput): string {
  const who = [i.adults ? `${i.adults} adult${i.adults > 1 ? 's' : ''}` : '', i.children ? `${i.children} child${i.children > 1 ? 'ren' : ''}` : ''].filter(Boolean).join(' and ');
  const when = i.travelStart ? `from ${i.travelStart}${i.travelEnd ? ` to ${i.travelEnd}` : ''}` : '';
  const parts = [`${CHANNEL_LABEL[i.sourceChannel]} enquiry about ${where(i)}`, who && `for ${who}`, when, i.budget && `budget noted as "${i.budget}"`].filter(Boolean);
  return `${parts.join(', ')}.`;
}
export function fallbackNextAction(q: Qualification, missing: readonly MissingField[]): string {
  if (q === 'NEEDS_INFO') return `Ask the customer for: ${missing.map(m => MISSING_FIELD_LABEL[m].toLowerCase()).join(', ') || 'trip details'}.`;
  if (q === 'HOT') return 'Call the customer today to confirm requirements and prepare a quotation.';
  if (q === 'WARM') return 'Follow up within 24 hours and share a tailored quotation.';
  return 'Send an introductory message and schedule a follow-up.';
}
export function fallbackReply(i: AiLeadInput, missing: readonly MissingField[]): string {
  const ask = missing.length ? ` To prepare the right options, could you share your ${missing.slice(0, 4).map(m => MISSING_FIELD_LABEL[m].toLowerCase()).join(', ')}?` : ' We will check the details and come back to you with suitable options.';
  return `Hi [Customer name], thank you for your enquiry about ${where(i)} with The Apex Voyager.${ask} Our travel expert will review it and get in touch shortly.`;
}