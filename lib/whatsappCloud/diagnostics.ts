import { isWhatsAppSendingReady, readWhatsAppCloudConfig } from '@/lib/whatsappCloud/config';

export interface WhatsAppConnectionCheck {
  ok: boolean;
  code: 'CONNECTED' | 'NOT_CONFIGURED' | 'META_AUTH_REJECTED' | 'META_PERMISSION_REJECTED' | 'META_API_REJECTED' | 'NETWORK_ERROR' | 'INVALID_RESPONSE';
  httpStatus?: number;
  message: string;
  phoneNumberId?: string;
}

/** Read-only Meta Graph API phone-number lookup. It never sends a WhatsApp message or returns credentials. */
export async function checkWhatsAppCloudConnection(options: { env?: Readonly<Record<string, string | undefined>>; fetchImpl?: typeof fetch } = {}): Promise<WhatsAppConnectionCheck> {
  const config = readWhatsAppCloudConfig(options.env);
  if (!isWhatsAppSendingReady(config)) return { ok: false, code: 'NOT_CONFIGURED', message: 'WhatsApp Cloud settings are incomplete or auto-replies are disabled in this environment.' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const url = `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}?fields=id`;
    const response = await (options.fetchImpl ?? fetch)(url, { method: 'GET', redirect: 'error', signal: controller.signal, headers: { Authorization: `Bearer ${config.accessToken}` } });
    if (response.status === 401) return { ok: false, code: 'META_AUTH_REJECTED', httpStatus: 401, message: 'Meta rejected the WhatsApp Cloud API token (HTTP 401). Generate a valid token in Meta Business settings, update WHATSAPP_CLOUD_API_TOKEN in Vercel, and run this check again.' };
    if (response.status === 403) return { ok: false, code: 'META_PERMISSION_REJECTED', httpStatus: 403, message: 'Meta denied access to this phone number. Check the WhatsApp Business account and token permissions.' };
    if (!response.ok) return { ok: false, code: 'META_API_REJECTED', httpStatus: response.status, message: `Meta phone-number lookup failed (HTTP ${response.status}). Check the phone-number ID and WhatsApp Cloud API permissions.` };
    const body = await response.json().catch(() => null) as { id?: unknown } | null;
    if (!body || body.id !== config.phoneNumberId) return { ok: false, code: 'INVALID_RESPONSE', httpStatus: response.status, message: 'Meta returned an unexpected phone-number identity. No message was sent.' };
    return { ok: true, code: 'CONNECTED', httpStatus: response.status, phoneNumberId: config.phoneNumberId, message: 'Meta accepted the read-only phone-number lookup. No message was sent. An owner-approved test message is still needed to verify outbound messaging permission.' };
  } catch {
    return { ok: false, code: 'NETWORK_ERROR', message: controller.signal.aborted ? 'Meta connection check timed out. No message was sent.' : 'Meta connection check could not reach Graph API. No message was sent.' };
  } finally { clearTimeout(timer); }
}