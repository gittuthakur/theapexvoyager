import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const svc = vi.hoisted(() => ({
  listLeads: vi.fn(), listLeadPage: vi.fn(), getLeadSummary: vi.fn(), createLead: vi.fn(), serializeLead: vi.fn((x: unknown) => x), getLeadById: vi.fn(),
  updateLeadStatus: vi.fn(), setLeadPriority: vi.fn(), addLeadNote: vi.fn(), scheduleLeadFollowUp: vi.fn(),
  recordLeadContacted: vi.fn(), setLeadQuote: vi.fn(), setLeadAssignee: vi.fn()
}));
vi.mock('@/services/leads/lead.service', () => svc);
const session = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('@/services/auth/adminSession.service', () => ({ getSession: session.getSession, hasRole: (i: { role: string } | null, allowed: string[]) => !!i && allowed.includes(i.role) }));
const list = await import('./route');
const one = await import('./[id]/route');

const ID = 'a'.repeat(24);
const url = 'http://localhost:3000/api/internal/leads';
const req = (method: string, body?: unknown, origin = 'http://localhost:3000', path = url) =>
  new Request(path, { method, headers: { host: 'localhost:3000', origin, cookie: 'apex_admin=' + 'A'.repeat(43), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = { params: Promise.resolve({ id: ID }) };
beforeEach(() => session.getSession.mockResolvedValue({ userId: 'u1', email: 'owner@example.com', role: 'OWNER' }));
afterEach(() => { vi.unstubAllEnvs(); Object.values(svc).forEach(f => f.mockClear()); session.getSession.mockReset(); });

describe('internal lead API access control', () => {
  it('rejects every handler without a valid session (401) before touching any lead data, in production too', async () => {
    session.getSession.mockResolvedValue(null);
    for (const env of ['development', 'production']) {
      vi.stubEnv('NODE_ENV', env);
      expect((await list.GET(req('GET'))).status).toBe(401);
      const origin = env === 'production' ? 'https://localhost:3000' : 'http://localhost:3000';
      expect((await list.POST(req('POST', { name: 'x' }, origin))).status).toBe(401);
      expect((await one.GET(req('GET'), ctx)).status).toBe(401);
      expect((await one.PATCH(req('PATCH', { action: 'record_contacted' }, origin), ctx)).status).toBe(401);
    }
    for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled();
  });
  it('rejects a non-OWNER role with 403', async () => {
    session.getSession.mockResolvedValue({ userId: 'u2', email: 'staff@example.com', role: 'EMPLOYEE' });
    expect((await list.GET(req('GET'))).status).toBe(403);
    expect((await one.PATCH(req('PATCH', { action: 'record_contacted' }), ctx)).status).toBe(403);
    for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled();
  });
  it('rejects cross-origin writes even with a valid session', async () => {
    expect((await list.POST(req('POST', {}, 'https://attacker.invalid'))).status).toBe(403);
    expect((await one.PATCH(req('PATCH', { action: 'set_status', status: 'WON' }, 'https://attacker.invalid'), ctx)).status).toBe(403);
    expect(svc.createLead).not.toHaveBeenCalled();
    expect(svc.updateLeadStatus).not.toHaveBeenCalled();
  });
  it('an authenticated owner is served, no-store and noindex; audit actor is the session identity', async () => {
    svc.listLeads.mockResolvedValue({ ok: true, value: [] });
    svc.getLeadSummary.mockResolvedValue({ total: 0 });
    const response = await list.GET(req('GET'));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    svc.addLeadNote.mockResolvedValue({ ok: true, value: { _id: ID } });
    await one.PATCH(req('PATCH', { action: 'add_note', text: 'hi', actor: 'spoofed-name' }), ctx);
    expect(svc.addLeadNote).toHaveBeenCalledWith(ID, 'hi', 'owner@example.com');
  });
});

describe('internal lead API validation', () => {
  it('manual create needs a valid source and requirements; forces MANUAL capture and ignores client captureKind/status', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect((await list.POST(req('POST', { name: 'A', phone: '9876543210', leadType: 'GENERAL', message: 'x' }))).status).toBe(400);
    expect((await list.POST(req('POST', { name: 'A', phone: '9876543210', leadType: 'GENERAL', source: 'bogus', message: 'x' }))).status).toBe(400);
    expect((await list.POST(req('POST', { name: 'A', phone: '9876543210', leadType: 'GENERAL', source: 'instagram' }))).status).toBe(400);
    svc.createLead.mockResolvedValue({ ok: true, value: { lead: { _id: 'n' } } });
    const ok = await list.POST(req('POST', { name: 'A', phone: '9876543210', leadType: 'GENERAL', source: 'instagram', message: 'DM enquiry', captureKind: 'FORM_SUBMITTED', status: 'WON' }));
    expect(ok.status).toBe(201);
    const input = svc.createLead.mock.calls[0][0];
    expect(input).toMatchObject({ captureKind: 'MANUAL', attribution: { source: 'instagram' } });
    expect(input).not.toHaveProperty('status');
  });
  it('PATCH allows only the documented actions and fields (no arbitrary Lead mutation)', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    for (const bad of [
      { action: 'delete' }, { action: 'set_status', status: 'WON', events: [] }, { action: 'set_status', status: 'WON', name: 'x' },
      { action: 'add_note', text: 'x', legacyRef: {} }, {}, { status: 'WON' }
    ]) expect((await one.PATCH(req('PATCH', bad), ctx)).status).toBe(400);
    expect(Object.values(svc).filter(f => f !== svc.serializeLead).every(f => !f.mock.calls.length)).toBe(true);
  });
  it('routes valid actions to the service and maps service failures to their status', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    svc.updateLeadStatus.mockResolvedValue({ ok: false, error: 'Lead is WON; reopen explicitly to change it', status: 409 });
    const conflict = await one.PATCH(req('PATCH', { action: 'set_status', status: 'FOLLOW_UP' }), ctx);
    expect(conflict.status).toBe(409);
    svc.addLeadNote.mockResolvedValue({ ok: true, value: { _id: ID } });
    expect((await one.PATCH(req('PATCH', { action: 'add_note', text: 'hello', actor: 'owner' }), ctx)).status).toBe(200);
    expect(svc.addLeadNote).toHaveBeenCalledWith(ID, 'hello', 'owner@example.com');
    svc.scheduleLeadFollowUp.mockResolvedValue({ ok: true, value: { _id: ID } });
    await one.PATCH(req('PATCH', { action: 'schedule_follow_up', at: null }), ctx);
    expect(svc.scheduleLeadFollowUp).toHaveBeenCalledWith(ID, null, 'owner@example.com');
  });
  it('rejects oversized and non-JSON bodies', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect((await one.PATCH(req('PATCH', { action: 'add_note', text: 'x'.repeat(25_000) }), ctx)).status).toBe(400);
    const textBody = new Request(url, { method: 'POST', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: 'apex_admin=' + 'A'.repeat(43), 'content-type': 'text/plain' }, body: 'x' });
    expect((await list.POST(textBody)).status).toBe(400);
  });
});

