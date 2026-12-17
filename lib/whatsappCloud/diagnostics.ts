import { isWhatsAppSendingReady, readWhatsAppCloudConfig } from '@/lib/whatsappCloud/config';

export interface WhatsAppConnectionCheck {
  ok: boolean;
  code: 'CONNECTED' | 'NOT_CONFIGURED' | 'META_AUTH_REJECTED' | 'META_PERMISSION_REJECTED' | 'META_API_REJECTED' | 'NETWORK_ERROR' | 'INVALID_RESPONSE';
  httpStatus?: number;
  message: string;
  phoneNumberId?: string;
}

/** Read-only Meta Graph API phone-number lookup. It never sends a WhatsApp message or returns credentials. */
export async function checkWhatsAppCloudConnection(options: { env?: Readonly<Record<string, string | undefined>>; fetchImpl?: typeof fetch } = {}): Promise<WhatsAppConnectionCheck> {
  const config = readWhatsAppCloudConfig(options.env);
  if (!isWhatsAppSendingReady(config)) return { ok: false, code: 'NOT_CONFIGURED', message: 'WhatsApp Cloud settings are incomplete or auto-replies are disabled in this environment.' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const url = `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}?fields=id`;
    const response = await (options.fetchImpl ?? fetch)(url, { method: 'GET', redirect: 'error', signal: controller.signal, headers: { Authorization: `Bearer ${config.accessToken}` } });
    if (response.status === 401) return { ok: false, code: 'META_AUTH_REJECTED', httpStatus: 401, message: 'Meta rejected the WhatsApp Cloud API token (HTTP 401). Generate a valid token in Meta Business settings, update WHATSAPP_CLOUD_API_TOKEN in Vercel, and run this check again.' };
    if (response.status === 403) return { ok: false, code: 'META_PERMISSION_REJECTED', httpStatus: 403, message: 'Meta denied access to this phone number. Check the WhatsApp Business account and token permissions.' };
    if (!response.ok) return { ok: false, code: 'META_API_REJECTED', httpStatus: response.status, message: `Meta phone-number lookup failed (HTTP ${response.status}). Check the phone-number ID and WhatsApp Cloud API permissions.` };
    const body = await response.json().catch(() => null) as { id?: unknown } | null;
    if (!body || body.id !== config.phoneNumberId) return { ok: false, code: 'INVALID_RESPONSE', httpStatus: response.status, message: 'Meta returned an unexpected phone-number identity. No message was sent.' };
    return { ok: true, code: 'CONNECTED', httpStatus: response.status, phoneNumberId: config.phoneNumberId, message: 'Meta accepted the read-only phone-number lookup. No message was sent. An owner-approved test message is still needed to verify outbound messaging permission.' };
  } catch {
    return { ok: false, code: 'NETWORK_ERROR', message: controller.signal.aborted ? 'Meta connection check timed out. No message was sent.' : 'Meta connection check could not reach Graph API. No message was sent.' };
  } finally { clearTimeout(timer); }
}

export interface WhatsAppWabaSubscriptionResult {
  ok: boolean;
  code: 'SUBSCRIBED' | 'NOT_CONFIGURED' | 'INVALID_CONFIGURATION' | 'PHONE_NUMBER_MISMATCH' | 'META_AUTH_REJECTED' | 'META_PERMISSION_REJECTED' | 'META_API_REJECTED' | 'SUBSCRIPTION_REJECTED' | 'NETWORK_ERROR' | 'INVALID_RESPONSE';
  httpStatus?: number;
  message: string;
  configFields?: { accessToken: 'missing' | 'invalid_format' | 'valid_format'; phoneNumberId: 'missing' | 'invalid_format' | 'valid_format'; wabaId: 'missing' | 'invalid_format' | 'valid_format' };
}

/**
 * Owner-triggered WABA webhook subscription. It first proves that the configured
 * production Phone Number ID belongs to the selected Messaging Account/WABA.
 * Only then does it subscribe the app associated with the server-side Cloud API
 * token. It never sends a customer message and never returns credentials.
 */
