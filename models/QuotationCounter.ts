import mongoose, { Schema } from 'mongoose';

const { model, models } = mongoose;

/** NEW collection: atomic per-year sequence for quotation numbers (`QT-YYYY-NNNNNN`). */
export interface QuotationCounterDocument { _id: string; seq: number }

const QuotationCounterSchema = new Schema<QuotationCounterDocument>({ _id: { type: String, required: true }, seq: { type: Number, required: true, default: 0 } }, { versionKey: false });

export const QuotationCounter = models.QuotationCounter ?? model<QuotationCounterDocument>('QuotationCounter', QuotationCounterSchema);
