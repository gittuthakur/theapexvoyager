import { connectDB } from '@/lib/mongodb';
import { ensureModelIndexes } from '@/lib/ensureIndexes';
import { escapeRegExp } from '@/lib/regex';
import { todayISOInIST } from '@/lib/dateValidation';
import { nameKey, parseSupplierInput } from '@/lib/supplier/validation';
import { summarizeOverview } from '@/lib/supplier/overview';
import { EVENT_KINDS, SUPPLIER_STATUSES, SUPPLIER_TYPES, type EventKind, type SupplierStatus, type SupplierType } from '@/lib/supplier/types';
import { Supplier, type SupplierRecord } from '@/models/Supplier';
import { SupplierRate } from '@/models/SupplierRate';
import { SupplierEvent } from '@/models/SupplierEvent';
import { SupplierAvailability } from '@/models/SupplierAvailability';
import { QuotationCounter } from '@/models/QuotationCounter';
import { Quotation } from '@/models/Quotation';

export type SResult<T> = { ok: true; value: T } | { ok: false; error: string; status: 400 | 404 | 409 | 422; details?: string[] };
export const fail = (error: string, status: 400 | 404 | 409 | 422 = 400, details?: string[]): { ok: false; error: string; status: 400 | 404 | 409 | 422; details?: string[] } => ({ ok: false, error, status, details });
export const isId = (id: unknown): id is string => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null);

/** Internal serialisation. Contact details live here — only ever returned through OWNER-gated routes. */
export function serializeSupplier(r: SupplierRecord) {
  return {
    id: String(r._id), code: r.code, businessName: r.businessName, type: r.type, status: r.status, contactPerson: r.contactPerson, phone: r.phone, email: r.email, address: r.address,
    operatingLocations: r.operatingLocations, serviceAreas: r.serviceAreas, gst: r.gst, documents: r.documents, internalNotes: r.internalNotes, properties: r.properties,
    recordVersion: r.recordVersion, statusHistory: (r.statusHistory ?? []).map(h => ({ status: h.status, at: iso(h.at), by: h.by, note: h.note })), createdBy: r.createdBy, updatedBy: r.updatedBy, createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt)
  };
}
export type InternalSupplier = ReturnType<typeof serializeSupplier>;
/** Directory row: NO contact person, phone, email, address, GST or notes. */
export const summarizeSupplier = (r: SupplierRecord) => ({ id: String(r._id), code: r.code, businessName: r.businessName, type: r.type, status: r.status, operatingLocations: r.operatingLocations, serviceAreas: r.serviceAreas, propertyCount: r.properties?.length ?? 0, updatedAt: iso(r.updatedAt) });

