import { describe, expect, it } from 'vitest';
import { summarizeOverview } from './overview';

const S = (id: string, type: string, status: 'active' | 'inactive' | 'archived') => ({ id, type, status });
const R = (supplierId: string, kind: 'hotel' | 'transport', status: 'active' | 'archived', validTo: string) => ({ supplierId, kind, status, validTo });

describe('overview counts separate active from historical', () => {
  const suppliers = [S('a', 'hotel', 'active'), S('b', 'hotel', 'archived'), S('c', 'taxi', 'inactive'), S('d', 'taxi', 'active')];
  const rates = [R('a', 'hotel', 'active', '2030-12-31'), R('a', 'hotel', 'active', '2020-01-01'), R('a', 'hotel', 'archived', '2030-12-31'), R('b', 'hotel', 'active', '2030-12-31'), R('c', 'transport', 'active', '2030-12-31'), R('d', 'transport', 'active', '2030-12-31'), R('zz', 'hotel', 'active', '2030-12-31')];
  const avail = [{ supplierId: 'a', status: 'confirmed' }, { supplierId: 'b', status: 'confirmed' }, { supplierId: 'c', status: 'available' }];
  const o = summarizeOverview(suppliers, rates, avail, '2026-12-10');
  it('counts suppliers by status and only active suppliers by type', () => {
    expect(o).toMatchObject({ activeSuppliers: 2, inactiveSuppliers: 1, archivedSuppliers: 1 });
    expect(o.suppliersByType).toEqual({ hotel: 1, taxi: 1 });
  });
  it('active rates only include active rates of ACTIVE suppliers; expired is a subset', () => {
    expect(o.activeRates.hotel).toEqual({ total: 2, expired: 1 });
    expect(o.activeRates.transport).toEqual({ total: 1, expired: 0 });
  });
  it('historical rates are reported, not dropped, and add up to every rate', () => {
    expect(o.historical).toEqual({ archivedRates: 1, ratesOfArchivedSuppliers: 2, ratesOfInactiveSuppliers: 1 }); // orphan rate counts as archived-supplier history
    const active = Object.values(o.activeRates).reduce((n, b) => n + b.total, 0);
    expect(active + o.historical.archivedRates + o.historical.ratesOfArchivedSuppliers + o.historical.ratesOfInactiveSuppliers).toBe(rates.length);
  });
  it('availability counts only active suppliers; the rest is kept as a historical total', () => {
    expect(o.availabilityByStatus).toEqual({ confirmed: 1 });
    expect(o.historicalAvailabilityRecords).toBe(2);
  });
  it('an empty directory is all zeros', () => {
    expect(summarizeOverview([], [], [], '2026-12-10')).toMatchObject({ activeSuppliers: 0, archivedSuppliers: 0, activeRates: {}, historicalAvailabilityRecords: 0 });
  });
});
