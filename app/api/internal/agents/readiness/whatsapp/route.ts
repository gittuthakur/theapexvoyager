import { internalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { checkWhatsAppCloudConnection, subscribeWhatsAppWebhookApp } from '@/lib/whatsappCloud/diagnostics';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;
/** Owner-only Meta diagnostics. The default action is read-only; the explicit subscribe action changes only the app's WABA webhook subscription and never sends a WhatsApp message. */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  const body = await request.json().catch(() => ({})) as { action?: unknown };
  if (body.action === 'subscribe') return internalJson(await subscribeWhatsAppWebhookApp());
  return internalJson(await checkWhatsAppCloudConnection());
}