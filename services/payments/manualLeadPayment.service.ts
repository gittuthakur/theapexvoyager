import mongoose from 'mongoose';
import { connectDB } from '@/lib/mongodb';
import { Lead } from '@/models/Lead';
import {
  ManualLeadPayment,
  MANUAL_PAYMENT_METHODS,
  type ManualLeadPaymentDocument,
  type ManualPaymentMethod,
  type ManualPaymentStatus
} from '@/models/ManualLeadPayment';

export type ManualPaymentResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; status: 400 | 404 | 409 };

const fail = (error: string, status: 400 | 404 | 409 = 400): ManualPaymentResult<never> => ({ ok: false, error, status });
const MAX_AMOUNT_MINOR_UNITS = 100_000_000_000;

export function parseRupeesToMinorUnits(raw: unknown): number | null {
  const value = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : '';
  const match = /^(0|[1-9]\d{0,9})(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return null;
  const rupees = Number(match[1]);
  const paise = Number((match[2] ?? '').padEnd(2, '0') || '0');
  const total = rupees * 100 + paise;
  return Number.isSafeInteger(total) && total > 0 && total <= MAX_AMOUNT_MINOR_UNITS ? total : null;
}

function cleanText(raw: unknown, max: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  return value ? value.slice(0, max) : undefined;
}

function parsePaymentDate(raw: unknown): Date | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(`${raw}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) return null;
  if (date.getTime() > Date.now() + 24 * 60 * 60 * 1000) return null;
  return date;
}

function isObjectId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
}

export interface ManualPaymentView {
  id: string;
  leadId: string;
  bookingReference?: string;
  amountMinorUnits: number;
  currency: 'INR';
  method: ManualPaymentMethod;
  paymentDate: string;
  reference?: string;
  note?: string;
  status: ManualPaymentStatus;
  recordedBy: string;
  verifiedBy?: string;
  verifiedAt?: string;
  rejectionReason?: string;
  history: { at: string; status: ManualPaymentStatus; actor: string; note?: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface ManualPaymentSummary {
  verifiedMinorUnits: number;
  pendingMinorUnits: number;
  rejectedMinorUnits: number;
  agreedTotalMinorUnits: number | null;
  balanceMinorUnits: number | null;
  overpaidMinorUnits: number;
}

function serialize(doc: ManualLeadPaymentDocument): ManualPaymentView {
  return {
    id: String(doc._id),
    leadId: String(doc.leadId),
    bookingReference: doc.bookingReference,
    amountMinorUnits: doc.amountMinorUnits,
    currency: 'INR',
    method: doc.method,
    paymentDate: new Date(doc.paymentDate).toISOString(),
    reference: doc.reference,
    note: doc.note,
    status: doc.status,
    recordedBy: doc.recordedBy,
    verifiedBy: doc.verifiedBy,
    verifiedAt: doc.verifiedAt ? new Date(doc.verifiedAt).toISOString() : undefined,
    rejectionReason: doc.rejectionReason,
    history: (doc.history ?? []).map(item => ({
      at: new Date(item.at).toISOString(), status: item.status, actor: item.actor, note: item.note
    })),
    createdAt: new Date(doc.createdAt).toISOString(),
    updatedAt: new Date(doc.updatedAt).toISOString()
  };
}

export async function listManualLeadPayments(leadId: string): Promise<ManualPaymentResult<{ payments: ManualPaymentView[]; summary: ManualPaymentSummary }>> {
  if (!isObjectId(leadId)) return fail('Lead not found', 404);
  await connectDB();
  const lead = await Lead.findById(leadId);
  if (!lead) return fail('Lead not found', 404);
  const docs = await ManualLeadPayment.find({ leadId }).sort({ createdAt: -1 }) as ManualLeadPaymentDocument[];
  const payments = docs.map(serialize);
  const verifiedMinorUnits = payments.filter(p => p.status === 'VERIFIED').reduce((sum, p) => sum + p.amountMinorUnits, 0);
  const pendingMinorUnits = payments.filter(p => p.status === 'PENDING_VERIFICATION').reduce((sum, p) => sum + p.amountMinorUnits, 0);
  const rejectedMinorUnits = payments.filter(p => p.status === 'REJECTED').reduce((sum, p) => sum + p.amountMinorUnits, 0);
  const agreedTotalMinorUnits = typeof lead.finalAmount === 'number' && Number.isFinite(lead.finalAmount) && lead.finalAmount > 0
    ? Math.round(lead.finalAmount * 100)
    : null;
  const remaining = agreedTotalMinorUnits === null ? null : agreedTotalMinorUnits - verifiedMinorUnits;
  return {
    ok: true,
    value: {
      payments,
      summary: {
        verifiedMinorUnits,
        pendingMinorUnits,
        rejectedMinorUnits,
        agreedTotalMinorUnits,
        balanceMinorUnits: remaining === null ? null : Math.max(0, remaining),
        overpaidMinorUnits: remaining === null ? 0 : Math.max(0, -remaining)
      }
    }
  };
}

export async function createManualLeadPayment(
  leadId: string,
  raw: { amountRupees: unknown; method: unknown; paymentDate: unknown; reference?: unknown; note?: unknown },
  actor: string
): Promise<ManualPaymentResult<ManualPaymentView>> {
  if (!isObjectId(leadId)) return fail('Lead not found', 404);
  const amountMinorUnits = parseRupeesToMinorUnits(raw.amountRupees);
  if (amountMinorUnits === null) return fail('Enter a valid amount greater than ₹0 (maximum ₹1,00,00,00,000).');
  if (typeof raw.method !== 'string' || !(MANUAL_PAYMENT_METHODS as readonly string[]).includes(raw.method)) return fail('Select a valid payment method.');
  const paymentDate = parsePaymentDate(raw.paymentDate);
  if (!paymentDate) return fail('Enter a valid payment date (not in the future).');
  const reference = cleanText(raw.reference, 100);
  const referenceKey = reference?.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 100) || undefined;
  const note = cleanText(raw.note, 500);

  await connectDB();
  const lead = await Lead.findById(leadId);
  if (!lead) return fail('Lead not found', 404);
  if (referenceKey) {
    const duplicate = await ManualLeadPayment.findOne({ referenceKey });
    if (duplicate) return fail('This transaction reference is already recorded. Check the existing payment entry.', 409);
  }
  try {
    const doc = await ManualLeadPayment.create({
      leadId: new mongoose.Types.ObjectId(leadId),
      bookingReference: typeof lead.bookingReference === 'string' && lead.bookingReference ? lead.bookingReference : lead.legacyRef?.model === 'BookingRequest' ? lead.legacyRef.id : undefined,
      amountMinorUnits,
      currency: 'INR',
      method: raw.method,
      paymentDate,
      reference,
      referenceKey,
      note,
      status: 'PENDING_VERIFICATION',
      recordedBy: actor,
      history: [{ at: new Date(), status: 'PENDING_VERIFICATION', actor, note: 'Payment reported; bank verification pending.' }]
    });
    return { ok: true, value: serialize(doc as ManualLeadPaymentDocument) };
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return fail('This transaction reference is already recorded.', 409);
    throw error;
  }
}

export async function updateManualLeadPaymentStatus(
  leadId: string,
  paymentId: string,
  action: unknown,
  actor: string,
  rejectionReason?: unknown
): Promise<ManualPaymentResult<ManualPaymentView>> {
  if (!isObjectId(leadId) || !isObjectId(paymentId)) return fail('Payment record not found', 404);
  if (action !== 'verify' && action !== 'reject') return fail('Invalid payment action.');
  const reason = cleanText(rejectionReason, 500);
  if (action === 'reject' && !reason) return fail('A reason is required when rejecting a payment record.');

  await connectDB();
  const lead = await Lead.findById(leadId);
  if (!lead) return fail('Lead not found', 404);
  const status: ManualPaymentStatus = action === 'verify' ? 'VERIFIED' : 'REJECTED';
  const at = new Date();
  const update: Record<string, unknown> = {
    $set: action === 'verify'
      ? { status, verifiedBy: actor, verifiedAt: at }
      : { status, rejectionReason: reason },
    $push: { history: { at, status, actor, note: action === 'verify' ? 'Receipt checked against bank/cash records.' : reason } }
  };
  const doc = await ManualLeadPayment.findOneAndUpdate(
    { _id: paymentId, leadId, status: 'PENDING_VERIFICATION' },
    update,
    { new: true, runValidators: true }
  ) as ManualLeadPaymentDocument | null;
  if (doc) return { ok: true, value: serialize(doc) };
  const existing = await ManualLeadPayment.findOne({ _id: paymentId, leadId });
  return existing ? fail('This payment record has already been processed. Refresh and check its status.', 409) : fail('Payment record not found', 404);
}
