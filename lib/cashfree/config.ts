export interface CashfreeConfig {
  environment: 'sandbox';
  baseUrl: 'https://sandbox.cashfree.com/pg';
  clientId: string;
  clientSecret: string;
  apiVersion: string;
}

/**
 * Sandbox access is opt-in and can never resolve to the live gateway. Live PG
 * credentials are deliberately not accepted by this first payment integration.
 */
export function getCashfreeSandboxConfig(env: Record<string, string | undefined> = process.env): CashfreeConfig | null {
  const environment = (env.CASHFREE_ENVIRONMENT ?? 'sandbox').trim().toLowerCase();
  if (environment !== 'sandbox' || env.CASHFREE_SANDBOX_ENABLED !== 'true') return null;

  const clientId = env.CASHFREE_CLIENT_ID?.trim();
  const clientSecret = env.CASHFREE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;

  return {
    environment: 'sandbox',
    baseUrl: 'https://sandbox.cashfree.com/pg',
    clientId,
    clientSecret,
    apiVersion: env.CASHFREE_API_VERSION?.trim() || '2026-01-01'
  };
}

export interface CashfreeProductionReadiness {
  ready: false;
  enabled: false;
  missing: string[];
  reason: string;
}

/**
 * Live payments are intentionally hard-blocked in this release. This checklist is
 * for the Owner's release gate; credentials being present must never enable live
 * collection by themselves.
 */
export function getCashfreeProductionReadiness(env: Record<string, string | undefined> = process.env): CashfreeProductionReadiness {
  const required = [
    'CASHFREE_CLIENT_ID',
    'CASHFREE_CLIENT_SECRET',
    'PAYMENT_MODE_POLICY'
  ];
  const missing = required.filter(key => !env[key]?.trim());
  const policy = env.PAYMENT_MODE_POLICY?.trim().toUpperCase();
  if (policy === 'DEPOSIT' && !env.PAYMENT_DEPOSIT_PERCENT?.trim()) missing.push('PAYMENT_DEPOSIT_PERCENT');
  if (policy && policy !== 'FULL' && policy !== 'DEPOSIT') missing.push('PAYMENT_MODE_POLICY (must be FULL or DEPOSIT)');
  if (env.CASHFREE_ENVIRONMENT !== 'production') missing.push('CASHFREE_ENVIRONMENT=production');
  if (env.CASHFREE_LIVE_PAYMENTS_ENABLED !== 'true') missing.push('CASHFREE_LIVE_PAYMENTS_ENABLED (owner release approval)');
  return {
    ready: false,
    enabled: false,
    missing: [...new Set(missing)],
    reason: 'Live payment creation and fulfilment are not implemented or enabled in this sandbox-first release.'
  };
}
