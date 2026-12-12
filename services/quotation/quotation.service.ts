import { connectDB } from '@/lib/mongodb';
import { ensureModelIndexes } from '@/lib/ensureIndexes';
import { todayISOInIST } from '@/lib/dateValidation';
import { validateIdempotencyKey } from '@/lib/idempotencyKey';
import { generateBookingId } from '@/lib/bookingId';
import { buildCustomerView, type CustomerQuotationView } from '@/lib/quotation/customerView';
import { parseQuotationData, priceQuotationData, readinessErrors } from '@/lib/quotation/validation';
import { renumberDays, tripDuration } from '@/lib/quotation/itinerary';
import { QUOTATION_STATUSES, type PricingResult, type QuotationData, type QuotationStatus } from '@/lib/quotation/types';
import { Quotation } from '@/models/Quotation';
import { QuotationCounter } from '@/models/QuotationCounter';
import { Lead } from '@/models/Lead';
import { BookingRequest } from '@/models/BookingRequest';
import { applySupplierLinks, supplierLinkReadiness } from '@/services/supplier/quotationLink.service';
import { parseTravellerCounts } from '@/lib/tripDetails';

export type QResult<T> = { ok: true; value: T } | { ok: false; error: string; status: 400 | 404 | 409 | 422; details?: string[] };
const fail = (error: string, status: 400 | 404 | 409 | 422 = 400, details?: string[]): { ok: false; error: string; status: 400 | 404 | 409 | 422; details?: string[] } => ({ ok: false, error, status, details });
const isId = (id: unknown): id is string => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);

/** Lean record as stored. INTERNAL: contains supplier cost / margin / profit. */
export interface QuotationRecord {
  _id: unknown; quotationNumber: string; revision: number; idempotencyKey?: string; leadId?: unknown; status: QuotationStatus;
  statusHistory: Array<{ status: QuotationStatus; at: Date; by: string; note?: string }>; recordVersion: number; data: QuotationData;
  pricing: PricingResult | null; pricingErrors: string[]; supersededByRevision?: number;
  sharing: Array<{ channel: 'whatsapp' | 'email' | 'download'; at: Date; by: string }>;
  booking?: { reference: string; bookingRequestId?: string; convertedAt: Date; convertedBy: string }; createdBy: string; createdAt: Date; updatedAt: Date;
}

/** Allowed status transitions. `converted` is reachable only through convertToBooking. */
export const STATUS_TRANSITIONS: Record<QuotationStatus, readonly QuotationStatus[]> = {
  draft: ['ready_for_review'],
  ready_for_review: ['draft', 'shared', 'expired'],
  shared: ['viewed', 'accepted', 'rejected', 'expired'],
  viewed: ['accepted', 'rejected', 'expired'],
  accepted: [],
  rejected: [],
  expired: [],
  converted: []
};
/** Content is editable only while a draft. Everything else must be revised, never silently overwritten. */
export const isEditable = (status: QuotationStatus) => status === 'draft';

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : typeof d === 'string' ? d : undefined);
const idString = (v: unknown) => (v === undefined || v === null ? undefined : String(v));

/** Expiry is derived at read time so an out-of-date quotation can never be shown as live. */
export function effectiveStatus(record: Pick<QuotationRecord, 'status' | 'data'>, today = todayISOInIST()): QuotationStatus {
  const live: QuotationStatus[] = ['ready_for_review', 'shared', 'viewed'];
  const valid = record.data?.customerContent?.validUntil;
  return live.includes(record.status) && valid && valid < today ? 'expired' : record.status;
}

export function serializeQuotation(r: QuotationRecord) {
  return {
    id: String(r._id), quotationNumber: r.quotationNumber, revision: r.revision, reference: r.revision > 1 ? `${r.quotationNumber} (Revision ${r.revision})` : r.quotationNumber,
    leadId: idString(r.leadId), status: r.status, effectiveStatus: effectiveStatus(r), editable: isEditable(r.status), recordVersion: r.recordVersion,
    isLatestRevision: r.supersededByRevision === undefined, supersededByRevision: r.supersededByRevision,
    data: r.data, pricing: r.pricing, pricingErrors: r.pricingErrors ?? [],
    statusHistory: (r.statusHistory ?? []).map(h => ({ status: h.status, at: iso(h.at), by: h.by, note: h.note })),
    sharing: (r.sharing ?? []).map(s => ({ channel: s.channel, at: iso(s.at), by: s.by })),
    booking: r.booking ? { reference: r.booking.reference, convertedAt: iso(r.booking.convertedAt), convertedBy: r.booking.convertedBy } : undefined,
    createdBy: r.createdBy, createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt)
  };
}
export type InternalQuotation = ReturnType<typeof serializeQuotation>;

