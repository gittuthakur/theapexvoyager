import { connectDB } from '@/lib/mongodb';
import { ensureModelIndexes } from '@/lib/ensureIndexes';
import { escapeRegExp } from '@/lib/regex';
import { isValidCalendarDateISO, todayISOInIST } from '@/lib/dateValidation';
import { parseRateInput, placeKey } from '@/lib/supplier/validation';
import { validateTransition } from '@/lib/supplier/availability';
import { compareRates, deriveHotelFields, deriveTransportFields, effectiveAvailability, evaluateRate, hotelWindow, newLineId, rangesOverlap, rateKey, transportWindow, REASON_TEXT, type AvailabilityLike, type CompareRow, type RateRecordLike, type SupplierLike } from '@/lib/supplier/rates';
import type { AvailabilityState, RateInput } from '@/lib/supplier/types';
import { Supplier, type SupplierRecord } from '@/models/Supplier';
import { SupplierRate, type SupplierRateRecord } from '@/models/SupplierRate';
import { SupplierAvailability, type AvailabilityRecord } from '@/models/SupplierAvailability';
import { addSupplierEvent, fail, isId, type SResult } from './supplier.service';

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null);
const INPUT_KEYS = ['kind', 'destination', 'seasonLabel', 'validFrom', 'validTo', 'blackoutDates', 'supplierReference', 'notes', 'hotel', 'transport'] as const;
const inputOf = (r: SupplierRateRecord): RateInput => Object.fromEntries(INPUT_KEYS.map(k => [k, (r as unknown as Record<string, unknown>)[k]])) as unknown as RateInput;

/** Internal view. Net rates are supplier cost: OWNER-gated routes only. */
export function serializeRate(r: SupplierRateRecord, today = todayISOInIST()) {
  const ev = evaluateRate(r as unknown as RateRecordLike, { from: r.validFrom, to: r.validFrom }, today);
  return { id: String(r._id), supplierId: String(r.supplierId), ...inputOf(r), status: r.status, recordVersion: r.recordVersion, expired: r.validTo < today, current: r.status === 'active' && r.validFrom <= today && today <= r.validTo, notYetValid: r.validFrom > today, ineligibleNow: ev.reasons.filter(x => x === 'expired' || x === 'archived'),
    revisions: (r.revisions ?? []).map(v => ({ version: v.version, at: iso(v.at), by: v.by, input: v.input })), updatedBy: r.updatedBy, updatedAt: iso(r.updatedAt), createdAt: iso(r.createdAt) };
}
export type InternalRate = ReturnType<typeof serializeRate>;
const asLike = (r: SupplierRateRecord): RateRecordLike => ({ ...inputOf(r), id: String(r._id), supplierId: String(r.supplierId), status: r.status, recordVersion: r.recordVersion });
const supplierLike = (s: SupplierRecord): SupplierLike => ({ id: String(s._id), code: s.code, businessName: s.businessName, status: s.status, properties: (s.properties ?? []) as SupplierLike['properties'] });

async function overlapsExisting(rate: RateInput, supplierId: string, excludeId?: string): Promise<boolean> {
  const peers = await SupplierRate.find({ supplierId, kind: rate.kind, status: 'active', ...(excludeId ? { _id: { $ne: excludeId } } : {}) }).lean() as SupplierRateRecord[];
  const key = rateKey({ supplierId, kind: rate.kind, hotel: rate.hotel, transport: rate.transport });
  return peers.some(p => rateKey({ supplierId, kind: p.kind, hotel: p.hotel, transport: p.transport }) === key && rangesOverlap({ from: p.validFrom, to: p.validTo }, { from: rate.validFrom, to: rate.validTo }));
}

export async function createRate(supplierId: string, raw: unknown, actor: string): Promise<SResult<InternalRate>> {
  if (!isId(supplierId)) return fail('Supplier not found', 404);
  await connectDB();
  const supplier = await Supplier.findById(supplierId).lean() as SupplierRecord | null;
  if (!supplier) return fail('Supplier not found', 404);
  if (supplier.status !== 'active') return fail('Rates can only be added to an active supplier', 409);
  const parsed = parseRateInput(raw, supplier.type, supplier.properties ?? []);
  if (!parsed.ok) return fail('Invalid rate', 422, parsed.errors);
  if (await overlapsExisting(parsed.value, supplierId)) return fail('An active rate for the same product already covers some of these dates — adjust the validity or archive the older rate', 409);
  const doc = await SupplierRate.create({ ...parsed.value, supplierId, destinationKey: placeKey(parsed.value.destination), status: 'active', recordVersion: 1, revisions: [], createdBy: actor, updatedBy: actor });
  return { ok: true, value: serializeRate(doc.toObject() as SupplierRateRecord) };
}

