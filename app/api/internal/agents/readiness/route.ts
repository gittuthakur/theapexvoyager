import { internalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { getIntegrationReadiness } from '@/lib/agents/integrationReadiness';

export const dynamic = 'force-dynamic';

/** Owner-only diagnostics. Returns configuration state and missing key NAMES, never secret values. */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  return internalJson({
    generatedAt: new Date().toISOString(),
    integrations: getIntegrationReadiness()
  });
}