export async function subscribeWhatsAppWebhookApp(options: {
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
} = {}): Promise<WhatsAppWabaSubscriptionResult> {
  const env = options.env ?? process.env;
  const config = readWhatsAppCloudConfig(env);
  const rawToken = env.WHATSAPP_CLOUD_API_TOKEN?.trim() ?? '';
  const rawPhoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '';
  const rawWabaId = env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim() ?? '';
  const wabaId = rawWabaId;
  const configFields = {
    accessToken: !rawToken ? 'missing' as const : config.accessToken ? 'valid_format' as const : 'invalid_format' as const,
    phoneNumberId: !rawPhoneNumberId ? 'missing' as const : config.phoneNumberId ? 'valid_format' as const : 'invalid_format' as const,
    wabaId: !rawWabaId ? 'missing' as const : /^\\d{5,30}$/.test(rawWabaId) ? 'valid_format' as const : 'invalid_format' as const
  };
  const invalidFields = Object.entries(configFields)
    .filter(([, state]) => state !== 'valid_format')
    .map(([key, state]) => {
      const label = key === 'accessToken' ? 'WHATSAPP_CLOUD_API_TOKEN' : key === 'phoneNumberId' ? 'WHATSAPP_PHONE_NUMBER_ID' : 'WHATSAPP_BUSINESS_ACCOUNT_ID';
      return label + (state === 'missing' ? ' is missing' : ' is present but has an invalid format');
    });
  if (invalidFields.length > 0) {
    return {
      ok: false,
      code: 'INVALID_CONFIGURATION',
      configFields,
      message: 'Production WhatsApp configuration preflight failed: ' + invalidFields.join('; ') + '. No request was sent to Meta. Secret values are not displayed.'
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const base = 'https://graph.facebook.com/' + config.graphVersion + '/';
  const call = async (url: string, method: 'GET' | 'POST') => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetchImpl(url, {
        method,
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
        headers: { Authorization: 'Bearer ' + config.accessToken }
      });
      const body = await response.json().catch(() => ({})) as Record<string, unknown>;
      return { ok: response.ok, status: response.status, body };
    } catch {
      return { ok: false, status: 0, body: {} as Record<string, unknown> };
    } finally {
      clearTimeout(timer);
    }
  };

  const phoneNumbers = await call(base + wabaId + '/phone_numbers?fields=id', 'GET');
  if (!phoneNumbers.ok) {
    if (phoneNumbers.status === 401) return { ok: false, code: 'META_AUTH_REJECTED', httpStatus: 401, message: 'Meta rejected the configured WhatsApp Cloud API token. No subscription change was made.' };
    if (phoneNumbers.status === 403) return { ok: false, code: 'META_PERMISSION_REJECTED', httpStatus: 403, message: 'Meta denied access to this Messaging Account/WABA. Check the System User WhatsApp Business Management permission. No subscription change was made.' };
    if (phoneNumbers.status === 0) return { ok: false, code: 'NETWORK_ERROR', message: 'The Meta phone-number ownership check could not reach Graph API. No subscription change was made.' };
    return { ok: false, code: 'META_API_REJECTED', httpStatus: phoneNumbers.status, message: 'Meta rejected the phone-number ownership check. No subscription change was made.' };
  }

  if (!Array.isArray(phoneNumbers.body.data)) {
    return { ok: false, code: 'INVALID_RESPONSE', httpStatus: phoneNumbers.status, message: 'Meta returned an unexpected phone-number list. No subscription change was made.' };
  }
  const phoneBelongsToWaba = phoneNumbers.body.data.some((item) =>
    Boolean(item) && typeof item === 'object' && String((item as Record<string, unknown>).id ?? '') === config.phoneNumberId
  );
  if (!phoneBelongsToWaba) {
    return { ok: false, code: 'PHONE_NUMBER_MISMATCH', httpStatus: phoneNumbers.status, message: 'The configured Production Phone Number ID is not listed under this Messaging Account/WABA. No subscription change was made.' };
  }

  const subscription = await call(base + wabaId + '/subscribed_apps', 'POST');
  if (!subscription.ok) {
    if (subscription.status === 401) return { ok: false, code: 'META_AUTH_REJECTED', httpStatus: 401, message: 'Meta rejected the configured WhatsApp Cloud API token during app subscription. No subscription change was confirmed.' };
    if (subscription.status === 403) return { ok: false, code: 'META_PERMISSION_REJECTED', httpStatus: 403, message: 'Meta denied the app subscription. The System User token needs WhatsApp Business Management access to this Messaging Account/WABA.' };
    if (subscription.status === 0) return { ok: false, code: 'NETWORK_ERROR', message: 'The app-subscription request could not reach Meta Graph API. Its result is unknown; check the subscription before retrying.' };
    return { ok: false, code: 'SUBSCRIPTION_REJECTED', httpStatus: subscription.status, message: 'Meta rejected the app-subscription request. Check the returned Graph API permissions and account status.' };
  }

  const accepted = subscription.body.success === true || subscription.body.success === 'true';
  if (!accepted) {
    return { ok: false, code: 'INVALID_RESPONSE', httpStatus: subscription.status, message: 'Meta did not return its expected success confirmation for the app subscription.' };
  }
  return {
    ok: true,
    code: 'SUBSCRIBED',
    httpStatus: subscription.status,
    message: 'Meta accepted the webhook app subscription for the verified Production phone number. No WhatsApp message was sent. Send one fresh personal WhatsApp message to confirm webhook delivery.'
  };
}
