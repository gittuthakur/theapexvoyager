/**
 * Safety gates for scripts/googlePlacesRetentionMigration.ts. PURE: no I/O, no environment reads except through the `env` argument, and it never
 * returns or logs a connection string, a credential, a Place ID, a coordinate or any other Google data. Everything the script needs to decide
 * "may I connect here, and may I change anything" lives here so it can be tested on its own.
 *
 * THE MODEL
 *  - A target is LOCAL only when every host in the connection string is a loopback address. Everything else (any other host, any mongodb+srv
 *    address) is REMOTE, and remote means "treat as production": there is no list of production hosts to keep up to date, so the safe default is
 *    that anything that is not provably the developer's own machine is blocked.
 *  - A remote target is blocked outright (even for a read-only dry run) unless --allow-remote-target names the exact "host/database".
 *  - Applying on a remote target ALSO needs a production gate phrase that spells out the host, the database and the snapshot id
 *    (APPLY-TO-PRODUCTION:<host>/<database>:<snapshot id>), so it cannot be satisfied by copying a flag from documentation, and a valid
 *    REHEARSAL record: proof that this exact version of the migration was applied to a restored snapshot on a LOCAL target, passed its own idempotency
 *    check there, and verified that restored data against the expected document counts.
 *  - Applying anywhere needs the database name typed back, a snapshot id, a new manifest path, and the expected document counts of every collection,
 *    which must match what is really there. Restoring a snapshot incompletely, or pointing at the wrong database, fails that check.
 *  - A loopback ADDRESS is not proof of a local DATABASE: an SSH tunnel, a port-forward or a local proxy to a remote server also answers on 127.0.0.1. So for a
 *    loopback target the script asks the server for its own host name (hostInfo, read-only) and compares it with THIS machine's. A server that reports another
 *    name, or one that cannot be asked, is treated as REMOTE: every production gate applies (named target, spelled-out phrase, rehearsal record).
 *    A database in a container or VM on this machine reports a different name; for that, GOOGLE_PLACES_MIGRATION_LOCAL_SERVER_HOSTNAME=<the name it reports>
 *    states, for one run, that you know it is yours. This check can only make the script STRICTER than the loopback rule alone.
 *  - GOOGLE_PLACES_MIGRATION_TREAT_ALL_TARGETS_AS_REMOTE=1 makes even a loopback target count as remote. It can only make the script STRICTER; it exists so the
 *    whole production path can be rehearsed against a disposable database.
 */
import { createHash } from 'node:crypto';

type Env = Record<string, string | undefined>;

export interface MongoTarget {
  /** Host names exactly as written in the connection string, lower-cased, without ports or credentials. */
  readonly hosts: readonly string[];
  readonly database: string;
  readonly srv: boolean;
}

export class UnusableTargetError extends Error {}

// Only a well-formed host name, IPv4 address or bracketed IPv6 address can ever reach a printed label. Anything else is refused WITHOUT being echoed, so a stray
// piece of a user name or password that ends up where a host should be can never be printed.
const HOST_PATTERN = /^(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?)*|\[[0-9a-f:.]+\])$/;
const DATABASE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function parseHost(entry: string): string | null {
  const value = entry.trim().toLowerCase();
  if (value.startsWith('[')) {
    const close = value.indexOf(']');
    if (close < 0) return null;
    const rest = value.slice(close + 1);
    return rest === '' || /^:\d{1,5}$/.test(rest) ? (HOST_PATTERN.test(value.slice(0, close + 1)) ? value.slice(0, close + 1) : null) : null;
  }
  const host = value.replace(/:\d{1,5}$/, '');
  return HOST_PATTERN.test(host) ? host : null;
}

/**
 * Parses a mongodb:// or mongodb+srv:// URI without ever echoing it. Throws UnusableTargetError (with a message that contains no part of the URI) when it cannot.
 *
 * CREDENTIALS NEVER REACH THE RESULT. Everything up to the LAST "@" before the query string is treated as credentials and discarded unread, so a password that
 * (against the URI rules) contains "@", several "@", "/" or ":" cannot leak a fragment into the host list or the label. A password with a "?" or other
 * characters that cut the address short leaves something that is not a host name where the host should be: that is refused, not echoed.
 * Limit: a database name containing "@" would be misread (its tail becomes the host), which can only make a target look REMOTE, never local.
 */
