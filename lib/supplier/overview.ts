/**
 * Dashboard counts. ACTIVE metrics only include records that can currently be quoted from (active supplier + active rate).
 * Historical records are never dropped: they are reported in separate buckets so nothing silently disappears.
 */
export interface OvSupplier { id: string; type: string; status: 'active' | 'inactive' | 'archived' }
export interface OvRate { supplierId: string; kind: 'hotel' | 'transport'; status: 'active' | 'archived'; validTo: string }
export interface OvAvailability { supplierId: string; status: string }

export function summarizeOverview(suppliers: OvSupplier[], rates: OvRate[], availability: OvAvailability[], today: string) {
  const byId = new Map(suppliers.map(s => [s.id, s]));
  const count = <T,>(rows: T[], key: (r: T) => string) => rows.reduce<Record<string, number>>((m, r) => { const k = key(r); m[k] = (m[k] ?? 0) + 1; return m; }, {});
  const live = suppliers.filter(s => s.status === 'active');
  const activeRates: Record<string, { total: number; expired: number }> = {};
  let inactiveSupplierRates = 0; let archivedSupplierRates = 0; let archivedRates = 0;
  for (const r of rates) {
    const s = byId.get(r.supplierId);
    if (r.status === 'archived') { archivedRates++; continue; }
    if (!s || s.status === 'archived') { archivedSupplierRates++; continue; }
    if (s.status === 'inactive') { inactiveSupplierRates++; continue; }
    const b = (activeRates[r.kind] ??= { total: 0, expired: 0 }); b.total++; if (r.validTo < today) b.expired++;
  }
  const avLive = availability.filter(a => byId.get(a.supplierId)?.status === 'active');
  return {
    activeSuppliers: live.length,
    inactiveSuppliers: suppliers.filter(s => s.status === 'inactive').length,
    archivedSuppliers: suppliers.filter(s => s.status === 'archived').length,
    /** Active suppliers only, by type. */
    suppliersByType: count(live, s => s.type),
    activeRates,
    historical: { archivedRates, ratesOfArchivedSuppliers: archivedSupplierRates, ratesOfInactiveSuppliers: inactiveSupplierRates },
    availabilityByStatus: count(avLive, a => a.status),
    historicalAvailabilityRecords: availability.length - avLive.length
  };
}
