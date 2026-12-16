export interface WhatsAppReferral {
  sourceId?: string;
  sourceType?: 'ad' | 'post';
  sourceUrl?: string;
  headline?: string;
  body?: string;
  mediaType?: 'image' | 'video';
  ctwaClid?: string;
}

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, max) : undefined;
}

function safeMetaUrl(value: unknown): string | undefined {
  const raw = cleanText(value, 500);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    const hostname = url.hostname.toLowerCase();
    const allowed = hostname === 'fb.me' || hostname === 'facebook.com' || hostname.endsWith('.facebook.com')
      || hostname === 'instagram.com' || hostname.endsWith('.instagram.com');
    if (url.protocol !== 'https:' || !allowed || url.username || url.password) return undefined;
    return url.toString().slice(0, 500);
  } catch {
    return undefined;
  }
}

function safeMetaId(value: unknown): string | undefined {
  const text = cleanText(value, 64);
  return text && /^\d{1,32}$/.test(text) ? text : undefined;
}

/**
 * Sanitise Meta's inbound WhatsApp referral object.
 * Media URLs are intentionally discarded; they are temporary tracking URLs and not needed
 * for attribution. ctwa_clid is retained for a future consented, verified conversion event.
 */
export function sanitizeWhatsAppReferral(raw: unknown): WhatsAppReferral | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  const sourceId = safeMetaId(value.source_id);
  const sourceType = value.source_type === 'ad' || value.source_type === 'post' ? value.source_type : undefined;
  const sourceUrl = safeMetaUrl(value.source_url);
  const headline = cleanText(value.headline, 200);
  const body = cleanText(value.body, 500);
  const mediaType = value.media_type === 'image' || value.media_type === 'video' ? value.media_type : undefined;
  const rawClickId = cleanText(value.ctwa_clid, 512);
  const ctwaClid = rawClickId && /^[A-Za-z0-9_-]{8,512}$/.test(rawClickId) ? rawClickId : undefined;
  const result: WhatsAppReferral = {
    ...(sourceId ? { sourceId } : {}),
    ...(sourceType ? { sourceType } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(headline ? { headline } : {}),
    ...(body ? { body } : {}),
    ...(mediaType ? { mediaType } : {}),
    ...(ctwaClid ? { ctwaClid } : {})
  };
  return Object.keys(result).length ? result : undefined;
}

export function sanitizeStoredWhatsAppReferral(raw: unknown): WhatsAppReferral | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  return sanitizeWhatsAppReferral({
    source_id: value.sourceId,
    source_type: value.sourceType,
    source_url: value.sourceUrl,
    headline: value.headline,
    body: value.body,
    media_type: value.mediaType,
    ctwa_clid: value.ctwaClid
  });
}
