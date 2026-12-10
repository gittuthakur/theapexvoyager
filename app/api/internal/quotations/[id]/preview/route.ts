import { internalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { getCustomerViewFor } from '@/services/quotation/quotation.service';

export const dynamic = 'force-dynamic';

/** Customer-safe projection only (allowlist DTO) — what the customer would see. Never internal costing. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const result = await getCustomerViewFor((await params).id);
    return result.ok ? internalJson({ view: result.value.view }) : internalJson({ error: result.error, details: result.details }, result.status);
  } catch {
    return internalJson({ error: 'Unable to build preview' }, 503);
  }
}
