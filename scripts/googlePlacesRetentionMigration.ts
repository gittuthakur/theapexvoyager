/**
 * Brings what is ALREADY stored in MongoDB into line with the Google Places storage rules (lib/googlePlacesRetention.ts):
 *   - Google photo references removed (never cacheable);
 *   - Google business names no longer kept on supplier-mapping rows (they may not be copied and saved);
 *   - Google coordinates 29 days old or older deleted (the enforced cutoff; Google's limit is 30) (PlaceCache, and the copies on HotelProviderMapping with the distance computed from them), and a real
 *     coordinate clock (for the 29-day cutoff) written for the rest;
 * while every Place ID, every other field and every first-party / curated / supplier value stays. See lib/googlePlacesRetentionMigration.ts for the exact list.
 *
 * SAFETY (lib/googlePlacesRetentionSafety.ts has the rules and the tests):
 *   - DRY RUN IS THE DEFAULT. It only reads.
 *   - A target that is not provably local (every host a loopback address) is treated as PRODUCTION and BLOCKED, even for a dry run, unless
 *     --allow-remote-target=<host>/<database> names it exactly. The connection string is never printed; only host(s) and database name are.
 *   - A loopback address is not proof of a local database (an SSH tunnel or port-forward answers there too). For a loopback target the script first asks the
 *     server for its own host name (read-only, reads no data); a server that is not THIS machine, or cannot say, is treated as REMOTE, so every production gate applies.
 *     A database in a container or VM on this machine: GOOGLE_PLACES_MIGRATION_LOCAL_SERVER_HOSTNAME=<the name it reports> (the message tells you), for one run.
 *   - Applying needs ALL of: --apply  --confirm-database=<name>  --snapshot-id=<id>  --manifest=<new file>  --expect-counts=<every collection:count>
 *     (it must match what is really in the database, which proves the right database and a complete restore). The manifest is never overwritten.
 *   - Applying to a LOCAL database is a REHEARSAL on a restored copy of a snapshot and also needs --restored-from-snapshot=<same id>. Add
 *     --rehearsal-out=<new file> to keep the proof. The script re-checks idempotency afterwards (a second report must plan nothing).
 *   - Applying to a REMOTE database additionally needs --allow-remote-target, --production-gate=APPLY-TO-PRODUCTION:<host>/<database>:<snapshot id>
 *     (spelled out, so it cannot be copied from this page) and --rehearsal-record=<file>: a rehearsal of THIS exact version of the code, on a local
 *     restored snapshot, that passed, under 14 days old.
 *
 * ROLLBACK / BACKUP: take a snapshot BEFORE applying (Atlas on-demand snapshot, or `mongodump --uri ... --db <name>`) and pass its id. The manifest lists
 * changed document ids and the NAMES of the changed fields, never a value, so it holds no Google data. Restoring is a snapshot restore (ideally into a
 * scratch database, then copying back only the field you need). A restored photo name is expired and may not be cached, and restored coordinates must be
 * deleted again at 29 days (Google's limit is 30).
 *
 * Idempotent: running it again finds nothing left to change. NOT run against any real database by the person who wrote it.
 *
 * Usage (MONGODB_URI from .env.local or the environment; run from the repository root):
 *   npx tsx scripts/googlePlacesRetentionMigration.ts                                  dry run, local database
 *   npx tsx scripts/googlePlacesRetentionMigration.ts --json                           dry run, JSON
 *   npx tsx scripts/googlePlacesRetentionMigration.ts --apply --confirm-database=<name> --snapshot-id=<id> --restored-from-snapshot=<id> \
 *       --manifest=<new file> --expect-counts=placecaches:N,destinationsearchcaches:N,destinations:N,hotelprovidermappings:N --rehearsal-out=<new file>
 */
import mongoose from 'mongoose';
import { closeSync, existsSync, openSync, readFileSync, writeSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connectDB } from '../lib/mongodb';
import { MigrationRefusedError, applyRetentionMigration, buildRetentionReport, checkServerIdentity, reportCounts, type RetentionReport } from '../lib/googlePlacesRetentionMigration';
import { UnusableTargetError, codeFingerprint, evaluateGates, parseMongoTarget, verifyExpectedCounts, type RehearsalRecord } from '../lib/googlePlacesRetentionSafety';

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

