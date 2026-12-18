export type IntegrationState = 'configured' | 'needs_configuration' | 'blocked' | 'not_implemented' | 'manual_only';

export interface IntegrationReadinessItem {
  id: string;
  name: string;
  state: IntegrationState;
  summary: string;
  missing: string[];
  nextStep: string;
}

/**
 * Owner-only readiness diagnostics. This function exposes variable NAMES only;
 * secret values are never returned or logged. A configured credential does not,
 * by itself, authorise outbound messages or payment collection.
 */
export function getIntegrationReadiness(env: Record<string, string | undefined> = process.env): IntegrationReadinessItem[] {
  const has = (key: string) => Boolean(env[key]?.trim());
  const missing = (keys: string[]) => keys.filter(key => !has(key));

  const emailKeys = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'];
  const emailMissing = missing(emailKeys);

  // Phone Number ID may be resolved safely from the WABA phone list when the
  // numeric ID setting is absent/invalid, using the configured public display number.
  const hasValidPhoneId = /^\\d{5,30}$/.test(env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '');
  const hasWabaPhoneTarget = /^\\d{5,30}$/.test(env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim() ?? '')
    && /^\\+?\\d{7,15}$/.test(env.WHATSAPP_BUSINESS_PHONE_NUMBER?.trim() ?? '');
  const whatsappKeys = ['WHATSAPP_CLOUD_API_TOKEN', 'WHATSAPP_WEBHOOK_VERIFY_TOKEN'];
  const whatsappMissing = [
    ...missing(whatsappKeys),
    ...(!hasValidPhoneId && !hasWabaPhoneTarget ? ['WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_BUSINESS_ACCOUNT_ID + WHATSAPP_BUSINESS_PHONE_NUMBER'] : []),
    ...(!has('WHATSAPP_META_APP_SECRET') && !has('META_APP_SECRET') ? ['WHATSAPP_META_APP_SECRET (or META_APP_SECRET)'] : []),
    ...(env.WHATSAPP_AUTOREPLY_ENABLED === 'true' ? [] : ['WHATSAPP_AUTOREPLY_ENABLED=true'])
  ];

  // This repository implements Cashfree Sandbox only. Live payment credentials are
  // intentionally not accepted by that client, and live collection must stay blocked.
  const cashfreeMissing = missing(['CASHFREE_CLIENT_ID', 'CASHFREE_CLIENT_SECRET']);
  const sandboxMode = env.CASHFREE_ENVIRONMENT?.trim().toLowerCase() === 'sandbox';
  const sandboxEnabled = env.CASHFREE_SANDBOX_ENABLED === 'true';
  const bookingEnabled = env.JOURNEY_BOOKING_CREATION_ENABLED === 'true';
  const quoteSecretReady = has('BOOKING_QUOTE_SECRET');
  const paymentMissing = [
    ...cashfreeMissing,
    ...(sandboxMode ? [] : ['CASHFREE_ENVIRONMENT=sandbox']),
    ...(sandboxEnabled ? [] : ['CASHFREE_SANDBOX_ENABLED=true']),
    ...(quoteSecretReady ? [] : ['BOOKING_QUOTE_SECRET']),
    ...(bookingEnabled ? [] : ['JOURNEY_BOOKING_CREATION_ENABLED=true (Preview sandbox only)'])
  ];
  const paymentReady = paymentMissing.length === 0;

  const metaAdsMissing = missing(['META_ADS_ACCESS_TOKEN', 'META_AD_ACCOUNT_ID']);
  const googleAdsMissing = missing([
    'GOOGLE_ADS_DEVELOPER_TOKEN',
    'GOOGLE_ADS_CLIENT_ID',
    'GOOGLE_ADS_CLIENT_SECRET',
    'GOOGLE_ADS_REFRESH_TOKEN',
    'GOOGLE_ADS_CUSTOMER_ID'
  ]);
  const adsConfigured = metaAdsMissing.length === 0 || googleAdsMissing.length === 0;
  const googleLeadWebhookMissing = missing(['GOOGLE_ADS_LEAD_FORM_WEBHOOK_KEY']);

  const codeAgentMissing = missing(['CODE_AGENT_MODEL_API_KEY', 'GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY', 'GITHUB_APP_INSTALLATION_ID']);

  return [
    {
      id: 'email',
      name: 'Customer and supplier email',
      state: emailMissing.length === 0 ? 'configured' : 'needs_configuration',
      summary: emailMissing.length === 0
        ? 'SMTP credentials are present. Existing booking-request and quotation email paths can attempt delivery when explicitly triggered.'
        : 'Email code already exists, but SMTP is not ready; no email can be sent by the website until this is configured.',
      missing: emailMissing,
      nextStep: 'Configure the SMTP host, sender username and password in Vercel Production. Test with an owner-controlled address first.'
    },
    {
      id: 'whatsapp',
      name: 'WhatsApp Business messaging',
      state: whatsappMissing.length === 0 ? 'manual_only' : 'needs_configuration',
      summary: whatsappMissing.length === 0
        ? 'WhatsApp Cloud settings are saved. If the numeric Phone Number ID is missing or malformed, the server resolves it from the WABA phone list using the public business number. Meta acceptance still needs a live read-only check.'
        : 'WhatsApp Cloud API settings are incomplete in this deployment. Meta Lead Ads Page tokens are not interchangeable with WhatsApp Cloud API tokens.',
      missing: whatsappMissing,
      nextStep: 'Run the read-only Meta connection check, then use the guarded WABA subscription action. The numeric Phone Number ID is resolved server-side from the WABA and matched against the public business number. A fresh owner-approved message is still needed to confirm delivery and auto-reply.'
    },
    {
      id: 'quotations',
      name: 'Quotation generation and delivery',
      state: 'manual_only',
      summary: 'The quotation builder, customer-safe PDF/email path and WhatsApp message preparation exist. Quotes are not generated or sent automatically.',
      missing: [],
      nextStep: 'Keep pricing and supplier availability checks, owner review, and customer consent as gates before any quote is shared.'
    },
    {
      id: 'supplier',
      name: 'Supplier availability and confirmation',
      state: 'manual_only',
      summary: 'Supplier contacts, rate records and availability history exist. Owners can prepare supplier-specific WhatsApp/email enquiries, send them manually, and record the actual response in the authenticated internal workflow. No message is dispatched automatically and no supplier response link exists.',
      missing: ['Manual owner action to send each enquiry', 'Supplier response must be recorded by an authenticated owner'],
      nextStep: 'Use the internal enquiry composer, send the request manually through the supplier contact channel, then record the supplier\'s exact response and confirmation reference. Keep availability unconfirmed until that response is recorded; add authenticated supplier response links only in a separately reviewed phase.'
    },
    {
      id: 'payments',
      name: 'Payment verification and paid-booking revenue',
      state: paymentReady ? 'manual_only' : 'blocked',
      summary: paymentReady
        ? 'Cashfree sandbox settings and booking-creation prerequisites are present. This is still a test flow only; no live payment collection or verified paid-booking revenue is enabled.'
        : 'Cashfree sandbox code is implemented, but the required sandbox credentials and/or Preview booking prerequisites are missing. Live payment collection remains disabled.',
      missing: paymentMissing,
      nextStep: 'Complete the missing Preview-only Cashfree sandbox settings, create a test pending-payment booking, and verify order, webhook signature, idempotency and reconciliation. Do not enable these sandbox gates in Production.'
    },
    {
      id: 'manual-payments',
      name: 'Manual payment entry and owner verification',
      state: 'manual_only',
      summary: 'The CRM lead drawer records UPI, bank transfer and cash receipts as PENDING_VERIFICATION. Only an authenticated Owner can mark a receipt VERIFIED or REJECTED. Verified totals are included in the Agent Control Room; this is staff verification, not a bank API callback.',
      missing: [],
      nextStep: 'Record each customer receipt against the correct CRM lead, check the bank/cash evidence, then verify it as Owner. Never mark a customer booking paid from a screenshot or CRM WON status alone.'
    },
    {
      id: 'roas',
      name: 'Google and Meta Ads spend / ROAS',
      state: adsConfigured ? 'manual_only' : 'needs_configuration',
      summary: adsConfigured
        ? 'At least one ads credential set is present. Spend, attribution and verified booking revenue still need a reconciled reporting pipeline.'
        : 'Meta lead capture credentials are not the same as Meta Marketing API ad-account access. Google Ads spend credentials are also required for cross-channel ROAS.',
      missing: [...(metaAdsMissing.length === 0 ? [] : metaAdsMissing), ...(googleAdsMissing.length === 0 ? [] : googleAdsMissing)],
      nextStep: 'Connect read-only Meta Marketing API and Google Ads reporting credentials; join spend to campaign-attributed, webhook-verified paid bookings.'
    },
    {
      id: 'google-lead-forms',
      name: 'Google Ads native Lead Form capture',
      state: googleLeadWebhookMissing.length === 0 ? 'configured' : 'needs_configuration',
      summary: googleLeadWebhookMissing.length === 0
        ? 'The server-side webhook key is configured. A successful Google Ads Send test data delivery and CRM record must still be verified before calling the connection live.'
        : 'The Google Ads Lead Form receiver is implemented, but its server-side webhook key is not configured in this environment.',
      missing: googleLeadWebhookMissing,
      nextStep: 'Set GOOGLE_ADS_LEAD_FORM_WEBHOOK_KEY in Vercel and use the same key and /api/webhooks/google-leads URL in each Google Ads Lead Form asset; then send test data and confirm the test lead in CRM.'
    },
    {
      id: 'developer',
      name: 'Autonomous developer and deployment agent',
      state: 'not_implemented',
      summary: 'GitHub CI and Vercel Git deployments already build/test reviewed code changes. The in-app Developer & QA role is a planner, not a continuous coding agent.',
      missing: codeAgentMissing,
      nextStep: 'Implement a permission-scoped coding worker that opens reviewed PRs, runs CI and waits for owner approval before production promotion. Never deploy model-written changes straight to production.'
    }
  ];
}
