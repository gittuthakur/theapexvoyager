import { createHmac, timingSafeEqual } from 'node:crypto';
import { sanitizeWhatsAppReferral, type WhatsAppReferral } from '@/lib/metaWhatsAppReferral';

export const MAX_WHATSAPP_WEBHOOK_BYTES = 256_000;

export async function readBoundedRawBody(request: Request, maxBytes = MAX_WHATSAPP_WEBHOOK_BYTES): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(value);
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
  return bytes;
}

export function verifyWhatsAppSignature(rawBody: string | Uint8Array, signature: string | null, appSecret: string): boolean {
  if (!signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = 'sha256=' + createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const suppliedBytes = Buffer.from(signature.toLowerCase(), 'utf8');
  const expectedBytes = Buffer.from(expected, 'utf8');
  return suppliedBytes.length === expectedBytes.length && timingSafeEqual(suppliedBytes, expectedBytes);
}

export interface WhatsAppInboundMessage {
  id: string;
  from: string;
  timestamp?: string;
  type: string;
  text: string;
  profileName?: string;
  phoneNumberId: string;
  referral?: WhatsAppReferral;
}

function safeText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 2000) : undefined;
}

export function extractWhatsAppMessages(payload: unknown): WhatsAppInboundMessage[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const root = payload as Record<string, unknown>;
  if (root.object !== 'whatsapp_business_account' || !Array.isArray(root.entry)) return [];
  const messages: WhatsAppInboundMessage[] = [];
  for (const entryValue of root.entry) {
    if (!entryValue || typeof entryValue !== 'object') continue;
    const entry = entryValue as Record<string, unknown>;
    if (!Array.isArray(entry.changes)) continue;
    for (const changeValue of entry.changes) {
      if (!changeValue || typeof changeValue !== 'object') continue;
      const change = changeValue as Record<string, unknown>;
      if (change.field !== 'messages' || !change.value || typeof change.value !== 'object') continue;
      const value = change.value as Record<string, unknown>;
      const metadata = value.metadata && typeof value.metadata === 'object' ? value.metadata as Record<string, unknown> : {};
      const phoneNumberId = typeof metadata.phone_number_id === 'string' ? metadata.phone_number_id : '';
      const contacts = Array.isArray(value.contacts) ? value.contacts : [];
      const names = new Map<string, string>();
      for (const c of contacts) {
        if (!c || typeof c !== 'object') continue;
        const contact = c as Record<string, unknown>;
        const waId = typeof contact.wa_id === 'string' ? contact.wa_id : '';
        const profile = contact.profile && typeof contact.profile === 'object' ? contact.profile as Record<string, unknown> : {};
        const name = safeText(profile.name);
        if (waId && name) names.set(waId, name.slice(0, 200));
      }
      if (!Array.isArray(value.messages)) continue;
      for (const messageValue of value.messages) {
        if (!messageValue || typeof messageValue !== 'object') continue;
        const message = messageValue as Record<string, unknown>;
        const id = typeof message.id === 'string' ? message.id : '';
        const from = typeof message.from === 'string' ? message.from : '';
        const type = typeof message.type === 'string' ? message.type : '';
        if (!id || !/^\d{7,15}$/.test(from) || !phoneNumberId) continue;
        let text = '';
        if (type === 'text' && message.text && typeof message.text === 'object') {
          text = safeText((message.text as Record<string, unknown>).body) ?? '';
        } else if (type === 'interactive' && message.interactive && typeof message.interactive === 'object') {
          const interactive = message.interactive as Record<string, unknown>;
          const button = interactive.button_reply && typeof interactive.button_reply === 'object' ? interactive.button_reply as Record<string, unknown> : {};
          const list = interactive.list_reply && typeof interactive.list_reply === 'object' ? interactive.list_reply as Record<string, unknown> : {};
          text = safeText(button.title ?? button.id ?? list.title ?? list.id) ?? '';
        }
        messages.push({
          id,
          from,
          timestamp: typeof message.timestamp === 'string' ? message.timestamp : undefined,
          type,
          text,
          profileName: names.get(from),
          phoneNumberId,
          referral: sanitizeWhatsAppReferral(message.referral)
        });
      }
    }
  }
  return messages;
}
