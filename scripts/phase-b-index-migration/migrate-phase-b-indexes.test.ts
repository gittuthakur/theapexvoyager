import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
// @ts-expect-error - plain ESM script with no type declarations
import { PHASE_B_COLLECTIONS, classifyIndex, migrate, inspect } from './migrate-phase-b-indexes.mjs';
import { Quotation } from '@/models/Quotation';
import { QuotationCounter } from '@/models/QuotationCounter';
import { Supplier } from '@/models/Supplier';
import { SupplierRate } from '@/models/SupplierRate';
import { SupplierAvailability } from '@/models/SupplierAvailability';
import { SupplierEvent } from '@/models/SupplierEvent';

const MODELS = [Quotation, QuotationCounter, Supplier, SupplierRate, SupplierAvailability, SupplierEvent];

describe('migration spec stays in lock-step with the Mongoose models (no drift)', () => {
  it('lists exactly the six new collections, named as Mongoose names them', () => {
    expect(PHASE_B_COLLECTIONS.map((c: any) => c.collection)).toEqual(MODELS.map(m => m.collection.name));
  });
  for (const model of MODELS) {
    it(`${model.collection.name}: indexes, uniqueness and partial filters match the schema`, () => {
      const fromSchema = model.schema.indexes().map(([fields, options]) => ({
        name: Object.entries(fields).map(([k, v]) => `${k}_${v}`).join('_'), key: fields,
        unique: Boolean((options as any).unique), partial: (options as any).partialFilterExpression ?? null
      }));
      const spec = PHASE_B_COLLECTIONS.find((c: any) => c.collection === model.collection.name).indexes.map((i: any) => ({ name: i.name, key: i.key, unique: Boolean(i.unique), partial: i.partialFilterExpression ?? null }));
      expect(spec).toEqual(fromSchema);
    });
  }
});

describe('classifyIndex (pure)', () => {
  const wanted = { name: 'code_1', key: { code: 1 }, unique: true };
  it('missing / present / equivalent-under-another-name', () => {
    expect(classifyIndex(wanted, [{ name: '_id_', key: { _id: 1 } }]).status).toBe('missing');
    expect(classifyIndex(wanted, [{ v: 2, name: 'code_1', key: { code: 1 }, unique: true }]).status).toBe('present');
    expect(classifyIndex(wanted, [{ name: 'my_code', key: { code: 1 }, unique: true }])).toMatchObject({ status: 'present' });
  });
  it('conflicts: not unique, different partial filter, extra options, same name with another key', () => {
    expect(classifyIndex(wanted, [{ name: 'code_1', key: { code: 1 } }]).status).toBe('conflicting');
    expect(classifyIndex({ ...wanted, partialFilterExpression: { code: { $type: 'string' } } }, [{ name: 'code_1', key: { code: 1 }, unique: true }]).status).toBe('conflicting');
    expect(classifyIndex(wanted, [{ name: 'code_1', key: { code: 1 }, unique: true, sparse: true }]).status).toBe('conflicting');
    expect(classifyIndex(wanted, [{ name: 'code_1', key: { other: 1 } }]).status).toBe('conflicting');
  });
  it('compound key ORDER matters; partial filters compare regardless of key order', () => {
    const w = { name: 'a_1_b_1', key: { a: 1, b: 1 } };
    expect(classifyIndex(w, [{ name: 'b_1_a_1', key: { b: 1, a: 1 } }]).status).toBe('missing');
    const p = { name: 'x_1', key: { x: 1 }, partialFilterExpression: { a: 1, b: 2 } };
    expect(classifyIndex(p, [{ name: 'x_1', key: { x: 1 }, partialFilterExpression: { b: 2, a: 1 } }]).status).toBe('present');
  });
});

