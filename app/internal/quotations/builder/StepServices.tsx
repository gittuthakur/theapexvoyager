'use client';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { serviceLineCostPaise } from '@/lib/quotation/pricing';
import { SERVICE_CATEGORIES, type ServiceLine } from '@/lib/quotation/types';
import { blankService, inr, newId } from '../quotationClient';
import { Card, Check, Grid, Num, Pick, RemoveButton, Text } from './forms';
import type { StepProps } from './types';

const LABEL: Record<ServiceLine['category'], string> = { meals: 'Meals', permits: 'Permits', transfers: 'Transfers', sightseeing: 'Sightseeing', other: 'Other approved service' };

export function StepServices({ data, update }: StepProps) {
  const lineMode = data.pricingConfig.mode === 'line_prices';
  const set = (i: number, p: Partial<ServiceLine>) => update(d => ({ ...d, services: d.services.map((s, j) => (j === i ? { ...s, ...p } : s)) }));
  return <div className="space-y-4">
    <Card title="Additional services" subtitle="Only add services the business can actually arrange. Local guides and adventure-activity providers are not currently offered and are rejected."
      action={<Button type="button" size="sm" className="min-h-11" onClick={() => update(d => ({ ...d, services: [...d.services, blankService()] }))}><Plus size={16} aria-hidden="true" />Add service</Button>}>
      {data.services.length === 0 ? <p className="text-sm text-slate-600">No additional services.</p> : null}
    </Card>
    {data.services.map((s, i) => <Card key={s.id} title={s.label || `Service ${i + 1}`} action={<RemoveButton label={`Remove service ${i + 1}`} onClick={() => update(d => ({ ...d, services: d.services.filter((_, j) => j !== i) }))} />}>
      <Grid cols={3}>
        <Pick id={`s-cat-${i}`} label="Category" value={s.category} onChange={v => set(i, { category: v, approved: v === 'other' ? false : true })} options={SERVICE_CATEGORIES.map(c => [c, LABEL[c]] as const)} />
        <Text id={`s-label-${i}`} label="Description *" value={s.label} maxLength={200} onChange={v => set(i, { label: v })} />
        <Num id={`s-qty-${i}`} label="Quantity" value={s.quantity} onChange={v => set(i, { quantity: v ?? 0 })} />
        <Num id={`s-cost-${i}`} label="Supplier cost per unit (₹) — internal" value={s.unitCost} onChange={v => set(i, { unitCost: v ?? 0 })} />
        {lineMode ? <Num id={`s-cp-${i}`} label="Customer selling price, whole line (₹)" nullable value={s.customerPrice} onChange={v => set(i, { customerPrice: v })} /> : null}
        {s.category === 'other' ? <Check id={`s-ok-${i}`} label="I confirm the business can arrange this service" checked={s.approved} onChange={v => set(i, { approved: v })} /> : null}
        <Check id={`s-vis-${i}`} label="List as an inclusion on the customer quotation" checked={s.customerVisible} onChange={v => set(i, { customerVisible: v })} />
      </Grid>
      <p className="mt-3 text-sm text-slate-700">Line supplier cost: <strong>{inr(serviceLineCostPaise(s) / 100)}</strong></p>
    </Card>)}
    <Card title="Other supplier expenses" subtitle="Internal costs that are not a hotel, vehicle or service line." action={<Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => update(d => ({ ...d, otherExpenses: [...d.otherExpenses, { id: newId(), label: '', cost: 0 }] }))}><Plus size={16} aria-hidden="true" />Add expense</Button>}>
      {data.otherExpenses.map((e, i) => <div key={e.id} className="mb-3 grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
        <Text id={`e-label-${i}`} label="Description" value={e.label} maxLength={200} onChange={v => update(d => ({ ...d, otherExpenses: d.otherExpenses.map((x, j) => (j === i ? { ...x, label: v } : x)) }))} />
        <Num id={`e-cost-${i}`} label="Cost (₹) — internal" value={e.cost} onChange={v => update(d => ({ ...d, otherExpenses: d.otherExpenses.map((x, j) => (j === i ? { ...x, cost: v ?? 0 } : x)) }))} />
        <RemoveButton label={`Remove expense ${i + 1}`} onClick={() => update(d => ({ ...d, otherExpenses: d.otherExpenses.filter((_, j) => j !== i) }))} />
      </div>)}
      {data.otherExpenses.length === 0 ? <p className="text-sm text-slate-600">None.</p> : null}
    </Card>
  </div>;
}
