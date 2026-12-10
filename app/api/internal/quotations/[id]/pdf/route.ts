import { requireAdmin } from '@/lib/adminGuard';
import { internalJson } from '@/lib/leadsAccess';
import { renderQuotationPdf } from '@/lib/quotation/quotationPdf';
import { getCustomerViewFor, recordShare } from '@/services/quotation/quotation.service';

export const dynamic = 'force-dynamic';

/** Customer-safe PDF download. Authenticated admin only; there is no public or token URL for a quotation. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const { id } = await params;
    const result = await getCustomerViewFor(id);
    if (!result.ok) return internalJson({ error: result.error, details: result.details }, result.status);
    const pdf = renderQuotationPdf(result.value.view);
    await recordShare(id, 'download', auth.identity.email);
    const filename = `${result.value.view.reference.replace(/[^A-Za-z0-9-]+/g, '_')}.pdf`;
    return new Response(new Uint8Array(pdf), { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Content-Length': String(pdf.length) } });
  } catch {
    return internalJson({ error: 'Unable to generate PDF' }, 503);
  }
}