export async function allocateSupplierCode(): Promise<string> {
  const c = await QuotationCounter.findOneAndUpdate({ _id: 'SUPPLIER' }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' }).lean() as { seq: number } | null;
  if (!c?.seq) throw new Error('Unable to allocate a supplier code');
  return `SUP-${String(c.seq).padStart(6, '0')}`;
}

const duplicateMessage = (e: unknown) => {
  const err = e as { code?: number; keyPattern?: Record<string, unknown>; message?: string };
  if (err.code !== 11000) return null;
  return err.keyPattern?.gstNumber || /gstNumber/.test(err.message ?? '') ? 'Another supplier already uses this GSTIN' : 'A supplier with this name and type already exists';
};

export async function createSupplier(raw: unknown, actor: string): Promise<SResult<InternalSupplier>> {
  const parsed = parseSupplierInput(raw);
  if (!parsed.ok) return fail('Invalid supplier', 422, parsed.errors);
  await connectDB();
  await ensureModelIndexes(Supplier); // unique code / {type,nameKey} / gstNumber guard duplicates
  const dup = await Supplier.findOne({ type: parsed.value.type, nameKey: nameKey(parsed.value.businessName) }).select('code').lean() as { code: string } | null;
  if (dup) return fail(`A supplier with this name and type already exists (${dup.code})`, 409);
  const code = await allocateSupplierCode();
  try {
    const doc = await Supplier.create({ ...parsed.value, code, nameKey: nameKey(parsed.value.businessName), ...(parsed.value.gst ? { gstNumber: parsed.value.gst.number } : {}), status: 'active', statusHistory: [{ status: 'active', at: new Date(), by: actor }], recordVersion: 1, createdBy: actor, updatedBy: actor });
    return { ok: true, value: serializeSupplier(doc.toObject() as SupplierRecord) };
  } catch (e) { const m = duplicateMessage(e); if (m) return fail(m, 409); throw e; }
}

export async function getSupplier(id: string): Promise<SResult<InternalSupplier>> {
  if (!isId(id)) return fail('Supplier not found', 404);
  await connectDB();
  const r = await Supplier.findById(id).lean() as SupplierRecord | null;
  return r ? { ok: true, value: serializeSupplier(r) } : fail('Supplier not found', 404);
}

export interface SupplierFilter { q?: string; type?: string; status?: string; destination?: string; limit?: number }
export async function listSuppliers(f: SupplierFilter): Promise<SResult<ReturnType<typeof summarizeSupplier>[]>> {
  const query: Record<string, unknown> = {};
  if (f.type) { if (!(SUPPLIER_TYPES as readonly string[]).includes(f.type)) return fail('Invalid supplier type', 400); query.type = f.type; }
  if (f.status) { if (!(SUPPLIER_STATUSES as readonly string[]).includes(f.status)) return fail('Invalid status', 400); query.status = f.status; } else query.status = { $ne: 'archived' };
  const and: unknown[] = [];
  const q = (f.q ?? '').trim().slice(0, 80);
  if (q) { const rx = new RegExp(escapeRegExp(q), 'i'); and.push({ $or: [{ businessName: rx }, { code: rx }] }); }
  const dest = (f.destination ?? '').trim().slice(0, 80);
  if (dest) { const rx = new RegExp(escapeRegExp(dest), 'i'); and.push({ $or: [{ operatingLocations: rx }, { serviceAreas: rx }, { 'properties.destination': rx }] }); }
  if (and.length) query.$and = and;
  await connectDB();
  const rows = await Supplier.find(query).sort({ businessName: 1 }).limit(Math.min(f.limit ?? 100, 200)).lean() as SupplierRecord[];
  return { ok: true, value: rows.map(summarizeSupplier) };
}

/** Optimistic-locked profile update. Archived suppliers are read-only until restored. */
export async function updateSupplier(id: string, expectedVersion: unknown, raw: unknown, actor: string): Promise<SResult<InternalSupplier>> {
  if (!isId(id)) return fail('Supplier not found', 404);
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) return fail('recordVersion is required', 400);
  const parsed = parseSupplierInput(raw);
  if (!parsed.ok) return fail('Invalid supplier', 422, parsed.errors);
  await connectDB();
  await ensureModelIndexes(Supplier);
  const current = await Supplier.findById(id).lean() as SupplierRecord | null;
  if (!current) return fail('Supplier not found', 404);
  if (current.status === 'archived') return fail('This supplier is archived. Restore it before editing.', 409);
  if (current.type !== parsed.value.type) return fail('Supplier type cannot be changed after creation', 409);
  // Never orphan a rate: properties/room categories used by an active hotel rate must stay.
  if (current.type === 'hotel') {
    const rates = await SupplierRate.find({ supplierId: id, kind: 'hotel', status: 'active' }).select('hotel').lean() as Array<{ hotel: { propertyId: string; roomCategory: string } }>;
    const broken = rates.filter(r => !parsed.value.properties.find(p => p.id === r.hotel.propertyId)?.roomCategories.some(rc => rc.name === r.hotel.roomCategory));
    if (broken.length) return fail('A property or room category used by an active rate cannot be removed or renamed — archive the rate first', 409);
  }
  try {
    const updated = await Supplier.findOneAndUpdate({ _id: id, recordVersion: expectedVersion, status: { $ne: 'archived' } }, { $set: { ...parsed.value, nameKey: nameKey(parsed.value.businessName), gstNumber: parsed.value.gst?.number ?? null, updatedBy: actor }, $inc: { recordVersion: 1 } }, { returnDocument: 'after' }).lean() as SupplierRecord | null;
    if (updated) return { ok: true, value: serializeSupplier(updated) };
  } catch (e) { const m = duplicateMessage(e); if (m) return fail(m, 409); throw e; }
  return fail('This supplier was changed elsewhere. Reload before saving.', 409);
}

export async function getSupplierUsage(id: string): Promise<{ quotations: number; convertedQuotations: number; activeRates: number }> {
  await connectDB();
  const link = { $or: [{ 'data.hotels.supplierLink.supplierId': id }, { 'data.transport.supplierLink.supplierId': id }] };
  const [quotations, convertedQuotations, activeRates] = await Promise.all([Quotation.countDocuments(link), Quotation.countDocuments({ ...link, status: 'converted' }), SupplierRate.countDocuments({ supplierId: id, status: 'active' })]);
  return { quotations, convertedQuotations, activeRates };
}

/**
 * The ONLY way a supplier leaves the active directory. There is deliberately no delete: history, quotations and
 * bookings keep pointing at it. Returns the usage so the UI can warn before archiving a supplier in use.
 */
