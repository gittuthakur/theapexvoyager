'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SUPPLIER_TYPES } from '@/lib/supplier/types';
import { Area, Card, Grid, Pick, RemoveButton, Text } from '../quotations/builder/forms';
import { api, errorText, lines, typeLabel } from './supplierClient';

export interface SupplierDraft {
  businessName: string; type: string; contactPerson: string; phone: string; email: string; address: string; operatingLocations: string; serviceAreas: string; gstNumber: string; gstLegalName: string; documents: Array<{ label: string; reference: string }>; internalNotes: string;
  properties: Array<{ id: string; name: string; destination: string; location: string; catalogueSlug: string; roomCategories: Array<{ name: string; maxOccupancy: number }> }>;
}
export const blankSupplier = (): SupplierDraft => ({ businessName: '', type: 'hotel', contactPerson: '', phone: '', email: '', address: '', operatingLocations: '', serviceAreas: '', gstNumber: '', gstLegalName: '', documents: [], internalNotes: '', properties: [] });
export const fromApi = (s: any): SupplierDraft => ({ businessName: s.businessName, type: s.type, contactPerson: s.contactPerson, phone: s.phone, email: s.email, address: s.address, operatingLocations: (s.operatingLocations ?? []).join('\n'), serviceAreas: (s.serviceAreas ?? []).join('\n'), gstNumber: s.gst?.number ?? '', gstLegalName: s.gst?.legalName ?? '', documents: s.documents ?? [], internalNotes: s.internalNotes, properties: s.properties ?? [] });
export const toApi = (d: SupplierDraft) => ({ businessName: d.businessName, type: d.type, contactPerson: d.contactPerson, phone: d.phone, email: d.email, address: d.address, operatingLocations: lines(d.operatingLocations), serviceAreas: lines(d.serviceAreas), gst: d.gstNumber.trim() ? { number: d.gstNumber.trim(), legalName: d.gstLegalName } : null, documents: d.documents, internalNotes: d.internalNotes, properties: d.properties });

