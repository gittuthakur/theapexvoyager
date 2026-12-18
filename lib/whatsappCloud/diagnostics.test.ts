import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkWhatsAppCloudConnection, subscribeWhatsAppWebhookApp } from './diagnostics';
const env = { WHATSAPP_AUTOREPLY_ENABLED: 'true', WHATSAPP_CLOUD_API_TOKEN: 'synthetic-cloud-token', WHATSAPP_PHONE_NUMBER_ID: '123456789012345', WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'synthetic-verify-token', WHATSAPP_META_APP_SECRET: 'synthetic-app-secret' };
afterEach(() => vi.restoreAllMocks());
describe('read-only WhatsApp Cloud connection diagnostics', () => {
  it('verifies the configured phone number without sending a message', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: env.WHATSAPP_PHONE_NUMBER_ID }), { status: 200 }));
    const result = await checkWhatsAppCloudConnection({ env, fetchImpl });
    expect(result).toMatchObject({ ok: true, code: 'CONNECTED', httpStatus: 200, phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID });
    expect(result.message.toLowerCase()).toContain('no message was sent');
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

describe('owner-triggered WhatsApp WABA webhook subscription', () => {
  const wabaEnv = { ...env, WHATSAPP_BUSINESS_ACCOUNT_ID: '1812934402958815', WHATSAPP_GRAPH_API_VERSION: 'v27.0' };

  it('verifies the Production phone belongs to the Messaging Account before subscribing the app', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: env.WHATSAPP_PHONE_NUMBER_ID }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    const result = await subscribeWhatsAppWebhookApp({ env: wabaEnv, fetchImpl });
    expect(result).toMatchObject({ ok: true, code: 'SUBSCRIBED', httpStatus: 200 });
    expect(result.message).toContain('No WhatsApp message was sent');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [phoneUrl, phoneInit] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(phoneUrl).toBe('https://graph.facebook.com/v27.0/1812934402958815/phone_numbers?fields=id,display_phone_number');
    expect(phoneInit.method).toBe('GET');
    const [subscribeUrl, subscribeInit] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(subscribeUrl).toBe('https://graph.facebook.com/v27.0/1812934402958815/subscribed_apps');
    expect(subscribeInit.method).toBe('POST');
    expect(subscribeInit.body).toBeUndefined();
    expect((subscribeInit.headers as Record<string, string>).Authorization).toBe('Bearer synthetic-cloud-token');
    expect(JSON.stringify(result)).not.toContain('synthetic-cloud-token');
  });

  it('fails closed and does not subscribe when the configured phone is not in this WABA', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: '999999999999999' }] }), { status: 200 }));
    const result = await subscribeWhatsAppWebhookApp({ env: wabaEnv, fetchImpl });
    expect(result.code).toBe('PHONE_NUMBER_MISMATCH');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1]).toMatchObject({ method: 'GET' });
  });

  it('reports missing WABA configuration without contacting Meta', async () => {
    const fetchImpl = vi.fn();
    const result = await subscribeWhatsAppWebhookApp({ env, fetchImpl });
    expect(result).toMatchObject({
      code: 'INVALID_CONFIGURATION',
      configFields: { accessToken: 'valid_format', phoneNumberId: 'valid_format', wabaId: 'missing' }
    });
    expect(result.message).toContain('WHATSAPP_BUSINESS_ACCOUNT_ID is missing');
    expect(fetchImpl).not.toHaveBeenCalled();
  });


  it('identifies a token format problem without revealing the token or contacting Meta', async () => {
    const fetchImpl = vi.fn();
    const result = await subscribeWhatsAppWebhookApp({
      env: { ...wabaEnv, WHATSAPP_CLOUD_API_TOKEN: 'synthetic token with whitespace' },
      fetchImpl
    });
    expect(result).toMatchObject({
      ok: false,
      code: 'INVALID_CONFIGURATION',
      configFields: { accessToken: 'invalid_format', phoneNumberId: 'valid_format', wabaId: 'valid_format' }
    });
    expect(result.message).toContain('WHATSAPP_CLOUD_API_TOKEN has an invalid format');
    expect(JSON.stringify(result)).not.toContain('synthetic token');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('identifies a public display number incorrectly used as the Phone Number ID', async () => {
    const fetchImpl = vi.fn();
    const result = await subscribeWhatsAppWebhookApp({
      env: { ...wabaEnv, WHATSAPP_PHONE_NUMBER_ID: '+91 73075 21100' },
      fetchImpl
    });
    expect(result).toMatchObject({
      ok: false,
      code: 'INVALID_CONFIGURATION',
      configFields: { accessToken: 'valid_format', phoneNumberId: 'invalid_format', wabaId: 'valid_format' }
    });
    expect(result.message).toContain('WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_BUSINESS_PHONE_NUMBER is missing or invalid');
    expect(JSON.stringify(result)).not.toContain('+91 73075 21100');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('resolves a malformed Phone Number ID from the WABA public display number before subscribing', async () => {
    const fallbackEnv = {
      ...wabaEnv,
      WHATSAPP_PHONE_NUMBER_ID: '+91 73075 21100',
      WHATSAPP_BUSINESS_PHONE_NUMBER: '+917307521100'
    };
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{ id: '1906385232743451', display_phone_number: '+91 73075 21100' }]
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    const result = await subscribeWhatsAppWebhookApp({ env: fallbackEnv, fetchImpl });
    expect(result).toMatchObject({ ok: true, code: 'SUBSCRIBED', phoneNumberId: '1906385232743451' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [lookupUrl, lookupInit] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(lookupUrl).toContain('/1812934402958815/phone_numbers?fields=id,display_phone_number');
    expect(lookupInit.method).toBe('GET');
    const [subscribeUrl, subscribeInit] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(subscribeUrl).toBe('https://graph.facebook.com/v27.0/1812934402958815/subscribed_apps');
    expect(subscribeInit.method).toBe('POST');
    expect(JSON.stringify(result)).not.toContain('synthetic-cloud-token');
  });

  it('does not attempt subscription when Meta denies WABA phone-list access', async () => {
    const fetchImpl = vi.fn(async () => new Response('private provider detail', { status: 403 }));
    const result = await subscribeWhatsAppWebhookApp({ env: wabaEnv, fetchImpl });
    expect(result).toMatchObject({ ok: false, code: 'META_PERMISSION_REJECTED', httpStatus: 403 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain('private provider detail');
  });

  it('reports subscription permission rejection without leaking the token', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: env.WHATSAPP_PHONE_NUMBER_ID }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response('private provider detail', { status: 403 }));
    const result = await subscribeWhatsAppWebhookApp({ env: wabaEnv, fetchImpl });
    expect(result).toMatchObject({ ok: false, code: 'META_PERMISSION_REJECTED', httpStatus: 403 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(result)).not.toMatch(/synthetic-cloud-token|private provider detail/);
  });
});
