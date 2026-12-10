import { readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { bad, onlyKeys, respond, unavailable } from '@/lib/supplier/http';
import { buildImportLine } from '@/services/supplier/supplierRate.service';

export const dynamic = 'force-dynamic';

/**
 * Builds a quotation line draft from ONE chosen rate. The response carries the supplier-linked line; the quotation
 * save then re-derives every supplier-cost field from the database, and the selling price is recomputed server-side.
 */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, 2_000); } catch { return bad(); }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  if (!onlyKeys(body, ['rateId', 'from', 'nights', 'days', 'rooms', 'vehicles', 'estimatedKm']) || typeof body.rateId !== 'string' || typeof body.from !== 'string') return bad();
  try { return respond(await buildImportLine({ rateId: body.rateId, from: body.from, nights: num(body.nights), days: num(body.days), rooms: num(body.rooms), vehicles: num(body.vehicles), estimatedKm: num(body.estimatedKm) ?? null }), 'import'); } catch { return unavailable('import the supplier rate'); }
}
