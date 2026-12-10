import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ findOneAndUpdate: vi.fn(), updateOne: vi.fn(), init: vi.fn(), indexes: vi.fn() }));
vi.mock('@/lib/mongodb', () => ({ connectDB: vi.fn() }));
vi.mock('@/models/LeadAgentUsage', () => ({ LeadAgentUsage: { findOneAndUpdate: m.findOneAndUpdate, updateOne: m.updateOne, init: m.init, collection: { indexes: m.indexes } } }));
const { reserveLeadAgentRequest, recordLeadAgentTokens, resetIndexCheckForTests, utcDay } = await import('./budget');
const NOW = new Date('2030-05-01T10:00:00Z');
const dup = () => Object.assign(new Error('dup'), { code: 11000 });

beforeEach(() => {
  Object.values(m).forEach(f => f.mockReset());
  resetIndexCheckForTests();
  m.init.mockResolvedValue(undefined);
  m.indexes.mockResolvedValue([{ key: { day: 1 }, unique: true }]);
});

describe('Lead Agent daily usage limits', () => {
  it('refuses with no configured limit, without touching the database', async () => {
    expect(await reserveLeadAgentRequest({}, NOW)).toEqual({ ok: false, reason: 'unconfigured' });
    expect(await reserveLeadAgentRequest({ requestLimit: 0 }, NOW)).toEqual({ ok: false, reason: 'unconfigured' });
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('reserves one request with a conditional upsert bounded by the limit (and the token limit when set)', async () => {
    m.findOneAndUpdate.mockResolvedValue({ requests: 1 });
    expect(await reserveLeadAgentRequest({ requestLimit: 50, tokenLimit: 9000 }, NOW)).toEqual({ ok: true, day: '2030-05-01' });
    expect(m.findOneAndUpdate.mock.calls[0][0]).toEqual({ day: '2030-05-01', requests: { $lt: 50 }, tokens: { $lt: 9000 } });
    expect(m.findOneAndUpdate.mock.calls[0][1].$inc).toEqual({ requests: 1 });
  });
  it('reports "exhausted" when the unique index rejects the second insert (limit reached)', async () => {
    m.findOneAndUpdate.mockRejectedValue(dup());
    expect(await reserveLeadAgentRequest({ requestLimit: 1 }, NOW)).toEqual({ ok: false, reason: 'exhausted' });
    expect(m.findOneAndUpdate).toHaveBeenCalledTimes(2);
  });
  it('retries once when the first request of a day races another insert', async () => {
    m.findOneAndUpdate.mockRejectedValueOnce(dup()).mockResolvedValueOnce({ requests: 2 });
    expect((await reserveLeadAgentRequest({ requestLimit: 5 }, NOW)).ok).toBe(true);
  });
  it('fails closed on any database problem and when the unique day index cannot be verified', async () => {
    m.findOneAndUpdate.mockRejectedValue(new Error('down'));
    expect(await reserveLeadAgentRequest({ requestLimit: 5 }, NOW)).toEqual({ ok: false, reason: 'unavailable' });
    resetIndexCheckForTests();
    m.indexes.mockResolvedValue([{ key: { day: 1 } }]);
    expect(await reserveLeadAgentRequest({ requestLimit: 5 }, NOW)).toEqual({ ok: false, reason: 'unavailable' });
  });
  it('records model tokens best-effort and ignores junk values', async () => {
    await recordLeadAgentTokens(250, NOW);
    expect(m.updateOne).toHaveBeenCalledWith({ day: utcDay(NOW) }, { $inc: { tokens: 250 } });
    m.updateOne.mockClear();
    await recordLeadAgentTokens(-5, NOW); await recordLeadAgentTokens(NaN, NOW);
    expect(m.updateOne).not.toHaveBeenCalled();
    m.updateOne.mockRejectedValue(new Error('x'));
    await expect(recordLeadAgentTokens(10, NOW)).resolves.toBeUndefined();
  });
});
