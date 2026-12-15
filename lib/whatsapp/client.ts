import { isWhatsAppSendReady, isWhatsAppFollowUpReady, type WhatsAppConfig } from "@/lib/whatsapp/config";

const API_TIMEOUT_MS = 12_000;

interface SendResult { messageId: string }

async function postMessage(config: WhatsAppConfig, payload: Record<string, unknown>): Promise<SendResult> {
  if (!isWhatsAppSendReady(config)) throw new Error("WHATSAPP_NOT_CONFIGURED");
  const response = await fetch(
    `https://graph.facebook.com/${config.graphApiVersion}/${config.phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
      cache: "no-store"
    }
  );

  let data: unknown;
  try { data = await response.json(); } catch { data = null; }
  const messageId = data && typeof data === "object" && !Array.isArray(data)
    ? (data as { messages?: { id?: unknown }[] }).messages?.[0]?.id : undefined;
  if (!response.ok || typeof messageId !== "string" || !messageId.startsWith("wamid.")) {
    // Do not include provider response bodies, recipients, or credentials in logs/errors.
    throw new Error("WHATSAPP_PROVIDER_SEND_FAILED");
  }
  return { messageId };
}

export async function sendWhatsAppText(config: WhatsAppConfig, to: string, body: string): Promise<SendResult> {
  if (!/^\d{7,15}$/.test(to) || !body.trim() || body.length > 4096) throw new Error("WHATSAPP_INVALID_MESSAGE");
  return postMessage(config, {
    to,
    type: "text",
    text: { body, preview_url: false }
  });
}

/** Sends only an already-approved, parameter-free Meta template. */
export async function sendWhatsAppFollowUpTemplate(
  config: WhatsAppConfig,
  to: string,
  step: 0 | 1
): Promise<SendResult> {
  if (!isWhatsAppFollowUpReady(config) || !/^\d{7,15}$/.test(to)) throw new Error("WHATSAPP_FOLLOWUP_NOT_CONFIGURED");
  const templateName = step === 0 ? config.followUpTemplate1 : config.followUpTemplate2;
  return postMessage(config, {
    to,
    type: "template",
    template: {
      name: templateName,
      language: { code: config.followUpTemplateLanguage }
    }
  });
}
