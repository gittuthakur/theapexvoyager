import { readWhatsAppCloudConfig, isWhatsAppSendingReady } from '@/lib/whatsappCloud/config';
import { sendWhatsAppText } from '@/lib/whatsappCloud/client';
import { WhatsAppConversation } from '@/models/WhatsAppConversation';

export async function sendDueWhatsAppFollowUps(now = new Date(), limit = 25): Promise<{ sent: number; skipped: number; failed: number }> {
  const config = readWhatsAppCloudConfig();
  if (!isWhatsAppSendingReady(config)) return { sent: 0, skipped: 0, failed: 0 };
  const due = await WhatsAppConversation.find({
    optedOut: false,
    stage: { $in: ['DISCOVERY', 'OPTIONS_SENT'] },
    followUpStep: { $lt: 2 },
    nextFollowUpAt: { $lte: now },
    serviceWindowExpiresAt: { $gt: now }
  }).sort({ nextFollowUpAt: 1 }).limit(Math.min(Math.max(limit, 1), 25));
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const conversation of due) {
    if (!/^\d{7,15}$/.test(conversation.waId)) {
      skipped += 1;
      continue;
    }
    const step = conversation.followUpStep;
    const body = conversation.stage === 'OPTIONS_SENT'
      ? 'Namaste! Kya aapko bheje gaye journey options mein se koi package pasand aaya? Option number ya package ka exact naam bhej dein. Pricing hamari team manually share karegi.'
      : 'Namaste! The Apex Voyager mein aapki trip planning continue karne ke liye pooch raha hoon—destination, travel month aur travellers ki sankhya bhej dein. Hamari team zaroor madad karegi.';
    try {
      await sendWhatsAppText(config, conversation.waId, body);
      conversation.lastOutboundAt = now;
      conversation.followUpStep = step + 1;
      conversation.nextFollowUpAt = step === 0 && conversation.lastInboundAt
        ? new Date(conversation.lastInboundAt.getTime() + 8 * 60 * 60 * 1000)
        : undefined;
      conversation.history = [...(conversation.history ?? []), { role: 'assistant', content: body, at: now }].slice(-12) as never;
      await conversation.save();
      sent += 1;
    } catch {
      failed += 1;
    }
  }
  return { sent, skipped, failed };
}
