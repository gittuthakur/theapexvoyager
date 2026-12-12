import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyCashfreeWebhookSignature } from './signature';

const secret = 'cashfree-sandbox-secret-for-test';
const timestamp = '1797072000000';
const rawBody = '{"type":"PAYMENT_SUCCESS_WEBHOOK","data":{"order":{"order_id":"TAVCF_TAV-123"}}}';

function signature(body: string, time: string): string {
  return crypto.createHmac('sha256', secret).update(time + body, 'utf8').digest('base64');
}

describe('verifyCashfreeWebhookSignature', () => {
  it('accepts the signature for the exact timestamp and raw body', () => {
    expect(verifyCashfreeWebhookSignature({
      signature: signature(rawBody, timestamp),
      timestamp,
      rawBody,
      clientSecret: secret
    })).toBe(true);
  });

  it('rejects a modified body because verification is performed on raw bytes', () => {
    expect(verifyCashfreeWebhookSignature({
      signature: signature(rawBody, timestamp),
      timestamp,
      rawBody: rawBody + ' ',
      clientSecret: secret
    })).toBe(false);
  });

  it('rejects a changed timestamp, empty header, or missing secret', () => {
    const signed = signature(rawBody, timestamp);
    expect(verifyCashfreeWebhookSignature({ signature: signed, timestamp: '1797072000001', rawBody, clientSecret: secret })).toBe(false);
    expect(verifyCashfreeWebhookSignature({ signature: signed, timestamp: '', rawBody, clientSecret: secret })).toBe(false);
    expect(verifyCashfreeWebhookSignature({ signature: signed, timestamp, rawBody, clientSecret: '' })).toBe(false);
  });

  it('rejects an invalid Base64 signature', () => {
    expect(verifyCashfreeWebhookSignature({ signature: 'not-a-valid-signature', timestamp, rawBody, clientSecret: secret })).toBe(false);
  });
});
