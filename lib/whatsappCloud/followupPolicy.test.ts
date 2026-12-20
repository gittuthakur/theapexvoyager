import { describe, expect, it } from 'vitest';
import { scheduleNextWhatsAppFollowUp, WHATSAPP_FOLLOW_UP_DELAY_MS } from './followupPolicy';

describe('WhatsApp follow-up policy', () => {
  it('schedules one reminder 20 hours after the latest customer message', () => {
    const inbound = new Date('2026-12-21T08:00:00.000Z');
    expect(scheduleNextWhatsAppFollowUp(inbound)).toEqual(new Date('2026-12-22T04:00:00.000Z'));
    expect(WHATSAPP_FOLLOW_UP_DELAY_MS).toBe(20 * 60 * 60 * 1000);
  });

  it('does not mutate the original inbound timestamp', () => {
    const inbound = new Date('2026-12-21T08:00:00.000Z');
    scheduleNextWhatsAppFollowUp(inbound);
    expect(inbound).toEqual(new Date('2026-12-21T08:00:00.000Z'));
  });
});
