export const WHATSAPP_FOLLOW_UP_DELAY_MS = 20 * 60 * 60 * 1000;

/**
 * Keep the free-form WhatsApp reminder within the 24-hour customer-service
 * window. A four-hour margin accounts for the 30-minute scheduler cadence
 * and Hobby schedule jitter. A new customer reply schedules the next reminder.
 */
export function scheduleNextWhatsAppFollowUp(lastInboundAt: Date): Date {
  return new Date(lastInboundAt.getTime() + WHATSAPP_FOLLOW_UP_DELAY_MS);
}
