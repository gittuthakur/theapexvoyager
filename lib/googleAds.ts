export const GOOGLE_ADS_ID = 'AW-18419258781';
export const WHATSAPP_CONVERSION_TARGET = 'AW-18419258781/1oM0COWpnvUcEJ2r_s5E';
/** The "Submit lead form" conversion action. Separate from the WhatsApp-click action above: it counts saved enquiries, not clicks. */
export const LEAD_CONVERSION_TARGET = 'AW-18419258781/qRy6CMeE46YdEJ2r_s5E';

/**
 * The Google tag (gtag.js + config) may load only in the real production deployment, so localhost, `next dev`, CI and
 * Vercel preview builds never send page views or remarketing hits to the production Google Ads account. Hosts that
 * do not set VERCEL_ENV (a self-hosted production build) are treated as production when NODE_ENV is 'production'.
 * Without gtag.js, queued conversion events in `trackWhatsAppConversion` are never sent anywhere.
 */
export function isGoogleTrackingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV !== 'production') return false;
  return env.VERCEL_ENV === undefined || env.VERCEL_ENV === 'production';
}

type GoogleTag = (...args: unknown[]) => void;
type TrackingWindow = Window & { dataLayer?: unknown[]; gtag?: GoogleTag };
const trackedEvents = new WeakSet<object>();

/** Call only at a user-initiated WhatsApp handoff, never while building a URL. */
export function trackWhatsAppConversion(event?: object) {
  if (typeof window === 'undefined') return;
  if (event && trackedEvents.has(event)) return;

  try {
    const trackingWindow = window as TrackingWindow;
    // Queue early clicks using the same queue consumed by the global Google tag.
    trackingWindow.dataLayer = trackingWindow.dataLayer || [];
    trackingWindow.gtag = trackingWindow.gtag || function () {
      trackingWindow.dataLayer!.push(arguments);
    };
    if (event) trackedEvents.add(event);
    trackingWindow.gtag('event', 'conversion', { send_to: WHATSAPP_CONVERSION_TARGET });
  } catch {
    // Analytics must never prevent a customer from opening WhatsApp.
  }
}

const trackedLeadReferences = new Set<string>();

/**
 * Call exactly once per saved enquiry, only after the server has confirmed the save and returned a reference ID. The same reference never
 * fires twice in one page session, and `transaction_id` lets Google Ads ignore a repeat of that reference from any other session.
 * Uses the existing global Google tag; it never throws, so a blocked tag can never affect the customer's success screen.
 */
export function trackLeadSubmitted(referenceId: string) {
  if (typeof window === 'undefined') return;
  if (typeof referenceId !== 'string') return;
  const transactionId = referenceId.trim();
  if (transactionId === '' || trackedLeadReferences.has(transactionId)) return;

  try {
    const trackingWindow = window as TrackingWindow;
    trackingWindow.dataLayer = trackingWindow.dataLayer || [];
    trackingWindow.gtag = trackingWindow.gtag || function () {
      trackingWindow.dataLayer!.push(arguments);
    };
    trackedLeadReferences.add(transactionId);
    trackingWindow.gtag('event', 'conversion', { send_to: LEAD_CONVERSION_TARGET, transaction_id: transactionId });
  } catch {
    // Analytics must never prevent the success screen or the WhatsApp handoff.
  }
}
