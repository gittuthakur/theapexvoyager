export type AgentPriority = 'urgent' | 'high' | 'normal';
export type AgentId = 'manager' | 'business_analyst' | 'sales' | 'marketing' | 'operations' | 'product_ux' | 'developer_qa';

export interface AgentFinding {
  id: string;
  agentId: AgentId;
  title: string;
  evidence: string;
  recommendation: string;
  priority: AgentPriority;
  href?: string;
}

export interface AgentOutput {
  id: AgentId;
  name: string;
  role: string;
  operatingMode: 'rules-based' | 'existing-lead-agent' | 'approval-gated';
  summary: string;
  findings: AgentFinding[];
}

export interface AgentMetrics {
  leadSummary: {
    total: number;
    newLeads: number;
    dueToday: number;
    overdue: number;
    unassigned: number;
    newWithoutFirstContact: number;
    activeWithoutFollowUp: number;
    qualified: number;
    quoteSent: number;
    won: number;
    lost: number;
    bySource: Record<string, number>;
    aiQualification: Record<string, number>;
  };
  leadQuality: {
    submittedEnquiries: number;
    missingDestination: number;
    missingTravelDates: number;
    missingBudget: number;
    missingPickupLocation: number;
    missingTravellerCount: number;
    withoutCampaignAttribution: number;
    withoutFollowUp: number;
  };
  quotations: Record<string, number>;
  quotationFunnel: {
    total: number;
    linkedLeadsWithQuotes: number;
    staleOpenQuotes: number;
  };
  bookingFunnel: {
    requestsTotal: number;
    requestsByStatus: Record<string, number>;
    requestsByType: Record<string, number>;
    financialRecords: number;
    paymentStatusCounts: Record<string, number>;
    fulfilmentStatusCounts: Record<string, number>;
    paymentVerificationIntegrated: boolean;
    manualPayments: {
      recordsTotal: number;
      verifiedRecords: number;
      pendingVerificationRecords: number;
      rejectedRecords: number;
      verifiedAmountMinorUnits: number;
      pendingAmountMinorUnits: number;
    };
  };
  suppliers: {
    activeSuppliers: number;
    inactiveSuppliers: number;
    archivedSuppliers: number;
    suppliersByType: Record<string, number>;
    activeRates: Record<string, { total: number; expired: number }>;
    historical: { archivedRates: number; ratesOfArchivedSuppliers: number; ratesOfInactiveSuppliers: number };
    availabilityByStatus: Record<string, number>;
    historicalAvailabilityRecords: number;
  };
}

export interface AgentTeamReport {
  version: 2;
  generatedAt: string;
  summary: string;
  metrics: AgentMetrics;
  agents: AgentOutput[];
  priorityTasks: AgentFinding[];
}

const priorityRank: Record<AgentPriority, number> = { urgent: 0, high: 1, normal: 2 };

function makeFinding(
  agentId: AgentId,
  id: string,
  title: string,
  evidence: string,
  recommendation: string,
  priority: AgentPriority,
  href?: string
): AgentFinding {
  return { id, agentId, title, evidence, recommendation, priority, ...(href ? { href } : {}) };
}

const sumRateCounts = (rates: AgentMetrics['suppliers']['activeRates']) =>
  Object.values(rates).reduce((total, row) => total + row.total, 0);

const sumExpiredRates = (rates: AgentMetrics['suppliers']['activeRates']) =>
  Object.values(rates).reduce((total, row) => total + row.expired, 0);

const sumRecord = (record: Record<string, number>) =>
  Object.values(record).reduce((total, value) => total + value, 0);

