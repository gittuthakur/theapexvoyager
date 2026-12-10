'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { AVAILABILITY_STATES, SUPPLIER_TYPES, TRANSPORT_SUPPLIER_TYPES } from '@/lib/supplier/types';
import { Badge, Card, Pick, Text } from '../quotations/builder/forms';
import { api, AVAIL_TONE, availLabel, dt, errorText, inr, STATUS_TONE, typeLabel } from './supplierClient';

const TABS = [['overview', 'Overview'], ['directory', 'Directory'], ['hotels', 'Hotel suppliers'], ['transport', 'Transport suppliers'], ['rates', 'Rates'], ['availability', 'Availability']] as const;
type Tab = (typeof TABS)[number][0];

function Stat({ label, value, note }: { label: string; value: number | string; note?: string }) {
  return <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold tabular-nums text-apex-700">{value}</p>{note ? <p className="mt-1 text-xs text-slate-600">{note}</p> : null}</div>;
}
const Loading = () => <div role="status" aria-busy="true"><p className="sr-only">Loading</p><Skeleton className="h-14 animate-none" /><Skeleton className="mt-3 h-14 animate-none" /></div>;
const Err = ({ text, retry }: { text: string; retry: () => void }) => <div role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800"><p>{text}</p><Button variant="secondary" size="sm" className="mt-3" onClick={retry}>Retry</Button></div>;

function Overview() {
  const [o, setO] = useState<any>(null); const [error, setError] = useState('');
  const load = useCallback(async () => { setError(''); const r = await api('/api/internal/supplier-management/overview'); if (r.ok) setO(r.data.overview); else setError(errorText(r)); }, []);
  useEffect(() => { void load(); }, [load]);
  if (error) return <Err text={error} retry={() => void load()} />;
  if (!o) return <Loading />;
  const n = (m: Record<string, number> | undefined, k: string) => m?.[k] ?? 0;
  const h = o.historical;
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Active suppliers" value={o.activeSuppliers} note={`${o.inactiveSuppliers} inactive`} /><Stat label="Archived suppliers" value={o.archivedSuppliers} note="Kept for history; not counted as active" /><Stat label="Active hotel rates" value={o.activeRates.hotel?.total ?? 0} note={`${o.activeRates.hotel?.expired ?? 0} expired · active suppliers only`} /><Stat label="Active transport rates" value={o.activeRates.transport?.total ?? 0} note={`${o.activeRates.transport?.expired ?? 0} expired · active suppliers only`} /></div>
    <Card title="Active suppliers by type"><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">{SUPPLIER_TYPES.map(t => <div key={t} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-600">{typeLabel(t)}</p><p className="text-lg font-semibold tabular-nums">{n(o.suppliersByType, t)}</p></div>)}</div></Card>
    <Card title="Availability tracking" subtitle="Records for active suppliers, by status. A rate is never treated as available until a record says so."><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">{AVAILABILITY_STATES.map(s => <div key={s} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-600">{availLabel(s)}</p><p className="text-lg font-semibold tabular-nums">{n(o.availabilityByStatus, s)}</p></div>)}</div></Card>
    <Card title="Historical records (not in the active counts)" subtitle="Nothing is deleted. These stay available on each supplier's page."><div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Archived rates" value={h.archivedRates} /><Stat label="Rates of archived suppliers" value={h.ratesOfArchivedSuppliers} /><Stat label="Rates of inactive suppliers" value={h.ratesOfInactiveSuppliers} /><Stat label="Availability records (inactive/archived)" value={o.historicalAvailabilityRecords} /></div></Card>
    {o.activeSuppliers + o.inactiveSuppliers + o.archivedSuppliers === 0 ? <p className="rounded-lg bg-slate-50 p-6 text-center text-sm text-slate-600">No suppliers recorded yet. Add your first supplier to begin. Nothing is pre-loaded.</p> : null}
  </div>;
}

