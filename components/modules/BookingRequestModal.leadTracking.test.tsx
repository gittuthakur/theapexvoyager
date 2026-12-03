import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WhatsAppLink from '@/components/modules/WhatsAppLink';
import { LEAD_CONVERSION_TARGET, WHATSAPP_CONVERSION_TARGET } from '@/lib/googleAds';

afterEach(() => vi.unstubAllGlobals());

// The repo has no DOM test environment, so the modal's ordering is verified from its source (the same approach the layout test takes),
// and the WhatsApp link is exercised directly by calling the element's own click handler.
const source = readFileSync(new URL('./BookingRequestModal.tsx', import.meta.url), 'utf8');
const submit = source.slice(source.indexOf('async function handleConfirmSubmit'), source.indexOf('return (\n    <BookingRequestContext.Provider'));
const afterCatch = submit.slice(submit.indexOf('} catch'));

describe('BookingRequestModal lead conversion', () => {
  it('counts a lead exactly once, in the submit handler only', () => {
    expect(source.match(/trackLeadSubmitted\(/g)).toHaveLength(1);
    expect(submit).toContain('trackLeadSubmitted(newReferenceId)');
  });

  it('fires only after the save succeeded and the reference was validated, immediately before the success state', () => {
    const post = submit.indexOf("postJSON<{ referenceId: unknown }>('/api/booking-requests'");
    const guard = submit.indexOf('if (!isValidReferenceId(newReferenceId))');
    const track = submit.indexOf('trackLeadSubmitted(newReferenceId)');
    const success = submit.indexOf("setStatus('success')");
    expect(post).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(post);
    expect(track).toBeGreaterThan(guard);
    expect(success).toBeGreaterThan(track);
    // Nothing but the track call's own comment separates it from the success state.
    expect(submit.slice(track, success)).not.toMatch(/await|postJSON|setStatus/);
  });

  it('never fires on the failure path, on review/submit-button clicks, or from the WhatsApp link', () => {
    expect(afterCatch).not.toContain('trackLeadSubmitted');
    expect(source.slice(0, source.indexOf('async function handleConfirmSubmit'))).not.toContain('trackLeadSubmitted(');
    expect(source.slice(source.indexOf('return (\n    <BookingRequestContext.Provider'))).not.toContain('trackLeadSubmitted');
  });

  it('keeps the WhatsApp button a WhatsAppLink, so its own conversion is unchanged', () => {
    expect(source).toContain('<WhatsAppLink');
    expect(source).not.toContain('trackWhatsAppConversion');
  });
});

describe('WhatsApp handoff tracking stays separate', () => {
  it('a click sends the WhatsApp conversion only, never the lead conversion', () => {
    const gtag = vi.fn();
    vi.stubGlobal('window', { gtag });
    const element = WhatsAppLink({ href: 'https://wa.me/1', children: 'Continue on WhatsApp' }) as unknown as { props: { onClick: (event: object) => void } };
    const nativeEvent = {};
    element.props.onClick({ defaultPrevented: false, nativeEvent });
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenCalledWith('event', 'conversion', { send_to: WHATSAPP_CONVERSION_TARGET });
    expect(gtag).not.toHaveBeenCalledWith('event', 'conversion', expect.objectContaining({ send_to: LEAD_CONVERSION_TARGET }));
  });
});
