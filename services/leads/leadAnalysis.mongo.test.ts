import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';

/**
 * REAL-MongoDB integration suite for the Apex AI Lead Agent state machine. Skipped unless LEADAGENT_MONGO_TEST_URI is set.
 * Safety gate: loopback host AND a database named `apex_leadagent_test_*`; the disposable database is dropped at the end.
 * The provider is always a fake fetch - no network, no key, no cost.
 */
const uri = process.env.LEADAGENT_MONGO_TEST_URI;
const safe = (() => { try { const u = new URL(uri ?? ''); return ['127.0.0.1', 'localhost'].includes(u.hostname) && u.pathname.startsWith('/apex_leadagent_test_'); } catch { return false; } })();
if (uri && !safe) throw new Error('LEADAGENT_MONGO_TEST_URI must be a loopback URI with a database named apex_leadagent_test_*');

vi.mock('@/lib/mongodb', () => ({ connectDB: async () => undefined }));
const d = uri && safe ? describe : describe.skip;
const NOW = new Date('2030-05-01T10:00:00Z');
const cfg = { mode: 'on' as const, apiKey: 'sk-test', model: 'm', reasoningEffort: 'none' as const, requestLimit: 100 };
const goodModel = JSON.stringify({ summary: 'Two adults want the Manali premium escape.', intent: 'strong', confidence: 0.8, next_action: 'Call the customer today.', reply_draft: 'Hi [Customer name], thanks for your enquiry. Which dates suit you best?' });
const okFetch = () => vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: goodModel } }], usage: { total_tokens: 90 } }), { status: 200 }));
const badFetch = () => vi.fn(async () => new Response('x', { status: 503 }));

