import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GUARDED_DOCUMENT_OPERATIONS, GUARDED_MODEL_OPERATIONS, GUARDED_QUERY_OPERATIONS, GUARD_HOOK_NAME_PREFIX } from '@/lib/photoPersistenceHooks';
import { DestinationSearchCache } from '@/models/DestinationSearchCache';
import { PlaceCache } from '@/models/PlaceCache';

/**
 * Persistence RATCHET for Google photo identifiers.
 *
 * Google's Place Photos documentation says a photo name cannot be cached. The two production write paths that used to store them
 * (the stays refresh into PlaceCache, the destination search into DestinationSearchCache) now go through lib/photoPersistenceGuard.ts,
 * and both models register it as a last-line hook. This test fails if a NEW place starts producing Google photo values next to a
 * database write, and, beyond string matching, it checks the REAL write paths:
 *   - every production use of `placePhotoUrls(...)` is either wrapped in the guard or is on a short reviewed in-memory-only list;
 *   - each guarded write path imports the guard and calls it on the value it writes;
 *   - each photo-bearing model registers the guard's hooks;
 *   - the legacy photo proxy no longer sends a long-lived cache header.
 *
 * HONEST LIMITS. This is a static heuristic over source text, not a proof. It looks for a file that BOTH (a) produces a
 * Google photo value (`placePhotoUrls`, `toProxiedPhotoUrl`, the `/api/places/photo` path, a `photo(s).name` read, a
 * photo reference) AND (b) calls a database/file write method. It will not catch a value passed between files, built
 * dynamically, or written by a method it does not list; and it can flag a file that has both but never writes the photo.
 * It reads source files only: no database, no network, no environment.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = ['app', 'components', 'config', 'lib', 'models', 'scripts', 'services', 'types'];
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.js', '.mjs']);

// ---- the scanner (pure; takes file contents, so it can be tested on synthetic sources) ----------------------------------

/** Removes comments (keeping string contents) so a comment that merely mentions a symbol is not a finding. Heuristic: a regex
 *  literal containing a quote character could confuse it. */
