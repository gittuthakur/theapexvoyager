import mongoose, { Schema, type Document } from 'mongoose';

const { model, models } = mongoose;
export interface WhatsAppInboundEventDocument extends Document {
  messageId: string;
  status: 'PROCESSING' | 'SENT' | 'FAILED';
  lockedUntil?: Date;
  attempts: number;
  expireAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const EventSchema = new Schema<WhatsAppInboundEventDocument>({
  messageId: { type: String, required: true, maxlength: 200 },
  status: { type: String, enum: ['PROCESSING', 'SENT', 'FAILED'], required: true },
  lockedUntil: { type: Date },
  attempts: { type: Number, min: 0, default: 0 },
  expireAt: { type: Date, required: true }
}, { timestamps: true });

EventSchema.index({ messageId: 1 }, { unique: true });
EventSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const WhatsAppInboundEvent = models.WhatsAppInboundEvent ?? model<WhatsAppInboundEventDocument>('WhatsAppInboundEvent', EventSchema);