/** List row: no cost, margin or profit — just what the CRM needs. */
export function summarizeQuotation(r: QuotationRecord) {
  return { id: String(r._id), quotationNumber: r.quotationNumber, revision: r.revision, status: r.status, effectiveStatus: effectiveStatus(r), customerName: r.data?.customer?.name ?? '', total: r.pricing?.customerTotal ?? null, validUntil: r.data?.customerContent?.validUntil ?? '', leadId: idString(r.leadId), isLatestRevision: r.supersededByRevision === undefined, bookingReference: r.booking?.reference, createdAt: iso(r.createdAt) };
}

const leadEvent = async (leadId: unknown, actor: string, text: string) => {
  if (!leadId) return;
  try { await Lead.updateOne({ _id: leadId }, { $push: { events: { at: new Date(), type: 'NOTE', actor, text } } }); } catch { /* best-effort CRM history; never blocks the quotation */ }
};

export async function allocateQuotationNumber(now = new Date()): Promise<string> {
  const year = now.getUTCFullYear();
  const counter = await QuotationCounter.findOneAndUpdate({ _id: `QT-${year}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' }).lean();
  const seq = (counter as { seq: number } | null)?.seq;
  if (!seq) throw new Error('Unable to allocate a quotation number');
  return `QT-${year}-${String(seq).padStart(6, '0')}`;
}

function evaluate(data: QuotationData) {
  const priced = priceQuotationData(data);
  return priced.ok ? { pricing: priced.value, pricingErrors: [] as string[] } : { pricing: null, pricingErrors: priced.errors };
}

/** Builds an UNSAVED draft payload from a CRM lead. Never writes to, or changes, the lead. */
export async function prefillFromLead(leadId: string): Promise<QResult<{ leadId: string; data: Record<string, unknown> }>> {
  if (!isId(leadId)) return fail('Invalid lead id', 400);
  await connectDB();
  const lead = await Lead.findById(leadId).lean() as Record<string, any> | null;
  if (!lead) return fail('Lead not found', 404);
  const day = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : '');
  const startDate = day(lead.travelStartDate); const endDate = day(lead.travelEndDate);
  const destination = typeof lead.destination === 'string' ? lead.destination : '';
  const parsedTravellers = parseTravellerCounts(lead.message);
  // Prefer structured lead fields; fall back to the labelled legacy "Travellers:" line when those fields were not captured.
  const adults = Number.isInteger(lead.adults) && lead.adults > 0 ? lead.adults : parsedTravellers.adults ?? 1;
  const children = Number.isInteger(lead.children) && lead.children >= 0 ? lead.children : parsedTravellers.children ?? 0;
  const rooms = Number.isInteger(lead.rooms) && lead.rooms > 0 ? lead.rooms : parsedTravellers.rooms ?? 1;
  const data = {
    customer: { name: lead.name ?? '', phone: lead.phone ?? lead.whatsappNumber ?? '', email: lead.email ?? '' },
    trip: { tripType: 'round_trip', adults, children, rooms, startingDestination: lead.pickupLocation ?? '', finalDestination: destination, startDate, endDate, travelStyle: lead.travelStyle ?? '', budgetRange: lead.budget ?? '', specialRequirements: lead.message ?? '' },
    stops: destination && startDate && endDate ? [{ name: destination, arrivalDate: startDate, departureDate: endDate }] : [],
    days: [], hotels: [], transport: [], services: [], otherExpenses: [], additionalCharges: [],
    pricingConfig: { mode: 'margin', marginType: 'percentage', marginValue: 0, discountType: 'none', discountValue: 0, taxMode: 'none', taxRules: [], rounding: { mode: 'none', step: 1 }, priceDisplay: 'group' },
    customerContent: { inclusions: [], exclusions: [], paymentTerms: '', cancellationPolicy: { approved: false, text: '' }, importantNotes: [], validUntil: '' }
  };
  return { ok: true, value: { leadId, data } };
}

export async function createQuotation(input: { data: unknown; leadId?: string; idempotencyKey: unknown; actor: string }): Promise<QResult<{ quotation: InternalQuotation; replay: boolean }>> {
  const key = validateIdempotencyKey(input.idempotencyKey);
  if (!key.valid) return fail('A valid Idempotency-Key is required', 400);
  if (input.leadId !== undefined && !isId(input.leadId)) return fail('Invalid lead id', 400);
  const parsedRaw = parseQuotationData(input.data);
  if (!parsedRaw.ok) return fail('Invalid quotation', 422, parsedRaw.errors);
  const parsed = await applySupplierLinks(parsedRaw.value);
  if (!parsed.ok) return fail('Invalid quotation', 422, parsed.errors);
  await connectDB();
  await ensureModelIndexes(Quotation); // unique {quotationNumber, revision} + idempotencyKey must exist before the first write
  const existing = await Quotation.findOne({ idempotencyKey: key.key }).lean() as QuotationRecord | null;
  if (existing) return { ok: true, value: { quotation: serializeQuotation(existing), replay: true } };
  if (input.leadId && !(await Lead.exists({ _id: input.leadId }))) return fail('Lead not found', 404);
  const quotationNumber = await allocateQuotationNumber();
  const now = new Date();
  try {
    const created = await Quotation.create({
      quotationNumber, revision: 1, idempotencyKey: key.key, ...(input.leadId ? { leadId: input.leadId } : {}), status: 'draft', statusHistory: [{ status: 'draft', at: now, by: input.actor }],
      recordVersion: 1, data: parsed.value, ...evaluate(parsed.value), sharing: [], createdBy: input.actor
    });
    await leadEvent(input.leadId, input.actor, `Quotation ${quotationNumber} created (draft)`);
    return { ok: true, value: { quotation: serializeQuotation(toRecord(created)), replay: false } };
  } catch (error) {
    if ((error as { code?: number }).code === 11000) { // concurrent duplicate submit of the same key
      const winner = await Quotation.findOne({ idempotencyKey: key.key }).lean() as QuotationRecord | null;
      if (winner) return { ok: true, value: { quotation: serializeQuotation(winner), replay: true } };
    }
    throw error;
  }
}


function travellerLabel(value: number | undefined, singular: string, plural = `${singular}s`): string | undefined {
  if (value === undefined) return undefined;
  return `${value} ${value === 1 ? singular : plural}`;
}

/** Refuse customer-facing quotation progression when explicit linked-enquiry group counts disagree. */
async function linkedLeadTravellerProblems(current: QuotationRecord): Promise<string[]> {
  if (!current.leadId) return [];
  const lead = await Lead.findById(current.leadId).lean() as Record<string, unknown> | null;
  if (!lead) return [];

  const parsed = parseTravellerCounts(lead.message);
  const expected = {
    adults: typeof lead.adults === 'number' && lead.adults > 0 ? lead.adults : parsed.adults,
    children: typeof lead.children === 'number' ? lead.children : parsed.children,
    rooms: typeof lead.rooms === 'number' && lead.rooms > 0 ? lead.rooms : parsed.rooms
  };
  const actual = current.data.trip;
  const problems: string[] = [];
  for (const key of ['adults', 'children', 'rooms'] as const) {
    const enquiryCount = expected[key];
    if (enquiryCount !== undefined && actual[key] !== enquiryCount) {
      const [singular, plural] = key === 'adults' ? ['adult', 'adults'] : key === 'children' ? ['child', 'children'] : ['room', 'rooms'];
      problems.push(`Traveller mismatch with linked enquiry: enquiry ${travellerLabel(enquiryCount, singular, plural)}, quotation ${travellerLabel(actual[key], singular, plural)}. Correct the quotation before marking it ready or sharing it.`);
    }
  }
  return problems;
}

const toRecord = (doc: unknown): QuotationRecord => ((doc as { toObject?: () => unknown }).toObject?.() ?? doc) as QuotationRecord;

export async function getQuotation(id: string): Promise<QResult<InternalQuotation>> {
  if (!isId(id)) return fail('Quotation not found', 404);
  await connectDB();
  const r = await Quotation.findById(id).lean() as QuotationRecord | null;
  return r ? { ok: true, value: serializeQuotation(r) } : fail('Quotation not found', 404);
}

export async function listQuotations(filter: { leadId?: string; limit?: number }): Promise<QResult<ReturnType<typeof summarizeQuotation>[]>> {
  if (filter.leadId !== undefined && !isId(filter.leadId)) return fail('Invalid lead id', 400);
  await connectDB();
  const rows = await Quotation.find(filter.leadId ? { leadId: filter.leadId } : {}).sort({ createdAt: -1 }).limit(Math.min(filter.limit ?? 100, 200)).lean() as QuotationRecord[];
  return { ok: true, value: rows.map(summarizeQuotation) };
}

export async function listRevisions(id: string): Promise<QResult<ReturnType<typeof summarizeQuotation>[]>> {
  const current = await getQuotation(id);
  if (!current.ok) return current;
  const rows = await Quotation.find({ quotationNumber: current.value.quotationNumber }).sort({ revision: 1 }).limit(100).lean() as QuotationRecord[];
  return { ok: true, value: rows.map(summarizeQuotation) };
}

/** Draft save with optimistic locking. Pricing is ALWAYS recomputed here; client totals are ignored. */
export async function saveDraft(id: string, expectedVersion: unknown, rawData: unknown): Promise<QResult<InternalQuotation>> {
  if (!isId(id)) return fail('Quotation not found', 404);
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) return fail('recordVersion is required', 400);
  const parsedRaw = parseQuotationData(rawData);
  if (!parsedRaw.ok) return fail('Invalid quotation', 422, parsedRaw.errors);
  const parsed = await applySupplierLinks(parsedRaw.value);
  if (!parsed.ok) return fail('Invalid quotation', 422, parsed.errors);
  await connectDB();
  const updated = await Quotation.findOneAndUpdate({ _id: id, status: 'draft', recordVersion: expectedVersion }, { $set: { data: parsed.value, ...evaluate(parsed.value) }, $inc: { recordVersion: 1 } }, { returnDocument: 'after' }).lean() as QuotationRecord | null;
  if (updated) return { ok: true, value: serializeQuotation(updated) };
  const current = await Quotation.findById(id).lean() as QuotationRecord | null;
  if (!current) return fail('Quotation not found', 404);
  return current.status !== 'draft' ? fail('This quotation is no longer a draft. Create a revision to change it.', 409) : fail('This draft was changed elsewhere. Reload before saving.', 409);
}

export async function transitionStatus(id: string, to: unknown, actor: string, note?: string): Promise<QResult<InternalQuotation>> {
  if (!isId(id)) return fail('Quotation not found', 404);
  if (typeof to !== 'string' || !(QUOTATION_STATUSES as readonly string[]).includes(to)) return fail('Invalid status', 400);
  const target = to as QuotationStatus;
  await connectDB();
  const current = await Quotation.findById(id).lean() as QuotationRecord | null;
  if (!current) return fail('Quotation not found', 404);
  if (current.supersededByRevision !== undefined) return fail('A newer revision exists; this revision is read-only.', 409);
  const eff = effectiveStatus(current);
  if (eff === 'expired' && target !== 'expired') return fail('This quotation has expired. Create a revision with a new validity date.', 409);
  if (!STATUS_TRANSITIONS[current.status].includes(target)) return fail(`Cannot change status from ${current.status} to ${target}`, 409);
  if (target === 'ready_for_review' || target === 'shared') {
    const problems = [
      ...readinessErrors(current.data, current.pricing, todayISOInIST()),
      ...(await supplierLinkReadiness(current.data)),
      ...(await linkedLeadTravellerProblems(current))
    ];
    if (problems.length) return fail('Quotation is not ready', 422, problems);
  }
  const cleanNote = typeof note === 'string' ? note.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 500) : undefined;
  const updated = await Quotation.findOneAndUpdate({ _id: id, status: current.status, recordVersion: current.recordVersion }, { $set: { status: target }, $inc: { recordVersion: 1 }, $push: { statusHistory: { status: target, at: new Date(), by: actor, ...(cleanNote ? { note: cleanNote } : {}) } } }, { returnDocument: 'after' }).lean() as QuotationRecord | null;
  if (!updated) return fail('The quotation changed while updating. Reload and retry.', 409);
  await leadEvent(current.leadId, actor, `Quotation ${current.quotationNumber} rev ${current.revision}: ${current.status} -> ${target}`);
  return { ok: true, value: serializeQuotation(updated) };
}

/** Creates the next revision as a new draft. The previous revision and its pricing are preserved untouched. */
export async function reviseQuotation(id: string, actor: string, idempotencyKeyRaw: unknown): Promise<QResult<{ quotation: InternalQuotation; replay: boolean }>> {
  if (!isId(id)) return fail('Quotation not found', 404);
  const key = validateIdempotencyKey(idempotencyKeyRaw);
  if (!key.valid) return fail('A valid Idempotency-Key is required', 400);
  await connectDB();
  await ensureModelIndexes(Quotation);
  const replay = await Quotation.findOne({ idempotencyKey: key.key }).lean() as QuotationRecord | null;
  if (replay) return { ok: true, value: { quotation: serializeQuotation(replay), replay: true } };
  const source = await Quotation.findById(id).lean() as QuotationRecord | null;
  if (!source) return fail('Quotation not found', 404);
  if (source.status === 'draft') return fail('A draft can be edited directly; no revision is needed.', 409);
  if (source.status === 'converted') return fail('A converted quotation cannot be revised.', 409);
  if (source.supersededByRevision !== undefined) return fail('A newer revision already exists.', 409);
  const next = source.revision + 1;
  const data = structuredClone(source.data);
  data.customerContent.validUntil = ''; // a revision always needs a fresh, explicit validity date
  const now = new Date();
  try {
    const created = await Quotation.create({
      quotationNumber: source.quotationNumber, revision: next, idempotencyKey: key.key, ...(source.leadId ? { leadId: source.leadId } : {}), status: 'draft',
      statusHistory: [{ status: 'draft', at: now, by: actor, note: `Revision ${next} of ${source.quotationNumber}` }], recordVersion: 1, data, ...evaluate(data), sharing: [], createdBy: actor
    });
    await Quotation.findOneAndUpdate({ _id: id, supersededByRevision: { $exists: false } }, { $set: { supersededByRevision: next }, $inc: { recordVersion: 1 } });
    await leadEvent(source.leadId, actor, `Quotation ${source.quotationNumber} revision ${next} drafted (revision ${source.revision} preserved)`);
    return { ok: true, value: { quotation: serializeQuotation(toRecord(created)), replay: false } };
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return fail('A revision for this quotation was just created. Reload.', 409);
    throw error;
  }
}

export async function recordShare(id: string, channel: 'whatsapp' | 'email' | 'download', actor: string): Promise<QResult<InternalQuotation>> {
  const current = await getQuotation(id);
  if (!current.ok) return current;
  const status = current.value.status;
  if (channel === 'download' && status === 'draft') return current; // internal preview only
  if (!['ready_for_review', 'shared', 'viewed'].includes(status)) return fail(`A ${status} quotation cannot be shared`, 409);
  if (status === 'ready_for_review' && channel !== 'download') {
    const moved = await transitionStatus(id, 'shared', actor, `Shared via ${channel}`);
    if (!moved.ok) return moved;
  }
  await Quotation.updateOne({ _id: id }, { $push: { sharing: { channel, at: new Date(), by: actor } } });
  return getQuotation(id);
}

/** Customer-safe projection of a stored quotation (the only input to preview / PDF / share text). */
export async function getCustomerViewFor(id: string): Promise<QResult<{ view: CustomerQuotationView; quotationNumber: string; email: string; status: QuotationStatus }>> {
  if (!isId(id)) return fail('Quotation not found', 404);
  await connectDB();
  const r = await Quotation.findById(id).lean() as QuotationRecord | null;
  if (!r) return fail('Quotation not found', 404);
  if (!r.pricing) return fail('Pricing is incomplete; a customer document cannot be generated', 422, r.pricingErrors);
  const duration = tripDuration(r.data.trip.startDate, r.data.trip.endDate);
  if (!duration) return fail('Valid travel dates are required for a customer document', 422);
  const firstShare = (r.sharing ?? []).find(s => s.channel !== 'download')?.at;
  const issueDate = (firstShare instanceof Date ? firstShare.toISOString() : todayISOInIST()).slice(0, 10);
  const view = buildCustomerView({ quotationNumber: r.quotationNumber, revision: r.revision, issueDate, data: { ...r.data, days: renumberDays(r.data.days, r.data.trip.startDate) }, pricing: r.pricing });
  return { ok: true, value: { view, quotationNumber: r.quotationNumber, email: r.data.customer.email, status: r.status } };
}

/** Accepted -> Converted. Claims the quotation atomically first so a double click cannot create two bookings. */
export async function convertToBooking(id: string, actor: string): Promise<QResult<InternalQuotation>> {
  if (!isId(id)) return fail('Quotation not found', 404);
  await connectDB();
  const claimed = await Quotation.findOneAndUpdate({ _id: id, status: 'accepted', supersededByRevision: { $exists: false } }, { $set: { status: 'converted' }, $inc: { recordVersion: 1 } }, { returnDocument: 'before' }).lean() as QuotationRecord | null;
  if (!claimed) {
    const current = await Quotation.findById(id).lean() as QuotationRecord | null;
    if (!current) return fail('Quotation not found', 404);
    return fail(current.status === 'converted' ? 'Already converted to a booking' : 'Only an accepted, latest-revision quotation can be converted', 409);
  }
  try {
    const lead = claimed.leadId ? await Lead.findById(claimed.leadId).lean() as Record<string, any> | null : null;
    const reference = await generateBookingId();
    const d = claimed.data;
    const booking = await BookingRequest.create({
      referenceId: reference, type: 'journey', name: d.customer.name, phone: d.customer.phone || 'Not provided', ...(d.customer.email ? { email: d.customer.email } : {}),
      itemName: `${claimed.quotationNumber} — ${d.trip.startingDestination} to ${d.trip.finalDestination}`, destination: d.trip.finalDestination,
      dates: `${d.trip.startDate} to ${d.trip.endDate}`, travelers: `${d.trip.adults} adults${d.trip.children ? `, ${d.trip.children} children` : ''}`, status: 'new',
      details: {
        convertedFromQuotation: { quotationNumber: claimed.quotationNumber, revision: claimed.revision }, leadId: claimed.leadId ? String(claimed.leadId) : undefined,
        leadAttribution: lead ? { source: lead.source, sourceDetail: lead.sourceDetail, utmSource: lead.utmSource, utmMedium: lead.utmMedium, utmCampaign: lead.utmCampaign } : undefined
      }
    });
    const done = await Quotation.findOneAndUpdate({ _id: id }, { $set: { booking: { reference, bookingRequestId: String((booking as { _id: unknown })._id), convertedAt: new Date(), convertedBy: actor } }, $push: { statusHistory: { status: 'converted', at: new Date(), by: actor, note: `Booking ${reference}` } } }, { returnDocument: 'after' }).lean() as QuotationRecord | null;
    await leadEvent(claimed.leadId, actor, `Quotation ${claimed.quotationNumber} converted to booking ${reference}`);
    return { ok: true, value: serializeQuotation(done ?? { ...claimed, status: 'converted' }) };
  } catch (error) {
    // If the BookingRequest was already written, keep the claim and link it: releasing would let a retry create a second booking.
    const written = await BookingRequest.findOne({ 'details.convertedFromQuotation.quotationNumber': claimed.quotationNumber, 'details.convertedFromQuotation.revision': claimed.revision }).lean() as { _id: unknown; referenceId: string } | null;
    if (written) await Quotation.updateOne({ _id: id, booking: { $exists: false } }, { $set: { booking: { reference: written.referenceId, bookingRequestId: String(written._id), convertedAt: new Date(), convertedBy: actor } } }).catch(() => undefined);
    else await Quotation.updateOne({ _id: id, status: 'converted', booking: { $exists: false } }, { $set: { status: 'accepted' } }); // nothing was created: release the claim so it can be retried
    throw error;
  }
}
