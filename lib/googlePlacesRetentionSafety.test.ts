import { describe, expect, it } from 'vitest';
import {
  REHEARSAL_MAX_AGE_DAYS,
  UnusableTargetError,
  classifyTarget,
  codeFingerprint,
  evaluateGates,
  judgeServerIdentity,
  normalizeServerHostname,
  isLoopbackHost,
  parseExpectedCounts,
  parseMongoTarget,
  productionGatePhrase,
  targetLabel,
  validateRehearsalRecord,
  verifyExpectedCounts,
  type CollectionCounts,
  type GateInput
} from './googlePlacesRetentionSafety';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const FP = codeFingerprint(['migration', 'safety']);
const COUNTS: CollectionCounts = { placecaches: 100, destinationsearchcaches: 5, destinations: 20, hotelprovidermappings: 7 };
const COUNTS_TEXT = 'placecaches:100,destinationsearchcaches:5,destinations:20,hotelprovidermappings:7';
const record = (over: Record<string, unknown> = {}) => ({
  version: 1, createdAt: new Date(NOW.getTime() - 24 * 3600 * 1000).toISOString(), targetKind: 'local', targetLabel: '127.0.0.1/restored', snapshotId: 'snap-1', restoredFromSnapshotId: 'snap-1',
  countsVerified: COUNTS, applied: {}, secondRunFieldChangesPlanned: 0, codeFingerprint: FP, ok: true, ...over
});

describe('parseMongoTarget', () => {
  it('reads hosts and database, drops credentials and ports, and never echoes the address', () => {
    const target = parseMongoTarget('mongodb://admin:S3cret!pw@Db1.Example.com:27017,db2.example.com:27018/shop?retryWrites=true&w=majority');
    expect(target).toEqual({ hosts: ['db1.example.com', 'db2.example.com'], database: 'shop', srv: false });
    expect(JSON.stringify(target)).not.toContain('S3cret');
    expect(targetLabel(target)).toBe('db1.example.com,db2.example.com/shop');
  });
  it('recognises mongodb+srv and IPv6 loopback', () => {
    expect(parseMongoTarget('mongodb+srv://u:p@cluster0.abcde.mongodb.net/apex').srv).toBe(true);
    expect(parseMongoTarget('mongodb://[::1]:27017/apex').hosts).toEqual(['[::1]']);
  });
  it.each([undefined, '', '   ', 'http://localhost/apex', 'mongodb://', 'not a uri'])('refuses an unusable address (%j) with a message that contains no part of it', (uri) => {
    expect(() => parseMongoTarget(uri)).toThrow(UnusableTargetError);
    // (the generic message names the URL schemes it accepts, so an input that is only a scheme is skipped)
    if (String(uri).trim().length > 10) {
      try { parseMongoTarget(uri); } catch (error) { expect((error as Error).message).not.toContain(String(uri).trim()); }
    }
  });
  it('refuses an address with no database name (a missing name silently means "test")', () => {
    expect(() => parseMongoTarget('mongodb://127.0.0.1:27017')).toThrow(/database/);
    expect(() => parseMongoTarget('mongodb://127.0.0.1:27017/?retryWrites=true')).toThrow(/database/);
  });
});

describe('classifyTarget: local only when PROVABLY this machine', () => {
  it.each(['localhost', '127.0.0.1', '127.1.2.3', '[::1]', 'LOCALHOST'])('%s is loopback', (host) => expect(isLoopbackHost(host)).toBe(true));
  it.each(['db.example.com', '10.0.0.5', '192.168.1.10', '0.0.0.0', '127.0.0.1.evil.com', 'localhost.evil.com', 'cluster0.mongodb.net'])('%s is not', (host) => expect(isLoopbackHost(host)).toBe(false));
  it('all hosts loopback -> local; one non-loopback host -> remote; srv -> remote', () => {
    expect(classifyTarget(parseMongoTarget('mongodb://127.0.0.1:1/apex'))).toBe('local');
    expect(classifyTarget(parseMongoTarget('mongodb://127.0.0.1:1,db.example.com:1/apex'))).toBe('remote');
    expect(classifyTarget(parseMongoTarget('mongodb+srv://localhost/apex'))).toBe('remote');
  });
  it('GOOGLE_PLACES_MIGRATION_TREAT_ALL_TARGETS_AS_REMOTE=1 makes even loopback remote, and nothing makes a remote target local', () => {
    const local = parseMongoTarget('mongodb://127.0.0.1:1/apex');
    expect(classifyTarget(local, { GOOGLE_PLACES_MIGRATION_TREAT_ALL_TARGETS_AS_REMOTE: '1' })).toBe('remote');
    const remote = parseMongoTarget('mongodb://db.example.com:1/apex');
    for (const value of ['0', '', 'local', 'false']) expect(classifyTarget(remote, { GOOGLE_PLACES_MIGRATION_TREAT_ALL_TARGETS_AS_REMOTE: value })).toBe('remote');
  });
});