export function formatReport(report: RetentionReport): string {
  const lines = [`Google Places retention report: database "${report.database}" at ${report.generatedAt} (coordinates expire at ${report.coordinateMaxAgeDays} days)`, ''];
  for (const collection of report.collections) {
    lines.push(collection.exists ? `${collection.collection}: ${collection.totalDocuments} documents` : `${collection.collection}: collection does not exist`);
    for (const field of collection.fields) lines.push(`  ${String(field.documents).padStart(7)}  ${field.field}  ->  ${field.action}`);
    lines.push('');
  }
  lines.push(`Field changes planned: ${report.summary.fieldChangesPlanned}. Place IDs affected: ${report.summary.placeIdsAffected}.`, '', 'Decision required (NOT changed by this script):');
  for (const item of report.decisionRequired) lines.push(`  - ${item}`);
  return lines.join('\n');
}

/** The exact migration code, so a rehearsal proves THIS version. Read relative to the working directory (the repository root). */
const FINGERPRINT_FILES = ['lib/googlePlacesRetentionMigration.ts', 'lib/googlePlacesRetentionSafety.ts', 'lib/googlePlacesRetention.ts', 'scripts/googlePlacesRetentionMigration.ts'];
function currentFingerprint(): string {
  const sources = FINGERPRINT_FILES.map((file) => {
    const full = path.join(process.cwd(), file);
    if (!existsSync(full)) throw new MigrationRefusedError(`Run this script from the repository root (cannot find ${file}).`);
    return readFileSync(full, 'utf8');
  });
  return codeFingerprint(sources);
}

function refuse(reasons: readonly string[]): never {
  throw new MigrationRefusedError(reasons.join('\n  - '));
}

