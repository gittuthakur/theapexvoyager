import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BookingReference } from './LeadDetailDrawer';
import { ManualLeadForm } from './ManualLeadForm';

describe('booking reference in lead details and the lead forms', () => {
  it('detail row shows "Not recorded" and an add control when the lead has no reference', () => {
    const html = renderToStaticMarkup(<BookingReference busy={false} onSave={async () => true} />);
    expect(html).toContain('Booking reference');
    expect(html).toContain('data-testid="booking-reference-empty"');
    expect(html).toContain('Not recorded');
    const input = html.match(/<input[^>]*>/)![0];
    expect(input).toContain("name=\"bookingReference\"");
    expect(input.toLowerCase()).toContain("maxlength=\"40\"");
    expect(html).toContain('Save booking reference');
    expect(html).toContain('previous and new reference');
  });
  it('detail row has no edit control without a save handler, and disables it while busy', () => {
    expect(renderToStaticMarkup(<BookingReference />)).not.toContain('<input');
    expect(renderToStaticMarkup(<BookingReference busy onSave={async () => true} />)).toMatch(/<input[^>]*disabled/);
  });
  it('New Lead form has an optional Booking reference input with a length limit and a safe pattern', () => {
    const html = renderToStaticMarkup(<ManualLeadForm busy={false} error="" create={() => undefined} />);
    const input = html.match(/<input[^>]*name="bookingReference"[^>]*>/)![0].toLowerCase();
    expect(html).toContain('Booking reference (optional)');
    expect(input).toContain('maxlength="40"');
    expect(input).toContain('pattern="');
    expect(input).not.toContain('required');
  });
  it('the lead detail (edit) surface always renders the booking reference row and saves it through the existing PATCH action', () => {
    const drawer = readFileSync('app/internal/leads/LeadDetailDrawer.tsx', 'utf8');
    expect(drawer).toContain('<BookingReference reference={lead.bookingReference}');
    expect(drawer).toContain("action: 'set_booking_reference'");
  });
  it('duplicate lead details warn staff and let them open the original record without changing either lead', () => {
    const drawer = readFileSync('app/internal/leads/LeadDetailDrawer.tsx', 'utf8');
    const client = readFileSync('app/internal/leads/LeadsClient.tsx', 'utf8');
    expect(drawer).toContain('Repeat enquiry linked to an earlier record');
    expect(drawer).toContain('Both records are preserved; this one has not been merged.');
    expect(drawer).toContain('Open original enquiry');
    expect(drawer).toContain('onOpenRelated(lead.duplicateOf!)');
    expect(client).toContain('onOpenRelated={openDetail}');
  });
});
