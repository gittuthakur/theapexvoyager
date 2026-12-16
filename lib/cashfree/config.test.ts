import { describe, expect, it } from 'vitest';
import { getCashfreeProductionReadiness, getCashfreeSandboxConfig } from './config';

describe('Cashfree sandbox configuration', () => {
  it('is disabled unless the sandbox flag is explicitly true', () => {
    expect(getCashfreeSandboxConfig({ CASHFREE_CLIENT_ID: 'id', CASHFREE_CLIENT_SECRET: 'secret' })).toBeNull();
  });

  it('requires sandbox mode and both sandbox credentials', () => {
    expect(getCashfreeSandboxConfig({ CASHFREE_SANDBOX_ENABLED: 'true', CASHFREE_ENVIRONMENT: 'sandbox', CASHFREE_CLIENT_ID: 'id' })).toBeNull();
    expect(getCashfreeSandboxConfig({
      CASHFREE_SANDBOX_ENABLED: 'true',
      CASHFREE_ENVIRONMENT: 'sandbox',
      CASHFREE_CLIENT_ID: 'id',
      CASHFREE_CLIENT_SECRET: 'secret'
    })).toMatchObject({
      environment: 'sandbox',
      baseUrl: 'https://sandbox.cashfree.com/pg',
      apiVersion: '2026-01-01'
    });
  });

  it('never resolves production mode to sandbox', () => {
    expect(getCashfreeSandboxConfig({
      CASHFREE_SANDBOX_ENABLED: 'true',
      CASHFREE_ENVIRONMENT: 'production',
      CASHFREE_CLIENT_ID: 'live-id',
      CASHFREE_CLIENT_SECRET: 'live-secret'
    })).toBeNull();
  });

  it('keeps live payments disabled even when all readiness settings are present', () => {
    const readiness = getCashfreeProductionReadiness({
      CASHFREE_CLIENT_ID: 'id',
      CASHFREE_CLIENT_SECRET: 'secret',
      CASHFREE_ENVIRONMENT: 'production',
      CASHFREE_LIVE_PAYMENTS_ENABLED: 'true',
      PAYMENT_MODE_POLICY: 'FULL'
    });
    expect(readiness.ready).toBe(false);
    expect(readiness.enabled).toBe(false);
    expect(readiness.reason).toContain('not implemented or enabled');
  });

  it('requires a deposit percentage only when DEPOSIT is selected', () => {
    const missing = getCashfreeProductionReadiness({ PAYMENT_MODE_POLICY: 'DEPOSIT' });
    expect(missing.missing).toContain('PAYMENT_DEPOSIT_PERCENT');
  });
});
