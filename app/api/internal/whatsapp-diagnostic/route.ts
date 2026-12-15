import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { readWhatsAppCloudConfig } from '@/lib/whatsappCloud/config';
import { isAssistantReady } from '@/lib/assistant/config';
import { readWhatsAppAssistantConfig } from '@/lib/whatsappCloud/assistantConfig';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function authorized(request: Request, expected: string): boolean {
  const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!supplied || supplied.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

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
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    const error = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : undefined;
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
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Short-lived, Preview-only diagnostic endpoint. Remove after WABA subscription
 * has been verified. It never returns the bearer token or Meta app secret.
 */
export async function POST(request: Request) {
  const config = readWhatsAppCloudConfig();
  const expected = config.webhookVerifyToken;
  if (!expected || !authorized(request, expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }

  const wabaId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim();
  if (!config.accessToken || !config.phoneNumberId || !wabaId || !/^\d{5,30}$/.test(wabaId)) {
    return NextResponse.json({
      error: 'Missing WhatsApp Cloud configuration',
      hasAccessToken: Boolean(config.accessToken),
      hasPhoneNumberId: Boolean(config.phoneNumberId),
      hasWabaId: Boolean(wabaId),
      hasAppSecret: Boolean(config.appSecret),
      autoReplyEnabled: config.enabled,
      whatsappAiReady: isAssistantReady(readWhatsAppAssistantConfig())
    }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }

  const base = 'https://graph.facebook.com/' + config.graphVersion + '/';
  const [identity, subscribed, phones] = await Promise.all([
    graphRequest(base + 'me?fields=id,name', config.accessToken),
    graphRequest(base + wabaId + '/subscribed_apps', config.accessToken),
    graphRequest(base + wabaId + '/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status,platform_type', config.accessToken)
  ]);

  let subscribedApps = Array.isArray(subscribed.body.data) ? subscribed.body.data as Record<string, unknown>[] : [];
  let subscriptionAdded = false;
  let subscribeAttempt: { ok: boolean; status: number; error?: unknown } | undefined;

  if (identity.ok && subscribed.ok && !subscribedApps.length) {
    const result = await graphRequest(base + wabaId + '/subscribed_apps', config.accessToken, 'POST');
    subscriptionAdded = result.ok;
    subscribeAttempt = { ok: result.ok, status: result.status, error: result.error };
    if (result.ok) {
      const refreshed = await graphRequest(base + wabaId + '/subscribed_apps', config.accessToken);
      if (refreshed.ok && Array.isArray(refreshed.body.data)) {
        subscribedApps = refreshed.body.data as Record<string, unknown>[];
      }
    }
  }

  const phoneRows = Array.isArray(phones.body.data) ? phones.body.data as Record<string, unknown>[] : [];
  const phoneMatched = phoneRows.some((phone) => String(phone.id ?? '') === config.phoneNumberId);
  const currentAi = readWhatsAppAssistantConfig();

  return NextResponse.json({
    tokenValid: identity.ok,
    appIdentity: identity.ok ? identity.body : undefined,
    wabaReadable: subscribed.ok,
    wabaError: subscribed.error,
    subscribedApps: subscribedApps.map((item) => {
      const app = item.whatsapp_business_api_data && typeof item.whatsapp_business_api_data === 'object'
        ? item.whatsapp_business_api_data as Record<string, unknown>
        : item;
      return { id: app.id, name: app.name };
    }),
    subscriptionAdded,
    subscribeAttempt,
    phoneNumbersReadable: phones.ok,
    phoneNumbersError: phones.error,
    configuredPhoneNumberFoundInWaba: phoneMatched,
    phoneNumbers: phoneRows.map((phone) => ({
      id: phone.id,
      displayPhoneNumber: phone.display_phone_number,
      verifiedName: phone.verified_name,
      qualityRating: phone.quality_rating,
      codeVerificationStatus: phone.code_verification_status,
      platformType: phone.platform_type
    })),
    autoReplyEnabled: config.enabled,
    whatsappAiReady: isAssistantReady(currentAi)
  }, { headers: { 'Cache-Control': 'no-store' } });
}
