import type { QuotationData } from '@/lib/quotation/types';
export interface StepProps { data: QuotationData; update: (fn: (d: QuotationData) => QuotationData) => void }
