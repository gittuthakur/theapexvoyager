import { connectDB } from '@/lib/mongodb';
import { LeadAgentUsage } from '@/models/LeadAgentUsage';
import type { LeadAgentConfig } from '@/lib/leadAgent/config';

export type BudgetResult = { ok: true; day: string } | { ok: false; reason: 'unconfigured' | 'exhausted' | 'unavailable' };
const RETAIN_MS = 90 * 24 * 60 * 60 * 1000;
export const utcDay = (now: Date) => now.toISOString().slice(0, 10);

// Same integrity argument as lib/assistant/budget.ts: the daily cap rests on the UNIQUE index on `day`, so it is verified
// (not assumed) before the first reservation; only a success is remembered and any failure refuses the call (fail closed).
let indexVerified: Promise<void> | undefined;
export function resetIndexCheckForTests(): void { indexVerified = undefined; }
function ensureUniqueDayIndex(): Promise<void> {
  indexVerified ??= (async () => {
    await LeadAgentUsage.init();
    const indexes = (await LeadAgentUsage.collection.indexes()) as { key?: Record<string, unknown>; unique?: boolean }[];
    if (!indexes.some(i => i.unique === true && JSON.stringify(i.key) === '{"day":1}')) throw new Error('The unique index on day is missing');
  })().catch(error => { indexVerified = undefined; throw error; });
  return indexVerified;
}

/**
 * Atomically reserves ONE model call against today's shared counter, before the provider is contacted. A reserved call counts
 * even if the provider then fails (a failing upstream cannot be hammered for free). Fails closed: no configured limit, an
 * exhausted day or any database problem refuses the call.
 */
export async function reserveLeadAgentRequest(config: Pick<LeadAgentConfig, 'requestLimit' | 'tokenLimit'>, now: Date = new Date()): Promise<BudgetResult> {
  const limit = config.requestLimit;
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) return { ok: false, reason: 'unconfigured' };
  const day = utcDay(now);
  const filter: Record<string, unknown> = { day, requests: { $lt: limit } };
  if (config.tokenLimit) filter.tokens = { $lt: config.tokenLimit };
  try {
    await connectDB();
    await ensureUniqueDayIndex();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const updated = await LeadAgentUsage.findOneAndUpdate(filter, { $inc: { requests: 1 }, $setOnInsert: { expireAt: new Date(now.getTime() + RETAIN_MS) } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
        return updated ? { ok: true, day } : { ok: false, reason: 'unavailable' };
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    }
    return { ok: false, reason: 'exhausted' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

export async function recordLeadAgentTokens(tokens: number, now: Date = new Date()): Promise<void> {
  if (!Number.isFinite(tokens) || tokens <= 0) return;
  try {
    await connectDB();
    await LeadAgentUsage.updateOne({ day: utcDay(now) }, { $inc: { tokens: Math.min(Math.round(tokens), 1_000_000) } });
  } catch { /* best effort; the request limit is the hard guard */ }
}
