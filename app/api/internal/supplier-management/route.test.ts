import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const sup = vi.hoisted(() => ({ createSupplier: vi.fn(), listSuppliers: vi.fn(), getSupplier: vi.fn(), updateSupplier: vi.fn(), setSupplierStatus: vi.fn(), addSupplierEvent: vi.fn(), getSupplierHistory: vi.fn(), getSupplierUsage: vi.fn(), supplierOverview: vi.fn() }));
const rate = vi.hoisted(() => ({ createRate: vi.fn(), listRates: vi.fn(), updateRate: vi.fn(), setRateStatus: vi.fn(), ensureAvailability: vi.fn(), listAvailability: vi.fn(), transitionAvailability: vi.fn(), searchSupplierRates: vi.fn(), buildImportLine: vi.fn() }));
vi.mock('@/services/supplier/supplier.service', () => sup);
vi.mock('@/services/supplier/supplierRate.service', () => rate);
const session = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('@/services/auth/adminSession.service', () => ({ getSession: session.getSession, hasRole: (i: { role: string } | null, allowed: string[]) => !!i && allowed.includes(i.role) }));

const list = await import('./route');
const one = await import('./[id]/route');
const rates = await import('./[id]/rates/route');
const rateOne = await import('./[id]/rates/[rateId]/route');
const avs = await import('./[id]/availability/route');
const avOne = await import('./[id]/availability/[avId]/route');
const allRates = await import('./rates/route');
const allAv = await import('./availability/route');
const search = await import('./search/route');
const imp = await import('./import/route');
const overview = await import('./overview/route');

