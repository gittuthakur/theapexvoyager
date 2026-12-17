/** Apex AI Lead Agent - shared vocabulary. Pure (no DB, no React, no network). */
export const AI_ANALYSIS_VERSION = 2;

export const QUALIFICATIONS = ['HOT', 'WARM', 'COLD', 'NEEDS_INFO'] as const;
export type Qualification = (typeof QUALIFICATIONS)[number];

export const ANALYSIS_STATUSES = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'] as const;
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];

/** Fixed vocabulary: the model can never invent a "missing field". Only the deterministic rules produce these. */
export const MISSING_FIELDS = ['destination_or_package', 'travel_dates', 'trip_duration', 'travellers', 'budget', 'pickup_location', 'requirements_detail'] as const;
export type MissingField = (typeof MISSING_FIELDS)[number];

export const MISSING_FIELD_LABEL: Record<MissingField, string> = {
  destination_or_package: 'Destination or package',
  travel_dates: 'Travel dates',
  trip_duration: 'Trip duration',
  travellers: 'Number of travellers',
  budget: 'Budget',
  pickup_location: 'Pickup / departure city',
  requirements_detail: 'Trip requirements'
};

export type IntentSignal = 'strong' | 'moderate' | 'weak' | 'unclear';

/**
 * The ONLY lead data that may ever be sent to the AI provider. Deliberately has no name, phone, WhatsApp number, email,
 * Meta lead/page/form/ad id, attribution URL, customer-authored text or exact pickup address. Presence flags only are sent for free-text fields.
 */
export type LeadAgentSourceChannel = 'website' | 'meta' | 'instagram' | 'whatsapp' | 'google' | 'referral' | 'direct' | 'other';

export interface AiLeadInput {
  sourceChannel: LeadAgentSourceChannel;
  leadType: string;
  destination?: string;
  package?: string;
  travelStart?: string; // YYYY-MM-DD
  travelEnd?: string;
  nights?: number;
  duration?: string;
  adults?: number;
  children?: number;
  infants?: number;
  rooms?: number;
  budget?: string;
  pickupLocationProvided?: boolean;
  travelStyleProvided?: boolean;
  requirementsProvided?: boolean;
  /** "today" for the model, so relative urgency is judged against a server-provided date, never a guessed one. */
  today: string;
}

export interface AnalysisResult {
  summary: string;
  qualification: Qualification;
  score: number; // 0-100
  confidence: number; // 0-1
  missingFields: MissingField[];
  nextAction: string;
  replyDraft: string; // DRAFT ONLY - never sent automatically
  analysedAt: string; // ISO
  version: number;
  /** true when the text came from the deterministic fallback because the model output was missing/invalid/ungrounded. */
  usedFallbackText: boolean;
}
