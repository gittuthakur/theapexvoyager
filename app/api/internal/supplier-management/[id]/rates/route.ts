import { internalJson, readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { bad, onlyKeys, params as qp, respond, SUPPLIER_MAX_BODY, unavailable } from '@/lib/supplier/http';
import { createRate, listRates } from '@/services/supplier/supplierRate.service';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try { const p = qp(request.url); return respond(await listRates({ supplierId: (await params).id, status: p.get('status') ?? undefined, expired: p.get('expired') ?? undefined }), 'rates'); } catch { return unavailable('load rates'); }
}

export async function POST(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, SUPPLIER_MAX_BODY); } catch { return bad(); }
  if (!onlyKeys(body, ['rate'])) return bad();
  try { const r = await createRate((await params).id, body.rate, auth.identity.email); return r.ok ? internalJson({ rate: r.value }, 201) : respond(r, 'rate'); } catch { return unavailable('create rate'); }
}
