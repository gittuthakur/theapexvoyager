import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MODEL_TIMEOUT_MS } from '@/lib/assistant/openai';
import { PER_LEAD_WORST_CASE_MS, SWEEP_BUDGET_MS, SWEEP_DEFAULT_BATCH, SWEEP_MAX_BATCH } from '@/services/leads/leadAnalysis.service';

/**
 * Static ratchets for the two operational guarantees around the Apex AI Lead Agent. They read source text on purpose: a Next route
 * segment config and a script's call options cannot be exercised through imports, and a later edit that drops either must fail CI.
 */
const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const maxDuration = (p: string): number | undefined => { const m = /export const maxDuration\s*=\s*(\d+)\s*;/.exec(read(p)); return m ? Number(m[1]) : undefined; };
const walk = (dir: string): string[] => readdirSync(join(root, dir)).flatMap(name => { const rel = `${dir}/${name}`; return statSync(join(root, rel)).isDirectory() ? walk(rel) : [rel]; });

describe('function duration budgets', () => {
  // Every route whose request can create an auto-analysable (website / Meta) lead and therefore registers the after() analysis.
  const afterRoutes = ['app/api/booking-requests/route.ts', 'app/api/inquiries/route.ts', 'app/api/contact/route.ts', 'app/api/assistant/enquiry/route.ts', 'app/api/webhooks/meta-leads/route.ts'];
  const worstCaseAfter = PER_LEAD_WORST_CASE_MS;

  it('the per-lead worst case really covers the provider timeout plus database round-trips', () => {
    expect(PER_LEAD_WORST_CASE_MS).toBeGreaterThanOrEqual(MODEL_TIMEOUT_MS + 3_000);
  });
  it.each(afterRoutes)('%s declares an explicit maxDuration that fits an after() analysis', p => {
    const d = maxDuration(p);
    expect(d).toBeDefined();
    expect(d! * 1000).toBeGreaterThan(worstCaseAfter);
    expect(d).toBeLessThanOrEqual(60); // also valid on a plan without Fluid Compute
  });
  it('the Meta webhook keeps its existing 30s declaration', () => expect(maxDuration('app/api/webhooks/meta-leads/route.ts')).toBe(30));
  it('lead-events only creates WHATSAPP_CLICK leads, which are never analysed, so it registers no after() analysis', () => {
    const kinds = [...read('lib/leadEvents.ts').matchAll(/captureKind:\s*'([A-Z_]+)'/g)].map(m => m[1]);
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds.every(k => k === 'WHATSAPP_CLICK')).toBe(true);
  });
  it('OWNER manual re-analysis declares maxDuration >= one provider call plus overhead', () => {
    const d = maxDuration('app/api/internal/leads/[id]/route.ts');
    expect(d).toBeDefined();
    expect(d! * 1000).toBeGreaterThanOrEqual(PER_LEAD_WORST_CASE_MS);
  });
  it('the cron route literal equals the sweep budget, and the batch is sequential, conservative and time-guarded', () => {
    expect(maxDuration('app/api/cron/lead-analysis/route.ts')! * 1000).toBe(SWEEP_BUDGET_MS);
    expect(SWEEP_DEFAULT_BATCH).toBe(25);
    expect(SWEEP_MAX_BATCH).toBe(25);
    const route = read('app/api/cron/lead-analysis/route.ts');
    expect(route).toContain('SWEEP_DEFAULT_BATCH');
    expect(route).toContain('SWEEP_BUDGET_MS');
    const svc = read('services/leads/leadAnalysis.service.ts');
    expect(svc).toContain('perLeadWorstCaseMs > budgetMs'); // a lead is never started if it could outlive the function
    expect(svc).toContain('isLeadAgentReady(config) ? PER_LEAD_WORST_CASE_MS : RULES_PER_LEAD_WORST_CASE_MS'); // local-only mode gets a bounded faster path; AI mode keeps provider timeout headroom
    expect(svc).not.toMatch(/Promise\.all\([^)]*runLeadAnalysis/); // strictly sequential: no concurrent provider calls from the sweep
  });
  it('even a sweep that starts its last lead at the guard limit finishes inside the function duration', () => {
    const lastStart = SWEEP_BUDGET_MS - PER_LEAD_WORST_CASE_MS; // the latest elapsed time at which the guard still starts a lead
    expect(lastStart + PER_LEAD_WORST_CASE_MS).toBeLessThanOrEqual(maxDuration('app/api/cron/lead-analysis/route.ts')! * 1000);
  });
});

describe('historical imports can never queue AI analysis', () => {
  const scripts = walk('scripts').filter(p => /\.(ts|mjs|js|cjs)$/.test(p) && !/\.test\./.test(p));
  const callers = scripts.filter(p => /\b(createLead|captureLead)\s*\(/.test(read(p)));

  it('finds the two known historical import scripts', () => {
    expect(callers.map(p => relative('scripts', p).replace(/\\/g, '/')).sort()).toEqual(['backfillLeadsFromLegacy.ts', 'metaLeadsHistoricalImport.ts']);
  });
  it.each(['scripts/backfillLeadsFromLegacy.ts', 'scripts/metaLeadsHistoricalImport.ts'])('%s passes skipAiAnalysis: true on every call', p => {
    const src = read(p);
    const calls = [...src.matchAll(/\b(?:createLead|captureLead)\s*\(([^;]*)\);?/g)];
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) expect(c[0]).toMatch(/skipAiAnalysis:\s*true/);
  });
  it('any future script that calls createLead/captureLead must opt out too', () => {
    for (const p of callers) for (const c of read(p).matchAll(/\b(?:createLead|captureLead)\s*\(([^;]*)\);?/g)) expect(c[0], p).toMatch(/skipAiAnalysis:\s*true/);
  });
});