describe('expected document counts (they prove the right database and a complete restore)', () => {
  it('parses all four collections', () => {
    expect(parseExpectedCounts(COUNTS_TEXT)).toEqual({ ok: true, counts: COUNTS });
  });
  it.each([
    [undefined, /required/],
    ['', /required/],
    ['placecaches:1', /missing/],
    ['placecaches:x,destinationsearchcaches:1,destinations:1,hotelprovidermappings:1', /not collection:whole-number/],
    ['placecaches:1,placecaches:2,destinationsearchcaches:1,destinations:1,hotelprovidermappings:1', /twice/],
    ['users:1,placecaches:1,destinationsearchcaches:1,destinations:1,hotelprovidermappings:1', /unknown collection/]
  ])('refuses %j', (text, pattern) => {
    const parsed = parseExpectedCounts(text);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toMatch(pattern);
  });
  it('lists every mismatch, and a missing collection counts as 0', () => {
    expect(verifyExpectedCounts(COUNTS, { placecaches: 100, destinationsearchcaches: 5, destinations: 20, hotelprovidermappings: 7 })).toEqual([]);
    expect(verifyExpectedCounts(COUNTS, { placecaches: 99, destinationsearchcaches: 5, destinations: 20 })).toEqual(['placecaches: expected 100, found 99', 'hotelprovidermappings: expected 7, found 0']);
  });
});

describe('rehearsal record', () => {
  const ctx = { now: NOW, fingerprint: FP };
  it('a good record has no problems', () => expect(validateRehearsalRecord(record(), ctx)).toEqual([]));
  it.each([
    ['not an object', 'x', /not a JSON object/],
    ['not ok', record({ ok: false }), /did not succeed/],
    ['remote target (not a rehearsal)', record({ targetKind: 'remote' }), /not run on a local target/],
    ['no idempotency proof', record({ secondRunFieldChangesPlanned: 3 }), /idempotency/],
    ['different code', record({ codeFingerprint: 'other' }), /different version/],
    ['no snapshot named', record({ restoredFromSnapshotId: ' ' }), /snapshot it was restored from/],
    ['too old', record({ createdAt: new Date(NOW.getTime() - (REHEARSAL_MAX_AGE_DAYS + 1) * 24 * 3600 * 1000).toISOString() }), /older than/],
    ['in the future', record({ createdAt: new Date(NOW.getTime() + 3600 * 1000).toISOString() }), /future/],
    ['counts not verified', record({ countsVerified: undefined }), /document counts/],
    ['wrong version', record({ version: 2 }), /version/]
  ])('rejects: %s', (_label, value, pattern) => {
    expect(validateRehearsalRecord(value, ctx).join(' ')).toMatch(pattern);
  });
  it('the fingerprint changes with any change to the code, and ignores line endings', () => {
    expect(codeFingerprint(['a', 'b'])).not.toBe(codeFingerprint(['a', 'c']));
    expect(codeFingerprint(['a\r\nb'])).toBe(codeFingerprint(['a\nb']));
    expect(codeFingerprint(['ab', ''])).not.toBe(codeFingerprint(['a', 'b'])); // boundaries matter
  });
});

