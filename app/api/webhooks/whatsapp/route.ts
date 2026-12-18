import { NextResponse } from 'next/server';
import { readWhatsAppCloudConfig, isWhatsAppWebhookConfigured, isWhatsAppSendingReady } from '@/lib/whatsappCloud/config';
import { extractWhatsAppMessages, readBoundedRawBody, verifyWhatsAppSignature } from '@/lib/whatsappCloud/security';
import { processWhatsAppInbound } from '@/services/whatsapp/whatsapp.service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };

function getAppSecretSource(): 'WHATSAPP_META_APP_SECRET' | 'META_APP_SECRET' | 'missing' {
  if (process.env.WHATSAPP_META_APP_SECRET?.trim()) return 'WHATSAPP_META_APP_SECRET';
  if (process.env.META_APP_SECRET?.trim()) return 'META_APP_SECRET';
  return 'missing';
}

function getAppSecretCandidates(): Array<{ source: 'WHATSAPP_META_APP_SECRET' | 'META_APP_SECRET'; secret: string }> {
  const candidates: Array<{ source: 'WHATSAPP_META_APP_SECRET' | 'META_APP_SECRET'; secret: string }> = [];
  const whatsappSecret = process.env.WHATSAPP_META_APP_SECRET?.trim();
  const sharedMetaSecret = process.env.META_APP_SECRET?.trim();

  if (whatsappSecret) candidates.push({ source: 'WHATSAPP_META_APP_SECRET', secret: whatsappSecret });
  if (sharedMetaSecret && sharedMetaSecret !== whatsappSecret) {
    candidates.push({ source: 'META_APP_SECRET', secret: sharedMetaSecret });
  }
  return candidates;
}

export async function GET(request: Request) {
  const config = readWhatsAppCloudConfig();
  if (!isWhatsAppWebhookConfigured(config)) {
    console.error('[whatsapp-cloud] webhook verification unavailable', {
      verifyTokenConfigured: Boolean(config.webhookVerifyToken),
      appSecretConfigured: Boolean(config.appSecret),
      appSecretSource: getAppSecretSource()
    });
    return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
  }
  const url = new URL(request.url);
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');
  if (mode !== 'subscribe' || token !== config.webhookVerifyToken || !challenge) {
    console.warn('[whatsapp-cloud] webhook verification rejected', {
      modeValid: mode === 'subscribe',
      tokenMatched: token === config.webhookVerifyToken,
      challengePresent: Boolean(challenge)
    });
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE });
  }
  return new Response(challenge, { status: 200, headers: { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' } });
}

export async function POST(request: Request) {
  const config = readWhatsAppCloudConfig();
  const requestId = request.headers.get('x-vercel-id') ?? undefined;
  if (!isWhatsAppWebhookConfigured(config)) {
    console.error('[whatsapp-cloud] inbound webhook not configured', {
      verifyTokenConfigured: Boolean(config.webhookVerifyToken),
      appSecretConfigured: Boolean(config.appSecret),
      appSecretSource: getAppSecretSource(),
      requestId
    });
    return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
  }
  const raw = await readBoundedRawBody(request);
  if (raw === null) {
    console.error('[whatsapp-cloud] inbound webhook body rejected', { reason: 'unreadable_or_too_large', requestId });
    return NextResponse.json({ error: 'Payload too large or unreadable' }, { status: 413, headers: NO_STORE });
  }
  const signature = request.headers.get('x-hub-signature-256');
  const secretCandidates = getAppSecretCandidates();
  const matchedSecret = secretCandidates.find(({ secret }) => verifyWhatsAppSignature(raw, signature, secret));
  if (!matchedSecret) {
    const signatureFormatValid = Boolean(signature && /^sha256=[a-f0-9]{64}$/i.test(signature));
    console.error('[whatsapp-cloud] inbound webhook signature rejected', {
      reason: !signature ? 'missing' : signatureFormatValid ? 'mismatch' : 'malformed',
      signatureHeaderPresent: Boolean(signature),
      appSecretSourcesAvailable: secretCandidates.map(({ source }) => source),
      bodyBytes: raw.byteLength,
      requestId
    });
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE });
  }
  console.info('[whatsapp-cloud] inbound webhook signature accepted', {
    appSecretSource: matchedSecret.source,
    bodyBytes: raw.byteLength,
    requestId
  });
  let payload: unknown;
  try {
    const rawText = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    payload = JSON.parse(rawText);
  } catch {
    console.error('[whatsapp-cloud] inbound webhook payload invalid', { requestId });
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400, headers: NO_STORE });
  }
  const messages = extractWhatsAppMessages(payload);
  if (!isWhatsAppSendingReady(config)) {
    console.info('[whatsapp-cloud] inbound webhook received while auto-replies are disabled', {
      extractedMessages: messages.length,
      requestId
    });
    return NextResponse.json({ received: true, processed: 0, disabled: true }, { headers: NO_STORE });
  }
  // If a numeric Phone Number ID is saved, pre-filter on it. When it is absent
  // or malformed, processWhatsAppInbound resolves the real ID from the WABA list
  // and verifies each webhook event before any CRM write or reply.
  const matchingMessages = config.phoneNumberId
    ? messages.filter((message) => message.phoneNumberId === config.phoneNumberId)
    : messages;
  console.info('[whatsapp-cloud] inbound webhook batch', {
    extractedMessages: messages.length,
    prefilteredMessages: matchingMessages.length,
    phoneNumberIdMode: config.phoneNumberId ? 'configured' : 'waba-resolved',
    requestId
  });
  if (messages.length > 0 && matchingMessages.length === 0) {
    console.error('[whatsapp-cloud] inbound webhook phone number did not match production configuration', { requestId });
  }
  let processed = 0;
  let duplicates = 0;
  let reviewed = 0;
  try {
    for (const message of matchingMessages) {
      const outcome = await processWhatsAppInbound(message);
      if (outcome === 'processed') processed += 1;
      if (outcome === 'duplicate') duplicates += 1;
      if (outcome === 'reviewed') reviewed += 1;
    }
  } catch (error) {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    const errorCode = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code).slice(0, 40) : undefined;
    console.error('[whatsapp-cloud] webhook batch failed', { errorName, errorCode, requestId });
    return NextResponse.json({ received: false, retry: true }, { status: 503, headers: NO_STORE });
  }
  console.info('[whatsapp-cloud] inbound webhook processed', { processed, duplicates, reviewed, requestId });
  return NextResponse.json({ received: true, processed, duplicates, reviewed }, { headers: NO_STORE });
}
