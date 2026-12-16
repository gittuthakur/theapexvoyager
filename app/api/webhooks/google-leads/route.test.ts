import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ captureLead: vi.fn() }));
vi.mock('@/services/leads/lead.service', () => ({ captureLead: state.captureLead }));

const route = await import('./route');

const KEY = 'synthetic-google-webhook-key';
const sample = (overrides: Record<string, unknown> = {}) => ({
  lead_id: 'Cj0KCQjwit_8BRCoARIsAIx3Rj7g-AeLz6z5f0SyntheticLeadId',
  api_version: '1.0',
  form_id: 123456789,
  campaign_id: 123456,
  adgroup_id: 456789,
  creative_id: 987654,
  gcl_id: 'Cj0KCQjwit_8BRCoARIsAIx3RjSyntheticGclid',
  google_key: KEY,
  is_test: false,
  lead_source: 'LEAD_FORM',
  lead_submit_time: '2026-12-16T12:30:00Z',
  user_column_data: [
    { column_id: 'FULL_NAME', column_name: 'Full Name', string_value: 'Test Traveller' },
    { column_id: 'PHONE_NUMBER', column_name: 'User Phone', string_value: '+919876543210' },
    { column_id: 'EMAIL', column_name: 'User Email', string_value: 'traveller@example.test' },
    { column_id: 'DESTINATION_CITY', column_name: 'Destination City', string_value: 'Spiti Valley' },
    { column_id: 'DEPARTURE_DATE', column_name: 'Departure Date', string_value: '2027-06-10' },
    { column_id: 'RETURN_DATE', column_name: 'Return Date', string_value: '2027-06-18' },
    { column_id: 'NUMBER_OF_TRAVELERS', column_name: 'Number of Travelers', string_value: '4' },
    { column_id: 'TRAVEL_BUDGET', column_name: 'Travel Budget', string_value: '₹50,000' }
  ],
  unrecognised_future_field: 'ignored',
  ...overrides
});
const post = (body: unknown, raw?: string) => new Request('https://example.test/api/webhooks/google-leads', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: raw ?? JSON.stringify(body)
});

beforeEach(() => {
  vi.stubEnv('GOOGLE_ADS_LEAD_FORM_WEBHOOK_KEY', KEY);
  state.captureLead.mockReset();
  state.captureLead.mockResolvedValue({ ok: true, value: { created: true } });
});
afterEach(() => vi.unstubAllEnvs());

describe('Google Ads lead form webhook', () => {
  it('normalizes real Google lead fields and captures them in the canonical CRM', async () => {
    const response = await route.POST(post(sample()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true });
    expect(state.captureLead).toHaveBeenCalledTimes(1);
    const [payload, actor, options] = state.captureLead.mock.calls[0];
    expect(actor).toBe('google-ads-lead-form');
    expect(options).toEqual({ allowGoogle: true });
    expect(payload).toMatchObject({
      name: 'Test Traveller',
      phone: '+919876543210',
      email: 'traveller@example.test',
      captureKind: 'GOOGLE_LEAD_AD',
      leadType: 'GENERAL',
      destination: 'Spiti Valley',
      travelStartDate: '2027-06-10T00:00:00.000Z',
      travelEndDate: '2027-06-18T00:00:00.000Z',
      budget: '₹50,000',
      attribution: { source: 'google', sourceDetail: 'google-lead-form', utmSource: 'google', utmMedium: 'lead_form' },
      legacyRef: { model: 'GoogleLeadForm' },
      google: { campaignId: '123456', formId: '123456789', adGroupId: '456789', creativeId: '987654', isTest: false, gclid: 'Cj0KCQjwit_8BRCoARIsAIx3RjSyntheticGclid' }
    });
    expect(payload.legacyRef.id).toMatch(/^[a-f0-9]{64}$/);
    expect(payload.google.leadIdHash).toBe(payload.legacyRef.id);
    expect(payload.message).toContain('Travellers: 4');
  });

  it('tags Send test data submissions and still returns HTTP 200', async () => {
    const response = await route.POST(post(sample({ is_test: true })));
    expect(response.status).toBe(200);
    const [payload] = state.captureLead.mock.calls[0];
    expect(payload.attribution.sourceDetail).toBe('google-lead-form-test');
    expect(payload.google.isTest).toBe(true);
    expect(payload.message).toContain('(TEST)');
  });

  it('rejects missing or incorrect webhook keys before creating a lead', async () => {
    expect((await route.POST(post(sample({ google_key: 'wrong-key' })))).status).toBe(403);
    const noKey = { ...sample() } as Record<string, unknown>;
    delete noKey.google_key;
    expect((await route.POST(post(noKey))).status).toBe(403);
    expect(state.captureLead).not.toHaveBeenCalled();
  });

  it('returns 503 when the server key is not configured, allowing retry after configuration', async () => {
    vi.stubEnv('GOOGLE_ADS_LEAD_FORM_WEBHOOK_KEY', '');
    expect((await route.POST(post(sample()))).status).toBe(503);
    expect(state.captureLead).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON, malformed lead data and over-sized bodies', async () => {
    expect((await route.POST(post(null, '{not-json'))).status).toBe(400);
    expect((await route.POST(post(sample({ lead_id: '' })))).status).toBe(400);
    expect((await route.POST(post(sample({ user_column_data: [] })))).status).toBe(400);
    expect((await route.POST(post(null, JSON.stringify({ pad: 'x'.repeat(70_000) })))).status).toBe(413);
    expect(state.captureLead).not.toHaveBeenCalled();
  });

  it('returns a retryable 503 for database outages without exposing internal errors', async () => {
    state.captureLead.mockRejectedValue(new Error('PRIVATE_DB_ERROR customer@example.test'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await route.POST(post(sample()));
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toMatch(/PRIVATE_DB_ERROR|customer@example/);
    expect(error).toHaveBeenCalledWith(JSON.stringify({ event: 'GOOGLE_LEAD_WEBHOOK_SAVE_FAILURE' }));
    error.mockRestore();
  });
});
