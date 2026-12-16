import { describe, expect, it } from 'vitest';
import { buildAgentTeamReport, type AgentMetrics } from './team';

const metrics: AgentMetrics = {
  leadSummary: {
    total: 20, newLeads: 8, dueToday: 2, overdue: 4, unassigned: 5, newWithoutFirstContact: 3, activeWithoutFollowUp: 7, qualified: 3, quoteSent: 2, won: 0, lost: 1,
    bySource: { meta: 12, website: 8 }, aiQualification: { HOT: 2, WARM: 4, COLD: 1, NEEDS_INFO: 5 }
  },
  leadQuality: {
    submittedEnquiries: 18, missingDestination: 2, missingTravelDates: 9, missingBudget: 12,
    missingPickupLocation: 4, missingTravellerCount: 3, withoutCampaignAttribution: 18, withoutFollowUp: 7
  },
  quotations: { draft: 3, ready_for_review: 1, shared: 2, viewed: 0, accepted: 0, rejected: 0, expired: 0, converted: 0 },
  quotationFunnel: { total: 6, linkedLeadsWithQuotes: 4, staleOpenQuotes: 2 },
  bookingFunnel: { requestsTotal: 2, requestsByStatus: { new: 2 }, requestsByType: { journey: 2 }, financialRecords: 0, paymentStatusCounts: {}, fulfilmentStatusCounts: {}, paymentVerificationIntegrated: true, manualPayments: { recordsTotal: 3, verifiedRecords: 1, pendingVerificationRecords: 1, rejectedRecords: 1, verifiedAmountMinorUnits: 125050, pendingAmountMinorUnits: 50000 } },
  suppliers: {
    activeSuppliers: 3, inactiveSuppliers: 1, archivedSuppliers: 0, suppliersByType: { hotel: 2, taxi: 1 },
    activeRates: { hotel: { total: 4, expired: 1 }, transport: { total: 2, expired: 0 } },
    historical: { archivedRates: 0, ratesOfArchivedSuppliers: 0, ratesOfInactiveSuppliers: 0 },
    availabilityByStatus: { not_checked: 5, unavailable: 1, confirmed: 2 }, historicalAvailabilityRecords: 1
  }
};

describe('buildAgentTeamReport', () => {
  it('coordinates seven specialist roles and ranks urgent tasks first', () => {
    const report = buildAgentTeamReport(metrics, new Date('2026-12-12T10:00:00.000Z'));
    expect(report.agents.map(agent => agent.id)).toEqual([
      'manager', 'business_analyst', 'sales', 'marketing', 'operations', 'product_ux', 'developer_qa'
    ]);
    expect(report.priorityTasks[0].priority).toBe('urgent');
    expect(report.priorityTasks.some(task => task.id === 'overdue-followups')).toBe(true);
    expect(report.agents.find(agent => agent.id === 'operations')?.findings.some(task => task.id === 'expired-rates')).toBe(true);
  });

  it('never describes lead volume or WON stage as paid revenue', () => {
    const report = buildAgentTeamReport(metrics);
    expect(report.agents.find(agent => agent.id === 'business_analyst')?.findings.some(
      finding => /payment|paid revenue/i.test(finding.evidence)
    )).toBe(false);
  });

  it('creates a safe baseline when data is empty', () => {
    const empty: AgentMetrics = {
      leadSummary: { total: 0, newLeads: 0, dueToday: 0, overdue: 0, unassigned: 0, newWithoutFirstContact: 0, activeWithoutFollowUp: 0, qualified: 0, quoteSent: 0, won: 0, lost: 0, bySource: {}, aiQualification: {} },
      leadQuality: { submittedEnquiries: 0, missingDestination: 0, missingTravelDates: 0, missingBudget: 0, missingPickupLocation: 0, missingTravellerCount: 0, withoutCampaignAttribution: 0, withoutFollowUp: 0 },
      quotations: {},
      quotationFunnel: { total: 0, linkedLeadsWithQuotes: 0, staleOpenQuotes: 0 },
      bookingFunnel: { requestsTotal: 0, requestsByStatus: {}, requestsByType: {}, financialRecords: 0, paymentStatusCounts: {}, fulfilmentStatusCounts: {}, paymentVerificationIntegrated: true, manualPayments: { recordsTotal: 0, verifiedRecords: 0, pendingVerificationRecords: 0, rejectedRecords: 0, verifiedAmountMinorUnits: 0, pendingAmountMinorUnits: 0 } },
      suppliers: { activeSuppliers: 0, inactiveSuppliers: 0, archivedSuppliers: 0, suppliersByType: {}, activeRates: {}, historical: { archivedRates: 0, ratesOfArchivedSuppliers: 0, ratesOfInactiveSuppliers: 0 }, availabilityByStatus: {}, historicalAvailabilityRecords: 0 }
    };
    const report = buildAgentTeamReport(empty);
    expect(report.agents).toHaveLength(7);
    expect(report.priorityTasks.length).toBeGreaterThan(0);
    expect(report.summary).toContain('0 CRM leads');
  });

  it('surfaces follow-up, stale-quote and payment-integration blockers without equating requests to revenue', () => {
    const report = buildAgentTeamReport(metrics);
    const sales = report.agents.find(agent => agent.id === 'sales');
    const ops = report.agents.find(agent => agent.id === 'operations');
    const marketing = report.agents.find(agent => agent.id === 'marketing');
    const developer = report.agents.find(agent => agent.id === 'developer_qa');
    expect(sales?.findings.some(finding => finding.id === 'active-no-followup')).toBe(true);
    expect(sales?.findings.some(finding => finding.id === 'stale-quotes')).toBe(true);
    expect(ops?.findings.some(finding => finding.id === 'booking-requests-not-payment')).toBe(true);
    expect(marketing?.findings.some(finding => finding.id === 'roas-not-measurable')).toBe(true);
    expect(developer?.findings.some(finding => finding.id === 'qa-payment-integration-blocker')).toBe(true);
  });

  it('reports owner-verified manual receipts separately from sandbox online payments', () => {
    const report = buildAgentTeamReport(metrics);
    expect(report.metrics.bookingFunnel.manualPayments).toMatchObject({
      recordsTotal: 3, verifiedRecords: 1, pendingVerificationRecords: 1, rejectedRecords: 1,
      verifiedAmountMinorUnits: 125050, pendingAmountMinorUnits: 50000
    });
    expect(report.summary).toContain('₹1,250.5 owner-verified manual receipts');
    expect(report.summary).toContain('sandbox-gated');
  });

  it('labels the developer role as approval-gated', () => {
    const report = buildAgentTeamReport(metrics);
    expect(report.agents.find(agent => agent.id === 'developer_qa')?.operatingMode).toBe('approval-gated');
  });
});
