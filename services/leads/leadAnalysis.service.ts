import { randomBytes } from 'node:crypto';
import { after } from 'next/server';
import type { FetchLike } from '@/lib/assistant/openai';
import { connectDB } from '@/lib/mongodb';
import { Lead, type AiAnalysisStored, type LeadDocument } from '@/models/Lead';
import { buildResult } from '@/lib/leadAgent/analyze';
import { recordLeadAgentTokens, reserveLeadAgentRequest } from '@/lib/leadAgent/budget';
import { isAutoAnalysable, isLeadAgentReady, readLeadAgentConfig, type LeadAgentConfig } from '@/lib/leadAgent/config';
import { callLeadAgentModel } from '@/lib/leadAgent/provider';
import { buildAiLeadInput } from '@/lib/leadAgent/sanitize';
import { MAX_AUTO_ATTEMPTS } from '@/lib/leadAgent/view';

/**
 * Durable, idempotent processing of Apex AI Lead Agent analyses. State lives ON the lead (aiAnalysis), never in memory:
 *  - createLead persists status PENDING together with the lead (initialAiAnalysis) - nothing is lost if the process dies.
 *  - A best-effort after() nudge analyses it right after the response; the cron sweep and the OWNER's manual action recover anything else.
 *  - A worker must first CLAIM the lead with one atomic conditional update (status + lease), so concurrent triggers, webhook
 *    redeliveries and cron overlaps cannot analyse the same lead twice; a crashed worker's lease simply expires.
 *  - Completion/failure writes are compare-and-set on the claim token, so a stale worker can never overwrite a newer result.
 * This code only ever writes the `aiAnalysis` path (plus one audit event for a manual request). It never touches status, priority,
 * amounts, booking reference, supplier data, follow-ups or contact fields, and it never sends anything to a customer.
 */
export const LEASE_MS = 2 * 60_000;
const BACKOFF_MS = [5 * 60_000, 30 * 60_000, 2 * 3_600_000];
const MAX_EVENTS = 300;

/**
 * Cron worker bounds (see app/api/cron/lead-analysis/route.ts, maxDuration 60). Leads are processed ONE AT A TIME (no concurrency), and each
 * costs at most one provider call (MODEL_TIMEOUT_MS = 15s) plus a handful of database round-trips; PER_LEAD_WORST_CASE_MS is a deliberately
 * generous ceiling for that. A new lead is only started while elapsed + PER_LEAD_WORST_CASE_MS still fits the budget, so the invocation can
 * never run past maxDuration however slow the provider is. The default batch (3) is the conservative size: 3 x 20s = 60s is never reached
 * because of that guard, and in the normal case a call takes ~1-3s.
 */
export const SWEEP_BUDGET_MS = 60_000;
export const PER_LEAD_WORST_CASE_MS = 20_000;
export const SWEEP_DEFAULT_BATCH = 3;
export const SWEEP_MAX_BATCH = 5;

export type ServiceResult<T> = { ok: true; value: T } | { ok: false; error: string; status: 400 | 404 | 409 | 429 | 502 | 503 };
const fail = (error: string, status: 400 | 404 | 409 | 429 | 502 | 503): { ok: false; error: string; status: 400 | 404 | 409 | 429 | 502 | 503 } => ({ ok: false, error, status });

export type RunOutcome = 'completed' | 'failed' | 'skipped' | 'budget' | 'disabled';
export interface RunOptions { config?: LeadAgentConfig; fetchImpl?: FetchLike; now?: Date }

/** The state a brand-new Meta/website lead is created with, or undefined when the agent is off / the capture is not eligible. */
export function initialAiAnalysis(captureKind: string, now: Date = new Date(), config: LeadAgentConfig = readLeadAgentConfig()): AiAnalysisStored | undefined {
  if (!isAutoAnalysable(captureKind) || !isLeadAgentReady(config)) return undefined;
  return { status: 'PENDING', trigger: 'auto', attempts: 0, nextAttemptAt: now, requestedAt: now };
}

/** Best-effort immediate processing after the HTTP response. Never throws and never delays the caller; durability comes from the persisted PENDING state. */
export function scheduleAutoAnalysis(leadId: string): void {
  try {
    after(async () => { try { await runLeadAnalysis(leadId, 'auto'); } catch { /* recovered by the sweep */ } });
  } catch { /* not inside a request scope (scripts/tests): the sweep picks it up */ }
}

