import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCashfreeOrder, getCashfreeOrderPayments } from './client';
import type { CashfreeConfig } from './config';

const config: CashfreeConfig = {
  environment: 'sandbox',
  baseUrl: 'https://sandbox.cashfree.com/pg',
  clientId: 'sandbox-client-id',
  clientSecret: 'sandbox-client-secret',
  apiVersion: '2026-01-01'
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Cashfree REST client', () => {
  it('creates an order against the sandbox host with API auth and an idempotency key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      order_id: 'TAVCF_TAV-AAAAAAAAAAAAAAAAAAAAAAAA',
      order_amount: 100,
      order_currency: 'INR',
      payment_session_id: 'session-test',
      order_status: 'ACTIVE'
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await createCashfreeOrder(config, {
      orderId: 'TAVCF_TAV-AAAAAAAAAAAAAAAAAAAAAAAA',
      idempotencyKey: '00000000-0000-5000-8000-000000000000',
      amount: 100,
      customerId: 'TAV-AAAAAAAAAAAAAAAAAAAAAAAA',
      customerName: 'Sandbox User',
      customerPhone: '9876543210',
      returnUrl: 'https://preview.example.test/internal/payments/cashfree',
      notifyUrl: 'https://preview.example.test/api/webhooks/cashfree'
    });

    expect(result.payment_session_id).toBe('session-test');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://sandbox.cashfree.com/pg/orders');
    expect((init.headers as Record<string, string>)['x-client-id']).toBe(config.clientId);
    expect((init.headers as Record<string, string>)['x-client-secret']).toBe(config.clientSecret);
    expect((init.headers as Record<string, string>)['x-api-version']).toBe('2026-01-01');
    expect((init.headers as Record<string, string>)['x-idempotency-key']).toBe('00000000-0000-5000-8000-000000000000');
    expect(JSON.parse(String(init.body)).order_amount).toBe(100);
  });

  it('fetches payments for one order from the Cashfree order-payments endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify([{ cf_payment_id: 'cf_1', payment_status: 'SUCCESS' }]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await getCashfreeOrderPayments(config, 'TAVCF_TAV-AAAAAAAAAAAAAAAAAAAAAAAA');
    expect(result[0].payment_status).toBe('SUCCESS');
    expect(fetchMock.mock.calls[0][0]).toBe('https://sandbox.cashfree.com/pg/orders/TAVCF_TAV-AAAAAAAAAAAAAAAAAAAAAAAA/payments');
  });

  it('does not leak provider error bodies into exceptions', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      message: 'private error detail',
      code: 'authentication_error'
    }), { status: 401, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getCashfreeOrderPayments(config, 'order_123')).rejects.toMatchObject({
      name: 'CashfreeApiError',
      status: 401,
      providerCode: 'authentication_error'
    });
    await expect(getCashfreeOrderPayments(config, 'order_123')).rejects.not.toThrow('private error detail');
  });
});
