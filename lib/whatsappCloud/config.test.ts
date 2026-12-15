import { describe, expect, it } from 'vitest';
import { isWhatsAppSendingReady, isWhatsAppWebhookConfigured, readWhatsAppCloudConfig } from '@/lib/whatsappCloud/config';

const values = {
  META_APP_SECRET: 'synthetic-meta-app-secret',
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'synthetic-verify-token',
  WHATSAPP_CLOUD_API_TOKEN: 'synthetic-cloud-api-token',
  WHATSAPP_PHONE_NUMBER_ID: '123456789012345',
  WHATSAPP_GRAPH_API_VERSION: 'v27.0'
};

describe('WhatsApp Cloud API configuration', () => {
  it('keeps outbound auto-replies disabled unless the exact feature flag is true', () => {
    const off = readWhatsAppCloudConfig(values);
    expect(isWhatsAppWebhookConfigured(off)).toBe(true);
    expect(isWhatsAppSendingReady(off)).toBe(false);
    const on = readWhatsAppCloudConfig({ ...values, WHATSAPP_AUTOREPLY_ENABLED: 'true' });
    expect(isWhatsAppSendingReady(on)).toBe(true);
  });

  it('fails closed when required webhook or sending credentials are missing', () => {
    const noSecret = readWhatsAppCloudConfig({ ...values, META_APP_SECRET: '' , WHATSAPP_AUTOREPLY_ENABLED: 'true' });
    expect(isWhatsAppWebhookConfigured(noSecret)).toBe(false);
    expect(isWhatsAppSendingReady(noSecret)).toBe(false);
    const noToken = readWhatsAppCloudConfig({ ...values, WHATSAPP_CLOUD_API_TOKEN: '', WHATSAPP_AUTOREPLY_ENABLED: 'true' });
    expect(isWhatsAppSendingReady(noToken)).toBe(false);
  });

  it('prefers a WhatsApp-specific app secret over the shared Meta Leads secret', () => {
    const config = readWhatsAppCloudConfig({ ...values, WHATSAPP_META_APP_SECRET: 'whatsapp-specific-app-secret' });
    expect(config.appSecret).toBe('whatsapp-specific-app-secret');
  });

  it('uses the configured Graph API version only when it matches the version format', () => {
    expect(readWhatsAppCloudConfig(values).graphVersion).toBe('v27.0');
    expect(readWhatsAppCloudConfig({ ...values, WHATSAPP_GRAPH_API_VERSION: 'https://evil.example' }).graphVersion).toBe('v27.0');
  });
});