function buildFindings(metrics: AgentMetrics): AgentOutput[] {
  const { leadSummary: leads, leadQuality: quality, quotations, suppliers } = metrics;
  const sourceCount = sumRecord(leads.bySource);
  const hot = leads.aiQualification.HOT ?? 0;
  const warm = leads.aiQualification.WARM ?? 0;
  const notChecked = suppliers.availabilityByStatus.not_checked ?? 0;
  const unavailable = suppliers.availabilityByStatus.unavailable ?? 0;
  const activeRates = sumRateCounts(suppliers.activeRates);
  const expiredRates = sumExpiredRates(suppliers.activeRates);
  const draftQuotes = quotations.draft ?? 0;
  const capturedStatusRecords = metrics.bookingFunnel.paymentStatusCounts.CAPTURED ?? 0;

  const businessFindings: AgentFinding[] = [];
  if (leads.total === 0) {
    businessFindings.push(makeFinding('business_analyst', 'crm-no-leads', 'CRM mein abhi enquiries nahi hain', 'Current CRM query ne zero lead records return kiye.', 'Lead capture paths ko test karein: website form, Meta webhook aur manual CRM entry. Test enquiry ko clearly test mark karein.', 'urgent', '/internal/leads'));
  } else if (leads.won === 0 && leads.total >= 10) {
    businessFindings.push(makeFinding('business_analyst', 'crm-no-won', 'CRM mein WON stage record nahi hua', `${leads.total} CRM leads hain; WON stage count 0 hai. Yeh status-only metric hai.`, 'Recent enquiries ka sample manually review karke dekhein ki lead ko quote aur follow-up tak kyun nahi le jaya ja raha. Lost reason aur next step consistently record karein.', 'high', '/internal/leads'));
  }
  businessFindings.push(makeFinding(
    'business_analyst',
    'crm-pipeline-review',
    'Sales pipeline ka weekly review karein',
    `${leads.newLeads} NEW · ${leads.qualified} QUALIFIED · ${leads.quoteSent} QUOTE_SENT · ${leads.won} WON · ${leads.lost} LOST · ${metrics.bookingFunnel.requestsTotal} booking requests`,
    'Har week enquiry → quotation → booking request → verified payment stages ko alag review karein. CRM status ko actual staff activity ke baad hi update karein.',
    leads.overdue > 0 ? 'high' : 'normal',
    '/internal/leads'
  ));

  const salesFindings: AgentFinding[] = [];
  if (leads.overdue > 0) {
    salesFindings.push(makeFinding('sales', 'overdue-followups', 'Overdue follow-ups ko pehle clear karein', `${leads.overdue} active leads ki follow-up date overdue hai.`, 'Owner CRM mein Overdue queue kholein, lead details verify karein aur suitable next follow-up date set karein. Agent customer ko message nahi bhejega.', 'urgent', '/internal/leads'));
  }
  if (leads.unassigned > 0) {
    salesFindings.push(makeFinding('sales', 'unassigned-leads', 'Unassigned enquiries assign karein', `${leads.unassigned} active leads kisi staff label ko assigned nahi hain.`, 'Har active lead ko responsible staff member assign karein, phir next follow-up date set karein.', 'high', '/internal/leads'));
  }
  if (leads.newWithoutFirstContact > 0) {
    salesFindings.push(makeFinding('sales', 'new-no-first-contact', 'New enquiries ka first response record karein', `${leads.newWithoutFirstContact} leads abhi NEW hain aur first-contact timestamp record nahi hai.`, 'CRM se NEW queue kholein, customer details verify karke call/WhatsApp follow-up manually karein; response hone ke baad hi Record contacted use karein.', 'urgent', '/internal/leads'));
  }
  if (leads.activeWithoutFollowUp > 0) {
    salesFindings.push(makeFinding('sales', 'active-no-followup', 'Active enquiries ke next follow-up dates set karein', `${leads.activeWithoutFollowUp} active leads ke liye next follow-up schedule nahi hai.`, 'Active leads ko owner/staff assign karein aur actual conversation ke mutabik next follow-up date set karein.', 'high', '/internal/leads'));
  }
  if (metrics.quotationFunnel.staleOpenQuotes > 0) {
    salesFindings.push(makeFinding('sales', 'stale-quotes', 'Purane open quotations review karein', `${metrics.quotationFunnel.staleOpenQuotes} open quotations 3 din se update nahi hue; expiry alag se verify karni hogi.`, 'Quotation module mein status, validity date aur customer response check karein. Expired quote ko fresh approval/revision ke bina resend na karein.', 'high', '/internal/quotations'));
  }
  if (hot + warm > 0) {
    salesFindings.push(makeFinding('sales', 'priority-leads', 'HOT/WARM analysis pehle review karein', `${hot} HOT aur ${warm} WARM leads existing Lead Agent ke result se aaye hain.`, 'Lead drawer mein travel dates, destination, travellers aur budget verify karke personally follow-up karein. AI score ko advisory samjhein.', 'high', '/internal/leads'));
  }
  if (salesFindings.length === 0) {
    salesFindings.push(makeFinding('sales', 'sales-check-inbox', 'Daily sales inbox review rakhein', 'Abhi overdue, unassigned aur no-follow-up active lead counts zero hain.', 'NEW aur due-today queues check karein, aur har active enquiry ke liye next action record karein.', 'normal', '/internal/leads'));
  }

  const marketingFindings: AgentFinding[] = [];
  const tracked = Math.max(0, quality.submittedEnquiries - quality.withoutCampaignAttribution);
  if (quality.submittedEnquiries > 0 && tracked === 0) {
    marketingFindings.push(makeFinding('marketing', 'campaign-attribution', 'Campaign attribution coverage improve karein', `${quality.submittedEnquiries} website/Meta form enquiries mein se kisi par bhi UTM campaign value recorded nahi hai.`, 'Google Ads auto-tagging, Meta campaign mapping aur first-party UTM capture ko test karein. Pehle tracking verify karein; uske baad hi channel ROI compare karein.', 'high', '/internal/leads'));
  } else if (quality.submittedEnquiries > 0 && quality.withoutCampaignAttribution > 0) {
    marketingFindings.push(makeFinding('marketing', 'partial-attribution', 'Missing campaign tags ko investigate karein', `${quality.withoutCampaignAttribution} of ${quality.submittedEnquiries} form enquiries lack a recorded UTM campaign.`, 'Campaign/source-wise enquiries ko cleanly tag karein. Source volume ko conversion ya profitability na samjhein.', 'normal', '/internal/leads'));
  }
  if (sourceCount > 0) {
    const topSource = Object.entries(leads.bySource).sort((a, b) => b[1] - a[1])[0];
    if (topSource) marketingFindings.push(makeFinding('marketing', 'source-volume', 'Lead source volume monitor karein', `Highest recorded source: ${topSource[0]} (${topSource[1]} of ${sourceCount} leads).`, 'Is source ke leads ki contactability, qualified progression aur actual paid outcomes ko separately compare karein. Sirf lead volume par ad budget na badhayein.', 'normal', '/internal/leads'));
  }
  marketingFindings.push(makeFinding('marketing', 'roas-not-measurable', 'Campaign ROAS abhi reliably measure nahi ho sakta', 'Ad spend data aur verified payment-provider callback dono is portal ke agent analytics mein integrated nahi hain.', 'Google/Meta spend import, campaign lineage on a payment-verified booking, aur payment webhook ko connect karne ke baad hi ROAS calculate karein. Abhi lead volume ko revenue na samjhein.', 'high', '/internal/leads'));
  if (marketingFindings.length === 0) {
    marketingFindings.push(makeFinding('marketing', 'marketing-baseline', 'Marketing baseline collect karein', 'Abhi campaign attribution ya source data se channel performance conclude karne ke liye enough signals nahi hain.', 'Live campaigns ke UTM parameters aur conversion event test karein; spend, qualified leads aur WON records ko alag track karein.', 'normal', '/internal/leads'));
  }

  const operationFindings: AgentFinding[] = [];
  if (suppliers.activeSuppliers === 0) {
    operationFindings.push(makeFinding('operations', 'no-active-suppliers', 'Active supplier directory verify karein', 'Supplier overview mein active suppliers zero hain.', 'Hotel aur transport partners ka active status, service area aur rate availability verify karein.', 'urgent', '/internal/supplier-management'));
  }
  if (expiredRates > 0) {
    operationFindings.push(makeFinding('operations', 'expired-rates', 'Expired supplier rates refresh karein', `${expiredRates} active supplier rates ki validity expire ho chuki hai.`, 'Supplier se latest net rate aur validity confirm karke owner approval ke baad update karein. Purane quotations ko automatically change na karein.', 'high', '/internal/supplier-management'));
  }
  if (notChecked > 0 || unavailable > 0) {
    operationFindings.push(makeFinding('operations', 'availability-gaps', 'Availability records review karein', `${notChecked} not checked · ${unavailable} unavailable records active suppliers se linked hain.`, 'Upcoming travel dates ke liye supplier availability manually confirm karein; stored availability ko live confirmation na samjhein.', 'high', '/internal/supplier-management'));
  }
  if (activeRates === 0 && suppliers.activeSuppliers > 0) {
    operationFindings.push(makeFinding('operations', 'no-active-rates', 'Active suppliers ke rates capture karein', `${suppliers.activeSuppliers} active suppliers hain, lekin quote-able active rates zero hain.`, 'Hotel/transport suppliers ke validated rates, validity dates aur service areas update karein.', 'high', '/internal/supplier-management'));
  }
  if (metrics.bookingFunnel.requestsTotal > 0) {
    operationFindings.push(makeFinding('operations', 'booking-requests-not-payment', 'Booking requests ko payment se alag track karein', `${metrics.bookingFunnel.requestsTotal} booking requests recorded hain; inhe paid bookings nahi maana ja sakta.`, 'Har request ke liye supplier availability, customer payment proof aur final fulfilment confirmation ko separate verify karein. BookingRequest ka confirmed status payment ka proof nahi hai.', 'high', '/internal/quotations'));
  }
  if (operationFindings.length === 0) operationFindings.push(makeFinding('operations', 'ops-review', 'Supplier readiness weekly review karein', `${suppliers.activeSuppliers} active suppliers aur ${activeRates} active rates recorded hain.`, 'Supplier availability aur rate validity ko upcoming journeys se pehle verify karte rahein.', 'normal', '/internal/supplier-management'));

  const uxFindings: AgentFinding[] = [];
  const totalSubmissions = quality.submittedEnquiries;
  if (totalSubmissions > 0) {
    const missingDatesPct = Math.round((quality.missingTravelDates / totalSubmissions) * 100);
    const missingBudgetPct = Math.round((quality.missingBudget / totalSubmissions) * 100);
    if (missingDatesPct >= 35) uxFindings.push(makeFinding('product_ux', 'travel-date-completeness', 'Travel dates form journey mein clearer banayein', `${quality.missingTravelDates} of ${totalSubmissions} submitted enquiries (${missingDatesPct}%) have incomplete travel dates.`, 'Date selection ko prominent karein, flexible-date option explain karein aur form submit se pehle date fields ka UX test karein. Yeh correlation hai, confirmed root cause nahi.', 'high'));
    if (quality.missingDestination > 0) uxFindings.push(makeFinding('product_ux', 'destination-completeness', 'Destination capture ko improve karein', `${quality.missingDestination} submitted enquiries mein structured destination missing hai.`, 'Journey/package selection ke baad destination ko form data mein consistently map karein; free-text ko overwrite na karein.', 'high'));
    if (missingBudgetPct >= 50) uxFindings.push(makeFinding('product_ux', 'budget-completeness', 'Budget question ko easier banayein', `${quality.missingBudget} of ${totalSubmissions} submitted enquiries (${missingBudgetPct}%) have no structured budget value.`, 'Optional budget ranges aur “not sure yet” option test karein; customer ko hard budget dene ke liye force na karein.', 'normal'));
    if (quality.missingPickupLocation > 0) uxFindings.push(makeFinding('product_ux', 'pickup-completeness', 'Pickup point capture ko review karein', `${quality.missingPickupLocation} submitted enquiries mein structured pickup location missing hai.`, 'Pickup city/point ko optional but clear field ke roop mein show karein aur form-to-CRM mapping verify karein.', 'normal'));
  } else {
    uxFindings.push(makeFinding('product_ux', 'ux-no-sample', 'Form UX review ke liye real sample collect karein', 'Current snapshot mein website/Meta form submissions ka sample nahi hai.', 'A test enquiry se mobile form, validation, confirmation screen aur CRM field mapping verify karein.', 'normal'));
  }
  if (uxFindings.length === 0 && totalSubmissions > 0) {
    uxFindings.push(makeFinding('product_ux', 'ux-monitor', 'Enquiry form quality monitor karein', 'Current sample mein destination, dates aur budget capture ke liye koi major threshold alert nahi hai.', 'Mobile devices par form completion test karte rahein aur customer feedback collect karein.', 'normal'));
  }

  const engineeringFindings: AgentFinding[] = [];
  engineeringFindings.push(makeFinding('developer_qa', 'qa-online-payment-sandbox', 'Online payment gateway abhi sandbox tak limited hai', `${metrics.bookingFunnel.manualPayments.verifiedRecords} manual payment entries owner-verified hain; live Cashfree collection abhi enabled nahi hai.`, 'Manual receipt records are visible in CRM and remain pending until an owner verifies them. Keep online collection disabled until Cashfree live KYC/credentials, webhook and full booking reconciliation pass.', 'high', '/internal/payments/cashfree'));
  if (quality.submittedEnquiries > 0 && quality.withoutCampaignAttribution > 0) {
    engineeringFindings.push(makeFinding('developer_qa', 'qa-attribution-test', 'Attribution regression test add karein', `${quality.withoutCampaignAttribution} form enquiries lack a campaign tag.`, 'Engineering task: test landing-page UTM persistence through website form, Meta webhook mapping and CRM display before changing ad budget.', 'high'));
  }
  if (quality.submittedEnquiries > 0 && quality.missingTravelDates > 0) {
    engineeringFindings.push(makeFinding('developer_qa', 'qa-travel-date-mapping', 'Form-to-CRM field mapping audit karein', `${quality.missingTravelDates} enquiries lack complete structured travel dates.`, 'Engineering task: inspect form validation, date serialization, API schema and CRM rendering; add regression tests without rewriting historic lead data.', 'high'));
  }
  if (draftQuotes > 0) {
    engineeringFindings.push(makeFinding('developer_qa', 'qa-draft-quotes', 'Draft quotation workflow verify karein', `${draftQuotes} quotation drafts currently recorded.`, 'QA task: test supplier-link readiness, pricing validation, traveller-count guard and customer preview on representative draft fixtures.', 'normal', '/internal/quotations'));
  }
  if (engineeringFindings.length === 0) engineeringFindings.push(makeFinding('developer_qa', 'qa-regression', 'Core journey regression suite maintain karein', 'Current business snapshot has no engineering-specific threshold alert.', 'QA task: keep mobile enquiry, CRM capture, quotation review and supplier-rate validation covered by automated tests.', 'normal'));

  const managerFindings: AgentFinding[] = [];
  if (!metrics.bookingFunnel.paymentVerificationIntegrated) {
    managerFindings.push(makeFinding('manager', 'manager-payment-gate', 'Paid-booking measurement ko unlock karna P0 hai', 'Enquiry, quotation aur booking-request counts available hain; payment-provider verification is not integrated.', 'Payment policy/provider decision ke bina payment collection ya ROAS claim launch na karein. Tab tak sales follow-up aur quotation conversion improve karein.', 'urgent'));
  }
  if (leads.overdue > 0) managerFindings.push(makeFinding('manager', 'manager-followup-priority', 'Priority 1: protect existing enquiries', `${leads.overdue} overdue follow-ups and ${leads.unassigned} unassigned active leads.`, 'Sales owner ko overdue queue clear karne aur every active lead assign karne ko priority dein.', 'urgent', '/internal/leads'));
  if (quality.submittedEnquiries > 0 && tracked === 0) managerFindings.push(makeFinding('manager', 'manager-tracking-priority', 'Priority 2: marketing measurement verify karein', 'Form enquiries have no recorded UTM campaign value in the current snapshot.', 'Attribution fix hone tak channel-wise ROI ya budget reallocation claim na karein.', 'high', '/internal/leads'));
  if (expiredRates > 0 || activeRates === 0) managerFindings.push(makeFinding('manager', 'manager-supplier-priority', 'Priority 3: quotation readiness protect karein', `${expiredRates} expired active rates; ${activeRates} active rates total.`, 'Upcoming trips ke liye supplier rates aur availability verify karein before sending quotations.', 'high', '/internal/supplier-management'));
  if (managerFindings.length === 0) managerFindings.push(makeFinding('manager', 'manager-weekly-rhythm', 'Weekly owner review maintain karein', 'No urgent rule-based alert was triggered by this snapshot.', 'Weekly pipeline, campaign tracking, supplier readiness aur product form quality review karein.', 'normal'));

  return [
    { id: 'manager', name: 'Agent Manager', role: 'Priority setting & team coordination', operatingMode: 'rules-based' as const, summary: 'Specialist findings ko business priority ke hisaab se rank karta hai.', findings: managerFindings },
    { id: 'business_analyst', name: 'Business Analyst', role: 'Business metrics & funnel diagnosis', operatingMode: 'rules-based' as const, summary: `${leads.total} CRM leads · ${metrics.quotationFunnel.total} quotations · ${metrics.bookingFunnel.requestsTotal} booking requests · ${capturedStatusRecords} records marked CAPTURED.`, findings: businessFindings },
    { id: 'sales', name: 'Sales & Lead Agent', role: 'Lead triage & follow-up prioritisation', operatingMode: 'existing-lead-agent' as const, summary: `${hot} HOT · ${warm} WARM · ${leads.overdue} overdue · ${leads.unassigned} unassigned · ${leads.activeWithoutFollowUp} without follow-up.`, findings: salesFindings },
    { id: 'marketing', name: 'Growth & Marketing Analyst', role: 'Lead sources & campaign measurement', operatingMode: 'rules-based' as const, summary: `${sourceCount} lead-source records counted; volume is not ROI.`, findings: marketingFindings },
    { id: 'operations', name: 'Travel Operations Agent', role: 'Supplier, rate & availability readiness', operatingMode: 'rules-based' as const, summary: `${suppliers.activeSuppliers} active suppliers · ${activeRates} active rates · ${expiredRates} expired rates · ${metrics.bookingFunnel.requestsTotal} booking requests.`, findings: operationFindings },
    { id: 'product_ux', name: 'Product & UX Analyst', role: 'Enquiry-form quality & customer journey', operatingMode: 'rules-based' as const, summary: `${totalSubmissions} website/Meta form submissions reviewed for field completeness.`, findings: uxFindings },
    { id: 'developer_qa', name: 'Developer & QA Planner', role: 'Engineering backlog & regression proposals', operatingMode: 'approval-gated' as const, summary: 'Measured issues ko technical tasks aur test proposals mein convert karta hai; code/deployment automatically change nahi karta.', findings: engineeringFindings }
  ];
}

export function buildAgentTeamReport(metrics: AgentMetrics, generatedAt = new Date()): AgentTeamReport {
  const agents = buildFindings(metrics);
  const priorityTasks = agents
    .flatMap(agent => agent.findings)
    .sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority] || a.agentId.localeCompare(b.agentId) || a.id.localeCompare(b.id))
    .slice(0, 12);
  const overdue = metrics.leadSummary.overdue;
  const unassigned = metrics.leadSummary.unassigned;
  const verifiedManual = (metrics.bookingFunnel.manualPayments.verifiedAmountMinorUnits / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const summary = `${metrics.leadSummary.total} CRM leads reviewed · ${overdue} overdue follow-ups · ${unassigned} unassigned active leads · ${metrics.bookingFunnel.requestsTotal} booking requests · ₹${verifiedManual} owner-verified manual receipts · ${metrics.suppliers.activeSuppliers} active suppliers. Online payment gateway collection remains sandbox-gated; Ads spend/ROAS is not integrated. Findings are advisory; no business records were changed.`;
  return { version: 2, generatedAt: generatedAt.toISOString(), summary, metrics, agents, priorityTasks };
}
