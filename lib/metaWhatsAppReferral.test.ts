import { describe, expect, it } from 'vitest';
import { sanitizeWhatsAppReferral, sanitizeStoredWhatsAppReferral } from './metaWhatsAppReferral';

describe('Meta Click-to-WhatsApp referral sanitization', () => {
  it('retains the ad id, click id and safe campaign text for CRM attribution', () => {
    const result = sanitizeWhatsAppReferral({
      source_id: '120226305854810726',
      source_type: 'ad',
      source_url: 'https://fb.me/3cr4Wqqkv',
      headline: 'Explore Spiti',
      body: 'Plan your Himalayan road trip',
      media_type: 'image',
      image_url: 'https://scontent.xx.fbcdn.net/temporary.jpg',
      ctwa_clid: 'Aff-n8ZTODiE79d22KtAwQKj9e_mIEOOj27vDVwFjN80dp4_0NiNhEgpGo0AHemvuSoifXaytfTzcchptiErTKCqTrJ5nW1h7IHYeYymGb5K5J5iTROpBhWAGaIAeUzHL50'
    });
    expect(result).toMatchObject({
      sourceId: '120226305854810726',
      sourceType: 'ad',
      sourceUrl: 'https://fb.me/3cr4Wqqkv',
      headline: 'Explore Spiti',
      body: 'Plan your Himalayan road trip',
      mediaType: 'image'
    });
    expect(result?.ctwaClid).toMatch(/^Aff-/);
    expect(result).not.toHaveProperty('imageUrl');
  });

  it('rejects non-Meta URLs, control characters and malformed ids', () => {
    const result = sanitizeWhatsAppReferral({
      source_id: '123abc',
      source_type: 'unknown',
      source_url: 'https://attacker.example/ad',
      headline: 'Safe\u0000 headline',
      body: 'Message',
      ctwa_clid: 'not a click id'
    });
    expect(result).toEqual({ headline: 'Safe headline', body: 'Message' });
  });

  it('supports a referral from a post and serializes only allow-listed fields', () => {
    const stored = sanitizeStoredWhatsAppReferral({
      sourceId: '99887766',
      sourceType: 'post',
      sourceUrl: 'https://www.instagram.com/p/abc123/',
      headline: 'Post headline',
      body: 'Post copy',
      mediaType: 'video',
      ctwaClid: 'Click_Id_123456789'
    });
    expect(stored).toMatchObject({ sourceType: 'post', mediaType: 'video', ctwaClid: 'Click_Id_123456789' });
  });

  it('returns undefined for empty or malformed values', () => {
    expect(sanitizeWhatsAppReferral(null)).toBeUndefined();
    expect(sanitizeWhatsAppReferral({ random: 'ignored' })).toBeUndefined();
  });
});
