import { requireAdmin } from '@/lib/adminGuard';
import { params as qp, respond, unavailable } from '@/lib/supplier/http';
import { searchSupplierRates } from '@/services/supplier/supplierRate.service';

export const dynamic = 'force-dynamic';
const int = (v: string | null) => (v !== null && /^\d{1,6}$/.test(v) ? Number(v) : undefined);

/** Quotation-builder search: eligible supplier rates for a destination/window, compared, with ineligible rates + reasons. */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  const p = qp(request.url);
  const km = p.get('estimatedKm');
  try {
    return respond(await searchSupplierRates({ kind: p.get('kind') as 'hotel' | 'transport', destination: p.get('destination') ?? '', from: p.get('from') ?? '', nights: int(p.get('nights')), days: int(p.get('days')), rooms: int(p.get('rooms')), vehicles: int(p.get('vehicles')), estimatedKm: km && /^\d{1,6}(\.\d{1,2})?$/.test(km) ? Number(km) : null, supplierId: p.get('supplierId') ?? undefined }), 'results');
  } catch { return unavailable('search supplier rates'); }
}
