import type { IntentSignal } from '@/lib/leadAgent/types';

/** Strict structured output. The model supplies narrative text, a self-rated confidence and ONE intent signal - nothing else. */
export const LEAD_AGENT_JSON_SCHEMA = {
  name: 'lead_analysis',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'intent', 'confidence', 'next_action', 'reply_draft'],
    properties: {
      summary: { type: 'string' },
      intent: { type: 'string', enum: ['strong', 'moderate', 'weak', 'unclear'] },
      confidence: { type: 'number' },
      next_action: { type: 'string' },
      reply_draft: { type: 'string' }
    }
  }
} as const;

export interface ModelAnalysis { summary: string; intent: IntentSignal; confidence: number; nextAction: string; replyDraft: string }

const INTENTS: readonly string[] = ['strong', 'moderate', 'weak', 'unclear'];
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const MAX = { summary: 500, nextAction: 300, replyDraft: 900 };

/** Parses the model's answer. Wrong shape, unknown keys, an unknown intent, or empty text -> null (caller uses the deterministic fallback). */
export function parseModelAnalysis(text: string): ModelAnalysis | null {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  const allowed = new Set(['summary', 'intent', 'confidence', 'next_action', 'reply_draft']);
  if (Object.keys(r).some(k => !allowed.has(k))) return null;
  if (typeof r.summary !== 'string' || typeof r.next_action !== 'string' || typeof r.reply_draft !== 'string') return null;
  if (typeof r.intent !== 'string' || !INTENTS.includes(r.intent)) return null;
  if (typeof r.confidence !== 'number' || !Number.isFinite(r.confidence)) return null;
  const clean = (s: string, max: number) => s.replace(CONTROL, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, max);
  const summary = clean(r.summary, MAX.summary);
  const nextAction = clean(r.next_action, MAX.nextAction);
  const replyDraft = clean(r.reply_draft, MAX.replyDraft);
  if (!summary || !nextAction || !replyDraft) return null;
  return { summary, intent: r.intent as IntentSignal, confidence: Math.max(0, Math.min(1, r.confidence)), nextAction, replyDraft };
}
