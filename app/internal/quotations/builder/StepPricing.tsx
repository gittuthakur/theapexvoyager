'use client';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { calculateQuotePricing } from '@/lib/quotation/pricing';
import { inr, newId } from '../quotationClient';
import { Area, Card, Check, Grid, LinesArea, Num, Pick, RemoveButton, Text } from './forms';
import type { StepProps } from './types';

const Row = ({ label, value, strong, negative }: { label: string; value: string; strong?: boolean; negative?: boolean }) => <div className={`flex min-w-0 items-baseline justify-between gap-3 py-1 text-sm ${strong ? 'border-t border-slate-300 pt-2 font-semibold' : ''}`}><dt className="min-w-0 text-slate-700">{label}</dt><dd className={`shrink-0 tabular-nums ${negative ? 'text-rose-700' : ''}`}>{value}</dd></div>;

export function StepPricing({ data, update }: StepProps) {
  const cfg = data.pricingConfig;
  const set = (p: Partial<typeof cfg>) => update(d => ({ ...d, pricingConfig: { ...d.pricingConfig, ...p } }));
  const calc = calculateQuotePricing({ hotels: data.hotels, transport: data.transport, services: data.services, otherExpenses: data.otherExpenses, additionalCharges: data.additionalCharges, config: cfg, adults: data.trip.adults, children: data.trip.children });
  const content = data.customerContent;
  const setContent = (p: Partial<typeof content>) => update(d => ({ ...d, customerContent: { ...d.customerContent, ...p } }));
  return <div className="space-y-4">
    <Card title="Margin and selling price" subtitle="Margin, discount and tax are applied here. The server recalculates everything on save — this panel is a live estimate.">
      <Grid cols={3}>
        <Pick id="p-mode" label="Pricing mode" value={cfg.mode} onChange={v => set({ mode: v })} options={[['margin', 'Cost + margin'], ['line_prices', 'Per-line customer prices']]} />
        {cfg.mode === 'margin' ? <>
          <Pick id="p-mtype" label="Margin type" value={cfg.marginType} onChange={v => set({ marginType: v })} options={[['percentage', 'Percentage of supplier cost'], ['fixed', 'Fixed amount (₹)']]} />
          <Num id="p-mval" label={cfg.marginType === 'percentage' ? 'Margin (%)' : 'Margin (₹)'} value={cfg.marginValue} onChange={v => set({ marginValue: v ?? 0 })} />
        </> : <p className="self-end text-xs text-slate-600">Enter each line’s customer selling price in the stays, transport and services steps.</p>}
        <Pick id="p-disc" label="Discount" value={cfg.discountType} onChange={v => set({ discountType: v })} options={[['none', 'No discount'], ['percentage', 'Percentage'], ['fixed', 'Fixed amount (₹)']]} />
        {cfg.discountType !== 'none' ? <Num id="p-dval" label={cfg.discountType === 'percentage' ? 'Discount (%)' : 'Discount (₹)'} value={cfg.discountValue} onChange={v => set({ discountValue: v ?? 0 })} /> : null}
        <Pick id="p-tax" label="Tax" value={cfg.taxMode} onChange={v => set({ taxMode: v, taxRules: v !== 'none' && !cfg.taxRules.length ? [{ name: '', ratePercent: 0 }] : cfg.taxRules })} options={[['none', 'No tax applied'], ['excluded', 'Tax excluded (added on top)'], ['included', 'Tax included in price']]} />
        <Pick id="p-round" label="Rounding" value={cfg.rounding.mode} onChange={v => set({ rounding: { ...cfg.rounding, mode: v } })} options={[['none', 'None'], ['nearest', 'Nearest'], ['up', 'Round up']]} />
        {cfg.rounding.mode !== 'none' ? <Pick id="p-step" label="Rounding step" value={String(cfg.rounding.step) as '1' | '10' | '100'} onChange={v => set({ rounding: { ...cfg.rounding, step: Number(v) as 1 | 10 | 100 } })} options={[['1', '₹1'], ['10', '₹10'], ['100', '₹100']]} /> : null}
        <Pick id="p-disp" label="Headline price shown to customer" value={cfg.priceDisplay} onChange={v => set({ priceDisplay: v })} options={[['group', 'Group total'], ['per_person', 'Per person']]} />
      </Grid>
      {cfg.taxMode !== 'none' ? <div className="mt-4 space-y-2"><p className="text-sm font-medium text-slate-700">Tax rules <span className="font-normal text-slate-500">(no rate is assumed — enter the ones that apply)</span></p>
        {cfg.taxRules.map((r, i) => <div key={i} className="grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end"><Text id={`tx-n-${i}`} label="Tax name" value={r.name} maxLength={40} onChange={v => set({ taxRules: cfg.taxRules.map((x, j) => (j === i ? { ...x, name: v } : x)) })} /><Num id={`tx-r-${i}`} label="Rate (%)" value={r.ratePercent} onChange={v => set({ taxRules: cfg.taxRules.map((x, j) => (j === i ? { ...x, ratePercent: v ?? 0 } : x)) })} /><RemoveButton label={`Remove tax rule ${i + 1}`} onClick={() => set({ taxRules: cfg.taxRules.filter((_, j) => j !== i) })} /></div>)}
        <Button type="button" size="sm" variant="secondary" className="min-h-11" disabled={cfg.taxRules.length >= 5} onClick={() => set({ taxRules: [...cfg.taxRules, { name: '', ratePercent: 0 }] })}><Plus size={16} aria-hidden="true" />Add tax rule</Button></div> : null}
    </Card>
    <Card title="Approved additional charges" subtitle="Charges added to the customer total on top of supplier cost and margin (e.g. a service fee you have approved).">
      {data.additionalCharges.map((c, i) => <div key={c.id} className="mb-3 grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end"><Text id={`ac-l-${i}`} label="Description" value={c.label} maxLength={200} onChange={v => update(d => ({ ...d, additionalCharges: d.additionalCharges.map((x, j) => (j === i ? { ...x, label: v } : x)) }))} /><Num id={`ac-a-${i}`} label="Amount (₹)" value={c.amount} onChange={v => update(d => ({ ...d, additionalCharges: d.additionalCharges.map((x, j) => (j === i ? { ...x, amount: v ?? 0 } : x)) }))} /><RemoveButton label={`Remove charge ${i + 1}`} onClick={() => update(d => ({ ...d, additionalCharges: d.additionalCharges.filter((_, j) => j !== i) }))} /></div>)}
      <Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => update(d => ({ ...d, additionalCharges: [...d.additionalCharges, { id: newId(), label: '', amount: 0 }] }))}><Plus size={16} aria-hidden="true" />Add charge</Button>
    </Card>
    <div className="grid gap-4 lg:grid-cols-2">
      <Card tone="internal" title="Internal costing — never shown to the customer">
        {calc.ok ? <dl>
          <Row label="Hotel cost" value={inr(calc.value.hotelCost)} /><Row label="Transport cost" value={inr(calc.value.transportCost)} /><Row label="Additional service cost" value={inr(calc.value.serviceCost)} /><Row label="Other supplier expenses" value={inr(calc.value.otherExpenseCost)} />
          <Row strong label="Total supplier cost" value={inr(calc.value.totalSupplierCost)} />
          <Row label="Apex margin" value={inr(calc.value.margin)} negative={calc.value.margin < 0} />
          <Row label="Gross profit" value={inr(calc.value.grossProfit)} negative={calc.value.grossProfit < 0} /><Row label="Gross margin" value={`${calc.value.grossMarginPercent}%`} negative={calc.value.grossMarginPercent < 0} />
          {calc.value.warnings.includes('SELLING_BELOW_COST') ? <p role="alert" className="mt-2 rounded bg-rose-100 p-2 text-sm text-rose-800">Selling below supplier cost — this quotation cannot be marked ready.</p> : null}
          {calc.value.warnings.includes('NO_SUPPLIER_COST') ? <p className="mt-2 rounded bg-amber-100 p-2 text-sm text-amber-900">No supplier cost has been entered yet.</p> : null}
        </dl> : <ul role="alert" className="list-disc space-y-1 pl-5 text-sm text-rose-800">{calc.errors.map(e => <li key={e}>{e}</li>)}</ul>}
      </Card>
      <Card title="Customer selling price breakdown">
        {calc.ok ? <dl>
          <Row label="Supplier cost + margin + charges" value={inr(calc.value.subtotal)} />
          {calc.value.discount > 0 ? <Row label="Discount" value={`− ${inr(calc.value.discount)}`} /> : null}
          {calc.value.taxMode === 'excluded' ? calc.value.taxBreakdown.map(t => <Row key={t.name} label={`${t.name} (${t.ratePercent}%) — excluded, added`} value={inr(t.amount)} />) : null}
          {calc.value.taxMode === 'included' ? <Row label={`Tax included in price (${calc.value.taxBreakdown.map(t => `${t.name} ${t.ratePercent}%`).join(', ')})`} value={inr(calc.value.taxAmount)} /> : null}
          {calc.value.roundingAdjustment !== 0 ? <Row label="Rounding adjustment" value={inr(calc.value.roundingAdjustment)} /> : null}
          <Row strong label="Customer quotation total (group)" value={inr(calc.value.customerTotal)} />
          <Row label={`Per person (${calc.value.travellers} travellers)${calc.value.perPersonIsIndicative ? ' — indicative' : ''}`} value={inr(calc.value.perPersonPrice)} />
        </dl> : <p className="text-sm text-slate-600">Fix the costing errors to see the selling price.</p>}
      </Card>
    </div>
    <Card title="Customer-facing terms" subtitle="Write only terms the business has approved. Nothing here is pre-filled.">
      <Grid>
        <LinesArea id="cc-inc" label="Inclusions (one per line)" value={content.inclusions} onChange={v => setContent({ inclusions: v })} />
        <LinesArea id="cc-exc" label="Exclusions (one per line)" value={content.exclusions} onChange={v => setContent({ exclusions: v })} />
        <Area id="cc-pay" label="Payment terms" value={content.paymentTerms} maxLength={2000} onChange={v => setContent({ paymentTerms: v })} />
        <LinesArea id="cc-notes" label="Important notes (one per line)" value={content.importantNotes} max={20} onChange={v => setContent({ importantNotes: v })} />
        <Text id="cc-valid" label="Quotation valid until *" type="date" value={content.validUntil} onChange={v => setContent({ validUntil: v })} />
        <div className="space-y-2"><Check id="cc-cx-ok" label="Include an approved cancellation policy" checked={content.cancellationPolicy.approved} onChange={v => setContent({ cancellationPolicy: { ...content.cancellationPolicy, approved: v } })} />
          {content.cancellationPolicy.approved ? <Area id="cc-cx" label="Cancellation policy text" rows={4} maxLength={3000} value={content.cancellationPolicy.text} onChange={v => setContent({ cancellationPolicy: { ...content.cancellationPolicy, text: v } })} /> : <p className="text-xs text-slate-600">Left out of the customer PDF unless approved.</p>}</div>
      </Grid>
    </Card>
  </div>;
}