/** Optimistic-locked rate update. The previous version is appended to `revisions` (immutable history). */
export async function updateRate(supplierId: string, rateId: string, expectedVersion: unknown, raw: unknown, actor: string): Promise<SResult<InternalRate>> {
  if (!isId(supplierId) || !isId(rateId)) return fail('Rate not found', 404);
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) return fail('recordVersion is required', 400);
  await connectDB();
  const supplier = await Supplier.findById(supplierId).lean() as SupplierRecord | null;
  const current = await SupplierRate.findOne({ _id: rateId, supplierId }).lean() as SupplierRateRecord | null;
  if (!supplier || !current) return fail('Rate not found', 404);
  if (current.status === 'archived') return fail('This rate is archived', 409);
  const parsed = parseRateInput(raw, supplier.type, supplier.properties ?? []);
  if (!parsed.ok) return fail('Invalid rate', 422, parsed.errors);
  if (parsed.value.kind !== current.kind) return fail('Rate kind cannot be changed', 409);
  if (await overlapsExisting(parsed.value, supplierId, rateId)) return fail('An active rate for the same product already covers some of these dates', 409);
  const updated = await SupplierRate.findOneAndUpdate({ _id: rateId, supplierId, recordVersion: expectedVersion, status: 'active' }, { $set: { ...parsed.value, destinationKey: placeKey(parsed.value.destination), updatedBy: actor }, $inc: { recordVersion: 1 }, $push: { revisions: { version: current.recordVersion, at: new Date(), by: actor, input: inputOf(current) } } }, { returnDocument: 'after' }).lean() as SupplierRateRecord | null;
  return updated ? { ok: true, value: serializeRate(updated) } : fail('This rate was changed elsewhere. Reload before saving.', 409);
}

export async function setRateStatus(supplierId: string, rateId: string, to: unknown, actor: string): Promise<SResult<InternalRate>> {
  if (!isId(supplierId) || !isId(rateId)) return fail('Rate not found', 404);
  if (to !== 'active' && to !== 'archived') return fail('Invalid status', 400);
  await connectDB();
  const current = await SupplierRate.findOne({ _id: rateId, supplierId }).lean() as SupplierRateRecord | null;
  if (!current) return fail('Rate not found', 404);
  if (current.status === to) return fail(`Rate is already ${to}`, 409);
  if (to === 'active' && (await overlapsExisting(inputOf(current), supplierId, rateId))) return fail('Cannot restore: another active rate covers these dates', 409);
  const updated = await SupplierRate.findOneAndUpdate({ _id: rateId, supplierId, recordVersion: current.recordVersion, status: current.status }, { $set: { status: to, updatedBy: actor }, $inc: { recordVersion: 1 }, $push: { revisions: { version: current.recordVersion, at: new Date(), by: actor, input: inputOf(current) } } }, { returnDocument: 'after' }).lean() as SupplierRateRecord | null;
  return updated ? { ok: true, value: serializeRate(updated) } : fail('This rate changed while updating. Reload and retry.', 409);
}

export interface RateFilter { supplierId?: string; kind?: string; destination?: string; status?: string; expired?: string; limit?: number }
export async function listRates(f: RateFilter): Promise<SResult<InternalRate[]>> {
  const q: Record<string, unknown> = {};
  if (f.supplierId) { if (!isId(f.supplierId)) return fail('Supplier not found', 404); q.supplierId = f.supplierId; }
  if (f.kind) { if (f.kind !== 'hotel' && f.kind !== 'transport') return fail('Invalid kind', 400); q.kind = f.kind; }
  q.status = f.status === 'archived' ? 'archived' : 'active';
  const today = todayISOInIST();
  if (f.expired === 'only') q.validTo = { $lt: today }; else if (f.expired === 'hide') q.validTo = { $gte: today };
  if (f.destination?.trim()) q.destinationKey = new RegExp(escapeRegExp(placeKey(f.destination.slice(0, 80))));
  await connectDB();
  const rows = await SupplierRate.find(q).sort({ validTo: 1 }).limit(Math.min(f.limit ?? 200, 300)).lean() as SupplierRateRecord[];
  return { ok: true, value: rows.map(r => serializeRate(r, today)) };
}

