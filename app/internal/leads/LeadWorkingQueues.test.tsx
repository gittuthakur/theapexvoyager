import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LeadSummary } from '@/services/leads/lead.service';
import { LeadOverview } from './LeadOverview';
import { LeadFilters } from './LeadFilters';

const summary: LeadSummary = {
  total: 24,
  newLeads: 12,
  dueToday: 3,
  overdue: 6,
  unassigned: 8,
  qualified: 2,
  quoteSent: 1,
  won: 0,
  lost: 1,
  bySource: { website: 24 },
  aiQualification: { HOT: 1, WARM: 2, COLD: 3, NEEDS_INFO: 4 }
};

describe('CRM working queues', () => {
  it('shows separate unassigned and overdue queues with persisted counts and selected state', () => {
    const html = renderToStaticMarkup(<LeadOverview
      summary={summary}
      source=""
      aiQualification=""
      selectedQueue="unassigned"
      onSourceChange={() => undefined}
      onQualificationChange={() => undefined}
      onQueueChange={() => undefined}
    />);
    expect(html).toContain('Working queues');
    expect(html).toContain('Unassigned enquiries');
    expect(html).toContain('Overdue follow-ups');
    expect(html).toContain('data-testid="queue-unassigned"');
    expect(html).toContain('data-testid="queue-overdue"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Showing the unassigned queue.');
    expect(html).toContain('>8</span>');
    expect(html).toContain('>6</span>');
    expect(html).toContain('Clear working queue');
  });

  it('exposes assignment filters so the owner can also view assigned and unassigned active leads', () => {
    const html = renderToStaticMarkup(<LeadFilters filters={{}} page={1} onChange={() => undefined} onReset={() => undefined} />);
    expect(html).toContain('Assignment');
    expect(html).toContain('value="assigned">Assigned</option>');
    expect(html).toContain('value="unassigned">Unassigned</option>');
  });
});
