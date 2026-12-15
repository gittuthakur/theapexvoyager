import { NextResponse } from "next/server";
import { readWhatsAppConfig } from "@/lib/whatsapp/config";
import { MAX_WEBHOOK_BYTES, parseWhatsAppWebhook, verifyMetaChallenge, verifyMetaSignature } from "@/lib/whatsapp/webhook";
import { processWhatsAppBusinessAppEcho, processWhatsAppInbound } from "@/services/whatsapp/whatsapp.service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const noStore = { "Cache-Control": "no-store" };

async function readRawBody(request: Request): Promise<{ ok: true; raw: string } | { ok: false; status: 400 | 413 }> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_WEBHOOK_BYTES) return { ok: false, status: 413 };
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_WEBHOOK_BYTES) {
          await reader.cancel().catch(() => {});
          return { ok: false, status: 413 };
        }
        chunks.push(value);
      }
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, raw: new TextDecoder().decode(bytes) };
  } catch {
    return { ok: false, status: 400 };
  }
}

/** Meta's subscription handshake. */
export async function GET(request: Request) {
  const config = readWhatsAppConfig();
  if (!config.verifyToken) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });
  const challenge = verifyMetaChallenge(new URL(request.url).searchParams, config.verifyToken);
  if (challenge === null) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: noStore });
  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain", ...noStore } });
}

/**
 * Coexistence Cloud API inbound messages and Business App echoes.
 * Signature verification always uses the exact raw payload. Tokens, PII and message bodies are never logged.
 */
export async function POST(request: Request) {
  const config = readWhatsAppConfig();
  if (!config.appSecret) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });

  const read = await readRawBody(request);
  if (!read.ok) return NextResponse.json({ error: read.status === 413 ? "Request body too large" : "Invalid request" }, { status: read.status, headers: noStore });
  if (!verifyMetaSignature(read.raw, request.headers.get("x-hub-signature-256"), config.appSecret)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 403, headers: noStore });
  }

  let body: unknown;
  try { body = JSON.parse(read.raw); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400, headers: noStore });
  }
  const parsed = parseWhatsAppWebhook(body);
  if (!parsed.ok) return NextResponse.json({ error: "Invalid payload" }, { status: 400, headers: noStore });
  if (!config.phoneNumberId) return NextResponse.json({ error: "WhatsApp number not configured" }, { status: 503, headers: noStore });

  let processed = 0;
  let duplicates = 0;
  try {
    for (const message of parsed.messages) {
      if (message.phoneNumberId !== config.phoneNumberId) continue;
      const result = await processWhatsAppInbound(message);
      if (result === "processed") processed += 1;
      else if (result === "duplicate") duplicates += 1;
      else if (result === "busy") throw new Error("WhatsApp webhook message is still processing");
    }
    for (const echo of parsed.echoes) {
      if (echo.phoneNumberId !== config.phoneNumberId) continue;
      await processWhatsAppBusinessAppEcho(echo);
      processed += 1;
    }
  } catch {
    // Return a retryable status without logging the customer payload or provider error.
    console.error("[api/webhooks/whatsapp] processing failed");
    return NextResponse.json({ received: false, retry: true }, { status: 502, headers: noStore });
  }
  return NextResponse.json({ received: true, processed, duplicates, ignored: parsed.ignored }, { headers: noStore });
}