function Directory({ only }: { only?: 'hotel' | 'transport' }) {
  const [q, setQ] = useState(''); const [type, setType] = useState(''); const [status, setStatus] = useState(''); const [dest, setDest] = useState('');
  const [rows, setRows] = useState<any[] | null>(null); const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError(''); setRows(null);
    const p = new URLSearchParams(); if (q) p.set('q', q); if (dest) p.set('destination', dest); if (status) p.set('status', status); if (type && !only) p.set('type', type); if (only === 'hotel') p.set('type', 'hotel');
    const r = await api(`/api/internal/supplier-management?${p}`);
    if (!r.ok) { setError(errorText(r)); return; }
    setRows(only === 'transport' ? r.data.suppliers.filter((s: any) => (TRANSPORT_SUPPLIER_TYPES as readonly string[]).includes(s.type)) : r.data.suppliers);
  }, [q, type, status, dest, only]);
  useEffect(() => { const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [load]);
  return <div className="space-y-4">
    <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Text id="f-q" label="Search name or code" value={q} onChange={setQ} />
      <Text id="f-dest" label="Destination" value={dest} onChange={setDest} />
      {!only ? <Pick id="f-type" label="Type" value={type as 'hotel'} onChange={setType as (v: string) => void} options={[['', 'All types'], ...SUPPLIER_TYPES.map(t => [t, typeLabel(t)] as const)] as unknown as ReadonlyArray<readonly ['hotel', string]>} /> : null}
      <Pick id="f-status" label="Status" value={status as 'active'} onChange={setStatus as (v: string) => void} options={[['', 'Active + inactive'], ['active', 'Active'], ['inactive', 'Inactive'], ['archived', 'Archived']] as unknown as ReadonlyArray<readonly ['active', string]>} />
    </div>
    {error ? <Err text={error} retry={() => void load()} /> : null}
    {!rows && !error ? <Loading /> : null}
    {rows && rows.length === 0 ? <p className="rounded-lg bg-slate-50 p-6 text-center text-sm text-slate-600">No suppliers match.</p> : null}
    {rows?.length ? <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">{rows.map(s => <li key={s.id}><Link href={`/internal/supplier-management/${s.id}`} className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-4 hover:bg-slate-50">
      <span className="min-w-0"><span className="block break-words font-semibold">{s.businessName}</span><span className="block text-xs text-slate-600">{s.code} · {typeLabel(s.type)}{s.operatingLocations.length ? ` · ${s.operatingLocations.slice(0, 3).join(', ')}` : ''}{s.propertyCount ? ` · ${s.propertyCount} propert${s.propertyCount === 1 ? 'y' : 'ies'}` : ''}</span></span>
      <Badge tone={STATUS_TONE[s.status]}>{s.status}</Badge></Link></li>)}</ul> : null}
  </div>;
}

function Rates() {
  const [kind, setKind] = useState(''); const [dest, setDest] = useState(''); const [expired, setExpired] = useState('');
  const [rows, setRows] = useState<any[] | null>(null); const [error, setError] = useState('');
  const load = useCallback(async () => { setError(''); setRows(null); const p = new URLSearchParams(); if (kind) p.set('kind', kind); if (dest) p.set('destination', dest); if (expired) p.set('expired', expired); const r = await api(`/api/internal/supplier-management/rates?${p}`); if (r.ok) setRows(r.data.rates); else setError(errorText(r)); }, [kind, dest, expired]);
  useEffect(() => { const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [load]);
  return <div className="space-y-4">
    <div className="grid min-w-0 gap-3 sm:grid-cols-3">
      <Pick id="r-kind" label="Kind" value={kind as 'hotel'} onChange={setKind as (v: string) => void} options={[['', 'Hotel + transport'], ['hotel', 'Hotel'], ['transport', 'Transport']] as unknown as ReadonlyArray<readonly ['hotel', string]>} />
      <Text id="r-dest" label="Destination" value={dest} onChange={setDest} />
      <Pick id="r-exp" label="Validity" value={expired as 'hide'} onChange={setExpired as (v: string) => void} options={[['', 'All active rates'], ['hide', 'Current / future only'], ['only', 'Expired only']] as unknown as ReadonlyArray<readonly ['hide', string]>} />
    </div>
    {error ? <Err text={error} retry={() => void load()} /> : null}
    {!rows && !error ? <Loading /> : null}
    {rows && rows.length === 0 ? <p className="rounded-lg bg-slate-50 p-6 text-center text-sm text-slate-600">No rates match. Rates are added from a supplier&apos;s page.</p> : null}
    {rows?.length ? <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">{rows.map(r => <li key={r.id}><Link href={`/internal/supplier-management/${r.supplierId}`} className="block min-w-0 p-4 hover:bg-slate-50">
      <span className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words font-semibold">{r.kind === 'hotel' ? `${r.hotel.roomCategory} · ${r.hotel.occupancy} · ${r.hotel.mealPlan}` : `${r.transport.categoryLabel}${r.transport.vehicleModel ? ` · ${r.transport.vehicleModel}` : ''} · ${r.transport.rateBasis.replace('_', ' ')}`}</span>
        <span className="flex gap-2">{r.expired ? <Badge tone="rose">Expired</Badge> : r.notYetValid ? <Badge tone="blue">Starts later</Badge> : <Badge tone="green">Current</Badge>}</span></span>
      <span className="mt-1 block text-xs text-slate-600">{r.destination} · {r.validFrom} → {r.validTo}{r.seasonLabel ? ` · ${r.seasonLabel}` : ''} · Net {inr(r.kind === 'hotel' ? r.hotel.netRatePerRoomNight : r.transport.ratePerDay ?? r.transport.ratePerKm ?? r.transport.fixedRouteAmount)} · open supplier for details</span></Link></li>)}</ul> : null}
  </div>;
}

