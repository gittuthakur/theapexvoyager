#!/usr/bin/env node
/**
 * Phase B (Quotation Builder + Supplier Management) index migration.
 * Idempotent, additive and conservative: it only ever CREATES missing collections/indexes. It never drops an
 * index or a collection and never reads or modifies documents. Default mode is a read-only DRY RUN.
 *
 * Metadata only: the only driver calls are listCollections and listIndexes (plus createCollection / createIndex under
 * --execute). It never runs find / count / aggregate, so it works with a role that has NO read access to any document.
 *
 * Usage (see README.md):
 *   MIGRATION_MONGODB_URI=... node scripts/phase-b-index-migration/migrate-phase-b-indexes.mjs --expect-db <name>
 *   ... --expect-db <name> --execute --i-have-a-backup
 *
 * It does NOT read .env files; the connection string must be supplied explicitly in MIGRATION_MONGODB_URI.
 * Exit codes: 0 = nothing to do / all present / created; 2 = conflicting existing index (nothing changed); 1 = error.
 */
import { pathToFileURL } from 'node:url';

/** Verified against a disposable MongoDB by creating the Mongoose models' indexes (collection + index names are Mongoose's defaults). */
export const PHASE_B_COLLECTIONS = [
  { collection: 'quotations', indexes: [
    { name: 'quotationNumber_1_revision_1', key: { quotationNumber: 1, revision: 1 }, unique: true },
    { name: 'idempotencyKey_1', key: { idempotencyKey: 1 }, unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
    { name: 'leadId_1_createdAt_-1', key: { leadId: 1, createdAt: -1 }, partialFilterExpression: { leadId: { $exists: true } } },
    { name: 'status_1_createdAt_-1', key: { status: 1, createdAt: -1 } }] },
  { collection: 'quotationcounters', indexes: [] },
  { collection: 'suppliers', indexes: [
    { name: 'code_1', key: { code: 1 }, unique: true },
    { name: 'type_1_nameKey_1', key: { type: 1, nameKey: 1 }, unique: true },
    { name: 'gstNumber_1', key: { gstNumber: 1 }, unique: true, partialFilterExpression: { gstNumber: { $type: 'string' } } },
    { name: 'status_1_type_1', key: { status: 1, type: 1 } }] },
  { collection: 'supplierrates', indexes: [
    { name: 'supplierId_1_kind_1_status_1', key: { supplierId: 1, kind: 1, status: 1 } },
    { name: 'kind_1_destinationKey_1_status_1_validTo_1', key: { kind: 1, destinationKey: 1, status: 1, validTo: 1 } }] },
  { collection: 'supplieravailabilities', indexes: [
    { name: 'rateId_1_windowFrom_1_windowTo_1', key: { rateId: 1, windowFrom: 1, windowTo: 1 }, unique: true },
    { name: 'supplierId_1_status_1', key: { supplierId: 1, status: 1 } }] },
  { collection: 'supplierevents', indexes: [
    { name: 'supplierId_1_at_-1', key: { supplierId: 1, at: -1 } },
    { name: 'kind_1_at_-1', key: { kind: 1, at: -1 } }] }
];

const canon = value => JSON.stringify(value, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
const keyOf = key => JSON.stringify(Object.entries(key)); // ORDER matters for compound keys
const IGNORED_FIELDS = new Set(['v', 'key', 'name', 'ns', 'unique', 'partialFilterExpression', 'background']);

/** Compare one wanted index against the existing indexes of a collection. Pure; returns { status, detail }. */
export function classifyIndex(wanted, existing) {
  const sameName = existing.find(e => e.name === wanted.name);
  const sameKey = existing.find(e => keyOf(e.key) === keyOf(wanted.key));
  const candidate = sameName ?? sameKey;
  if (!candidate) return { status: 'missing', detail: 'not present' };
  if (sameName && keyOf(sameName.key) !== keyOf(wanted.key)) return { status: 'conflicting', detail: `name "${wanted.name}" exists with a different key ${keyOf(sameName.key)}` };
  const problems = [];
  if (Boolean(candidate.unique) !== Boolean(wanted.unique)) problems.push(`unique is ${Boolean(candidate.unique)}, expected ${Boolean(wanted.unique)}`);
  if (canon(candidate.partialFilterExpression ?? null) !== canon(wanted.partialFilterExpression ?? null)) problems.push(`partialFilterExpression is ${canon(candidate.partialFilterExpression ?? null)}, expected ${canon(wanted.partialFilterExpression ?? null)}`);
  for (const f of Object.keys(candidate)) if (!IGNORED_FIELDS.has(f)) problems.push(`unexpected option "${f}"`);
  if (problems.length) return { status: 'conflicting', detail: `existing index "${candidate.name}" differs: ${problems.join('; ')}` };
  return { status: 'present', detail: candidate.name === wanted.name ? 'matches' : `equivalent index exists under the name "${candidate.name}"` };
}

export async function inspect(db, spec = PHASE_B_COLLECTIONS) {
  const existingCollections = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name));
  const report = [];
  for (const c of spec) {
    const exists = existingCollections.has(c.collection);
    const existing = exists ? await db.collection(c.collection).indexes() : [];
    report.push({ collection: c.collection, exists, indexes: c.indexes.map(w => ({ wanted: w, ...classifyIndex(w, existing) })) });
  }
  return report;
}

