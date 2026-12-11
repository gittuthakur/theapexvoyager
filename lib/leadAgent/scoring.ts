import type { AiLeadInput, IntentSignal, MissingField, Qualification } from '@/lib/leadAgent/types';

/**
 * Deterministic, server-side scoring. The AI never decides the score on its own: it contributes ONE bounded intent signal
 * (see INTENT_ADJUSTMENT) and text. Everything here is a pure function of the sanitised input, so it is reproducible and testable.
 */
export const INTENT_ADJUSTMENT: Record<IntentSignal, number> = { strong: 10, moderate: 0, weak: -10, unclear: 0 };

export interface Deterministic {
  missingFields: MissingField[];
  completeness: number; // 0..1
  urgencyPoints: number; // 0..15
  intentPoints: number; // 0..15
  baseScore: number; // 0..90
  datesInPast: boolean;
  daysToTravel?: number;
}

const TRAVEL_LEG_TYPES = ['JOURNEY', 'CUSTOM_TRIP', 'TRANSPORT'];
const has = (v: unknown) => v !== undefined && v !== null && v !== '';

export function scoreDeterministic(input: AiLeadInput): Deterministic {
  const missing: MissingField[] = [];
  const hasDestination = has(input.destination) || has(input.package);
  const travellersKnown = (input.adults ?? 0) > 0 || (input.children ?? 0) > 0;
  const start = input.travelStart ? Date.parse(input.travelStart) : undefined;
  const today = Date.parse(input.today);
  const daysToTravel = start !== undefined && Number.isFinite(start) ? Math.round((start - today) / 86_400_000) : undefined;
  const datesInPast = daysToTravel !== undefined && daysToTravel < 0;
  const datesOk = daysToTravel !== undefined && !datesInPast;
  const durationOk = has(input.nights) || has(input.duration);
  const detailOk = input.requirementsProvided === true;

  if (!hasDestination) missing.push('destination_or_package');
  if (!datesOk) missing.push('travel_dates');
  if (!durationOk) missing.push('trip_duration');
  if (!travellersKnown) missing.push('travellers');
  if (!has(input.budget)) missing.push('budget');
  if (TRAVEL_LEG_TYPES.includes(input.leadType) && input.pickupLocationProvided !== true) missing.push('pickup_location');
  if (!detailOk && input.travelStyleProvided !== true) missing.push('requirements_detail');

  // Weights sum to 100.
  const completeness = ((hasDestination ? 25 : 0) + (datesOk ? 20 : 0) + (travellersKnown ? 15 : 0) + (has(input.budget) ? 15 : 0)
    + (durationOk ? 10 : 0) + (!TRAVEL_LEG_TYPES.includes(input.leadType) || input.pickupLocationProvided === true ? 5 : 0) + (detailOk || input.travelStyleProvided === true ? 10 : 0)) / 100;

  // Urgency: travelling soon and already specified means a decision is near.
  let urgencyPoints = 0;
  if (datesOk && daysToTravel !== undefined) urgencyPoints = daysToTravel <= 14 ? 15 : daysToTravel <= 45 ? 10 : daysToTravel <= 120 ? 5 : 2;

  // Intent: a concrete package, dates and group size read as a ready buyer; a bare form with nothing else does not.
  let intentPoints = 0;
  if (has(input.package)) intentPoints += 6;
  if (datesOk && travellersKnown) intentPoints += 5;
  if (has(input.budget)) intentPoints += 2;
  if (input.leadType === 'JOURNEY' || input.leadType === 'CUSTOM_TRIP') intentPoints += 2;
  intentPoints = Math.min(intentPoints, 15);

  const baseScore = Math.round(completeness * 60 + urgencyPoints + intentPoints);
  return { missingFields: missing, completeness, urgencyPoints, intentPoints, baseScore, datesInPast, daysToTravel };
}

export const clampScore = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** NEEDS_INFO is decided by what is missing, not by the AI: no destination/package, past-only dates, or four+ gaps. */
export function qualify(score: number, det: Deterministic): Qualification {
  if (det.missingFields.includes('destination_or_package') || det.datesInPast || det.missingFields.length >= 4) return 'NEEDS_INFO';
  if (score >= 75) return 'HOT';
  if (score >= 45) return 'WARM';
  return 'COLD';
}

export function finalScore(det: Deterministic, intent: IntentSignal | undefined): number {
  return clampScore(det.baseScore + INTENT_ADJUSTMENT[intent ?? 'unclear']);
}

/** Confidence can never exceed what the data supports, whatever the model claims. */
export function finalConfidence(modelConfidence: number | undefined, det: Deterministic): number {
  const cap = 0.35 + det.completeness * 0.6;
  const value = typeof modelConfidence === 'number' && Number.isFinite(modelConfidence) ? Math.max(0, Math.min(1, modelConfidence)) : 0.5;
  return Math.round(Math.min(value, cap) * 100) / 100;
}
