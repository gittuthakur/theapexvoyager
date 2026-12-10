import { internalJson, readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { bad, onlyKeys, respond, unavailable } from '@/lib/supplier/http';
import { ensureAvailability, listAvailability } from '@/services/supplier/supplierRate.service';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try { return respond(await listAvailability({ supplierId: (await params).id }), 'availability'); } catch { return unavailable('load availability'); }
}

/** Start tracking availability for a rate and date window (status "not checked"). Body: { rateId, from, to }. */
export async function POST(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, 2_000); } catch { return bad(); }
  if (!onlyKeys(body, ['rateId', 'from', 'to']) || typeof body.rateId !== 'string') return bad();
  try { const r = await ensureAvailability((await params).id, body.rateId, { from: body.from, to: body.to }); return r.ok ? internalJson({ availability: r.value }, 201) : respond(r, 'availability'); } catch { return unavailable('track availability'); }
}
