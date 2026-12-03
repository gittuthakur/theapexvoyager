import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { isGoogleTrackingEnabled, LEAD_CONVERSION_TARGET, trackLeadSubmitted, trackWhatsAppConversion, WHATSAPP_CONVERSION_TARGET } from './googleAds';
afterEach(() => vi.unstubAllGlobals());
it('loads the Google tag only in a production deployment', () => {
  expect(isGoogleTrackingEnabled({ NODE_ENV: 'production', VERCEL_ENV: 'production' })).toBe(true);
  expect(isGoogleTrackingEnabled({ NODE_ENV: 'production' })).toBe(true);
  expect(isGoogleTrackingEnabled({ NODE_ENV: 'development' })).toBe(false);
  expect(isGoogleTrackingEnabled({ NODE_ENV: 'test' })).toBe(false);
  expect(isGoogleTrackingEnabled({})).toBe(false);
  expect(isGoogleTrackingEnabled({ NODE_ENV: 'production', VERCEL_ENV: 'preview' })).toBe(false);
  expect(isGoogleTrackingEnabled({ NODE_ENV: 'production', VERCEL_ENV: 'development' })).toBe(false);
});
it('keeps both Google tag scripts in the layout behind that check', () => {
  const layout = readFileSync('app/layout.tsx', 'utf8');
  const guarded = layout.slice(layout.indexOf('isGoogleTrackingEnabled() ?'));
  expect(layout.match(/googletagmanager\.com/g)).toHaveLength(1);
  expect(layout.match(/gtag\('config'/g)).toHaveLength(1);
  expect(guarded.indexOf("gtag('config'")).toBeGreaterThan(0);
  expect(guarded.indexOf('googletagmanager.com')).toBeGreaterThan(0);
});
it('deduplicates the same handoff event but allows a distinct later click', () => {
  const gtag = vi.fn();
  vi.stubGlobal('window', { gtag });
  const event = {};
  trackWhatsAppConversion(event);
  trackWhatsAppConversion(event);
  trackWhatsAppConversion({});
  expect(gtag).toHaveBeenCalledTimes(2);
  expect(gtag).toHaveBeenCalledWith('event', 'conversion', { send_to: WHATSAPP_CONVERSION_TARGET });
});
it('does not let tracking failure block a WhatsApp handoff', () => {
  vi.stubGlobal('window', { gtag: () => { throw new Error('blocked'); } });
  expect(() => trackWhatsAppConversion({})).not.toThrow();
});

describe('trackLeadSubmitted', () => {
  it('sends the Submit lead form conversion with the booking reference as transaction_id', () => {
    const gtag = vi.fn();
    vi.stubGlobal('window', { gtag });
    trackLeadSubmitted('TAP-10001');
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenCalledWith('event', 'conversion', { send_to: 'AW-18419258781/qRy6CMeE46YdEJ2r_s5E', transaction_id: 'TAP-10001' });
    expect(LEAD_CONVERSION_TARGET).toBe('AW-18419258781/qRy6CMeE46YdEJ2r_s5E');
  });

  it('never fires twice for the same reference, but fires for a different one', () => {
    const gtag = vi.fn();
    vi.stubGlobal('window', { gtag });
    trackLeadSubmitted('TAP-10002');
    trackLeadSubmitted('TAP-10002');
    trackLeadSubmitted(' TAP-10002 ');
    expect(gtag).toHaveBeenCalledTimes(1);
    trackLeadSubmitted('TAP-10003');
    expect(gtag).toHaveBeenCalledTimes(2);
  });

  it('does nothing without a usable reference (a failed or malformed save never reaches a conversion)', () => {
    const gtag = vi.fn();
    vi.stubGlobal('window', { gtag });
    for (const bad of ['', '   ', undefined, null, 42, {}] as unknown[]) trackLeadSubmitted(bad as string);
    expect(gtag).not.toHaveBeenCalled();
  });

  it('queues on the existing dataLayer when the Google tag has not loaded yet, and uses no second tag', () => {
    const win: { dataLayer?: unknown[]; gtag?: unknown } = {};
    vi.stubGlobal('window', win);
    trackLeadSubmitted('TAP-10004');
    expect(win.dataLayer).toHaveLength(1);
    expect(Array.from(win.dataLayer![0] as ArrayLike<unknown>)).toEqual(['event', 'conversion', { send_to: LEAD_CONVERSION_TARGET, transaction_id: 'TAP-10004' }]);
  });

  it('does not throw when the tag is blocked', () => {
    vi.stubGlobal('window', { gtag: () => { throw new Error('blocked'); } });
    expect(() => trackLeadSubmitted('TAP-10005')).not.toThrow();
  });

  it('keeps the WhatsApp conversion on its own label: a WhatsApp click never sends the lead conversion, and a lead never sends the WhatsApp one', () => {
    const gtag = vi.fn();
    vi.stubGlobal('window', { gtag });
    trackWhatsAppConversion({});
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenLastCalledWith('event', 'conversion', { send_to: WHATSAPP_CONVERSION_TARGET });
    trackLeadSubmitted('TAP-10006');
    expect(gtag).toHaveBeenCalledTimes(2);
    expect(gtag).toHaveBeenLastCalledWith('event', 'conversion', { send_to: LEAD_CONVERSION_TARGET, transaction_id: 'TAP-10006' });
    expect(WHATSAPP_CONVERSION_TARGET).not.toBe(LEAD_CONVERSION_TARGET);
  });
});
