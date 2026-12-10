import { randomUUID } from 'node:crypto';
import { Collector } from '@/lib/quotation/validation';
import { MEAL_PLANS, VEHICLE_CATEGORIES } from '@/lib/quotation/types';
import {
  OCCUPANCIES, SUPPLIER_TYPES, TRANSPORT_RATE_BASES, TRANSPORT_SUPPLIER_TYPES,
  type DateRange, type RateInput, type Result, type SupplierInput, type SupplierType
} from './types';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Normalised key for duplicate prevention: case, spacing and punctuation never create a "different" supplier. */
export const nameKey = (name: string) => name.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
export const placeKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const strList = (c: Collector, v: unknown, label: string, max: number, itemMax = 120) => c.list(v, label, max).map((x, i) => c.text(x, `${label} ${i + 1}`, itemMax)).filter(Boolean);

/** Strict allowlist parser. Unknown keys are dropped. Nothing is defaulted to invented supplier data. */
export function parseSupplierInput(raw: unknown): Result<SupplierInput> {
  const c = new Collector();
  const o = c.obj(raw, 'Supplier');
  const type = c.oneOf(o.type, SUPPLIER_TYPES, 'Supplier type', 'other');
  const businessName = c.text(o.businessName, 'Business name', 200, true);
  const phone = c.text(o.phone, 'Phone', 30); const email = c.text(o.email, 'Email', 200);
  if (phone && !/^[+\d\s().-]{7,30}$/.test(phone)) c.errors.push('Phone: invalid format');
  if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) c.errors.push('Email: invalid format');
  let gst: SupplierInput['gst'] = null;
  if (o.gst !== undefined && o.gst !== null) {
    const g = c.obj(o.gst, 'GST'); const number = c.text(g.number, 'GSTIN', 15).toUpperCase();
    if (number) { if (!GSTIN.test(number)) c.errors.push('GSTIN: invalid format (15 characters)'); gst = { number, legalName: c.text(g.legalName, 'GST legal name', 200) }; }
  }
  const documents = c.list(o.documents, 'Documents', 20).map((d, i) => { const x = c.obj(d, `Document ${i + 1}`); return { label: c.text(x.label, `Document ${i + 1} label`, 100, true), reference: c.text(x.reference, `Document ${i + 1} reference`, 300) }; });
  const properties = c.list(o.properties, 'Properties', 30).map((p, i) => {
    const x = c.obj(p, `Property ${i + 1}`); const L = `Property ${i + 1}`;
    const rooms = c.list(x.roomCategories, `${L} room categories`, 30).map((r, j) => { const y = c.obj(r, `${L} room ${j + 1}`); return { name: c.text(y.name, `${L} room ${j + 1} name`, 100, true), maxOccupancy: c.int(y.maxOccupancy ?? 2, `${L} room ${j + 1} occupancy`, 1, 12) }; });
    if (new Set(rooms.map(r => r.name.toLowerCase())).size !== rooms.length) c.errors.push(`${L}: duplicate room category names`);
    return { id: typeof x.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(x.id) ? x.id : randomUUID().slice(0, 12), name: c.text(x.name, `${L} name`, 200, true), destination: c.text(x.destination, `${L} destination`, 120, true), location: c.text(x.location, `${L} location`, 200), catalogueSlug: c.text(x.catalogueSlug, `${L} catalogue slug`, 120), roomCategories: rooms };
  });
  if (type !== 'hotel' && properties.length) c.errors.push('Only hotel suppliers can have properties');
  if (new Set(properties.map(p => `${nameKey(p.name)}|${placeKey(p.destination)}`)).size !== properties.length) c.errors.push('Duplicate property (same name and destination)');
  if (c.errors.length) return { ok: false, errors: [...new Set(c.errors)] };
  return { ok: true, value: {
    businessName, type, contactPerson: c.text(o.contactPerson, 'Contact person', 120), phone, email, address: c.text(o.address, 'Address', 500),
    operatingLocations: strList(c, o.operatingLocations, 'Operating locations', 40), serviceAreas: strList(c, o.serviceAreas, 'Service areas', 40), gst, documents,
    internalNotes: c.text(o.internalNotes, 'Internal notes', 4000), properties
  } };
}

const parseRanges = (c: Collector, v: unknown, label: string): DateRange[] => c.list(v, label, 60).map((r, i) => {
  const x = c.obj(r, `${label} ${i + 1}`); const from = c.date(x.from, `${label} ${i + 1} from`, false); const to = c.date(x.to, `${label} ${i + 1} to`, false);
  if (from && to && to < from) c.errors.push(`${label} ${i + 1}: end before start`);
  return { from, to, reason: c.text(x.reason, `${label} ${i + 1} reason`, 200) };
});