export function parseMongoTarget(uri: string | undefined): MongoTarget {
  if (!uri || !uri.trim()) throw new UnusableTargetError('MONGODB_URI is not set.');
  const scheme = /^(mongodb(?:\+srv)?):\/\//i.exec(uri.trim());
  if (!scheme) throw new UnusableTargetError('MONGODB_URI is not a recognisable mongodb:// or mongodb+srv:// address.');
  const srv = scheme[1].toLowerCase() === 'mongodb+srv';
  const beforeQuery = uri.trim().slice(scheme[0].length).split('?')[0];
  const lastAt = beforeQuery.lastIndexOf('@');
  const hostAndDatabase = lastAt >= 0 ? beforeQuery.slice(lastAt + 1) : beforeQuery;
  const slash = hostAndDatabase.indexOf('/');
  const hostPart = slash < 0 ? hostAndDatabase : hostAndDatabase.slice(0, slash);
  const databasePart = slash < 0 ? '' : hostAndDatabase.slice(slash + 1);

  const hosts: string[] = [];
  for (const entry of hostPart.split(',')) {
    const host = parseHost(entry);
    if (host === null) throw new UnusableTargetError('MONGODB_URI has a host that is not a valid host name or address (it is not shown).');
    hosts.push(host);
  }
  let database: string;
  try {
    database = decodeURIComponent(databasePart).trim();
  } catch {
    throw new UnusableTargetError('MONGODB_URI has a database name that cannot be read (it is not shown).');
  }
  if (!database) throw new UnusableTargetError('MONGODB_URI must name the database explicitly (a missing name would silently mean "test").');
  if (!DATABASE_PATTERN.test(database)) throw new UnusableTargetError('MONGODB_URI has a database name with unusual characters (it is not shown).');
  return { hosts, database, srv };
}

export function isLoopbackHost(host: string): boolean {
  const value = host.toLowerCase();
  return value === 'localhost' || value === '[::1]' || value === '::1' || /^127(?:\.\d{1,3}){3}$/.test(value);
}

export type TargetKind = 'local' | 'remote';

export function classifyTarget(target: MongoTarget, env: Env = {}): TargetKind {
  if (env.GOOGLE_PLACES_MIGRATION_TREAT_ALL_TARGETS_AS_REMOTE === '1') return 'remote';
  if (target.srv) return 'remote';
  return target.hosts.every(isLoopbackHost) ? 'local' : 'remote';
}

/** "host1,host2/database": what an operator must type to name a remote target. Contains no credentials. */
export function targetLabel(target: MongoTarget): string {
  return `${target.hosts.join(',')}/${target.database}`;
}

export function productionGatePhrase(target: MongoTarget, snapshotId: string): string {
  return `APPLY-TO-PRODUCTION:${targetLabel(target)}:${snapshotId.trim()}`;
}

// ---- is the loopback server really THIS machine? --------------------------------------------------------------------------------------------

/** A server's reported name ("host" or "host:port") reduced to a lower-case host, or null when it reported nothing usable. */
export function normalizeServerHostname(reported: unknown): string | null {
  if (typeof reported !== 'string') return null;
  const host = reported.trim().toLowerCase().replace(/:\d{1,5}$/, '');
  return host === '' ? null : host;
}

export type ServerIdentity = { status: 'verified' } | { status: 'mismatch' | 'unverifiable'; explanation: string };

/**
 * Compares the host name the server reports with this machine's. 'verified' only when they are the same, or when the person running the script states the
 * server's reported name explicitly (acknowledged) and it is exactly what the server reports. Never throws; the explanation holds no credential.
 */
export function judgeServerIdentity(input: { reported: unknown; machine: string; acknowledged?: string }): ServerIdentity {
  const reported = normalizeServerHostname(input.reported);
  if (reported === null) {
    return { status: 'unverifiable', explanation: 'The server could not be asked for its own host name (hostInfo failed or answered nothing), so it cannot be shown to be this machine. It is treated as REMOTE.' };
  }
  const machine = normalizeServerHostname(input.machine);
  if (machine !== null && reported === machine) return { status: 'verified' };
  const acknowledged = normalizeServerHostname(input.acknowledged);
  if (acknowledged !== null && acknowledged === reported) return { status: 'verified' };
  return {
    status: 'mismatch',
    explanation: `The address is a loopback address, but the server answering reports its host name as "${reported}", not this machine. That is what an SSH tunnel, a port-forward or a proxy to another server looks like, so it is treated as REMOTE (production). If this is a database you restored yourself in a container or VM on this machine, set GOOGLE_PLACES_MIGRATION_LOCAL_SERVER_HOSTNAME=${reported} for this run; never do that for a database you did not restore.`
  };
}

