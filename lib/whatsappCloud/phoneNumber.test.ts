import { describe, expect, it, vi } from 'vitest';
import { readWhatsAppCloudConfig } from '@/lib/whatsappCloud/config';
import { resolveWhatsAppPhoneNumberId, WhatsAppPhoneNumberResolutionError } from './phoneNumber';

const baseEnv = {
  WHATSAPP_CLOUD_API_TOKEN: 'synthetic-cloud-token',
  WHATSAPP_BUSINESS_ACCOUNT_ID: '1812934402958815',
  WHATSAPP_BUSINESS_PHONE_NUMBER: '+917307521100',
  WHATSAPP_GRAPH_API_VERSION: 'v27.0'
};

describe('WABA Phone Number ID resolution', () => {
  it('resolves the numeric ID by exact public display-number match', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [
        { id: '1906385232743451', display_phone_number: '+91 73075 21100' },
        { id: '1913623884432103', display_phone_number: '+91 555 000 0000' }
      ]
    }), { status: 200 }));
    const id = await resolveWhatsAppPhoneNumberId(readWhatsAppCloudConfig(baseEnv), { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(id).toBe('1906385232743451');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v27.0/1812934402958815/phone_numbers?fields=id,display_phone_number');
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer synthetic-cloud-token');
  });

  it('fails closed if the public number does not match exactly one WABA phone', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [{ id: '1906385232743451', display_phone_number: '+91 99999 99999' }]
    }), { status: 200 }));
    await expect(resolveWhatsAppPhoneNumberId(readWhatsAppCloudConfig(baseEnv), { fetchImpl: fetchMock as unknown as typeof fetch, forceRefresh: true }))
      .rejects.toMatchObject({ code: 'PHONE_NUMBER_MISMATCH' });
  });

  it('verifies a saved numeric ID belongs to the WABA when no public number is supplied', async () => {
    const env = { ...baseEnv, WHATSAPP_BUSINESS_PHONE_NUMBER: '', WHATSAPP_PHONE_NUMBER_ID: '1906385232743451' };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [{ id: '1906385232743451', display_phone_number: '+91 73075 21100' }]
    }), { status: 200 }));
    const id = await resolveWhatsAppPhoneNumberId(readWhatsAppCloudConfig(env), { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(id).toBe('1906385232743451');
  });

  it('maps Meta token and permission failures without exposing provider content', async () => {
    const authFetch = vi.fn().mockResolvedValue(new Response('private token details', { status: 401 }));
    await expect(resolveWhatsAppPhoneNumberId(readWhatsAppCloudConfig(baseEnv), { fetchImpl: authFetch as unknown as typeof fetch, forceRefresh: true }))
      .rejects.toMatchObject({ code: 'META_AUTH_REJECTED', httpStatus: 401 });
    const permissionFetch = vi.fn().mockResolvedValue(new Response('private permission details', { status: 403 }));
    await expect(resolveWhatsAppPhoneNumberId(readWhatsAppCloudConfig({ ...baseEnv, WHATSAPP_BUSINESS_ACCOUNT_ID: '1812934402958816' }), { fetchImpl: permissionFetch as unknown as typeof fetch }))
      .rejects.toMatchObject({ code: 'META_PERMISSION_REJECTED', httpStatus: 403 });
  });

  it('rejects a direct Phone Number ID that conflicts with the WABA public-number match', async () => {
    const env = { ...baseEnv, WHATSAPP_PHONE_NUMBER_ID: '999999999999999' };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [{ id: '1906385232743451', display_phone_number: '+91 73075 21100' }]
    }), { status: 200 }));
    await expect(resolveWhatsAppPhoneNumberId(readWhatsAppCloudConfig(env), { fetchImpl: fetchMock as unknown as typeof fetch, forceRefresh: true }))
      .rejects.toBeInstanceOf(WhatsAppPhoneNumberResolutionError);
  });
});
