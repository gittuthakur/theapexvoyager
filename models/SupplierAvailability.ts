import mongoose, { Schema } from 'mongoose';
import { AVAILABILITY_STATES, type AvailabilityState } from '@/lib/supplier/types';

const { model, models } = mongoose;

/**
 * NEW collection `supplieravailabilities` (additive). One record per {rate, window}. A supplier RATE never implies
 * availability: only this record's explicit status does. `history` keeps every transition (who, when, what the supplier said).
 */
export interface AvailabilityRecord {
  _id: unknown; supplierId: unknown; rateId: unknown; windowFrom: string; windowTo: string; status: AvailabilityState; lastCheckedAt: Date | null; lastCheckedBy: string;
  supplierResponse: string; confirmationReference: string; holdUntil: string; inquirySentAt: Date | null; respondedAt: Date | null; recordVersion: number;
  history: Array<{ from: AvailabilityState; to: AvailabilityState; at: Date; by: string; supplierResponse?: string; confirmationReference?: string }>; createdAt: Date; updatedAt: Date;
}

const SupplierAvailabilitySchema = new Schema(
  {
    supplierId: { type: Schema.Types.ObjectId, required: true },
    rateId: { type: Schema.Types.ObjectId, required: true },
    windowFrom: { type: String, required: true, maxlength: 10 },
    windowTo: { type: String, required: true, maxlength: 10 },
    status: { type: String, enum: AVAILABILITY_STATES, default: 'not_checked', required: true },
    lastCheckedAt: { type: Date, default: null },
    lastCheckedBy: { type: String, default: '', maxlength: 200 },
    supplierResponse: { type: String, default: '', maxlength: 1000 },
    confirmationReference: { type: String, default: '', maxlength: 100 },
    holdUntil: { type: String, default: '', maxlength: 10 },
    inquirySentAt: { type: Date, default: null },
    respondedAt: { type: Date, default: null },
    recordVersion: { type: Number, default: 1, required: true },
    history: { type: Schema.Types.Mixed, default: [] }
  },
  { timestamps: true, minimize: false }
);
SupplierAvailabilitySchema.index({ rateId: 1, windowFrom: 1, windowTo: 1 }, { unique: true });
SupplierAvailabilitySchema.index({ supplierId: 1, status: 1 });

export const SupplierAvailability = models.SupplierAvailability ?? model('SupplierAvailability', SupplierAvailabilitySchema);
