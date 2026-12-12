import { beforeEach, describe, expect, it, vi } from 'vitest';

const processWebhookMock = vi.hoisted(() => vi.fn());
vi.mock('@/services/payments/cashfree.service', () => ({
  processCashfreeSandboxWebhook: processWebhookMock
}));

const { POST } = await import('./route');

describe('POST /api/webhooks/cashfree', () => {
  beforeEach(() => processWebhookMock.mockReset());

  it('passes the exact raw body and Cashfree signature headers to the verifier', async () => {
    const rawBody = '{"type":"PAYMENT_SUCCESS_WEBHOOK","data":{"order":{"order_id":"order_1"}}}';
    processWebhookMock.mockResolvedValue({ ok: true, value: { received: true, duplicateSafe: true } });

    const response = await POST(new Request('https://preview.example.test/api/webhooks/cashfree', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-signature': 'signed-body',
        'x-webhook-timestamp': '1797072000000'
      },
      body: rawBody
    }));

    expect(response.status).toBe(200);
    expect(processWebhookMock).toHaveBeenCalledWith({
      rawBody,
      signature: 'signed-body',
      timestamp: '1797072000000'
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('maps an invalid signature to 401 without returning provider details', async () => {
    processWebhookMock.mockResolvedValue({ ok: false, error: 'Invalid Cashfree webhook signature', status: 400 });
    const response = await POST(new Request('https://preview.example.test/api/webhooks/cashfree', {
      method: 'POST',
      headers: { 'x-webhook-signature': 'bad', 'x-webhook-timestamp': '1' },
      body: '{}'
    }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Invalid Cashfree webhook signature' });
  });

  it('rejects invalid UTF-8 before calling the payment service', async () => {
    const body = new Uint8Array([0xff, 0xfe, 0xfd]);
    const response = await POST(new Request('https://preview.example.test/api/webhooks/cashfree', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body
    }));
    expect(response.status).toBe(413);
    expect(processWebhookMock).not.toHaveBeenCalled();
  });

  it('rejects oversized webhook bodies before signature processing', async () => {
    const body = 'x'.repeat(64_001);
    const response = await POST(new Request('https://preview.example.test/api/webhooks/cashfree', {
      method: 'POST',
      body
    }));
    expect(response.status).toBe(413);
    expect(processWebhookMock).not.toHaveBeenCalled();
  });
});
