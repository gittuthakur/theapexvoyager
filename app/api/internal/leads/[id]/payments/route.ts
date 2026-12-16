import { internalJson, readInternalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import {
  createManualLeadPayment,
  listManualLeadPayments,
  updateManualLeadPaymentStatus
} from '@/services/payments/manualLeadPayment.service';

export const dynamic = 'force-dynamic';

const CREATE_FIELDS = ['amountRupees', 'method', 'paymentDate', 'reference', 'note'];
const UPDATE_FIELDS = ['action', 'paymentId', 'rejectionReason'];

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const result = await listManualLeadPayments((await params).id);
    return result.ok ? internalJson(result.value) : internalJson({ error: result.error }, result.status);
  } catch {
    return internalJson({ error: 'Unable to load manual payment records' }, 503);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const body = await readInternalJson(request);
    if (Object.keys(body).some(key => !CREATE_FIELDS.includes(key))) return internalJson({ error: 'Invalid payment fields' }, 400);
    const result = await createManualLeadPayment((await params).id, {
      amountRupees: body.amountRupees,
      method: body.method,
      paymentDate: body.paymentDate,
      reference: body.reference,
      note: body.note
    }, auth.identity.email);
    return result.ok ? internalJson({ payment: result.value }, 201) : internalJson({ error: result.error }, result.status);
  } catch {
    return internalJson({ error: 'Unable to record payment' }, 400);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const body = await readInternalJson(request);
    if (Object.keys(body).some(key => !UPDATE_FIELDS.includes(key)) || typeof body.paymentId !== 'string') {
      return internalJson({ error: 'Invalid payment update fields' }, 400);
    }
    const result = await updateManualLeadPaymentStatus(
      (await params).id,
      body.paymentId,
      body.action,
      auth.identity.email,
      body.rejectionReason
    );
    return result.ok ? internalJson({ payment: result.value }, 200) : internalJson({ error: result.error }, result.status);
  } catch {
    return internalJson({ error: 'Unable to update payment status' }, 400);
  }
}