/** `supplierType` decides which rate kind and vehicle categories are legal. */
export function parseRateInput(raw: unknown, supplierType: SupplierType, supplierProperties: SupplierInput['properties'] | { id: string; roomCategories: { name: string }[] }[]): Result<RateInput> {
  const c = new Collector();
  const o = c.obj(raw, 'Rate');
  const kind = c.oneOf(o.kind, ['hotel', 'transport'] as const, 'Rate kind', 'hotel');
  if (kind === 'hotel' && supplierType !== 'hotel') c.errors.push('Hotel rates require a hotel supplier');
  if (kind === 'transport' && !TRANSPORT_SUPPLIER_TYPES.includes(supplierType)) c.errors.push('Transport rates require a taxi, transport, self-drive or bike-rental supplier');
  const validFrom = c.date(o.validFrom, 'Valid from', false); const validTo = c.date(o.validTo, 'Valid to', false);
  if (validFrom && validTo && validTo < validFrom) c.errors.push('Valid to must be on or after valid from');
  const blackoutDates = parseRanges(c, o.blackoutDates, 'Blackout');
  for (const b of blackoutDates) if (validFrom && validTo && (b.to < validFrom || b.from > validTo)) c.errors.push('Blackout dates must fall inside the rate validity');
  let hotel: RateInput['hotel'] = null; let transport: RateInput['transport'] = null;
  if (kind === 'hotel') {
    const h = c.obj(o.hotel, 'Hotel terms');
    const propertyId = c.text(h.propertyId, 'Property', 40, true); const roomCategory = c.text(h.roomCategory, 'Room category', 100, true);
    const prop = (supplierProperties as { id: string; roomCategories: { name: string }[] }[]).find(p => p.id === propertyId);
    if (propertyId && !prop) c.errors.push('Property is not linked to this supplier');
    else if (prop && roomCategory && !prop.roomCategories.some(r => r.name === roomCategory)) c.errors.push('Room category is not defined on that property');
    const net = c.num(h.netRatePerRoomNight, 'Net rate per room per night');
    if (typeof net === 'number' && net <= 0) c.errors.push('Net rate must be greater than zero');
    const selling = h.sellingRatePerRoomNight === null || h.sellingRatePerRoomNight === undefined || h.sellingRatePerRoomNight === '' ? null : c.num(h.sellingRatePerRoomNight, 'Selling rate');
    if (selling !== null && selling < net) c.errors.push('Selling rate is below the supplier net rate');
    hotel = { propertyId, roomCategory, occupancy: c.oneOf(h.occupancy, OCCUPANCIES, 'Occupancy', 'double'), mealPlan: c.oneOf(h.mealPlan ?? 'none', MEAL_PLANS, 'Meal plan', 'none'), netRatePerRoomNight: net, sellingRatePerRoomNight: selling };
  } else {
    const t = c.obj(o.transport, 'Transport terms');
    const quoteCategory = c.oneOf(t.quoteCategory, VEHICLE_CATEGORIES, 'Quotation category', 'Other');
    if (supplierType === 'self_drive' && quoteCategory !== 'Self-drive car') c.errors.push('Self-drive suppliers must use the "Self-drive car" quotation category');
    if (supplierType === 'bike_rental' && quoteCategory !== 'Bike rental') c.errors.push('Bike-rental suppliers must use the "Bike rental" quotation category');
    if ((supplierType === 'taxi' || supplierType === 'transport') && (quoteCategory === 'Self-drive car' || quoteCategory === 'Bike rental')) c.errors.push('Taxi/transport suppliers cannot use self-drive or bike categories');
    const rateBasis = c.oneOf(t.rateBasis, TRANSPORT_RATE_BASES, 'Rate basis', 'per_day');
    const ratePerDay = c.nullableNum(t.ratePerDay, 'Rate per day'); const ratePerKm = c.nullableNum(t.ratePerKm, 'Rate per km'); const fixedRouteAmount = c.nullableNum(t.fixedRouteAmount, 'Route amount');
    const route = c.text(t.route, 'Route', 300);
    if (rateBasis === 'per_day' && !(ratePerDay && ratePerDay > 0)) c.errors.push('A per-day rate must be greater than zero');
    if (rateBasis === 'per_km' && !(ratePerKm && ratePerKm > 0)) c.errors.push('A per-km rate must be greater than zero');
    if (rateBasis === 'fixed_route' && !(fixedRouteAmount && fixedRouteAmount > 0 && route)) c.errors.push('A route-based rate needs a route and an amount greater than zero');
    transport = {
      categoryLabel: c.text(t.categoryLabel, 'Category label', 80, true), quoteCategory, vehicleModel: c.text(t.vehicleModel, 'Vehicle model', 100), seating: c.int(t.seating ?? 4, 'Seating capacity', 1, 80), rateBasis,
      ratePerDay, ratePerKm, fixedRouteAmount, route, extraKmRate: c.num(t.extraKmRate ?? 0, 'Extra km rate'), driverAllowancePerDay: c.num(t.driverAllowancePerDay ?? 0, 'Driver allowance'), tollParkingPerTrip: c.num(t.tollParkingPerTrip ?? 0, 'Toll and parking')
    };
  }
  const destination = c.text(o.destination, 'Destination', 120, true); const seasonLabel = c.text(o.seasonLabel, 'Season label', 80);
  const supplierReference = c.text(o.supplierReference, 'Supplier reference', 100); const notes = c.text(o.notes, 'Notes', 2000);
  if (c.errors.length) return { ok: false, errors: [...new Set(c.errors)] };
  return { ok: true, value: { kind, destination, seasonLabel, validFrom, validTo, blackoutDates, supplierReference, notes, hotel, transport } };
}
export { isObj };
