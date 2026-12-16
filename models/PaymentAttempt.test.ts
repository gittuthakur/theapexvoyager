import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { PaymentAttempt } from './PaymentAttempt';

async function validationError(doc: InstanceType<typeof PaymentAttempt>) {
  try {
    await doc.validate();
    return undefined;
  } catch (error) {
    return error as mongoose.Error.ValidationError;
  }
}

function valid(overrides: Record<string, unknown> = {}) {
  return {
    bookingId: new mongoose.Types.ObjectId(),
    bookingReference: 'TAV-AAAAAAAAAAAAAAAAAAAAAAAA',
    provider: 'cashfree',
    environment: 'sandbox',
    orderId: 'TAVCF_TAV-AAAAAAAAAAAAAAAAAAAAAAAA',
    idempotencyKey: 'a-b-c-test-idempotency',
    amountMinorUnits: 10000,
    currency: 'INR',
    status: 'CREATING',
    ...overrides
  };
}

describe('PaymentAttempt model', () => {
  it('accepts a valid INR sandbox attempt', async () => {
    expect(await validationError(new PaymentAttempt(valid()))).toBeUndefined();
  });

  it('rejects amounts below INR 1 and non-integer minor units', async () => {
    expect((await validationError(new PaymentAttempt(valid({ amountMinorUnits: 99 }))))?.errors.amountMinorUnits).toBeDefined();
    expect((await validationError(new PaymentAttempt(valid({ amountMinorUnits: 100.5 }))))?.errors.amountMinorUnits).toBeDefined();
  });

  it('rejects production as an attempt environment in this sandbox-only release', async () => {
    expect((await validationError(new PaymentAttempt(valid({ environment: 'production' }))))?.errors.environment).toBeDefined();
  });

  it('defines unique booking/env/provider and order/env/provider indexes', () => {
    const indexes = PaymentAttempt.schema.indexes();
    expect(indexes.some(([fields, options]) => fields.provider === 1 && fields.environment === 1 && fields.bookingReference === 1 && options.unique === true)).toBe(true);
    expect(indexes.some(([fields, options]) => fields.provider === 1 && fields.environment === 1 && fields.orderId === 1 && options.unique === true)).toBe(true);
  });

  it('keeps the Cashfree payment session and idempotency key excluded from normal reads', () => {
    expect(PaymentAttempt.schema.path('paymentSessionId')?.options.select).toBe(false);
    expect(PaymentAttempt.schema.path('idempotencyKey')?.options.select).toBe(false);
  });

  it('stores no payment card or secret material', () => {
    const paths = Object.keys(PaymentAttempt.schema.paths);
    expect(paths.filter(path => /card|cvv|secret|password|webhook/i.test(path))).toEqual([]);
  });
});
