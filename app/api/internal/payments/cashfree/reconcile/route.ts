import { internalJson, readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { reconcileCashfreeSandboxPayment } from '@/services/payments/cashfree.service';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = await readInternalJson(request, 2_000);
  } catch {
    return internalJson({ error: 'Invalid request' }, 400);
  }
  if (Object.keys(body).some(key => key !== 'bookingReference')) {
    return internalJson({ error: 'Invalid request' }, 400);
  }

  try {
    const result = await reconcileCashfreeSandboxPayment(body.bookingReference);
    if (!result.ok) return internalJson({ error: result.error }, result.status);
    return internalJson({ reconciliation: result.value });
  } catch {
    return internalJson({ error: 'Unable to reconcile this Cashfree sandbox attempt' }, 503);
  }
}