const ID = 'a'.repeat(24);
const req = (method: string, body?: unknown, origin = 'http://localhost:3000', url = 'http://localhost:3000/api/internal/supplier-management') =>
  new Request(url, { method, headers: { host: 'localhost:3000', origin, cookie: 'apex_admin=' + 'A'.repeat(43), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = { params: Promise.resolve({ id: ID, rateId: ID, avId: ID }) };
const reads = () => [() => list.GET(req('GET')), () => one.GET(req('GET'), ctx), () => rates.GET(req('GET'), ctx), () => avs.GET(req('GET'), ctx), () => allRates.GET(req('GET')), () => allAv.GET(req('GET')), () => search.GET(req('GET')), () => overview.GET(req('GET'))];
const writes = (origin?: string) => [() => list.POST(req('POST', { supplier: {} }, origin)), () => one.PUT(req('PUT', { recordVersion: 1, supplier: {} }, origin), ctx), () => one.PATCH(req('PATCH', { action: 'set_status', status: 'archived' }, origin), ctx),
  () => rates.POST(req('POST', { rate: {} }, origin), ctx), () => rateOne.PUT(req('PUT', { recordVersion: 1, rate: {} }, origin), ctx), () => rateOne.PATCH(req('PATCH', { action: 'archive' }, origin), ctx),
  () => avs.POST(req('POST', { rateId: ID, from: '2030-01-01', to: '2030-01-02' }, origin), ctx), () => avOne.PATCH(req('PATCH', { recordVersion: 1, to: 'inquiry_sent' }, origin), ctx), () => imp.POST(req('POST', { rateId: ID, from: '2030-01-01', nights: 1 }, origin))];
const services = () => [...Object.values(sup), ...Object.values(rate)];

beforeEach(() => session.getSession.mockResolvedValue({ userId: 'u1', email: 'owner@example.com', role: 'OWNER' }));
afterEach(() => { services().forEach(f => f.mockReset()); session.getSession.mockReset(); });

describe('supplier-management API authorization', () => {
  it('every handler returns 401 without a session and touches no data', async () => {
    session.getSession.mockResolvedValue(null);
    for (const call of [...reads(), ...writes()]) expect((await call()).status).toBe(401);
    for (const fn of services()) expect(fn).not.toHaveBeenCalled();
  });
  it('every handler returns 403 for a non-OWNER role', async () => {
    session.getSession.mockResolvedValue({ userId: 'u2', email: 'staff@example.com', role: 'EMPLOYEE' });
    for (const call of [...reads(), ...writes()]) expect((await call()).status).toBe(403);
    for (const fn of services()) expect(fn).not.toHaveBeenCalled();
  });
  it('rejects cross-origin writes (CSRF) even with a valid session', async () => {
    for (const call of writes('https://attacker.invalid')) expect((await call()).status).toBe(403);
    for (const fn of services()) expect(fn).not.toHaveBeenCalled();
  });
  it('responses are no-store and noindex, and 4xx/5xx carry no stack or internal detail', async () => {
    sup.listSuppliers.mockResolvedValue({ ok: true, value: [] });
    const r = await list.GET(req('GET'));
    expect(r.headers.get('cache-control')).toBe('no-store'); expect(r.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    sup.listSuppliers.mockRejectedValue(new Error('mongodb://user:pass@host/secret'));
    const e = await list.GET(req('GET')); expect(e.status).toBe(503); expect(await e.text()).not.toMatch(/mongodb|secret|pass/);
  });
});

describe('supplier-management API input handling', () => {
  it('rejects unknown body keys and malformed JSON without calling the service', async () => {
    expect((await list.POST(req('POST', { supplier: {}, status: 'active' }))).status).toBe(400);
    expect((await one.PUT(req('PUT', { recordVersion: 1, supplier: {}, code: 'SUP-1' }), ctx)).status).toBe(400);
    expect((await one.PATCH(req('PATCH', { action: 'delete' }), ctx)).status).toBe(400);
    expect((await one.PATCH(req('PATCH', { action: 'add_event', kind: 'bogus' }), ctx)).status).toBe(400);
    expect((await rateOne.PATCH(req('PATCH', { action: 'delete' }), ctx)).status).toBe(400);
    expect((await avOne.PATCH(req('PATCH', { recordVersion: 1, to: 'confirmed', status: 'x' }), ctx)).status).toBe(400);
    const raw = new Request('http://localhost:3000/api/internal/supplier-management', { method: 'POST', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: 'apex_admin=' + 'A'.repeat(43), 'content-type': 'application/json' }, body: '{not json' });
    expect((await list.POST(raw)).status).toBe(400);
    expect(sup.createSupplier).not.toHaveBeenCalled(); expect(sup.updateSupplier).not.toHaveBeenCalled(); expect(sup.setSupplierStatus).not.toHaveBeenCalled(); expect(rate.transitionAvailability).not.toHaveBeenCalled();
  });
  it('passes the authenticated actor and maps service failures to their status', async () => {
    sup.createSupplier.mockResolvedValue({ ok: false, error: 'A supplier with this name and type already exists', status: 409 });
    const r = await list.POST(req('POST', { supplier: { businessName: 'X' } }));
    expect(r.status).toBe(409); expect(sup.createSupplier).toHaveBeenCalledWith({ businessName: 'X' }, 'owner@example.com');
    sup.createSupplier.mockResolvedValue({ ok: true, value: { id: ID } });
    expect((await list.POST(req('POST', { supplier: { businessName: 'Y' } }))).status).toBe(201);
  });
});

describe('supplier data is never public and never deleted', () => {
  const root = process.cwd();
  const walk = (dir: string): string[] => readdirSync(join(root, dir)).flatMap(n => { const p = join(dir, n); return statSync(join(root, p)).isDirectory() ? walk(p) : [p.replace(/\\/g, '/')]; });
  const files = [...walk('app/api/internal/supplier-management'), ...walk('app/internal/supplier-management')].filter(f => /(route|page)\.tsx?$/.test(f) && !/\.test\./.test(f));
  it('every supplier route and page is OWNER-gated', () => { expect(files.length).toBeGreaterThan(10); for (const f of files) expect(readFileSync(join(root, f), 'utf8'), f).toMatch(/requireAdmin|getAdminFromCookies/); });
  it('no route exports DELETE, and the services contain no delete operation', () => {
    for (const f of files.filter(f => f.startsWith('app/api'))) expect(readFileSync(join(root, f), 'utf8'), f).not.toMatch(/export\s+(async\s+)?function\s+DELETE/);
    for (const f of ['services/supplier/supplier.service.ts', 'services/supplier/supplierRate.service.ts', 'services/supplier/quotationLink.service.ts']) expect(readFileSync(join(root, f), 'utf8'), f).not.toMatch(/deleteOne|deleteMany|findOneAndDelete|findByIdAndDelete|\.remove\(|drop\(/);
  });
  it('no supplier page or API exists outside /internal, and nothing public imports supplier models', () => {
    const publicFiles = walk('app').filter(f => !f.includes('/internal/') && /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f));
    for (const f of publicFiles) expect(readFileSync(join(root, f), 'utf8'), f).not.toMatch(/models\/Supplier|services\/supplier|lib\/supplier/);
  });
  it('the customer-facing quotation modules never import supplier code', () => {
    for (const f of ['lib/quotation/customerView.ts', 'lib/quotation/quotationPdf.ts', 'lib/quotation/share.ts', 'lib/quotation/pdfWriter.ts']) expect(readFileSync(join(root, f), 'utf8'), f).not.toMatch(/supplier\//);
  });
});
