import { NextResponse } from 'next/server';
import { readWhatsAppCloudConfig, isWhatsAppWebhookConfigured, isWhatsAppSendingReady } from '@/lib/whatsappCloud/config';
import { extractWhatsAppMessages, readBoundedRawBody, verifyWhatsAppSignature } from '@/lib/whatsappCloud/security';
import { processWhatsAppInbound } from '@/services/whatsapp/whatsapp.service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
  const config = readWhatsAppCloudConfig();
  if (!isWhatsAppWebhookConfigured(config)) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
  const url = new URL(request.url);
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');
  if (mode !== 'subscribe' || token !== config.webhookVerifyToken || !challenge) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE });
  }
  return new Response(challenge, { status: 200, headers: { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' } });
}

export async function POST(request: Request) {
  const config = readWhatsAppCloudConfig();
  if (!isWhatsAppWebhookConfigured(config)) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
  const raw = await readBoundedRawBody(request);
  if (raw === null) return NextResponse.json({ error: 'Payload too large or unreadable' }, { status: 413, headers: NO_STORE });
  if (!verifyWhatsAppSignature(raw, request.headers.get('x-hub-signature-256'), config.appSecret!)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE });
  }
  let payload: unknown;
  try {
    const rawText = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    payload = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400, headers: NO_STORE });
  }
  const messages = extractWhatsAppMessages(payload);
  if (!isWhatsAppSendingReady(config)) {
    console.info('[whatsapp-cloud] inbound webhook received while auto-replies are disabled');
    return NextResponse.json({ received: true, processed: 0, disabled: true }, { headers: NO_STORE });
  }
  const matchingMessages = messages.filter((message) => message.phoneNumberId === config.phoneNumberId);
  console.info('[whatsapp-cloud] inbound webhook batch', { extractedMessages: messages.length, matchingPhoneNumber: matchingMessages.length });
  let processed = 0;
  let duplicates = 0;
  try {
    for (const message of matchingMessages) {
      const outcome = await processWhatsAppInbound(message);
      if (outcome === 'processed') processed += 1;
      if (outcome === 'duplicate') duplicates += 1;
    }
  } catch (error) {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    const errorCode = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code).slice(0, 40) : undefined;
    console.error('[whatsapp-cloud] webhook batch failed', { errorName, errorCode });
    return NextResponse.json({ received: false, retry: true }, { status: 503, headers: NO_STORE });
  }
  console.info('[whatsapp-cloud] inbound webhook processed', { processed, duplicates });
  return NextResponse.json({ received: true, processed, duplicates }, { headers: NO_STORE });
}
