'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, Bot, CheckCircle2, Clock3, ExternalLink, RefreshCw, Sparkles, Users, UserCheck, XCircle } from 'lucide-react';
import { Button, ButtonLink } from '@/components/ui/Button';
import type { AgentTeamReport, AgentOutput, AgentFinding } from '@/lib/agents/team';

interface AgentRun {
  id: string;
  actor: string;
  runAt: string;
  report: AgentTeamReport;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init });
  if (response.status === 401) {
    window.location.href = '/internal/login';
    throw new Error('Session expired');
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Request failed');
  return data as T;
}

const priorityStyle: Record<string, string> = {
  urgent: 'border-rose-200 bg-rose-50 text-rose-800',
  high: 'border-amber-200 bg-amber-50 text-amber-800',
  normal: 'border-slate-200 bg-slate-50 text-slate-700'
};

function AgentCard({ agent }: { agent: AgentOutput }) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700"><Bot size={20} /></span>
          <div className="min-w-0">
            <h3 className="font-semibold text-slate-900">{agent.name}</h3>
            <p className="text-xs text-slate-500">{agent.role}</p>
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-700">
          {agent.operatingMode === 'approval-gated' ? 'Planner' : agent.operatingMode === 'existing-lead-agent' ? 'Lead worker' : 'Rules role'}
        </span>
      </div>
      <p className="mt-3 text-sm leading-6 text-slate-700">{agent.summary}</p>
      <p className="mt-3 text-[11px] font-medium uppercase tracking-wide text-slate-400">
        {agent.operatingMode === 'approval-gated' ? 'Approval-gated planner' : agent.operatingMode === 'existing-lead-agent' ? 'Existing Lead Agent' : 'Local rules · no model API cost'}
      </p>
      <p className="mt-2 text-xs text-slate-500">{agent.findings.length} finding{agent.findings.length === 1 ? '' : 's'}</p>
    </article>
  );
}

