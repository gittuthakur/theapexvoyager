import mongoose, { Schema } from 'mongoose';
import { EVENT_KINDS, type EventKind } from '@/lib/supplier/types';

const { model, models } = mongoose;

/** NEW collection `supplierevents` (additive, append-only). Source of truth for performance COUNTS — no scores or ratings exist. */
export interface SupplierEventRecord { _id: unknown; supplierId: unknown; kind: EventKind; at: Date; by: string; rateId?: unknown; availabilityId?: unknown; quotationId?: unknown; note: string; respondedAfterMs?: number }

const SupplierEventSchema = new Schema(
  {
    supplierId: { type: Schema.Types.ObjectId, required: true },
    kind: { type: String, enum: EVENT_KINDS, required: true },
    at: { type: Date, required: true, default: Date.now },
    by: { type: String, required: true, maxlength: 200 },
    rateId: { type: Schema.Types.ObjectId },
    availabilityId: { type: Schema.Types.ObjectId },
    quotationId: { type: Schema.Types.ObjectId },
    note: { type: String, default: '', maxlength: 1000 },
    respondedAfterMs: { type: Number, min: 0 }
  },
  { minimize: false }
);
SupplierEventSchema.index({ supplierId: 1, at: -1 });
SupplierEventSchema.index({ kind: 1, at: -1 });

export const SupplierEvent = models.SupplierEvent ?? model('SupplierEvent', SupplierEventSchema);
