import { internalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { unavailable } from '@/lib/supplier/http';
import { supplierOverview } from '@/services/supplier/supplier.service';

export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try { return internalJson({ overview: await supplierOverview() }); } catch { return unavailable('load the overview'); }
}
