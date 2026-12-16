import mongoose, { Schema, type Document } from 'mongoose';

const { model, models } = mongoose;

export const MANUAL_PAYMENT_METHODS = ['UPI', 'BANK_TRANSFER', 'CASH', 'OTHER'] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];
export const MANUAL_PAYMENT_STATUSES = ['PENDING_VERIFICATION', 'VERIFIED', 'REJECTED'] as const;
export type ManualPaymentStatus = (typeof MANUAL_PAYMENT_STATUSES)[number];

export interface ManualPaymentHistoryEntry {
  at: Date;
  status: ManualPaymentStatus;
  actor: string;
  note?: string;
}

export interface ManualLeadPaymentDocument extends Document {
  leadId: mongoose.Types.ObjectId;
  bookingReference?: string;
  amountMinorUnits: number;
  currency: 'INR';
  method: ManualPaymentMethod;
  paymentDate: Date;
  reference?: string;
  /** Normalized UTR/transaction reference used only for duplicate detection. */
  referenceKey?: string;
  note?: string;
  status: ManualPaymentStatus;
  recordedBy: string;
  verifiedBy?: string;
  verifiedAt?: Date;
  rejectionReason?: string;
  history: ManualPaymentHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const HistorySchema = new Schema<ManualPaymentHistoryEntry>({
  at: { type: Date, required: true },
  status: { type: String, enum: MANUAL_PAYMENT_STATUSES, required: true },
  actor: { type: String, required: true, maxlength: 200 },
  note: { type: String, maxlength: 500 }
}, { _id: false });

const ManualLeadPaymentSchema = new Schema<ManualLeadPaymentDocument>({
  leadId: { type: Schema.Types.ObjectId, required: true, index: true },
  bookingReference: { type: String, maxlength: 40 },
  amountMinorUnits: {
    type: Number,
    required: true,
    validate: {
      validator: (value: number) => Number.isSafeInteger(value) && value > 0,
      message: 'amountMinorUnits must be a positive safe integer'
    }
  },
  currency: { type: String, enum: ['INR'], required: true, default: 'INR' },
  method: { type: String, enum: MANUAL_PAYMENT_METHODS, required: true },
  paymentDate: { type: Date, required: true },
  reference: { type: String, maxlength: 100 },
  referenceKey: { type: String, maxlength: 100, select: false },
  note: { type: String, maxlength: 500 },
  status: { type: String, enum: MANUAL_PAYMENT_STATUSES, required: true, default: 'PENDING_VERIFICATION' },
  recordedBy: { type: String, required: true, maxlength: 200 },
  verifiedBy: { type: String, maxlength: 200 },
  verifiedAt: { type: Date },
  rejectionReason: { type: String, maxlength: 500 },
  history: { type: [HistorySchema], required: true, default: [] }
}, { timestamps: true });

ManualLeadPaymentSchema.index({ leadId:  1, createdAt: -1 });
ManualLeadPaymentSchema.index(
  { referenceKey: 1 },
  { unique: true, partialFilterExpression: { referenceKey: { $type: 'string' } } }
);

export const ManualLeadPayment = models.ManualLeadPayment
  ?? model<ManualLeadPaymentDocument>('ManualLeadPayment', ManualLeadPaymentSchema);