// ---- expected document counts (verifies a restore, and that the right database is targeted) -----------------------------------------------

export const COUNTED_COLLECTIONS = ['placecaches', 'destinationsearchcaches', 'destinations', 'hotelprovidermappings'] as const;
export type CollectionCounts = Record<(typeof COUNTED_COLLECTIONS)[number], number>;

/** Parses "placecaches:5412,destinationsearchcaches:38,destinations:90,hotelprovidermappings:17": every collection is required, each count a whole number. */
export function parseExpectedCounts(text: string | undefined): { ok: true; counts: CollectionCounts } | { ok: false; reason: string } {
  if (!text || !text.trim()) return { ok: false, reason: '--expect-counts is required (collection:count for every collection).' };
  const found = new Map<string, number>();
  for (const part of text.split(',')) {
    const [name, value] = part.split(':').map((piece) => piece.trim());
    if (!name || value === undefined || !/^\d{1,9}$/.test(value)) return { ok: false, reason: `--expect-counts entry "${name ?? ''}" is not collection:whole-number.` };
    if (!(COUNTED_COLLECTIONS as readonly string[]).includes(name)) return { ok: false, reason: `--expect-counts names an unknown collection "${name}".` };
    if (found.has(name)) return { ok: false, reason: `--expect-counts names ${name} twice.` };
    found.set(name, Number(value));
  }
  const missing = COUNTED_COLLECTIONS.filter((name) => !found.has(name));
  if (missing.length > 0) return { ok: false, reason: `--expect-counts is missing: ${missing.join(', ')}.` };
  return { ok: true, counts: Object.fromEntries(COUNTED_COLLECTIONS.map((name) => [name, found.get(name) as number])) as CollectionCounts };
}

/** Lists every collection whose real count differs from the expected one. A collection that does not exist counts as 0. */
export function verifyExpectedCounts(expected: CollectionCounts, actual: Partial<Record<string, number>>): string[] {
  return COUNTED_COLLECTIONS.filter((name) => (actual[name] ?? 0) !== expected[name]).map((name) => `${name}: expected ${expected[name]}, found ${actual[name] ?? 0}`);
}

// ---- code fingerprint and rehearsal record --------------------------------------------------------------------------------------------------

/** A short fingerprint of the exact migration code (the caller passes the file contents), so a rehearsal proves THIS version and no other. */
export function codeFingerprint(sources: readonly string[]): string {
  const hash = createHash('sha256');
  for (const source of sources) hash.update(source.replace(/\r\n/g, '\n')).update('\u0000');
  return hash.digest('hex').slice(0, 32);
}

export const REHEARSAL_MAX_AGE_DAYS = 14;

export interface RehearsalRecord {
  readonly version: 1;
  readonly createdAt: string;
  readonly targetKind: TargetKind;
  readonly targetLabel: string;
  readonly snapshotId: string;
  readonly restoredFromSnapshotId: string;
  readonly countsVerified: CollectionCounts;
  readonly applied: Record<string, unknown>;
  /** Field changes the SECOND report still planned after applying: must be 0 (idempotency). */
  readonly secondRunFieldChangesPlanned: number;
  readonly codeFingerprint: string;
  readonly ok: boolean;
}

export function validateRehearsalRecord(record: unknown, context: { now: Date; fingerprint: string }): string[] {
  if (!record || typeof record !== 'object') return ['The rehearsal record is not a JSON object.'];
  const value = record as Partial<RehearsalRecord>;
  const problems: string[] = [];
  if (value.version !== 1) problems.push('Unknown rehearsal record version.');
  if (value.ok !== true) problems.push('The rehearsal did not succeed (ok is not true).');
  if (value.targetKind !== 'local') problems.push('The rehearsal was not run on a local target: a rehearsal must restore the snapshot to a disposable, non-production database.');
  if (value.secondRunFieldChangesPlanned !== 0) problems.push('The rehearsal did not prove idempotency (a second report still planned changes).');
  if (!value.restoredFromSnapshotId || !String(value.restoredFromSnapshotId).trim()) problems.push('The rehearsal does not name the snapshot it was restored from.');
  if (value.codeFingerprint !== context.fingerprint) problems.push('The rehearsal was run with a different version of the migration code than the one being run now.');
  const created = typeof value.createdAt === 'string' ? Date.parse(value.createdAt) : NaN;
  if (!Number.isFinite(created)) problems.push('The rehearsal has no valid timestamp.');
  else if (created > context.now.getTime() + 60_000) problems.push('The rehearsal timestamp is in the future.');
  else if (context.now.getTime() - created > REHEARSAL_MAX_AGE_DAYS * 24 * 60 * 60 * 1000) problems.push(`The rehearsal is older than ${REHEARSAL_MAX_AGE_DAYS} days: rehearse again on a fresh snapshot.`);
  const counts = value.countsVerified;
  if (!counts || COUNTED_COLLECTIONS.some((name) => typeof counts[name] !== 'number')) problems.push('The rehearsal did not verify the restored document counts.');
  return problems;
}