export async function getRate(rateId: string): Promise<SResult<InternalRate>> {
  if (!isId(rateId)) return fail('Rate not found', 404);
  await connectDB();
  const r = await SupplierRate.findById(rateId).lean() as SupplierRateRecord | null;
  return r ? { ok: true, value: serializeRate(r) } : fail('Rate not found', 404);
}

// ---- availability --------------------------------------------------------------------------------------------------
export function serializeAvailability(a: AvailabilityRecord, today = todayISOInIST()) {
  const eff = effectiveAvailability(a, today);
  return { id: String(a._id), supplierId: String(a.supplierId), rateId: String(a.rateId), windowFrom: a.windowFrom, windowTo: a.windowTo, status: a.status, effectiveStatus: eff.status, stale: eff.stale, holdExpired: eff.holdExpired,
    lastCheckedAt: iso(a.lastCheckedAt), lastCheckedBy: a.lastCheckedBy, supplierResponse: a.supplierResponse, confirmationReference: a.confirmationReference, holdUntil: a.holdUntil, inquirySentAt: iso(a.inquirySentAt), respondedAt: iso(a.respondedAt),
    recordVersion: a.recordVersion, history: (a.history ?? []).map(h => ({ ...h, at: iso(h.at) })) };
}
export type InternalAvailability = ReturnType<typeof serializeAvailability>;

/** Creates (or returns the existing) tracking record for a rate and window. Starts as "not checked". */
export async function ensureAvailability(supplierId: string, rateId: string, window: { from: unknown; to: unknown }): Promise<SResult<InternalAvailability>> {
  if (!isId(supplierId) || !isId(rateId)) return fail('Rate not found', 404);
  if (typeof window.from !== 'string' || typeof window.to !== 'string' || !isValidCalendarDateISO(window.from) || !isValidCalendarDateISO(window.to) || window.to < window.from) return fail('Invalid availability window', 422);
  await connectDB();
  await ensureModelIndexes(SupplierAvailability); // unique {rateId, windowFrom, windowTo}
  const rate = await SupplierRate.findOne({ _id: rateId, supplierId }).lean() as SupplierRateRecord | null;
  if (!rate) return fail('Rate not found', 404);
  if (window.from < rate.validFrom || window.to > rate.validTo) return fail('Availability can only be tracked inside the rate validity', 422);
  const found = await SupplierAvailability.findOneAndUpdate({ rateId, windowFrom: window.from, windowTo: window.to }, { $setOnInsert: { supplierId, rateId, windowFrom: window.from, windowTo: window.to, status: 'not_checked', recordVersion: 1, history: [] } }, { upsert: true, returnDocument: 'after' }).lean() as AvailabilityRecord;
  return { ok: true, value: serializeAvailability(found) };
}

/** Explicit, validated, atomic status change. Only the caller that read `expectedVersion` can win. */
export async function transitionAvailability(supplierId: string, availabilityId: string, expectedVersion: unknown, rawInput: unknown, actor: string): Promise<SResult<InternalAvailability>> {
  if (!isId(supplierId) || !isId(availabilityId)) return fail('Availability record not found', 404);
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) return fail('recordVersion is required', 400);
  await connectDB();
  const current = await SupplierAvailability.findOne({ _id: availabilityId, supplierId }).lean() as AvailabilityRecord | null;
  if (!current) return fail('Availability record not found', 404);
  const v = validateTransition(current.status, rawInput);
  if (!v.ok) return fail('Invalid availability change', 422, v.errors);
  const rate = await SupplierRate.findById(current.rateId).select('status').lean() as { status: string } | null;
  if (!rate || rate.status !== 'active') return fail('The rate is archived; availability cannot be changed', 409);
  const now = new Date(); const { to, supplierResponse, confirmationReference, holdUntil } = v.value;
  const responded = to === 'available' || to === 'unavailable' || to === 'temporarily_held' || to === 'confirmed';
  const set: Record<string, unknown> = { status: to, lastCheckedAt: now, lastCheckedBy: actor, holdUntil: to === 'temporarily_held' ? holdUntil : '' };
  if (supplierResponse) set.supplierResponse = supplierResponse;
  if (to === 'confirmed') set.confirmationReference = confirmationReference; else if (to === 'unavailable' || to === 'not_checked' || to === 'inquiry_sent') set.confirmationReference = '';
  if (to === 'inquiry_sent') { set.inquirySentAt = now; set.respondedAt = null; }
  if (responded && current.status === 'inquiry_sent') set.respondedAt = now;
  const updated = await SupplierAvailability.findOneAndUpdate({ _id: availabilityId, supplierId, recordVersion: expectedVersion, status: current.status }, { $set: set, $inc: { recordVersion: 1 }, $push: { history: { from: current.status, to, at: now, by: actor, ...(supplierResponse ? { supplierResponse } : {}), ...(confirmationReference ? { confirmationReference } : {}) } } }, { returnDocument: 'after' }).lean() as AvailabilityRecord | null;
  if (!updated) return fail('This availability record changed elsewhere. Reload before updating.', 409);
  // Performance log (append-only counts). Response time is only recorded when BOTH timestamps exist.
  const extras = { rateId: String(current.rateId), availabilityId };
  if (to === 'inquiry_sent') await addSupplierEvent(supplierId, 'enquiry_sent', actor, supplierResponse, extras);
  else if (current.status === 'inquiry_sent' && (to === 'available' || to === 'unavailable')) await addSupplierEvent(supplierId, 'availability_response', actor, supplierResponse, { ...extras, ...(current.inquirySentAt ? { respondedAfterMs: Math.max(0, now.getTime() - new Date(current.inquirySentAt).getTime()) } : {}) });
  else if ((to === 'available' || to === 'unavailable') && current.status !== 'confirmed') await addSupplierEvent(supplierId, 'availability_response', actor, supplierResponse, extras);
  if (to === 'confirmed') await addSupplierEvent(supplierId, 'confirmed', actor, confirmationReference, extras);
  if (current.status === 'confirmed' && to === 'unavailable') await addSupplierEvent(supplierId, 'cancelled', actor, supplierResponse, extras);
  return { ok: true, value: serializeAvailability(updated) };
}