describe('metadata-only: never reads documents (works with a role that has no find permission)', () => {
  /** Strict fake driver: only listCollections().toArray() and collection(n).indexes() exist; anything else throws. */
  const fakeDb = (existing: Record<string, any[]>, calls: string[] = []) => ({
    calls,
    listCollections: (_f?: unknown, o?: unknown) => { calls.push('listCollections'); expect(o).toEqual({ nameOnly: true }); return { toArray: async () => Object.keys(existing).map(name => ({ name })) }; },
    collection: (name: string) => new Proxy({}, { get: (_t, prop: string) => {
      if (prop === 'indexes') return async () => { calls.push(`indexes:${name}`); return existing[name] ?? []; };
      if (prop === 'createIndex') return async (key: unknown, o: Record<string, unknown>) => { calls.push(`createIndex:${name}`); (existing[name] ??= [{ name: '_id_', key: { _id: 1 } }]).push({ v: 2, key, ...o }); };
      throw new Error(`FORBIDDEN driver call collection.${prop}() - would need document read permission`);
    } }),
    createCollection: async (name: string) => { calls.push(`createCollection:${name}`); existing[name] ??= [{ name: '_id_', key: { _id: 1 } }]; }
  });
  const everything = () => Object.fromEntries(PHASE_B_COLLECTIONS.map((c: any) => [c.collection, [{ name: '_id_', key: { _id: 1 } }, ...c.indexes.map((i: any) => ({ v: 2, ...i }))]]));

  it('dry run on an empty, a fully-present and a conflicting database only calls listCollections and indexes', async () => {
    for (const existing of [{}, everything(), { ...everything(), suppliers: [{ name: 'code_1', key: { code: 1 } }] }]) {
      const db: any = fakeDb(existing);
      const r = await migrate(db, { execute: false });
      expect(db.calls.every((c: string) => c === 'listCollections' || c.startsWith('indexes:'))).toBe(true);
      expect(JSON.stringify(r)).not.toMatch(/documents/);                                            // no document counts in the report
    }
  });
  it('execute only adds createCollection / createIndex on top (still no document reads)', async () => {
    const db: any = fakeDb({});
    const r = await migrate(db, { execute: true });
    expect(db.calls.filter((c: string) => c.startsWith('createIndex:'))).toHaveLength(14);
    expect(r.failed ?? null).toBeNull();
    expect(db.calls.every((c: string) => /^(listCollections|indexes:|createCollection:|createIndex:)/.test(c))).toBe(true);
  });
  it('the script source contains no document-reading driver call', () => {
    const src = readFileSync(new URL('./migrate-phase-b-indexes.mjs', import.meta.url), 'utf8').split('\n').filter(l => !/^\s*(\/\*|\*|\/\/)/.test(l)).join('\n');
    expect(src).not.toMatch(/estimatedDocumentCount|countDocuments|\.aggregate\(|\.distinct\(|\.findOne\(|\.watch\(|collection\([^)]*\)\s*\.find\(/);
  });
});

/** REAL MongoDB: skipped unless SUPPLIER_MONGO_TEST_URI (loopback + apex_supplier_test_*) is set. */
const uri = process.env.SUPPLIER_MONGO_TEST_URI;
const safe = (() => { try { const u = new URL(uri ?? ''); return ['127.0.0.1', 'localhost'].includes(u.hostname) && u.pathname.startsWith('/apex_supplier_test_'); } catch { return false; } })();
if (uri && !safe) throw new Error('SUPPLIER_MONGO_TEST_URI must be a loopback URI with a database named apex_supplier_test_*');
const d = uri && safe ? describe : describe.skip;

d('migration against a real disposable MongoDB', () => {
  let db: mongoose.mongo.Db;
  const snapshot = async () => Object.fromEntries(await Promise.all(PHASE_B_COLLECTIONS.map(async (c: any) => [c.collection, (await db.listCollections({ name: c.collection }).toArray()).length ? (await db.collection(c.collection).indexes()).map(i => i.name).sort() : null])));
  beforeAll(async () => { await mongoose.connect(uri!, { autoIndex: false, autoCreate: false }); db = mongoose.connection.db!; });
  afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  it('dry run is read-only: reports would-create and changes nothing', async () => {
    const before = await snapshot();
    const r = await migrate(db, { execute: false });
    expect(r.mode).toBe('dry-run'); expect(r.conflicts).toEqual([]); expect(r.failed).toBeNull();
    expect(r.results.flatMap((x: any) => x.indexes).every((i: any) => i.status === 'would-create')).toBe(true);
    expect(await snapshot()).toEqual(before); expect(Object.values(before).every(v => v === null)).toBe(true);
  });
  it('execute creates the collections and indexes with the exact options; the Mongoose models then find them identical', async () => {
    const r = await migrate(db, { execute: true }); expect(r.failed).toBeNull(); expect(r.conflicts).toEqual([]);
    const got = await db.collection('suppliers').indexes();
    expect(got.find(i => i.name === 'code_1')?.unique).toBe(true);
    expect(got.find(i => i.name === 'gstNumber_1')).toMatchObject({ unique: true, partialFilterExpression: { gstNumber: { $type: 'string' } } });
    expect((await db.collection('quotations').indexes()).find(i => i.name === 'idempotencyKey_1')).toMatchObject({ unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
    expect((await db.collection('supplieravailabilities').indexes()).find(i => i.name === 'rateId_1_windowFrom_1_windowTo_1')?.unique).toBe(true);
    expect(await db.listCollections({ name: 'quotationcounters' }).toArray()).toHaveLength(1);
    for (const m of MODELS) await expect(m.createIndexes()).resolves.toBeUndefined();               // identical -> no conflict, no change
  });
  it('is idempotent: a second run reports everything present and changes nothing', async () => {
    const before = await snapshot();
    const r = await migrate(db, { execute: true });
    expect(r.failed).toBeNull(); expect(r.results.flatMap((x: any) => x.indexes).every((i: any) => i.status === 'present')).toBe(true);
    expect(await snapshot()).toEqual(before);
  });
  it('a conflicting existing index stops the whole run before anything is created, and is never dropped', async () => {
    await mongoose.connection.dropDatabase();
    await db.collection('suppliers').createIndex({ code: 1 }, { name: 'code_1' });                    // NOT unique -> incompatible
    const r = await migrate(db, { execute: true });
    expect(r.conflicts.join(' ')).toMatch(/suppliers\.code_1/);
    const snap = await snapshot();
    expect(snap.suppliers).toEqual(['_id_', 'code_1']);                                               // untouched
    expect(snap.quotations).toBeNull(); expect(snap.supplierrates).toBeNull();                       // nothing else was created
    expect((await db.collection('suppliers').indexes()).find(i => i.name === 'code_1')?.unique).toBeFalsy();
  });
  it('reports (not hides) a unique index that cannot be built over existing duplicate data, stopping at that index', async () => {
    await mongoose.connection.dropDatabase();
    await db.collection('suppliers').insertMany([{ code: 'DUP', type: 'hotel', nameKey: 'a' }, { code: 'DUP', type: 'hotel', nameKey: 'b' }]);
    const r = await migrate(db, { execute: true });
    expect(r.failed).toMatch(/suppliers\.code_1/);
    expect(await db.collection('suppliers').countDocuments()).toBe(2);                                // data untouched
  });
});
