import { internalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { checkWhatsAppCloudConnection, subscribeWhatsAppWebhookApp } from '@/lib/whatsappCloud/diagnostics';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;
/** Owner-only, read-only Meta token/phone-number check. This endpoint never sends a WhatsApp message. */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  const body = await request.json().catch(() => ({})) as { action?: unknown };
  if (body.action === 'subscribe') return internalJson(await subscribeWhatsAppWebhookApp());
  return internalJson(await checkWhatsAppCloudConnection());
}