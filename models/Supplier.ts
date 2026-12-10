import mongoose, { Schema } from 'mongoose';
import { SUPPLIER_STATUSES, SUPPLIER_TYPES, type SupplierInput, type SupplierStatus, type SupplierType } from '@/lib/supplier/types';

const { model, models } = mongoose;

/**
 * NEW collection `suppliers` (additive). INTERNAL ONLY: holds contact details, GST and notes — never serialise to a
 * customer or a public route. `nameKey` + `type` is unique (duplicate prevention); `gstNumber` is unique when present.
 * Suppliers are archived/deactivated, never deleted.
 */
export interface SupplierRecord extends SupplierInput {
  _id: unknown; code: string; nameKey: string; gstNumber?: string; status: SupplierStatus; recordVersion: number;
  statusHistory: Array<{ status: SupplierStatus; at: Date; by: string; note?: string }>; createdBy: string; updatedBy: string; createdAt: Date; updatedAt: Date;
}

const SupplierSchema = new Schema(
  {
    code: { type: String, required: true, maxlength: 20 },
    nameKey: { type: String, required: true, maxlength: 220 },
    businessName: { type: String, required: true, maxlength: 200 },
    type: { type: String, enum: SUPPLIER_TYPES, required: true },
    status: { type: String, enum: SUPPLIER_STATUSES, default: 'active', required: true },
    contactPerson: { type: String, default: '', maxlength: 120 },
    phone: { type: String, default: '', maxlength: 30 },
    email: { type: String, default: '', maxlength: 200 },
    address: { type: String, default: '', maxlength: 500 },
    operatingLocations: { type: [String], default: [] },
    serviceAreas: { type: [String], default: [] },
    gst: { type: Schema.Types.Mixed, default: null },
    gstNumber: { type: String, maxlength: 15 },
    documents: { type: Schema.Types.Mixed, default: [] },
    internalNotes: { type: String, default: '', maxlength: 4000 },
    properties: { type: Schema.Types.Mixed, default: [] },
    recordVersion: { type: Number, default: 1, required: true },
    statusHistory: { type: [new Schema({ status: String, at: Date, by: String, note: String }, { _id: false })], default: [] },
    createdBy: { type: String, required: true, maxlength: 200 },
    updatedBy: { type: String, required: true, maxlength: 200 }
  },
  { timestamps: true, minimize: false }
);
SupplierSchema.index({ code: 1 }, { unique: true });
SupplierSchema.index({ type: 1, nameKey: 1 }, { unique: true });
SupplierSchema.index({ gstNumber: 1 }, { unique: true, partialFilterExpression: { gstNumber: { $type: 'string' } } });
SupplierSchema.index({ status: 1, type: 1 });

export const Supplier = models.Supplier ?? model('Supplier', SupplierSchema);
export type { SupplierStatus, SupplierType };
