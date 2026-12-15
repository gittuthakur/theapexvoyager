import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from './route';

const TOKEN = 'synthetic-cloud-token-never-returned';
const DIAGNOSTIC_SECRET = 'synthetic-diagnostic-secret-never-returned';
const WABA_ID = '1681763560351154';
const APP_ID = '1767573931123489';
const PHONE_ID = '1611507132039416';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function request(secret = DIAGNOSTIC_SECRET): Request {
  return new Request('https://preview.example.test/api/internal/whatsapp-diagnostic', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + secret }
  });
}

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('WHATSAPP_DIAGNOSTIC_SECRET', DIAGNOSTIC_SECRET);
  vi.stubEnv('WHATSAPP_BUSINESS_ACCOUNT_ID', WABA_ID);
  vi.stubEnv('WHATSAPP_META_APP_ID', APP_ID);
  vi.stubEnv('WHATSAPP_WEBHOOK_VERIFY_TOKEN', 'synthetic-verify-token');
  vi.stubEnv('WHATSAPP_META_APP_SECRET', 'synthetic-meta-app-secret');
  vi.stubEnv('WHATSAPP_CLOUD_API_TOKEN', TOKEN);
  vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', PHONE_ID);
  vi.stubEnv('WHATSAPP_GRAPH_API_VERSION', 'v27.0');
  vi.stubEnv('WHATSAPP_AUTOREPLY_ENABLED', 'true');
  vi.stubEnv('WHATSAPP_AI_MODE', 'on');
  vi.stubEnv('OPENAI_API_KEY', 'synthetic-openai-key');
  vi.stubEnv('AI_ASSISTANT_DAILY_REQUEST_LIMIT', '10');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Preview WhatsApp WABA diagnostic', () => {
  it('subscribes the CRM app when another app is already subscribed', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ data: [{ id: '111111111111111', name: 'Another App' }] }))
      .mockResolvedValueOnce(json({ data: [{ id: PHONE_ID, display_phone_number: '+1 555 639 8569' }] }))
      .mockResolvedValueOnce(json({ success: true }))
      .mockResolvedValueOnce(json({ data: [
        { id: '111111111111111', name: 'Another App' },
        { id: APP_ID, name: 'The Apex Voyager CRM' }
      ] }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      graphApiReadable: true,
      configuredPhoneNumberFoundInWaba: true,
      configuredAppId: APP_ID,
      currentAppSubscribed: true,
      subscriptionAdded: true,
      autoReplyEnabled: true,
      whatsappAiReady: true
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[2][0]).toBe(`https://graph.facebook.com/v27.0/${WABA_ID}/subscribed_apps`);
    expect(fetchMock.mock.calls[2][1]).toMatchObject({ method: 'POST' });
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(TOKEN);
    expect(serialized).not.toContain(DIAGNOSTIC_SECRET);
    expect(serialized).not.toContain('synthetic-meta-app-secret');
  });

  it('does not POST again when the CRM app is already subscribed', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ data: [{ whatsapp_business_api_data: { id: APP_ID, name: 'The Apex Voyager CRM' } }] }))
      .mockResolvedValueOnce(json({ data: [{ id: PHONE_ID }] }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.currentAppSubscribed).toBe(true);
    expect(body.subscriptionAdded).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not subscribe a WABA when the configured phone number is not part of it', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ data: [] }))
      .mockResolvedValueOnce(json({ data: [{ id: '999999999999999' }] }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.configuredPhoneNumberFoundInWaba).toBe(false);
    expect(body.subscriptionAdded).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects unauthorized and production calls without contacting Meta', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const badAuth = await POST(request('wrong-secret'));
    expect(badAuth.status).toBe(401);

    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NODE_ENV', 'production');
    const production = await POST(request());
    expect(production.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
