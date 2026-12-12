import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { PaymentEvent } from './PaymentEvent';

describe('PaymentEvent model', () => {
  it('accepts a verified Cashfree sandbox payment event', async () => {
    const doc = new PaymentEvent({
      paymentAttemptId: new mongoose.Types.ObjectId(),
      provider: 'cashfree',
      environment: 'sandbox',
      orderId: 'TAVCF_TAV-AAAAAAAAAAAAAAAAAAAAAAAA',
      paymentId: 'cf_12345',
      eventFingerprint: 'a'.repeat(64),
      eventType: 'PAYMENT_SUCCESS_WEBHOOK',
      paymentStatus: 'SUCCESS',
      orderAmountMinorUnits: 10000,
      paymentAmountMinorUnits: 10000,
      currency: 'INR',
      verified: true,
      source: 'WEBHOOK',
      receivedAt: new Date()
    });
    await expect(doc.validate()).resolves.toBeUndefined();
  });

  it('rejects events that are not marked verified', async () => {
    const doc = new PaymentEvent({
      paymentAttemptId: new mongoose.Types.ObjectId(),
      provider: 'cashfree',
      environment: 'sandbox',
      orderId: 'TAVCF_TAV-AAAAAAAAAAAAAAAAAAAAAAAA',
      paymentId: 'cf_12345',
      eventFingerprint: 'b'.repeat(64),
      eventType: 'PAYMENT_SUCCESS_WEBHOOK',
      paymentStatus: 'SUCCESS',
      orderAmountMinorUnits: 10000,
      paymentAmountMinorUnits: 10000,
      currency: 'INR',
      verified: false,
      source: 'WEBHOOK'
    });
    await expect(doc.validate()).rejects.toBeInstanceOf(mongoose.Error.ValidationError);
  });

  it('has a unique idempotency fingerprint and no raw-body/customer/card fields', () => {
    const indexes = PaymentEvent.schema.indexes();
    expect(indexes.some(([fields, options]) => fields.eventFingerprint === 1 && options.unique === true)).toBe(true);
    const paths = Object.keys(PaymentEvent.schema.paths);
    expect(paths.filter(path => /rawBody|customer|phone|email|card|cvv|secret/i.test(path))).toEqual([]);
  });
});
