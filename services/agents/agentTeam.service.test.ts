import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connectDB: vi.fn(),
  leadAggregate: vi.fn(),
  leadCount: vi.fn(),
  quotationAggregate: vi.fn(),
  quotationDistinct: vi.fn(),
  quotationCount: vi.fn(),
  bookingAggregate: vi.fn(),
  manualPaymentAggregate: vi.fn(),
  bookingRequestAggregate: vi.fn(),
  agentRunCreate: vi.fn(),
  supplierOverview: vi.fn()
}));

vi.mock('@/lib/mongodb', () => ({ connectDB: mocks.connectDB }));
vi.mock('@/models/Lead', () => ({ Lead: { aggregate: mocks.leadAggregate, countDocuments: mocks.leadCount } }));
vi.mock('@/models/Quotation', () => ({ Quotation: { aggregate: mocks.quotationAggregate, distinct: mocks.quotationDistinct, countDocuments: mocks.quotationCount } }));
vi.mock('@/models/Booking', () => ({ Booking: { aggregate: mocks.bookingAggregate } }));
vi.mock('@/models/BookingRequest', () => ({ BookingRequest: { aggregate: mocks.bookingRequestAggregate } }));
vi.mock('@/models/ManualLeadPayment', () => ({ ManualLeadPayment: { aggregate: mocks.manualPaymentAggregate } }));
vi.mock('@/models/AgentRun', () => ({ AgentRun: { create: mocks.agentRunCreate } }));
vi.mock('@/services/supplier/supplier.service', () => ({ supplierOverview: mocks.supplierOverview }));

const { collectAgentMetrics, runAgentTeam } = await import('./agentTeam.service');

const supplierStats = {
  activeSuppliers: 2,
  inactiveSuppliers: 1,
  archivedSuppliers: 0,
  suppliersByType: { hotel: 1, taxi: 1 },
  activeRates: { hotel: { total: 2, expired: 1 }, transport: { total: 1, expired: 0 } },
  historical: { archivedRates: 0, ratesOfArchivedSuppliers: 0, ratesOfInactiveSuppliers: 0 },
  availabilityByStatus: { not_checked: 2, confirmed: 1 },
  historicalAvailabilityRecords: 0
};

function prepareMetrics() {
  mocks.connectDB.mockResolvedValue(undefined);
  mocks.leadAggregate
    .mockResolvedValueOnce([{ _id: 'NEW', count: 5 }, { _id: 'WON', count: 2 }])
    .mockResolvedValueOnce([{ _id: 'meta', count: 4 }, { _id: 'website', count: 3 }])
    .mockResolvedValueOnce([{ _id: 'HOT', count: 1 }, { _id: 'WARM', count: 2 }])
    .mockResolvedValueOnce([{
      submittedEnquiries: 7,
      missingDestination: 1,
      missingTravelDates: 2,
      missingBudget: 3,
      missingPickupLocation: 1,
      missingTravellerCount: 1,
      withoutCampaignAttribution: 5,
      withoutFollowUp: 4
    }]);
  mocks.leadCount
    .mockResolvedValueOnce(2) // due today
    .mockResolvedValueOnce(1) // overdue
    .mockResolvedValueOnce(3) // unassigned
    .mockResolvedValueOnce(4) // NEW without first contact
    .mockResolvedValueOnce(6); // active without next follow-up
  mocks.quotationAggregate.mockResolvedValue([{ _id: 'draft', count: 1 }, { _id: 'shared', count: 2 }]);
  mocks.quotationDistinct.mockResolvedValue(['lead-a', 'lead-b']);
  mocks.quotationCount.mockResolvedValue(1);
  mocks.bookingRequestAggregate
    .mockResolvedValueOnce([{ _id: 'new', count: 2 }, { _id: 'confirmed', count: 1 }])
    .mockResolvedValueOnce([{ _id: 'journey', count: 2 }, { _id: 'stay', count: 1 }]);
  mocks.bookingAggregate
    .mockResolvedValueOnce([{ _id: 'NOT_INITIATED', count: 1 }, { _id: 'CAPTURED', count: 1 }])
    .mockResolvedValueOnce([{ _id: 'NOT_STARTED', count: 2 }]);
  mocks.manualPaymentAggregate.mockResolvedValue([
    { _id: 'VERIFIED', records: 1, amountMinorUnits: 125050 },
    { _id: 'PENDING_VERIFICATION', records: 2, amountMinorUnits: 50000 }
  ]);
  mocks.supplierOverview.mockResolvedValue(supplierStats);
  mocks.agentRunCreate.mockResolvedValue({ _id: 'agent-run-id' });
}

