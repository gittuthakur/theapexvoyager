import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ process: vi.fn() }));
vi.mock('@/services/whatsapp/whatsapp.service', () => ({ processWhatsAppInbound: (...args: unknown[]) => mocks.process(...args) }));

import { GET, POST } from './route';

const SECRET = 'synthetic-meta-app-secret';
const VERIFY = 'synthetic-whatsapp-verify-token';
const PHONE_ID = '123456789012345';
const sign = (raw: string) => 'sha256=' + createHmac('sha256', SECRET).update(raw).digest('hex');
const payload = {
  object: 'whatsapp_business_account',
  entry: [{
    changes: [{
      field: 'messages',
      value: {
        metadata: { phone_number_id: PHONE_ID },
        contacts: [{ wa_id: '919876543210', profile: { name: 'Test Customer' } }],
        messages: [{ id: 'wamid.test-1', from: '919876543210', type: 'text', text: { body: 'Need Spiti in June' }, referral: { source_id: '120226305854810726', source_type: 'ad', source_url: 'https://fb.me/3cr4Wqqkv', headline: 'Spiti Summer Trip', body: 'Explore Spiti', ctwa_clid: 'Click_Id_123456789' } }]
      }
    }]
  }]
};
const post = (body: unknown, signature = true) => {
  const raw = JSON.stringify(body);
  return POST(new Request('https://example.test/api/webhooks/whatsapp', {
    method: 'POST',
    headers: signature ? { 'x-hub-signature-256': sign(raw) } : {},
    body: raw
  }));
};

beforeEach(() => {
  mocks.process.mockReset().mockResolvedValue('processed');
  vi.stubEnv('META_APP_SECRET', SECRET);
  vi.stubEnv('WHATSAPP_WEBHOOK_VERIFY_TOKEN', VERIFY);
  vi.stubEnv('WHATSAPP_CLOUD_API_TOKEN', 'synthetic-cloud-api-token');
  vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', PHONE_ID);
  vi.stubEnv('WHATSAPP_AUTOREPLY_ENABLED', 'true');
});
afterEach(() => vi.unstubAllEnvs());

describe('WhatsApp Cloud webhook route', () => {
  it('answers Meta verification challenge only with the configured token', async () => {
    const ok = await GET(new Request('https://example.test/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=' + VERIFY + '&hub.challenge=1234'));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('1234');
    const bad = await GET(new Request('https://example.test/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1234'));
    expect(bad.status).toBe(403);
  });

  it('processes correctly signed inbound messages and acknowledges a retry without reprocessing', async () => {
    mocks.process.mockResolvedValueOnce('processed').mockResolvedValueOnce('duplicate');
    expect((await post(payload)).status).toBe(200);
    expect(mocks.process).toHaveBeenCalledTimes(1);
    expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({
      id: 'wamid.test-1', from: '919876543210', phoneNumberId: PHONE_ID, text: 'Need Spiti in June', profileName: 'Test Customer', referral: { sourceId: '120226305854810726', sourceType: 'ad', sourceUrl: 'https://fb.me/3cr4Wqqkv', headline: 'Spiti Summer Trip', body: 'Explore Spiti', ctwaClid: 'Click_Id_123456789' }
    }));
    const response = await post(payload);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ received: true, processed: 0, duplicates: 1 });
    expect(mocks.process).toHaveBeenCalledTimes(2);
  });

  it('reports messages held for owner review separately from customer auto-replies', async () => {
    mocks.process.mockResolvedValueOnce('reviewed');
    const response = await post(payload);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ received: true, processed: 0, duplicates: 0, reviewed: 1 });
    expect(mocks.process).toHaveBeenCalledTimes(1);
  });

  it('passes signed messages to server-side WABA resolution when the saved Phone Number ID is malformed', async () => {
    vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', '+91 73075 21100');
    vi.stubEnv('WHATSAPP_BUSINESS_ACCOUNT_ID', '1812934402958815');
    vi.stubEnv('WHATSAPP_BUSINESS_PHONE_NUMBER', '+917307521100');
    const response = await post(payload);
    expect(response.status).toBe(200);
    expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ phoneNumberId: PHONE_ID }));
  });

  it('accepts a valid shared Meta signature when the WhatsApp-specific secret is configured for another app', async () => {
    vi.stubEnv('WHATSAPP_META_APP_SECRET', 'synthetic-different-whatsapp-app-secret');
    const response = await post(payload);
    expect(response.status).toBe(200);
    expect(mocks.process).toHaveBeenCalledTimes(1);
  });

  it('rejects missing/bad signatures before invoking the message processor', async () => {
    expect((await post(payload, false)).status).toBe(403);
    const raw = JSON.stringify(payload);
    const invalid = new Request('https://example.test/api/webhooks/whatsapp', {
      method: 'POST', headers: { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) }, body: raw
    });
    expect((await POST(invalid)).status).toBe(403);
    expect(mocks.process).not.toHaveBeenCalled();
  });

  it('acknowledges signed notifications without sending when the feature gate is off', async () => {
    vi.stubEnv('WHATSAPP_AUTOREPLY_ENABLED', 'false');
    const response = await post(payload);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ received: true, processed: 0, disabled: true });
    expect(mocks.process).not.toHaveBeenCalled();
  });

  it('returns 404 when webhook verification secrets are not configured', async () => {
    vi.stubEnv('META_APP_SECRET', '');
    expect((await post(payload)).status).toBe(404);
  });
});
