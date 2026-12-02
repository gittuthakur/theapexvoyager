import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MONGO_AVAILABLE, startDisposableMongo, type DisposableMongo } from '@/lib/testing/disposableMongo';

/**
 * The REAL command line of scripts/googlePlacesRetentionMigration.ts, run as a separate process, end to end, against DISPOSABLE databases on a throwaway
 * mongod (lib/testing/disposableMongo.ts). It plays out the intended procedure:
 *
 *   1. "prodlike" holds the data, as production would. A "snapshot restore" copies it into a second database, "restored".
 *   2. The migration is REHEARSED on "restored": dry run first (the default), then every gate, then the apply, then the idempotency check.
 *      "prodlike" must come out byte-for-byte untouched.
 *   3. The production path is then exercised on "prodlike" itself. A loopback address is by default LOCAL, so GOOGLE_PLACES_MIGRATION_TREAT_ALL_TARGETS_AS_REMOTE=1
 *      (a switch that can only make the script stricter) makes the script treat it as a remote, production-like target. Every missing gate must stop it.
 *
 * The tests run in order and share that state on purpose: it is one procedure. No real database is reachable from here: the only address ever used is the
 * throwaway mongod this file starts.
 */
const RUN = MONGO_AVAILABLE;
const ROOT = path.resolve(__dirname, '..');
const TSX = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const SNAPSHOT = 'snap-test-1';
const COUNTS = 'placecaches:6,destinationsearchcaches:2,destinations:2,hotelprovidermappings:3';
const COLLECTIONS = ['placecaches', 'destinationsearchcaches', 'destinations', 'hotelprovidermappings'] as const;

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const GP = '/api/places/photo?name=places%2FChIJcli%2Fphotos%2FAUacShCLI1&w=1200';
const OWN = 'https://cdn.example.com/own.jpg';

let mongo: DisposableMongo | null = null;
let work = '';
const uri = (database: string) => `mongodb://127.0.0.1:${mongo!.port}/${database}`;
const dbOf = (name: string) => mongoose.connection.getClient().db(name);

async function seed(name: string) {
  const db = dbOf(name);
  const place = (id: string, extra: Record<string, unknown> = {}) => ({ placeId: `ChIJcli${id}`, name: `Hotel ${id}`, slug: `s-${id}`, stayType: 'hotel', destinationSlug: 'manali', searchLocation: 'Manali', locationClassification: 'exact', formattedAddress: 'Mall Road', rating: 4.2, photos: [], createdAt: ago(200), updatedAt: ago(2), ...extra });
  await db.collection('placecaches').insertMany([
    place('1', { photos: [GP, OWN], latitude: 31.7, longitude: 77.1 }),
    place('2', { latitude: 31.8, longitude: 77.2, updatedAt: ago(50) }),
    place('3', { photos: [GP] }),
    place('4', { photos: [OWN] }),
    place('5', {}),
    place('6', { latitude: 31.9, longitude: 77.3 })
  ]);
  await db.collection('destinationsearchcaches').insertMany([
    { location: 'manali', results: [{ placeId: 'd1', title: 'Hadimba', image: GP, photos: [GP], rating: 4.6 }], createdAt: ago(1), updatedAt: ago(1) },
    { location: 'kasol', results: [{ placeId: 'd2', title: 'Kasol', image: '/images/destination-manali.jpg', photos: [] }], createdAt: ago(1), updatedAt: ago(1) }
  ]);
  await db.collection('destinations').insertMany([
    { slug: 'manali', title: 'Manali', image: '/images/destination-manali.jpg', photos: [GP, '/images/m1.jpg'] },
    { slug: 'kasol', title: 'Kasol', image: '/images/kasol.jpg', photos: ['/images/k1.jpg'] }
  ]);
  const mapping = (id: string, extra: Record<string, unknown> = {}) => ({ googlePlaceId: `ChIJcli${id}`, destinationSlug: 'shimla', provider: 'hbx', providerHotelId: `H${id}`, providerDestinationCode: 'SLV', providerHotelName: `Supplier ${id}`, nameSimilarity: 0.9, hasCoordinateAnomaly: false, status: 'PENDING_REVIEW', createdAt: ago(10), updatedAt: ago(1), ...extra });
  await db.collection('hotelprovidermappings').insertMany([
    mapping('1', { googleHotelName: 'Stored Google Name', googleLatitude: 31.7, googleLongitude: 77.1, distanceMeters: 30, createdAt: ago(5) }),
    mapping('2', { googleHotelName: 'Stored Google Name 2', googleLatitude: 31.8, googleLongitude: 77.2, distanceMeters: 30, createdAt: ago(60) }),
    mapping('3', {})
  ]);
}

