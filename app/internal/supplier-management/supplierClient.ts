export { api, errorText, inr } from '../quotations/quotationClient';
import { AVAILABILITY_LABEL, SUPPLIER_TYPE_LABEL, type AvailabilityState, type SupplierType } from '@/lib/supplier/types';

export const typeLabel = (t: string) => SUPPLIER_TYPE_LABEL[t as SupplierType] ?? t;
export const availLabel = (s: string) => AVAILABILITY_LABEL[s as AvailabilityState] ?? s;
export const STATUS_TONE: Record<string, 'green' | 'slate' | 'amber' | 'blue' | 'rose'> = { active: 'green', inactive: 'amber', archived: 'slate' };
export const AVAIL_TONE: Record<string, 'green' | 'slate' | 'amber' | 'blue' | 'rose'> = { not_checked: 'slate', inquiry_sent: 'blue', available: 'green', unavailable: 'rose', temporarily_held: 'amber', confirmed: 'green' };
export const dt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const lines = (v: string) => v.split('\n').map(x => x.trim()).filter(Boolean);
