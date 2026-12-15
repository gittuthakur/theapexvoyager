import mongoose, { Schema } from "mongoose";

const { model, models } = mongoose;

export const WHATSAPP_MESSAGE_DIRECTIONS = ["INBOUND", "OUTBOUND"] as const;
export const WHATSAPP_MESSAGE_SOURCES = ["CUSTOMER", "BUSINESS_APP", "AI", "AI_TEMPLATE"] as const;
export const WHATSAPP_PROCESSING_STATES = ["RECEIVED", "PROCESSED"] as const;

const WhatsAppMessageSchema = new Schema({
  conversationId: { type: Schema.Types.ObjectId, ref: "WhatsAppConversation", required: true, index: true },
  providerMessageId: { type: String, required: true, unique: true, maxlength: 240 },
  direction: { type: String, enum: WHATSAPP_MESSAGE_DIRECTIONS, required: true },
  source: { type: String, enum: WHATSAPP_MESSAGE_SOURCES, required: true },
  messageType: { type: String, required: true, maxlength: 32 },
  text: { type: String, maxlength: 4096, default: undefined },
  templateName: { type: String, maxlength: 128, default: undefined },
  eventAt: { type: Date, required: true },
  processingState: { type: String, enum: WHATSAPP_PROCESSING_STATES, default: "PROCESSED", required: true },
  lockedUntil: { type: Date },
  processedAt: { type: Date }
}, { timestamps: true, minimize: false });

WhatsAppMessageSchema.index({ conversationId: 1, createdAt: -1 });
WhatsAppMessageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export const WhatsAppMessage = models.WhatsAppMessage ?? model("WhatsAppMessage", WhatsAppMessageSchema);