describe('no public CRM surface', () => {
  const root = join(__dirname, '..', '..', '..', '..');
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

  it('no public (non-internal) route handler exports GET/PUT/PATCH/DELETE against leads, and none imports the internal serializer', () => {
    const publicRoutes = walk(join(root, 'app', 'api')).filter(p => /route\.ts$/.test(p) && !/[\\/]internal[\\/]/.test(p));
    expect(publicRoutes.length).toBeGreaterThan(5);
    for (const file of publicRoutes) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/serializeLead|listLeads|listLeadPage|getLeadById|getLeadSummary|from '@\/models\/Lead'/);
    }
    expect(existsSync(join(root, 'app', 'api', 'leads'))).toBe(false);
  });
  it('the three public enquiry routes expose POST only', () => {
    for (const name of ['inquiries', 'contact', 'booking-requests']) {
      const source = readFileSync(join(root, 'app', 'api', name, 'route.ts'), 'utf8');
      expect(source).toMatch(/export async function POST/);
      expect(source).not.toMatch(/export (async )?function (GET|PUT|PATCH|DELETE)/);
    }
  });
  it('public enquiry responses contain no CRM fields', () => {
    for (const name of ['inquiries', 'contact', 'booking-requests']) {
      const source = readFileSync(join(root, 'app', 'api', name, 'route.ts'), 'utf8');
      expect(source).not.toMatch(/NextResponse\.json\(\{[^}]*(lead|internalNotes|priority|assignedTo|nextFollowUp)/i);
    }
  });
  it('the /internal/leads page checks the session server-side and redirects before rendering the CRM', () => {
    const page = readFileSync(join(root, 'app', 'internal', 'leads', 'page.tsx'), 'utf8');
    expect(page).toContain("getAdminFromCookies(['OWNER'])");
    expect(page.indexOf("redirect('/internal/login')")).toBeLessThan(page.indexOf('<LeadsClient'));
  });
});

