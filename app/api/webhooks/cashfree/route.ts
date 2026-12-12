import { NextResponse } from 'next/server';
import { processCashfreeSandboxWebhook } from '@/services/payments/cashfree.service';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const MAX_WEBHOOK_BYTES = 64_000;
const NO_STORE = { 'Cache-Control': 'no-store' };

async function readRawBody(request: Request): Promise<string | null> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > MAX_WEBHOOK_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(part.value);
    }
  } catch {
    return null;
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(combined);
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const rawBody = await readRawBody(request);
  if (rawBody === null) return NextResponse.json({ error: 'Invalid webhook body' }, { status: 413, headers: NO_STORE });

  try {
    const result = await processCashfreeSandboxWebhook({
      rawBody,
      signature: request.headers.get('x-webhook-signature'),
      timestamp: request.headers.get('x-webhook-timestamp')
    });
    if (!result.ok) {
      const status = result.error === 'Invalid Cashfree webhook signature' ? 401 : result.status;
      return NextResponse.json({ error: result.error }, { status, headers: NO_STORE });
    }
    return NextResponse.json(result.value, { status: 200, headers: NO_STORE });
  } catch {
    // Cashfree should retry transient failures; never log the raw payload or credentials.
    return NextResponse.json({ error: 'Webhook processing temporarily unavailable' }, { status: 503, headers: NO_STORE });
  }
}