describe('evaluateGates', () => {
  const local = parseMongoTarget('mongodb://127.0.0.1:27017/restored');
  const remote = parseMongoTarget('mongodb://prod-db.example.com:27017/apex');
  const base = (over: Partial<GateInput> = {}): GateInput => ({ target: local, env: {}, apply: false, fingerprint: FP, now: NOW, ...over });
  const localApply = (over: Partial<GateInput> = {}): GateInput => base({ apply: true, confirmDatabase: 'restored', snapshotId: 'snap-1', restoredFromSnapshot: 'snap-1', manifestPath: 'm.jsonl', expectCounts: COUNTS_TEXT, ...over });
  const remoteApply = (over: Partial<GateInput> = {}): GateInput =>
    base({ target: remote, apply: true, allowRemoteTarget: targetLabel(remote), confirmDatabase: 'apex', snapshotId: 'snap-9', manifestPath: 'm.jsonl', expectCounts: COUNTS_TEXT,
      productionGate: productionGatePhrase(remote, 'snap-9'), rehearsalRecordProvided: true, rehearsalRecord: record(), ...over });

  it('a local dry run needs nothing', () => {
    const decision = evaluateGates(base());
    expect(decision).toMatchObject({ kind: 'local', refuseToConnect: [], refuseToApply: [] });
  });

  it('a REMOTE target is blocked from even a dry run unless named exactly', () => {
    expect(evaluateGates(base({ target: remote })).refuseToConnect.join(' ')).toMatch(/PRODUCTION/);
    expect(evaluateGates(base({ target: remote, allowRemoteTarget: 'prod-db.example.com' })).refuseToConnect).not.toEqual([]);
    expect(evaluateGates(base({ target: remote, allowRemoteTarget: 'prod-db.example.com/other' })).refuseToConnect).not.toEqual([]);
    expect(evaluateGates(base({ target: remote, allowRemoteTarget: targetLabel(remote) })).refuseToConnect).toEqual([]);
  });

  it('the refusal message names host and database but never a credential', () => {
    const withCredentials = parseMongoTarget('mongodb://admin:S3cret!pw@prod-db.example.com:27017/apex');
    expect(JSON.stringify(evaluateGates(base({ target: withCredentials })))).not.toContain('S3cret');
  });

  it('a complete local rehearsal apply is allowed', () => {
    expect(evaluateGates(localApply()).refuseToApply).toEqual([]);
  });

  it.each([
    ['no confirm-database', { confirmDatabase: undefined }, /confirm-database/],
    ['wrong database', { confirmDatabase: 'apex' }, /confirm-database/],
    ['no snapshot id', { snapshotId: ' ', restoredFromSnapshot: ' ' }, /snapshot-id/],
    ['no manifest', { manifestPath: undefined }, /manifest/],
    ['no expected counts', { expectCounts: undefined }, /expect-counts/],
    ['incomplete counts', { expectCounts: 'placecaches:1' }, /missing/],
    ['not restored from that snapshot', { restoredFromSnapshot: 'other' }, /restored-from-snapshot/],
    ['no restored-from-snapshot', { restoredFromSnapshot: undefined }, /restored-from-snapshot/]
  ])('a local apply is refused: %s', (_label, over, pattern) => {
    expect(evaluateGates(localApply(over as Partial<GateInput>)).refuseToApply.join(' ')).toMatch(pattern);
  });

  it('a complete REMOTE apply (named target, spelled-out gate, valid rehearsal, counts, snapshot, manifest) is allowed', () => {
    const decision = evaluateGates(remoteApply());
    expect(decision.kind).toBe('remote');
    expect(decision.refuseToConnect).toEqual([]);
    expect(decision.refuseToApply).toEqual([]);
  });

  it.each([
    ['no production gate', { productionGate: undefined }, /production-gate/],
    ['a gate for another database', { productionGate: 'APPLY-TO-PRODUCTION:prod-db.example.com/other:snap-9' }, /production-gate/],
    ['a gate for another snapshot', { productionGate: 'APPLY-TO-PRODUCTION:prod-db.example.com/apex:snap-1' }, /production-gate/],
    ['a gate typed in lower case', { productionGate: productionGatePhrase(remote, 'snap-9').toLowerCase() }, /production-gate/],
    ['no rehearsal record', { rehearsalRecordProvided: false, rehearsalRecord: undefined }, /rehearsal-record/],
    ['a failed rehearsal', { rehearsalRecord: record({ ok: false }) }, /did not succeed/],
    ['a rehearsal of other code', { rehearsalRecord: record({ codeFingerprint: 'other' }) }, /different version/],
    ['a rehearsal that was itself remote', { rehearsalRecord: record({ targetKind: 'remote' }) }, /not run on a local target/],
    ['a stale rehearsal', { rehearsalRecord: record({ createdAt: '2026-01-01T00:00:00.000Z' }) }, /older than/],
    ['a wrong database confirmation', { confirmDatabase: 'apex-copy' }, /confirm-database/]
  ])('a remote apply is refused: %s', (_label, over, pattern) => {
    expect(evaluateGates(remoteApply(over as Partial<GateInput>)).refuseToApply.join(' ')).toMatch(pattern);
  });

  it('a remote apply cannot be unlocked by the production flag alone: dropping --allow-remote-target blocks it before any connection', () => {
    expect(evaluateGates(remoteApply({ allowRemoteTarget: undefined })).refuseToConnect).not.toEqual([]);
  });
});

