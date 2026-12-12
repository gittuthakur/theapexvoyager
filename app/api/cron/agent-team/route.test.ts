import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runAgentTeamMock = vi.hoisted(() => vi.fn());
vi.mock('@/services/agents/agentTeam.service', () => ({ runAgentTeam: runAgentTeamMock }));

const { GET } = await import('./route');

function request(secret?: string, query = '') {
  return new Request(\`http://localhost/api/cron/agent-team\${query}\`, {
    headers: secret !== undefined ? { authorization: \`Bearer \${secret}\` } : {}
  });
}

beforeEach(() => {
  runAgentTeamMock.mockReset();
  vi.stubEnv('CRON_SECRET', 'daily-test-secret');
});
afterEach(() => vi.unstubAllEnvs());

describe('GET /api/cron/agent-team', () => {
  it('fails closed when missing or incorrect authorization is supplied', async () => {
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request('wrong'))).status).toBe(401);
    expect(runAgentTeamMock).not.toHaveBeenCalled();
  });

  it('requires the Authorization header; a query-string secret is rejected', async () => {
    const response = await GET(request(undefined, '?secret=daily-test-secret'));
    expect(response.status).toBe(401);
    expect(runAgentTeamMock).not.toHaveBeenCalled();
  });

  it('fails closed when CRON_SECRET is not configured', async () => {
    vi.stubEnv('CRON_SECRET', '');
    const response = await GET(request(''));
    expect(response.status).toBe(401);
    expect(runAgentTeamMock).not.toHaveBeenCalled();
  });

  it('runs one aggregate snapshot and returns counts only', async () => {
    runAgentTeamMock.mockResolvedValue({
      generatedAt: '2026-12-12T05:00:00.000Z',
      agents: Array.from({ length: 7 }, (_, i) => ({ id: String(i) })),
      priorityTasks: [{ id: 'first' }, { id: 'second' }],
      summary: 'aggregate snapshot',
      metrics: { bookingFunnel: { paymentVerificationIntegrated: false } }
    });
    const response = await GET(request('daily-test-secret'));
    expect(response.status).toBe(200);
    expect(runAgentTeamMock).toHaveBeenCalledTimes(1);
    expect(runAgentTeamMock).toHaveBeenCalledWith('daily-scheduled-agent-team');
    const body = await response.json();
    expect(body).toMatchObject({ ok: true, agents: 7, priorityTasks: 2, paymentVerificationIntegrated: false });
    expect(JSON.stringify(body)).not.toContain('daily-test-secret');
  });

  it('returns a safe 503 when analysis fails', async () => {
    runAgentTeamMock.mockRejectedValue(new Error('database unavailable'));
    const response = await GET(request('daily-test-secret'));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, error: 'Agent team analysis unavailable' });
  });
});
