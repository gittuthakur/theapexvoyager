import type { CustomerQuotationView } from '@/lib/quotation/customerView';

const date = (iso: string) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const money = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const H = ({ children }: { children: string }) => <h4 className="mb-2 mt-6 border-b border-apex-100 pb-1 text-xs font-bold uppercase tracking-wide text-apex-600">{children}</h4>;

/** Renders ONLY the customer-safe view DTO — it has no access to internal costing. */
export function CustomerPreview({ view }: { view: CustomerQuotationView }) {
  return <article className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-sm text-slate-800 shadow-sm" aria-label="Customer quotation preview">
    <header className="bg-apex-500 px-5 py-4 text-white"><p className="text-lg font-bold">{view.agency.name}</p><p className="text-xs text-apex-100">{view.agency.tagline}</p></header>
    <div className="p-4 sm:p-6">
      <h3 className="break-words text-xl font-bold">Prepared for {view.customer.name}</h3>
      <p className="mt-1 break-words font-medium text-apex-600">{view.trip.route}</p>
      <dl className="mt-4 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {[['Quotation reference', view.reference], ['Date of issue', date(view.issueDate)], ['Valid until', date(view.validUntil)], ['Trip type', view.trip.tripTypeLabel], ['Travel dates', `${date(view.trip.startDate)} to ${date(view.trip.endDate)}`], ['Duration', `${view.trip.nights} nights / ${view.trip.days} days`],
          ['Travellers', `${view.trip.adults} adult(s)${view.trip.children ? `, ${view.trip.children} child(ren)` : ''} · ${view.trip.rooms} room(s)`], ...(view.trip.travelStyle ? [['Travel style', view.trip.travelStyle]] : [])].map(([k, v]) => <div key={k} className="flex min-w-0 gap-2"><dt className="w-32 shrink-0 font-semibold text-slate-500">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}
      </dl>
      {view.itinerary.length ? <><H>Day-wise itinerary</H><ol className="space-y-4">{view.itinerary.map(d => <li key={d.dayNumber} className="min-w-0"><p className="font-semibold text-apex-600">Day {d.dayNumber} · {date(d.date)}{d.destination ? ` · ${d.destination}` : ''}</p>
        {d.route || d.distance ? <p className="break-words text-slate-500">{[d.route, d.distance].filter(Boolean).join(' · ')}</p> : null}{d.description ? <p className="mt-1 whitespace-pre-wrap break-words">{d.description}</p> : null}
        {d.activities.length ? <ul className="mt-1 list-disc pl-5">{d.activities.map(a => <li key={a} className="break-words">{a}</li>)}</ul> : null}
        {[d.stay && `Stay: ${d.stay}`, d.meals && `Meals: ${d.meals}`, d.transport && `Transport: ${d.transport}`].filter(Boolean).map(m => <p key={String(m)} className="break-words text-slate-500">{m}</p>)}</li>)}</ol></> : null}
      {view.stays.length ? <><H>Accommodation</H><ul className="space-y-2">{view.stays.map((s, i) => <li key={i} className="min-w-0"><p className="break-words font-semibold">{s.property}{s.destination ? ` — ${s.destination}` : ''}</p><p className="text-slate-500">{[s.roomCategory, `${s.rooms} room(s)`, `${s.nights} night(s)`, `Meals: ${s.meals}`].filter(Boolean).join(' · ')}</p><p className="text-xs text-amber-700">{s.availabilityNote}</p></li>)}</ul></> : null}
      {view.transport.length ? <><H>Transport</H><ul className="list-disc pl-5">{view.transport.map((t, i) => <li key={i} className="break-words">{t.count} × {t.vehicle} for {t.days} day(s){t.route ? ` — ${t.route}` : ''}<p className="text-xs text-amber-700">{t.availabilityNote}</p></li>)}</ul></> : null}
      {view.services.length ? <><H>Additional services</H><ul className="list-disc pl-5">{view.services.map(s => <li key={s} className="break-words">{s}</li>)}</ul></> : null}
      {view.inclusions.length ? <><H>Inclusions</H><ul className="list-disc pl-5">{view.inclusions.map(s => <li key={s} className="break-words">{s}</li>)}</ul></> : null}
      {view.exclusions.length ? <><H>Exclusions</H><ul className="list-disc pl-5">{view.exclusions.map(s => <li key={s} className="break-words">{s}</li>)}</ul></> : null}
      <H>Package price</H>
      <dl className="rounded-lg bg-apex-50 p-3">{view.price.lines.map(l => <div key={l.label} className="flex justify-between gap-3 py-0.5"><dt>{l.label}</dt><dd className="tabular-nums">{money(l.amount)}</dd></div>)}
        <div className="flex justify-between gap-3 py-1 text-base font-bold text-apex-700"><dt>{view.price.headlineLabel}</dt><dd className="tabular-nums">{money(view.price.headlineAmount)}</dd></div>
        <div className="flex justify-between gap-3 py-0.5"><dt>{view.price.headlineLabel.startsWith('Price per person') ? `Group total (${view.price.travellers} travellers)` : `Per person${view.price.perPersonIsIndicative ? ' (indicative)' : ''}`}</dt><dd className="tabular-nums">{money(view.price.headlineLabel.startsWith('Price per person') ? view.price.groupTotal : view.price.perPerson)}</dd></div></dl>
      <p className="mt-1 text-xs text-slate-500">{view.price.taxNote}</p>
      {view.paymentTerms ? <><H>Payment terms</H><p className="whitespace-pre-wrap break-words">{view.paymentTerms}</p></> : null}
      {view.cancellationPolicy ? <><H>Cancellation policy</H><p className="whitespace-pre-wrap break-words">{view.cancellationPolicy}</p></> : null}
      {view.importantNotes.length ? <><H>Important notes</H><ul className="list-disc pl-5">{view.importantNotes.map(s => <li key={s} className="break-words">{s}</li>)}</ul></> : null}
      <H>Availability and validity</H><p>{view.disclaimer}</p>
      <p className="mt-4 break-words border-t border-slate-200 pt-3 text-xs text-slate-500">{view.agency.name} · {view.agency.phone} · {view.agency.email}</p>
    </div>
  </article>;
}
