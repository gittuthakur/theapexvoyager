import crypto from 'node:crypto';

/**
 * Cashfree signs the exact raw request bytes preceded by x-webhook-timestamp,
 * using HMAC-SHA256 and Base64. Do not JSON.parse/re-serialise before verification.
 */
export function verifyCashfreeWebhookSignature(input: {
  signature: string | null | undefined;
  timestamp: string | null | undefined;
  rawBody: string;
  clientSecret: string;
}): boolean {
  const signature = input.signature?.trim();
  const timestamp = input.timestamp?.trim();
  if (!signature || !timestamp || !input.clientSecret || typeof input.rawBody !== 'string') return false;

  let supplied: Buffer;
  try {
    supplied = Buffer.from(signature, 'base64');
  } catch {
    return false;
  }
  if (supplied.length !== 32) return false;

  const expected = crypto
    .createHmac('sha256', input.clientSecret)
    .update(timestamp + input.rawBody, 'utf8')
    .digest();

  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}
