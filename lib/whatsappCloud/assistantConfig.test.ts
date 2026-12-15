import { describe, expect, it } from 'vitest';
import { readWhatsAppAssistantConfig } from './assistantConfig';

describe('WhatsApp assistant configuration', () => {
  it('enables WhatsApp AI without enabling the website assistant', () => {
    const config = readWhatsAppAssistantConfig({
      AI_ASSISTANT_MODE: 'off',
      WHATSAPP_AI_MODE: 'on',
      OPENAI_API_KEY: 'test-api-key',
      AI_ASSISTANT_DAILY_REQUEST_LIMIT: '10'
    });

    expect(config.mode).toBe('on');
    expect(config.apiKey).toBe('test-api-key');
    expect(config.requestLimit).toBe(10);
  });

  it('keeps WhatsApp AI off when only the website assistant is enabled', () => {
    const config = readWhatsAppAssistantConfig({
      AI_ASSISTANT_MODE: 'on',
      WHATSAPP_AI_MODE: 'off',
      OPENAI_API_KEY: 'test-api-key',
      AI_ASSISTANT_DAILY_REQUEST_LIMIT: '10'
    });

    expect(config.mode).toBe('off');
  });

  it('fails closed when the WhatsApp AI flag is missing', () => {
    const config = readWhatsAppAssistantConfig({
      AI_ASSISTANT_MODE: 'on',
      OPENAI_API_KEY: 'test-api-key',
      AI_ASSISTANT_DAILY_REQUEST_LIMIT: '10'
    });

    expect(config.mode).toBe('off');
  });
});
