const VALID_SECRET = /^[\x21-\x7E]{8,}$/;
const VALID_GRAPH_VERSION = /^v\d{2}\.\d$/;

export interface WhatsAppCloudConfig {
  enabled: boolean;
  accessToken?: string;
  phoneNumberId?: string;
  businessAccountId?: string;
  businessPhoneNumber?: string;
  webhookVerifyToken?: string;
  appSecret?: string;
  graphVersion: string;
}

export function readWhatsAppCloudConfig(env: Readonly<Record<string, string | undefined>> = process.env): WhatsAppCloudConfig {
  const accessToken = env.WHATSAPP_CLOUD_API_TOKEN?.trim();
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const businessAccountId = env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim();
  const businessPhoneNumber = env.WHATSAPP_BUSINESS_PHONE_NUMBER?.trim();
  const webhookVerifyToken = env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim();
  const appSecret = (env.WHATSAPP_META_APP_SECRET ?? env.META_APP_SECRET)?.trim();
  const requestedVersion = env.WHATSAPP_GRAPH_API_VERSION?.trim() ?? '';
  return {
    enabled: env.WHATSAPP_AUTOREPLY_ENABLED?.trim() === 'true',
    accessToken: accessToken && VALID_SECRET.test(accessToken) ? accessToken : undefined,
    phoneNumberId: phoneNumberId && /^\d{5,30}$/.test(phoneNumberId) ? phoneNumberId : undefined,
    businessAccountId: businessAccountId && /^\d{5,30}$/.test(businessAccountId) ? businessAccountId : undefined,
    businessPhoneNumber: businessPhoneNumber && /^\+?\d{7,15}$/.test(businessPhoneNumber) ? businessPhoneNumber : undefined,
    webhookVerifyToken: webhookVerifyToken && VALID_SECRET.test(webhookVerifyToken) ? webhookVerifyToken : undefined,
    appSecret: appSecret && VALID_SECRET.test(appSecret) ? appSecret : undefined,
    graphVersion: VALID_GRAPH_VERSION.test(requestedVersion) ? requestedVersion : 'v27.0'
  };
}

export function isWhatsAppWebhookConfigured(config: WhatsAppCloudConfig): boolean {
  return Boolean(config.webhookVerifyToken && config.appSecret);
}

export function isWhatsAppSendingReady(config: WhatsAppCloudConfig): boolean {
  const hasPhoneTarget = Boolean(config.phoneNumberId || (config.businessAccountId && config.businessPhoneNumber));
  return config.enabled && Boolean(config.accessToken && hasPhoneTarget && config.appSecret && config.webhookVerifyToken);
}
