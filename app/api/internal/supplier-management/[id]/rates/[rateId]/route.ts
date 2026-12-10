import { readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { bad, onlyKeys, respond, SUPPLIER_MAX_BODY, unavailable } from '@/lib/supplier/http';
import { setRateStatus, updateRate } from '@/services/supplier/supplierRate.service';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string; rateId: string }> };

/** Update a rate (optimistic lock). The previous version is kept in the rate history. Body: { recordVersion, rate }. */
export async function PUT(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, SUPPLIER_MAX_BODY); } catch { return bad(); }
  if (!onlyKeys(body, ['recordVersion', 'rate'])) return bad();
  try { const { id, rateId } = await params; return respond(await updateRate(id, rateId, body.recordVersion, body.rate, auth.identity.email), 'rate'); } catch { return unavailable('save rate'); }
}

/** Archive or restore only. Rates are never deleted. */
export async function PATCH(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, 2_000); } catch { return bad(); }
  if (!onlyKeys(body, ['action']) || (body.action !== 'archive' && body.action !== 'restore')) return bad();
  try { const { id, rateId } = await params; return respond(await setRateStatus(id, rateId, body.action === 'archive' ? 'archived' : 'active', auth.identity.email), 'rate'); } catch { return unavailable('update rate'); }
}
