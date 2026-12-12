import { NextResponse } from 'next/server';
import { runAgentTeam } from '@/services/agents/agentTeam.service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Read-only daily business snapshot. Only the aggregate AgentRun report is persisted. */
function isAuthorizedCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return request.headers.get('authorization') === \`Bearer \${secret}\`;
}

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }

  try {
    const report = await runAgentTeam('daily-scheduled-agent-team');
    return NextResponse.json({
      ok: true,
      generatedAt: report.generatedAt,
      agents: report.agents.length,
      priorityTasks: report.priorityTasks.length,
      summary: report.summary,
      paymentVerificationIntegrated: report.metrics.bookingFunnel.paymentVerificationIntegrated
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false, error: 'Agent team analysis unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
