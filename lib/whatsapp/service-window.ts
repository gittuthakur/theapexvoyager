export const WHATSAPP_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function serviceWindowExpiry(lastInboundAt: Date): Date {
  return new Date(lastInboundAt.getTime() + WHATSAPP_SERVICE_WINDOW_MS);
}

export function isInsideWhatsAppServiceWindow(expiresAt: Date | undefined | null, now = new Date()): boolean {
  return Boolean(expiresAt && expiresAt.getTime() > now.getTime());
}
