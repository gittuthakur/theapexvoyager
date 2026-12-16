import mongoose, { Schema, type Document } from 'mongoose';
import type { FirstPartyAttribution } from '@/lib/attributionEvidence';
import type { MetaProvenance } from '@/lib/metaProvenance';
import type { GoogleLeadProvenance } from '@/lib/googleLeads';
import type { WhatsAppReferral } from '@/lib/metaWhatsAppReferral';
import { ANALYSIS_STATUSES, MISSING_FIELDS, QUALIFICATIONS } from '@/lib/leadAgent/types';
import { CAPTURE_KINDS, LEAD_PRIORITIES, LEAD_SOURCES, LEAD_STATUSES, LEAD_TYPES, type CaptureKind, type LeadEvent, type LeadPriority, type LeadSource, type LeadStatus, type LeadType } from '@/lib/leads';

const { model, models } = mongoose;

/**
 * Canonical internal Lead. INTERNAL ONLY — never serialize a Lead document into a public
 * response (lib/leads.ts's toPublicLeadAck is the only public shape). Legacy collections
 * (Inquiry / BookingRequest / Enquiry) keep being written by their existing routes;
 * `legacyRef` links a Lead back to the row it mirrors and makes capture idempotent.
 * No ID/payment/passport fields exist by design.
 */
export interface LeadDocument extends Document {
  firstPartyAttribution?: FirstPartyAttribution;
  name?: string;
  phone?: string;
  phoneNormalized?: string;
  email?: string;
  whatsappNumber?: string;
  captureKind: CaptureKind;
  leadType: LeadType;
  status: LeadStatus;
  priority: LeadPriority;
  destination?: string;
  journeySlug?: string;
  propertyRef?: string;
  travelStartDate?: Date;
  travelEndDate?: Date;
  duration?: string;
  adults?: number;
  children?: number;
  infants?: number;
  rooms?: number;
  budget?: string;
  pickupLocation?: string;
  travelStyle?: string;
  message?: string;
  source: LeadSource;
  sourceDetail?: string;
  landingPage?: string;
  referrer?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  nextFollowUpAt?: Date;
  lastContactedAt?: Date;
  quotedAmount?: number;
  finalAmount?: number;
  assignedTo?: string;
  duplicateOf?: mongoose.Types.ObjectId;
  legacyRef?: { model: string; id: string };
  /** Staff-entered booking reference (optional, never generated; changes are audited in events with the previous and new value). */
  bookingReference?: string;
  meta?: MetaProvenance;
  google?: GoogleLeadProvenance;
  whatsappReferral?: WhatsAppReferral;
  /** Apex AI Lead Agent state + result. Advisory only: nothing in it ever changes status, amounts, booking reference or supplier data. INTERNAL: lock/attempt fields never leave the server. */
  aiAnalysis?: AiAnalysisStored;
  events: LeadEvent[];
  createdAt: Date;
  updatedAt: Date;
}

export interface AiAnalysisStored {
  status: (typeof ANALYSIS_STATUSES)[number];
  trigger?: 'auto' | 'manual';
  attempts: number;
  nextAttemptAt?: Date;
  requestedAt?: Date;
  lockToken?: string;
  lockedUntil?: Date;
  errorCode?: string;
  result?: {
    summary: string; qualification: (typeof QUALIFICATIONS)[number]; score: number; confidence: number; missingFields: (typeof MISSING_FIELDS)[number][];
    nextAction: string; replyDraft: string; analysedAt: Date; version: number; usedFallbackText: boolean;
  };
}

const EventSchema = new Schema<LeadEvent>(
  {
    at: { type: Date, required: true },
    type: { type: String, required: true },
    actor: { type: String, required: true },
    text: { type: String },
    from: { type: String },
    to: { type: String }
  },
  { _id: false }
);

