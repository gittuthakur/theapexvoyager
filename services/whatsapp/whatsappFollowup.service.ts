import { randomBytes } from 'node:crypto';
import { connectDB } from '@/lib/mongodb';
import { readWhatsAppCloudConfig, isWhatsAppSendingReady } from '@/lib/whatsappCloud/config';
import { sendWhatsAppText } from '@/lib/whatsappCloud/client';
import { WhatsAppConversation } from '@/models/WhatsAppConversation';

const FOLLOW_UP_LEASE_MS = 2 * 60_000;

export async function sendDueWhatsAppFollowUps(now = new Date(), limit = 25): Promise<{ sent: number; skipped: number; failed: number }> {
  const config = readWhatsAppCloudConfig();
  if (!isWhatsAppSendingReady(config)) return { sent: 0, skipped: 0, failed: 0 };
  await connectDB();
  await WhatsAppConversation.init();
  const due = await WhatsAppConversation.find({
    optedOut: false,
    $or: [{ routingStatus: 'CUSTOMER' }, { routingStatus: { $exists: false }, leadId: { $exists: true } }],
    stage: { $in: ['DISCOVERY', 'OPTIONS_SENT'] },
    followUpStep: { $lt: 1 },
    nextFollowUpAt: { $lte: now },
    serviceWindowExpiresAt: { $gt: now }
  }).sort({ nextFollowUpAt: 1 }).limit(Math.min(Math.max(limit, 1), 25));
  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const candidate of due) {
    const token = randomBytes(16).toString('hex');
    const claimed = await WhatsAppConversation.findOneAndUpdate(
      {
        _id: candidate._id,
        optedOut: false,
        $and: [
          { $or: [{ routingStatus: 'CUSTOMER' }, { routingStatus: { $exists: false }, leadId: { $exists: true } }] },
          { $or: [{ followUpLockedUntil: { $exists: false } }, { followUpLockedUntil: { $lte: now } }] }
        ],
        stage: { $in: ['DISCOVERY', 'OPTIONS_SENT'] },
        followUpStep: { $lt: 1 },
        nextFollowUpAt: { $lte: now },
        serviceWindowExpiresAt: { $gt: now }
      },
      { $set: { followUpLockToken: token, followUpLockedUntil: new Date(now.getTime() + FOLLOW_UP_LEASE_MS) } },
      { returnDocument: 'after' }
    );
    if (!claimed) {
      skipped += 1;
      continue;
    }

    const step = claimed.followUpStep;
    const body = claimed.stage === 'OPTIONS_SENT'
      ? 'Namaste! Kya aapko bheje gaye journey options mein se koi package pasand aaya? Option number ya package ka exact naam bhej dein. Pricing hamari team manually share karegi.'
      : 'Namaste! The Apex Voyager mein aapki trip enquiry par follow-up kar raha hoon. Kya aap apni planning continue karna chahenge? Aap bachi hui travel detail ya package ka naam yahin reply kar sakte hain.';
    try {
      await sendWhatsAppText(config, claimed.waId, body);
      await WhatsAppConversation.updateOne(
        { _id: claimed._id, followUpLockToken: token },
        {
          $set: { lastOutboundAt: now, followUpStep: step + 1 },
          $unset: { nextFollowUpAt: 1, followUpLockToken: 1, followUpLockedUntil: 1 },
          $push: { history: { $each: [{ role: 'assistant', content: body, at: now }], $slice: -12 } }
        }
      );
      sent += 1;
    } catch {
      await WhatsAppConversation.updateOne(
        { _id: claimed._id, followUpLockToken: token },
        { $unset: { followUpLockToken: 1, followUpLockedUntil: 1 } }
      ).catch(() => {});
      failed += 1;
    }
  }
  return { sent, skipped, failed };
}
