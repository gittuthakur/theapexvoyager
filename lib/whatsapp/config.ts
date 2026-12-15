/**
 * Server-only WhatsApp Cloud API configuration.
 *
 * The integration is fail-closed: it is inert until WHATSAPP_AI_ENABLED is exactly
 * "true" and the Cloud API credentials are present. META_APP_SECRET is reused only
 * for webhook HMAC verification; the Page token for Lead Ads is never reused.
 */
export interface WhatsAppConfig {
  enabled: boolean;
  appSecret?: string;
  verifyToken?: string;
  accessToken?: string;
  phoneNumberId?: string;
  graphApiVersion: string;
  followUpTemplate1?: string;
  followUpTemplate2?: string;
  followUpTemplateLanguage?: string;
}

const TOKEN = /^[\x21-\x7E]+$/;
const TEMPLATE = /^[a-z0-9_]{1,128}$/;
const LANGUAGE = /^[a-z]{2}(?:_[A-Z]{2})?$/;
const GRAPH_VERSION = /^v\d{1,2}\.\d$/;

export function readWhatsAppConfig(env: Readonly<Record<string, string | undefined>> = process.env): WhatsAppConfig {
  const accessToken = env.WHATSAPP_ACCESS_TOKEN?.trim();
  const appSecret = (env.WHATSAPP_APP_SECRET ?? env.META_APP_SECRET)?.trim();
  const verifyToken = env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim();
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const version = env.WHATSAPP_GRAPH_API_VERSION?.trim() || "v27.0";
  const template1 = env.WHATSAPP_FOLLOWUP_TEMPLATE_1?.trim();
  const template2 = env.WHATSAPP_FOLLOWUP_TEMPLATE_2?.trim();
  const language = env.WHATSAPP_FOLLOWUP_TEMPLATE_LANGUAGE?.trim();

  return {
    enabled: env.WHATSAPP_AI_ENABLED?.trim() === "true",
    appSecret: appSecret && TOKEN.test(appSecret) ? appSecret : undefined,
    verifyToken: verifyToken && TOKEN.test(verifyToken) ? verifyToken : undefined,
    accessToken: accessToken && TOKEN.test(accessToken) ? accessToken : undefined,
    phoneNumberId: phoneNumberId && /^\d{5,30}$/.test(phoneNumberId) ? phoneNumberId : undefined,
    graphApiVersion: GRAPH_VERSION.test(version) ? version : "v27.0",
    followUpTemplate1: template1 && TEMPLATE.test(template1) ? template1 : undefined,
    followUpTemplate2: template2 && TEMPLATE.test(template2) ? template2 : undefined,
    followUpTemplateLanguage: language && LANGUAGE.test(language) ? language : undefined
  };
}

export function isWhatsAppWebhookReady(config: WhatsAppConfig): config is WhatsAppConfig & { appSecret: string; verifyToken: string } {
  return Boolean(config.appSecret && config.verifyToken);
}

export function isWhatsAppSendReady(config: WhatsAppConfig): config is WhatsAppConfig & { accessToken: string; phoneNumberId: string } {
  return config.enabled && Boolean(config.accessToken && config.phoneNumberId);
}

export function isWhatsAppFollowUpReady(config: WhatsAppConfig): config is WhatsAppConfig & {
  accessToken: string; phoneNumberId: string; followUpTemplate1: string; followUpTemplate2: string; followUpTemplateLanguage: string
} {
  return isWhatsAppSendReady(config) && Boolean(config.followUpTemplate1 && config.followUpTemplate2 && config.followUpTemplateLanguage);
}