// ---- the decision ---------------------------------------------------------------------------------------------------------------------------------

export interface GateInput {
  readonly target: MongoTarget;
  readonly env: Env;
  readonly apply: boolean;
  readonly allowRemoteTarget?: string;
  readonly confirmDatabase?: string;
  readonly snapshotId?: string;
  readonly restoredFromSnapshot?: string;
  readonly manifestPath?: string;
  readonly expectCounts?: string;
  readonly productionGate?: string;
  readonly rehearsalRecord?: unknown;
  readonly rehearsalRecordProvided?: boolean;
  readonly fingerprint: string;
  readonly now: Date;
  /** What the server itself said about who it is (see judgeServerIdentity). Not yet asked = undefined. Anything but "verified" makes a loopback target REMOTE. */
  readonly serverIdentity?: ServerIdentity['status'];
}

export interface GateDecision {
  readonly kind: TargetKind;
  readonly label: string;
  /** Reasons the script must refuse BEFORE it connects. Empty = it may connect (and, if apply was requested, go on to the apply checks). */
  readonly refuseToConnect: readonly string[];
  /** Reasons it must refuse to CHANGE anything (empty only for a dry run, or an apply that satisfies every gate). */
  readonly refuseToApply: readonly string[];
  readonly expectedCounts?: CollectionCounts;
}

export function evaluateGates(input: GateInput): GateDecision {
  const byAddress = classifyTarget(input.target, input.env);
  const kind: TargetKind = byAddress === 'local' && input.serverIdentity !== undefined && input.serverIdentity !== 'verified' ? 'remote' : byAddress;
  const label = targetLabel(input.target);
  const refuseToConnect: string[] = [];
  const refuseToApply: string[] = [];

  if (kind === 'remote' && input.allowRemoteTarget !== label) {
    refuseToConnect.push(`The target (${label}) is not a local database, so it is treated as PRODUCTION and blocked, even for a read-only dry run. Rehearse on a restored snapshot on this machine instead. To go ahead deliberately, pass --allow-remote-target=${label}`);
  }

  let expectedCounts: CollectionCounts | undefined;
  if (input.apply) {
    if (!input.confirmDatabase || input.confirmDatabase !== input.target.database) refuseToApply.push(`--confirm-database must equal the database name ("${input.target.database}").`);
    if (!input.snapshotId || !input.snapshotId.trim()) refuseToApply.push('--snapshot-id is required: take (or restore) a snapshot first and pass its id.');
    if (!input.manifestPath) refuseToApply.push('--manifest=<new file path> is required.');
    const parsed = parseExpectedCounts(input.expectCounts);
    if (parsed.ok) expectedCounts = parsed.counts;
    else refuseToApply.push(parsed.reason);

    if (kind === 'local') {
      if (!input.restoredFromSnapshot || !input.snapshotId || input.restoredFromSnapshot.trim() !== input.snapshotId.trim()) {
        refuseToApply.push('--restored-from-snapshot must equal --snapshot-id: a local apply is a REHEARSAL on a restored copy of that snapshot.');
      }
    } else {
      const phrase = input.snapshotId ? productionGatePhrase(input.target, input.snapshotId) : '';
      if (!phrase || input.productionGate !== phrase) refuseToApply.push(`--production-gate must be exactly: APPLY-TO-PRODUCTION:${label}:<snapshot id>`);
      if (!input.rehearsalRecordProvided) refuseToApply.push('--rehearsal-record=<file> is required: a successful rehearsal on a restored snapshot on a local database.');
      else refuseToApply.push(...validateRehearsalRecord(input.rehearsalRecord, { now: input.now, fingerprint: input.fingerprint }));
    }
  }
  return { kind, label, refuseToConnect, refuseToApply, ...(expectedCounts ? { expectedCounts } : {}) };
}
