import mongoose, { Schema } from 'mongoose';
import type { RateInput } from '@/lib/supplier/types';

const { model, models } = mongoose;

/**
 * NEW collection `supplierrates` (additive). One document per rate; every update pushes the PREVIOUS version into
 * `revisions` (append-only rate history) and bumps `recordVersion`. INTERNAL ONLY (net rates are supplier cost).
 */
export interface SupplierRateRecord extends RateInput {
  _id: unknown; supplierId: unknown; status: 'active' | 'archived'; recordVersion: number; destinationKey: string;
  revisions: Array<{ version: number; at: Date; by: string; input: RateInput }>; createdBy: string; updatedBy: string; createdAt: Date; updatedAt: Date;
}

const SupplierRateSchema = new Schema(
  {
    supplierId: { type: Schema.Types.ObjectId, required: true },
    kind: { type: String, enum: ['hotel', 'transport'], required: true },
    destination: { type: String, required: true, maxlength: 120 },
    destinationKey: { type: String, required: true, maxlength: 140 },
    seasonLabel: { type: String, default: '', maxlength: 80 },
    validFrom: { type: String, required: true, maxlength: 10 },
    validTo: { type: String, required: true, maxlength: 10 },
    blackoutDates: { type: Schema.Types.Mixed, default: [] },
    supplierReference: { type: String, default: '', maxlength: 100 },
    notes: { type: String, default: '', maxlength: 2000 },
    hotel: { type: Schema.Types.Mixed, default: null },
    transport: { type: Schema.Types.Mixed, default: null },
    status: { type: String, enum: ['active', 'archived'], default: 'active', required: true },
    recordVersion: { type: Number, default: 1, required: true },
    revisions: { type: Schema.Types.Mixed, default: [] },
    createdBy: { type: String, required: true, maxlength: 200 },
    updatedBy: { type: String, required: true, maxlength: 200 }
  },
  { timestamps: true, minimize: false }
);
SupplierRateSchema.index({ supplierId: 1, kind: 1, status: 1 });
SupplierRateSchema.index({ kind: 1, destinationKey: 1, status: 1, validTo: 1 });

export const SupplierRate = models.SupplierRate ?? model('SupplierRate', SupplierRateSchema);
