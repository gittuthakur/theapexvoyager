import type { CashfreeConfig } from './config';

export class CashfreeApiError extends Error {
  constructor(public readonly status: number, public readonly providerCode?: string) {
    super('Cashfree API request failed');
    this.name = 'CashfreeApiError';
  }
}

export interface CashfreeCreateOrderResponse {
  order_id?: string;
  order_amount?: number | string;
  order_currency?: string;
  order_status?: string;
  payment_session_id?: string;
}

export interface CashfreePayment {
  cf_payment_id?: string | number;
  order_id?: string;
  order_amount?: number | string;
  order_currency?: string;
  payment_amount?: number | string;
  payment_currency?: string;
  payment_status?: string;
  payment_time?: string;
  payment_completion_time?: string;
  payment_message?: string;
}

async function requestCashfree<T>(config: CashfreeConfig, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(config.baseUrl + path, {
    ...init,
    cache: 'no-store',
    signal: init.signal ?? AbortSignal.timeout(12_000),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'x-api-version': config.apiVersion,
      'x-client-id': config.clientId,
      'x-client-secret': config.clientSecret,
      ...(init.headers ?? {})
    }
  });

  const bodyText = await response.text();
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = bodyText ? JSON.parse(bodyText) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    body = {};
  }

  if (!response.ok) {
    const code = typeof body.code === 'string' ? body.code : undefined;
    throw new CashfreeApiError(response.status, code);
  }
  return body as T;
}

export async function createCashfreeOrder(
  config: CashfreeConfig,
  input: {
    orderId: string;
    idempotencyKey: string;
    amount: number;
    customerId: string;
    customerName: string;
    customerEmail?: string;
    customerPhone: string;
    returnUrl: string;
    notifyUrl: string;
  }
): Promise<CashfreeCreateOrderResponse> {
  return requestCashfree<CashfreeCreateOrderResponse>(config, '/orders', {
    method: 'POST',
    headers: { 'x-idempotency-key': input.idempotencyKey },
    body: JSON.stringify({
      order_id: input.orderId,
      order_amount: input.amount,
      order_currency: 'INR',
      customer_details: {
        customer_id: input.customerId,
        customer_name: input.customerName,
        ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
        customer_phone: input.customerPhone
      },
      order_meta: {
        return_url: input.returnUrl,
        notify_url: input.notifyUrl
      },
      order_note: 'The Apex Voyager sandbox journey booking'
    })
  });
}

export async function getCashfreeOrderPayments(config: CashfreeConfig, orderId: string): Promise<CashfreePayment[]> {
  return requestCashfree<CashfreePayment[]>(config, '/orders/' + encodeURIComponent(orderId) + '/payments', { method: 'GET' });
}
