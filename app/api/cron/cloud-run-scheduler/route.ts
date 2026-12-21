import { NextResponse } from 'next/server';
import { POST as runWhatsAppFollowUps } from '../whatsapp-followups/route';
import { GET as refreshStays } from '../refresh-stays/route';
import { GET as runLeadAnalysis } from '../lead-analysis/route';
import { GET as runAgentTeam } from '../agent-team/route';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const TIME_ZONE = 'Asia/Kolkata';
const SCHEDULE_TIME_HEADER = 'x-cloudscheduler-scheduletime';

type ScheduledHandler = (request: Request) => Promise<Response>;

function getIndiaClock(value: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(value);
  const hour = parts.find((part) => part.type === 'hour')?.value;
  const minute = parts.find((part) => part.type === 'minute')?.value;
  if (!hour || !minute) throw new Error('Unable to determine scheduled time');
  return `${hour}:${minute}`;
}

async function invoke(
  handler: ScheduledHandler,
  path: string,
  method: 'GET' | 'POST',
  requestUrl: string,
  secret: string
): Promise<{ path: string; status: number }> {
  const internalRequest = new Request(new URL(path, requestUrl), {
    method,
    headers: { authorization: `Bearer ${secret}` }
  });
  const response = await handler(internalRequest);
  return { path, status: response.status };
}

/**
 * Single Cloud Scheduler entry point for the former Vercel schedules.
 *
 * Cloud Scheduler calls this every 30 minutes in Asia/Kolkata:
 * - WhatsApp follow-up checks: every invocation (30-minute cadence).
 * - Stays refresh: 08:30 IST (03:00 UTC, formerly vercel.json 0 3 * * *).
 * - Lead analysis: 10:00 IST (04:30 UTC, formerly 30 4 * * *).
 * - Agent team snapshot: 10:30 IST (05:00 UTC, formerly 0 5 * * *).
 *
 * The shared CRON_SECRET is checked before trusting the scheduler timestamp.
 * Cloud Scheduler delivers at-least-once, so the underlying handlers retain their
 * own database locks/claims; the WhatsApp follow-up service uses per-conversation
 * leases to prevent concurrent duplicate sends.
 */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }

  const scheduledAtRaw = request.headers.get(SCHEDULE_TIME_HEADER);
  if (!scheduledAtRaw) {
    return NextResponse.json({ error: 'Missing Cloud Scheduler schedule-time header' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const scheduledAt = new Date(scheduledAtRaw);
  if (Number.isNaN(scheduledAt.getTime())) {
    return NextResponse.json({ error: 'Invalid Cloud Scheduler schedule-time header' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const indiaTime = getIndiaClock(scheduledAt);
  const tasks: Array<{ path: string; method: 'GET' | 'POST'; handler: ScheduledHandler }> = [
    { path: '/api/cron/whatsapp-followups', method: 'POST', handler: runWhatsAppFollowUps }
  ];

  if (indiaTime === '08:30') {
    tasks.push({ path: '/api/cron/refresh-stays', method: 'GET', handler: refreshStays });
  } else if (indiaTime === '10:00') {
    tasks.push({ path: '/api/cron/lead-analysis', method: 'GET', handler: runLeadAnalysis });
  } else if (indiaTime === '10:30') {
    tasks.push({ path: '/api/cron/agent-team', method: 'GET', handler: runAgentTeam });
  }

  const results: Array<{ path: string; status: number }> = [];
  for (const task of tasks) {
    try {
      results.push(await invoke(task.handler, task.path, task.method, request.url, secret));
    } catch {
      results.push({ path: task.path, status: 500 });
    }
  }

  const ok = results.every((result) => result.status >= 200 && result.status < 300);
  return NextResponse.json({
    ok,
    scheduledAt: scheduledAt.toISOString(),
    timezone: TIME_ZONE,
    indiaTime,
    results
  }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
