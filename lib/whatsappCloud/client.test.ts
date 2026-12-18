import { describe, expect, it, vi } from 'vitest';
import { readWhatsAppCloudConfig } from '@/lib/whatsappCloud/config';
import { sendWhatsAppText } from './client';

describe('WhatsApp Cloud send client', () => {
  it('uses the resolved Phone Number ID when the saved ID is malformed', async () => {
    const config = readWhatsAppCloudConfig({
      WHATSAPP_AUTOREPLY_ENABLED: 'true',
      WHATSAPP_CLOUD_API_TOKEN: 'synthetic-cloud-token',
      WHATSAPP_PHONE_NUMBER_ID: '+91 73075 21100',
      WHATSAPP_BUSINESS_ACCOUNT_ID: '1812934402958815',
      WHATSAPP_BUSINESS_PHONE_NUMBER: '+917307521100',
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'synthetic-verify-token',
      WHATSAPP_META_APP_SECRET: 'synthetic-app-secret',
      WHATSAPP_GRAPH_API_VERSION: 'v27.0'
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{ id: '1906385232743451', display_phone_number: '+91 73075 21100' }]
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ messages: [{ id: 'wamid.synthetic' }] }), { status: 200 }));
    await sendWhatsAppText(config, '919876543210', 'Synthetic test reply', fetchMock as unknown as typeof fetch);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [lookupUrl, lookupInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(lookupUrl).toContain('/1812934402958815/phone_numbers?fields=id,display_phone_number');
    expect(lookupInit.method).toBe('GET');
    const [sendUrl, sendInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(sendUrl).toBe('https://graph.facebook.com/v27.0/1906385232743451/messages');
    expect(sendInit.method).toBe('POST');
    expect(String(sendInit.body)).toContain('Synthetic test reply');
  });

  it('does not send if the WABA lookup cannot resolve the configured number', async () => {
    const config = readWhatsAppCloudConfig({
      WHATSAPP_AUTOREPLY_ENABLED: 'true',
      WHATSAPP_CLOUD_API_TOKEN: 'synthetic-cloud-token',
      WHATSAPP_BUSINESS_ACCOUNT_ID: '1812934402958817',
      WHATSAPP_BUSINESS_PHONE_NUMBER: '+917307521100',
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'synthetic-verify-token',
      WHATSAPP_META_APP_SECRET: 'synthetic-app-secret'
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [] }), { status: 200 }));
    await expect(sendWhatsAppText(config, '919876543210', 'No send', fetchMock as unknown as typeof fetch))
      .rejects.toThrow('WHATSAPP_PHONE_ID_RESOLUTION_FAILED');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
