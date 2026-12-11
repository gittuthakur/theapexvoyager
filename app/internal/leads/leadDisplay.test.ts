import { describe, expect, it } from 'vitest';
import { acquisitionLabel, captureLabel, publisherLabel, travellersLabel, dateLabel, whatsappDraftLink, whatsappLink } from './leadDisplay';
import type { InternalLead } from '@/services/leads/lead.service';
const lead = (extra: Partial<InternalLead> = {}) => ({ source: 'website', captureKind: 'FORM_SUBMITTED', ...extra }) as InternalLead;
describe('CRM evidence and missing values', () => {
  it('does not fabricate traveller counts', () => {
    expect(travellersLabel({})).toBe('Not available');
    expect(travellersLabel({ adults: 2 })).toBe('2 adults');
    expect(travellersLabel({ adults: 2, children: 0 })).toBe('2 adults, 0 children');
  });
  it('keeps capture separate from acquisition', () => {
    expect(captureLabel(lead())).toBe('Website form');
    expect(acquisitionLabel(lead())).toBe('Unknown acquisition source');
    expect(acquisitionLabel(lead({ captureKind: 'WHATSAPP_CLICK', source: 'whatsapp' }))).toBe('Unknown acquisition source');
  });
  it('never derives platform from campaign names or a stored source', () => {
    const m = { leadId: '123', campaignName: 'Instagram campaign', answers: [] };
    expect(publisherLabel(lead({ meta: m, source: 'instagram' }))).toBe('Unknown');
    expect(publisherLabel(lead({ meta: { ...m, platform: 'ig' } }))).toBe('Instagram');
  });
  it('identifies synthetic imported references', () => {
    expect(captureLabel(lead({ captureKind: 'META_LEAD_AD', meta: { leadId: 'lc:example', answers: [] } }))).toBe('Meta historical import');
  });
  it('labels UTMs and staff assertions, without claiming Google Ads', () => {
    expect(acquisitionLabel(lead({ source: 'google', utmSource: 'google' }))).toBe('Google · UTM-reported');
    expect(acquisitionLabel(lead({ captureKind: 'MANUAL', source: 'instagram' }))).toContain('staff-reported');
  });
  it('formats timestamps in India time and handles missing dates', () => {
    expect(dateLabel()).toBe('Not available');
    expect(dateLabel('invalid')).toBe('Not available');
    expect(dateLabel('2026-10-08T20:00:00Z')).toContain('9 Oct 2026');
  });
});

describe('WhatsApp reply draft', () => {
  it('prefills a customer-named draft but does not send it', () => {
    const link = whatsappDraftLink('9876543210', 'Hi [Customer name], thanks for enquiring.', 'Asha');
    expect(link.startsWith(whatsappLink('9876543210') + '?text=')).toBe(true);
    expect(decodeURIComponent(link.split('?text=')[1])).toBe('Hi Asha, thanks for enquiring.');
  });
  it('uses a neutral greeting when the customer name is unavailable and keeps plain WhatsApp fallback', () => {
    expect(decodeURIComponent(whatsappDraftLink('9876543210', 'Hi [Customer name].').split('?text=')[1])).toBe('Hi there.');
    expect(whatsappDraftLink('9876543210')).toBe(whatsappLink('9876543210'));
  });
});
