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

  const whatsappKeys = ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_BUSINESS_ACCOUNT_ID'];
  const whatsappMissing = missing(whatsappKeys);

  const provider = env.PAYMENT_PROVIDER?.trim().toLowerCase() ?? '';
  const providerKeys = provider === 'razorpay'
    ? ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET']
    : provider === 'cashfree'
      ? ['CASHFREE_APP_ID', 'CASHFREE_SECRET_KEY', 'CASHFREE_WEBHOOK_SECRET']
      : [];
  const paymentMissing = providerKeys.length ? missing(providerKeys) : ['PAYMENT_PROVIDER (choose Razorpay or Cashfree)'];
  const policy = env.PAYMENT_MODE_POLICY?.trim().toUpperCase() ?? '';
  const policyMissing = policy === 'FULL'
    ? []
    : policy === 'DEPOSIT'
      ? missing(['PAYMENT_DEPOSIT_PERCENT'])
      : ['PAYMENT_MODE_POLICY (FULL or DEPOSIT)'];
  const bookingEnabled = env.JOURNEY_BOOKING_CREATION_ENABLED === 'true';
  const paymentReady = providerKeys.length > 0 && paymentMissing.length === 0 && policyMissing.length === 0 && bookingEnabled;

  const metaAdsMissing = missing(['META_ADS_ACCESS_TOKEN', 'META_AD_ACCOUNT_ID']);
  const googleAdsMissing = missing([
    'GOOGLE_ADS_DEVELOPER_TOKEN',
    'GOOGLE_ADS_CLIENT_ID',
    'GOOGLE_ADS_CLIENT_SECRET',
    'GOOGLE_ADS_REFRESH_TOKEN',
    'GOOGLE_ADS_CUSTOMER_ID'
  ]);
  const adsConfigured = metaAdsMissing.length === 0 || googleAdsMissing.length === 0;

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
        ? 'WhatsApp Cloud API credentials are present, but outbound website automation and approved templates still require implementation and owner review.'
        : 'The website currently prepares click-to-chat links; it does not send WhatsApp messages through the Business API.',
      missing: whatsappMissing,
      nextStep: 'Connect a verified WhatsApp Business Platform phone number, add Cloud API credentials and get business-initiated templates approved by Meta.'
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
      state: 'not_implemented',
      summary: 'Supplier contacts, rate records and event history exist. A dispatch, supplier response link, and confirmed-availability workflow are not implemented.',
      missing: [],
      nextStep: 'Build supplier-specific requests and signed response links after an outbound channel is configured; record confirmation only from an authenticated supplier response.'
    },
    {
      id: 'payments',
      name: 'Payment verification and paid-booking revenue',
      state: paymentReady ? 'manual_only' : 'blocked',
      summary: paymentReady
        ? 'Provider credentials and payment policy appear configured. Payment order, webhook signature verification and reconciliation still need a tested provider implementation before enabling collection.'
        : 'No verified payment flow is active. Booking creation is feature-gated; do not treat CRM WON or stored CAPTURED labels as paid revenue.',
      missing: [...paymentMissing, ...policyMissing, ...(!bookingEnabled ? ['JOURNEY_BOOKING_CREATION_ENABLED (owner-approved feature gate)'] : [])],
      nextStep: 'Choose the provider and FULL/DEPOSIT rule, implement signed idempotent webhooks and refunds, then run sandbox reconciliation before production activation.'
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
      id: 'developer',
      name: 'Autonomous developer and deployment agent',
      state: 'not_implemented',
      summary: 'GitHub CI and Vercel Git deployments already build/test reviewed code changes. The in-app Developer & QA role is a planner, not a continuous coding agent.',
      missing: codeAgentMissing,
      nextStep: 'Implement a permission-scoped coding worker that opens reviewed PRs, runs CI and waits for owner approval before production promotion. Never deploy model-written changes straight to production.'
    }
  ];
}
