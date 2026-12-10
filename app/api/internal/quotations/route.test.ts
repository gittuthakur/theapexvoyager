import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const svc = vi.hoisted(() => ({
  createQuotation: vi.fn(), listQuotations: vi.fn(), prefillFromLead: vi.fn(), getQuotation: vi.fn(), listRevisions: vi.fn(), saveDraft: vi.fn(), transitionStatus: vi.fn(),
  reviseQuotation: vi.fn(), convertToBooking: vi.fn(), getCustomerViewFor: vi.fn(), recordShare: vi.fn()
}));
vi.mock('@/services/quotation/quotation.service', () => svc);
const session = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('@/services/auth/adminSession.service', () => ({ getSession: session.getSession, hasRole: (i: { role: string } | null, allowed: string[]) => !!i && allowed.includes(i.role) }));
vi.mock('@/lib/mongodb', () => ({ connectDB: async () => undefined }));
vi.mock('@/models/Hotel', () => ({ Hotel: { find: () => ({ select: () => ({ limit: () => ({ lean: async () => [{ title: 'Sample Stay', location: 'Manali', category: 'Hotel' }] }) }) }) } }));

const list = await import('./route');
const one = await import('./[id]/route');
const pdf = await import('./[id]/pdf/route');
const share = await import('./[id]/share/route');
const preview = await import('./[id]/preview/route');
const catalogue = await import('./catalogue/route');

const ID = 'a'.repeat(24);
const base = 'http://localhost:3000/api/internal/quotations';
const req = (method: string, body?: unknown, origin = 'http://localhost:3000', headers: Record<string, string> = {}) =>
  new Request(base, { method, headers: { host: 'localhost:3000', origin, cookie: 'apex_admin=' + 'A'.repeat(43), 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = { params: Promise.resolve({ id: ID }) };
const handlers = () => [
  () => list.GET(req('GET')), () => list.POST(req('POST', { data: {} })), () => one.GET(req('GET'), ctx), () => one.PUT(req('PUT', { recordVersion: 1, data: {} }), ctx),
  () => one.PATCH(req('PATCH', { action: 'convert' }), ctx), () => pdf.GET(req('GET'), ctx), () => share.POST(req('POST', { channel: 'email' }), ctx), () => preview.GET(req('GET'), ctx), () => catalogue.GET(req('GET'))
];

beforeEach(() => session.getSession.mockResolvedValue({ userId: 'u1', email: 'owner@example.com', role: 'OWNER' }));
afterEach(() => { Object.values(svc).forEach(f => f.mockReset()); session.getSession.mockReset(); });

describe('quotation API authorization', () => {
  it('every handler returns 401 without a session and touches no data', async () => {
    session.getSession.mockResolvedValue(null);
    for (const call of handlers()) expect((await call()).status).toBe(401);
    for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled();
  });
  it('every handler returns 403 for a non-OWNER role', async () => {
    session.getSession.mockResolvedValue({ userId: 'u2', email: 'staff@example.com', role: 'EMPLOYEE' });
    for (const call of handlers()) expect((await call()).status).toBe(403);
    for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled();
  });
  it('rejects cross-origin writes (CSRF) even with a valid session', async () => {
    const evil = 'https://attacker.invalid';
    expect((await list.POST(req('POST', { data: {} }, evil))).status).toBe(403);
    expect((await one.PUT(req('PUT', { recordVersion: 1, data: {} }, evil), ctx)).status).toBe(403);
    expect((await one.PATCH(req('PATCH', { action: 'convert' }, evil), ctx)).status).toBe(403);
    expect((await share.POST(req('POST', { channel: 'email' }, evil), ctx)).status).toBe(403);
    expect(svc.createQuotation).not.toHaveBeenCalled();
    expect(svc.convertToBooking).not.toHaveBeenCalled();
  });
  it('responses are no-store and noindex', async () => {
    svc.listQuotations.mockResolvedValue({ ok: true, value: [] });
    const r = await list.GET(req('GET'));
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });
});

describe('quotation API behaviour', () => {
  it('create passes the Idempotency-Key header, the session identity as actor, and ignores a client actor', async () => {
    svc.createQuotation.mockResolvedValue({ ok: true, value: { quotation: { id: ID }, replay: false } });
    const r = await list.POST(req('POST', { data: { x: 1 }, leadId: ID, actor: 'spoofed' }, 'http://localhost:3000', { 'idempotency-key': 'k'.repeat(20) }));
    expect(r.status).toBe(201);
    expect(svc.createQuotation).toHaveBeenCalledWith({ data: { x: 1 }, leadId: ID, idempotencyKey: 'k'.repeat(20), actor: 'owner@example.com' });
  });
  it('a replayed create returns 200, not 201', async () => {
    svc.createQuotation.mockResolvedValue({ ok: true, value: { quotation: { id: ID }, replay: true } });
    expect((await list.POST(req('POST', { data: {} }, 'http://localhost:3000', { 'idempotency-key': 'k'.repeat(20) }))).status).toBe(200);
  });
  it('maps service failures (422 with details, 409 stale) and rejects non-JSON / oversized bodies', async () => {
    svc.saveDraft.mockResolvedValue({ ok: false, error: 'Invalid quotation', status: 422, details: ['Adults: bad'] });
    const r = await one.PUT(req('PUT', { recordVersion: 1, data: {} }), ctx);
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ details: ['Adults: bad'] });
    const text = new Request(base, { method: 'POST', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: 'apex_admin=' + 'A'.repeat(43), 'content-type': 'text/plain' }, body: 'x' });
    expect((await list.POST(text)).status).toBe(400);
    expect((await list.POST(req('POST', { data: 'x'.repeat(450_000) }))).status).toBe(400);
  });
  it('PUT and PATCH accept only the documented fields and actions', async () => {
    expect((await one.PUT(req('PUT', { recordVersion: 1, data: {}, status: 'accepted' }), ctx)).status).toBe(400);
    for (const bad of [{ action: 'delete' }, { action: 'convert', extra: 1 }, { action: 'set_status', status: 'accepted', price: 1 }, {}]) expect((await one.PATCH(req('PATCH', bad), ctx)).status).toBe(400);
    expect(svc.convertToBooking).not.toHaveBeenCalled();
    expect(svc.transitionStatus).not.toHaveBeenCalled();
  });
  it('routes valid actions to the service with the session actor', async () => {
    svc.transitionStatus.mockResolvedValue({ ok: true, value: {} }); svc.convertToBooking.mockResolvedValue({ ok: true, value: {} });
    await one.PATCH(req('PATCH', { action: 'set_status', status: 'accepted', note: 'phone' }), ctx);
    expect(svc.transitionStatus).toHaveBeenCalledWith(ID, 'accepted', 'owner@example.com', 'phone');
    await one.PATCH(req('PATCH', { action: 'convert' }), ctx);
    expect(svc.convertToBooking).toHaveBeenCalledWith(ID, 'owner@example.com');
  });
  it('PDF download serves a PDF built from the customer view only', async () => {
    const { buildCustomerView } = await import('@/lib/quotation/customerView');
    const { makeData } = await import('@/lib/quotation/fixtures');
    const { priceQuotationData } = await import('@/lib/quotation/validation');
    const d = makeData(); const p = priceQuotationData(d); if (!p.ok) throw new Error();
    svc.getCustomerViewFor.mockResolvedValue({ ok: true, value: { view: buildCustomerView({ quotationNumber: 'QT-2030-000001', revision: 1, issueDate: '2030-01-01', data: d, pricing: p.value }), quotationNumber: 'QT-2030-000001', email: '', status: 'draft' } });
    svc.recordShare.mockResolvedValue({ ok: true, value: {} });
    const r = await pdf.GET(req('GET'), ctx);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/pdf');
    expect(r.headers.get('content-disposition')).toContain('QT-2030-000001.pdf');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await r.arrayBuffer()).toString('latin1')).not.toContain('INTERNAL-NOTE-SENTINEL');
  });
  it('WhatsApp prepare returns text only and sends nothing; email never uses a client-supplied recipient', async () => {
    const { buildCustomerView } = await import('@/lib/quotation/customerView');
    const { makeData } = await import('@/lib/quotation/fixtures');
    const { priceQuotationData } = await import('@/lib/quotation/validation');
    const d = makeData(); const p = priceQuotationData(d); if (!p.ok) throw new Error();
    const view = buildCustomerView({ quotationNumber: 'QT-1', revision: 1, issueDate: '2030-01-01', data: d, pricing: p.value });
    svc.getCustomerViewFor.mockResolvedValue({ ok: true, value: { view, quotationNumber: 'QT-1', email: 'cust@example.com', status: 'ready_for_review' } });
    const w = await share.POST(req('POST', { channel: 'whatsapp', action: 'prepare' }), ctx);
    const body = await w.json();
    expect(body.url.startsWith('https://wa.me/?text=')).toBe(true);
    expect(svc.recordShare).not.toHaveBeenCalled();
    const e = await share.POST(req('POST', { channel: 'email', to: 'attacker@evil.test' }), ctx);
    expect(e.status).toBe(503); // SMTP is not configured in tests -> nothing is sent
    expect(svc.recordShare).not.toHaveBeenCalled();
  });
  it('the catalogue only returns catalogue listings with no price', async () => {
    const r = await catalogue.GET(new Request(base + '/catalogue?q=man', { headers: { host: 'localhost:3000', cookie: 'apex_admin=' + 'A'.repeat(43) } }));
    const body = await r.json();
    expect(body.hotels).toEqual([{ name: 'Sample Stay', destination: 'Manali', category: 'Hotel', source: 'catalogue_listing' }]);
  });
});