// Credentials must never reach a host list, a label, or any message. The user name and every piece of the password are tokens that must not appear in anything
// returned or thrown, however the password is written (unencoded "@", several "@", "/", ":", "?", or percent-encoded).
describe('parseMongoTarget: credentials never leak', () => {
  const walk = (target: ReturnType<typeof parseMongoTarget>) => JSON.stringify(target) + targetLabel(target) + productionGatePhrase(target, 'snap-1');

  it.each([
    ['an unencoded @ in the password', 'mongodb://admin:p@ssw0rd@db.example.com:27017/apex', ['admin', 'p@ssw0rd', 'ssw0rd']],
    ['several @ in the password', 'mongodb://admin:a@b@c@d@db.example.com/apex', ['admin', 'a@b', 'c@d']],
    ['an @ in the user name and the password', 'mongodb://adm@in:pa@ss@db.example.com/apex', ['adm@in', 'adm', 'pa@ss']],
    ['an unencoded / in the password', 'mongodb://admin:pa/ssw0rd@db.example.com/apex', ['admin', 'pa/ss', 'ssw0rd']],
    ['an unencoded : in the password', 'mongodb://admin:pa:ssw0rd@db.example.com/apex', ['admin', 'pa:ss', 'ssw0rd']],
    ['an encoded password (%40 %2F %3A)', 'mongodb://admin:p%40ss%2Fw%3Ard@db.example.com/apex', ['admin', 'p%40', 'ss%2F', 'w%3A', 'p@ss']],
    ['credentials in a mongodb+srv address', 'mongodb+srv://deploy:p@ssw0rd@cluster0.abcde.mongodb.net/apex', ['deploy', 'p@ssw0rd', 'ssw0rd']],
    ['credentials and a query string', 'mongodb://admin:p@ssw0rd@db1.example.com:27017,db2.example.com/apex?retryWrites=true&w=majority', ['admin', 'ssw0rd', 'retryWrites']],
    ['credentials on a local address', 'mongodb://admin:p@ssw0rd@localhost:27017/apex', ['admin', 'ssw0rd']],
    ['credentials on an IPv6 loopback', 'mongodb://admin:p@ssw0rd@[::1]:27017/apex', ['admin', 'ssw0rd']],
    ['a space in the credentials (discarded unread; the driver would reject it later)', 'mongodb://admin:pass word@db.example.com/apex', ['admin', 'pass word', 'word']]
  ])('%s', (_label, uri, secrets) => {
    const target = parseMongoTarget(uri);
    const everything = walk(target);
    for (const secret of secrets) expect(everything, secret).not.toContain(secret);
    expect(target.database).toBe('apex');
    for (const host of target.hosts) expect(host).toMatch(/^(?:[a-z0-9_.-]+|\[[0-9a-f:.]+\])$/); // a host list only ever holds host names
  });

  it('the hosts and the local/remote verdict are those AFTER the credentials, for every spelling', () => {
    expect(parseMongoTarget('mongodb://admin:p@ssw0rd@db.example.com:27017/apex')).toEqual({ hosts: ['db.example.com'], database: 'apex', srv: false });
    expect(classifyTarget(parseMongoTarget('mongodb://admin:p@ssw0rd@db.example.com:27017/apex'))).toBe('remote');
    expect(classifyTarget(parseMongoTarget('mongodb://admin:a@b@c@d@127.0.0.1:27017/apex'))).toBe('local');
    expect(classifyTarget(parseMongoTarget('mongodb://adm@in:pa@ss@localhost/apex'))).toBe('local');
    expect(classifyTarget(parseMongoTarget('mongodb://admin:p%40ss@localhost/apex'))).toBe('local');
    expect(classifyTarget(parseMongoTarget('mongodb://admin:p@ss@localhost.evil.example.com/apex'))).toBe('remote');
    expect(classifyTarget(parseMongoTarget('mongodb://127.0.0.1:p@ss@evil.example.com/apex'))).toBe('remote'); // "127.0.0.1" here is the user name
    expect(parseMongoTarget('mongodb://localhost:27017/apex').hosts).toEqual(['localhost']);
    expect(parseMongoTarget('mongodb://db.example.com/apex').hosts).toEqual(['db.example.com']);
  });

  it.each([
    ['a "?" in the password', 'mongodb://admin:pa?ssw0rd@db.example.com/apex', ['admin', 'pa', 'ssw0rd']],
    ['a "?" in the password, user only', 'mongodb://secretuser?x@db.example.com/apex', ['secretuser']],
    ['a password where a host should be', 'mongodb://admin:hunter2secret?x@db.example.com/apex', ['admin', 'hunter2secret']],
    ['a "#" in the password with no @', 'mongodb://admin:pass#word/apex', ['admin', 'pass#word']],
    ['no database after the credentials', 'mongodb://admin:p@ssw0rd@db.example.com', ['admin', 'ssw0rd']],
    ['an unusual database name', 'mongodb://admin:p@ssw0rd@db.example.com/ap$ex', ['admin', 'ssw0rd', 'ap$ex']],
    ['a bad percent-encoding in the database name', 'mongodb://admin:p@ssw0rd@db.example.com/ap%ZZ', ['admin', 'ssw0rd', 'ap%ZZ']]
  ])('refuses %s, without echoing any part of the credentials, the address or the database name', (_label, uri, secrets) => {
    let message = '';
    try {
      parseMongoTarget(uri);
    } catch (error) {
      expect(error).toBeInstanceOf(UnusableTargetError);
      message = (error as Error).message;
    }
    expect(message, 'it must be refused').not.toBe('');
    for (const secret of secrets) expect(message, secret).not.toContain(secret);
  });

  it('a host that is not a host name is refused (this is what stops a password fragment ever being printed as a "host")', () => {
    for (const bad of ['mongodb://pa$$word/apex', 'mongodb://host name/apex', 'mongodb://a b,c/apex', 'mongodb://db.example.com,/apex', 'mongodb://,db.example.com/apex', 'mongodb://[::1/apex', 'mongodb://-bad-/apex']) {
      expect(() => parseMongoTarget(bad), bad).toThrow(UnusableTargetError);
    }
  });

  it('the evaluateGates output and its refusal text never contain the credentials either', () => {
    const target = parseMongoTarget('mongodb://deploy-admin:p@ssw0rd@prod-db.example.com:27017/apex?retryWrites=true');
    const decision = evaluateGates({ target, env: {}, apply: true, fingerprint: FP, now: NOW });
    const text = JSON.stringify(decision);
    for (const secret of ['deploy-admin', 'p@ssw0rd', 'ssw0rd', 'retryWrites']) expect(text, secret).not.toContain(secret);
    expect(text).toContain('prod-db.example.com/apex');
  });
});