beforeEach(() => {
  Object.values(mocks).forEach(mock => mock.mockReset());
  prepareMetrics();
});

describe('collectAgentMetrics', () => {
  it('collects separate enquiry, quotation, booking-request, payment-state and supplier aggregates', async () => {
    const metrics = await collectAgentMetrics(new Date('2026-12-12T05:00:00.000Z'));

    expect(metrics.leadSummary).toMatchObject({
      total: 7, newLeads: 5, won: 2, dueToday: 2, overdue: 1, unassigned: 3,
      newWithoutFirstContact: 4, activeWithoutFollowUp: 6
    });
    expect(metrics.leadQuality).toMatchObject({ submittedEnquiries: 7, missingTravelDates: 2, withoutCampaignAttribution: 5 });
    expect(metrics.quotationFunnel).toEqual({ total: 3, linkedLeadsWithQuotes: 2, staleOpenQuotes: 1 });
    expect(metrics.bookingFunnel).toMatchObject({
      requestsTotal: 3,
      requestsByStatus: { new: 2, confirmed: 1 },
      requestsByType: { journey: 2, stay: 1 },
      financialRecords: 2,
      paymentStatusCounts: { NOT_INITIATED: 1, CAPTURED: 1 },
      fulfilmentStatusCounts: { NOT_STARTED: 2 },
      paymentVerificationIntegrated: true,
      manualPayments: { recordsTotal: 3, verifiedRecords: 1, pendingVerificationRecords: 2, rejectedRecords: 0, verifiedAmountMinorUnits: 125050, pendingAmountMinorUnits: 50000 }
    });
    expect(metrics.suppliers).toEqual(supplierStats);
  });

  it('aggregates manual receipts separately by verification status and never treats pending receipts as collected revenue', async () => {
    const metrics = await collectAgentMetrics();
    expect(metrics.bookingFunnel.manualPayments).toEqual({
      recordsTotal: 3,
      verifiedRecords: 1,
      pendingVerificationRecords: 2,
      rejectedRecords: 0,
      verifiedAmountMinorUnits: 125050,
      pendingAmountMinorUnits: 50000
    });
    expect(mocks.manualPaymentAggregate).toHaveBeenCalledWith([
      { $group: { _id: '$status', records: { $sum: 1 }, amountMinorUnits: { $sum: '$amountMinorUnits' } } }
    ]);
  });

  it('does not fetch or return customer names, contact data, quote payloads or supplier costs', async () => {
    const metrics = await collectAgentMetrics();
    const reportText = JSON.stringify(metrics);
    expect(reportText).not.toMatch(/phone|email|customerName|supplierPrice|netRate|margin|profit/i);
  });
});

describe('runAgentTeam', () => {
  it('persists only a schema-v2 aggregate report with the authenticated actor label', async () => {
    const report = await runAgentTeam('owner@example.com', new Date('2026-12-12T05:00:00.000Z'));
    expect(report.version).toBe(2);
    expect(report.agents).toHaveLength(7);
    expect(report.metrics.bookingFunnel.paymentVerificationIntegrated).toBe(true);
    expect(mocks.agentRunCreate).toHaveBeenCalledTimes(1);
    expect(mocks.agentRunCreate.mock.calls[0][0]).toMatchObject({
      actor: 'owner@example.com',
      runAt: new Date('2026-12-12T05:00:00.000Z'),
      report
    });
  });
});