const nextUtcMidnight = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5));
const dueFilters = (now: Date) => [
  { 'aiAnalysis.status': 'PENDING', 'aiAnalysis.nextAttemptAt': { $lte: now } },
  { 'aiAnalysis.status': 'FAILED', 'aiAnalysis.attempts': { $lt: MAX_AUTO_ATTEMPTS }, 'aiAnalysis.nextAttemptAt': { $lte: now } },
  { 'aiAnalysis.status': 'PROCESSING', 'aiAnalysis.lockedUntil': { $lt: now } }
];

interface Claim { doc: LeadDocument; token: string; before: AiAnalysisStored | undefined }

async function claim(id: string, trigger: 'auto' | 'manual', now: Date, actor?: string): Promise<Claim | null> {
  const token = randomBytes(16).toString('hex');
  const manual = trigger === 'manual';
  const filter = manual
    ? { _id: id, $nor: [{ 'aiAnalysis.status': 'PROCESSING', 'aiAnalysis.lockedUntil': { $gte: now } }] }
    : { _id: id, status: { $ne: 'SPAM' }, $or: dueFilters(now) };
  const set: Record<string, unknown> = { 'aiAnalysis.status': 'PROCESSING', 'aiAnalysis.lockToken': token, 'aiAnalysis.lockedUntil': new Date(now.getTime() + LEASE_MS), 'aiAnalysis.trigger': trigger };
  const update: Record<string, unknown> = { $set: set };
  if (manual) {
    set['aiAnalysis.attempts'] = 1; set['aiAnalysis.requestedAt'] = now;
    update.$push = { events: { $each: [{ at: now, type: 'AI_ANALYSIS', actor: actor ?? 'internal', text: 'Apex AI analysis requested' }], $slice: -MAX_EVENTS } };
  } else {
    update.$inc = { 'aiAnalysis.attempts': 1 };
  }
  // returnDocument 'before': the pre-claim state is what a budget refusal restores.
  const before = (await Lead.findOneAndUpdate(filter, update, { returnDocument: 'before', timestamps: false })) as LeadDocument | null;
  if (!before) return null;
  return { doc: before, token, before: before.aiAnalysis ? { ...(before.aiAnalysis as AiAnalysisStored) } : undefined };
}

const unlock = { 'aiAnalysis.lockToken': 1, 'aiAnalysis.lockedUntil': 1 } as const;

async function release(id: string, token: string, before: AiAnalysisStored | undefined, nextAttemptAt: Date): Promise<void> {
  // Budget refusal: put the lead back exactly as it was (without consuming an attempt) and retry after the limit resets.
  const had = before?.status;
  await Lead.updateOne({ _id: id, 'aiAnalysis.lockToken': token }, {
    $set: { 'aiAnalysis.status': had === 'COMPLETED' ? 'COMPLETED' : had === 'FAILED' ? 'FAILED' : 'PENDING', 'aiAnalysis.attempts': before?.attempts ?? 0, 'aiAnalysis.nextAttemptAt': nextAttemptAt },
    $unset: unlock
  }, { timestamps: false });
}

async function markFailed(id: string, token: string, attempts: number, code: string, now: Date): Promise<void> {
  const delay = BACKOFF_MS[Math.min(Math.max(attempts, 1) - 1, BACKOFF_MS.length - 1)];
  await Lead.updateOne({ _id: id, 'aiAnalysis.lockToken': token }, {
    $set: { 'aiAnalysis.status': 'FAILED', 'aiAnalysis.errorCode': code, 'aiAnalysis.nextAttemptAt': new Date(now.getTime() + delay) },
    $unset: unlock
  }, { timestamps: false });
}

