import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => ({
  whatsapp: vi.fn(),
  refresh: vi.fn(),
  leadAnalysis: vi.fn(),
  agentTeam: vi.fn()
}));

vi.mock('../whatsapp-followups/route', () => ({ POST: handlers.whatsapp }));
vi.mock('../refresh-stays/route', () => ({ GET: handlers.refresh }));
vi.mock('../lead-analysis/route', () => ({ GET: handlers.leadAnalysis }));
vi.mock('../agent-team/route', () => ({ GET: handlers.agentTeam }));

import { POST } from './route';

const SECRET = 'test-cron-secret-12345678901234567890';
const previousSecret = process.env.CRON_SECRET;

function scheduledRequest(utc: string, authorization = `Bearer ${SECRET}`) {
  return new Request('https://apex.example/api/cron/cloud-run-scheduler', {
    method: 'POST',
    headers: {
      authorization,
      'x-cloudscheduler-scheduletime': utc
    }
  });
}

beforeEach(() => {
  process.env.CRON_SECRET = SECRET;
  vi.resetAllMocks();
  for (const handler of Object.values(handlers)) {
    handler.mockResolvedValue(new Response(null, { status: 204 }));
  }
});

afterEach(() => {
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
});

describe('Cloud Run scheduler dispatcher', () => {
  it('rejects unauthorized calls before invoking any scheduled handler', async () => {
    const response = await POST(scheduledRequest('2026-12-21T03:00:00Z', 'Bearer wrong'));
    expect(response.status).toBe(401);
    expect(handlers.whatsapp).not.toHaveBeenCalled();
    expect(handlers.refresh).not.toHaveBeenCalled();
  });

  it('requires a valid Cloud Scheduler schedule-time header', async () => {
    const missing = await POST(new Request('https://apex.example/api/cron/cloud-run-scheduler', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}` }
    }));
    expect(missing.status).toBe(400);

    const invalid = await POST(scheduledRequest('not-a-date'));
    expect(invalid.status).toBe(400);
    expect(handlers.whatsapp).not.toHaveBeenCalled();
  });

  it('runs WhatsApp follow-ups on every half-hour tick and stays refresh at 08:30 India time', async () => {
    const response = await POST(scheduledRequest('2026-12-21T03:00:00Z'));
    expect(response.status).toBe(200);
    expect(handlers.whatsapp).toHaveBeenCalledTimes(1);
    expect(handlers.refresh).toHaveBeenCalledTimes(1);
    expect(handlers.leadAnalysis).not.toHaveBeenCalled();
    expect(handlers.agentTeam).not.toHaveBeenCalled();
    expect(handlers.whatsapp.mock.calls[0][0].method).toBe('POST');
    expect(handlers.refresh.mock.calls[0][0].method).toBe('GET');
    expect(handlers.refresh.mock.calls[0][0].headers.get('authorization')).toBe(`Bearer ${SECRET}`);
  });

  it('runs lead analysis at 10:00 India time and agent snapshot at 10:30 India time', async () => {
    const lead = await POST(scheduledRequest('2026-12-21T04:30:00Z'));
    const agent = await POST(scheduledRequest('2026-12-21T05:00:00Z'));
    expect(lead.status).toBe(200);
    expect(agent.status).toBe(200);
    expect(handlers.leadAnalysis).toHaveBeenCalledTimes(1);
    expect(handlers.agentTeam).toHaveBeenCalledTimes(1);
    expect(handlers.whatsapp).toHaveBeenCalledTimes(2);
  });

  it('does not run a daily task on other half-hour ticks', async () => {
    const response = await POST(scheduledRequest('2026-12-21T03:30:00Z'));
    expect(response.status).toBe(200);
    expect(handlers.whatsapp).toHaveBeenCalledTimes(1);
    expect(handlers.refresh).not.toHaveBeenCalled();
    expect(handlers.leadAnalysis).not.toHaveBeenCalled();
    expect(handlers.agentTeam).not.toHaveBeenCalled();
  });

  it('reports a task failure without skipping the remaining scheduled handlers', async () => {
    handlers.whatsapp.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const response = await POST(scheduledRequest('2026-12-21T03:00:00Z'));
    expect(response.status).toBe(503);
    expect(handlers.whatsapp).toHaveBeenCalledTimes(1);
    expect(handlers.refresh).toHaveBeenCalledTimes(1);
  });
});
