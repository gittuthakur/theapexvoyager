import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  checkWhatsAppCloudConnection: vi.fn(),
  subscribeWhatsAppWebhookApp: vi.fn()
}));

vi.mock('@/lib/adminGuard', () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock('@/lib/whatsappCloud/diagnostics', () => ({
  checkWhatsAppCloudConnection: mocks.checkWhatsAppCloudConnection,
  subscribeWhatsAppWebhookApp: mocks.subscribeWhatsAppWebhookApp
}));

const { POST } = await import('./route');

function request(body?: unknown) {
  return new Request('https://www.theapexvoyager.in/api/internal/agents/readiness/whatsapp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

describe('owner WhatsApp readiness endpoint', () => {
  beforeEach(() => {
    mocks.requireAdmin.mockReset().mockResolvedValue({ identity: { role: 'OWNER' } });
    mocks.checkWhatsAppCloudConnection.mockReset().mockResolvedValue({ ok: true, code: 'CONNECTED', message: 'read only' });
    mocks.subscribeWhatsAppWebhookApp.mockReset().mockResolvedValue({ ok: true, code: 'SUBSCRIBED', message: 'subscribed' });
  });

  it('requires Owner authorization before calling any WhatsApp diagnostic', async () => {
    mocks.requireAdmin.mockResolvedValue({ response: new Response('Forbidden', { status: 403 }) });
    const response = await POST(request({ action: 'subscribe' }));
    expect(response.status).toBe(403);
    expect(mocks.subscribeWhatsAppWebhookApp).not.toHaveBeenCalled();
    expect(mocks.checkWhatsAppCloudConnection).not.toHaveBeenCalled();
  });

  it('keeps the existing read-only connection check as the default action', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, code: 'CONNECTED' });
    expect(mocks.checkWhatsAppCloudConnection).toHaveBeenCalledOnce();
    expect(mocks.subscribeWhatsAppWebhookApp).not.toHaveBeenCalled();
  });

  it('runs the WABA subscription only for the explicit owner action', async () => {
    const response = await POST(request({ action: 'subscribe' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, code: 'SUBSCRIBED' });
    expect(mocks.subscribeWhatsAppWebhookApp).toHaveBeenCalledOnce();
    expect(mocks.checkWhatsAppCloudConnection).not.toHaveBeenCalled();
  });
});
