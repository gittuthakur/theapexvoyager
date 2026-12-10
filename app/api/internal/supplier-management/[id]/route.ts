import { internalJson, readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { bad, onlyKeys, respond, SUPPLIER_MAX_BODY, unavailable } from '@/lib/supplier/http';
import { addSupplierEvent, getSupplier, getSupplierHistory, getSupplierUsage, setSupplierStatus, updateSupplier } from '@/services/supplier/supplier.service';
import { listAvailability, listRates } from '@/services/supplier/supplierRate.service';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const { id } = await params;
    const supplier = await getSupplier(id);
    if (!supplier.ok) return respond(supplier, 'supplier');
    const [rates, availability, history, usage] = await Promise.all([listRates({ supplierId: id, status: 'active' }), listAvailability({ supplierId: id }), getSupplierHistory(id), getSupplierUsage(id)]);
    return internalJson({ supplier: supplier.value, rates: rates.ok ? rates.value : [], availability: availability.ok ? availability.value : [], history: history.ok ? history.value : null, usage });
  } catch { return unavailable('read supplier'); }
}

/** Profile update with optimistic locking. Body: { recordVersion, supplier }. */
export async function PUT(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, SUPPLIER_MAX_BODY); } catch { return bad(); }
  if (!onlyKeys(body, ['recordVersion', 'supplier'])) return bad();
  try { return respond(await updateSupplier((await params).id, body.recordVersion, body.supplier, auth.identity.email), 'supplier'); } catch { return unavailable('save supplier'); }
}

/** Actions: set_status (active | inactive | archived — never a delete) and add_event (note | enquiry_sent). */
export async function PATCH(request: Request, { params }: Ctx) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, 5_000); } catch { return bad(); }
  const actor = auth.identity.email;
  try {
    const { id } = await params;
    if (body.action === 'set_status' && onlyKeys(body, ['action', 'status', 'note'])) {
      const r = await setSupplierStatus(id, body.status, actor, typeof body.note === 'string' ? body.note : undefined);
      return r.ok ? internalJson({ supplier: r.value.supplier, usage: r.value.usage }) : respond(r, 'supplier');
    }
    if (body.action === 'add_event' && onlyKeys(body, ['action', 'kind', 'note']) && (body.kind === 'note' || body.kind === 'enquiry_sent' || body.kind === 'cancelled' || body.kind === 'confirmed')) return respond(await addSupplierEvent(id, body.kind, actor, body.note), 'event');
    return bad();
  } catch { return unavailable('update supplier'); }
}
