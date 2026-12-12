import crypto from 'node:crypto';
import { connectDB } from '@/lib/mongodb';
import { ensureModelIndexes } from '@/lib/ensureIndexes';
import { Booking } from '@/models/Booking';
import { PaymentAttempt, type PaymentAttemptDocument } from '@/models/PaymentAttempt';
import { PaymentEvent } from '@/models/PaymentEvent';
import { siteConfig } from '@/config/site.config';
import { getCashfreeSandboxConfig } from '@/lib/cashfree/config';
import { createCashfreeOrder, getCashfreeOrderPayments, type CashfreePayment } from '@/lib/cashfree/client';
import { verifyCashfreeWebhookSignature } from '@/lib/cashfree/signature';

export type CashfreeServiceResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; status: 400 | 404 | 409 | 422 | 503 };

const fail = (error: string, status: 400 | 404 | 409 | 422 | 503 = 400): CashfreeServiceResult<never> => ({ ok: false, error, status });

function toMinorUnits(value: unknown): number | null {
  const amount = typeof value === 'number' || typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round((amount + Number.EPSILON) * 100);
}

function fromMinorUnits(value: number): number {
  return Number((value / 100).toFixed(2));
}

function deterministicUuid(input: string): string {
  const bytes = crypto.createHash('sha256').update(input).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}

function appBaseUrl(): string {
  // APP_BASE_URL is branch-scoped in Preview so Cashfree can use the stable branch
  // alias instead of a deployment-specific hostname.
  const configured = process.env.APP_BASE_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === 'https:') return url.origin;
    } catch {
      // Fall through to the platform URL or configured canonical site.
    }
  }
  // Without an explicit branch origin, a Preview deployment must never fall back to
  // the canonical Production site.
  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (process.env.VERCEL_ENV === 'preview' && vercelUrl && !vercelUrl.includes('/')) {
    return 'https://' + vercelUrl;
  }
  if (vercelUrl && !vercelUrl.includes('/')) return 'https://' + vercelUrl;
  return siteConfig.url;
}

function cashfreeOrderId(bookingReference: string): string {
  return 'TAVCF_' + bookingReference.replace(/[^A-Za-z0-9_-]/g, '');
}

function getCashfreeAmount(payment: CashfreePayment): { order: number | null; payment: number | null; currency: string } {
  return {
    order: toMinorUnits(payment.order_amount),
    payment: toMinorUnits(payment.payment_amount),
    currency: typeof payment.payment_currency === 'string'
      ? payment.payment_currency
      : typeof payment.order_currency === 'string' ? payment.order_currency : ''
  };
}

function eventFingerprint(input: { environment: string; orderId: string; paymentId: string; status: string; paymentTime?: string }): string {
  return crypto.createHash('sha256')
    .update(['cashfree', input.environment, input.orderId, input.paymentId, input.status, input.paymentTime ?? ''].join('|'))
    .digest('hex');
}

function parsedDate(value?: string): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

export interface CashfreeSandboxOrder {
  bookingReference: string;
  orderId: string;
  paymentSessionId: string;
  environment: 'sandbox';
  currency: 'INR';
  amountMinorUnits: number;
  amountFormatted: string;
  status: string;
}

/**
 * Creates exactly one Cashfree sandbox order per pending Booking. The deterministic
 * order id + UUID idempotency key make concurrent/retried calls safe. This action is
 * only exposed through an Owner-authenticated route; it never runs in public checkout.
 */
