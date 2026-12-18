import { internalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { connectDB } from '@/lib/mongodb';
import { WhatsAppConversation } from '@/models/WhatsAppConversation';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireAdmin(request, ['OWNER']);
  if ('response' in auth) return auth.response;
  try {
    await connectDB();
    const rows = await WhatsAppConversation.find({
      routingStatus: 'REVIEW',
      reviewedAt: { $exists: false },
      stage: { $ne: 'STOPPED' }
    }).sort({ updatedAt: -1 }).limit(50).lean();

    const items = rows.map(row => {
      const latest = [...(row.history ?? [])].reverse().find(item => item.role === 'user');
      return {
        waId: row.waId,
        profileName: row.profileName ?? 'Unknown WhatsApp contact',
        message: latest?.content ?? '',
        receivedAt: row.lastInboundAt?.toISOString?.() ?? row.updatedAt?.toISOString?.() ?? null,
        reason: row.routingReason ?? 'intent_unclear'
      };
    });
    return internalJson({ items });
  } catch {
    return internalJson({ error: 'Unable to load WhatsApp messages for owner review' }, 503);
  }
}

export async function POST(request: Request) {
  const auth = await requireAdmin(request, ['OWNER']);
  if ('response' in auth) return auth.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return internalJson({ error: 'Invalid request' }, 400);
  }
  if (!body || typeof body !== 'object') return internalJson({ error: 'Invalid request' }, 400);
  const value = body as Record<string, unknown>;
  const waId = typeof value.waId === 'string' ? value.waId.replace(/\D/g, '') : '';
  const action = value.action;
  if (!/^\d{7,15}$/.test(waId) || (action !== 'approve' && action !== 'dismiss')) {
    return internalJson({ error: 'Invalid review action' }, 400);
  }

  try {
    await connectDB();
    const update = action === 'approve'
      ? {
          $set: { routingStatus: 'CUSTOMER', routingReason: 'owner_approved', reviewedAt: new Date(), stage: 'DISCOVERY', optedOut: false },
          $unset: { nextFollowUpAt: 1, followUpLockToken: 1, followUpLockedUntil: 1 }
        }
      : {
          $set: { routingStatus: 'DISMISSED', routingReason: 'owner_dismissed', reviewedAt: new Date(), stage: 'STOPPED' },
          $unset: { nextFollowUpAt: 1, followUpLockToken: 1, followUpLockedUntil: 1 }
        };
    const result = await WhatsAppConversation.updateOne(
      { waId, routingStatus: 'REVIEW', reviewedAt: { $exists: false } },
      update
    );
    if (!result.matchedCount) return internalJson({ error: 'Review item not found' }, 404);
    return internalJson({ ok: true, action });
  } catch {
    return internalJson({ error: 'Unable to update WhatsApp review item' }, 503);
  }
}
