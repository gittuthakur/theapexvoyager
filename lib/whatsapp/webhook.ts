import { verifyMetaChallenge, verifyMetaSignature, MAX_WEBHOOK_BYTES } from "@/lib/metaLeads";

export { MAX_WEBHOOK_BYTES, verifyMetaChallenge, verifyMetaSignature };

export interface WhatsAppInboundMessage {
  id: string;
  from: string;
  phoneNumberId: string;
  timestamp: Date;
  profileName?: string;
  type: string;
  text?: string;
}

export interface WhatsAppAppEcho {
  id: string;
  to: string;
  phoneNumberId: string;
  timestamp: Date;
  type: string;
  text?: string;
}

export interface ParsedWhatsAppWebhook {
  ok: true;
  messages: WhatsAppInboundMessage[];
  echoes: WhatsAppAppEcho[];
  ignored: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

const phone = (value: unknown): value is string =>
  typeof value === "string" && /^\d{7,15}$/.test(value);

const messageId = (value: unknown): value is string =>
  typeof value === "string" && /^wamid\.[A-Za-z0-9+\/=_-]{10,240}$/.test(value);

function eventDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{10,13}$/.test(value)) return null;
  const n = Number(value);
  const date = new Date(value.length === 13 ? n : n * 1000);
  return Number.isNaN(date.getTime()) ? null : date;
}

function textBody(value: unknown): string | undefined {
  if (!isRecord(value) || typeof value.body !== "string") return undefined;
  const body = value.body.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ").trim();
  return body ? body.slice(0, 4000) : undefined;
}

/**
 * Read only customer text messages and Business App message echoes.
 * Status notifications, history sync, contact sync and unknown event fields are ignored.
 * No untrusted provider payload is retained as a raw object.
 */
export function parseWhatsAppWebhook(body: unknown): ParsedWhatsAppWebhook | { ok: false } {
  if (!isRecord(body) || body.object !== "whatsapp_business_account" || !Array.isArray(body.entry)) return { ok: false };

  const messages: WhatsAppInboundMessage[] = [];
  const echoes: WhatsAppAppEcho[] = [];
  let ignored = 0;

  for (const entry of body.entry.slice(0, 50)) {
    if (!isRecord(entry) || !Array.isArray(entry.changes)) { ignored += 1; continue; }
    for (const change of entry.changes.slice(0, 100)) {
      if (!isRecord(change) || !isRecord(change.value)) { ignored += 1; continue; }
      const value = change.value;
      const metadata = value.metadata;
      const phoneNumberId = isRecord(metadata) && typeof metadata.phone_number_id === "string" && /^\d{5,30}$/.test(metadata.phone_number_id)
        ? metadata.phone_number_id : undefined;
      if (!phoneNumberId) { ignored += 1; continue; }

      if (change.field === "messages") {
        const contacts = Array.isArray(value.contacts) ? value.contacts : [];
        const firstContact = contacts.find(isRecord);
        const profile = firstContact && isRecord(firstContact.profile) && typeof firstContact.profile.name === "string"
          ? firstContact.profile.name.replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, 120) : undefined;
        if (!Array.isArray(value.messages)) continue;
        for (const raw of value.messages.slice(0, 50)) {
          if (!isRecord(raw) || !messageId(raw.id) || !phone(raw.from) || typeof raw.type !== "string") { ignored += 1; continue; }
          const timestamp = eventDate(raw.timestamp);
          if (!timestamp) { ignored += 1; continue; }
          messages.push({
            id: raw.id,
            from: raw.from,
            phoneNumberId,
            timestamp,
            profileName: profile || undefined,
            type: raw.type.slice(0, 32),
            text: raw.type === "text" ? textBody(raw.text) : undefined
          });
        }
      } else if (change.field === "smb_message_echoes") {
        if (!Array.isArray(value.message_echoes)) continue;
        for (const raw of value.message_echoes.slice(0, 50)) {
          if (!isRecord(raw) || !messageId(raw.id) || !phone(raw.to) || typeof raw.type !== "string") { ignored += 1; continue; }
          const timestamp = eventDate(raw.timestamp);
          if (!timestamp) { ignored += 1; continue; }
          echoes.push({
            id: raw.id,
            to: raw.to,
            phoneNumberId,
            timestamp,
            type: raw.type.slice(0, 32),
            text: raw.type === "text" ? textBody(raw.text) : undefined
          });
        }
      } else {
        ignored += 1;
      }
    }
  }
  return { ok: true, messages, echoes, ignored };
}
