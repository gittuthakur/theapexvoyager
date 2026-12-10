import { internalJson, readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { convertToBooking, getQuotation, listRevisions, reviseQuotation, saveDraft, transitionStatus } from '@/services/quotation/quotation.service';
import { QUOTATION_MAX_BODY } from '@/lib/quotation/types';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const respond = (r: { ok: true; value: unknown } | { ok: false; error: string; status: number; details?: string[] }, key = 'quotation') =>
  r.ok ? internalJson({ [key]: r.value }) : internalJson({ error: r.error, details: r.details }, r.status);

export async function GET(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const { id } = await params;
    const quotation = await getQuotation(id);
    if (!quotation.ok) return respond(quotation);
    const revisions = await listRevisions(id);
    return internalJson({ quotation: quotation.value, revisions: revisions.ok ? revisions.value : [] });
  } catch {
    return internalJson({ error: 'Unable to read quotation' }, 503);
  }
}

/** Save a DRAFT. Body: { recordVersion, data }. Pricing is recomputed server-side; any client totals are ignored. */
export async function PUT(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, QUOTATION_MAX_BODY); } catch { return internalJson({ error: 'Invalid request' }, 400); }
  if (Object.keys(body).some(k => !['recordVersion', 'data'].includes(k))) return internalJson({ error: 'Invalid request' }, 400);
  try {
    return respond(await saveDraft((await params).id, body.recordVersion, body.data));
  } catch {
    return internalJson({ error: 'Unable to save quotation' }, 503);
  }
}

/** Actions: set_status | revise | convert. No other mutation is possible through this route. */
export async function PATCH(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, 5_000); } catch { return internalJson({ error: 'Invalid request' }, 400); }
  const actor = auth.identity.email;
  try {
    const { id } = await params;
    if (body.action === 'set_status' && Object.keys(body).every(k => ['action', 'status', 'note'].includes(k))) return respond(await transitionStatus(id, body.status, actor, typeof body.note === 'string' ? body.note : undefined));
    if (body.action === 'revise' && Object.keys(body).length === 1) {
      const result = await reviseQuotation(id, actor, request.headers.get('idempotency-key'));
      return result.ok ? internalJson({ quotation: result.value.quotation, replay: result.value.replay }, result.value.replay ? 200 : 201) : respond(result);
    }
    if (body.action === 'convert' && Object.keys(body).length === 1) return respond(await convertToBooking(id, actor));
    return internalJson({ error: 'Invalid action' }, 400);
  } catch {
    return internalJson({ error: 'Unable to update quotation' }, 503);
  }
}