// A loopback ADDRESS is not proof of a local DATABASE: an SSH tunnel or port-forward to a remote server answers on 127.0.0.1 too. The server is asked who it is.
describe('server identity (the tunnel loophole)', () => {
  it.each([
    ['CS-LAPTOP:27017', 'cs-laptop'],
    ['  CS-Laptop  ', 'cs-laptop'],
    ['db1.internal.example.com:27018', 'db1.internal.example.com'],
    ['host', 'host']
  ])('normalises the reported name %j to %j', (reported, expected) => expect(normalizeServerHostname(reported)).toBe(expected));
  it.each([undefined, null, '', '   ', 42, {}])('treats %j as "reported nothing"', (reported) => expect(normalizeServerHostname(reported)).toBeNull());

  it('verified: the server reports this machine (with or without the port, in any case)', () => {
    for (const reported of ['CS-LAPTOP:27017', 'cs-laptop', 'Cs-Laptop:1']) expect(judgeServerIdentity({ reported, machine: 'CS-Laptop' })).toEqual({ status: 'verified' });
  });

  it('mismatch: a server with another name (a tunnel or port-forward to another machine) is NOT verified, and the explanation says why without any credential', () => {
    const verdict = judgeServerIdentity({ reported: 'prod-db-1.example.com:27017', machine: 'cs-laptop' });
    expect(verdict.status).toBe('mismatch');
    if (verdict.status === 'verified') return;
    expect(verdict.explanation).toContain('tunnel');
    expect(verdict.explanation).toContain('REMOTE');
    expect(verdict.explanation).toContain('GOOGLE_PLACES_MIGRATION_LOCAL_SERVER_HOSTNAME=prod-db-1.example.com');
  });

  it('unverifiable: a server that cannot be asked (or answers nothing) is never "verified"', () => {
    for (const reported of [undefined, null, '', 7]) expect(judgeServerIdentity({ reported, machine: 'cs-laptop' }).status).toBe('unverifiable');
  });

  it('an explicit acknowledgement must equal EXACTLY what the server reports; a different name does not help, and it never turns a mismatch into "verified" by itself', () => {
    expect(judgeServerIdentity({ reported: 'container-9f3a:27017', machine: 'cs-laptop', acknowledged: 'container-9f3a' })).toEqual({ status: 'verified' });
    expect(judgeServerIdentity({ reported: 'container-9f3a:27017', machine: 'cs-laptop', acknowledged: 'container-0000' }).status).toBe('mismatch');
    expect(judgeServerIdentity({ reported: 'container-9f3a:27017', machine: 'cs-laptop', acknowledged: '' }).status).toBe('mismatch');
    expect(judgeServerIdentity({ reported: undefined, machine: 'cs-laptop', acknowledged: 'anything' }).status).toBe('unverifiable'); // nothing to compare it to
  });

  describe('a loopback target whose server is not this machine is REMOTE, so every production gate applies', () => {
    const loopback = parseMongoTarget('mongodb://127.0.0.1:27017/apex');
    const rehearsalStyle = { target: loopback, env: {}, fingerprint: FP, now: NOW, apply: true, confirmDatabase: 'apex', snapshotId: 'snap-1', restoredFromSnapshot: 'snap-1', manifestPath: 'm.jsonl', expectCounts: COUNTS_TEXT };

    it('verified (or not yet asked): exactly the old behaviour', () => {
      expect(evaluateGates({ ...rehearsalStyle }).kind).toBe('local');
      expect(evaluateGates({ ...rehearsalStyle, serverIdentity: 'verified' })).toMatchObject({ kind: 'local', refuseToConnect: [], refuseToApply: [] });
    });

    it.each(['mismatch', 'unverifiable'] as const)('%s: blocked even for a dry run, unless named exactly', (serverIdentity) => {
      const dry = evaluateGates({ target: loopback, env: {}, fingerprint: FP, now: NOW, apply: false, serverIdentity });
      expect(dry.kind).toBe('remote');
      expect(dry.refuseToConnect.join(' ')).toMatch(/PRODUCTION/);
      expect(evaluateGates({ target: loopback, env: {}, fingerprint: FP, now: NOW, apply: false, serverIdentity, allowRemoteTarget: '127.0.0.1/apex' }).refuseToConnect).toEqual([]);
    });

    it.each(['mismatch', 'unverifiable'] as const)('%s: the rehearsal-style flags (database name, snapshot, restored-from, counts, manifest) are NOT enough to apply: it also needs the production phrase and a valid rehearsal record', (serverIdentity) => {
      const decision = evaluateGates({ ...rehearsalStyle, serverIdentity, allowRemoteTarget: '127.0.0.1/apex' });
      expect(decision.kind).toBe('remote');
      const text = decision.refuseToApply.join(' ');
      expect(text).toMatch(/production-gate/);
      expect(text).toMatch(/rehearsal-record/);
    });

    it('with the full production procedure a tunnelled target can be applied: this does not forbid a legitimate production run through a tunnel, it makes it deliberate', () => {
      const decision = evaluateGates({
        ...rehearsalStyle, serverIdentity: 'mismatch', allowRemoteTarget: '127.0.0.1/apex', productionGate: productionGatePhrase(loopback, 'snap-1'), rehearsalRecordProvided: true, rehearsalRecord: record()
      });
      expect(decision.refuseToApply).toEqual([]);
    });

    it('it can only make things stricter: a remote address stays remote whatever the identity says, and the strictness switch still wins', () => {
      const remote = parseMongoTarget('mongodb://prod-db.example.com:27017/apex');
      expect(evaluateGates({ target: remote, env: {}, fingerprint: FP, now: NOW, apply: false, serverIdentity: 'verified' }).kind).toBe('remote');
      expect(evaluateGates({ target: loopback, env: { GOOGLE_PLACES_MIGRATION_TREAT_ALL_TARGETS_AS_REMOTE: '1' }, fingerprint: FP, now: NOW, apply: false, serverIdentity: 'verified' }).kind).toBe('remote');
    });
  });
});
