import { isWhatsAppSendingReady, readWhatsAppCloudConfig } from '@/lib/whatsappCloud/config';
import { resolveWhatsAppPhoneNumberId, WhatsAppPhoneNumberResolutionError } from '@/lib/whatsappCloud/phoneNumber';

function resolutionFailure(error: unknown, action: 'lookup' | 'subscription') {
  if (error instanceof WhatsAppPhoneNumberResolutionError) {
    if (error.code === 'META_AUTH_REJECTED') return { ok: false as const, code: 'META_AUTH_REJECTED' as const, httpStatus: 401, message: 'Meta rejected the saved WhatsApp Cloud API token (HTTP 401). No WhatsApp message was sent.' };
    if (error.code === 'META_PERMISSION_REJECTED') return { ok: false as const, code: 'META_PERMISSION_REJECTED' as const, httpStatus: 403, message: 'Meta denied access to the Messaging Account phone-number list. The System User token needs WhatsApp Business Management and Messaging permissions. No WhatsApp message was sent.' };
    if (error.code === 'PHONE_NUMBER_MISMATCH') return { ok: false as const, code: 'PHONE_NUMBER_MISMATCH' as const, httpStatus: error.httpStatus, message: 'Meta did not return exactly one phone number matching the configured Apex business number, or the saved Phone Number ID points to a different number. No subscription change or WhatsApp message was made.' };
    if (error.code === 'NOT_CONFIGURED') return { ok: false as const, code: 'NOT_CONFIGURED' as const, message: 'WhatsApp token, WABA ID, or business display number is missing or invalid. No request was sent to Meta.' };
    if (error.code === 'META_API_REJECTED') return { ok: false as const, code: 'META_API_REJECTED' as const, httpStatus: error.httpStatus, message: 'Meta rejected the WABA phone-number lookup. No WhatsApp message was sent.' };
    if (error.code === 'INVALID_RESPONSE') return { ok: false as const, code: 'INVALID_RESPONSE' as const, httpStatus: error.httpStatus, message: 'Meta returned an unexpected phone-number list. No WhatsApp message was sent.' };
  }
  return { ok: false as const, code: 'NETWORK_ERROR' as const, message: action === 'subscription' ? 'Meta could not be reached to verify the phone number. No subscription change was made.' : 'Meta could not be reached for the read-only phone-number check. No WhatsApp message was sent.' };
}

export interface WhatsAppConnectionCheck {
  ok: boolean;
  code: 'CONNECTED' | 'NOT_CONFIGURED' | 'META_AUTH_REJECTED' | 'META_PERMISSION_REJECTED' | 'META_API_REJECTED' | 'NETWORK_ERROR' | 'INVALID_RESPONSE' | 'PHONE_NUMBER_MISMATCH';
  httpStatus?: number;
  message: string;
  phoneNumberId?: string;
}

/** Read-only Meta Graph API lookup. Resolves the Phone Number ID from the WABA display number when the saved ID is malformed. */
export async function checkWhatsAppCloudConnection(options: { env?: Readonly<Record<string, string | undefined>>; fetchImpl?: typeof fetch } = {}): Promise<WhatsAppConnectionCheck> {
  const config = readWhatsAppCloudConfig(options.env);
  if (!isWhatsAppSendingReady(config)) return { ok: false, code: 'NOT_CONFIGURED', message: 'WhatsApp Cloud settings are incomplete or auto-replies are disabled in this environment.' };

  let phoneNumberId: string;
  try {
    phoneNumberId = await resolveWhatsAppPhoneNumberId(config, { fetchImpl: options.fetchImpl, forceRefresh: true });
  } catch (error) {
    return resolutionFailure(error, 'lookup');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const url = 'https://graph.facebook.com/' + config.graphVersion + '/' + phoneNumberId + '?fields=id';
    const response = await (options.fetchImpl ?? fetch)(url, { method: 'GET', redirect: 'error', signal: controller.signal, headers: { Authorization: 'Bearer ' + config.accessToken } });
    if (response.status === 401) return { ok: false, code: 'META_AUTH_REJECTED', httpStatus: 401, message: 'Meta rejected the WhatsApp Cloud API token (HTTP 401). No message was sent.' };
    if (response.status === 403) return { ok: false, code: 'META_PERMISSION_REJECTED', httpStatus: 403, message: 'Meta denied access to the resolved phone number. Check WhatsApp Business Management and Messaging permissions.' };
    if (!response.ok) return { ok: false, code: 'META_API_REJECTED', httpStatus: response.status, message: 'Meta phone-number lookup failed (HTTP ' + response.status + '). No message was sent.' };
    const body = await response.json().catch(() => null) as { id?: unknown } | null;
    if (!body || body.id !== phoneNumberId) return { ok: false, code: 'INVALID_RESPONSE', httpStatus: response.status, message: 'Meta returned an unexpected phone-number identity. No message was sent.' };
    return { ok: true, code: 'CONNECTED', httpStatus: response.status, phoneNumberId, message: 'Meta accepted the resolved Phone Number ID for the Apex business number. Read-only check complete; no message was sent.' };
  } catch {
    return { ok: false, code: 'NETWORK_ERROR', message: controller.signal.aborted ? 'Meta connection check timed out. No message was sent.' : 'Meta connection check could not reach Graph API. No message was sent.' };
  } finally { clearTimeout(timer); }
}

