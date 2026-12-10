import { internalJson, readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { QUOTATION_MAX_BODY } from '@/lib/quotation/types';
import { createQuotation, listQuotations, prefillFromLead } from '@/services/quotation/quotation.service';

export const dynamic = 'force-dynamic';

/** Quotation list (optionally per lead) or a CRM-lead prefill draft (`?prefillLeadId=`). OWNER session required. */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const params = new URL(request.url).searchParams;
    const prefill = params.get('prefillLeadId');
    if (prefill) {
      const result = await prefillFromLead(prefill);
      return result.ok ? internalJson(result.value) : internalJson({ error: result.error }, result.status);
    }
    const result = await listQuotations({ leadId: params.get('leadId') ?? undefined });
    return result.ok ? internalJson({ quotations: result.value }) : internalJson({ error: result.error }, result.status);
  } catch {
    return internalJson({ error: 'Unable to read quotations' }, 503);
  }
}

/** Create a draft (optionally linked to a CRM lead). Requires an Idempotency-Key header. */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, QUOTATION_MAX_BODY); } catch { return internalJson({ error: 'Invalid request' }, 400); }
  try {
    const result = await createQuotation({ data: body.data, leadId: typeof body.leadId === 'string' ? body.leadId : undefined, idempotencyKey: request.headers.get('idempotency-key'), actor: auth.identity.email });
    if (!result.ok) return internalJson({ error: result.error, details: result.details }, result.status);
    return internalJson({ quotation: result.value.quotation, replay: result.value.replay }, result.value.replay ? 200 : 201);
  } catch {
    return internalJson({ error: 'Unable to create quotation' }, 503);
  }
}
