// Server-only configuration for the Apex AI Lead Agent. Independent of the public website assistant: its own flag
// (LEAD_AGENT_MODE). "rules" runs the deterministic lead triage with no external API or usage cost;
// "on" adds optional OpenAI wording under explicit daily limits; anything else is OFF.
import { DEFAULT_ASSISTANT_MODEL, DEFAULT_REASONING_EFFORT, REASONING_EFFORTS, type ReasoningEffort } from '@/lib/assistant/config';

export interface LeadAgentConfig {
  mode: 'on' | 'off' | 'rules';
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
    mode: env.LEAD_AGENT_MODE?.trim() === 'rules' ? 'rules' : env.LEAD_AGENT_MODE?.trim() === 'on' ? 'on' : 'off',
    apiKey: apiKey && VALID_API_KEY.test(apiKey) ? apiKey : undefined,
    model: env.LEAD_AGENT_MODEL?.trim() || DEFAULT_ASSISTANT_MODEL,
    reasoningEffort: (REASONING_EFFORTS as readonly string[]).includes(effort) ? (effort as ReasoningEffort) : DEFAULT_REASONING_EFFORT,
    requestLimit: positiveInt(env.LEAD_AGENT_DAILY_REQUEST_LIMIT),
    tokenLimit: positiveInt(env.LEAD_AGENT_DAILY_TOKEN_LIMIT)
  };
}

/** True when the internal CRM lead triage is enabled, including its zero-cost deterministic mode. */
export function isLeadAgentEnabled(config: LeadAgentConfig): boolean {
  return config.mode === 'rules' || isLeadAgentReady(config);
}

/** True only when an OpenAI call is permitted: mode on, a valid API key and an explicit daily request cap. */
export function isLeadAgentReady(config: LeadAgentConfig): config is LeadAgentConfig & { apiKey: string; requestLimit: number } {
  return config.mode === 'on' && Boolean(config.apiKey) && typeof config.requestLimit === 'number' && config.requestLimit > 0;
}

/** Automatic analysis covers website/Meta/Google form captures and actual WhatsApp conversations; clicks and manual entries are excluded. */
export function isAutoAnalysable(captureKind: string): boolean {
  return ['FORM_SUBMITTED', 'META_LEAD_AD', 'GOOGLE_LEAD_AD', 'WHATSAPP_CHAT'].includes(captureKind);
}
