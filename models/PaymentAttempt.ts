import mongoose, { Schema, type Document, type Types } from 'mongoose';

const { model, models } = mongoose;

export const PAYMENT_ATTEMPT_STATUSES = ['CREATING', 'ACTIVE', 'PAID', 'EXPIRED', 'RECONCILIATION_REQUIRED'] as const;
export type PaymentAttemptStatus = (typeof PAYMENT_ATTEMPT_STATUSES)[number];
export const CASHFREE_PAYMENT_STATES = ['SUCCESS', 'FAILED', 'USER_DROPPED', 'PENDING', 'NOT_ATTEMPTED', 'VOID', 'CANCELLED'] as const;
export type CashfreePaymentState = (typeof CASHFREE_PAYMENT_STATES)[number];

export interface PaymentAttemptDocument extends Document {
  bookingId: Types.ObjectId;
  bookingReference: string;
  provider: 'cashfree';
  environment: 'sandbox' | 'production';
  orderId: string;
  idempotencyKey: string;
  paymentSessionId?: string;
  amountMinorUnits: number;
  currency: 'INR';
  status: PaymentAttemptStatus;
  lastPaymentId?: string;
  lastPaymentStatus?: CashfreePaymentState;
  lastPaymentAmountMinorUnits?: number;
  lastPaymentAt?: Date;
  paidAt?: Date;
  lastReconciledAt?: Date;
  lastReconciliationSource?: 'WEBHOOK' | 'OWNER_MANUAL';
  createdAt: Date;
  updatedAt: Date;
}

const PaymentAttemptSchema = new Schema<PaymentAttemptDocument>({
  bookingId: { type: Schema.Types.ObjectId, required: true, index: true },
  bookingReference: { type: String, required: true, maxlength: 40 },
  provider: { type: String, enum: ['cashfree'], required: true },
  environment: { type: String, enum: ['sandbox', 'production'], required: true },
  orderId: { type: String, required: true, maxlength: 45 },
  idempotencyKey: { type: String, required: true, select: false, maxlength: 64 },
  // Payment Session IDs are bearer-like checkout credentials. Keep them out of
  // ordinary queries and only select them on the Owner-only sandbox action path.
  paymentSessionId: { type: String, select: false, maxlength: 2048 },
  amountMinorUnits: { type: Number, required: true, min: 100, validate: Number.isInteger },
  currency: { type: String, enum: ['INR'], required: true, default: 'INR' },
  status: { type: String, enum: PAYMENT_ATTEMPT_STATUSES, required: true, default: 'CREATING' },
  lastPaymentId: { type: String, maxlength: 80 },
  lastPaymentStatus: { type: String, enum: CASHFREE_PAYMENT_STATES },
  lastPaymentAmountMinorUnits: { type: Number, min: 0, validate: Number.isInteger },
  lastPaymentAt: { type: Date },
  paidAt: { type: Date },
  lastReconciledAt: { type: Date },
  lastReconciliationSource: { type: String, enum: ['WEBHOOK', 'OWNER_MANUAL'] }
}, { timestamps: true, minimize: false });

PaymentAttemptSchema.index({ provider: 1, environment: 1, bookingReference: 1 }, { unique: true });
PaymentAttemptSchema.index({ provider: 1, environment: 1, orderId: 1 }, { unique: true });
PaymentAttemptSchema.index({ status: 1, updatedAt: -1 });

export const PaymentAttempt = models.PaymentAttempt ?? model<PaymentAttemptDocument>('PaymentAttempt', PaymentAttemptSchema);
