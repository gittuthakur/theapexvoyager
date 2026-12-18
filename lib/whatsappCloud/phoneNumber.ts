import type { WhatsAppCloudConfig } from '@/lib/whatsappCloud/config';

export type WhatsAppPhoneNumberResolutionCode =
  | 'NOT_CONFIGURED'
  | 'META_AUTH_REJECTED'
  | 'META_PERMISSION_REJECTED'
  | 'META_API_REJECTED'
  | 'NETWORK_ERROR'
  | 'PHONE_NUMBER_MISMATCH'
  | 'INVALID_RESPONSE';

export class WhatsAppPhoneNumberResolutionError extends Error {
  constructor(
    public readonly code: WhatsAppPhoneNumberResolutionCode,
    public readonly httpStatus?: number
  ) {
    super(code);
    this.name = 'WhatsAppPhoneNumberResolutionError';
  }
}

interface CachedPhoneNumber {
  id: string;
  expiresAt: number;
}

const cache = new Map<string, CachedPhoneNumber>();
const CACHE_TTL_MS = 5 * 60_000;

function digits(value: string): string {
  return value.replace(/\D/g, '');
}

/**
 * Resolve the Cloud API Phone Number ID from the WABA's phone_numbers edge.
 * Meta's Graph response includes each number's display_phone_number and id.
 * The lookup is read-only and matches the configured public business number.
 */
export async function resolveWhatsAppPhoneNumberId(
  config: WhatsAppCloudConfig,
  options: { fetchImpl?: typeof fetch; forceRefresh?: boolean } = {}
): Promise<string> {
  if (!config.accessToken) throw new WhatsAppPhoneNumberResolutionError('NOT_CONFIGURED');

  if (!config.businessAccountId || !config.businessPhoneNumber) {
    if (config.phoneNumberId) return config.phoneNumberId;
    throw new WhatsAppPhoneNumberResolutionError('NOT_CONFIGURED');
  }

  const cacheKey = config.businessAccountId + ':' + digits(config.businessPhoneNumber);
  const cached = cache.get(cacheKey);
  if (!options.forceRefresh && cached && cached.expiresAt > Date.now()) {
    if (config.phoneNumberId && config.phoneNumberId !== cached.id) {
      throw new WhatsAppPhoneNumberResolutionError('PHONE_NUMBER_MISMATCH');
    }
    return cached.id;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const url = 'https://graph.facebook.com/' + config.graphVersion + '/' + config.businessAccountId + '/phone_numbers?fields=id,display_phone_number';
    const response = await (options.fetchImpl ?? fetch)(url, {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      headers: { Authorization: 'Bearer ' + config.accessToken }
    });

    if (response.status === 401) throw new WhatsAppPhoneNumberResolutionError('META_AUTH_REJECTED', 401);
    if (response.status === 403) throw new WhatsAppPhoneNumberResolutionError('META_PERMISSION_REJECTED', 403);
    if (!response.ok) throw new WhatsAppPhoneNumberResolutionError('META_API_REJECTED', response.status);

    const body = await response.json().catch(() => null) as { data?: unknown } | null;
    if (!body || !Array.isArray(body.data)) throw new WhatsAppPhoneNumberResolutionError('INVALID_RESPONSE', response.status);

    const expectedNumber = digits(config.businessPhoneNumber);
    const matches = body.data.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .filter(item => typeof item.display_phone_number === 'string' && digits(item.display_phone_number) === expectedNumber)
      .map(item => typeof item.id === 'string' ? item.id : typeof item.id === 'number' ? String(item.id) : '')
      .filter(id => /^\d{5,30}$/.test(id));

    if (matches.length !== 1) throw new WhatsAppPhoneNumberResolutionError('PHONE_NUMBER_MISMATCH', response.status);
    const resolvedId = matches[0];

    if (config.phoneNumberId && config.phoneNumberId !== resolvedId) {
      throw new WhatsAppPhoneNumberResolutionError('PHONE_NUMBER_MISMATCH', response.status);
    }

    cache.set(cacheKey, { id: resolvedId, expiresAt: Date.now() + CACHE_TTL_MS });
    return resolvedId;
  } catch (error) {
    if (error instanceof WhatsAppPhoneNumberResolutionError) throw error;
    throw new WhatsAppPhoneNumberResolutionError('NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
  }
}
