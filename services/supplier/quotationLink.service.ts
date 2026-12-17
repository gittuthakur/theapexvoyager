import { connectDB } from '@/lib/mongodb';
import { todayISOInIST } from '@/lib/dateValidation';
import { deriveHotelFields, deriveTransportFields, effectiveAvailability, evaluateRate, REASON_TEXT, type AvailabilityLike, type RateRecordLike, type SupplierLike } from '@/lib/supplier/rates';
import type { RateInput } from '@/lib/supplier/types';
import type { QuotationData, Result, SupplierLink } from '@/lib/quotation/types';
import { Supplier, type SupplierRecord } from '@/models/Supplier';
import { SupplierRate, type SupplierRateRecord } from '@/models/SupplierRate';
import { SupplierAvailability, type AvailabilityRecord } from '@/models/SupplierAvailability';

/**
 * Server-side authority for supplier-linked quotation lines. A linked line's supplier-cost fields are DERIVED from the
 * cited rate version in the database on every save — a client can neither invent a cheaper "supplier rate" nor claim
 * confirmed availability. Quotations without links never touch the database from here.
 */
const linksOf = (data: QuotationData) => [
  ...data.hotels.map((line, i) => ({ kind: 'hotel' as const, i, link: line.supplierLink })),
  ...data.transport.map((line, i) => ({ kind: 'transport' as const, i, link: line.supplierLink }))
].filter((x): x is { kind: 'hotel' | 'transport'; i: number; link: SupplierLink } => !!x.link);

interface Ctx { rates: Map<string, SupplierRateRecord>; suppliers: Map<string, SupplierRecord>; avs: Map<string, AvailabilityRecord> }
async function load(links: SupplierLink[]): Promise<Ctx> {
  await connectDB();
  const [rates, suppliers, avs] = await Promise.all([
    SupplierRate.find({ _id: { $in: [...new Set(links.map(l => l.rateId))] } }).lean() as Promise<SupplierRateRecord[]>,
    Supplier.find({ _id: { $in: [...new Set(links.map(l => l.supplierId))] } }).lean() as Promise<SupplierRecord[]>,
    SupplierAvailability.find({ _id: { $in: links.map(l => l.availabilityId).filter((x): x is string => !!x) } }).lean() as Promise<AvailabilityRecord[]>
  ]);
  return { rates: new Map(rates.map(r => [String(r._id), r])), suppliers: new Map(suppliers.map(s => [String(s._id), s])), avs: new Map(avs.map(a => [String(a._id), a])) };
}
const inputOf = (r: SupplierRateRecord, version: number): RateInput | null => {
  const pick = (x: unknown) => x as RateInput;
  if (r.recordVersion === version) return pick(r);
  return r.revisions?.find(v => v.version === version)?.input ?? null;
};
const toSupplierLike = (s: SupplierRecord): SupplierLike => ({ id: String(s._id), code: s.code, businessName: s.businessName, status: s.status, properties: (s.properties ?? []) as SupplierLike['properties'] });
const toAvail = (a: AvailabilityRecord | undefined, link: SupplierLink): AvailabilityLike | null => (a && String(a.rateId) === link.rateId ? { id: String(a._id), status: a.status, confirmationReference: a.confirmationReference, windowFrom: a.windowFrom, windowTo: a.windowTo, lastCheckedAt: a.lastCheckedAt, holdUntil: a.holdUntil } : null);

function resolve(x: { kind: 'hotel' | 'transport'; i: number; link: SupplierLink }, ctx: Ctx, label: string) {
  const rate = ctx.rates.get(x.link.rateId); const supplier = ctx.suppliers.get(x.link.supplierId);
  if (!rate || !supplier || String(rate.supplierId) !== x.link.supplierId) return { error: `${label}: the linked supplier rate no longer exists` } as const;
  const input = inputOf(rate, x.link.rateVersion);
  if (!input || input.kind !== x.kind) return { error: `${label}: the linked rate version is unknown` } as const;
  const rl: RateRecordLike = { ...input, id: x.link.rateId, supplierId: x.link.supplierId, status: rate.status, recordVersion: x.link.rateVersion };
  return { error: undefined, rate, supplier, rl, sl: toSupplierLike(supplier), avail: toAvail(x.link.availabilityId ? ctx.avs.get(x.link.availabilityId) : undefined, x.link) };
}

export async function applySupplierLinks(data: QuotationData): Promise<Result<QuotationData>> {
  const found = linksOf(data);
  if (!found.length) return { ok: true, value: data };
  const ctx = await load(found.map(f => f.link));
  const today = todayISOInIST(); const errors: string[] = [];
  const out: QuotationData = { ...data, hotels: [...data.hotels], transport: [...data.transport] };
  for (const x of found) {
    const label = `${x.kind === 'hotel' ? 'Stay' : 'Transport'} ${x.i + 1}`;
    const r = resolve(x, ctx, label);
    if (r.error) { errors.push(r.error); continue; }
    const window = { from: x.link.windowFrom, to: x.link.windowTo };
    if (x.kind === 'hotel') {
      const f = deriveHotelFields(r.rl, r.sl, r.avail, window, today);
      if (!f) { errors.push(`${label}: the linked property no longer exists`); continue; }
      out.hotels[x.i] = { ...out.hotels[x.i], ...f };
    } else {
      const f = deriveTransportFields(r.rl, r.sl, x.link.estimatedKm ?? null, r.avail, window, today);
      if (!f || f.error) { errors.push(`${label}: ${f?.error ?? 'invalid supplier rate'}`); continue; }
      const { error: _e, ...fields } = f; void _e;
      out.transport[x.i] = { ...out.transport[x.i], ...fields };
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: out };
}

/** Run when a quotation is marked ready/shared: every linked rate must STILL be current. */
export async function supplierLinkReadiness(data: QuotationData): Promise<string[]> {
  const found = linksOf(data);
  if (!found.length) return [];
  const ctx = await load(found.map(f => f.link));
  const today = todayISOInIST(); const errors: string[] = [];
  for (const x of found) {
    const label = `${x.kind === 'hotel' ? 'Stay' : 'Transport'} ${x.i + 1}`;
    const r = resolve(x, ctx, label);
    if (r.error) { errors.push(r.error); continue; }
    if (r.rate.recordVersion !== x.link.rateVersion) errors.push(`${label}: the supplier rate was updated after it was imported — re-import it`);
    const ev = evaluateRate({ ...r.rl, status: r.rate.status }, { from: x.link.windowFrom, to: x.link.windowTo }, today, r.supplier.status);
    if (!ev.eligible) errors.push(`${label}: supplier rate is not current (${ev.reasons.map(k => REASON_TEXT[k].toLowerCase()).join('; ')})`);
    if (effectiveAvailability(r.avail, today).status === 'unavailable') errors.push(`${label}: the supplier reported this unavailable`);
    const window = { from: x.link.windowFrom, to: x.link.windowTo };
    if (x.kind === 'hotel') {
      const line = data.hotels[x.i];
      const derived = deriveHotelFields(r.rl, r.sl, r.avail, window, today);
      if (derived && derived.availability !== line.availability) errors.push(`${label}: availability changed since the draft was saved — save the draft again`);
    } else {
      const line = data.transport[x.i];
      const derived = deriveTransportFields(r.rl, r.sl, x.link.estimatedKm ?? null, r.avail, window, today);
      if (derived && derived.availability !== line.availability) errors.push(`${label}: availability changed since the draft was saved — save the draft again`);
    }
  }
  return errors;
}
