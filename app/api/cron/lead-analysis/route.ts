import { NextResponse } from 'next/server';
import { SWEEP_BUDGET_MS, SWEEP_DEFAULT_BATCH, sweepLeadAnalyses } from '@/services/leads/leadAnalysis.service';

export const dynamic = 'force-dynamic';
// Next needs a literal here; lib/leadAgent/routeBudget.test.ts pins it to SWEEP_BUDGET_MS.
export const maxDuration = 60;

// Recovery sweep for the Apex AI Lead Agent: analyses any lead still PENDING (or FAILED with retries left, or whose worker died)
// after the immediate post-response attempt. Same shared-secret scheme as /api/cron/refresh-stays: Authorization header only, fail
// closed when CRON_SECRET is unset, nothing sensitive in the response (counts only).
function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return request.headers.get('authorization') === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await sweepLeadAnalyses({ limit: SWEEP_DEFAULT_BATCH, budgetMs: SWEEP_BUDGET_MS })) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
