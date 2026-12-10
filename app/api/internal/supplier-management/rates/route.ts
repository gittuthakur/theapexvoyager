import { requireAdmin } from '@/lib/adminGuard';
import { params as qp, respond, unavailable } from '@/lib/supplier/http';
import { listRates } from '@/services/supplier/supplierRate.service';

export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try { const p = qp(request.url); return respond(await listRates({ kind: p.get('kind') ?? undefined, destination: p.get('destination') ?? undefined, status: p.get('status') ?? undefined, expired: p.get('expired') ?? undefined }), 'rates'); } catch { return unavailable('load rates'); }
}
