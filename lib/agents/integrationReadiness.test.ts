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
    expect(byId.supplier.state).toBe('not_implemented');
    expect(byId.developer.state).toBe('not_implemented');
  });

  it('reports configured SMTP without claiming that WhatsApp or automatic dispatch is enabled', () => {
    const items = getIntegrationReadiness({ SMTP_HOST: 'smtp.example.test', SMTP_USER: 'sender@example.test', SMTP_PASS: 'not-a-real-secret' });
    const byId = Object.fromEntries(items.map(item => [item.id, item]));
    expect(byId.email.state).toBe('configured');
    expect(byId.whatsapp.state).toBe('needs_configuration');
    expect(byId.supplier.state).toBe('not_implemented');
    expect(JSON.stringify(items)).not.toContain('not-a-real-secret');
  });

  it('keeps payment collection blocked until provider credentials, policy and feature gate are configured', () => {
    const base = {
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: 'key_test',
      RAZORPAY_KEY_SECRET: 'secret_test',
      RAZORPAY_WEBHOOK_SECRET: 'hook_test',
      PAYMENT_MODE_POLICY: 'FULL'
    };
    const items = getIntegrationReadiness(base);
    const payments = items.find(item => item.id === 'payments');
    expect(payments?.state).toBe('blocked');
    expect(payments?.missing).toContain('JOURNEY_BOOKING_CREATION_ENABLED (owner-approved feature gate)');
    const enabled = getIntegrationReadiness({ ...base, JOURNEY_BOOKING_CREATION_ENABLED: 'true' }).find(item => item.id === 'payments');
    expect(enabled?.state).toBe('manual_only');
    expect(enabled?.summary).toContain('still need a tested provider implementation');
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
