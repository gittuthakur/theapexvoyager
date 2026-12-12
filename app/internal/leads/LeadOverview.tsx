import { Users, UserPlus, Clock, BadgeCheck, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { QUALIFICATIONS, type Qualification } from '@/lib/leadAgent/types';
import type { LeadSummary } from '@/services/leads/lead.service';
import { Skeleton } from '@/components/ui/Skeleton';
import { FILTER_PANEL_CLASS } from '@/components/modules/filters/filterStyles';
import { LeadSourceTabs } from './LeadSourceTabs';

const AI_LABEL: Record<Qualification, string> = {
  HOT: 'Hot leads',
  WARM: 'Warm leads',
  COLD: 'Cold / low urgency',
  NEEDS_INFO: 'Needs more information'
};
const AI_HELP: Record<Qualification, string> = {
  HOT: 'Prioritise a call',
  WARM: 'Prompt follow-up',
  COLD: 'Nurture when relevant',
  NEEDS_INFO: 'Collect trip details'
};

export type LeadWorkingQueue = 'unassigned' | 'overdue';

export function LeadOverview({ summary, source, aiQualification, selectedQueue, onSourceChange, onQualificationChange, onQueueChange }: {
  summary: LeadSummary | null;
  source: string;
  aiQualification: string;
  selectedQueue: LeadWorkingQueue | null;
  onQueueChange: (queue: LeadWorkingQueue | null) => void;
  onSourceChange: (source: string) => void;
  onQualificationChange: (qualification: string) => void;
}) {
  const metrics = [
    { label: 'Total leads', value: summary?.total, icon: Users },
    { label: 'New leads', value: summary?.newLeads, icon: UserPlus },
    { label: 'Follow-ups due', value: summary ? summary.overdue + summary.dueToday : undefined, icon: Clock },
    { label: 'CRM-qualified leads', value: summary?.qualified, icon: BadgeCheck },
    { label: 'Won leads', value: summary?.won, icon: Trophy }
  ];
  return <section aria-label="Dashboard overview" className="space-y-4">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{metrics.map(({ label, value, icon: Icon }) => <article key={label} className="min-w-0 rounded-3xl border border-slate-200 bg-white p-4 shadow-md">
      <Icon size={19} className="mb-3 text-apex-500" aria-hidden="true" /><p className="text-sm text-slate-600">{label}</p>
      {value === undefined ? <Skeleton className="mt-2 h-8 w-16 animate-none" /> : <p className="mt-1 text-3xl font-semibold tracking-tight">{value}</p>}
      {label === 'Follow-ups due' && summary ? <p className="mt-2 text-xs text-slate-600">{summary.overdue} overdue · {summary.dueToday} due today</p> : null}
    </article>)}</div>

    <div className="space-y-3">
      <div><h2 className="font-semibold">Working queues</h2><p className="mt-1 text-xs text-slate-600">Open these queues to focus on enquiries that still need an owner or a follow-up.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <button type="button" data-testid="queue-unassigned" aria-pressed={selectedQueue === 'unassigned'} onClick={() => onQueueChange(selectedQueue === 'unassigned' ? null : 'unassigned')}
          className={`flex min-w-0 items-center justify-between gap-3 rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:border-apex-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-apex-500 ${selectedQueue === 'unassigned' ? 'border-apex-500 ring-2 ring-apex-500 ring-offset-1' : 'border-slate-200'}`}>
          <span className="min-w-0"><span className="block text-sm font-semibold">Unassigned enquiries</span><span className="mt-1 block text-xs text-slate-600">Active enquiries without a responsible staff member</span></span>
          {summary ? <span className="shrink-0 text-2xl font-bold tabular-nums">{summary.unassigned}</span> : <Skeleton className="h-8 w-10 animate-none" />}
        </button>
        <button type="button" data-testid="queue-overdue" aria-pressed={selectedQueue === 'overdue'} onClick={() => onQueueChange(selectedQueue === 'overdue' ? null : 'overdue')}
          className={`flex min-w-0 items-center justify-between gap-3 rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:border-apex-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-apex-500 ${selectedQueue === 'overdue' ? 'border-apex-500 ring-2 ring-apex-500 ring-offset-1' : 'border-slate-200'}`}>
          <span className="min-w-0"><span className="block text-sm font-semibold">Overdue follow-ups</span><span className="mt-1 block text-xs text-slate-600">Active enquiries whose follow-up date has passed</span></span>
          {summary ? <span className="shrink-0 text-2xl font-bold tabular-nums">{summary.overdue}</span> : <Skeleton className="h-8 w-10 animate-none" />}
        </button>
      </div>
      {selectedQueue ? <div className="flex items-center justify-between gap-3 text-xs text-slate-600"><span>{selectedQueue === 'unassigned' ? 'Showing the unassigned queue.' : 'Showing the overdue follow-up queue.'}</span><Button type="button" variant="secondary" size="sm" onClick={() => onQueueChange(null)}>Clear working queue</Button></div> : null}
    </div>

    <div className={`${FILTER_PANEL_CLASS} p-4 sm:p-6`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="font-semibold">AI lead triage</h2><p className="mt-1 text-xs text-slate-600">Analysis of enquiry details only. These labels do not change CRM status or confirm a booking.</p></div>
        {aiQualification ? <Button type="button" size="sm" variant="secondary" onClick={() => onQualificationChange('')}>Clear AI filter</Button> : null}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {QUALIFICATIONS.map(qualification => {
          const selected = aiQualification === qualification;
          const count = summary?.aiQualification?.[qualification];
          const tone = qualification === 'HOT' ? 'border-rose-200 bg-rose-50 text-rose-900'
            : qualification === 'WARM' ? 'border-amber-200 bg-amber-50 text-amber-900'
            : qualification === 'COLD' ? 'border-sky-200 bg-sky-50 text-sky-900'
            : 'border-slate-200 bg-slate-50 text-slate-900';
          return <button key={qualification} type="button" aria-pressed={selected}
            onClick={() => onQualificationChange(selected ? '' : qualification)}
            className={`min-w-0 rounded-2xl border p-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-apex-500 ${tone} ${selected ? 'ring-2 ring-apex-500 ring-offset-1' : ''}`}>
            <span className="block text-xs font-semibold">{AI_LABEL[qualification]}</span>
            {count === undefined ? <Skeleton className="mt-1 h-8 w-12 animate-none" /> : <span className="mt-1 block text-2xl font-bold tabular-nums">{count}</span>}
            <span className="mt-1 block text-xs opacity-80">{AI_HELP[qualification]}</span>
          </button>;
        })}
      </div>
    </div>

    <div className={`${FILTER_PANEL_CLASS} p-4 sm:p-6`}>
      <h2 className="font-semibold">Source breakdown</h2><p className="mt-1 text-xs text-slate-600">All CRM records by stored source. Capture channel does not verify advertising acquisition.</p>
      <div>{summary ? <LeadSourceTabs summary={summary} source={source} onChange={onSourceChange} /> : <Skeleton className="mt-4 h-11 w-full animate-none" />}</div>
      <p className="mt-3 text-xs text-slate-600">Overview totals are global; filters apply to the lead list. CRM qualification is a sales stage; AI triage is advisory. Won is a CRM status, not a verified booking confirmation.</p>
    </div>
  </section>;
}