describe('static guarantees', () => {
  const root = join(__dirname, '..', '..', '..', '..');
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  it('no public route or page imports the quotation service/model; every quotation route calls requireAdmin', () => {
    const publicFiles = walk(join(root, 'app')).filter(p => /\.(ts|tsx)$/.test(p) && !/[\\/]internal[\\/]/.test(p) && !/\.test\./.test(p));
    for (const f of publicFiles) expect(readFileSync(f, 'utf8'), f).not.toMatch(/services\/quotation|models\/Quotation|lib\/quotation/);
    const routes = walk(join(root, 'app', 'api', 'internal', 'quotations')).filter(p => /route\.ts$/.test(p));
    expect(routes.length).toBe(6);
    for (const f of routes) expect(readFileSync(f, 'utf8'), f).toContain('requireAdmin(request)');
  });
  it('the PDF renderer and customer view never import internal pricing/costing code', () => {
    for (const f of ['quotationPdf.ts', 'share.ts']) {
      const src = readFileSync(join(root, 'lib', 'quotation', f), 'utf8');
      expect(src, f).not.toMatch(/from '\.\/(pricing|validation|types)'|services\//);
    }
  });
  it('quotation pages check the admin session server-side before rendering', () => {
    for (const rel of [['internal', 'quotations', 'page.tsx'], ['internal', 'quotations', '[id]', 'page.tsx']]) {
      const page = readFileSync(join(root, 'app', ...rel), 'utf8');
      expect(page).toContain("getAdminFromCookies(['OWNER'])");
      expect(page.indexOf("redirect('/internal/login')")).toBeGreaterThan(-1);
    }
  });
});
