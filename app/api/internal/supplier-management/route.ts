import { internalJson, readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { bad, onlyKeys, params, respond, SUPPLIER_MAX_BODY, unavailable } from '@/lib/supplier/http';
import { createSupplier, listSuppliers } from '@/services/supplier/supplier.service';

export const dynamic = 'force-dynamic';

/** OWNER-only supplier directory. Rows deliberately omit contact details; open a supplier to see them. */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const p = params(request.url);
    return respond(await listSuppliers({ q: p.get('q') ?? undefined, type: p.get('type') ?? undefined, status: p.get('status') ?? undefined, destination: p.get('destination') ?? undefined }), 'suppliers');
  } catch { return unavailable('load suppliers'); }
}

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  let body: Record<string, unknown>;
  try { body = await readInternalJson(request, SUPPLIER_MAX_BODY); } catch { return bad(); }
  if (!onlyKeys(body, ['supplier'])) return bad();
  try {
    const r = await createSupplier(body.supplier, auth.identity.email);
    return r.ok ? internalJson({ supplier: r.value }, 201) : respond(r, 'supplier');
  } catch { return unavailable('create supplier'); }
}
