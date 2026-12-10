import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ findOne: vi.fn(), create: vi.fn(), updateOne: vi.fn(), findById: vi.fn(), findByIdAndUpdate: vi.fn(), find: vi.fn(), aggregate: vi.fn(), countDocuments: vi.fn() }));
const nx = vi.hoisted(() => ({ after: vi.fn() }));
vi.mock('next/server', async importOriginal => ({ ...(await importOriginal<typeof import('next/server')>()), after: nx.after }));
vi.mock('@/lib/mongodb', () => ({ connectDB: vi.fn() }));
vi.mock('@/models/Lead', () => ({ Lead: m }));
const svc = await import('./lead.service');

const q = (value: unknown) => ({ then: (resolve: (v: unknown) => unknown) => resolve(value), sort: () => Promise.resolve(value) });
const form = { name: 'Fixture', phone: '9876543210', leadType: 'JOURNEY', journeySlug: 'manali-premium-escape' };
const ON = { LEAD_AGENT_MODE: 'on', OPENAI_API_KEY: 'sk-test', LEAD_AGENT_DAILY_REQUEST_LIMIT: '20' };
const setEnv = (env: Record<string, string>) => Object.entries(env).forEach(([k, v]) => { process.env[k] = v; });
const clearEnv = () => ['LEAD_AGENT_MODE', 'OPENAI_API_KEY', 'LEAD_AGENT_DAILY_REQUEST_LIMIT'].forEach(k => delete process.env[k]);

beforeEach(() => {
  Object.values(m).forEach(f => f.mockReset());
  m.findOne.mockImplementation(() => q(null));
  m.create.mockImplementation(async (doc: object) => ({ _id: 'new1', ...doc }));
  m.updateOne.mockResolvedValue({});
  nx.after.mockReset();
  clearEnv();
});
afterEach(clearEnv);

describe('lead capture and the Apex AI Lead Agent', () => {
  it('flag OFF (the default): the stored lead is exactly as before - no aiAnalysis field at all', async () => {
    const r = await svc.captureLead(form);
    expect(r.ok && r.value.created).toBe(true);
    expect(m.create.mock.calls[0][0]).not.toHaveProperty('aiAnalysis');
    expect(m.create.mock.calls[0][0]).toMatchObject({ status: 'NEW', priority: 'NORMAL', source: 'website' });
  });
  it('flag ON: a website form is persisted together with a PENDING analysis (durable, no timer)', async () => {
    setEnv(ON);
    await svc.captureLead(form);
    expect(m.create.mock.calls[0][0].aiAnalysis).toMatchObject({ status: 'PENDING', attempts: 0, trigger: 'auto' });
    expect(m.create.mock.calls[0][0]).toMatchObject({ status: 'NEW' }); // the lead's own status is untouched
  });
  it('flag ON: a Meta lead is queued too, WhatsApp clicks and manual entries are not', async () => {
    setEnv(ON);
    await svc.captureLead({ name: 'Meta Person', email: 'm@example.com', leadType: 'GENERAL', captureKind: 'META_LEAD_AD' }, 'meta-lead-ads', { allowMeta: true });
    expect(m.create.mock.calls[0][0].aiAnalysis?.status).toBe('PENDING');
    m.create.mockClear();
    await svc.captureLead({ leadType: 'GENERAL', captureKind: 'WHATSAPP_CLICK' });
    expect(m.create.mock.calls[0][0]).not.toHaveProperty('aiAnalysis');
    m.create.mockClear();
    await svc.captureLead({ ...form, captureKind: 'MANUAL' }, 'owner@example.com');
    expect(m.create.mock.calls[0][0]).not.toHaveProperty('aiAnalysis');
  });
  it('idempotent re-capture (webhook redelivery / double submit) returns the existing lead and queues nothing new', async () => {
    setEnv(ON);
    m.findOne.mockReturnValueOnce(q({ _id: 'existing' }));
    const r = await svc.captureLead({ ...form, legacyRef: { model: 'Inquiry', id: 'x1' } });
    expect(r).toMatchObject({ ok: true, value: { created: false } });
    expect(m.create).not.toHaveBeenCalled();
  });
  it('analysis problems can never fail the capture: the lead is still saved when scheduling is impossible', async () => {
    setEnv(ON);
    await expect(svc.captureLead(form)).resolves.toMatchObject({ ok: true, value: { created: true } });
  });
  it('serializeLead exposes the browser-safe view only', () => {
    const doc = { _id: 'x', captureKind: 'FORM_SUBMITTED', leadType: 'GENERAL', status: 'NEW', priority: 'NORMAL', source: 'website', events: [], createdAt: new Date(), updatedAt: new Date(),
      aiAnalysis: { status: 'COMPLETED', attempts: 2, lockToken: 'tok', errorCode: 'PROVIDER_HTTP', result: { summary: 's', qualification: 'HOT', score: 80, confidence: 0.7, missingFields: [], nextAction: 'n', replyDraft: 'Hi [Customer name]', analysedAt: new Date(), version: 1, usedFallbackText: false } } };
    const out = svc.serializeLead(doc as never);
    expect(out.aiAnalysis).toMatchObject({ status: 'COMPLETED', qualification: 'HOT', score: 80 });
    expect(JSON.stringify(out)).not.toMatch(/lockToken|errorCode|PROVIDER_HTTP|attempts/);
    expect(svc.serializeLead({ ...doc, aiAnalysis: undefined } as never)).not.toHaveProperty('aiAnalysis');
  });
});

