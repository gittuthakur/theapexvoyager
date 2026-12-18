import { describe, expect, it } from 'vitest';
import { getIntegrationReadiness } from './integrationReadiness';

describe('getIntegrationReadiness', () => {
  it('fails closed when no outbound, payment or ads credentials are configured', () => {
    const items = getIntegrationReadiness({});
    const byId = Object.fromEntries(items.map(item => [item.id, item]));
    expect(byId.email.state).toBe('needs_configuration');
    expect(byId.whatsapp.state).toBe('needs_configuration');
    expect(byId.payments.state).toBe('blocked');
    expect(byId.roas.state).toBe('needs_configuration');
    expect(byId.supplier.state).toBe('manual_only');
    expect(byId.developer.state).toBe('not_implemented');
  });

  it('reports configured SMTP without claiming that WhatsApp or automatic dispatch is enabled', () => {
    const items = getIntegrationReadiness({ SMTP_HOST: 'smtp.example.test', SMTP_USER: 'sender@example.test', SMTP_PASS: 'not-a-real-secret' });
    const byId = Object.fromEntries(items.map(item => [item.id, item]));
    expect(byId.email.state).toBe('configured');
    expect(byId.whatsapp.state).toBe('needs_configuration');
    expect(byId.supplier.state).toBe('manual_only');
    expect(byId.supplier.summary).toContain('send them manually');
    expect(JSON.stringify(items)).not.toContain('not-a-real-secret');
  });

  it('keeps live payment collection blocked and recognises only the implemented Cashfree sandbox settings', () => {
    const base = {
      CASHFREE_ENVIRONMENT: 'sandbox',
      CASHFREE_SANDBOX_ENABLED: 'true',
      CASHFREE_CLIENT_ID: 'sandbox-client',
      CASHFREE_CLIENT_SECRET: 'sandbox-secret',
      BOOKING_QUOTE_SECRET: 'test-quote-secret'
    };
    const blocked = getIntegrationReadiness(base).find(item => item.id === 'payments');
    expect(blocked?.state).toBe('blocked');
    expect(blocked?.missing).toContain('JOURNEY_BOOKING_CREATION_ENABLED=true (Preview sandbox only)');
    const ready = getIntegrationReadiness({ ...base, JOURNEY_BOOKING_CREATION_ENABLED: 'true' }).find(item => item.id === 'payments');
    expect(ready?.state).toBe('manual_only');
    expect(ready?.summary).toContain('test flow only');
  });

  it('uses the actual WhatsApp Cloud environment variable names and never equates token presence with successful delivery', () => {
    const configured = getIntegrationReadiness({
      WHATSAPP_CLOUD_API_TOKEN: 'test-token',
      WHATSAPP_PHONE_NUMBER_ID: '1234567890',
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-token',
      WHATSAPP_META_APP_SECRET: 'app-secret',
      WHATSAPP_AUTOREPLY_ENABLED: 'true'
    }).find(item => item.id === 'whatsapp');
    expect(configured?.state).toBe('manual_only');
    expect(configured?.summary).toContain('resolves it from the WABA phone list');
    expect(configured?.summary).toContain('live read-only check');
    expect(configured?.summary).not.toContain('HTTP 401');
  });

  it('shows owner-controlled manual receipt verification separately from Cashfree automation', () => {
    const items = getIntegrationReadiness({});
    const manual = items.find(item => item.id === 'manual-payments');
    const online = items.find(item => item.id === 'payments');
    expect(manual?.state).toBe('manual_only');
    expect(manual?.summary).toContain('not a bank API callback');
    expect(online?.state).toBe('blocked');
  });

  it('reports Google native Lead Form receiver key separately from Google Ads reporting API access', () => {
    const missing = getIntegrationReadiness({}).find(item => item.id === 'google-lead-forms');
    expect(missing?.state).toBe('needs_configuration');
    expect(missing?.missing).toContain('GOOGLE_ADS_LEAD_FORM_WEBHOOK_KEY');
    const configured = getIntegrationReadiness({ GOOGLE_ADS_LEAD_FORM_WEBHOOK_KEY: 'synthetic-key' }).find(item => item.id === 'google-lead-forms');
    expect(configured?.state).toBe('configured');
    expect(configured?.summary).toContain('Send test data');
  });

  it('does not mistake a Meta Page lead token for Marketing API ad-account access', () => {
    const items = getIntegrationReadiness({ META_PAGE_ACCESS_TOKEN: 'page-token-only' });
    const roas = items.find(item => item.id === 'roas');
    expect(roas?.state).toBe('needs_configuration');
    expect(roas?.missing).toContain('META_ADS_ACCESS_TOKEN');
  });

  it('requires all core Google Ads credentials before reporting a connected account', () => {
    const partial = getIntegrationReadiness({
      GOOGLE_ADS_DEVELOPER_TOKEN: 'dev-token',
      GOOGLE_ADS_CLIENT_ID: 'client-id'
    }).find(item => item.id === 'roas');
    expect(partial?.state).toBe('needs_configuration');
    expect(partial?.missing).toContain('GOOGLE_ADS_REFRESH_TOKEN');
  });
});
  it('accepts a public business number plus WABA ID when the raw Phone Number ID is malformed', () => {
    const configured = getIntegrationReadiness({
      WHATSAPP_CLOUD_API_TOKEN: 'test-token',
      WHATSAPP_PHONE_NUMBER_ID: '+91 73075 21100',
      WHATSAPP_BUSINESS_ACCOUNT_ID: '1812934402958815',
      WHATSAPP_BUSINESS_PHONE_NUMBER: '+917307521100',
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-token',
      WHATSAPP_META_APP_SECRET: 'app-secret',
      WHATSAPP_AUTOREPLY_ENABLED: 'true'
    }).find(item => item.id === 'whatsapp');
    expect(configured?.state).toBe('manual_only');
    expect(configured?.missing).not.toContain('WHATSAPP_PHONE_NUMBER_ID');
  });

