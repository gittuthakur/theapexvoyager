import mongoose, { Schema } from "mongoose";

const { model, models } = mongoose;

export const WHATSAPP_CONVERSATION_STATES = ["AI_ACTIVE", "HUMAN", "CLOSED"] as const;
export const WHATSAPP_FOLLOWUP_STATES = ["UNKNOWN", "PENDING", "OPTED_IN", "OPTED_OUT", "COMPLETED"] as const;

const WhatsAppConversationSchema = new Schema({
  phoneNumberId: { type: String, required: true, maxlength: 30 },
  waId: { type: String, required: true, maxlength: 15 },
  profileName: { type: String, maxlength: 120 },
  leadId: { type: Schema.Types.ObjectId, ref: "Lead" },
  state: { type: String, enum: WHATSAPP_CONVERSATION_STATES, default: "AI_ACTIVE", required: true },
  followUpConsent: { type: String, enum: WHATSAPP_FOLLOWUP_STATES, default: "UNKNOWN", required: true },
  consentPromptSentAt: { type: Date },
  consentRecordedAt: { type: Date },
  lastInboundAt: { type: Date },
  lastOutboundAt: { type: Date },
  serviceWindowExpiresAt: { type: Date },
  nextFollowUpAt: { type: Date },
  followUpLockedUntil: { type: Date },
  followUpStep: { type: Number, min: 0, max: 2, default: 0, required: true },
  salesStage: { type: String, enum: ["COLLECTING_REQUIREMENTS", "PACKAGES_RECOMMENDED", "OWNER_PRICING_PENDING"], default: "COLLECTING_REQUIREMENTS", required: true },
  recommendedPackages: {
    type: [new Schema({
      slug: { type: String, required: true, maxlength: 200 },
      name: { type: String, required: true, maxlength: 200 },
      destination: { type: String, required: true, maxlength: 200 },
      duration: { type: String, required: true, maxlength: 80 },
      shortDescription: { type: String, maxlength: 260 },
      highlights: [{ type: String, maxlength: 120 }],
      itinerary: {
        type: [new Schema({
          day: { type: Number, required: true, min: 1, max: 60 },
          title: { type: String, required: true, maxlength: 100 },
          description: { type: String, maxlength: 180 }
        }, { _id: false })],
        default: []
      },
      inclusions: [{ type: String, maxlength: 140 }]
    }, { _id: false })],
    default: []
  },
  selectedPackageSlug: { type: String, maxlength: 200 },
  selectedPackageName: { type: String, maxlength: 200 },
  packageSelectedAt: { type: Date },
  lastHumanActivityAt: { type: Date },
  lastAiActivityAt: { type: Date },
  closedAt: { type: Date },
  stateHistory: {
    type: [new Schema({
      state: { type: String, enum: WHATSAPP_CONVERSATION_STATES, required: true },
      at: { type: Date, required: true },
      actor: { type: String, required: true, maxlength: 200 },
      reason: { type: String, maxlength: 200 }
    }, { _id: false })],
    default: []
  }
}, { timestamps: true, minimize: false });

WhatsAppConversationSchema.index({ phoneNumberId: 1, waId: 1 }, { unique: true });
WhatsAppConversationSchema.index({ state: 1, lastInboundAt: -1 });
WhatsAppConversationSchema.index({ followUpConsent: 1, nextFollowUpAt: 1, serviceWindowExpiresAt: 1, state: 1 });

export const WhatsAppConversation = models.WhatsAppConversation ?? model("WhatsAppConversation", WhatsAppConversationSchema);
