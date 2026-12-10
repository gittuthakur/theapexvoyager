import { readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { bad, onlyKeys, respond, unavailable } from '@/lib/supplier/http';
import { transitionAvailability } from '@/services/supplier/supplierRate.service';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string; avId: string }> };

/** Explicit availability transition. Body: { recordVersion, to, supplierResponse?, confirmationReference?, holdUntil? }. */
export async function PATCH(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, 5_000); } catch { return bad(); }
  if (!onlyKeys(body, ['recordVersion', 'to', 'supplierResponse', 'confirmationReference', 'holdUntil'])) return bad();
  const { recordVersion, ...transition } = body;
  try { const { id, avId } = await params; return respond(await transitionAvailability(id, avId, recordVersion, transition, auth.identity.email), 'availability'); } catch { return unavailable('update availability'); }
}
