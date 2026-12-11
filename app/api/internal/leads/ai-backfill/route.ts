import { internalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { backfillUnanalysedLeadAnalyses } from '@/services/leads/leadAnalysis.service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Owner-only CRM action. Processes up to 25 old website/Meta form leads per call
 * using deterministic rules mode; no OpenAI call, no customer message, and no
 * changes to the lead's sales status, priority, quote or booking reference.
 */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const result = await backfillUnanalysedLeadAnalyses({ limit: 25 });
    if (!result.enabled) return internalJson({ error: 'Enable zero-cost rules mode before processing the historical lead backlog.' }, 503);
    return internalJson(result);
  } catch {
    return internalJson({ error: 'Unable to process the lead analysis backlog.' }, 503);
  }
}