/** Claims and analyses one lead. Safe to call any number of times, concurrently, for the same lead. */
export async function runLeadAnalysis(leadId: string, trigger: 'auto' | 'manual', opts: RunOptions & { actor?: string } = {}): Promise<{ outcome: RunOutcome }> {
  const config = opts.config ?? readLeadAgentConfig();
  if (!isLeadAgentReady(config)) return { outcome: 'disabled' };
  const now = opts.now ?? new Date();
  await connectDB();
  const claimed = await claim(leadId, trigger, now, opts.actor);
  if (!claimed) return { outcome: 'skipped' }; // not due, already COMPLETED, running elsewhere, spam or missing
  const { doc, token, before } = claimed;
  const attempts = trigger === 'manual' ? 1 : (before?.attempts ?? 0) + 1;

  const budget = await reserveLeadAgentRequest(config, now);
  if (!budget.ok) {
    await release(leadId, token, before, budget.reason === 'exhausted' ? nextUtcMidnight(now) : new Date(now.getTime() + BACKOFF_MS[0]));
    return { outcome: 'budget' };
  }

  const input = buildAiLeadInput(doc, now);
  const model = await callLeadAgentModel(config, input, opts.fetchImpl);
  if (!model.ok) {
    await markFailed(leadId, token, attempts, `PROVIDER_${model.reason.toUpperCase()}`, now);
    return { outcome: 'failed' };
  }
  await recordLeadAgentTokens(model.tokens, now);

  const result = buildResult(input, model.content, now);
  const done = await Lead.updateOne({ _id: leadId, 'aiAnalysis.lockToken': token }, {
    $set: { 'aiAnalysis.status': 'COMPLETED', 'aiAnalysis.result': { ...result, analysedAt: new Date(result.analysedAt) } },
    $unset: { ...unlock, 'aiAnalysis.errorCode': 1, 'aiAnalysis.nextAttemptAt': 1 }
  }, { timestamps: false });
  return { outcome: done.modifiedCount === 1 ? 'completed' : 'skipped' }; // 0 = the lease was lost to a newer worker: its result stands
}

/** OWNER action: (re-)analyse now. Returns the fresh lead, or an explicit error - never a silent no-op. */
export async function requestManualAnalysis(id: string, actor: string, opts: RunOptions = {}): Promise<ServiceResult<LeadDocument>> {
  if (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) return fail('Lead not found', 404);
  const config = opts.config ?? readLeadAgentConfig();
  if (!isLeadAgentReady(config)) return fail('The Apex AI Lead Agent is not enabled.', 503);
  await connectDB();
  if (!(await Lead.exists({ _id: id }))) return fail('Lead not found', 404);
  const { outcome } = await runLeadAnalysis(id, 'manual', { ...opts, config, actor });
  if (outcome === 'skipped') return fail('An analysis is already running for this lead. Try again in a minute.', 409);
  if (outcome === 'budget') return fail('The daily AI analysis limit has been reached. Try again after it resets.', 429);
  if (outcome === 'failed') return fail('The AI provider could not analyse this lead. It will be retried automatically; you can also try again.', 502);
  if (outcome === 'disabled') return fail('The Apex AI Lead Agent is not enabled.', 503);
  const lead = await Lead.findById(id);
  return lead ? { ok: true, value: lead } : fail('Lead not found', 404);
}

/** Cron sweep: processes due PENDING / retryable FAILED / lease-expired PROCESSING leads, oldest first, a few per invocation. */
export async function sweepLeadAnalyses(opts: RunOptions & { limit?: number; budgetMs?: number; clock?: () => number } = {}): Promise<{ processed: number; completed: number; failed: number; stoppedBy?: 'budget' | 'disabled' | 'time' }> {
  const config = opts.config ?? readLeadAgentConfig();
  const summary = { processed: 0, completed: 0, failed: 0 } as { processed: number; completed: number; failed: number; stoppedBy?: 'budget' | 'disabled' | 'time' };
  const clock = opts.clock ?? Date.now;
  const started = clock();
  const budgetMs = opts.budgetMs ?? SWEEP_BUDGET_MS;
  if (!isLeadAgentReady(config)) return { ...summary, stoppedBy: 'disabled' };
  const now = opts.now ?? new Date();
  await connectDB();
  const rows = (await Lead.find({ status: { $ne: 'SPAM' }, $or: dueFilters(now) }).sort({ 'aiAnalysis.nextAttemptAt': 1 }).limit(Math.min(Math.max(opts.limit ?? SWEEP_DEFAULT_BATCH, 1), SWEEP_MAX_BATCH)).select('_id').lean()) as { _id: unknown }[];
  for (const row of rows) {
    if (clock() - started + PER_LEAD_WORST_CASE_MS > budgetMs) { summary.stoppedBy = 'time'; break; } // never start a lead that could outlive the function
    const { outcome } = await runLeadAnalysis(String(row._id), 'auto', { ...opts, config });
    if (outcome === 'budget' || outcome === 'disabled') { summary.stoppedBy = outcome; break; }
    if (outcome === 'skipped') continue;
    summary.processed += 1;
    if (outcome === 'completed') summary.completed += 1; else summary.failed += 1;
  }
  return summary;
}