/** Profile editor used for both creating and editing. Nothing is pre-filled with invented data. */
export function SupplierFields({ d, set, lockType }: { d: SupplierDraft; set: (p: Partial<SupplierDraft>) => void; lockType?: boolean }) {
  const setProp = (i: number, p: Partial<SupplierDraft['properties'][number]>) => set({ properties: d.properties.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  return <div className="space-y-4">
    <Card title="Business" subtitle="Record only what you have been given. Leave anything unknown blank.">
      <Grid>
        <Text id="s-name" label="Business name *" value={d.businessName} maxLength={200} onChange={v => set({ businessName: v })} />
        <div><Pick id="s-type" label="Supplier type *" value={d.type as 'hotel'} onChange={v => set({ type: v, ...(v !== 'hotel' ? { properties: [] } : {}) })} options={SUPPLIER_TYPES.map(t => [t, typeLabel(t)] as const)} />{lockType ? <p className="mt-1 text-xs text-slate-500">Type cannot be changed after creation.</p> : null}</div>
        <Text id="s-contact" label="Contact person" value={d.contactPerson} maxLength={120} onChange={v => set({ contactPerson: v })} />
        <Text id="s-phone" label="Phone" type="tel" value={d.phone} maxLength={30} onChange={v => set({ phone: v })} />
        <Text id="s-email" label="Email" type="email" value={d.email} maxLength={200} onChange={v => set({ email: v })} />
        <Text id="s-gst" label="GSTIN (if provided)" value={d.gstNumber} maxLength={15} onChange={v => set({ gstNumber: v.toUpperCase() })} />
        <Text id="s-gstname" label="GST legal name" value={d.gstLegalName} maxLength={200} onChange={v => set({ gstLegalName: v })} />
      </Grid>
      <div className="mt-3"><Area id="s-address" label="Address" rows={2} value={d.address} maxLength={500} onChange={v => set({ address: v })} /></div>
    </Card>
    <Card title="Where they operate"><Grid><Area id="s-ops" label="Operating locations (one per line)" rows={3} value={d.operatingLocations} onChange={v => set({ operatingLocations: v })} /><Area id="s-areas" label="Service areas (one per line)" rows={3} value={d.serviceAreas} onChange={v => set({ serviceAreas: v })} /></Grid></Card>
    <Card title="Agreements and documents" subtitle="References only (file name, folder, agreement number). Do not paste document contents."
      action={<Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => set({ documents: [...d.documents, { label: '', reference: '' }] })}><Plus size={16} aria-hidden="true" />Add</Button>}>
      {d.documents.length === 0 ? <p className="text-sm text-slate-600">None recorded.</p> : null}
      {d.documents.map((doc, i) => <div key={i} className="mb-3 grid min-w-0 gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end"><Text id={`s-doc-l-${i}`} label="Label" value={doc.label} maxLength={100} onChange={v => set({ documents: d.documents.map((x, j) => (j === i ? { ...x, label: v } : x)) })} /><Text id={`s-doc-r-${i}`} label="Reference" value={doc.reference} maxLength={300} onChange={v => set({ documents: d.documents.map((x, j) => (j === i ? { ...x, reference: v } : x)) })} /><RemoveButton label={`Remove document ${i + 1}`} onClick={() => set({ documents: d.documents.filter((_, j) => j !== i) })} /></div>)}
    </Card>
    {d.type === 'hotel' ? <Card title="Properties and room categories" subtitle="Verified supplier properties. These are separate from the public stays catalogue."
      action={<Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => set({ properties: [...d.properties, { id: crypto.randomUUID().slice(0, 12), name: '', destination: '', location: '', catalogueSlug: '', roomCategories: [] }] })}><Plus size={16} aria-hidden="true" />Add property</Button>}>
      {d.properties.length === 0 ? <p className="text-sm text-slate-600">No properties yet. Add one before creating hotel rates.</p> : null}
      {d.properties.map((p, i) => <div key={p.id} className="mb-4 rounded-lg border border-slate-200 p-3">
        <Grid cols={3}><Text id={`p-name-${i}`} label="Property name *" value={p.name} maxLength={200} onChange={v => setProp(i, { name: v })} /><Text id={`p-dest-${i}`} label="Destination *" value={p.destination} maxLength={120} onChange={v => setProp(i, { destination: v })} /><Text id={`p-loc-${i}`} label="Location / area" value={p.location} maxLength={200} onChange={v => setProp(i, { location: v })} /><Text id={`p-slug-${i}`} label="Catalogue slug (optional reference)" value={p.catalogueSlug} maxLength={120} onChange={v => setProp(i, { catalogueSlug: v })} /></Grid>
        <p className="mt-3 text-sm font-semibold">Room categories</p>
        {p.roomCategories.map((r, j) => <div key={j} className="mt-2 grid min-w-0 gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end"><Text id={`p-${i}-rn-${j}`} label="Room category" value={r.name} maxLength={100} onChange={v => setProp(i, { roomCategories: p.roomCategories.map((x, k) => (k === j ? { ...x, name: v } : x)) })} />
          <Text id={`p-${i}-ro-${j}`} label="Max occupancy" type="number" value={String(r.maxOccupancy)} onChange={v => setProp(i, { roomCategories: p.roomCategories.map((x, k) => (k === j ? { ...x, maxOccupancy: Math.max(1, Number(v) || 1) } : x)) })} /><RemoveButton label={`Remove room ${j + 1}`} onClick={() => setProp(i, { roomCategories: p.roomCategories.filter((_, k) => k !== j) })} /></div>)}
        <div className="mt-3 flex flex-wrap gap-2"><Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => setProp(i, { roomCategories: [...p.roomCategories, { name: '', maxOccupancy: 2 }] })}><Plus size={16} aria-hidden="true" />Add room category</Button><RemoveButton label={`Remove property ${i + 1}`} onClick={() => set({ properties: d.properties.filter((_, j) => j !== i) })} /></div>
      </div>)}
    </Card> : null}
    <Card title="Internal notes" tone="internal"><Area id="s-notes" label="Notes (never shown to customers)" rows={4} value={d.internalNotes} maxLength={4000} onChange={v => set({ internalNotes: v })} /></Card>
  </div>;
}

export default function SupplierForm() {
  const router = useRouter(); const [d, setD] = useState<SupplierDraft>(blankSupplier()); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const save = async () => { setBusy(true); setError(''); const r = await api('/api/internal/supplier-management', { method: 'POST', body: JSON.stringify({ supplier: toApi(d) }) }); setBusy(false); if (r.ok) router.push(`/internal/supplier-management/${r.data.supplier.id}`); else setError(errorText(r)); };
  return <div className="space-y-5">
    <header><Link href="/internal/supplier-management" className="text-sm text-apex-600 underline">← Suppliers</Link><h1 className="mt-2 text-2xl font-bold">New supplier</h1></header>
    <SupplierFields d={d} set={p => setD(x => ({ ...x, ...p }))} />
    {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p> : null}
    <div className="sticky bottom-3 flex justify-end"><Button className="min-h-11" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Create supplier'}</Button></div>
  </div>;
}
