import { requireAdmin } from '@/lib/adminGuard';
import { params as qp, respond, unavailable } from '@/lib/supplier/http';
import { listAvailability } from '@/services/supplier/supplierRate.service';

export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try { const p = qp(request.url); return respond(await listAvailability({ status: p.get('status') ?? undefined }), 'availability'); } catch { return unavailable('load availability'); }
}