function PriorityTask({ task }: { task: AgentFinding }) {
  return (
    <article className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${priorityStyle[task.priority]}`}>{task.priority}</span>
          <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{task.agentId.replace(/_/g, ' ')}</span>
        </div>
        <h3 className="mt-2 font-semibold text-slate-900">{task.title}</h3>
        <p className="mt-1 text-sm text-slate-600">{task.evidence}</p>
        <p className="mt-2 text-sm text-slate-700"><span className="font-semibold">Recommended action:</span> {task.recommendation}</p>
      </div>
      {task.href ? <ButtonLink href={task.href} variant="secondary" size="sm" className="shrink-0">Open module</ButtonLink> : null}
    </article>
  );
}

interface WhatsAppReviewItem {
  waId: string;
  profileName: string;
  message: string;
  receivedAt: string | null;
  reason: string;
}
interface WhatsAppPersonalContact {
  waId: string;
  profileName: string;
  updatedAt: string | null;
}

function WhatsAppReviewQueue() {
  const [items, setItems] = useState<WhatsAppReviewItem[]>([]);
  const [personalContacts, setPersonalContacts] = useState<WhatsAppPersonalContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyWaId, setBusyWaId] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await request<{ items: WhatsAppReviewItem[]; personalContacts: WhatsAppPersonalContact[] }>('/api/internal/whatsapp-review');
      setItems(data.items);
      setPersonalContacts(data.personalContacts ?? []);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load review messages');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function decide(waId: string, action: 'approve' | 'dismiss' | 'personal' | 'unmark_personal') {
    if (busyWaId) return;
    setBusyWaId(waId);
    try {
      await request('/api/internal/whatsapp-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waId, action })
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update review item');
    } finally {
      setBusyWaId('');
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">WhatsApp messages for owner review</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-500">Greetings and unclear messages are held here. No AI reply, model usage or CRM lead is created until you approve a contact as a customer. Family, friends or other personal chats can be marked Personal once; no number list or Vercel setting is needed.</p>
        </div>
        <Button type="button" size="sm" variant="secondary" disabled={loading} onClick={() => void load()}><RefreshCw size={14} />Refresh</Button>
      </div>
      {error ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800">{error}</p> : null}
      {loading ? <p role="status" className="text-sm text-slate-500">Loading owner-review messages…</p> : null}
      {!loading && items.length === 0 ? <p className="rounded-xl border border-dashed border-slate-200 p-4 text-sm text-slate-500">No messages are waiting for review.</p> : null}
      <div className="space-y-2">
        {items.map(item => (
          <article key={item.waId} className="rounded-xl border border-slate-200 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold text-slate-900">{item.profileName}</p>
                <p className="text-xs text-slate-500">+{item.waId} · {item.receivedAt ? new Date(item.receivedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'Time unavailable'}</p>
              </div>
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold uppercase text-amber-800">{item.reason.replace(/_/g, ' ')}</span>
            </div>
            <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{item.message || 'Non-text message received.'}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a href={'https://wa.me/' + item.waId} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"><ExternalLink size={14} />Open WhatsApp chat</a>
              <Button type="button" size="sm" disabled={Boolean(busyWaId)} onClick={() => void decide(item.waId, 'approve')}><UserCheck size={14} />{busyWaId === item.waId ? 'Saving…' : 'Approve as customer'}</Button>
              <Button type="button" size="sm" variant="secondary" disabled={Boolean(busyWaId)} onClick={() => void decide(item.waId, 'personal')}><Users size={14} />Mark personal</Button>
              <Button type="button" size="sm" variant="secondary" disabled={Boolean(busyWaId)} onClick={() => void decide(item.waId, 'dismiss')}><XCircle size={14} />Dismiss</Button>
            </div>
          </article>
        ))}
      </div>
      {personalContacts.length > 0 ? (
        <div className="border-t border-slate-100 pt-3">
          <h3 className="text-sm font-semibold text-slate-800">Personal contacts — AI replies disabled</h3>
          <div className="mt-2 space-y-2">
            {personalContacts.map(contact => (
              <div key={contact.waId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-2">
                <div>
                  <p className="text-sm font-medium text-slate-800">{contact.profileName}</p>
                  <p className="text-xs text-slate-500">+{contact.waId}</p>
                </div>
                <Button type="button" size="sm" variant="secondary" disabled={Boolean(busyWaId)} onClick={() => void decide(contact.waId, 'unmark_personal')}>Unmark personal</Button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function ReportView({ report }: { report: AgentTeamReport }) {
  const { leadSummary, leadQuality } = report.metrics;
  const activeRates = Object.values(report.metrics.suppliers.activeRates ?? {}).reduce((sum, row) => sum + row.total, 0);
  const expiredRates = Object.values(report.metrics.suppliers.activeRates ?? {}).reduce((sum, row) => sum + row.expired, 0);
  const bookingFunnel = report.metrics.bookingFunnel ?? {
    requestsTotal: 0, requestsByStatus: {}, requestsByType: {}, financialRecords: 0,
    paymentStatusCounts: {}, fulfilmentStatusCounts: {}, paymentVerificationIntegrated: true as const,
    manualPayments: { recordsTotal: 0, verifiedRecords: 0, pendingVerificationRecords: 0, rejectedRecords: 0, verifiedAmountMinorUnits: 0, pendingAmountMinorUnits: 0 }
  };
  const quotationFunnel = report.metrics.quotationFunnel ?? { total: 0, linkedLeadsWithQuotes: 0, staleOpenQuotes: 0 };
  const capturedStatusRecords = bookingFunnel.paymentStatusCounts.CAPTURED ?? 0;
  const verifiedManualReceipts = (bookingFunnel.manualPayments?.verifiedAmountMinorUnits ?? 0) / 100;
  const pendingManualReceipts = (bookingFunnel.manualPayments?.pendingAmountMinorUnits ?? 0) / 100;
  const formatRupees = (value: number) => '₹' + value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-apex-200 bg-apex-50 p-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-apex-800"><CheckCircle2 size={17} /> Team run completed</div>
        <p className="mt-2 text-sm leading-6 text-slate-700">{report.summary}</p>
        <p className="mt-2 text-xs text-slate-500">Generated {new Date(report.generatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · Report schema v2 · Aggregate data only</p>
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {[
          ['CRM leads', leadSummary.total],
          ['Overdue follow-ups', leadSummary.overdue],
          ['Unassigned active', leadSummary.unassigned],
          ['New without first contact', leadSummary.newWithoutFirstContact ?? 0],
          ['Active without follow-up', leadSummary.activeWithoutFollowUp ?? 0],
          ['WON CRM stage', leadSummary.won],
          ['Form submissions', leadQuality.submittedEnquiries],
          ['Missing trip dates', leadQuality.missingTravelDates],
          ['Linked leads with quotes', quotationFunnel.linkedLeadsWithQuotes],
          ['Open quotes idle 3+ days', quotationFunnel.staleOpenQuotes],
          ['Booking requests', bookingFunnel.requestsTotal],
          ['Booking model records', bookingFunnel.financialRecords],
          ['Records marked CAPTURED (online)', capturedStatusRecords],
          ['Owner-verified manual receipts', formatRupees(verifiedManualReceipts)],
          ['Pending manual receipt verification', formatRupees(pendingManualReceipts)],
          ['Active suppliers', report.metrics.suppliers.activeSuppliers],
          ['Active / expired rates', `${activeRates} / ${expiredRates}`]
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{value}</p>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">Payment and marketing measurement boundary</p>
        <p className="mt-1 leading-6">Manual payment entries are counted only after the Owner verifies the receipt against bank/cash records. This is a staff attestation, not a bank API callback. Cashfree online collection remains Sandbox-only until live KYC, credentials, webhook and booking reconciliation pass. A booking request, quotation or CRM WON label alone is not verified revenue. Google/Meta ad spend is not imported, so ROAS is unavailable.</p>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-bold text-slate-900">Agent findings</h2><span className="text-xs text-slate-500">{report.agents.length} agents</span></div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {report.agents.map(agent => <AgentCard key={agent.id} agent={agent} />)}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-bold text-slate-900">Prioritised action plan</h2><span className="text-xs text-slate-500">Top {report.priorityTasks.length}</span></div>
        {report.priorityTasks.map(task => <PriorityTask key={task.id} task={task} />)}
      </section>
    </div>
  );
}


interface IntegrationReadiness {
  id: string;
  name: string;
  state: 'configured' | 'needs_configuration' | 'blocked' | 'not_implemented' | 'manual_only';
  summary: string;
  missing: string[];
  nextStep: string;
}

function IntegrationReadinessPanel() {
  const [items, setItems] = useState<IntegrationReadiness[] | null>(null);
  const [error, setError] = useState('');
  const [checkingWhatsApp, setCheckingWhatsApp] = useState(false);
  const [whatsAppCheck, setWhatsAppCheck] = useState<{ ok: boolean; code: string; httpStatus?: number; message: string } | null>(null);
  const [subscribingWhatsApp, setSubscribingWhatsApp] = useState(false);
  const [whatsAppSubscription, setWhatsAppSubscription] = useState<{ ok: boolean; code: string; httpStatus?: number; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    void request<{ integrations: IntegrationReadiness[] }>('/api/internal/agents/readiness')
      .then(data => { if (active) setItems(data.integrations); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Unable to load integration status'); });
    return () => { active = false; };
  }, []);

  async function checkWhatsAppConnection() {
    if (checkingWhatsApp) return;
    setCheckingWhatsApp(true);
    setWhatsAppCheck(null);
    try {
      const result = await request<{ ok: boolean; code: string; httpStatus?: number; message: string }>('/api/internal/agents/readiness/whatsapp', { method: 'POST' });
      setWhatsAppCheck(result);
    } catch (e) {
      setWhatsAppCheck({ ok: false, code: 'CHECK_FAILED', message: e instanceof Error ? e.message : 'WhatsApp connection check failed.' });
    } finally { setCheckingWhatsApp(false); }
  }

  async function subscribeWhatsAppApp() {
    if (subscribingWhatsApp) return;
    setSubscribingWhatsApp(true);
    setWhatsAppSubscription(null);
    try {
      const result = await request<{ ok: boolean; code: string; httpStatus?: number; message: string }>('/api/internal/agents/readiness/whatsapp', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'subscribe' })
      });
      setWhatsAppSubscription(result);
    } catch (e) {
      setWhatsAppSubscription({ ok: false, code: 'SUBSCRIPTION_FAILED', message: e instanceof Error ? e.message : 'WhatsApp webhook subscription failed.' });
    } finally { setSubscribingWhatsApp(false); }
  }

  const stateLabel: Record<IntegrationReadiness['state'], string> = {
    configured: 'Configured',
    manual_only: 'Manual / approval gated',
    needs_configuration: 'Needs configuration',
    blocked: 'Blocked',
    not_implemented: 'Not implemented'
  };
  const stateTone: Record<IntegrationReadiness['state'], string> = {
    configured: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    manual_only: 'border-amber-200 bg-amber-50 text-amber-800',
    needs_configuration: 'border-rose-200 bg-rose-50 text-rose-800',
    blocked: 'border-rose-200 bg-rose-50 text-rose-800',
    not_implemented: 'border-slate-200 bg-slate-50 text-slate-700'
  };

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-bold text-slate-900">Automation readiness</h2>
        <p className="mt-1 text-xs text-slate-500">Owner-only configuration check. It displays missing setting names only; secret values are never returned. Configured credentials do not automatically authorise sends or collections.</p>
      </div>
      {error ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p> : null}
      {!items && !error ? <p role="status" className="text-sm text-slate-500">Checking configured integrations…</p> : null}
      {items ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {items.map(item => (
          <article key={item.id} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="font-semibold text-slate-900">{item.name}</h3>
              <span className={`rounded-full border px-2 py-1 text-[10px] font-semibold ${stateTone[item.state]}`}>{stateLabel[item.state]}</span>
            </div>
            <p className="mt-2 text-sm leading-6 text-slate-600">{item.summary}</p>
            {item.id === 'whatsapp' ? <div className="mt-3 space-y-2">
              <Button type="button" size="sm" variant="secondary" disabled={checkingWhatsApp} onClick={() => void checkWhatsAppConnection()}>{checkingWhatsApp ? 'Checking Meta connection…' : 'Check WhatsApp connection (no message sent)'}</Button>
              <Button type="button" size="sm" variant="secondary" disabled={subscribingWhatsApp || checkingWhatsApp} onClick={() => void subscribeWhatsAppApp()}>{subscribingWhatsApp ? 'Verifying phone & subscribing app…' : 'Verify phone and subscribe app to WABA'}</Button>
              {whatsAppSubscription ? <p role="status" className={`rounded-lg border p-2 text-xs leading-5 ${whatsAppSubscription.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'}`}>{whatsAppSubscription.message}{whatsAppSubscription.httpStatus ? ` (HTTP ${whatsAppSubscription.httpStatus})` : ''}</p> : null}
              {whatsAppCheck ? <p role="status" className={`rounded-lg border p-2 text-xs leading-5 ${whatsAppCheck.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'}`}>{whatsAppCheck.message}{whatsAppCheck.httpStatus ? ` (HTTP ${whatsAppCheck.httpStatus})` : ''}</p> : null}
            </div> : null}
            {item.missing.length > 0 ? <div className="mt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Missing settings</p>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-600">{item.missing.map(key => <li key={key} className="break-all font-mono">{key}</li>)}</ul>
            </div> : null}
            <p className="mt-3 border-t border-slate-100 pt-3 text-xs leading-5 text-slate-700"><span className="font-semibold">Next step:</span> {item.nextStep}</p>
          </article>
        ))}
      </div> : null}
    </section>
  );
}

