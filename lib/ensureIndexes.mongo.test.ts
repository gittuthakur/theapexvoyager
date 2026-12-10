import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose, { Schema } from 'mongoose';
import { ensureModelIndexes, IndexesNotReadyError } from '@/lib/ensureIndexes';

/** REAL MongoDB: skipped unless SUPPLIER_MONGO_TEST_URI is set; loopback host AND a database named apex_supplier_test_*. */
const uri = process.env.SUPPLIER_MONGO_TEST_URI;
const safe = (() => { try { const u = new URL(uri ?? ''); return ['127.0.0.1', 'localhost'].includes(u.hostname) && u.pathname.startsWith('/apex_supplier_test_'); } catch { return false; } })();
if (uri && !safe) throw new Error('SUPPLIER_MONGO_TEST_URI must be a loopback URI with a database named apex_supplier_test_*');
const d = uri && safe ? describe : describe.skip;

d('ensureModelIndexes against a real MongoDB', () => {
  beforeAll(async () => { await mongoose.connect(uri!, { autoIndex: false, autoCreate: false }); });   // nothing builds indexes behind our back
  afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  it('creates the unique index before the first write, so a raced duplicate is rejected', async () => {
    const M = mongoose.model('GateOk', new Schema({ key: String }, { collection: 'gate_ok' }).index({ key: 1 }, { unique: true }));
    expect((await mongoose.connection.db!.listCollections({ name: 'gate_ok' }).toArray())).toHaveLength(0);
    await ensureModelIndexes(M);
    const names = (await M.collection.indexes()).map(i => i.name); expect(names).toContain('key_1');
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => M.create({ key: 'same' })));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('refuses to proceed (and creates nothing) when an INCOMPATIBLE same-name index already exists', async () => {
    await mongoose.connection.db!.collection('gate_conflict').createIndex({ key: 1 }, { name: 'key_1' });          // non-unique
    const M = mongoose.model('GateConflict', new Schema({ key: String }, { collection: 'gate_conflict' }).index({ key: 1 }, { unique: true }));
    await expect(ensureModelIndexes(M)).rejects.toBeInstanceOf(IndexesNotReadyError);
    const idx = (await M.collection.indexes()).find(i => i.name === 'key_1'); expect(idx?.unique).toBeFalsy();   // existing index untouched, never dropped
    await expect(ensureModelIndexes(M)).rejects.toBeInstanceOf(IndexesNotReadyError);                            // still blocked on retry
  });
});