export interface WhatsAppWabaSubscriptionResult {
  ok: boolean;
  code: 'SUBSCRIBED' | 'NOT_CONFIGURED' | 'INVALID_CONFIGURATION' | 'PHONE_NUMBER_MISMATCH' | 'META_AUTH_REJECTED' | 'META_PERMISSION_REJECTED' | 'META_API_REJECTED' | 'SUBSCRIPTION_REJECTED' | 'NETWORK_ERROR' | 'INVALID_RESPONSE';
  httpStatus?: number;
  message: string;
  phoneNumberId?: string;
  configFields?: {
    accessToken: 'missing' | 'invalid_format' | 'valid_format';
    phoneNumberId: 'missing' | 'invalid_format' | 'valid_format' | 'resolved_from_waba';
    wabaId: 'missing' | 'invalid_format' | 'valid_format';
    businessPhoneNumber: 'missing' | 'invalid_format' | 'valid_format';
  };
}

/**
 * Owner-triggered WABA webhook subscription. It resolves the real Phone Number ID
 * by matching the configured public business number against Meta's WABA phone list,
 * verifies any saved numeric ID agrees, then subscribes the app. No customer message
 * is sent and no credential value is returned.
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
  const rawBusinessNumber = env.WHATSAPP_BUSINESS_PHONE_NUMBER?.trim() ?? '';

  const accessTokenState = !rawToken ? 'missing' as const : config.accessToken ? 'valid_format' as const : 'invalid_format' as const;
  const wabaIdState = !rawWabaId ? 'missing' as const : config.businessAccountId ? 'valid_format' as const : 'invalid_format' as const;
  const businessPhoneState = !rawBusinessNumber ? 'missing' as const : config.businessPhoneNumber ? 'valid_format' as const : 'invalid_format' as const;
  const phoneIdState = config.phoneNumberId
    ? 'valid_format' as const
    : config.businessAccountId && config.businessPhoneNumber
      ? 'resolved_from_waba' as const
      : !rawPhoneNumberId && !rawBusinessNumber ? 'missing' as const : 'invalid_format' as const;

  const configFields = {
    accessToken: accessTokenState,
    phoneNumberId: phoneIdState,
    wabaId: wabaIdState,
    businessPhoneNumber: businessPhoneState
  };

  const invalidFields: string[] = [];
  if (accessTokenState !== 'valid_format') invalidFields.push('WHATSAPP_CLOUD_API_TOKEN ' + (accessTokenState === 'missing' ? 'is missing' : 'has an invalid format'));
  if (phoneIdState !== 'valid_format' && phoneIdState !== 'resolved_from_waba') invalidFields.push('WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_BUSINESS_PHONE_NUMBER is missing or invalid');
  if (wabaIdState !== 'valid_format') invalidFields.push('WHATSAPP_BUSINESS_ACCOUNT_ID ' + (wabaIdState === 'missing' ? 'is missing' : 'has an invalid format'));
  if (configFields.businessPhoneNumber === 'invalid_format' || (phoneIdState === 'resolved_from_waba' && businessPhoneState !== 'valid_format')) invalidFields.push('WHATSAPP_BUSINESS_PHONE_NUMBER has an invalid format');

  if (invalidFields.length > 0) {
    return {
      ok: false,
      code: 'INVALID_CONFIGURATION',
      configFields,
      message: invalidFields.join('; ') + '. No request was sent to Meta. Secret values are not displayed.'
    };
  }

  let phoneNumberId: string;
  try {
    phoneNumberId = await resolveWhatsAppPhoneNumberId(config, { fetchImpl: options.fetchImpl, forceRefresh: true });
  } catch (error) {
    const failure = resolutionFailure(error, 'subscription');
    return { ...failure, code: failure.code === 'CONNECTED' ? 'INVALID_RESPONSE' : failure.code } as WhatsAppWabaSubscriptionResult;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await (options.fetchImpl ?? fetch)('https://graph.facebook.com/' + config.graphVersion + '/' + config.businessAccountId + '/subscribed_apps', {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      headers: { Authorization: 'Bearer ' + config.accessToken }
    });
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      if (response.status === 401) return { ok: false, code: 'META_AUTH_REJECTED', httpStatus: 401, phoneNumberId, message: 'Meta rejected the configured WhatsApp Cloud API token during app subscription. No subscription was confirmed.' };
      if (response.status === 403) return { ok: false, code: 'META_PERMISSION_REJECTED', httpStatus: 403, phoneNumberId, message: 'Meta denied the app subscription. The System User token needs WhatsApp Business Management permission for this Messaging Account/WABA.' };
      return { ok: false, code: 'SUBSCRIPTION_REJECTED', httpStatus: response.status, phoneNumberId, message: 'Meta rejected the WABA app-subscription request (HTTP ' + response.status + ').' };
    }

    if (!(body.success === true || body.success === 'true')) {
      return { ok: false, code: 'INVALID_RESPONSE', httpStatus: response.status, phoneNumberId, message: 'Meta did not return its expected success confirmation for the app subscription.' };
    }
    return {
      ok: true,
      code: 'SUBSCRIBED',
      httpStatus: response.status,
      phoneNumberId,
      message: 'Meta accepted the webhook app subscription for the verified Apex business number. No WhatsApp message was sent. Send one fresh personal WhatsApp message to confirm webhook delivery.'
    };
  } catch {
    return { ok: false, code: 'NETWORK_ERROR', phoneNumberId, message: controller.signal.aborted ? 'Meta app-subscription request timed out. Check the WABA subscription before retrying.' : 'Meta app-subscription request could not reach Graph API. Check the WABA subscription before retrying.' };
  } finally {
    clearTimeout(timer);
  }
}