describe('backfill dry-run safety', () => {
  const script = readFileSync(join(__dirname, '..', '..', '..', '..', 'scripts', 'backfillLeadsFromLegacy.ts'), 'utf8');
  const dryRun = script.slice(script.indexOf('async function dryRun'), script.indexOf('async function execute'));
  it('the dry-run path performs only reads and prints no row content', () => {
    expect(dryRun.length).toBeGreaterThan(500);
    expect(dryRun).not.toMatch(/\.(insert|update|delete|replace|create|save|bulkWrite|drop)\w*\(/i);
    expect(dryRun).not.toMatch(/console\.log\([^)]*\b(row|name|phone|email|message)\b/);
    expect(script).toMatch(/mongoose\.set\('autoIndex', false\)/);
  });
});

describe('explicit cursor pagination and legacy compatibility', () => {
  it('unpaged GET retains the legacy lead array and summary without pagination metadata', async () => {
    const leads = Array.from({ length: 200 }, (_, i) => ({ id: String(i), name: 'Synthetic' }));
    svc.listLeads.mockResolvedValue({ ok: true, value: leads });
    svc.getLeadSummary.mockResolvedValue({ total: 237 });
    const response = await list.GET(req('GET', undefined, undefined, url + '?source=meta'));
    expect(await response.json()).toEqual({ leads, summary: { total: 237 } });
    expect(svc.listLeads).toHaveBeenCalledWith(expect.objectContaining({ source: 'meta' }));
    expect(svc.listLeadPage).not.toHaveBeenCalled();
  });
  it('explicit pagination forwards all filters, cursor and authenticated owner identity', async () => {
    const pagination = { page: 2, pageSize: 10, total: 12, shown: 2, hasPrevious: true, hasNext: false, cursor: 'opaque-self' };
    svc.listLeadPage.mockResolvedValue({ ok: true, value: { leads: [{ id: ID }], pagination } });
    svc.getLeadSummary.mockResolvedValue({ total: 116 });
    const params = new URLSearchParams({ pagination: 'cursor', cursor: 'opaque-next', source: 'meta', status: 'NEW', destination: 'Mock', q: '9876', priority: 'HIGH', leadType: 'JOURNEY', followUp: 'none', assignment: 'unassigned', from: '2026-10-01', to: '2026-10-10' });
    const response = await list.GET(req('GET', undefined, undefined, url + '?' + params));
    expect(await response.json()).toEqual({ leads: [{ id: ID }], pagination, summary: { total: 116 } });
    expect(svc.listLeadPage).toHaveBeenCalledWith({ source: 'meta', status: 'NEW', destination: 'Mock', q: '9876', priority: 'HIGH', leadType: 'JOURNEY', followUp: 'none', assignment: 'unassigned', from: '2026-10-01', to: '2026-10-10' }, 'opaque-next', 'u1');
    expect(svc.listLeads).not.toHaveBeenCalled();
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
  it('rejects malformed/ambiguous pagination before service calls', async () => {
    for (const query of ['page=2', 'pagination=offset', 'cursor=x', 'pagination=cursor&pagination=cursor', 'pagination=cursor&cursor=a&cursor=b', 'source=meta&source=website']) {
      expect((await list.GET(req('GET', undefined, undefined, url + '?' + query))).status).toBe(400);
    }
    expect(svc.listLeads).not.toHaveBeenCalled(); expect(svc.listLeadPage).not.toHaveBeenCalled();
  });
  it('cursor failures are actionable 400s and unexpected failures remain generic 503s', async () => {
    svc.listLeadPage.mockResolvedValueOnce({ ok: false, error: 'Invalid or expired pagination cursor. Refresh the lead list.', status: 400 });
    expect((await list.GET(req('GET', undefined, undefined, url + '?pagination=cursor&cursor=bad'))).status).toBe(400);
    svc.listLeadPage.mockRejectedValueOnce(new Error('sensitive backend detail'));
    const response = await list.GET(req('GET', undefined, undefined, url + '?pagination=cursor'));
    expect(response.status).toBe(503); expect(await response.json()).toEqual({ error: 'Unable to read leads' });
  });
  it('forwards a booking-reference search term (q) to both list services and returns bookingReference', async () => {
    svc.getLeadSummary.mockResolvedValue({ total: 1 });
    svc.listLeads.mockResolvedValue({ ok: true, value: [{ id: ID, bookingReference: 'TAP-73325' }] });
    const unpaged = await list.GET(req('GET', undefined, undefined, url + '?q=TAP-73325'));
    expect(unpaged.status).toBe(200);
    expect(svc.listLeads).toHaveBeenCalledWith(expect.objectContaining({ q: 'TAP-73325' }));
    expect((await unpaged.json()).leads[0].bookingReference).toBe('TAP-73325');
    svc.listLeadPage.mockResolvedValue({ ok: true, value: { leads: [], pagination: {} } });
    expect((await list.GET(req('GET', undefined, undefined, url + '?pagination=cursor&q=TAP-73325'))).status).toBe(200);
    expect(svc.listLeadPage).toHaveBeenCalledWith(expect.objectContaining({ q: 'TAP-73325' }), undefined, 'u1');
  });
  it('returns bookingReference on the single-lead endpoint', async () => {
    svc.getLeadById.mockResolvedValue({ id: ID, bookingReference: 'TAP-73325' });
    const response = await one.GET(req('GET'), ctx);
    expect(response.status).toBe(200);
    expect((await response.json()).lead.bookingReference).toBe('TAP-73325');
  });
});
