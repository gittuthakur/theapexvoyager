import { afterEach, describe, expect, it, vi } from 'vitest';
import { isSameOriginRequest } from '@/lib/adminAuthShared';

const HOST = 'www.example.test';
const make = (headers: Record<string, string>) => new Request(`https://${HOST}/api/internal/x`, { method: 'POST', headers: { host: HOST, ...headers } });
const ORIGIN = `https://${HOST}`;

afterEach(() => vi.unstubAllEnvs());

describe('isSameOriginRequest — Origin + Fetch Metadata (production)', () => {
  it('accepts a valid same-origin Origin', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isSameOriginRequest(make({ origin: ORIGIN }))).toBe(true);
  });
  it('1. valid Origin + Sec-Fetch-Site: same-origin -> accepted', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isSameOriginRequest(make({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' }))).toBe(true);
  });
  it('2. valid Origin + Sec-Fetch-Site: cross-site -> refused', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isSameOriginRequest(make({ origin: ORIGIN, 'sec-fetch-site': 'cross-site' }))).toBe(false);
  });
  it('3. valid Origin + same-site / none / unknown / empty Fetch Metadata -> refused (contradictory for an exact-host Origin)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    for (const v of ['same-site', 'none', 'bogus', '', 'cross-site, same-origin']) expect(isSameOriginRequest(make({ origin: ORIGIN, 'sec-fetch-site': v })), v).toBe(false);
  });
  it('Fetch Metadata value is matched case-insensitively and trimmed for the accepted value only', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isSameOriginRequest(make({ origin: ORIGIN, 'sec-fetch-site': ' Same-Origin ' }))).toBe(true);
    expect(isSameOriginRequest(make({ origin: ORIGIN, 'sec-fetch-site': 'CROSS-SITE' }))).toBe(false);
  });
  it('4. cross-origin Origin -> refused, even with same-origin Fetch Metadata (Origin is never bypassed)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isSameOriginRequest(make({ origin: 'https://evil.example' }))).toBe(false);
    expect(isSameOriginRequest(make({ origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' }))).toBe(false);
    expect(isSameOriginRequest(make({ origin: `https://${HOST}.evil.example` }))).toBe(false);
  });
  it('production refuses an http:// Origin for the same host', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isSameOriginRequest(make({ origin: `http://${HOST}` }))).toBe(false);
  });
  it('5. missing Origin + Sec-Fetch-Site: same-origin -> accepted (unchanged)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isSameOriginRequest(make({ 'sec-fetch-site': 'same-origin' }))).toBe(true);
  });
  it('6. missing Origin + cross-site / same-site / none Fetch Metadata -> refused', () => {
    vi.stubEnv('NODE_ENV', 'production');
    for (const v of ['cross-site', 'same-site', 'none', 'junk']) expect(isSameOriginRequest(make({ 'sec-fetch-site': v })), v).toBe(false);
  });
  it('7. missing Origin + missing Fetch Metadata -> refused (unchanged)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isSameOriginRequest(make({}))).toBe(false);
  });
  it('8. malformed Origin -> refused', () => {
    vi.stubEnv('NODE_ENV', 'production');
    for (const o of ['not a url', 'null', '://', 'https://']) expect(isSameOriginRequest(make({ origin: o })), o).toBe(false);
    expect(isSameOriginRequest(make({ origin: 'not a url', 'sec-fetch-site': 'same-origin' }))).toBe(false);
  });
  it('refuses when there is no Host header', () => {
    const r = new Request('https://x.test/', { method: 'POST', headers: { origin: ORIGIN } });
    r.headers.delete('host');
    expect(isSameOriginRequest(r)).toBe(false);
  });
  it('development keeps accepting an http:// same-host Origin (local dev over http)', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(isSameOriginRequest(make({ origin: `http://${HOST}`, 'sec-fetch-site': 'same-origin' }))).toBe(true);
    expect(isSameOriginRequest(make({ origin: `http://${HOST}`, 'sec-fetch-site': 'cross-site' }))).toBe(false);
  });
});

describe('shared protection covers every Supplier Management and Quotation write handler', () => {
  it('each POST/PUT/PATCH/DELETE handler calls requireAdmin (which enforces isSameOriginRequest for state-changing methods)', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : n === 'route.ts' ? [p] : []; });
    const files = [...walk('app/api/internal/supplier-management'), ...walk('app/api/internal/quotations')];
    let handlers = 0;
    for (const f of files) {
      const parts = readFileSync(f, 'utf8').split(/export async function /).slice(1);
      for (const part of parts) {
        if (!/^(POST|PUT|PATCH|DELETE)\b/.test(part)) continue;
        handlers++;
        expect(part.slice(0, 600), `${f} ${part.slice(0, 6)}`).toContain('requireAdmin(');
      }
    }
    expect(handlers).toBeGreaterThanOrEqual(13);
    const guard = readFileSync('lib/adminGuard.ts', 'utf8');
    expect(guard).toMatch(/isStateChanging\(request\.method\) && !isSameOriginRequest\(request\)/);
  });
});
