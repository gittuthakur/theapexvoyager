import { internalJson } from '@/lib/leadsAccess';
import type { SResult } from '@/services/supplier/supplier.service';

export const SUPPLIER_MAX_BODY = 100_000;
/** Maps a service result to the standard no-store/noindex internal JSON response. */
export const respond = <T>(r: SResult<T>, key: string) => (r.ok ? internalJson({ [key]: r.value }) : internalJson({ error: r.error, details: r.details }, r.status));
export const onlyKeys = (body: Record<string, unknown>, keys: string[]) => Object.keys(body).every(k => keys.includes(k));
export const bad = () => internalJson({ error: 'Invalid request' }, 400);
export const unavailable = (what: string) => internalJson({ error: `Unable to ${what}` }, 503);
export const params = (url: string) => new URL(url).searchParams;
