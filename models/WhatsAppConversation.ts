import mongoose, { Schema, type Document } from 'mongoose';

const { model, models } = mongoose;

export type WhatsAppConversationStage = 'DISCOVERY' | 'OPTIONS_SENT' | 'PACKAGE_SELECTED' | 'HANDOFF' | 'STOPPED';
export type WhatsAppRoutingStatus = 'CUSTOMER' | 'REVIEW' | 'DISMISSED' | 'PERSONAL';
export interface WhatsAppHistoryItem { role: 'user' | 'assistant'; content: string; at: Date }
export interface WhatsAppOfferedPackage { slug: string; name: string; destination: string; duration: string; url: string }
export interface WhatsAppConversationDocument extends Document {
  waId: string;
  phoneNumberId: string;
  profileName?: string;
  leadId?: string;
  routingStatus: WhatsAppRoutingStatus;
  routingReason?: string;
  reviewedAt?: Date;
  welcomeMessageSentAt?: Date;
  stage: WhatsAppConversationStage;
  history: WhatsAppHistoryItem[];
  offeredPackages: WhatsAppOfferedPackage[];
  selectedPackageSlug?: string;
  lastInboundAt?: Date;
  lastInboundMessageId?: string;
  lastOutboundAt?: Date;
  serviceWindowExpiresAt?: Date;
  followUpStep: number;
  nextFollowUpAt?: Date;
  followUpLockToken?: string;
  followUpLockedUntil?: Date;
  optedOut: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const HistorySchema = new Schema<WhatsAppHistoryItem>({
  role: { type: String, enum: ['user', 'assistant'], required: true },
  content: { type: String, maxlength: 2000, required: true },
  at: { type: Date, required: true }
}, { _id: false });

const OfferedPackageSchema = new Schema<WhatsAppOfferedPackage>({
  slug: { type: String, required: true, maxlength: 200 },
  name: { type: String, required: true, maxlength: 200 },
  destination: { type: String, required: true, maxlength: 200 },
  duration: { type: String, required: true, maxlength: 80 },
  url: { type: String, required: true, maxlength: 500 }
}, { _id: false });

const ConversationSchema = new Schema<WhatsAppConversationDocument>({
  waId: { type: String, required: true, maxlength: 20 },
  phoneNumberId: { type: String, required: true, maxlength: 80 },
  profileName: { type: String, maxlength: 200 },
  leadId: { type: String, maxlength: 40 },
  routingStatus: { type: String, enum: ['CUSTOMER', 'REVIEW', 'DISMISSED', 'PERSONAL'], default: 'REVIEW', required: true },
  routingReason: { type: String, maxlength: 80 },
  reviewedAt: { type: Date },
  welcomeMessageSentAt: { type: Date },
  stage: { type: String, enum: ['DISCOVERY', 'OPTIONS_SENT', 'PACKAGE_SELECTED', 'HANDOFF', 'STOPPED'], default: 'DISCOVERY', required: true },
  history: { type: [HistorySchema], default: [] },
  offeredPackages: { type: [OfferedPackageSchema], default: [] },
  selectedPackageSlug: { type: String, maxlength: 200 },
  lastInboundAt: { type: Date },
  lastInboundMessageId: { type: String, maxlength: 200 },
  lastOutboundAt: { type: Date },
  serviceWindowExpiresAt: { type: Date },
  followUpStep: { type: Number, min: 0, max: 2, default: 0 },
  nextFollowUpAt: { type: Date },
  followUpLockToken: { type: String, maxlength: 64 },
  followUpLockedUntil: { type: Date },
  optedOut: { type: Boolean, default: false }
}, { timestamps: true });

ConversationSchema.index({ waId: 1 }, { unique: true });
ConversationSchema.index({ routingStatus: 1, updatedAt: -1 });
ConversationSchema.index({ nextFollowUpAt: 1, serviceWindowExpiresAt: 1 }, { partialFilterExpression: { nextFollowUpAt: { $exists: true } } });

export const WhatsAppConversation = models.WhatsAppConversation ?? model<WhatsAppConversationDocument>('WhatsAppConversation', ConversationSchema);
