import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COPIED_RESET_MS, createCopyController, type CopyState } from './leadDisplay';
import type { InternalLead } from '@/services/leads/lead.service';
import { LeadList } from './LeadList';
import { LeadFilters } from './LeadFilters';
import { BookingReference, LeadAssignment } from './LeadDetailDrawer';

const lead = (extra: Partial<InternalLead> = {}) => ({ id: 'l1', name: 'Asha', captureKind: 'FORM_SUBMITTED', leadType: 'JOURNEY', status: 'NEW', priority: 'NORMAL', source: 'website', followUp: 'NONE', events: [], createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', ...extra }) as InternalLead;
const list = (leads: InternalLead[]) => renderToStaticMarkup(<LeadList leads={leads} loading={false} hasFilters={false} onOpen={() => undefined} onReset={() => undefined} />);

describe('CRM booking reference display', () => {
  it('shows the booking reference in its own table column and its own mobile row, never in the customer name cell', () => {
    const html = list([lead({ bookingReference: 'TAP-73325' })]);
    expect(html).toMatch(/<th scope="col"[^>]*>Booking reference<\/th>/);
    expect(html).toMatch(/<td[^>]*data-testid="lead-booking-reference"[^>]*>.*TAP-73325.*<\/td>/);
    expect(html.match(/TAP-73325/g)?.length).toBe(2); // one table cell + one mobile row
    expect(html).toMatch(/<dt[^>]*>Booking reference<\/dt><dd[^>]*>TAP-73325<\/dd>/);
    const nameCell = html.match(/<th scope="row"[^>]*>.*?<\/th>/)![0];
    expect(nameCell).not.toContain('TAP-73325');
    expect(nameCell).not.toContain('Booking ref');
    expect(html.match(/<h3[^>]*>[^<]*<\/h3>/)![0]).not.toContain('TAP-73325'); // mobile card title is the name only
  });
  it('shows "Not recorded" for leads without a reference, in the column and on the mobile card', () => {
    const html = list([lead()]);
    expect(html).toMatch(/<td[^>]*data-testid="lead-booking-reference"[^>]*><span[^>]*>Not recorded<\/span><\/td>/);
    expect(html).toMatch(/<dt[^>]*>Booking reference<\/dt><dd[^>]*>Not recorded<\/dd>/);
  });
  it('detail drawer section shows the reference with an accessible copy control', () => {
    const html = renderToStaticMarkup(<BookingReference reference="TAP-73325" onSave={async () => true} />);
    expect(html).toContain('Booking reference');
    expect(html).toContain('Correct booking reference'); // authorized staff can correct it
    expect(html).toContain('Save correction');
    expect(html).toContain('previous and new reference');
    expect(renderToStaticMarkup(<BookingReference reference="TAP-73325" />)).not.toContain('<input'); // no handler, no editing it
    expect(html).toContain('data-testid="booking-reference"');
    expect(html).toContain('TAP-73325');
    expect(html).toContain('aria-label="Copy booking reference TAP-73325"');
    expect(html).toContain('>Copy<');
    expect(html).toMatch(/class="select-all [^"]*"[^>]*data-testid="booking-reference"/);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
  });
  it('search placeholder mentions booking reference', () => {
    const html = renderToStaticMarkup(<LeadFilters filters={{}} page={1} onChange={() => undefined} onReset={() => undefined} />);
    expect(html).toContain('Search name, phone, email, package or booking reference');
  });
});

describe('booking reference copy controller', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const setup = (clipboard: Parameters<typeof createCopyController>[1]) => {
    const states: CopyState[] = [];
    return { states, controller: createCopyController(s => states.push(s), clipboard) };
  };

  it('writes the reference, shows copied, and resets to idle after 2 seconds', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const { states, controller } = setup(() => ({ writeText }));
    await controller.copy('TAP-73325');
    expect(writeText).toHaveBeenCalledWith('TAP-73325');
    expect(states).toEqual(['copied']);
    vi.advanceTimersByTime(COPIED_RESET_MS - 1);
    expect(states).toEqual(['copied']);
    vi.advanceTimersByTime(1);
    expect(states).toEqual(['copied', 'idle']);
  });
  it('restarts the 2 second window when copied again', async () => {
    const { states, controller } = setup(() => ({ writeText: vi.fn().mockResolvedValue(undefined) }));
    await controller.copy('TAP-1');
    vi.advanceTimersByTime(1500);
    await controller.copy('TAP-1');
    vi.advanceTimersByTime(1500);
    expect(states).toEqual(['copied', 'copied']);
    vi.advanceTimersByTime(500);
    expect(states).toEqual(['copied', 'copied', 'idle']);
  });
  it('reports failure when the clipboard rejects, and does not auto-reset the failure', async () => {
    const { states, controller } = setup(() => ({ writeText: vi.fn().mockRejectedValue(new Error('denied')) }));
    await controller.copy('TAP-1');
    vi.advanceTimersByTime(10_000);
    expect(states).toEqual(['failed']);
  });
  it('reports failure when the clipboard API is unavailable (insecure origin)', async () => {
    const { states, controller } = setup(() => undefined);
    await controller.copy('TAP-1');
    expect(states).toEqual(['failed']);
  });
  it('a failed attempt cancels a pending reset; dispose cancels it too (no update after unmount)', async () => {
    const ok = vi.fn().mockResolvedValue(undefined);
    const bad = vi.fn().mockRejectedValue(new Error('denied'));
    let current: { writeText: typeof ok } = { writeText: ok };
    const { states, controller } = setup(() => current);
    await controller.copy('TAP-1');
    current = { writeText: bad };
    await controller.copy('TAP-1');
    vi.advanceTimersByTime(5000);
    expect(states).toEqual(['copied', 'failed']);
    current = { writeText: ok };
    await controller.copy('TAP-1');
    controller.dispose();
    vi.advanceTimersByTime(5000);
    expect(states).toEqual(['copied', 'failed', 'copied']);
  });
});


describe('CRM lead assignment visibility', () => {
  it('renders an owner-controlled staff-name assignment editor and clear action', () => {
    const html = renderToStaticMarkup(<LeadAssignment assignedTo="Riya Sharma" busy={false} onSave={async () => true} />);
    expect(html).toContain('Lead assignment');
    expect(html).toContain('Current assignee:');
    expect(html).toContain('Riya Sharma');
    expect(html).toContain('Assigned staff member');
    expect(html).toContain('Save assignment');
    expect(html).toContain('Clear assignment');
    expect(html).toContain('not a login or permission grant');
  });
  it('shows assigned staff in the desktop lead table and the mobile lead card', () => {
    const html = list([lead({ assignedTo: 'Riya Sharma' })]);
    expect(html).toContain('>Assigned to</th>');
    expect(html).toContain('data-testid="lead-assigned-to">Riya Sharma</td>');
    expect(html).toContain('Assigned to</dt><dd');
    expect(html).toContain('>Riya Sharma</dd>');
  });
  it('shows unassigned leads explicitly instead of leaving the owner field blank', () => {
    const html = list([lead()]);
    expect(html).toContain('data-testid="lead-assigned-to">Unassigned</td>');
    expect(html).toContain('Assigned to</dt><dd');
    expect(html).toContain('>Unassigned</dd>');
  });
});