export function stripComments(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    const d = source[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && d === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      out += c;
      i += 1;
      while (i < n) {
        const e = source[i];
        out += e;
        i += 1;
        if (e === '\\') {
          out += source[i] ?? '';
          i += 1;
          continue;
        }
        if (e === c) break;
        if (c !== '`' && e === '\n') break;
      }
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function stripImports(source: string): string {
  return source.replace(/^[ \t]*(?:import|export)\b[^;'"`]*?\bfrom\s*['"][^'"]*['"]\s*;?/gm, ' ').replace(/^[ \t]*import\s*['"][^'"]*['"]\s*;?/gm, ' ');
}

const SOURCE_PATTERNS: readonly { name: string; pattern: RegExp }[] = [
  { name: 'placePhotoUrls', pattern: /\bplacePhotoUrls\b/ },
  { name: 'toProxiedPhotoUrl', pattern: /\btoProxiedPhotoUrl\b/ },
  { name: '/api/places/photo', pattern: /\/api\/places\/photo/ },
  { name: 'photo-name-read', pattern: /\bphotos?(?:\[[^\]]*\])?\??\.name\b/ },
  { name: 'photo-reference', pattern: /\bphoto_?[Rr]eference\b/ }
];

const SINK_PATTERNS: readonly { name: string; pattern: RegExp }[] = [
  { name: 'findOneAndUpdate', pattern: /\.findOneAndUpdate\s*\(/ },
  { name: 'findByIdAndUpdate', pattern: /\.findByIdAndUpdate\s*\(/ },
  { name: 'findOneAndReplace', pattern: /\.findOneAndReplace\s*\(/ },
  { name: 'updateOne', pattern: /\.updateOne\s*\(/ },
  { name: 'updateMany', pattern: /\.updateMany\s*\(/ },
  { name: 'replaceOne', pattern: /\.replaceOne\s*\(/ },
  { name: 'insertOne', pattern: /\.insertOne\s*\(/ },
  { name: 'insertMany', pattern: /\.insertMany\s*\(/ },
  { name: 'bulkWrite', pattern: /\.bulkWrite\s*\(/ },
  { name: 'create', pattern: /(?<!\bObject)\.create\s*\(/ },
  { name: 'save', pattern: /\.save\s*\(/ },
  { name: 'writeFile', pattern: /\b(?:writeFile|writeFileSync|appendFile|appendFileSync)\s*\(/ }
];

const MODEL_PHOTO_FIELD = /\b(photos|photoUrls|photoNames|photoRefs|photoReferences?|photoName|googlePhotos)\s*:/g;

export interface WritePathFinding {
  file: string;
  sources: string[];
  sinks: string[];
}

export function scanWritePaths(files: Record<string, string>): WritePathFinding[] {
  const findings: WritePathFinding[] = [];
  for (const file of Object.keys(files).sort()) {
    const code = stripImports(stripComments(files[file]));
    const sources = SOURCE_PATTERNS.filter(({ pattern }) => pattern.test(code)).map(({ name }) => name);
    const sinks = SINK_PATTERNS.filter(({ pattern }) => pattern.test(code)).map(({ name }) => name);
    if (sources.length > 0 && sinks.length > 0) findings.push({ file, sources: sources.sort(), sinks: sinks.sort() });
  }
  return findings;
}

/** `file#field` for every photo-like field declared in a model file. */
export function scanModelPhotoFields(files: Record<string, string>): string[] {
  const found: string[] = [];
  for (const file of Object.keys(files).sort()) {
    if (!file.startsWith('models/')) continue;
    const code = stripComments(files[file]);
    const fields = new Set<string>();
    for (const match of code.matchAll(MODEL_PHOTO_FIELD)) fields.add(match[1]);
    for (const field of [...fields].sort()) found.push(`${file}#${field}`);
  }
  return found;
}

function readRepoSources(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry === '.next' || entry.startsWith('.')) continue;
      const full = path.join(dir, entry);
      const info = statSync(full);
      if (info.isDirectory()) {
        walk(full);
      } else if (SOURCE_EXTENSIONS.has(path.extname(entry)) && !/\.(test|spec)\.[a-z]+$/.test(entry) && !entry.endsWith('.d.ts')) {
        files[path.relative(ROOT, full).split(path.sep).join('/')] = readFileSync(full, 'utf8');
      }
    }
  };
  for (const dir of SCAN_DIRS) walk(path.join(ROOT, dir));
  return files;
}

// ---- ACKNOWLEDGED LEGACY FINDINGS (not endorsed; each is a known gap from the C1 audit) ------------------------------------

interface LegacyWritePath {
  file: string;
  /** Sources and sinks the file is allowed to have. A NEW source or sink in this file fails the test. */
  sources: readonly string[];
  sinks: readonly string[];
  /** Why it is here. 'guarded' = still writes photo-bearing data, but only through lib/photoPersistenceGuard.ts (checked below). 'reviewed-not-a-photo-sink' = flagged by the heuristic, reviewed, does not persist photo identifiers. */
  status: 'guarded' | 'reviewed-not-a-photo-sink';
  note: string;
}

const ACKNOWLEDGED_WRITE_PATHS: readonly LegacyWritePath[] = [
  {
    file: 'lib/staysRefresh.ts',
    sources: ['placePhotoUrls'],
    sinks: ['findOneAndUpdate'],
    status: 'guarded',
    note: 'Daily refresh cron upserts PlaceCache.photos; the list is built by photosForPersistence(placePhotoUrls(place)), which removes Google photo references in enforce mode (the default).'
  },
  {
    file: 'lib/destinations.ts',
    sources: ['placePhotoUrls'],
    sinks: ['findOneAndUpdate'],
    status: 'guarded',
    note: 'Destination search caches results in DestinationSearchCache; withoutStoredPhotoNames plus scrubDocumentForPersistence remove Google photo references before the write in enforce mode (the default).'
  }
];

/** Photo-like fields declared on models today. A NEW one fails the test. */
const ACKNOWLEDGED_MODEL_FIELDS: readonly { entry: string; note: string }[] = [
  { entry: 'models/PlaceCache.ts#photos', note: 'PlaceCache.photos: string[]; the model registers the persistence-guard hooks, so no Google photo reference is stored in enforce mode (the default).' },
  { entry: 'models/Destination.ts#photos', note: 'Destination.photos: curated, first-party photos only (seed scripts hold no Google value: the write-path scan finds none); what is in production was not read.' }
];

/**
 * Production files allowed to import lib/photoProvenance.ts. Exactly ONE, reviewed in C3-B2-1: the aggregate-only shadow summarizer,
 * which uses two read-only helpers to classify values already in memory. Everything else reaches the provenance code only through
 * that summarizer. Add a file here only in the same reviewed change that wires it, so the dependency is never an accident.
 */
const APPROVED_PROVENANCE_IMPORTERS: readonly string[] = ['lib/photoPersistenceGuard.ts', 'lib/photoProvenanceShadow.ts'];

/**
 * Production files allowed to import the shadow summarizer (lib/photoProvenanceShadow.ts), i.e. the only two integration points
 * of C3-B2-1. They already contain the acknowledged legacy persistence paths below; the shadow code only READS the photo values
 * those paths write, and runs only when GOOGLE_PHOTO_PERSISTENCE_MODE is the explicit value 'shadow'.
 */
const APPROVED_SHADOW_IMPORTERS: readonly string[] = ['lib/destinations.ts', 'lib/staysRefresh.ts'];

/** Production files allowed to read the persistence mode switch. Same two integration points; nothing else may branch on it. */
const APPROVED_MODE_IMPORTERS: readonly string[] = ['lib/destinations.ts', 'lib/photoPersistenceGuard.ts', 'lib/staysRefresh.ts'];

/** Production files allowed to import the persistence guard: the read/write call sites, the Mongoose hook registrar and the one-off migration (which uses its classifiers to REMOVE data). */
const APPROVED_GUARD_IMPORTERS: readonly string[] = ['lib/destinations.ts', 'lib/googlePlacesRetentionMigration.ts', 'lib/photoPersistenceHooks.ts', 'lib/stays.ts', 'lib/staysRefresh.ts'];

/** Production files allowed to import the Mongoose hook registrar: exactly the two models that can hold Google photo data. */
const APPROVED_HOOK_IMPORTERS: readonly string[] = ['models/DestinationSearchCache.ts', 'models/PlaceCache.ts'];

/**
 * Production files that call `placePhotoUrls(...)` WITHOUT the guard. Each was reviewed: the value stays in memory and is never
 * passed to a database write unscrubbed. Adding a file here needs a reason.
 */
const IN_MEMORY_ONLY_PHOTO_SOURCES: Readonly<Record<string, string>> = {
  'lib/googlePlaces.ts': 'defines placePhotoUrls',
  'lib/stays.ts': 'toDevStay: local-development mock stays, rendered and never written',
  'lib/destinations.ts': 'mapPlaceToDestination: the mapped value passes through withoutStoredPhotoNames and scrubDocumentForPersistence before any write',
  'services/providers/google/googlePlaces.attractions.ts': 'Region attractions come from a live search per render and are never stored'
};

const stripped = (source: string): string => stripImports(stripComments(source));

/** Files that call placePhotoUrls( where the call is not directly inside photosForPersistence( and the file is not on the reviewed list. */
export function findUnguardedPhotoSources(files: Record<string, string>, allowed: Readonly<Record<string, string>>): string[] {
  const offenders: string[] = [];
  for (const file of Object.keys(files).sort()) {
    if (file in allowed) continue;
    const code = stripped(files[file]);
    for (const match of code.matchAll(/\bplacePhotoUrls\s*\(/g)) {
      const before = code.slice(Math.max(0, (match.index ?? 0) - 'photosForPersistence('.length), match.index);
      if (!/photosForPersistence\(\s*$/.test(before)) {
        offenders.push(file);
        break;
      }
    }
  }
  return offenders;
}

// ---- the repository-level ratchet --------------------------------------------------------------------------------------------

describe('Google photo persistence ratchet (repository)', () => {
  const files = readRepoSources();

  it('scans a plausible set of source files (guards against a silently broken scanner)', () => {
    expect(Object.keys(files).length).toBeGreaterThan(200);
    expect(files['lib/staysRefresh.ts']).toContain('placePhotoUrls');
    expect(Object.keys(files).some((f) => f.endsWith('.test.ts'))).toBe(false);
  });

  it('every file that both produces a Google photo value and writes data is an acknowledged legacy path', () => {
    const acknowledged = new Set(ACKNOWLEDGED_WRITE_PATHS.map((entry) => entry.file));
    const unacknowledged = scanWritePaths(files).filter((finding) => !acknowledged.has(finding.file));
    expect(
      unacknowledged,
      `NEW Google photo persistence path(s) detected. Google says photo names cannot be cached, so do not add one. If this is a false positive, review it and add it to ACKNOWLEDGED_WRITE_PATHS with status 'reviewed-not-a-photo-sink' and a reason. Found: ${JSON.stringify(unacknowledged)}`
    ).toEqual([]);
  });

  it('an acknowledged file may not gain a new photo source or a new write method', () => {
    const byFile = new Map(scanWritePaths(files).map((finding) => [finding.file, finding]));
    for (const legacy of ACKNOWLEDGED_WRITE_PATHS) {
      const found = byFile.get(legacy.file);
      if (!found) continue; // reported by the stale-entry test
      expect(found.sources.filter((source) => !legacy.sources.includes(source)), `${legacy.file} gained a photo source`).toEqual([]);
      expect(found.sinks.filter((sink) => !legacy.sinks.includes(sink)), `${legacy.file} gained a write method`).toEqual([]);
    }
  });

  it('has no stale acknowledgements (when a legacy path is removed, delete its entry: the ratchet only tightens)', () => {
    const present = new Set(scanWritePaths(files).map((finding) => finding.file));
    const stale = ACKNOWLEDGED_WRITE_PATHS.filter((entry) => !present.has(entry.file)).map((entry) => entry.file);
    expect(stale, 'These acknowledged legacy paths no longer match. Remove them from ACKNOWLEDGED_WRITE_PATHS.').toEqual([]);
  });

  it('every photo-like model field is acknowledged, and none is stale', () => {
    const found = scanModelPhotoFields(files);
    const acknowledged = ACKNOWLEDGED_MODEL_FIELDS.map((entry) => entry.entry);
    expect(found.filter((entry) => !acknowledged.includes(entry)), 'NEW photo-like model field(s): do not store Google photo identifiers').toEqual([]);
    expect(acknowledged.filter((entry) => !found.includes(entry)), 'Stale model-field acknowledgement(s): remove them').toEqual([]);
  });

  it('keeps the acknowledged list explicit and small, with a reason on every entry', () => {
    expect(ACKNOWLEDGED_WRITE_PATHS.length).toBeLessThanOrEqual(2);
    expect(ACKNOWLEDGED_MODEL_FIELDS.length).toBeLessThanOrEqual(2);
    for (const entry of [...ACKNOWLEDGED_WRITE_PATHS, ...ACKNOWLEDGED_MODEL_FIELDS]) expect(entry.note.length).toBeGreaterThan(20);
    expect(ACKNOWLEDGED_WRITE_PATHS.filter((entry) => entry.status === 'guarded').map((entry) => entry.file).sort()).toEqual(['lib/destinations.ts', 'lib/staysRefresh.ts']);
  });

  const importersOf = (moduleName: string) =>
    Object.entries(files)
      .filter(([file]) => file !== `lib/${moduleName}.ts`)
      .filter(([, source]) => new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\brequire\\s*\\(\\s*)['"][^'"]*${moduleName}['"]`).test(source))
      .map(([file]) => file)
      .sort();

  // ---- the REAL write paths (not just known strings) ----

  it('every production use of placePhotoUrls is wrapped in photosForPersistence, or is on the reviewed in-memory-only list', () => {
    expect(
      findUnguardedPhotoSources(files, IN_MEMORY_ONLY_PHOTO_SOURCES),
      'A new placePhotoUrls( use: wrap it in photosForPersistence( if it can reach a write, or review it and add it to IN_MEMORY_ONLY_PHOTO_SOURCES.'
    ).toEqual([]);
    for (const file of Object.keys(IN_MEMORY_ONLY_PHOTO_SOURCES)) expect(files[file], file + ' no longer exists: remove it from IN_MEMORY_ONLY_PHOTO_SOURCES').toBeDefined();
  });

  it('the stays refresh write goes through the guard: photos are built by photosForPersistence and written without the keep-old-photos rule in enforce mode', () => {
    const code = stripped(files['lib/staysRefresh.ts']);
    expect(code).toMatch(/photos:\s*photosForPersistence\(\s*placePhotoUrls\(place\)\s*,\s*process\.env\s*\)/);
    expect(code).toMatch(/isPhotoPersistenceEnforced\(process\.env\)/);
    expect(code).toMatch(/PlaceCache\.findOneAndUpdate\([^;]*enforced \? doc : omitEmptyPhotos\(doc\)/);
  });

  it('the destination cache write goes through the guard, and the response path drops stored names from older records', () => {
    const code = stripped(files['lib/destinations.ts']);
    expect(code).toMatch(/scrubDocumentForPersistence\(\s*mapped\s*,\s*process\.env\s*\)/);
    expect(code).toMatch(/DestinationSearchCache\.findOneAndUpdate\(\{ location: key \}, \{ location: key, results: persisted\.value \}/);
    expect(code).not.toMatch(/results:\s*mapped\b/); // the unscrubbed list is never what is written
    expect(code).toMatch(/destinationForPersistence\(/);
    expect(code).toMatch(/storedDestinationForRead\(/);
  });

  it('the stay read path scrubs older stored photos (toStay)', () => {
    expect(stripped(files['lib/stays.ts'])).toMatch(/photos:\s*storedPhotosForRead\(storedPhotoUrls\(doc\.photos\),\s*process\.env\)/);
  });

  it('both photo-bearing cache models call the hook registrar (source check; the registered hooks themselves are checked below)', () => {
    for (const file of ['models/PlaceCache.ts', 'models/DestinationSearchCache.ts']) expect(stripped(files[file]), file).toMatch(/registerPhotoPersistenceGuard\(\w+Schema\)/);
  });

  it('the hook registrar is imported by exactly the two guarded models, and nowhere else', () => {
    expect(importersOf('photoPersistenceHooks')).toEqual([...APPROVED_HOOK_IMPORTERS].sort());
  });

  it('production code never writes through the raw driver on a guarded model (Model.collection / Model.db.collection / bulkSave), which no hook can see', () => {
    const rawDriver = /\b(?:PlaceCache|DestinationSearchCache)\s*\.\s*(?:collection\s*\.\s*(?:insert\w*|update\w*|replace\w*|bulkWrite|findOneAnd\w+|save)\b|db\s*\.\s*collection\b|bulkSave\b)/;
    const offenders = Object.keys(files).filter((file) => rawDriver.test(stripped(files[file])));
    expect(offenders, 'Raw-driver writes on PlaceCache / DestinationSearchCache bypass the persistence guard. Use a Mongoose write method.').toEqual([]);
    // the same scanner on synthetic code, so a broken regex cannot pass silently
    expect(rawDriver.test('await PlaceCache.collection.insertOne(doc)')).toBe(true);
    expect(rawDriver.test('await DestinationSearchCache.db.collection("x").updateOne({})')).toBe(true);
    expect(rawDriver.test('PlaceCache.collection.name')).toBe(false);
  });

  it('the integration suite exercises every operation the guard claims, on both models, against a real MongoDB (it reads the stored document back)', () => {
    const source = readFileSync(path.join(ROOT, 'models/photoPersistence.integration.test.ts'), 'utf8');
    for (const needle of ['create (save)', 'insertMany', 'findOneAndUpdate', 'findOneAndReplace', 'updateOne', 'updateMany', 'replaceOne', 'bulkWrite', "dotted", '$push', '$addToSet', '$setOnInsert', 'PIPELINE', 'collection.insertOne']) {
      expect(source, 'integration suite no longer covers: ' + needle).toContain(needle);
    }
    expect(source).toContain('rawPlace');
    expect(source).toContain('rawSearch');
    expect(source).toContain('photo-persistence-test'); // the disposable database name and its safety gate
    expect(source).toContain('Refusing to run: not connected to the disposable test instance.');
  });

  it('the persistence guard is imported by exactly the approved call sites and the hook registrar, and nowhere else', () => {
    expect(importersOf('photoPersistenceGuard')).toEqual([...APPROVED_GUARD_IMPORTERS].sort());
  });

  it('the guard itself is not a persistence sink and not a source of Google photo values', () => {
    expect(scanWritePaths({ 'lib/photoPersistenceGuard.ts': files['lib/photoPersistenceGuard.ts'] })).toEqual([]);
  });

  it('the legacy photo proxy no longer sends a long-lived or immutable cache header for Google photo bytes', () => {
    const route = stripped(files['app/api/places/photo/route.ts']);
    expect(route).not.toMatch(/immutable/);
    expect(route).not.toMatch(/max-age=2592000/);
    expect(route).toMatch(/'Cache-Control':\s*'no-store'/);
    const byPlace = stripped(files['app/api/places/photo/by-place/route.ts']);
    expect(byPlace).not.toMatch(/immutable/);
    expect(byPlace).toMatch(/no-store/);
  });

  it('the default is enforce: an unset environment cannot select an opt-out', () => {
    expect(stripped(files['lib/photoPersistenceMode.ts'])).toMatch(/return 'enforce';\s*\}/);
  });

  it('the shadow summarizer is imported by exactly the approved files, and nowhere else', () => {
    expect(importersOf('photoProvenanceShadow')).toEqual([...APPROVED_SHADOW_IMPORTERS].sort());
  });

  it('the persistence mode switch is read by exactly the approved files, and nowhere else', () => {
    expect(importersOf('photoPersistenceMode')).toEqual([...APPROVED_MODE_IMPORTERS].sort());
  });

  it('the provenance module itself is imported by exactly the approved summarizer, and nowhere else', () => {
    expect(importersOf('photoProvenance')).toEqual([...APPROVED_PROVENANCE_IMPORTERS].sort());
  });

  it('the shadow summarizer and mode parser are not persistence sinks and not sources of Google photo values', () => {
    const found = scanWritePaths({ 'lib/photoProvenanceShadow.ts': files['lib/photoProvenanceShadow.ts'], 'lib/photoPersistenceMode.ts': files['lib/photoPersistenceMode.ts'] });
    expect(found).toEqual([]);
  });

  it('the cron route still spreads the summary into the response only, and stores explicit fields only', () => {
    const route = files['app/api/cron/refresh-stays/route.ts'];
    expect(route).toContain('...summary');
    expect(route).not.toContain('photoProvenanceShadow');
    expect(route).toContain('const secret = process.env.CRON_SECRET;');
  });

  it('the provenance module is imported only by files explicitly approved for it', () => {
    const importers = Object.entries(files)
      .filter(([file]) => file !== 'lib/photoProvenance.ts')
      .filter(([, source]) => /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"][^'"]*photoProvenance['"]/.test(source))
      .map(([file]) => file);
    expect(importers.filter((file) => !APPROVED_PROVENANCE_IMPORTERS.includes(file))).toEqual([]);
  });
});

// ---- the scanner itself, on synthetic sources (no filesystem) ------------------------------------------------------------------

describe('scanner behaviour (synthetic sources)', () => {
  const unsafe = `
    import { placePhotoUrls } from '@/lib/googlePlaces';
    import { Thing } from '@/models/Thing';
    export async function save(place) {
      await Thing.findOneAndUpdate({ id: place.id }, { photos: placePhotoUrls(place) }, { upsert: true });
    }
  `;

  it('flags a new photo-name persistence sink', () => {
    expect(scanWritePaths({ 'lib/newThing.ts': unsafe })).toEqual([{ file: 'lib/newThing.ts', sources: ['placePhotoUrls'], sinks: ['findOneAndUpdate'] }]);
  });

  it.each([
    ['updateOne', "await M.updateOne({}, { photos: toProxiedPhotoUrl(p.name) });"],
    ['insertMany', "await M.insertMany([{ photo: `/api/places/photo?name=${n}` }]);"],
    ['create', "await M.create({ img: photos[0].name });"],
    ['bulkWrite', "await M.bulkWrite(ops.map((o) => ({ updateOne: { filter: {}, update: { ref: o.photoReference } } })));"],
    ['writeFile', "writeFileSync('out.json', JSON.stringify(placePhotoUrls(place)));"]
  ])('flags other sinks and sources: %s', (_name, body) => {
    expect(scanWritePaths({ 'scripts/x.ts': body }).map((finding) => finding.file)).toEqual(['scripts/x.ts']);
  });

  it('ignores a comment, or an import, that merely mentions a symbol', () => {
    const commentOnly = `
      // placePhotoUrls was removed; never call Thing.findOneAndUpdate with a photo name
      /* toProxiedPhotoUrl(...) and /api/places/photo appear only in this comment */
      import { placePhotoUrls } from '@/lib/googlePlaces';
      export const noop = () => Thing.findOneAndUpdate({}, {});
    `;
    expect(scanWritePaths({ 'lib/a.ts': commentOnly })).toEqual([]);
  });

  it('ignores a write that has no Google photo source, and a source that has no write', () => {
    expect(scanWritePaths({ 'lib/b.ts': 'await Hotel.findOneAndUpdate({}, { images: hotel.images });' })).toEqual([]);
    expect(scanWritePaths({ 'lib/c.ts': 'export const urls = (p) => placePhotoUrls(p);' })).toEqual([]);
    expect(scanWritePaths({ 'lib/d.ts': 'const o = Object.create(null); const x = toProxiedPhotoUrl(n);' })).toEqual([]);
  });

  it('is not sensitive to where a line is: moving code changes nothing', () => {
    const moved = `${'\n// padding\n'.repeat(50)}${unsafe}${'\n\n'.repeat(20)}`;
    expect(scanWritePaths({ 'lib/new.ts': moved })).toEqual(scanWritePaths({ 'lib/new.ts': unsafe }));
  });

  it('still sees code after a string that contains // (e.g. a URL)', () => {
    const body = "const u = 'https://example.com/a'; await M.updateOne({}, { p: placePhotoUrls(x) });";
    expect(scanWritePaths({ 'lib/e.ts': body }).map((finding) => finding.file)).toEqual(['lib/e.ts']);
  });

  it('flags a new photo-like model field and ignores comments', () => {
    const model = `const Schema = { name: String, photoNames: [String], /* photos: removed */ };`;
    expect(scanModelPhotoFields({ 'models/Thing.ts': model, 'lib/x.ts': 'photos: []' })).toEqual(['models/Thing.ts#photoNames']);
    expect(scanModelPhotoFields({ 'models/Safe.ts': 'const s = { name: String, images: [String] };' })).toEqual([]);
  });
});

describe('findUnguardedPhotoSources (synthetic sources)', () => {
  it('accepts a wrapped call and flags an unwrapped one in a file that is not on the list', () => {
    const wrapped = 'const photos = photosForPersistence(placePhotoUrls(place), process.env);';
    const raw = 'const photos = placePhotoUrls(place);';
    expect(findUnguardedPhotoSources({ 'lib/ok.ts': wrapped }, {})).toEqual([]);
    expect(findUnguardedPhotoSources({ 'lib/bad.ts': raw }, {})).toEqual(['lib/bad.ts']);
    expect(findUnguardedPhotoSources({ 'lib/bad.ts': raw }, { 'lib/bad.ts': 'reviewed' })).toEqual([]);
  });
  it('ignores a mention in a comment or an import', () => {
    expect(findUnguardedPhotoSources({ 'lib/c.ts': "// placePhotoUrls(place) is gone\nimport { placePhotoUrls } from '@/lib/googlePlaces';" }, {})).toEqual([]);
  });
  it('a wrapped call elsewhere in the file does not excuse a raw one', () => {
    const both = 'const a = photosForPersistence(placePhotoUrls(p), env); const b = placePhotoUrls(p);';
    expect(findUnguardedPhotoSources({ 'lib/d.ts': both }, {})).toEqual(['lib/d.ts']);
  });
});

describe('registered Mongoose hooks (behavioural: read from the real schemas, not from source text)', () => {
  type HookHost = { schema: { s: { hooks: { _pres: Map<string, Array<{ fn: { name: string } }>> } } } };
  const guardHooks = (model: unknown, operation: string) => ((model as HookHost).schema.s.hooks._pres.get(operation) ?? []).filter((hook) => hook.fn.name.startsWith(GUARD_HOOK_NAME_PREFIX));
  const claimed = [...GUARDED_QUERY_OPERATIONS, ...GUARDED_DOCUMENT_OPERATIONS, ...GUARDED_MODEL_OPERATIONS];

  it.each([
    ['PlaceCache', PlaceCache],
    ['DestinationSearchCache', DestinationSearchCache]
  ])('%s has exactly one guard hook for every claimed write operation', (_name, model) => {
    for (const operation of claimed) expect(guardHooks(model, operation), operation).toHaveLength(1);
  });
});