async function main() {
  try {
    process.loadEnvFile('.env.local');
  } catch {
    // .env.local not found: MONGODB_URI is expected in the environment.
  }
  const apply = process.argv.includes('--apply');
  const asJson = process.argv.includes('--json');
  const now = new Date();
  console.log(`Google Places retention migration. Mode: ${apply ? 'APPLY (will modify data)' : 'DRY RUN (read only, nothing is changed)'}`);

  const target = parseMongoTarget(process.env.MONGODB_URI);
  const fingerprint = currentFingerprint();

  const rehearsalPath = argValue('rehearsal-record');
  let rehearsalRecord: unknown;
  if (rehearsalPath) {
    try {
      rehearsalRecord = JSON.parse(readFileSync(rehearsalPath, 'utf8'));
    } catch {
      refuse([`The rehearsal record ${rehearsalPath} cannot be read as JSON.`]);
    }
  }
  const manifestPath = argValue('manifest');
  const rehearsalOut = argValue('rehearsal-out');

  const gateInput = {
    target,
    env: process.env,
    apply,
    allowRemoteTarget: argValue('allow-remote-target'),
    confirmDatabase: argValue('confirm-database'),
    snapshotId: argValue('snapshot-id'),
    restoredFromSnapshot: argValue('restored-from-snapshot'),
    manifestPath,
    expectCounts: argValue('expect-counts'),
    productionGate: argValue('production-gate'),
    rehearsalRecord,
    rehearsalRecordProvided: Boolean(rehearsalPath),
    fingerprint,
    now
  };
  let decision = evaluateGates(gateInput);
  console.log(`Target: ${decision.label} (${decision.kind === 'local' ? 'local database' : 'REMOTE: treated as production'})`);
  if (decision.refuseToConnect.length > 0) refuse(decision.refuseToConnect);

  // Everything that can be refused WITHOUT touching the database is refused before connecting.
  const early = [...decision.refuseToApply];
  if (apply && manifestPath && existsSync(manifestPath)) early.push(`Refusing to overwrite the existing manifest ${manifestPath}.`);
  if (apply && rehearsalOut && existsSync(rehearsalOut)) early.push(`Refusing to overwrite the existing rehearsal record ${rehearsalOut}.`);
  if (early.length > 0) refuse(early);

  await connectDB();
  const db = mongoose.connection.db;
  if (!db) throw new Error('No active MongoDB connection after connectDB()');
  if (mongoose.connection.name !== target.database) refuse([`Connected to database "${mongoose.connection.name}" but the address names "${target.database}". Stopping.`]);

  // A loopback address is not proof of a local database (an SSH tunnel or port-forward answers there too). The FIRST thing asked of the server is who it is (read-only,
  // reads no data). A server that is not this machine, or cannot say, is REMOTE: the production gates then apply, exactly as for a remote address.
  if (decision.kind === 'local') {
    const identity = await checkServerIdentity(db, os.hostname(), process.env.GOOGLE_PLACES_MIGRATION_LOCAL_SERVER_HOSTNAME);
    if (identity.status !== 'verified') {
      const stricter = evaluateGates({ ...gateInput, serverIdentity: identity.status });
      console.log(`Server identity: ${identity.status}. The target is treated as REMOTE: ${stricter.label}.`);
      const reasons = [identity.explanation, ...stricter.refuseToConnect, ...(apply ? stricter.refuseToApply : [])];
      if (stricter.refuseToConnect.length > 0 || (apply && stricter.refuseToApply.length > 0)) refuse(reasons);
      decision = stricter;
      const lateManifest = manifestPath && existsSync(manifestPath) ? [`Refusing to overwrite the existing manifest ${manifestPath}.`] : [];
      if (apply && lateManifest.length > 0) refuse(lateManifest);
    }
  }

  const report = await buildRetentionReport(db, now);
  console.log(asJson ? JSON.stringify(report, null, 2) : formatReport(report));

  if (!apply) {
    console.log('\nDry run only. To apply, see the SAFETY section at the top of scripts/googlePlacesRetentionMigration.ts.');
    return;
  }

  // The expected document counts must match what is really there: this is what proves a snapshot was restored completely, and into the right database.
  const mismatches = verifyExpectedCounts(decision.expectedCounts!, reportCounts(report));
  if (mismatches.length > 0) refuse(['The database does not hold the expected document counts (is this the restored snapshot?):', ...mismatches]);
  console.log('\nExpected document counts verified.');

  const manifest = openSync(manifestPath as string, 'wx');
  let result;
  try {
    result = await applyRetentionMigration(db, now, { snapshotId: argValue('snapshot-id') as string, confirmDatabase: argValue('confirm-database') as string, writeManifestLine: (line) => void writeSync(manifest, `${line}\n`) });
  } finally {
    closeSync(manifest);
  }
  console.log('Applied:', JSON.stringify(result));
  console.log(`Manifest written to ${manifestPath}.`);

  // Idempotency, checked on the real data: a second report must plan nothing.
  const after = await buildRetentionReport(db, new Date());
  console.log(`Second report: ${after.summary.fieldChangesPlanned} field changes still planned (must be 0).`);
  if (after.summary.fieldChangesPlanned !== 0) refuse([`The migration is not idempotent on this data: ${after.summary.fieldChangesPlanned} field changes are still planned after applying.`]);

  if (rehearsalOut) {
    if (decision.kind !== 'local') refuse(['--rehearsal-out is only written for a LOCAL rehearsal.']);
    const record: RehearsalRecord = {
      version: 1,
      createdAt: new Date().toISOString(),
      targetKind: decision.kind,
      targetLabel: decision.label,
      snapshotId: argValue('snapshot-id') as string,
      restoredFromSnapshotId: argValue('restored-from-snapshot') as string,
      countsVerified: decision.expectedCounts!,
      applied: result as unknown as Record<string, unknown>,
      secondRunFieldChangesPlanned: after.summary.fieldChangesPlanned,
      codeFingerprint: fingerprint,
      ok: true
    };
    const out = openSync(rehearsalOut, 'wx');
    try {
      writeSync(out, `${JSON.stringify(record, null, 2)}\n`);
    } finally {
      closeSync(out);
    }
    console.log(`Rehearsal record written to ${rehearsalOut}.`);
  }
}

// Run only when executed directly (the tests import formatReport without running it).
if (process.argv[1] && /googlePlacesRetentionMigration\.[cm]?[jt]s$/.test(process.argv[1])) {
  main()
    .catch((error) => {
      if (error instanceof MigrationRefusedError || error instanceof UnusableTargetError) console.error(`REFUSED:\n  - ${error.message}`);
      // Any other error: the NAME only. Driver messages can carry connection details, so the message is withheld.
      else console.error(error instanceof Error ? `${error.name} (message withheld: it may contain connection details)` : 'Unexpected error');
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}
