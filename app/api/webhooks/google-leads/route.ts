import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { captureLead } from '@/services/leads/lead.service';
import { normalizeGoogleLead, GOOGLE_WEBHOOK_MAX_BYTES } from '@/lib/googleLeads';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const NO_STORE = { 'Cache-Control': 'no-store' };

function equalSecret(received: unknown, expected: string): boolean {
  if (typeof received !== 'string' || received.length > 512) return false;
  const a = Buffer.from(received, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > GOOGLE_WEBHOOK_MAX_BYTES) return null;
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (reader) {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > GOOGLE_WEBHOOK_MAX_BYTES) {
          await reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(part.value);
      }
    }
  } catch {
    return null;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Google Ads Lead Form webhook.
 * - GOOGLE_ADS_LEAD_FORM_WEBHOOK_KEY is compared in constant time.
 * - lead_id is SHA-256 hashed for canonical Lead legacyRef idempotency.
 * - gclid and campaign/form identifiers are retained in internal Google provenance.
 * - Google test payloads are explicitly tagged and never counted as real bookings.
 * No customer payloads, keys or contact details are logged.
 */
export async function POST(request: Request) {
  const expectedKey = process.env.GOOGLE_ADS_LEAD_FORM_WEBHOOK_KEY?.trim();
  if (!expectedKey) {
    return NextResponse.json({ message: 'Google Ads lead webhook is not configured' }, { status: 503, headers: NO_STORE });
  }

  const raw = await readBody(request);
  if (raw === null) {
    return NextResponse.json({ message: 'Request body is too large or invalid' }, { status: 413, headers: NO_STORE });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ message: 'Invalid JSON payload' }, { status: 400, headers: NO_STORE });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ message: 'Invalid lead payload' }, { status: 400, headers: NO_STORE });
  }

  const record = body as Record<string, unknown>;
  if (!equalSecret(record.google_key, expectedKey)) {
    return NextResponse.json({ message: 'Invalid webhook key' }, { status: 403, headers: NO_STORE });
  }

  const normalized = normalizeGoogleLead(record);
  if (!normalized) {
    return NextResponse.json({ message: 'Missing or invalid lead data' }, { status: 400, headers: NO_STORE });
  }

  try {
    const saved = await captureLead(normalized.payload, 'google-ads-lead-form', { allowGoogle: true });
    if (!saved.ok) {
      return NextResponse.json({ message: 'Lead data failed validation' }, { status: 400, headers: NO_STORE });
    }
    return NextResponse.json({ received: true }, { status: 200, headers: NO_STORE });
  } catch {
    console.error(JSON.stringify({ event: 'GOOGLE_LEAD_WEBHOOK_SAVE_FAILURE' }));
    return NextResponse.json({ message: 'Temporary CRM error; retry delivery' }, { status: 503, headers: NO_STORE });
  }
}