export async function listAvailability(f: { supplierId?: string; status?: string; limit?: number }): Promise<SResult<Array<InternalAvailability & { supplierCode: string; supplierName: string }>>> {
  const q: Record<string, unknown> = {};
  if (f.supplierId) { if (!isId(f.supplierId)) return fail('Supplier not found', 404); q.supplierId = f.supplierId; }
  if (f.status) { if (!(['not_checked', 'inquiry_sent', 'available', 'unavailable', 'temporarily_held', 'confirmed'] as AvailabilityState[]).includes(f.status as AvailabilityState)) return fail('Invalid status', 400); q.status = f.status; }
  await connectDB();
  const rows = await SupplierAvailability.find(q).sort({ updatedAt: -1 }).limit(Math.min(f.limit ?? 200, 300)).lean() as AvailabilityRecord[];
  const suppliers = await Supplier.find({ _id: { $in: [...new Set(rows.map(r => String(r.supplierId)))] } }).select('code businessName').lean() as Array<{ _id: unknown; code: string; businessName: string }>;
  const byId = new Map(suppliers.map(s => [String(s._id), s]));
  return { ok: true, value: rows.map(r => ({ ...serializeAvailability(r), supplierCode: byId.get(String(r.supplierId))?.code ?? '', supplierName: byId.get(String(r.supplierId))?.businessName ?? '' })) };
}

// ---- quotation-facing search / compare / import -------------------------------------------------------------------
export interface SearchParams { kind: 'hotel' | 'transport'; destination: string; from: string; nights?: number; days?: number; rooms?: number; vehicles?: number; estimatedKm?: number | null; supplierId?: string }
async function loadFor(rateIds: string[], supplierIds: string[], window: { from: string; to: string }) {
  const [suppliers, avs] = await Promise.all([
    Supplier.find({ _id: { $in: supplierIds } }).lean() as Promise<SupplierRecord[]>,
    SupplierAvailability.find({ rateId: { $in: rateIds }, windowFrom: { $lte: window.from }, windowTo: { $gte: window.to } }).lean() as Promise<AvailabilityRecord[]>
  ]);
  const sup = new Map(suppliers.map(s => [String(s._id), supplierLike(s)]));
  const av = new Map<string, AvailabilityLike | null>();
  for (const a of avs) av.set(String(a.rateId), { id: String(a._id), status: a.status, confirmationReference: a.confirmationReference, windowFrom: a.windowFrom, windowTo: a.windowTo, lastCheckedAt: a.lastCheckedAt, holdUntil: a.holdUntil });
  return { sup, av };
}