export async function setSupplierStatus(id: string, to: unknown, actor: string, note?: string): Promise<SResult<{ supplier: InternalSupplier; usage: Awaited<ReturnType<typeof getSupplierUsage>> }>> {
  if (!isId(id)) return fail('Supplier not found', 404);
  if (typeof to !== 'string' || !(SUPPLIER_STATUSES as readonly string[]).includes(to)) return fail('Invalid status', 400);
  await connectDB();
  const current = await Supplier.findById(id).lean() as SupplierRecord | null;
  if (!current) return fail('Supplier not found', 404);
  if (current.status === to) return fail(`Supplier is already ${to}`, 409);
  const clean = typeof note === 'string' ? note.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 500) : '';
  const updated = await Supplier.findOneAndUpdate({ _id: id, recordVersion: current.recordVersion, status: current.status }, { $set: { status: to as SupplierStatus, updatedBy: actor }, $inc: { recordVersion: 1 }, $push: { statusHistory: { status: to, at: new Date(), by: actor, ...(clean ? { note: clean } : {}) } } }, { returnDocument: 'after' }).lean() as SupplierRecord | null;
  if (!updated) return fail('This supplier changed while updating. Reload and retry.', 409);
  return { ok: true, value: { supplier: serializeSupplier(updated), usage: await getSupplierUsage(id) } };
}

export interface EventExtras { rateId?: string; availabilityId?: string; quotationId?: string; respondedAfterMs?: number }
export async function addSupplierEvent(supplierId: string, kind: unknown, actor: string, note: unknown, extras: EventExtras = {}): Promise<SResult<{ id: string }>> {
  if (!isId(supplierId)) return fail('Supplier not found', 404);
  if (typeof kind !== 'string' || !(EVENT_KINDS as readonly string[]).includes(kind)) return fail('Invalid event kind', 400);
  const text = typeof note === 'string' ? note.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 1000) : '';
  if (kind === 'note' && !text) return fail('A note cannot be empty', 422);
  await connectDB();
  if (!(await Supplier.exists({ _id: supplierId }))) return fail('Supplier not found', 404);
  const doc = await SupplierEvent.create({ supplierId, kind: kind as EventKind, at: new Date(), by: actor, note: text, ...extras });
  return { ok: true, value: { id: String(doc._id) } };
}

export interface PerformanceSummary {
  enquiriesSent: number; availabilityResponses: number; confirmedServices: number; cancelledServices: number;
  /** Median over responses where BOTH timestamps were recorded; null when there is no such data. Never estimated. */
  medianResponseHours: number | null; responseTimeSamples: number;
}
export function summarizePerformance(events: Array<{ kind: EventKind; respondedAfterMs?: number }>): PerformanceSummary {
  const n = (k: EventKind) => events.filter(e => e.kind === k).length;
  const times = events.filter(e => e.kind === 'availability_response' && typeof e.respondedAfterMs === 'number').map(e => e.respondedAfterMs as number).sort((a, b) => a - b);
  const mid = times.length ? (times.length % 2 ? times[(times.length - 1) / 2] : (times[times.length / 2 - 1] + times[times.length / 2]) / 2) : null;
  return { enquiriesSent: n('enquiry_sent'), availabilityResponses: n('availability_response'), confirmedServices: n('confirmed'), cancelledServices: n('cancelled'), medianResponseHours: mid === null ? null : Math.round((mid / 3_600_000) * 10) / 10, responseTimeSamples: times.length };
}

export async function getSupplierHistory(id: string) {
  if (!isId(id)) return fail('Supplier not found', 404);
  await connectDB();
  const events = await SupplierEvent.find({ supplierId: id }).sort({ at: -1 }).limit(500).lean() as Array<{ _id: unknown; kind: EventKind; at: Date; by: string; note: string; respondedAfterMs?: number }>;
  return { ok: true as const, value: { performance: summarizePerformance(events), events: events.slice(0, 100).map(e => ({ id: String(e._id), kind: e.kind, at: iso(e.at), by: e.by, note: e.note })) } };
}

export async function supplierOverview() {
  await connectDB();
  const [suppliers, rates, avs] = await Promise.all([
    Supplier.find({}).select('type status').lean() as Promise<Array<{ _id: unknown; type: string; status: SupplierStatus }>>,
    SupplierRate.find({}).select('supplierId kind status validTo').lean() as Promise<Array<{ supplierId: unknown; kind: 'hotel' | 'transport'; status: 'active' | 'archived'; validTo: string }>>,
    SupplierAvailability.find({}).select('supplierId status').lean() as Promise<Array<{ supplierId: unknown; status: string }>>
  ]);
  return summarizeOverview(suppliers.map(s => ({ id: String(s._id), type: s.type, status: s.status })), rates.map(r => ({ ...r, supplierId: String(r.supplierId) })), avs.map(a => ({ supplierId: String(a.supplierId), status: a.status })), todayISOInIST());
}
export type { SupplierType };