const EvidenceSchema = new Schema({ value: { type: String, maxlength: 300, default: null }, kind: { type: String, enum: ['FIRST_PARTY_OBSERVED', 'URL_REPORTED', 'UNKNOWN'] }, origin: { type: String, enum: ['website', 'request_url'] }, observedAt: { type: String, maxlength: 30, default: null } }, { _id: false });
const TouchSchema = new Schema({ observedAt: { type: String, maxlength: 30 }, ...Object.fromEntries(['landingPage', 'externalReferrerOrigin', 'utmSource', 'utmMedium', 'utmCampaign', 'utmContent', 'utmTerm', 'gclid', 'gbraid', 'wbraid'].map(key => [key, EvidenceSchema])) }, { _id: false });
const FirstPartySchema = new Schema({ version: { type: Number, enum: [2] }, firstTouch: { type: TouchSchema, default: null }, latestTaggedTouch: { type: TouchSchema, default: null }, submissionPage: EvidenceSchema, recordedAt: { type: String, maxlength: 30 } }, { _id: false });
const AiAnalysisSchema = new Schema({
  status: { type: String, enum: ANALYSIS_STATUSES, required: true },
  trigger: { type: String, enum: ['auto', 'manual'] },
  attempts: { type: Number, default: 0, min: 0 },
  nextAttemptAt: { type: Date }, requestedAt: { type: Date },
  lockToken: { type: String, maxlength: 64 }, lockedUntil: { type: Date },
  errorCode: { type: String, maxlength: 40 },
  result: { type: new Schema({
    summary: { type: String, maxlength: 600 }, qualification: { type: String, enum: QUALIFICATIONS }, score: { type: Number, min: 0, max: 100 }, confidence: { type: Number, min: 0, max: 1 },
    missingFields: [{ type: String, enum: MISSING_FIELDS }], nextAction: { type: String, maxlength: 400 }, replyDraft: { type: String, maxlength: 1000 },
    analysedAt: { type: Date }, version: { type: Number }, usedFallbackText: { type: Boolean }
  }, { _id: false }) }
}, { _id: false });
const LeadSchema = new Schema<LeadDocument>(
  {
    firstPartyAttribution: { type: FirstPartySchema, default: undefined },
    // Optional for WHATSAPP_CLICK and WHATSAPP_CHAT: a profile name is not guaranteed.
    name: { type: String, maxlength: 200, required: function (this: { captureKind?: string }) { return this.captureKind !== 'WHATSAPP_CLICK' && this.captureKind !== 'WHATSAPP_CHAT' && this.captureKind !== 'META_LEAD_AD' && this.captureKind !== 'GOOGLE_LEAD_AD'; } },
    phone: { type: String, maxlength: 30 },
    phoneNormalized: { type: String, maxlength: 20 },
    email: { type: String, maxlength: 200 },
    whatsappNumber: { type: String, maxlength: 30 },
    captureKind: { type: String, enum: CAPTURE_KINDS, required: true },
    leadType: { type: String, enum: LEAD_TYPES, required: true },
    status: { type: String, enum: LEAD_STATUSES, default: 'NEW', required: true },
    priority: { type: String, enum: LEAD_PRIORITIES, default: 'NORMAL', required: true },
    destination: { type: String, maxlength: 200 },
    journeySlug: { type: String, maxlength: 200 },
    propertyRef: { type: String, maxlength: 200 },
    travelStartDate: { type: Date },
    travelEndDate: { type: Date },
    duration: { type: String, maxlength: 60 },
    adults: { type: Number, min: 0, max: 100 },
    children: { type: Number, min: 0, max: 100 },
    infants: { type: Number, min: 0, max: 100 },
    rooms: { type: Number, min: 0, max: 50 },
    budget: { type: String, maxlength: 100 },
    pickupLocation: { type: String, maxlength: 200 },
    travelStyle: { type: String, maxlength: 100 },
    message: { type: String, maxlength: 5000 },
    source: { type: String, enum: LEAD_SOURCES, default: 'website', required: true },
    sourceDetail: { type: String, maxlength: 100 },
    landingPage: { type: String, maxlength: 300 },
    referrer: { type: String, maxlength: 300 },
    utmSource: { type: String, maxlength: 100 },
    utmMedium: { type: String, maxlength: 100 },
    utmCampaign: { type: String, maxlength: 150 },
    utmContent: { type: String, maxlength: 150 },
    utmTerm: { type: String, maxlength: 150 },
    nextFollowUpAt: { type: Date },
    lastContactedAt: { type: Date },
    quotedAmount: { type: Number, min: 0 },
    finalAmount: { type: Number, min: 0 },
    assignedTo: { type: String, maxlength: 100 },
    duplicateOf: { type: Schema.Types.ObjectId },
    legacyRef: { type: new Schema({ model: String, id: String }, { _id: false }) },
    bookingReference: { type: String, maxlength: 40 },
    // Meta Lead Ads provenance (no tokens/secrets). Idempotency is legacyRef = { MetaLeadAd, leadgen id } (unique index above).
    meta: {
      type: new Schema({
        leadId: String, pageId: String, formId: String, formName: String, campaignId: String, campaignName: String,
        adSetId: String, adSetName: String, adId: String, adName: String, platform: String, isOrganic: Boolean, createdTime: Date,
        answers: [new Schema({ name: String, values: [String] }, { _id: false })]
      }, { _id: false })
    },
    // Google Ads Lead Form provenance. The provider lead id is hashed for idempotency; gclid is retained for offline conversion matching.
    google: {
      type: new Schema({
        leadIdHash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
        formId: String, campaignId: String, adGroupId: String, creativeId: String, assetGroupId: String,
        gclid: { type: String, maxlength: 256 }, leadStage: { type: String, maxlength: 80 }, submittedAt: Date,
        leadSource: { type: String, enum: ['LEAD_FORM', 'CONVERSATIONAL_AGENT'] }, isTest: { type: Boolean, default: false },
        customAnswers: [new Schema({ columnId: { type: String, maxlength: 120 }, columnName: { type: String, maxlength: 120 }, value: { type: String, maxlength: 500 } }, { _id: false })]
      }, { _id: false })
    },
    whatsappReferral: {
      type: new Schema({
        sourceId: { type: String, maxlength: 32 },
        sourceType: { type: String, enum: ['ad', 'post'] },
        sourceUrl: { type: String, maxlength: 500 },
        headline: { type: String, maxlength: 200 },
        body: { type: String, maxlength: 500 },
        mediaType: { type: String, enum: ['image', 'video'] },
        ctwaClid: { type: String, maxlength: 512 }
      }, { _id: false })
    },
    aiAnalysis: { type: AiAnalysisSchema, default: undefined },
    events: { type: [EventSchema], default: [] }
  },
  { timestamps: true }
);

