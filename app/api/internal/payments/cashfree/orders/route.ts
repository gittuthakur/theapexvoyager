import { internalJson, readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { createCashfreeSandboxOrder } from '@/services/payments/cashfree.service';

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
    const result = await createCashfreeSandboxOrder(body.bookingReference);
    if (!result.ok) return internalJson({ error: result.error }, result.status);
    return internalJson({ order: result.value }, 201);
  } catch {
    return internalJson({ error: 'Unable to create a Cashfree sandbox order' }, 503);
  }
}