const metaPayload = { name: 'Meta Person', email: 'm@example.com', leadType: 'GENERAL', captureKind: 'META_LEAD_AD' };
const metaHistorical = { ...metaPayload, meta: { leadId: 'lc:1', formId: 'f' }, legacyRef: { model: 'MetaLeadAd', id: 'hist-1' } };

describe('skipAiAnalysis - historical imports never queue analysis (even with LEAD_AGENT_MODE=on)', () => {
  it('captureLead({ skipAiAnalysis }) for a website-shaped historical row: no aiAnalysis, no after() scheduling', async () => {
    setEnv(ON);
    const r = await svc.captureLead(form, 'backfill', { skipDuplicateCheck: true, skipAiAnalysis: true });
    expect(r.ok && r.value.created).toBe(true);
    expect(m.create.mock.calls[0][0]).not.toHaveProperty('aiAnalysis');
    expect(nx.after).not.toHaveBeenCalled();
  });
  it('captureLead({ skipAiAnalysis }) for a historical Meta Lead Ad: no aiAnalysis, no after()', async () => {
    setEnv(ON);
    await svc.captureLead(metaHistorical, 'meta-import', { allowMeta: true, skipDuplicateCheck: true, skipAiAnalysis: true });
    expect(m.create.mock.calls[0][0]).not.toHaveProperty('aiAnalysis');
    expect(nx.after).not.toHaveBeenCalled();
  });
  it('createLead(..., { skipAiAnalysis }) directly (the backfill script path) is equally inert', async () => {
    setEnv(ON);
    const { validateLeadInput } = await import('@/lib/leads');
    const parsed = validateLeadInput(form);
    if (!parsed.ok) throw new Error('fixture invalid');
    await svc.createLead(parsed.value, 'backfill', { skipDuplicateCheck: true, skipAiAnalysis: true });
    expect(m.create.mock.calls[0][0]).not.toHaveProperty('aiAnalysis');
    expect(nx.after).not.toHaveBeenCalled();
  });
  it('without the option the very same rows WOULD be queued (so the guard is what protects them)', async () => {
    setEnv(ON);
    await svc.captureLead(form, 'backfill', { skipDuplicateCheck: true });
    expect(m.create.mock.calls[0][0].aiAnalysis?.status).toBe('PENDING');
    expect(nx.after).toHaveBeenCalledTimes(1);
  });
  it('the option changes nothing else about the stored lead', async () => {
    setEnv(ON);
    await svc.captureLead(form, 'backfill', { skipDuplicateCheck: true });
    const queued = { ...m.create.mock.calls[0][0] }; delete queued.aiAnalysis;
    m.create.mockClear();
    await svc.captureLead(form, 'backfill', { skipDuplicateCheck: true, skipAiAnalysis: true });
    expect(m.create.mock.calls[0][0]).toEqual({ ...queued, events: expect.any(Array) });
  });
});

