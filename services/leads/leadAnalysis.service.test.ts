import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ findOneAndUpdate: vi.fn(), updateOne: vi.fn(), find: vi.fn(), exists: vi.fn(), findById: vi.fn(), countDocuments: vi.fn() }));
const b = vi.hoisted(() => ({ reserveLeadAgentRequest: vi.fn(), recordLeadAgentTokens: vi.fn() }));
vi.mock('@/lib/mongodb', () => ({ connectDB: vi.fn() }));
vi.mock('@/models/Lead', () => ({ Lead: m }));
vi.mock('@/lib/leadAgent/budget', () => b);
const svc = await import('./leadAnalysis.service');

const last = <T,>(a: T[]): T => a[a.length - 1];
const ID = 'a'.repeat(24);
const NOW = new Date('2030-05-01T10:00:00Z');
const cfg = { mode: 'on' as const, apiKey: 'sk-test', model: 'm', reasoningEffort: 'none' as const, requestLimit: 50 };
const rulesCfg = { mode: 'rules' as const, model: 'm', reasoningEffort: 'none' as const };
const doc = (over: Record<string, unknown> = {}) => ({ _id: ID, captureKind: 'FORM_SUBMITTED', source: 'website', leadType: 'JOURNEY', name: 'Priya Sharma', phone: '9876543210', email: 'p@example.com', status: 'NEW', journeySlug: 'manali-premium-escape', destination: 'Manali', adults: 2, travelStartDate: new Date('2030-05-10'), travelEndDate: new Date('2030-05-15'), message: 'Priya wants a quiet trip', aiAnalysis: { status: 'PENDING', attempts: 0 }, ...over });
const goodModel = JSON.stringify({ summary: 'Two adults want the Manali premium escape.', intent: 'strong', confidence: 0.8, next_action: 'Call the customer today.', reply_draft: 'Hi [Customer name], thanks for your enquiry. Which dates suit you best?' });
const okFetch = () => vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: goodModel } }], usage: { total_tokens: 100 } }), { status: 200 }));
const allKeys = () => m.updateOne.mock.calls.flatMap(c => Object.values(c[1] as Record<string, Record<string, unknown>>).flatMap(op => Object.keys(op ?? {})));

beforeEach(() => {
  Object.values(m).forEach(f => f.mockReset()); Object.values(b).forEach(f => f.mockReset());
  m.findOneAndUpdate.mockResolvedValue(doc());
  m.updateOne.mockResolvedValue({ modifiedCount: 1 });
  m.exists.mockResolvedValue({ _id: ID });
  m.findById.mockResolvedValue(doc());
  m.countDocuments.mockResolvedValue(0);
  b.reserveLeadAgentRequest.mockResolvedValue({ ok: true, day: '2030-05-01' });
});

describe('initialAiAnalysis / automation eligibility', () => {
  it('creates PENDING for eligible Meta/website forms in rules or AI mode, never WhatsApp clicks or manual entries', () => {
    expect(svc.initialAiAnalysis('FORM_SUBMITTED', NOW, cfg)).toMatchObject({ status: 'PENDING', attempts: 0, trigger: 'auto' });
    expect(svc.initialAiAnalysis('META_LEAD_AD', NOW, cfg)?.status).toBe('PENDING');
    expect(svc.initialAiAnalysis('GOOGLE_LEAD_AD', NOW, rulesCfg)?.status).toBe('PENDING');
    expect(svc.initialAiAnalysis('WHATSAPP_CHAT', NOW, rulesCfg)?.status).toBe('PENDING');
    expect(svc.initialAiAnalysis('FORM_SUBMITTED', NOW, rulesCfg)).toMatchObject({ status: 'PENDING', attempts: 0, trigger: 'auto' });
    expect(svc.initialAiAnalysis('WHATSAPP_CLICK', NOW, cfg)).toBeUndefined();
    expect(svc.initialAiAnalysis('MANUAL', NOW, cfg)).toBeUndefined();
    expect(svc.initialAiAnalysis('FORM_SUBMITTED', NOW, { ...cfg, mode: 'off' })).toBeUndefined();
  });
  it('scheduleAutoAnalysis never throws outside a request scope', () => {
    expect(() => svc.scheduleAutoAnalysis(ID)).not.toThrow();
  });
});