// status+createdAt: the default inbox/filter query. Partial nextFollowUpAt: follow-up
// views only ever touch leads that have one. source+createdAt: source filter/summary.
// phoneNormalized+createdAt: duplicate detection and phone search. journeySlug: package
// filter. legacyRef (unique, partial): idempotent mirroring of legacy rows.
LeadSchema.index({ status: 1, createdAt: -1 });
LeadSchema.index({ nextFollowUpAt: 1 }, { partialFilterExpression: { nextFollowUpAt: { $exists: true } } });
LeadSchema.index({ source: 1, createdAt: -1 });
LeadSchema.index({ phoneNormalized: 1, createdAt: -1 }, { partialFilterExpression: { phoneNormalized: { $exists: true } } });
LeadSchema.index({ journeySlug: 1 }, { partialFilterExpression: { journeySlug: { $exists: true } } });
// Sweep for the Apex AI Lead Agent: only leads that carry an analysis state are indexed.
LeadSchema.index({ 'aiAnalysis.status': 1, 'aiAnalysis.nextAttemptAt': 1 }, { partialFilterExpression: { 'aiAnalysis.status': { $exists: true } } });
LeadSchema.index({ 'legacyRef.model': 1, 'legacyRef.id': 1 }, { unique: true, partialFilterExpression: { 'legacyRef.id': { $exists: true } } });

export const Lead = models.Lead ?? model<LeadDocument>('Lead', LeadSchema);
