import { readAssistantConfig, type AssistantConfig } from '@/lib/assistant/config';

/**
 * WhatsApp has its own opt-in switch. The model, API key and MongoDB usage
 * budget are reused, but enabling WhatsApp AI must never turn on the website
 * assistant as a side effect.
 */
export function readWhatsAppAssistantConfig(
  env: Readonly<Record<string, string | undefined>> = process.env
): AssistantConfig {
  const shared = readAssistantConfig(env);
  return {
    ...shared,
    mode: env.WHATSAPP_AI_MODE?.trim() === 'on' ? 'on' : 'off'
  };
}