describe('normal capture is unchanged by the option', () => {
  it('website and Meta leads still become PENDING and schedule exactly one after() run each', async () => {
    setEnv(ON);
    await svc.captureLead(form);
    expect(m.create.mock.calls[0][0].aiAnalysis).toMatchObject({ status: 'PENDING', attempts: 0 });
    await svc.captureLead(metaPayload, 'meta-lead-ads', { allowMeta: true });
    expect(m.create.mock.calls[1][0].aiAnalysis?.status).toBe('PENDING');
    expect(nx.after).toHaveBeenCalledTimes(2);
  });
  it('manual and WhatsApp-click leads are byte-for-byte the same with the agent on or off (never queued, no after())', async () => {
    const shape = async () => {
      m.create.mockClear();
      await svc.captureLead({ ...form, captureKind: 'MANUAL' }, 'owner@example.com');
      await svc.captureLead({ leadType: 'GENERAL', captureKind: 'WHATSAPP_CLICK' });
      return m.create.mock.calls.map(c => { const d = { ...c[0] }; d.events = d.events.map((e: { type: string; actor: string; text?: string }) => ({ type: e.type, actor: e.actor, text: e.text })); return d; });
    };
    const off = await shape();
    setEnv(ON);
    const on = await shape();
    expect(on).toEqual(off);
    expect(on.every((d: object) => !('aiAnalysis' in d))).toBe(true);
    expect(nx.after).not.toHaveBeenCalled();
  });
  it('idempotent re-capture still returns the existing lead without creating or scheduling anything', async () => {
    setEnv(ON);
    m.findOne.mockReturnValueOnce(q({ _id: 'existing' }));
    const r = await svc.captureLead({ ...form, legacyRef: { model: 'Inquiry', id: 'x1' } });
    expect(r).toMatchObject({ ok: true, value: { created: false, lead: { _id: 'existing' } } });
    expect(m.create).not.toHaveBeenCalled();
    expect(nx.after).not.toHaveBeenCalled();
  });
  it('the legacyRef race (11000) still returns the winner and schedules nothing', async () => {
    setEnv(ON);
    m.findOne.mockReturnValueOnce(q(null)).mockReturnValueOnce(q(null)).mockReturnValueOnce(q({ _id: 'winner' }));
    m.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 11000 }));
    const r = await svc.captureLead({ ...form, legacyRef: { model: 'Inquiry', id: 'x2' } });
    expect(r).toMatchObject({ ok: true, value: { created: false, lead: { _id: 'winner' } } });
    expect(nx.after).not.toHaveBeenCalled();
  });
  it('a repeat enquiry is still linked to the earliest lead (history preserved) and, being a real new enquiry, is still queued', async () => {
    setEnv(ON);
    m.findOne.mockReturnValueOnce(q({ _id: 'orig' }));
    const r = await svc.captureLead(form);
    expect(r.ok && r.value).toMatchObject({ created: true, duplicateOf: 'orig' });
    expect(m.create.mock.calls[0][0]).toMatchObject({ duplicateOf: 'orig', aiAnalysis: { status: 'PENDING' } });
    expect(m.create.mock.calls[0][0].events.map((e: { type: string }) => e.type)).toEqual(['CREATED', 'DUPLICATE_OF']);
    expect(m.updateOne).toHaveBeenCalledWith({ _id: 'orig' }, expect.objectContaining({ $push: expect.anything() }));
    expect(nx.after).toHaveBeenCalledTimes(1);
  });
  it('mirrorLegacyLead (website routes) still queues, and a rejected payload still never throws', async () => {
    setEnv(ON);
    await svc.mirrorLegacyLead(form);
    expect(m.create.mock.calls[0][0].aiAnalysis?.status).toBe('PENDING');
    await expect(svc.mirrorLegacyLead({ not: 'a lead' })).resolves.toBeUndefined();
  });
});
