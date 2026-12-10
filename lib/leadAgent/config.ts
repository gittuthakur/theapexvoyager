// Server-only configuration for the Apex AI Lead Agent. Independent of the public website assistant: its own flag
// (LEAD_AGENT_MODE), its own daily limits and its own usage counter. OFF unless LEAD_AGENT_MODE is exactly "on" AND an
// API key AND an explicit daily request limit are present (no default limit exists). Read at call time, never at import.
import { DEFAULT_ASSISTANT_MODEL, DEFAULT_REASONING_EFFORT, REASONING_EFFORTS, type ReasoningEffort } from '@/lib/assistant/config';

export interface LeadAgentConfig {
  mode: 'on' | 'off';
  apiKey?: string;
  model: string;
  reasoningEffort: ReasoningEffort;
  requestLimit?: number;
  tokenLimit?: number;
}

const VALID_API_KEY = /^[\x21-\x7E]+$/;
function positiveInt(value: string | undefined): number | undefined {
  const text = value?.trim();
  if (!text || !/^\d{1,9}$/.test(text)) return undefined;
  const parsed = Number(text);
  return parsed > 0 ? parsed : undefined;
}

export function readLeadAgentConfig(env: Readonly<Record<string, string | undefined>> = process.env): LeadAgentConfig {
  const apiKey = env.OPENAI_API_KEY?.trim();
  const effort = env.LEAD_AGENT_REASONING_EFFORT?.trim() ?? '';
  return {
    mode: env.LEAD_AGENT_MODE?.trim() === 'on' ? 'on' : 'off',
    apiKey: apiKey && VALID_API_KEY.test(apiKey) ? apiKey : undefined,
    model: env.LEAD_AGENT_MODEL?.trim() || DEFAULT_ASSISTANT_MODEL,
    reasoningEffort: (REASONING_EFFORTS as readonly string[]).includes(effort) ? (effort as ReasoningEffort) : DEFAULT_REASONING_EFFORT,
    requestLimit: positiveInt(env.LEAD_AGENT_DAILY_REQUEST_LIMIT),
    tokenLimit: positiveInt(env.LEAD_AGENT_DAILY_TOKEN_LIMIT)
  };
}

export function isLeadAgentReady(config: LeadAgentConfig): config is LeadAgentConfig & { apiKey: string; requestLimit: number } {
  return config.mode === 'on' && Boolean(config.apiKey) && typeof config.requestLimit === 'number' && config.requestLimit > 0;
}

/** Automatic analysis applies to real form submissions from the website and Meta Lead Ads only (never WhatsApp clicks or manual entries). */
export function isAutoAnalysable(captureKind: string): boolean {
  return captureKind === 'FORM_SUBMITTED' || captureKind === 'META_LEAD_AD';
}