export async function createCashfreeSandboxOrder(bookingReferenceRaw: unknown): Promise<CashfreeServiceResult<CashfreeSandboxOrder>> {
  const config = getCashfreeSandboxConfig();
  if (!config) return fail('Cashfree sandbox is not configured. Add Preview sandbox credentials and enable the sandbox flag.', 503);

  if (typeof bookingReferenceRaw !== 'string') return fail('A valid booking reference is required', 400);
  const bookingReference = bookingReferenceRaw.trim().toUpperCase();
  if (!/^TAV-[A-F0-9]{24}$/.test(bookingReference)) return fail('A valid booking reference is required', 400);

  await connectDB();
  await ensureModelIndexes(PaymentAttempt);
  await ensureModelIndexes(PaymentEvent);

  const booking = await Booking.findOne({ bookingReference }).lean() as {
    _id: unknown;
    bookingReference: string;
    customer: { name: string; phone: string; email?: string };
    money: { currency: string; payableNowMinorUnits: number };
    status: string;
    paymentStatus: string;
  } | null;

  if (!booking) return fail('Booking not found', 404);
  if (booking.status !== 'PENDING_PAYMENT' || !['NOT_INITIATED', 'FAILED'].includes(booking.paymentStatus)) {
    return fail('Only a pending-payment booking can be used for a sandbox test', 409);
  }
  if (booking.money.currency !== 'INR' || !Number.isInteger(booking.money.payableNowMinorUnits) || booking.money.payableNowMinorUnits < 100) {
    return fail('The booking amount must be at least INR 1.00', 422);
  }
  const phoneDigits = booking.customer.phone.replace(/\D/g, '');
  const customerPhone = phoneDigits.length === 12 && phoneDigits.startsWith('91') ? phoneDigits.slice(2) : phoneDigits;
  if (!/^\d{10}$/.test(customerPhone)) {
    return fail('The booking must have a valid 10-digit customer phone number for Cashfree sandbox checkout', 422);
  }

  const orderId = cashfreeOrderId(bookingReference);
  const idempotencyKey = deterministicUuid('theapexvoyager|cashfree|sandbox|' + bookingReference);
  const amountMinorUnits = booking.money.payableNowMinorUnits;

  const attempt = await PaymentAttempt.findOneAndUpdate(
    { provider: 'cashfree', environment: 'sandbox', bookingReference },
    {
      $setOnInsert: {
        bookingId: booking._id,
        bookingReference,
        provider: 'cashfree',
        environment: 'sandbox',
        orderId,
        idempotencyKey,
        amountMinorUnits,
        currency: 'INR',
        status: 'CREATING'
      }
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  ).select('+paymentSessionId +idempotencyKey').lean() as (PaymentAttemptDocument & { paymentSessionId?: string; idempotencyKey: string }) | null;

  if (!attempt) return fail('Unable to prepare the sandbox payment attempt', 503);
  if (attempt.status === 'PAID') return fail('This sandbox attempt is already paid. Use a new pending test booking.', 409);
  if (attempt.paymentSessionId && attempt.status !== 'RECONCILIATION_REQUIRED') {
    return {
      ok: true,
      value: {
        bookingReference,
        orderId: attempt.orderId,
        paymentSessionId: attempt.paymentSessionId,
        environment: 'sandbox',
        currency: 'INR',
        amountMinorUnits,
        amountFormatted: '₹' + fromMinorUnits(amountMinorUnits).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        status: attempt.status
      }
    };
  }

  const baseUrl = appBaseUrl();
  try {
    const created = await createCashfreeOrder(config, {
      orderId,
      idempotencyKey,
      amount: fromMinorUnits(amountMinorUnits),
      customerId: bookingReference,
      customerName: booking.customer.name,
      customerEmail: booking.customer.email,
      customerPhone: booking.customer.phone.replace(/[\s()-]/g, ''),
      returnUrl: baseUrl + '/internal/payments/cashfree?order_id={order_id}&booking=' + encodeURIComponent(bookingReference),
      notifyUrl: baseUrl + '/api/webhooks/cashfree'
    });

    const returnedOrderId = typeof created.order_id === 'string' ? created.order_id : '';
    const paymentSessionId = typeof created.payment_session_id === 'string' ? created.payment_session_id : '';
    const returnedAmount = toMinorUnits(created.order_amount);
    if (returnedOrderId !== orderId || !paymentSessionId || returnedAmount !== amountMinorUnits || created.order_currency !== 'INR' || created.order_status !== 'ACTIVE') {
      await PaymentAttempt.updateOne({ _id: attempt._id }, { $set: { status: 'RECONCILIATION_REQUIRED' } });
      return fail('Cashfree returned an order that did not match the local test amount. Manual review is required.', 503);
    }

    const saved = await PaymentAttempt.findOneAndUpdate(
      { _id: attempt._id },
      { $set: { paymentSessionId, status: 'ACTIVE' } },
      { returnDocument: 'after' }
    ).select('+paymentSessionId').lean() as (PaymentAttemptDocument & { paymentSessionId?: string }) | null;

    if (!saved?.paymentSessionId) return fail('Cashfree order was created but the session could not be saved. Reconcile before retrying.', 503);
    return {
      ok: true,
      value: {
        bookingReference,
        orderId,
        paymentSessionId: saved.paymentSessionId,
        environment: 'sandbox',
        currency: 'INR',
        amountMinorUnits,
        amountFormatted: '₹' + fromMinorUnits(amountMinorUnits).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        status: saved.status
      }
    };
  } catch {
    // Do not surface provider response bodies, credentials, or customer data.
    await PaymentAttempt.updateOne({ _id: attempt._id, status: 'CREATING' }, { $set: { status: 'RECONCILIATION_REQUIRED' } }).catch(() => undefined);
    return fail('Cashfree sandbox did not return a confirmed order response. Reconcile this attempt before trying again.', 503);
  }
}

export interface CashfreeReconciliationResult {
  bookingReference: string;
  orderId: string;
  environment: 'sandbox';
  status: string;
  lastPaymentStatus?: string;
  paymentId?: string;
  amountMinorUnits: number;
  reconciled: true;
}

/**
 * Reads all payments for a sandbox order from Cashfree, records PII-minimised event
 * facts idempotently, and marks only the PaymentAttempt ledger as PAID. It never
 * mutates Booking.paymentStatus or Booking.status; test traffic cannot become revenue.
 */
async function reconcileAttempt(
  attempt: PaymentAttemptDocument,
  source: 'WEBHOOK' | 'OWNER_MANUAL',
  eventType: string,
  targetPaymentId?: string
): Promise<CashfreeServiceResult<CashfreeReconciliationResult>> {
  const config = getCashfreeSandboxConfig();
  if (!config) return fail('Cashfree sandbox is not configured', 503);

  let rows: CashfreePayment[];
  try {
    rows = await getCashfreeOrderPayments(config, attempt.orderId);
  } catch {
    return fail('Cashfree status could not be fetched. Retry reconciliation.', 503);
  }

  const matchingRows = rows.filter(row =>
    String(row.order_id ?? '') === attempt.orderId &&
    (targetPaymentId ? String(row.cf_payment_id ?? '') === targetPaymentId : true)
  );
  if (targetPaymentId && matchingRows.length === 0) {
    return fail('Cashfree has not returned this payment attempt yet. Retry reconciliation.', 503);
  }

  const sorted = matchingRows.sort((a, b) => {
    const aTime = parsedDate(a.payment_completion_time ?? a.payment_time)?.getTime() ?? 0;
    const bTime = parsedDate(b.payment_completion_time ?? b.payment_time)?.getTime() ?? 0;
    return bTime - aTime;
  });
  const selected = sorted.find(row => row.payment_status === 'SUCCESS') ?? sorted[0];

  for (const payment of sorted) {
    const paymentId = String(payment.cf_payment_id ?? '');
    const status = String(payment.payment_status ?? '');
    if (!paymentId || !status) continue;

    const money = getCashfreeAmount(payment);
    if (money.order === null || money.payment === null || money.currency !== 'INR') continue;
    const paymentTime = payment.payment_completion_time ?? payment.payment_time;
    const fingerprint = eventFingerprint({
      environment: 'sandbox',
      orderId: attempt.orderId,
      paymentId,
      status,
      paymentTime
    });

    await PaymentEvent.updateOne(
      { eventFingerprint: fingerprint },
      {
        $setOnInsert: {
          paymentAttemptId: attempt._id,
          provider: 'cashfree',
          environment: 'sandbox',
          orderId: attempt.orderId,
          paymentId,
          eventFingerprint: fingerprint,
          eventType,
          paymentStatus: status,
          orderAmountMinorUnits: money.order,
          paymentAmountMinorUnits: money.payment,
          currency: 'INR',
          verified: true,
          source,
          ...(parsedDate(paymentTime) ? { providerEventAt: parsedDate(paymentTime) } : {}),
          receivedAt: new Date()
        }
      },
      { upsert: true }
    );
  }

  if (selected) {
    const money = getCashfreeAmount(selected);
    const paymentId = String(selected.cf_payment_id ?? '');
    const paymentStatus = String(selected.payment_status ?? '');
    const paymentDate = parsedDate(selected.payment_completion_time ?? selected.payment_time);
    const amountMatches =
      money.order === attempt.amountMinorUnits &&
      money.payment === attempt.amountMinorUnits &&
      money.currency === attempt.currency;

    if (paymentStatus === 'SUCCESS' && !amountMatches) {
      await PaymentAttempt.updateOne(
        { _id: attempt._id, status: { $ne: 'PAID' } },
        {
          $set: {
            status: 'RECONCILIATION_REQUIRED',
            lastPaymentId: paymentId,
            lastPaymentStatus: 'SUCCESS',
            lastPaymentAmountMinorUnits: money.payment,
            lastReconciledAt: new Date(),
            lastReconciliationSource: source
          }
        }
      );
    } else if (paymentStatus === 'SUCCESS' && amountMatches) {
      await PaymentAttempt.updateOne(
        { _id: attempt._id, status: { $ne: 'PAID' } },
        {
          $set: {
            status: 'PAID',
            lastPaymentId: paymentId,
            lastPaymentStatus: 'SUCCESS',
            lastPaymentAmountMinorUnits: money.payment,
            ...(paymentDate ? { lastPaymentAt: paymentDate, paidAt: paymentDate } : { paidAt: new Date() }),
            lastReconciledAt: new Date(),
            lastReconciliationSource: source
          }
        }
      );
    } else if (paymentStatus === 'FAILED' || paymentStatus === 'USER_DROPPED' || paymentStatus === 'PENDING' || paymentStatus === 'NOT_ATTEMPTED' || paymentStatus === 'VOID' || paymentStatus === 'CANCELLED') {
      await PaymentAttempt.updateOne(
        { _id: attempt._id, status: { $nin: ['PAID', 'RECONCILIATION_REQUIRED'] } },
        {
          $set: {
            status: 'ACTIVE',
            lastPaymentId: paymentId,
            lastPaymentStatus: paymentStatus,
            lastPaymentAmountMinorUnits: money.payment,
            ...(paymentDate ? { lastPaymentAt: paymentDate } : {}),
            lastReconciledAt: new Date(),
            lastReconciliationSource: source
          }
        }
      );
    }
  } else {
    await PaymentAttempt.updateOne(
      { _id: attempt._id, status: { $ne: 'PAID' } },
      { $set: { lastReconciledAt: new Date(), lastReconciliationSource: source } }
    );
  }

  const current = await PaymentAttempt.findById(attempt._id).lean() as PaymentAttemptDocument | null;
  if (!current) return fail('Payment attempt is no longer available', 404);
  return {
    ok: true,
    value: {
      bookingReference: current.bookingReference,
      orderId: current.orderId,
      environment: 'sandbox',
      status: current.status,
      lastPaymentStatus: current.lastPaymentStatus,
      paymentId: current.lastPaymentId,
      amountMinorUnits: current.amountMinorUnits,
      reconciled: true
    }
  };
}

export async function reconcileCashfreeSandboxPayment(bookingReferenceRaw: unknown): Promise<CashfreeServiceResult<CashfreeReconciliationResult>> {
  if (typeof bookingReferenceRaw !== 'string' || !/^TAV-[A-F0-9]{24}$/i.test(bookingReferenceRaw.trim())) {
    return fail('A valid booking reference is required', 400);
  }
  await connectDB();
  const attempt = await PaymentAttempt.findOne({
    provider: 'cashfree',
    environment: 'sandbox',
    bookingReference: bookingReferenceRaw.trim().toUpperCase()
  }).lean() as PaymentAttemptDocument | null;
  if (!attempt) return fail('No Cashfree sandbox attempt exists for this booking', 404);
  return reconcileAttempt(attempt, 'OWNER_MANUAL', 'OWNER_MANUAL_RECONCILIATION');
}

/** Called only after raw-body signature verification in the webhook HTTP route. */
export async function processCashfreeSandboxWebhook(input: {
  rawBody: string;
  signature: string | null;
  timestamp: string | null;
}): Promise<CashfreeServiceResult<{ received: true; ignored?: boolean; duplicateSafe: true }>> {
  const config = getCashfreeSandboxConfig();
  if (!config) return fail('Cashfree sandbox webhook is not configured', 503);

  if (!verifyCashfreeWebhookSignature({
    signature: input.signature,
    timestamp: input.timestamp,
    rawBody: input.rawBody,
    clientSecret: config.clientSecret
  })) return fail('Invalid Cashfree webhook signature', 400);

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.rawBody);
  } catch {
    return fail('Invalid webhook payload', 400);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fail('Invalid webhook payload', 400);
  const body = parsed as Record<string, unknown>;
  const type = typeof body.type === 'string' ? body.type : '';
  const data = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data as Record<string, unknown> : null;
  const order = data?.order && typeof data.order === 'object' && !Array.isArray(data.order) ? data.order as Record<string, unknown> : null;
  const payment = data?.payment && typeof data.payment === 'object' && !Array.isArray(data.payment) ? data.payment as Record<string, unknown> : null;
  const orderId = typeof order?.order_id === 'string' ? order.order_id : '';
  const paymentId = payment?.cf_payment_id === undefined ? '' : String(payment.cf_payment_id);

  const expectedByType: Record<string, string> = {
    PAYMENT_SUCCESS_WEBHOOK: 'SUCCESS',
    PAYMENT_FAILED_WEBHOOK: 'FAILED',
    PAYMENT_USER_DROPPED_WEBHOOK: 'USER_DROPPED'
  };
  const expectedStatus = expectedByType[type];
  if (!expectedStatus || !orderId || !paymentId) return fail('Unsupported or incomplete Cashfree payment webhook', 400);

  await connectDB();
  const attempt = await PaymentAttempt.findOne({
    provider: 'cashfree',
    environment: 'sandbox',
    orderId
  }).lean() as PaymentAttemptDocument | null;

  // A valid Cashfree callback for an order unknown to this application is safely
  // acknowledged. It must not create a Booking or financial record on its own.
  if (!attempt) return { ok: true, value: { received: true, ignored: true, duplicateSafe: true } };

  const result = await reconcileAttempt(attempt, 'WEBHOOK', type, paymentId);
  if (!result.ok) return result;

  if (result.value.lastPaymentStatus !== expectedStatus && result.value.status !== 'PAID' && result.value.status !== 'RECONCILIATION_REQUIRED') {
    return fail('Cashfree payment state is not yet authoritative. Retry the webhook.', 503);
  }
  return { ok: true, value: { received: true, duplicateSafe: true } };
}
