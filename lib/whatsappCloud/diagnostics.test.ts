import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkWhatsAppCloudConnection } from './diagnostics';
const env = { WHATSAPP_AUTOREPLY_ENABLED: 'true', WHATSAPP_CLOUD_API_TOKEN: 'synthetic-cloud-token', WHATSAPP_PHONE_NUMBER_ID: '123456789012345', WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'synthetic-verify-token', WHATSAPP_META_APP_SECRET: 'synthetic-app-secret' };
afterEach(() => vi.restoreAllMocks());
describe('read-only WhatsApp Cloud connection diagnostics', () => {
  it('verifies the configured phone number without sending a message', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: env.WHATSAPP_PHONE_NUMBER_ID }), { status: 200 }));
    const result = await checkWhatsAppCloudConnection({ env, fetchImpl });
    expect(result).toMatchObject({ ok: true, code: 'CONNECTED', httpStatus: 200, phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID });
    expect(result.message).toContain('No message was sent');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/' + env.WHATSAPP_PHONE_NUMBER_ID + '?fields=id');
    expect(init.method).toBe('GET'); expect(init.body).toBeUndefined();
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer synthetic-cloud-token');
    expect(JSON.stringify(result)).not.toContain('synthetic-cloud-token');
  });
  it('reports Meta HTTP 401 without exposing the token or response body', async () => {
    const fetchImpl = vi.fn(async () => new Response('secret provider detail', { status: 401 }));
    const result = await checkWhatsAppCloudConnection({ env, fetchImpl });
    expect(result).toMatchObject({ ok: false, code: 'META_AUTH_REJECTED', httpStatus: 401 });
    expect(JSON.stringify(result)).not.toMatch(/synthetic-cloud-token|secret provider detail/);
  });
  it('fails closed when the feature or credentials are not configured', async () => {
    const fetchImpl = vi.fn();
    const result = await checkWhatsAppCloudConnection({ env: { ...env, WHATSAPP_AUTOREPLY_ENABLED: 'false' }, fetchImpl });
    expect(result.code).toBe('NOT_CONFIGURED'); expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('does not treat a non-matching phone number response as a successful check', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: '999999999999999' }), { status: 200 }));
    expect(await checkWhatsAppCloudConnection({ env, fetchImpl })).toMatchObject({ ok: false, code: 'INVALID_RESPONSE' });
  });
  it('collapses network errors without leaking exception details', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('secret token leak'); });
    const result = await checkWhatsAppCloudConnection({ env, fetchImpl });
    expect(result).toMatchObject({ ok: false, code: 'NETWORK_ERROR' }); expect(JSON.stringify(result)).not.toContain('secret token leak');
  });
});