function Availability() {
  const [status, setStatus] = useState(''); const [rows, setRows] = useState<any[] | null>(null); const [error, setError] = useState('');
  const load = useCallback(async () => { setError(''); setRows(null); const r = await api(`/api/internal/supplier-management/availability${status ? `?status=${status}` : ''}`); if (r.ok) setRows(r.data.availability); else setError(errorText(r)); }, [status]);
  useEffect(() => { void load(); }, [load]);
  return <div className="space-y-4">
    <div className="max-w-xs"><Pick id="a-status" label="Status" value={status as 'confirmed'} onChange={setStatus as (v: string) => void} options={[['', 'All'], ...AVAILABILITY_STATES.map(s => [s, availLabel(s)] as const)] as unknown as ReadonlyArray<readonly ['confirmed', string]>} /></div>
    {error ? <Err text={error} retry={() => void load()} /> : null}
    {!rows && !error ? <Loading /> : null}
    {rows && rows.length === 0 ? <p className="rounded-lg bg-slate-50 p-6 text-center text-sm text-slate-600">No availability records yet. Start tracking from a rate on a supplier&apos;s page.</p> : null}
    {rows?.length ? <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">{rows.map(a => <li key={a.id}><Link href={`/internal/supplier-management/${a.supplierId}`} className="block min-w-0 p-4 hover:bg-slate-50">
      <span className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words font-semibold">{a.supplierName} <span className="font-normal text-slate-600">({a.supplierCode})</span></span><span className="flex gap-2"><Badge tone={AVAIL_TONE[a.effectiveStatus]}>{availLabel(a.effectiveStatus)}</Badge>{a.stale ? <Badge tone="amber">Stale</Badge> : null}{a.holdExpired ? <Badge tone="rose">Hold expired</Badge> : null}</span></span>
      <span className="mt-1 block text-xs text-slate-600">{a.windowFrom} → {a.windowTo} · last checked {dt(a.lastCheckedAt)}{a.lastCheckedBy ? ` by ${a.lastCheckedBy}` : ''}{a.confirmationReference ? ` · ref ${a.confirmationReference}` : ''}</span></Link></li>)}</ul> : null}
  </div>;
}

export default function SupplierDashboard() {
  const [tab, setTab] = useState<Tab>('overview');
  return <div className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-apex-500">Internal CRM</p><h1 className="mt-1 text-2xl font-bold sm:text-3xl">Supplier management</h1><p className="mt-2 max-w-2xl text-sm text-slate-600">Suppliers, net rates and availability tracking for quotations. OWNER-only; nothing here is customer-facing.</p></div>
      <div className="flex flex-wrap gap-2"><ButtonLink size="sm" variant="secondary" className="min-h-11" href="/internal/quotations">Quotations</ButtonLink><ButtonLink size="sm" className="min-h-11" href="/internal/supplier-management/new"><Plus size={16} aria-hidden="true" />New supplier</ButtonLink></div></header>
    <div role="tablist" aria-label="Supplier management sections" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {TABS.map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={tab === k} id={`tab-${k}`} onClick={() => setTab(k)} className={`min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold ${tab === k ? 'border-apex-600 bg-apex-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{l}</button>)}
    </div>
    <div role="tabpanel" aria-labelledby={`tab-${tab}`}>
      {tab === 'overview' ? <Overview /> : tab === 'directory' ? <Directory /> : tab === 'hotels' ? <Directory only="hotel" /> : tab === 'transport' ? <Directory only="transport" /> : tab === 'rates' ? <Rates /> : <Availability />}
    </div>
  </div>;
}