export async function migrate(db, { execute = false, spec = PHASE_B_COLLECTIONS, log = () => {} } = {}) {
  const before = await inspect(db, spec);
  const conflicts = before.flatMap(c => c.indexes.filter(i => i.status === 'conflicting').map(i => `${c.collection}.${i.wanted.name}: ${i.detail}`));
  const result = { mode: execute ? 'execute' : 'dry-run', conflicts, results: [], failed: null };
  if (conflicts.length) { result.results = before.map(c => ({ collection: c.collection, exists: c.exists, indexes: c.indexes.map(i => ({ name: i.wanted.name, status: i.status, detail: i.detail })) })); return result; } // nothing is changed when anything conflicts
  for (const c of before) {
    const row = { collection: c.collection, exists: c.exists, collectionAction: c.exists ? 'present' : (execute ? 'created' : 'would-create'), indexes: [] };
    if (execute && !c.exists) { try { await db.createCollection(c.collection); } catch (e) { if (e?.codeName !== 'NamespaceExists') { result.failed = `${c.collection}: ${e.message}`; result.results.push(row); return result; } } }
    for (const i of c.indexes) {
      if (i.status === 'present') { row.indexes.push({ name: i.wanted.name, status: 'present', detail: i.detail }); continue; }
      if (!execute) { row.indexes.push({ name: i.wanted.name, status: 'would-create', detail: 'dry run: not created' }); continue; }
      try {
        const options = { name: i.wanted.name, ...(i.wanted.unique ? { unique: true } : {}), ...(i.wanted.partialFilterExpression ? { partialFilterExpression: i.wanted.partialFilterExpression } : {}) };
        await db.collection(c.collection).createIndex(i.wanted.key, options);
        row.indexes.push({ name: i.wanted.name, status: 'created', detail: 'created' });
      } catch (e) { row.indexes.push({ name: i.wanted.name, status: 'failed', detail: e.codeName ?? 'error' }); result.failed = `${c.collection}.${i.wanted.name}: ${e.codeName ?? e.message}`; result.results.push(row); return result; } // stop at the first failure
    }
    result.results.push(row); log(row);
  }
  if (execute) { // re-inspect: every wanted index must now be 'present'
    const after = await inspect(db, spec);
    const bad = after.flatMap(c => c.indexes.filter(i => i.status !== 'present').map(i => `${c.collection}.${i.wanted.name}: ${i.status}`));
    if (bad.length) result.failed = `verification failed: ${bad.join(', ')}`;
  }
  return result;
}

function parseArgs(argv) {
  const out = { execute: false, backup: false, expectDb: null };
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a === '--execute') out.execute = true; else if (a === '--i-have-a-backup') out.backup = true; else if (a === '--dry-run') out.execute = false; else if (a === '--expect-db') out.expectDb = argv[++i]; else throw new Error(`Unknown argument: ${a}`); }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const uri = process.env.MIGRATION_MONGODB_URI;
  if (!uri) throw new Error('MIGRATION_MONGODB_URI is required (this script never reads .env files)');
  let parsed; try { parsed = new URL(uri); } catch { throw new Error('MIGRATION_MONGODB_URI is not a valid URI'); }
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!dbName) throw new Error('The URI must name the database (…/<database>)');
  if (!args.expectDb) throw new Error('--expect-db <name> is required (typo guard: it must equal the database in the URI)');
  if (args.expectDb !== dbName) throw new Error(`--expect-db "${args.expectDb}" does not match the URI database "${dbName}". Nothing was done.`);
  if (args.execute && !args.backup) throw new Error('--execute requires --i-have-a-backup (take and verify a backup first)');
  const { default: mongoose } = await import('mongoose');
  console.log(`Target: host=${parsed.hostname} database=${dbName} mode=${args.execute ? 'EXECUTE' : 'DRY-RUN (read-only)'}`);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000, bufferCommands: false, autoIndex: false, autoCreate: false });
  try {
    const result = await migrate(mongoose.connection.db, { execute: args.execute });
    for (const row of result.results) {
      console.log(`\n${row.collection}  (collection: ${row.collectionAction ?? (row.exists ? 'present' : 'missing')})`);
      if (!row.indexes.length) console.log('  (no secondary indexes required)');
      for (const i of row.indexes) console.log(`  [${i.status.toUpperCase()}] ${i.name} - ${i.detail}`);
    }
    if (result.conflicts.length) { console.log('\nCONFLICTS (nothing was changed; resolve manually, the script never drops indexes):'); result.conflicts.forEach(c => console.log('  - ' + c)); process.exitCode = 2; }
    else if (result.failed) { console.log('\nFAILED: ' + result.failed); process.exitCode = 1; }
    else console.log(`\nDone (${result.mode}).`);
  } finally { await mongoose.disconnect(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error('ERROR: ' + e.message); process.exit(1); });
