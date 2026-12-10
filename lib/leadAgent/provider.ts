import { MODEL_TIMEOUT_MS, OPENAI_CHAT_URL, type FetchLike } from '@/lib/assistant/openai';
import type { LeadAgentConfig } from '@/lib/leadAgent/config';
import { LEAD_AGENT_JSON_SCHEMA } from '@/lib/leadAgent/schema';
import { LEAD_AGENT_SYSTEM_PROMPT, buildUserMessage } from '@/lib/leadAgent/prompt';
import type { AiLeadInput } from '@/lib/leadAgent/types';

export const LEAD_AGENT_MAX_COMPLETION_TOKENS = 700;
const MAX_RESPONSE_CHARS = 60_000;
export type ProviderResult = { ok: true; content: string; tokens: number } | { ok: false; reason: 'http' | 'timeout' | 'network' | 'malformed' | 'empty' };

/**
 * One server-side REST call to the fixed OpenAI endpoint. Sends only the sanitised AiLeadInput. Never logs the request,
 * response, key or error text: a failure is reduced to a fixed reason token, and a single non-sensitive line.
 */
export async function callLeadAgentModel(config: Pick<LeadAgentConfig, 'apiKey' | 'model' | 'reasoningEffort'>, input: AiLeadInput, fetchImpl: FetchLike = fetch): Promise<ProviderResult> {
  if (!config.apiKey) return { ok: false, reason: 'http' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);
  try {
    const response = await fetchImpl(OPENAI_CHAT_URL, {
      method: 'POST', redirect: 'error', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'system', content: LEAD_AGENT_SYSTEM_PROMPT }, { role: 'user', content: buildUserMessage(input) }],
        response_format: { type: 'json_schema', json_schema: LEAD_AGENT_JSON_SCHEMA },
        max_completion_tokens: LEAD_AGENT_MAX_COMPLETION_TOKENS,
        reasoning_effort: config.reasoningEffort
      })
    });
    if (!response.ok) { console.error('[lead-agent] model call failed', { reason: 'http', status: response.status }); return { ok: false, reason: 'http' }; }
    const data = JSON.parse((await response.text()).slice(0, MAX_RESPONSE_CHARS)) as { choices?: { message?: { content?: unknown } }[]; usage?: { total_tokens?: unknown } };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content) return { ok: false, reason: 'empty' };
    const tokens = typeof data.usage?.total_tokens === 'number' && Number.isFinite(data.usage.total_tokens) ? data.usage.total_tokens : 0;
    return { ok: true, content, tokens };
  } catch (error) {
    const reason = controller.signal.aborted ? 'timeout' : error instanceof Error && error.name === 'SyntaxError' ? 'malformed' : 'network';
    console.error('[lead-agent] model call failed', { reason });
    return { ok: false, reason };
  } finally {
    clearTimeout(timer);
  }
}