describe('runLeadAnalysis - idempotency and retry', () => {
  it('does nothing at all when the agent is off', async () => {
    expect(await svc.runLeadAnalysis(ID, 'auto', { config: { ...cfg, mode: 'off' }, now: NOW })).toEqual({ outcome: 'disabled' });
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('runs deterministic rules mode without reserving a provider request or making an external call', async () => {
    const fetchImpl = okFetch();
    expect(await svc.runLeadAnalysis(ID, 'auto', { config: rulesCfg, fetchImpl, now: NOW })).toEqual({ outcome: 'completed' });
    expect(b.reserveLeadAgentRequest).not.toHaveBeenCalled();
    expect(b.recordLeadAgentTokens).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    const [, update] = last(m.updateOne.mock.calls);
    expect(update.$set['aiAnalysis.status']).toBe('COMPLETED');
    expect(update.$set['aiAnalysis.result']).toMatchObject({ usedFallbackText: true, qualification: 'HOT' });
  });
  it('skips (no budget spent, no provider call) when the claim finds nothing due - e.g. COMPLETED, running elsewhere or a duplicate trigger', async () => {
    m.findOneAndUpdate.mockResolvedValue(null);
    const fetchImpl = okFetch();
    expect(await svc.runLeadAnalysis(ID, 'auto', { config: cfg, fetchImpl, now: NOW })).toEqual({ outcome: 'skipped' });
    expect(b.reserveLeadAgentRequest).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('the automatic claim is one atomic conditional update: due states only, never SPAM, lease + attempt counter', async () => {
    await svc.runLeadAnalysis(ID, 'auto', { config: cfg, fetchImpl: okFetch(), now: NOW });
    const [filter, update] = m.findOneAndUpdate.mock.calls[0];
    expect(filter).toMatchObject({ _id: ID, status: { $ne: 'SPAM' } });
    expect(JSON.stringify(filter.$or)).toContain('PENDING');
    expect(JSON.stringify(filter.$or)).toContain('FAILED');
    expect(JSON.stringify(filter.$or)).not.toContain('COMPLETED');
    expect(update.$set['aiAnalysis.status']).toBe('PROCESSING');
    expect(update.$set['aiAnalysis.lockToken']).toMatch(/^[a-f0-9]{32}$/);
    expect(update.$inc).toEqual({ 'aiAnalysis.attempts': 1 });
  });
  it('completes: writes only aiAnalysis.* (never status/priority/amounts/booking reference), guarded by the claim token', async () => {
    const out = await svc.runLeadAnalysis(ID, 'auto', { config: cfg, fetchImpl: okFetch(), now: NOW });
    expect(out).toEqual({ outcome: 'completed' });
    const keys = [...allKeys(), ...Object.keys(m.findOneAndUpdate.mock.calls[0][1].$set)];
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every(k => k.startsWith('aiAnalysis.'))).toBe(true);
    const [filter, update] = last(m.updateOne.mock.calls);
    expect(filter['aiAnalysis.lockToken']).toBe(m.findOneAndUpdate.mock.calls[0][1].$set['aiAnalysis.lockToken']);
    expect(update.$set['aiAnalysis.status']).toBe('COMPLETED');
    expect(update.$set['aiAnalysis.result']).toMatchObject({ qualification: expect.any(String), version: 2 });
    expect(b.recordLeadAgentTokens).toHaveBeenCalledWith(100, NOW);
    expect(m.findOneAndUpdate.mock.calls[0][2]).toMatchObject({ timestamps: false });
  });
  it('a stale worker whose lease was taken over cannot overwrite the newer result', async () => {
    m.updateOne.mockResolvedValue({ modifiedCount: 0 });
    expect(await svc.runLeadAnalysis(ID, 'auto', { config: cfg, fetchImpl: okFetch(), now: NOW })).toEqual({ outcome: 'skipped' });
  });
  it('provider failures fall back to deterministic analysis and complete the lead instead of retrying a 429/5xx', async () => {
    const out = await svc.runLeadAnalysis(ID, 'auto', { config: cfg, fetchImpl: vi.fn(async () => new Response('x', { status: 503 })), now: NOW });
    expect(out).toEqual({ outcome: 'completed' });
    const [, update] = last(m.updateOne.mock.calls);
    expect(update.$set['aiAnalysis.status']).toBe('COMPLETED');
    expect(update.$set['aiAnalysis.result']).toMatchObject({ usedFallbackText: true });
    expect(update.$unset).toMatchObject({ 'aiAnalysis.lockToken': 1 });
  });
  it('a model answer that fails validation still completes with rule-based wording (the score is the server\'s)', async () => {
    const bad = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: 'Costs ₹9,999', intent: 'strong', confidence: 1, next_action: 'x', reply_draft: 'y' }) } }] }), { status: 200 }));
    expect(await svc.runLeadAnalysis(ID, 'auto', { config: cfg, fetchImpl: bad, now: NOW })).toEqual({ outcome: 'completed' });
    expect(last(m.updateOne.mock.calls)[1].$set['aiAnalysis.result']).toMatchObject({ usedFallbackText: true });
  });
  it('daily provider budget exhausted: local analysis still completes without another API call', async () => {
    b.reserveLeadAgentRequest.mockResolvedValue({ ok: false, reason: 'exhausted' });
    const fetchImpl = okFetch();
    expect(await svc.runLeadAnalysis(ID, 'auto', { config: cfg, fetchImpl, now: NOW })).toEqual({ outcome: 'completed' });
    expect(fetchImpl).not.toHaveBeenCalled();
    const [, update] = last(m.updateOne.mock.calls);
    expect(update.$set['aiAnalysis.status']).toBe('COMPLETED');
    expect(update.$set['aiAnalysis.result']).toMatchObject({ usedFallbackText: true });
  });
  it('the payload given to the provider carries no customer identity', async () => {
    const fetchImpl = okFetch();
    await svc.runLeadAnalysis(ID, 'auto', { config: cfg, fetchImpl, now: NOW });
    const body = String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body);
    for (const bad of ['Priya', 'Sharma', '9876543210', 'p@example.com']) expect(body).not.toContain(bad);
  });
});

