import { connectDB } from '@/lib/mongodb';
import { TERMINAL_STATUSES } from '@/lib/leads';
import { Lead } from '@/models/Lead';
import { Quotation } from '@/models/Quotation';
import { Booking } from '@/models/Booking';
import { BookingRequest } from '@/models/BookingRequest';
import { ManualLeadPayment } from '@/models/ManualLeadPayment';
import { AgentRun } from '@/models/AgentRun';
import { supplierOverview } from '@/services/supplier/supplier.service';
import { buildAgentTeamReport, type AgentMetrics, type AgentTeamReport } from '@/lib/agents/team';

const CUSTOMER_ENQUIRY_CAPTURE_KINDS = ['FORM_SUBMITTED', 'META_LEAD_AD', 'GOOGLE_LEAD_AD', 'WHATSAPP_CHAT'] as const;

function istDayBounds(today: string) {
  const start = new Date(`${today}T00:00:00+05:30`);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

/** Reads aggregate counts only. No customer names, phone numbers, messages, supplier costs or quote payloads are returned. */
export async function collectAgentMetrics(now = new Date()): Promise<AgentMetrics> {
  await connectDB();
  const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const { start, end } = istDayBounds(today);
  const active = { status: { $nin: [...TERMINAL_STATUSES] } };
  const [statusRows, sourceRows, qualificationRows, dueToday, overdue, unassigned, newWithoutFirstContact, activeWithoutFollowUp, qualityRows, quotationRows, linkedQuoteLeadIds, staleOpenQuotes, bookingRequestStatusRows, bookingRequestTypeRows, paymentStatusRows, fulfilmentStatusRows, manualPaymentRows, suppliers] = await Promise.all([
    Lead.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Lead.aggregate([{ $group: { _id: '$source', count: { $sum: 1 } } }]),
    Lead.aggregate([
      { $match: { 'aiAnalysis.status': 'COMPLETED' } },
      { $group: { _id: '$aiAnalysis.result.qualification', count: { $sum: 1 } } }
    ]),
    Lead.countDocuments({ ...active, nextFollowUpAt: { $gte: start, $lt: end } }),
    Lead.countDocuments({ ...active, nextFollowUpAt: { $lt: start } }),
    Lead.countDocuments({ ...active, $or: [{ assignedTo: { $exists: false } }, { assignedTo: null }, { assignedTo: '' }] }),
    Lead.countDocuments({ status: 'NEW', $or: [{ lastContactedAt: { $exists: false } }, { lastContactedAt: null }] }),
    Lead.countDocuments({ ...active, $or: [{ nextFollowUpAt: { $exists: false } }, { nextFollowUpAt: null }] }),
    Lead.aggregate([
      { $match: { captureKind: { $in: [...CUSTOMER_ENQUIRY_CAPTURE_KINDS] }, status: { $ne: 'SPAM' } } },
      { $group: {
        _id: null,
        submittedEnquiries: { $sum: 1 },
        missingDestination: { $sum: { $cond: [{ $eq: [{ $ifNull: ['$destination', ''] }, ''] }, 1, 0] } },
        missingTravelDates: { $sum: { $cond: [{ $or: [{ $eq: [{ $ifNull: ['$travelStartDate', null] }, null] }, { $eq: [{ $ifNull: ['$travelEndDate', null] }, null] }] }, 1, 0] } },
        missingBudget: { $sum: { $cond: [{ $eq: [{ $ifNull: ['$budget', ''] }, ''] }, 1, 0] } },
        missingPickupLocation: { $sum: { $cond: [{ $eq: [{ $ifNull: ['$pickupLocation', ''] }, ''] }, 1, 0] } },
        missingTravellerCount: { $sum: { $cond: [{ $lte: [{ $ifNull: ['$adults', 0] }, 0] }, 1, 0] } },
        withoutCampaignAttribution: { $sum: { $cond: [{ $eq: [{ $ifNull: ['$utmCampaign', ''] }, ''] }, 1, 0] } },
        withoutFollowUp: { $sum: { $cond: [{ $eq: [{ $ifNull: ['$nextFollowUpAt', null] }, null] }, 1, 0] } }
      } }
    ]),
    Quotation.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Quotation.distinct('leadId', { leadId: { $exists: true, $ne: null } }),
    Quotation.countDocuments({ status: { $in: ['ready_for_review', 'shared', 'viewed'] }, updatedAt: { $lt: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000) } }),
    BookingRequest.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    BookingRequest.aggregate([{ $group: { _id: '$type', count: { $sum: 1 } } }]),
    Booking.aggregate([{ $group: { _id: '$paymentStatus', count: { $sum: 1 } } }]),
    Booking.aggregate([{ $group: { _id: '$fulfilmentStatus', count: { $sum: 1 } } }]),
    ManualLeadPayment.aggregate([{ $group: { _id: '$status', records: { $sum: 1 }, amountMinorUnits: { $sum: '$amountMinorUnits' } } }]),
    supplierOverview()
  ]);

  const status = Object.fromEntries((statusRows as Array<{ _id: string; count: number }>).map(row => [row._id, row.count]));
  const bySource = Object.fromEntries((sourceRows as Array<{ _id: string; count: number }>).map(row => [row._id ?? 'unknown', row.count]));
  const aiQualification: Record<string, number> = { HOT: 0, WARM: 0, COLD: 0, NEEDS_INFO: 0 };
  for (const row of qualificationRows as Array<{ _id: string; count: number }>) {
    if (typeof row._id === 'string' && row._id in aiQualification) aiQualification[row._id] = row.count;
  }
  const quotationCounts = Object.fromEntries((quotationRows as Array<{ _id: string; count: number }>).map(row => [row._id ?? 'unknown', row.count]));
  const bookingRequestStatusCounts = Object.fromEntries((bookingRequestStatusRows as Array<{ _id: string; count: number }>).map(row => [row._id ?? 'unknown', row.count]));
  const bookingRequestTypeCounts = Object.fromEntries((bookingRequestTypeRows as Array<{ _id: string; count: number }>).map(row => [row._id ?? 'unknown', row.count]));
  const paymentStatusCounts = Object.fromEntries((paymentStatusRows as Array<{ _id: string; count: number }>).map(row => [row._id ?? 'unknown', row.count]));
  const fulfilmentStatusCounts = Object.fromEntries((fulfilmentStatusRows as Array<{ _id: string; count: number }>).map(row => [row._id ?? 'unknown', row.count]));
  const manualPaymentsByStatus = Object.fromEntries((manualPaymentRows as Array<{ _id: string; records: number; amountMinorUnits: number }>).map(row => [row._id ?? 'unknown', row]));
  const manualPayments = {
    recordsTotal: Object.values(manualPaymentsByStatus).reduce((sum, row) => sum + row.records, 0),
    verifiedRecords: manualPaymentsByStatus.VERIFIED?.records ?? 0,
    pendingVerificationRecords: manualPaymentsByStatus.PENDING_VERIFICATION?.records ?? 0,
    rejectedRecords: manualPaymentsByStatus.REJECTED?.records ?? 0,
    verifiedAmountMinorUnits: manualPaymentsByStatus.VERIFIED?.amountMinorUnits ?? 0,
    pendingAmountMinorUnits: manualPaymentsByStatus.PENDING_VERIFICATION?.amountMinorUnits ?? 0
  };
  const quotationFunnel = {
    total: Object.values(quotationCounts).reduce((sum, value) => sum + value, 0),
    linkedLeadsWithQuotes: (linkedQuoteLeadIds as unknown[]).length,
    staleOpenQuotes
  };
  const bookingFunnel = {
    requestsTotal: Object.values(bookingRequestStatusCounts).reduce((sum, value) => sum + value, 0),
    requestsByStatus: bookingRequestStatusCounts,
    requestsByType: bookingRequestTypeCounts,
    financialRecords: Object.values(paymentStatusCounts).reduce((sum, value) => sum + value, 0),
    paymentStatusCounts,
    fulfilmentStatusCounts,
    manualPayments,
    paymentVerificationIntegrated: true as const
  };
  const quality = (qualityRows as Array<Record<string, number>>)[0] ?? {};
  const leadSummary = {
    total: Object.values(status).reduce((sum, count) => sum + (count as number), 0),
    newLeads: status.NEW ?? 0,
    dueToday,
    overdue,
    unassigned,
    newWithoutFirstContact,
    activeWithoutFollowUp,
    qualified: status.QUALIFIED ?? 0,
    quoteSent: status.QUOTE_SENT ?? 0,
    won: status.WON ?? 0,
    lost: status.LOST ?? 0,
    bySource,
    aiQualification
  };
  const leadQuality = {
    submittedEnquiries: quality.submittedEnquiries ?? 0,
    missingDestination: quality.missingDestination ?? 0,
    missingTravelDates: quality.missingTravelDates ?? 0,
    missingBudget: quality.missingBudget ?? 0,
    missingPickupLocation: quality.missingPickupLocation ?? 0,
    missingTravellerCount: quality.missingTravellerCount ?? 0,
    withoutCampaignAttribution: quality.withoutCampaignAttribution ?? 0,
    withoutFollowUp: quality.withoutFollowUp ?? 0
  };
  return { leadSummary, leadQuality, quotations: quotationCounts, quotationFunnel, bookingFunnel, suppliers };
}

export async function runAgentTeam(actor: string, now = new Date()): Promise<AgentTeamReport> {
  const metrics = await collectAgentMetrics(now);
  const report = buildAgentTeamReport(metrics, now);
  await AgentRun.create({ actor: actor.slice(0, 200), runAt: now, report });
  return report;
}

export async function getAgentRunHistory(limit = 10): Promise<Array<{ id: string; actor: string; runAt: string; report: AgentTeamReport }>> {
  await connectDB();
  const rows = await AgentRun.find({}).sort({ runAt: -1 }).limit(Math.min(Math.max(limit, 1), 20)).lean() as Array<{ _id: unknown; actor: string; runAt: Date; report: AgentTeamReport }>;
  return rows.map(row => ({ id: String(row._id), actor: row.actor, runAt: new Date(row.runAt).toISOString(), report: row.report }));
}
