import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  leadFindById: vi.fn(),
  paymentFind: vi.fn(),
  paymentFindOne: vi.fn(),
  paymentFindOneAndUpdate: vi.fn(),
  paymentCreate: vi.fn()
}));
vi.mock('@/lib/mongodb', () => ({ connectDB: vi.fn() }));
vi.mock('@/models/Lead', () => ({ Lead: { findById: m.leadFindById } }));
vi.mock('@/models/ManualLeadPayment', () => ({
  ManualLeadPayment: {
    find: m.paymentFind,
    findOne: m.paymentFindOne,
    findOneAndUpdate: m.paymentFindOneAndUpdate,
    create: m.paymentCreate
  },
  MANUAL_PAYMENT_METHODS: ['UPI', 'BANK_TRANSFER', 'CASH', 'OTHER']
}));
const svc = await import('./manualLeadPayment.service');
const ID = 'a'.repeat(24);
const PID = 'b'.repeat(24);
const now = new Date('2026-12-15T10:00:00.000Z');
const paymentDoc = (overrides: Record<string, unknown> = {}) => ({
  _id: PID, leadId: ID, amountMinorUnits: 125050, currency: 'INR', method: 'UPI',
  paymentDate: now, reference: '123456789012', note: 'Advance', status: 'PENDING_VERIFICATION',
  recordedBy: 'owner@example.com', history: [{ at: now, status: 'PENDING_VERIFICATION', actor: 'owner@example.com' }],
  createdAt: now, updatedAt: now, ...overrides
});
beforeEach(() => {
  Object.values(m).forEach(fn => fn.mockReset());
  m.leadFindById.mockResolvedValue({ _id: ID, finalAmount: 5000, bookingReference: 'TAV-2026-01' });
  m.paymentFindOne.mockResolvedValue(null);
  m.paymentCreate.mockImplementation(async (value: object) => ({ ...paymentDoc(), ...value }));
  m.paymentFindOneAndUpdate.mockResolvedValue(paymentDoc({ status: 'VERIFIED', verifiedBy: 'owner@example.com', verifiedAt: now }));
});

describe('parseRupeesToMinorUnits', () => {
  it.each([['1', 100], ['125.5', 12550], ['125.05', 12505], ['1000000000', 100000000000]])('converts %s exactly to paise', (value, expected) => {
    expect(svc.parseRupeesToMinorUnits(value)).toBe(expected);
  });
  it.each(['0', '-1', '1.999', '01', '1,000', '1e3', '', '1000000001', '₹100'])('rejects invalid amount %s', value => {
    expect(svc.parseRupeesToMinorUnits(value)).toBeNull();
  });
});

describe('manual payment creation', () => {
  it('creates a pending entry linked to the lead and its booking reference', async () => {
    const result = await svc.createManualLeadPayment(ID, {
      amountRupees: '1250.50', method: 'UPI', paymentDate: '2026-12-15', reference: '123456789012', note: 'Advance'
    }, 'owner@example.com');
    expect(result.ok).toBe(true);
    expect(m.paymentCreate).toHaveBeenCalledWith(expect.objectContaining({
      leadId: expect.anything(), bookingReference: 'TAV-2026-01', amountMinorUnits: 125050,
      status: 'PENDING_VERIFICATION', recordedBy: 'owner@example.com'
    }));
  });
  it('rejects an already recorded transaction reference', async () => {
    m.paymentFindOne.mockResolvedValue(paymentDoc());
    const result = await svc.createManualLeadPayment(ID, { amountRupees: '100', method: 'UPI', paymentDate: '2026-12-15', reference: '123456789012' }, 'owner');
    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(m.paymentCreate).not.toHaveBeenCalled();
  });
  it('requires a real lead and a valid payment date/method/amount', async () => {
    expect(await svc.createManualLeadPayment('bad', { amountRupees: '10', method: 'UPI', paymentDate: '2026-12-15' }, 'owner')).toMatchObject({ ok: false, status: 404 });
    expect(await svc.createManualLeadPayment(ID, { amountRupees: '10.001', method: 'UPI', paymentDate: '2026-12-15' }, 'owner')).toMatchObject({ ok: false, status: 400 });
    expect(await svc.createManualLeadPayment(ID, { amountRupees: '10', method: 'CARD', paymentDate: '2026-12-15' }, 'owner')).toMatchObject({ ok: false, status: 400 });
    expect(await svc.createManualLeadPayment(ID, { amountRupees: '10', method: 'UPI', paymentDate: '2099-01-01' }, 'owner')).toMatchObject({ ok: false, status: 400 });
  });
});

describe('manual payment verification', () => {
  it('uses a compare-and-set so only a pending entry can be verified', async () => {
    const result = await svc.updateManualLeadPaymentStatus(ID, PID, 'verify', 'owner@example.com');
    expect(result).toMatchObject({ ok: true, value: { status: 'VERIFIED', verifiedBy: 'owner@example.com' } });
    expect(m.paymentFindOneAndUpdate).toHaveBeenCalledWith(
      { _id: PID, leadId: ID, status: 'PENDING_VERIFICATION' },
      expect.objectContaining({ $set: expect.objectContaining({ status: 'VERIFIED', verifiedBy: 'owner@example.com' }) }),
      { new: true, runValidators: true }
    );
  });
  it('requires a reason for rejection and records it in history', async () => {
    expect(await svc.updateManualLeadPaymentStatus(ID, PID, 'reject', 'owner')).toMatchObject({ ok: false, status: 400 });
    const result = await svc.updateManualLeadPaymentStatus(ID, PID, 'reject', 'owner', 'Not found in bank statement');
    expect(result.ok).toBe(true);
    expect(m.paymentFindOneAndUpdate.mock.calls[0][1]).toMatchObject({
      $set: { status: 'REJECTED', rejectionReason: 'Not found in bank statement' },
      $push: { history: expect.objectContaining({ status: 'REJECTED', actor: 'owner', note: 'Not found in bank statement' }) }
    });
  });
  it('does not allow a processed record to be changed again', async () => {
    m.paymentFindOneAndUpdate.mockResolvedValue(null);
    m.paymentFindOne.mockResolvedValue(paymentDoc({ status: 'VERIFIED' }));
    expect(await svc.updateManualLeadPaymentStatus(ID, PID, 'reject', 'owner', 'No')).toMatchObject({ ok: false, status: 409 });
  });
});
