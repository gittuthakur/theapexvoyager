import { internalJson, readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { renderQuotationPdf } from '@/lib/quotation/quotationPdf';
import { buildWhatsAppMessage, createSmtpTransport, sendQuotationEmail, whatsAppShareUrl } from '@/lib/quotation/share';
import { getCustomerViewFor, recordShare } from '@/services/quotation/quotation.service';

export const dynamic = 'force-dynamic';

/**
 * Body: { channel: 'whatsapp', action: 'prepare' | 'mark_shared' } | { channel: 'email' }.
 * WhatsApp is never sent from the server: `prepare` returns text for the admin to send; `mark_shared` records that they did.
 * Email goes ONLY to the customer email stored on the quotation (never a client-supplied address) and only on explicit POST.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, 2_000); } catch { return internalJson({ error: 'Invalid request' }, 400); }
  try {
    const { id } = await params;
    const actor = auth.identity.email;
    const customer = await getCustomerViewFor(id);
    if (!customer.ok) return internalJson({ error: customer.error, details: customer.details }, customer.status);
    if (body.channel === 'whatsapp' && body.action === 'prepare') {
      const message = buildWhatsAppMessage(customer.value.view);
      return internalJson({ message, url: whatsAppShareUrl(message) });
    }
    if (body.channel === 'whatsapp' && body.action === 'mark_shared') {
      const result = await recordShare(id, 'whatsapp', actor);
      return result.ok ? internalJson({ quotation: result.value }) : internalJson({ error: result.error, details: result.details }, result.status);
    }
    if (body.channel === 'email') {
      if (!['ready_for_review', 'shared', 'viewed'].includes(customer.value.status)) return internalJson({ error: 'Mark the quotation ready for review before emailing it' }, 409);
      if (!customer.value.email) return internalJson({ error: 'The quotation has no customer email address' }, 422);
      const transport = createSmtpTransport();
      if (!transport) return internalJson({ error: 'Email is not configured on this server' }, 503);
      await sendQuotationEmail(transport, customer.value.email, customer.value.view, renderQuotationPdf(customer.value.view));
      const result = await recordShare(id, 'email', actor);
      return result.ok ? internalJson({ quotation: result.value }) : internalJson({ error: result.error, details: result.details }, result.status);
    }
    return internalJson({ error: 'Invalid share request' }, 400);
  } catch {
    return internalJson({ error: 'Unable to share quotation' }, 503);
  }
}