describe('manual analysis (OWNER action)', () => {
  it('claims even a COMPLETED lead (re-analyse) but never one that is actively running, resets attempts and writes an audit event', async () => {
    const out = await svc.requestManualAnalysis(ID, 'owner@example.com', { config: cfg, fetchImpl: okFetch(), now: NOW });
    expect(out.ok).toBe(true);
    const [filter, update] = m.findOneAndUpdate.mock.calls[0];
    expect(JSON.stringify(filter)).toContain('$nor');
    expect(JSON.stringify(filter)).not.toContain('COMPLETED');
    expect(update.$set['aiAnalysis.attempts']).toBe(1);
    expect(update.$push.events.$each[0]).toMatchObject({ type: 'AI_ANALYSIS', actor: 'owner@example.com' });
  });
  it.each([
    ['disabled', () => undefined, { mode: 'off' as const }, 503],
    ['unknown lead', () => m.exists.mockResolvedValue(null), {}, 404],
    ['already running', () => m.findOneAndUpdate.mockResolvedValue(null), {}, 409],

  ])('%s -> explicit error status', async (_n, arrange, cfgOver, status) => {
    arrange();
    const out = await svc.requestManualAnalysis(ID, 'o@example.com', { config: { ...cfg, ...cfgOver }, fetchImpl: okFetch(), now: NOW });
    expect(out).toMatchObject({ ok: false, status });
  });
  it('provider failure still returns a completed deterministic analysis without exposing upstream details', async () => {
    const out = await svc.requestManualAnalysis(ID, 'o@example.com', { config: cfg, fetchImpl: vi.fn(async () => new Response('SECRET upstream body', { status: 500 })), now: NOW });
    expect(out.ok).toBe(true);
    expect(JSON.stringify(out)).not.toContain('SECRET');
    expect(last(m.updateOne.mock.calls)[1].$set['aiAnalysis.result']).toMatchObject({ usedFallbackText: true });
  });
  it('manual analysis also works in rules mode with no provider key or quota', async () => {
    const out = await svc.requestManualAnalysis(ID, 'o@example.com', { config: rulesCfg, fetchImpl: okFetch(), now: NOW });
    expect(out.ok).toBe(true);
    expect(b.reserveLeadAgentRequest).not.toHaveBeenCalled();
  });
  it('rejects a malformed id before any database access', async () => {
    expect(await svc.requestManualAnalysis('../etc', 'o@example.com', { config: cfg })).toMatchObject({ ok: false, status: 404 });
    expect(m.exists).not.toHaveBeenCalled();
  });
});

describe('historical backlog', () => {
  it('backfills only old website/Meta form leads in zero-cost rules mode', async () => {
    const chain = { sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([{ _id: 'a'.repeat(24) }, { _id: 'b'.repeat(24) }]) };
    m.find.mockReturnValue(chain);
    m.countDocuments.mockResolvedValue(0);
    const out = await svc.backfillUnanalysedLeadAnalyses({ config: rulesCfg, now: NOW });
    expect(m.find.mock.calls[0][0]).toMatchObject({ status: { $ne: 'SPAM' }, captureKind: { $in: ['FORM_SUBMITTED', 'META_LEAD_AD', 'GOOGLE_LEAD_AD'] }, 'aiAnalysis.status': { $exists: false } });
    expect(chain.limit).toHaveBeenCalledWith(25);
    expect(out).toEqual({ enabled: true, processed: 2, completed: 2, skipped: 0, remaining: 0 });
    expect(b.reserveLeadAgentRequest).not.toHaveBeenCalled();
  });
  it('refuses historical backfill unless explicit zero-cost rules mode is enabled', async () => {
    expect(await svc.backfillUnanalysedLeadAnalyses({ config: cfg })).toMatchObject({ enabled: false, processed: 0 });
    expect(m.find).not.toHaveBeenCalled();
  });
});

