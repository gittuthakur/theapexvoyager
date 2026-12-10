import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { QUOTATION_STATUSES, type PricingResult, type QuotationData, type QuotationStatus } from '@/lib/quotation/types';

const { model, models } = mongoose;

/**
 * NEW collection `quotations` (additive; no existing collection is altered, no migration needed).
 * One document per REVISION. Revisions of one quotation share `quotationNumber`; `{quotationNumber, revision}` is unique.
 * INTERNAL ONLY: `data` (supplier costs, margin) and `pricing` (profit) must never be serialised to a customer —
 * use lib/quotation/customerView.ts.
 */
export interface QuotationDocument extends Document {
  quotationNumber: string;
  revision: number;
  /** Client-supplied key; unique per create/revise action so a double submit cannot create two documents. */
  idempotencyKey?: string;
  leadId?: Types.ObjectId;
  status: QuotationStatus;
  statusHistory: Array<{ status: QuotationStatus; at: Date; by: string; note?: string }>;
  /** Optimistic-lock counter; every draft write must present the version it read. */
  recordVersion: number;
  data: QuotationData;
  /** Server-computed. Null while the draft is incomplete. */
  pricing: PricingResult | null;
  pricingErrors: string[];
  /** Set when a newer revision exists. The superseded document and its pricing are preserved untouched. */
  supersededByRevision?: number;
  sharing: Array<{ channel: 'whatsapp' | 'email' | 'download'; at: Date; by: string }>;
  booking?: { reference: string; bookingRequestId?: string; convertedAt: Date; convertedBy: string };
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

const QuotationSchema = new Schema<QuotationDocument>(
  {
    quotationNumber: { type: String, required: true, maxlength: 30 },
    revision: { type: Number, required: true, min: 1 },
    idempotencyKey: { type: String, maxlength: 128 },
    leadId: { type: Schema.Types.ObjectId },
    status: { type: String, enum: QUOTATION_STATUSES, default: 'draft', required: true },
    statusHistory: { type: [new Schema({ status: String, at: Date, by: String, note: String }, { _id: false })], default: [] },
    recordVersion: { type: Number, default: 1, required: true },
    data: { type: Schema.Types.Mixed, required: true },
    pricing: { type: Schema.Types.Mixed, default: null },
    pricingErrors: { type: [String], default: [] },
    supersededByRevision: { type: Number },
    sharing: { type: [new Schema({ channel: String, at: Date, by: String }, { _id: false })], default: [] },
    booking: { type: new Schema({ reference: String, bookingRequestId: String, convertedAt: Date, convertedBy: String }, { _id: false }) },
    createdBy: { type: String, required: true, maxlength: 200 }
  },
  { timestamps: true, minimize: false }
);

QuotationSchema.index({ quotationNumber: 1, revision: 1 }, { unique: true });
QuotationSchema.index({ idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
QuotationSchema.index({ leadId: 1, createdAt: -1 }, { partialFilterExpression: { leadId: { $exists: true } } });
QuotationSchema.index({ status: 1, createdAt: -1 });

export const Quotation = models.Quotation ?? model<QuotationDocument>('Quotation', QuotationSchema);