export default function AgentControlRoom({ adminEmail }: { adminEmail: string }) {
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [report, setReport] = useState<AgentTeamReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await request<{ runs: AgentRun[] }>('/api/internal/agents');
      setRuns(data.runs);
      setReport(current => current ?? data.runs[0]?.report ?? null);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load agent reports');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function runTeam() {
    if (running) return;
    setRunning(true);
    setError('');
    try {
      const data = await request<{ report: AgentTeamReport }>('/api/internal/agents', { method: 'POST' });
      setReport(data.report);
      await load();
      setReport(data.report);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Agent team run failed');
    } finally {
      setRunning(false);
    }
  }

  return (
    <main className="mx-auto w-full min-w-0 max-w-7xl space-y-6 px-4 py-6 text-slate-900 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-apex-500">The Apex Voyager India · Internal AI workspace</p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">AI Agent Control Room</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">Business analysis, sales follow-up prioritisation, campaign measurement, supplier readiness aur product/engineering backlog ek jagah.</p>
          <p className="mt-1 break-all text-xs text-slate-500">Owner: {adminEmail}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink href="/internal/leads" variant="secondary" size="sm">Open CRM</ButtonLink>
          <Button variant="secondary" size="sm" disabled={loading || running} onClick={() => void load()}><RefreshCw size={15} />Refresh</Button>
          <Button size="sm" disabled={running || loading} onClick={() => void runTeam()}><Sparkles size={15} />{running ? 'Running agent team…' : 'Run all agents'}</Button>
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="flex items-center gap-2 text-sm font-semibold"><Users size={17} /> 7 specialist roles</div><p className="mt-2 text-xs text-slate-500">One coordinated team, not seven separate background servers.</p></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="flex items-center gap-2 text-sm font-semibold"><Activity size={17} /> Aggregate-only analytics</div><p className="mt-2 text-xs text-slate-500">CRM, quotation, booking-request, stored payment-state and supplier counts; no customer PII.</p></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="flex items-center gap-2 text-sm font-semibold"><Clock3 size={17} /> Daily scheduled + Owner-triggered</div><p className="mt-2 text-xs text-slate-500">Production daily aggregate report schedule is configured. On the current Hobby plan, the 05:00 UTC cron may run within roughly 10:30–11:30 AM IST · no paid model usage.</p></div>
      </section>

      <IntegrationReadinessPanel />
      <WhatsAppReviewQueue />

      {error ? <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><AlertTriangle className="mr-2 inline" size={16} />{error}</div> : null}
      {loading ? <p role="status" className="py-8 text-center text-sm text-slate-500">Loading agent workspace…</p> : report ? <ReportView report={report} /> : (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <Bot className="mx-auto text-slate-400" size={32} />
          <h2 className="mt-3 text-lg font-semibold">Agent team abhi run nahi hua</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-slate-500">Run all agents select karke current CRM, quotations aur supplier data se pehli report generate karein. Historical records read-only rahenge.</p>
          <Button className="mt-4" disabled={running} onClick={() => void runTeam()}><Sparkles size={15} />Run first analysis</Button>
        </section>
      )}

      {runs.length > 0 ? <section className="space-y-3"><h2 className="text-lg font-bold">Recent agent runs</h2><div className="overflow-hidden rounded-xl border border-slate-200 bg-white">{runs.map(run => <button key={run.id} type="button" onClick={() => setReport(run.report)} className="flex w-full flex-col gap-1 border-b border-slate-100 px-4 py-3 text-left last:border-b-0 hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between"><span className="text-sm font-medium text-slate-800">{new Date(run.runAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span><span className="text-xs text-slate-500">{run.report.metrics.leadSummary.total} leads · {run.report.priorityTasks.length} priority tasks · {run.actor}</span></button>)}</div></section> : null}

      <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">Safety and capability boundary</p>
        <p className="mt-1 leading-6">These are seven coordinated specialist roles, not seven independent LLM processes. Most analysis is local rules-based and runs on demand plus a daily schedule; the existing Lead Agent remains the separate lead-analysis worker. The Developer & QA role prepares engineering tasks, while actual code changes are made in a reviewed branch/PR. No message is automatically sent; quotation email/WhatsApp actions remain owner-triggered. No lead or quotation is silently changed, supplier availability is confirmed, payment is collected/refunded, or ad spend altered automatically. "WON" is a CRM stage, not proof of payment.</p>
      </section>
    </main>
  );
}