describe('sweep', () => {
  it('continues processing due leads with deterministic fallback after the optional provider budget is exhausted', async () => {
    const chain = { sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([{ _id: 'a'.repeat(24) }, { _id: 'b'.repeat(24) }, { _id: 'c'.repeat(24) }]) };
    m.find.mockReturnValue(chain);
    b.reserveLeadAgentRequest.mockResolvedValueOnce({ ok: true, day: 'd' }).mockResolvedValue({ ok: false, reason: 'exhausted' });
    const fetchImpl = okFetch();
    const out = await svc.sweepLeadAnalyses({ config: cfg, fetchImpl, now: NOW, limit: 99 });
    expect(chain.limit).toHaveBeenCalledWith(svc.SWEEP_MAX_BATCH);
    expect(m.find.mock.calls[0][0]).toMatchObject({ status: { $ne: 'SPAM' } });
    expect(out).toMatchObject({ processed: 3, completed: 3 });
    expect(out.stoppedBy).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('defaults to a 25-lead batch for the daily rules-mode recovery sweep', async () => {
    const chain = { sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]) };
    m.find.mockReturnValue(chain);
    await svc.sweepLeadAnalyses({ config: rulesCfg, now: NOW });
    expect(chain.limit).toHaveBeenCalledWith(25);
    expect(svc.SWEEP_DEFAULT_BATCH).toBe(25);
    expect(svc.SWEEP_MAX_BATCH).toBe(25);
  });
  it('uses the smaller local-only safety estimate to process the full rules batch in one cron invocation', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ _id: String(i + 1).padStart(24, 'a') }));
    const chain = { sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue(rows) };
    m.find.mockReturnValue(chain);
    let tick = 0;
    const out = await svc.sweepLeadAnalyses({ config: rulesCfg, now: NOW, clock: () => (tick += 100) });
    expect(out).toMatchObject({ processed: 25, completed: 25 });
    expect(out.stoppedBy).toBeUndefined();
    expect(chain.limit).toHaveBeenCalledWith(25);
    expect(m.updateOne).toHaveBeenCalledTimes(25);
  });
  it('processes leads strictly one at a time (a slow provider never overlaps another call)', async () => {
    const chain = { sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([{ _id: 'a'.repeat(24) }, { _id: 'b'.repeat(24) }, { _id: 'c'.repeat(24) }]) };
    m.find.mockReturnValue(chain);
    let inFlight = 0; let maxInFlight = 0;
    const slow = vi.fn(async () => { inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight); await new Promise(r => setTimeout(r, 5)); inFlight -= 1; return new Response(JSON.stringify({ choices: [{ message: { content: goodModel } }] }), { status: 200 }); });
    const out = await svc.sweepLeadAnalyses({ config: cfg, fetchImpl: slow, now: NOW });
    expect(out.processed).toBe(3);
    expect(maxInFlight).toBe(1);
  });
  it('never starts a lead that could outlive the function: stops with "time" once the remaining budget is below the per-lead worst case', async () => {
    const chain = { sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([{ _id: 'a'.repeat(24) }, { _id: 'b'.repeat(24) }, { _id: 'c'.repeat(24) }]) };
    m.find.mockReturnValue(chain);
    // The fake clock jumps 25s after each lead: lead 1 starts at 0s, lead 2 would start at 25s (25 + 20 <= 60: ok), lead 3 at 50s (50 + 20 > 60: refused).
    let t = 0;
    const fetchImpl = vi.fn(async () => { t += 25_000; return new Response(JSON.stringify({ choices: [{ message: { content: goodModel } }] }), { status: 200 }); });
    const out = await svc.sweepLeadAnalyses({ config: cfg, fetchImpl, now: NOW, clock: () => t });
    expect(out).toMatchObject({ processed: 2, completed: 2, stoppedBy: 'time' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it('is a no-op when disabled', async () => {
    expect(await svc.sweepLeadAnalyses({ config: { ...cfg, mode: 'off' } })).toMatchObject({ processed: 0, stoppedBy: 'disabled' });
    expect(m.find).not.toHaveBeenCalled();
  });
});
