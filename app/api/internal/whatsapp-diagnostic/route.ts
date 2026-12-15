import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { readWhatsAppCloudConfig } from '@/lib/whatsappCloud/config';
import { requireInternalDevAccess } from '@/lib/internalRouteGuard';
import { isAssistantReady } from '@/lib/assistant/config';
import { readWhatsAppAssistantConfig } from '@/lib/whatsappCloud/assistantConfig';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' };

function authorized(request: Request, expected: string): boolean {
  const supplied = request.headers.get('authorization')?.replace(/^Bearer\\s+/i, '') ?? '';
  if (!supplied || supplied.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

type GraphError = { code?: unknown; error_subcode?: unknown; type?: unknown; message?: unknown };
type GraphBody = Record<string, unknown> & { data?: unknown; error?: GraphError };

async function graphRequest(url: string, token: string, method: 'GET' | 'POST' = 'GET') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, {
      method,
      headers: { Authorization: 'Bearer ' + token },
      signal: controller.signal,
      cache: 'no-store',
      redirect: 'error'
    });
    const body = await response.json().catch(() => ({})) as GraphBody;
    const error = body.error;
    return {
      ok: response.ok,
      status: response.status,
      body,
      error: error ? {
        code: error.code,
        subcode: error.error_subcode,
        type: error.type,
        message: typeof error.message === 'string' ? error.message.slice(0, 300) : undefined
      } : undefined
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: {} as GraphBody,
      error: { message: error instanceof Error ? error.message.slice(0, 200) : 'Graph request failed' }
    };
  } finally {
    clearTimeout(timer);
  }
}

function appIdFromSubscription(item: Record<string, unknown>): string {
  const nested = item.whatsapp_business_api_data && typeof item.whatsapp_business_api_data === 'object'
    ? item.whatsapp_business_api_data as Record<string, unknown>
    : item;
  return String(nested.id ?? '');
}

/**
 * Short-lived, Preview-only diagnostic endpoint. It verifies the exact CRM app
 * subscription for the test WABA and can create it when absent. It never
 * returns a bearer token or Meta app secret.
 */
export async function POST(request: Request) {
  const isPreview = process.env.VERCEL_ENV === 'preview';
  // Preview can run the secured test-WABA diagnostic. Local development keeps
  // the established internal-route gate. Every production deployment returns 404.
  if (!isPreview && process.env.NODE_ENV !== 'test') {
    const denied = requireInternalDevAccess();
    if (denied) return denied;
  }
  const config = readWhatsAppCloudConfig();
  const expected = process.env.WHATSAPP_DIAGNOSTIC_SECRET?.trim();
  if (!expected || !authorized(request, expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
  }

  const wabaId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim();
  const appId = process.env.WHATSAPP_META_APP_ID?.trim();
  if (!config.accessToken || !config.phoneNumberId || !wabaId || !/^\\d{5,30}$/.test(wabaId) ||
      !appId || !/^\\d{5,30}$/.test(appId)) {
    return NextResponse.json({
      error: 'Missing WhatsApp Cloud configuration',
      hasAccessToken: Boolean(config.accessToken),
      hasPhoneNumberId: Boolean(config.phoneNumberId),
      hasWabaId: Boolean(wabaId),
      hasMetaAppId: Boolean(appId),
      hasAppSecret: Boolean(config.appSecret),
      autoReplyEnabled: config.enabled,
      whatsappAiReady: isAssistantReady(readWhatsAppAssistantConfig())
    }, { status: 503, headers: NO_STORE });
  }

  const base = 'https://graph.facebook.com/' + config.graphVersion + '/';
  const [subscribed, phones] = await Promise.all([
    graphRequest(base + wabaId + '/subscribed_apps', config.accessToken),
    graphRequest(base + wabaId + '/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status,platform_type', config.accessToken)
  ]);

  let subscribedApps = Array.isArray(subscribed.body.data)
    ? subscribed.body.data.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    : [];
  const phoneRows = Array.isArray(phones.body.data)
    ? phones.body.data.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    : [];
  const phoneMatched = phoneRows.some((phone) => String(phone.id ?? '') === config.phoneNumberId);
  let currentAppSubscribed = subscribedApps.some((item) => appIdFromSubscription(item) === appId);
  let subscriptionAdded = false;
  let subscribeAttempt: { ok: boolean; status: number; error?: unknown } | undefined;

  // A different app being subscribed to this WABA must not be mistaken for
  // the CRM app subscription. Subscribe this exact app only when the configured
  // test phone number is confirmed to belong to this WABA.
  if (subscribed.ok && phones.ok && phoneMatched && !currentAppSubscribed) {
    const result = await graphRequest(base + wabaId + '/subscribed_apps', config.accessToken, 'POST');
    subscriptionAdded = result.ok;
    subscribeAttempt = { ok: result.ok, status: result.status, error: result.error };
    if (result.ok) {
      const refreshed = await graphRequest(base + wabaId + '/subscribed_apps', config.accessToken);
      if (refreshed.ok && Array.isArray(refreshed.body.data)) {
        subscribedApps = refreshed.body.data.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
        currentAppSubscribed = subscribedApps.some((item) => appIdFromSubscription(item) === appId);
      }
    }
  }

  const currentAi = readWhatsAppAssistantConfig();
  return NextResponse.json({
    graphApiReadable: subscribed.ok && phones.ok,
    wabaReadable: subscribed.ok,
    wabaError: subscribed.error,
    phoneNumbersReadable: phones.ok,
    phoneNumbersError: phones.error,
    configuredPhoneNumberFoundInWaba: phoneMatched,
    subscribedApps: subscribedApps.map((item) => {
      const nested = item.whatsapp_business_api_data && typeof item.whatsapp_business_api_data === 'object'
        ? item.whatsapp_business_api_data as Record<string, unknown>
        : item;
      return { id: nested.id, name: nested.name };
    }),
    configuredAppId: appId,
    currentAppSubscribed,
    subscriptionAdded,
    subscribeAttempt,
    autoReplyEnabled: config.enabled,
    whatsappAiReady: isAssistantReady(currentAi)
  }, { headers: NO_STORE });
}
