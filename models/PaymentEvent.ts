import mongoose, { Schema, type Document, type Types } from 'mongoose';

const { model, models } = mongoose;

export interface PaymentEventDocument extends Document {
  paymentAttemptId: Types.ObjectId;
  provider: 'cashfree';
  environment: 'sandbox';
  orderId: string;
  paymentId: string;
  eventFingerprint: string;
  eventType: string;
  paymentStatus: string;
  orderAmountMinorUnits: number;
  paymentAmountMinorUnits: number;
  currency: 'INR';
  verified: true;
  source: 'WEBHOOK' | 'OWNER_MANUAL';
  providerEventAt?: Date;
  receivedAt: Date;
}

const PaymentEventSchema = new Schema<PaymentEventDocument>({
  paymentAttemptId: { type: Schema.Types.ObjectId, required: true, index: true },
  provider: { type: String, enum: ['cashfree'], required: true },
  environment: { type: String, enum: ['sandbox'], required: true },
  orderId: { type: String, required: true, maxlength: 45 },
  paymentId: { type: String, required: true, maxlength: 80 },
  eventFingerprint: { type: String, required: true, unique: true, maxlength: 64 },
  eventType: { type: String, required: true, maxlength: 80 },
  paymentStatus: { type: String, required: true, maxlength: 32 },
  orderAmountMinorUnits: { type: Number, required: true, min: 0, validate: Number.isInteger },
  paymentAmountMinorUnits: { type: Number, required: true, min: 0, validate: Number.isInteger },
  currency: { type: String, enum: ['INR'], required: true },
  verified: { type: Boolean, required: true, validate: { validator: (value: boolean) => value === true, message: 'Only provider-verified payment events may be stored' } },
  source: { type: String, enum: ['WEBHOOK', 'OWNER_MANUAL'], required: true },
  providerEventAt: { type: Date },
  receivedAt: { type: Date, required: true, default: Date.now }
}, { timestamps: false, minimize: false });

PaymentEventSchema.index({ paymentAttemptId: 1, receivedAt: -1 });

export const PaymentEvent = models.PaymentEvent ?? model<PaymentEventDocument>('PaymentEvent', PaymentEventSchema);
