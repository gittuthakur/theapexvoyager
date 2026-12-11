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

export function LeadOverview({ summary, source, aiQualification, onSourceChange, onQualificationChange }: {
  summary: LeadSummary | null;
  source: string;
  aiQualification: string;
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