d('Apex AI Lead Agent against a real MongoDB', () => {
  let S: typeof import('./leadAnalysis.service'); let Lead: any; let Usage: any;
  const mk = async (over: Record<string, unknown> = {}) => Lead.create({ name: 'Priya Sharma', phone: '9876543210', phoneNormalized: '9876543210', captureKind: 'FORM_SUBMITTED', leadType: 'JOURNEY', source: 'website', journeySlug: 'manali-premium-escape', destination: 'Manali', adults: 2, travelStartDate: new Date('2030-05-10'), travelEndDate: new Date('2030-05-15'), message: 'Priya wants a quiet family trip', aiAnalysis: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date(NOW.getTime() - 1000), trigger: 'auto' }, events: [], ...over });
  const fresh = async (id: unknown) => Lead.findById(id).lean();

  beforeAll(async () => {
    await mongoose.connect(uri!);
    S = await import('./leadAnalysis.service');
    Lead = (await import('@/models/Lead')).Lead; Usage = (await import('@/models/LeadAgentUsage')).LeadAgentUsage;
    await Promise.all([Lead.init(), Usage.init()]);
  });
  beforeEach(async () => { await Lead.deleteMany({}); await Usage.deleteMany({}); });
  afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  it('creates the sweep index and the unique daily-usage index', async () => {
    const idx = await Lead.collection.indexes();
    expect(idx.some((i: any) => JSON.stringify(i.key) === '{"aiAnalysis.status":1,"aiAnalysis.nextAttemptAt":1}')).toBe(true);
    expect((await Usage.collection.indexes()).find((i: any) => JSON.stringify(i.key) === '{"day":1}')?.unique).toBe(true);
  });

  it('concurrent triggers analyse a lead exactly once (atomic claim), and the lead itself is untouched', async () => {
    const lead = await mk({ status: 'QUALIFIED', priority: 'HIGH', quotedAmount: 12000, bookingReference: 'TAP-1' });
    const before = await fresh(lead._id);
    const fetchImpl = okFetch();
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => S.runLeadAnalysis(String(lead._id), 'auto', { config: cfg, fetchImpl, now: NOW })));
    expect(outcomes.filter(o => o.outcome === 'completed')).toHaveLength(1);
    expect(outcomes.filter(o => o.outcome === 'skipped')).toHaveLength(5);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const after = await fresh(lead._id);
    expect(after.aiAnalysis).toMatchObject({ status: 'COMPLETED', attempts: 1, result: { version: 1 } });
    expect(after.aiAnalysis.lockToken).toBeUndefined();
    for (const k of ['status', 'priority', 'quotedAmount', 'finalAmount', 'bookingReference', 'name', 'phone', 'nextFollowUpAt', 'updatedAt', 'events']) expect(after[k]).toEqual(before[k]);
    expect((await Usage.findOne({})).requests).toBe(1);
  });

  it('a COMPLETED lead is never re-analysed automatically', async () => {
    const lead = await mk();
    const fetchImpl = okFetch();
    await S.runLeadAnalysis(String(lead._id), 'auto', { config: cfg, fetchImpl, now: NOW });
    expect((await S.runLeadAnalysis(String(lead._id), 'auto', { config: cfg, fetchImpl, now: NOW })).outcome).toBe('skipped');
    expect((await S.sweepLeadAnalyses({ config: cfg, fetchImpl, now: NOW })).processed).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retry handling: backoff holds the lead back, then it is retried, then completes; terminal after the retry cap until a manual re-analyse', async () => {
    const lead = await mk(); const id = String(lead._id);
    expect((await S.runLeadAnalysis(id, 'auto', { config: cfg, fetchImpl: badFetch(), now: NOW })).outcome).toBe('failed');
    let doc = await fresh(id);
    expect(doc.aiAnalysis).toMatchObject({ status: 'FAILED', attempts: 1, errorCode: 'PROVIDER_HTTP' });
    expect(doc.aiAnalysis.lockToken).toBeUndefined();
    expect((await S.runLeadAnalysis(id, 'auto', { config: cfg, fetchImpl: okFetch(), now: NOW })).outcome).toBe('skipped'); // still backing off
    const t2 = new Date(NOW.getTime() + 6 * 60_000);
    expect((await S.runLeadAnalysis(id, 'auto', { config: cfg, fetchImpl: badFetch(), now: t2 })).outcome).toBe('failed');
    const t3 = new Date(t2.getTime() + 31 * 60_000);
    expect((await S.runLeadAnalysis(id, 'auto', { config: cfg, fetchImpl: badFetch(), now: t3 })).outcome).toBe('failed');
    doc = await fresh(id);
    expect(doc.aiAnalysis.attempts).toBe(3);
    const t4 = new Date(t3.getTime() + 3 * 3_600_000);
    const fetchImpl = okFetch();
    expect((await S.sweepLeadAnalyses({ config: cfg, fetchImpl, now: t4 })).processed).toBe(0); // retry cap reached: no more automatic attempts
    expect(fetchImpl).not.toHaveBeenCalled();
    const manual = await S.requestManualAnalysis(id, 'owner@example.com', { config: cfg, fetchImpl, now: t4 });
    expect(manual.ok).toBe(true);
    expect((await fresh(id)).aiAnalysis).toMatchObject({ status: 'COMPLETED', attempts: 1 });
  });

  it('a crashed worker is recovered once its lease expires, but a live lease is respected', async () => {
    const live = await mk({ aiAnalysis: { status: 'PROCESSING', attempts: 1, lockToken: 'x', lockedUntil: new Date(NOW.getTime() + 60_000), nextAttemptAt: NOW } });
    const dead = await mk({ aiAnalysis: { status: 'PROCESSING', attempts: 1, lockToken: 'y', lockedUntil: new Date(NOW.getTime() - 60_000), nextAttemptAt: NOW } });
    const fetchImpl = okFetch();
    const out = await S.sweepLeadAnalyses({ config: cfg, fetchImpl, now: NOW });
    expect(out).toMatchObject({ processed: 1, completed: 1 });
    expect((await fresh(dead._id)).aiAnalysis.status).toBe('COMPLETED');
    expect((await fresh(live._id)).aiAnalysis.status).toBe('PROCESSING');
  });

  it('a worker that lost its lease cannot overwrite the newer state', async () => {
    const lead = await mk(); const id = String(lead._id);
    const takeover = vi.fn(async () => {
      await Lead.updateOne({ _id: id }, { $set: { 'aiAnalysis.lockToken': 'someone-else' } }, { timestamps: false });
      return new Response(JSON.stringify({ choices: [{ message: { content: goodModel } }] }), { status: 200 });
    });
    expect((await S.runLeadAnalysis(id, 'auto', { config: cfg, fetchImpl: takeover, now: NOW })).outcome).toBe('skipped');
    const doc = await fresh(id);
    expect(doc.aiAnalysis.status).toBe('PROCESSING');
    expect(doc.aiAnalysis.result).toBeUndefined();
  });

  it('daily usage limit is enforced atomically across concurrent analyses; refused leads stay PENDING for the next day', async () => {
    const limited = { ...cfg, requestLimit: 2 };
    const leads = await Promise.all(Array.from({ length: 5 }, () => mk()));
    const fetchImpl = okFetch();
    const outcomes = await Promise.all(leads.map(l => S.runLeadAnalysis(String(l._id), 'auto', { config: limited, fetchImpl, now: NOW })));
    expect(outcomes.filter(o => o.outcome === 'completed')).toHaveLength(2);
    expect(outcomes.filter(o => o.outcome === 'budget')).toHaveLength(3);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect((await Usage.findOne({ day: '2030-05-01' })).requests).toBe(2);
    const refused = (await Promise.all(leads.map(l => fresh(l._id)))).filter(l => l.aiAnalysis.status === 'PENDING');
    expect(refused).toHaveLength(3);
    for (const l of refused) { expect(l.aiAnalysis.attempts).toBe(0); expect(l.aiAnalysis.lockToken).toBeUndefined(); expect(new Date(l.aiAnalysis.nextAttemptAt).toISOString()).toBe('2030-05-02T00:05:00.000Z'); }
    const next = new Date('2030-05-02T01:00:00Z');
    expect((await S.sweepLeadAnalyses({ config: limited, fetchImpl, now: next, limit: 5 })).completed).toBe(2); // new UTC day, fresh counter, again capped at 2
  });

  it('never analyses SPAM automatically, but the OWNER may', async () => {
    const lead = await mk({ status: 'SPAM' });
    const fetchImpl = okFetch();
    expect((await S.runLeadAnalysis(String(lead._id), 'auto', { config: cfg, fetchImpl, now: NOW })).outcome).toBe('skipped');
    expect((await S.requestManualAnalysis(String(lead._id), 'owner@example.com', { config: cfg, fetchImpl, now: NOW })).ok).toBe(true);
  });

  it('manual analysis of a WON lead changes no status, amount or booking data, and leaves an audit event', async () => {
    const lead = await mk({ status: 'WON', finalAmount: 55000, quotedAmount: 50000, bookingReference: 'TAP-9', aiAnalysis: undefined });
    const before = await fresh(lead._id);
    const res = await S.requestManualAnalysis(String(lead._id), 'owner@example.com', { config: cfg, fetchImpl: okFetch(), now: NOW });
    expect(res.ok).toBe(true);
    const after = await fresh(lead._id);
    for (const k of ['status', 'finalAmount', 'quotedAmount', 'bookingReference', 'priority', 'name', 'phone', 'email', 'legacyRef']) expect(after[k]).toEqual(before[k]);
    expect(after.aiAnalysis.status).toBe('COMPLETED');
    expect(after.events.at(-1)).toMatchObject({ type: 'AI_ANALYSIS', actor: 'owner@example.com' });
  });

  it('manual re-analysis refuses while another analysis is genuinely running', async () => {
    const lead = await mk({ aiAnalysis: { status: 'PROCESSING', attempts: 1, lockToken: 'x', lockedUntil: new Date(NOW.getTime() + 60_000) } });
    expect(await S.requestManualAnalysis(String(lead._id), 'o@example.com', { config: cfg, fetchImpl: okFetch(), now: NOW })).toMatchObject({ ok: false, status: 409 });
  });

  it('historical imports (skipAiAnalysis) are never queued, even with the agent ON, while normal leads are - and the sweep finds only the normal one', async () => {
    const LeadSvc = await import('./lead.service');
    Object.assign(process.env, { LEAD_AGENT_MODE: 'on', OPENAI_API_KEY: 'sk-test', LEAD_AGENT_DAILY_REQUEST_LIMIT: '10' });
    try {
      const hist = await LeadSvc.captureLead({ name: 'Old Backfill', phone: '9000033333', leadType: 'GENERAL', legacyRef: { model: 'Inquiry', id: 'old-1' } }, 'backfill', { skipDuplicateCheck: true, skipAiAnalysis: true });
      const histMeta = await LeadSvc.captureLead({ name: 'Old Meta', email: 'old@example.com', leadType: 'GENERAL', captureKind: 'META_LEAD_AD', legacyRef: { model: 'MetaLeadAd', id: 'old-m1' } }, 'meta-import', { allowMeta: true, skipDuplicateCheck: true, skipAiAnalysis: true });
      const fresh1 = await LeadSvc.captureLead({ name: 'New Person', phone: '9000044444', leadType: 'GENERAL' });
      expect(hist.ok && (await fresh(hist.value.lead._id)).aiAnalysis).toBeUndefined();
      expect(histMeta.ok && (await fresh(histMeta.value.lead._id)).aiAnalysis).toBeUndefined();
      expect(fresh1.ok && (await fresh(fresh1.value.lead._id)).aiAnalysis).toMatchObject({ status: 'PENDING' });
      const fetchImpl = okFetch();
      const out = await S.sweepLeadAnalyses({ config: cfg, fetchImpl, now: new Date(Date.now() + 60_000) });
      expect(out.processed).toBe(1);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally { for (const k of ['LEAD_AGENT_MODE', 'OPENAI_API_KEY', 'LEAD_AGENT_DAILY_REQUEST_LIMIT']) delete process.env[k]; }
  });

  it('the capture path writes PENDING atomically with a new lead only when the agent is enabled', async () => {
    const LeadSvc = await import('./lead.service');
    const r1 = await LeadSvc.captureLead({ name: 'Off Person', phone: '9000011111', leadType: 'GENERAL' });
    expect(r1.ok && (await fresh(r1.value.lead._id)).aiAnalysis).toBeUndefined();
    Object.assign(process.env, { LEAD_AGENT_MODE: 'on', OPENAI_API_KEY: 'sk-test', LEAD_AGENT_DAILY_REQUEST_LIMIT: '10' });
    try {
      const r2 = await LeadSvc.captureLead({ name: 'On Person', phone: '9000022222', leadType: 'GENERAL' });
      expect(r2.ok && (await fresh(r2.value.lead._id)).aiAnalysis).toMatchObject({ status: 'PENDING', attempts: 0 });
    } finally { for (const k of ['LEAD_AGENT_MODE', 'OPENAI_API_KEY', 'LEAD_AGENT_DAILY_REQUEST_LIMIT']) delete process.env[k]; }
  });
});
