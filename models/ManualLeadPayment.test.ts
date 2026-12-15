import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { ManualLeadPayment, MANUAL_PAYMENT_METHODS, MANUAL_PAYMENT_STATUSES } from './ManualLeadPayment';

async function validationError(doc: InstanceType<typeof ManualLeadPayment>) {
  try { await doc.validate(); return undefined; }
  catch (error) { return error as mongoose.Error.ValidationError; }
}

function valid(overrides: Record<string, unknown> = {}) {
  return {
    leadId: new mongoose.Types.ObjectId(),
    amountMinorUnits: 125050,
    currency: 'INR',
    method: 'UPI',
    paymentDate: new Date('2026-12-15T00:00:00.000Z'),
    status: 'PENDING_VERIFICATION',
    recordedBy: 'owner@example.com',
    history: [{ at: new Date('2026-12-15T00:00:00.000Z'), status: 'PENDING_VERIFICATION', actor: 'owner@example.com' }],
    ...overrides
  };
}

describe('ManualLeadPayment schema', () => {
  it('accepts a valid UPI payment entry and defaults currency/status', async () => {
    const doc = new ManualLeadPayment(valid());
    expect(await validationError(doc)).toBeUndefined();
    expect(doc.currency).toBe('INR');
    expect(doc.status).toBe('PENDING_VERIFICATION');
  });

  it('rejects zero, negative and fractional paise amounts', async () => {
    for (const amountMinorUnits of [0, -1, 10.5, Number.MAX_SAFE_INTEGER + 1]) {
      const doc = new ManualLeadPayment(valid({ amountMinorUnits }));
      expect((await validationError(doc))?.errors.amountMinorUnits).toBeDefined();
    }
  });

  it('accepts only documented methods and statuses', async () => {
    for (const method of MANUAL_PAYMENT_METHODS) expect(await validationError(new ManualLeadPayment(valid({ method })))).toBeUndefined();
    for (const status of MANUAL_PAYMENT_STATUSES) expect(await validationError(new ManualLeadPayment(valid({ status })))).toBeUndefined();
    expect((await validationError(new ManualLeadPayment(valid({ method: 'CARD' })) ))?.errors.method).toBeDefined();
    expect((await validationError(new ManualLeadPayment(valid({ status: 'CAPTURED' })) ))?.errors.status).toBeDefined();
  });

  it('keeps a unique partial index for transaction reference deduplication', () => {
    const index = ManualLeadPayment.schema.indexes().find(([fields]) => Object.keys(fields).length === 1 && fields.referenceKey === 1);
    expect(index?.[1]).toMatchObject({ unique: true, partialFilterExpression: { referenceKey: { $type: 'string' } } });
  });

  it('does not expose the normalized transaction reference on ordinary reads', () => {
    expect(ManualLeadPayment.schema.path('referenceKey')?.options.select).toBe(false);
  });
});