/** Searches ACTIVE suppliers' rates for a destination and compares them for the stay. Ineligible rates are listed with reasons. */
export async function searchSupplierRates(p: SearchParams): Promise<SResult<CompareRow[]>> {
  if (p.kind !== 'hotel' && p.kind !== 'transport') return fail('Invalid kind', 400);
  if (typeof p.from !== 'string' || !isValidCalendarDateISO(p.from)) return fail('A valid start date is required', 422);
  const len = p.kind === 'hotel' ? p.nights : p.days;
  if (!Number.isInteger(len) || (len as number) < 1 || (len as number) > 90) return fail(p.kind === 'hotel' ? 'Nights must be 1-90' : 'Days must be 1-90', 422);
  if (!p.destination.trim()) return fail('A destination is required', 422);
  if (p.supplierId && !isId(p.supplierId)) return fail('Supplier not found', 404);
  const window = p.kind === 'hotel' ? hotelWindow(p.from, len as number) : transportWindow(p.from, len as number);
  await connectDB();
  const rows = await SupplierRate.find({ kind: p.kind, status: 'active', destinationKey: new RegExp(escapeRegExp(placeKey(p.destination.slice(0, 80)))), ...(p.supplierId ? { supplierId: p.supplierId } : {}) }).limit(300).lean() as SupplierRateRecord[];
  const { sup, av } = await loadFor(rows.map(r => String(r._id)), [...new Set(rows.map(r => String(r.supplierId)))], window);
  const today = todayISOInIST();
  const compared = compareRates(rows.map(asLike), sup, av, { today, window, rooms: p.rooms, nights: p.nights, vehicles: p.vehicles, days: p.days, estimatedKm: p.estimatedKm });
  return { ok: true, value: compared };
}

/** Builds the quotation line draft for ONE explicitly chosen rate. Refuses anything that is not a current, eligible rate. */
export async function buildImportLine(p: { rateId: string; from: string; nights?: number; days?: number; rooms?: number; vehicles?: number; estimatedKm?: number | null }): Promise<SResult<{ kind: 'hotel' | 'transport'; line: Record<string, unknown>; warnings: string[] }>> {
  if (!isId(p.rateId)) return fail('Rate not found', 404);
  if (typeof p.from !== 'string' || !isValidCalendarDateISO(p.from)) return fail('A valid start date is required', 422);
  await connectDB();
  const rate = await SupplierRate.findById(p.rateId).lean() as SupplierRateRecord | null;
  if (!rate) return fail('Rate not found', 404);
  const supplier = await Supplier.findById(rate.supplierId).lean() as SupplierRecord | null;
  if (!supplier) return fail('Supplier not found', 404);
  const len = rate.kind === 'hotel' ? p.nights : p.days;
  if (!Number.isInteger(len) || (len as number) < 1 || (len as number) > 90) return fail('Invalid number of nights/days', 422);
  const window = rate.kind === 'hotel' ? hotelWindow(p.from, len as number) : transportWindow(p.from, len as number);
  const today = todayISOInIST();
  const ev = evaluateRate(asLike(rate), window, today, supplier.status);
  if (!ev.eligible) return fail('This rate cannot be used for these dates', 409, ev.reasons.map(r => REASON_TEXT[r]));
  const { av } = await loadFor([p.rateId], [String(rate.supplierId)], window);
  const avail = av.get(p.rateId) ?? null; const sl = supplierLike(supplier); const rl = asLike(rate);
  const link = { supplierId: sl.id, supplierCode: sl.code, rateId: p.rateId, rateVersion: rate.recordVersion, windowFrom: window.from, windowTo: window.to, ...(avail ? { availabilityId: avail.id } : {}), importedAt: new Date().toISOString() };
  const warnings: string[] = [];
  if (effectiveAvailability(avail, today).status !== 'confirmed') warnings.push('Availability is not confirmed — the supplier rate does not guarantee the service.');
  if (rate.kind === 'hotel') {
    const f = deriveHotelFields(rl, sl, avail, window, today); if (!f) return fail('The rate references a property that no longer exists', 409);
    return { ok: true, value: { kind: 'hotel', warnings, line: { id: newLineId(), ...f, rooms: p.rooms ?? 1, nights: len, customerPrice: null, supplierLink: link } } };
  }
  const f = deriveTransportFields(rl, sl, p.estimatedKm ?? null, avail, window, today);
  if (!f || f.error) return fail(f?.error ?? 'Invalid transport rate', 422);
  const { error: _unused, ...fields } = f; void _unused;
  return { ok: true, value: { kind: 'transport', warnings, line: { id: newLineId(), ...fields, vehicleCount: p.vehicles ?? 1, days: len, route: rate.transport?.route ?? '', extraKm: 0, parkingTollTotal: rate.transport?.tollParkingPerTrip ?? 0, customerPrice: null, supplierLink: { ...link, ...(p.estimatedKm ? { estimatedKm: p.estimatedKm } : {}) } } } };
}
