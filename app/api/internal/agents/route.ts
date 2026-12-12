import { internalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { getAgentRunHistory, runAgentTeam } from '@/services/agents/agentTeam.service';

export const dynamic = 'force-dynamic';

/** Owner-only agent control room. GET returns saved aggregate reports; POST runs the read-only agent team. */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    return internalJson({ runs: await getAgentRunHistory(10) }, 200, { 'Cache-Control': 'private, no-store' });
  } catch {
    return internalJson({ error: 'Unable to load agent reports' }, 503);
  }
}

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const report = await runAgentTeam(auth.identity.email);
    return internalJson({ report }, 201, { 'Cache-Control': 'private, no-store' });
  } catch {
    return internalJson({ error: 'Unable to run the agent team. Please retry after checking the database connection.' }, 503);
  }
}
