import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { extractWhatsAppMessages, readBoundedRawBody, verifyWhatsAppSignature } from '@/lib/whatsappCloud/security';

const SECRET = 'test-meta-app-secret';
const signed = (body: string) => 'sha256=' + createHmac('sha256', SECRET).update(body).digest('hex');

describe('WhatsApp webhook security', () => {
  it('accepts only the exact raw body signature', () => {
    const raw = '{"object":"whatsapp_business_account","entry":[]}';
    expect(verifyWhatsAppSignature(raw, signed(raw), SECRET)).toBe(true);
    expect(verifyWhatsAppSignature(raw + ' ', signed(raw), SECRET)).toBe(false);
    expect(verifyWhatsAppSignature(raw, null, SECRET)).toBe(false);
    expect(verifyWhatsAppSignature(raw, 'sha256=invalid', SECRET)).toBe(false);
  });

  it('reads a body only while it stays within the byte limit', async () => {
    const ok = await readBoundedRawBody(new Request('https://example.test', { method: 'POST', body: '{"ok":true}' }), 32);
    const tooLarge = await readBoundedRawBody(new Request('https://example.test', { method: 'POST', body: 'x'.repeat(40) }), 32);
    expect(ok && new TextDecoder().decode(ok)).toBe('{"ok":true}');
    expect(tooLarge).toBeNull();
  });

  it('extracts inbound text and interactive replies but ignores status callbacks', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: '123456789012345' },
            contacts: [{ wa_id: '919876543210', profile: { name: 'Apex Customer' } }],
            messages: [
              { id: 'wamid.text', from: '919876543210', timestamp: '1797370000', type: 'text', text: { body: '  Need Spiti trip  ' }, referral: { source_id: '120226305854810726', source_type: 'ad', source_url: 'https://fb.me/3cr4Wqqkv', headline: 'Spiti Summer', body: 'Plan a Himalayan trip', media_type: 'image', image_url: 'https://scontent.fbcdn.net/temp.jpg', ctwa_clid: 'Click_Id_123456789' } },
              { id: 'wamid.button', from: '919876543210', type: 'interactive', interactive: { button_reply: { id: '1', title: 'Option 1' } } }
            ],
            statuses: [{ id: 'wamid.sent', status: 'delivered' }]
          }
        }]
      }]
    };
    expect(extractWhatsAppMessages(payload)).toEqual([
      { id: 'wamid.text', from: '919876543210', timestamp: '1797370000', type: 'text', text: 'Need Spiti trip', profileName: 'Apex Customer', phoneNumberId: '123456789012345', referral: { sourceId: '120226305854810726', sourceType: 'ad', sourceUrl: 'https://fb.me/3cr4Wqqkv', headline: 'Spiti Summer', body: 'Plan a Himalayan trip', mediaType: 'image', ctwaClid: 'Click_Id_123456789' } },
      { id: 'wamid.button', from: '919876543210', timestamp: undefined, type: 'interactive', text: 'Option 1', profileName: 'Apex Customer', phoneNumberId: '123456789012345' }
    ]);
  });

  it('does not parse non-WhatsApp objects or malformed envelopes', () => {
    expect(extractWhatsAppMessages({ object: 'page', entry: [] })).toEqual([]);
    expect(extractWhatsAppMessages(null)).toEqual([]);
    expect(extractWhatsAppMessages({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'statuses', value: {} }] }] })).toEqual([]);
  });
});