async function snapshotOf(name: string) {
  const db = dbOf(name);
  const out: Record<string, unknown[]> = {};
  for (const collection of COLLECTIONS) out[collection] = await db.collection(collection).find({}).sort({ _id: 1 }).toArray();
  return out;
}

/** A "snapshot restore": copy every document, with its original _id, into another database. */
async function restoreInto(source: string, target: string) {
  for (const collection of COLLECTIONS) {
    const docs = await dbOf(source).collection(collection).find({}).toArray();
    if (docs.length > 0) await dbOf(target).collection(collection).insertMany(docs);
  }
}

function cli(args: string[], env: Record<string, string>) {
  const result = spawnSync(process.execPath, [TSX, 'scripts/googlePlacesRetentionMigration.ts', ...args], {
    cwd: ROOT,
    env: { ...process.env, GOOGLE_PLACES_MIGRATION_TREAT_ALL_TARGETS_AS_REMOTE: '', ...env },
    encoding: 'utf8',
    timeout: 120_000
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', all: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

const rehearsalApply = (extra: string[] = []) => [
  '--apply', '--confirm-database=restored', `--snapshot-id=${SNAPSHOT}`, `--restored-from-snapshot=${SNAPSHOT}`, `--expect-counts=${COUNTS}`, ...extra
];

beforeAll(async () => {
  if (!RUN) return;
  mongo = await startDisposableMongo(mongoose, 'cli-admin');
  work = mkdtempSync(path.join(tmpdir(), 'retention-cli-'));
  await seed('prodlike');
  await restoreInto('prodlike', 'restored');
}, 180_000);

afterAll(async () => {
  await mongo?.stop();
  if (work) rmSync(work, { recursive: true, force: true });
}, 60_000);

const described = RUN ? describe : describe.skip;

described('1. rehearsal on the restored snapshot (a LOCAL database)', () => {
  const manifest = () => path.join(work, 'rehearsal-manifest.jsonl');
  const record = () => path.join(work, 'rehearsal-record.json');
  let productionBefore: Record<string, unknown[]>;
  let restoredBefore: Record<string, unknown[]>;

  it('the dry run is the default: it reports the target and the planned changes and changes NOTHING', async () => {
    productionBefore = await snapshotOf('prodlike');
    restoredBefore = await snapshotOf('restored');
    const run = cli([], { MONGODB_URI: uri('restored') });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('DRY RUN');
    expect(run.stdout).toContain('Target: 127.0.0.1/restored (local database)');
    expect(run.stdout).toContain('Field changes planned:');
    expect(run.stdout).not.toContain('Applied:');
    expect(await snapshotOf('restored')).toEqual(restoredBefore);
  }, 180_000);

  it('the report and the output hold counts and field names only: no Place ID, name, coordinate or photo name', () => {
    const run = cli(['--json'], { MONGODB_URI: uri('restored') });
    expect(run.status).toBe(0);
    for (const secret of ['AUacShCLI1', 'ChIJcli', 'Hotel 1', 'Stored Google Name', '31.7', 'Hadimba', 'Supplier 1', 'api/places/photo']) expect(run.all, secret).not.toContain(secret);
  }, 180_000);

  it('apply with no gates is refused before it connects, and changes nothing', async () => {
    const run = cli(['--apply'], { MONGODB_URI: uri('restored') });
    expect(run.status).toBe(1);
    expect(run.all).toContain('REFUSED');
    expect(run.all).toMatch(/confirm-database|snapshot-id|manifest|expect-counts/);
    expect(await snapshotOf('restored')).toEqual(restoredBefore);
  }, 180_000);

  it('apply with the WRONG expected counts is refused (this is what catches a wrong database or an incomplete restore), and changes nothing', async () => {
    const run = cli(rehearsalApply([`--manifest=${manifest()}`]).map((arg) => (arg.startsWith('--expect-counts=') ? '--expect-counts=placecaches:5,destinationsearchcaches:2,destinations:2,hotelprovidermappings:3' : arg)), { MONGODB_URI: uri('restored') });
    expect(run.status).toBe(1);
    expect(run.all).toContain('placecaches: expected 5, found 6');
    expect(existsSync(manifest())).toBe(false);
    expect(await snapshotOf('restored')).toEqual(restoredBefore);
  }, 180_000);

  it('apply that does not say which snapshot it was restored from is refused', async () => {
    const args = rehearsalApply([`--manifest=${manifest()}`]).filter((arg) => !arg.startsWith('--restored-from-snapshot='));
    const run = cli(args, { MONGODB_URI: uri('restored') });
    expect(run.status).toBe(1);
    expect(run.all).toContain('restored-from-snapshot');
    expect(await snapshotOf('restored')).toEqual(restoredBefore);
  }, 180_000);

  it('the complete rehearsal succeeds: data corrected, idempotency verified on the real data, manifest and rehearsal record written; the "production" copy is untouched', async () => {
    const run = cli(rehearsalApply([`--manifest=${manifest()}`, `--rehearsal-out=${record()}`]), { MONGODB_URI: uri('restored') });
    expect(run.all).not.toContain('REFUSED');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Expected document counts verified.');
    expect(run.stdout).toContain('Second report: 0 field changes still planned (must be 0).');

    const restored = dbOf('restored');
    expect(JSON.stringify(await restored.collection('placecaches').find({}).toArray())).not.toContain('AUacShCLI1');
    expect(JSON.stringify(await restored.collection('destinationsearchcaches').find({}).toArray())).not.toContain('api/places/photo');
    expect(await restored.collection('hotelprovidermappings').countDocuments({ googleHotelName: { $ne: null } })).toBe(0);
    expect(await restored.collection('hotelprovidermappings').findOne({ googlePlaceId: 'ChIJcli2' })).not.toHaveProperty('googleLatitude'); // 60 days old
    expect(await restored.collection('hotelprovidermappings').findOne({ googlePlaceId: 'ChIJcli1' })).toMatchObject({ googleLatitude: 31.7 }); // 5 days old: kept
    for (const collection of COLLECTIONS) expect(await restored.collection(collection).countDocuments({}), collection).toBe(restoredBefore[collection].length);

    expect(await snapshotOf('prodlike')).toEqual(productionBefore); // the rehearsal never touched the original

    const manifestText = readFileSync(manifest(), 'utf8');
    const recordText = readFileSync(record(), 'utf8');
    for (const secret of ['AUacShCLI1', 'ChIJcli', 'Stored Google Name', '31.7', 'Hadimba', 'api/places/photo']) {
      expect(manifestText, `manifest: ${secret}`).not.toContain(secret);
      expect(recordText, `record: ${secret}`).not.toContain(secret);
    }
    const parsed = JSON.parse(recordText);
    expect(parsed).toMatchObject({ version: 1, ok: true, targetKind: 'local', snapshotId: SNAPSHOT, restoredFromSnapshotId: SNAPSHOT, secondRunFieldChangesPlanned: 0 });
    expect(typeof parsed.codeFingerprint).toBe('string');
  }, 240_000);

  it('an existing manifest is NEVER overwritten: reusing its path is refused, before anything is touched', async () => {
    const before = await snapshotOf('restored');
    const manifestBefore = readFileSync(manifest(), 'utf8');
    const run = cli(rehearsalApply([`--manifest=${manifest()}`]), { MONGODB_URI: uri('restored') });
    expect(run.status).toBe(1);
    expect(run.all).toContain('Refusing to overwrite the existing manifest');
    expect(readFileSync(manifest(), 'utf8')).toBe(manifestBefore);
    expect(await snapshotOf('restored')).toEqual(before);
  }, 180_000);

  it('an existing rehearsal record is never overwritten either', () => {
    const run = cli(rehearsalApply([`--manifest=${path.join(work, 'another.jsonl')}`, `--rehearsal-out=${record()}`]), { MONGODB_URI: uri('restored') });
    expect(run.status).toBe(1);
    expect(run.all).toContain('Refusing to overwrite the existing rehearsal record');
  }, 180_000);

  it('applying again is IDEMPOTENT: it succeeds, changes no data, and the manifest has no entries', async () => {
    const before = await snapshotOf('restored');
    const second = path.join(work, 'second-manifest.jsonl');
    const run = cli(rehearsalApply([`--manifest=${second}`]), { MONGODB_URI: uri('restored') });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Second report: 0 field changes still planned');
    expect(readFileSync(second, 'utf8')).toBe('');
    expect(await snapshotOf('restored')).toEqual(before);
  }, 180_000);
});

described('2. the production path, rehearsed on "prodlike" (made to count as a REMOTE, production-like target)', () => {
  const REMOTE = { GOOGLE_PLACES_MIGRATION_TREAT_ALL_TARGETS_AS_REMOTE: '1' };
  const label = () => '127.0.0.1/prodlike';
  const prodApply = (extra: string[]) => ['--apply', '--confirm-database=prodlike', `--snapshot-id=prod-snap-7`, `--expect-counts=${COUNTS}`, ...extra];
  const gate = () => `--production-gate=APPLY-TO-PRODUCTION:${label()}:prod-snap-7`;
  const manifest = (name: string) => path.join(work, name);
  let before: Record<string, unknown[]>;

  it('a remote target is BLOCKED BY DEFAULT, even for the read-only dry run: it refuses without ever connecting', async () => {
    before = await snapshotOf('prodlike');
    const run = cli([], { MONGODB_URI: uri('prodlike'), ...REMOTE });
    expect(run.status).toBe(1);
    expect(run.all).toContain('REFUSED');
    expect(run.all).toContain('PRODUCTION');
    expect(run.all).toContain('--allow-remote-target=127.0.0.1/prodlike');
    expect(run.stdout).not.toContain('Google Places retention report'); // no report: it never connected
  }, 180_000);

  it('a dry run is possible only when the target is named exactly', () => {
    const wrong = cli(['--allow-remote-target=127.0.0.1/other'], { MONGODB_URI: uri('prodlike'), ...REMOTE });
    expect(wrong.status).toBe(1);
    const run = cli([`--allow-remote-target=${label()}`], { MONGODB_URI: uri('prodlike'), ...REMOTE });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('REMOTE: treated as production');
    expect(run.stdout).toContain('DRY RUN');
  }, 180_000);

  it('apply without the production gate is refused, and changes nothing', async () => {
    const run = cli(prodApply([`--manifest=${manifest('p1.jsonl')}`, `--allow-remote-target=${label()}`]), { MONGODB_URI: uri('prodlike'), ...REMOTE });
    expect(run.status).toBe(1);
    expect(run.all).toContain('production-gate');
    expect(await snapshotOf('prodlike')).toEqual(before);
  }, 180_000);

  it('the gate without a rehearsal record is refused', async () => {
    const run = cli(prodApply([`--manifest=${manifest('p2.jsonl')}`, `--allow-remote-target=${label()}`, gate()]), { MONGODB_URI: uri('prodlike'), ...REMOTE });
    expect(run.status).toBe(1);
    expect(run.all).toContain('rehearsal-record');
    expect(await snapshotOf('prodlike')).toEqual(before);
  }, 180_000);

  it('a gate phrase for a different snapshot or database is refused', async () => {
    const record = path.join(work, 'rehearsal-record.json');
    for (const phrase of ['APPLY-TO-PRODUCTION:127.0.0.1/prodlike:other-snap', 'APPLY-TO-PRODUCTION:127.0.0.1/restored:prod-snap-7', 'yes']) {
      const run = cli(prodApply([`--manifest=${manifest('p3.jsonl')}`, `--allow-remote-target=${label()}`, `--production-gate=${phrase}`, `--rehearsal-record=${record}`]), { MONGODB_URI: uri('prodlike'), ...REMOTE });
      expect(run.status, phrase).toBe(1);
      expect(run.all).toContain('production-gate');
    }
    expect(await snapshotOf('prodlike')).toEqual(before);
  }, 240_000);

  it('a failed, stale or other-version rehearsal record is refused', async () => {
    const good = JSON.parse(readFileSync(path.join(work, 'rehearsal-record.json'), 'utf8'));
    const cases: Array<[string, Record<string, unknown>, RegExp]> = [
      ['ok false', { ok: false }, /did not succeed/],
      ['stale', { createdAt: '2026-01-01T00:00:00.000Z' }, /older than/],
      ['other code', { codeFingerprint: 'not-this-version' }, /different version/],
      ['not idempotent', { secondRunFieldChangesPlanned: 4 }, /idempotency/]
    ];
    for (const [name, patch, pattern] of cases) {
      const file = path.join(work, `tampered-${name.replace(/\W/g, '')}.json`);
      writeFileSync(file, JSON.stringify({ ...good, ...patch }));
      const run = cli(prodApply([`--manifest=${manifest(`t-${name.replace(/\W/g, '')}.jsonl`)}`, `--allow-remote-target=${label()}`, gate(), `--rehearsal-record=${file}`]), { MONGODB_URI: uri('prodlike'), ...REMOTE });
      expect(run.status, name).toBe(1);
      expect(run.all, name).toMatch(pattern);
    }
    expect(await snapshotOf('prodlike')).toEqual(before);
  }, 300_000);

  it('with every gate satisfied (named target, spelled-out phrase, a valid rehearsal of this code, matching counts, a new manifest) the apply runs, and is verified idempotent', async () => {
    const run = cli(prodApply([`--manifest=${manifest('prod-manifest.jsonl')}`, `--allow-remote-target=${label()}`, gate(), `--rehearsal-record=${path.join(work, 'rehearsal-record.json')}`]), { MONGODB_URI: uri('prodlike'), ...REMOTE });
    expect(run.all).not.toContain('REFUSED');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Second report: 0 field changes still planned');
    expect(JSON.stringify(await dbOf('prodlike').collection('placecaches').find({}).toArray())).not.toContain('AUacShCLI1');
    expect(readFileSync(manifest('prod-manifest.jsonl'), 'utf8')).not.toMatch(/AUacShCLI1|ChIJcli|Stored Google Name/);
  }, 240_000);
});

described('4. a loopback address that is NOT this machine (a simulated SSH tunnel or port-forward)', () => {
  // The script compares the server's reported host name with os.hostname(). A real tunnel cannot be created here, so a preload makes THIS machine report a
  // different name: the server (a real mongod) then looks exactly like one reached through a tunnel. The preload is a test file in a temp directory.
  const stub = () => {
    const file = path.join(work, 'stub-hostname.cjs');
    writeFileSync(file, "require('node:os').hostname = () => 'some-other-machine';\n");
    return { NODE_OPTIONS: `--require ${JSON.stringify(file)}` };
  };
  const reportedName = () => os.hostname();
  const rehearsalStyle = (manifestName: string) => ['--apply', '--confirm-database=restored', `--snapshot-id=${SNAPSHOT}`, `--restored-from-snapshot=${SNAPSHOT}`, `--expect-counts=${COUNTS}`, `--manifest=${path.join(work, manifestName)}`];

  it('without the tunnel simulation the same database is verified as this machine (control)', () => {
    const run = cli([], { MONGODB_URI: uri('restored') });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Target: 127.0.0.1/restored (local database)');
    expect(run.stdout).not.toContain('Server identity');
  }, 180_000);

  it('a dry run is BLOCKED: the target is treated as REMOTE, with a message that explains the tunnel and names no credential', () => {
    const run = cli([], { MONGODB_URI: uri('restored'), ...stub() });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('Server identity: mismatch');
    expect(run.all).toContain('REFUSED');
    expect(run.all).toContain('SSH tunnel');
    expect(run.all).toContain('PRODUCTION');
    expect(run.stdout).not.toContain('Google Places retention report'); // it asked who the server is, and read nothing else
  }, 180_000);

  it('naming it as a remote target allows a read-only dry run, and says it is treated as REMOTE', () => {
    const run = cli(['--allow-remote-target=127.0.0.1/restored'], { MONGODB_URI: uri('restored'), ...stub() });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('treated as REMOTE');
    expect(run.stdout).toContain('DRY RUN');
  }, 180_000);

  it('the rehearsal-style apply (what would have worked on a "local" database) is REFUSED through a tunnel, and changes nothing', async () => {
    const before = await snapshotOf('restored');
    const run = cli([...rehearsalStyle('tunnel1.jsonl'), '--allow-remote-target=127.0.0.1/restored'], { MONGODB_URI: uri('restored'), ...stub() });
    expect(run.status).toBe(1);
    expect(run.all).toContain('production-gate');
    expect(run.all).toContain('rehearsal-record');
    expect(await snapshotOf('restored')).toEqual(before);
    expect(existsSync(path.join(work, 'tunnel1.jsonl'))).toBe(false);
  }, 180_000);

  it('without even the target named, the apply is refused as well', async () => {
    const before = await snapshotOf('restored');
    const run = cli(rehearsalStyle('tunnel2.jsonl'), { MONGODB_URI: uri('restored'), ...stub() });
    expect(run.status).toBe(1);
    expect(run.all).toContain('--allow-remote-target=127.0.0.1/restored');
    expect(await snapshotOf('restored')).toEqual(before);
  }, 180_000);

  it('a database that really is yours but reports another name (a container) can be acknowledged for one run with exactly the name it reports, and then behaves as local', () => {
    const wrongName = cli([], { MONGODB_URI: uri('restored'), GOOGLE_PLACES_MIGRATION_LOCAL_SERVER_HOSTNAME: 'not-its-name', ...stub() });
    expect(wrongName.status).toBe(1);
    const run = cli([], { MONGODB_URI: uri('restored'), GOOGLE_PLACES_MIGRATION_LOCAL_SERVER_HOSTNAME: reportedName(), ...stub() });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Target: 127.0.0.1/restored (local database)');
    expect(run.stdout).not.toContain('treated as REMOTE');
  }, 240_000);
});

described('3. the connection string is never echoed', () => {
  it('a remote address with credentials is refused before any connection, and neither the password nor the user appears anywhere in the output', () => {
    const run = cli([], { MONGODB_URI: 'mongodb://deploy-admin:S3cretPw%21@db.example.com:27017/apex?retryWrites=true' });
    expect(run.status).toBe(1);
    expect(run.all).toContain('db.example.com/apex');
    expect(run.all).toContain('PRODUCTION');
    for (const secret of ['S3cretPw', 'deploy-admin', 'retryWrites']) expect(run.all, secret).not.toContain(secret);
  }, 180_000);

  it('an address with no database name, or none at all, is refused without echoing it', () => {
    const noDatabase = cli([], { MONGODB_URI: 'mongodb://admin:Pw12345@127.0.0.1:27017' });
    expect(noDatabase.status).toBe(1);
    expect(noDatabase.all).toContain('database');
    expect(noDatabase.all).not.toContain('Pw12345');
    const missing = cli([], { MONGODB_URI: '' });
    expect(missing.status).toBe(1);
    expect(missing.all).toContain('MONGODB_URI is not set');
  }, 180_000);
});
