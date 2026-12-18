import { connectDB } from '@/lib/mongodb';
import { readWhatsAppCloudConfig, isWhatsAppSendingReady } from '@/lib/whatsappCloud/config';
import { sendWhatsAppText } from '@/lib/whatsappCloud/client';
import { resolveWhatsAppPhoneNumberId, WhatsAppPhoneNumberResolutionError } from '@/lib/whatsappCloud/phoneNumber';
import { buildWhatsAppRuleAnswer, getWhatsAppActiveTripConversationHistory } from '@/lib/whatsappCloud/rules';
import { naturalizeWhatsAppReply } from '@/lib/whatsappCloud/naturalReply';
import { classifyWhatsAppInbound, isWhatsAppTripFieldReply } from '@/lib/whatsappCloud/routing';
import { buildWhatsAppSmallTalkReply } from '@/lib/whatsappCloud/smallTalk';
import { firstCustomerThankYouText, shouldSendFirstCustomerThankYou } from '@/lib/whatsappCloud/welcome';
import type { WhatsAppReferral } from '@/lib/metaWhatsAppReferral';
import { sanitizeStoredWhatsAppReferral } from '@/lib/metaWhatsAppReferral';
import { getAllPackages } from '@/lib/packages';
import { captureLead } from '@/services/leads/lead.service';
import { Lead } from '@/models/Lead';
import { WhatsAppConversation, type WhatsAppConversationDocument, type WhatsAppOfferedPackage } from '@/models/WhatsAppConversation';
import { WhatsAppInboundEvent } from '@/models/WhatsAppInboundEvent';

const APP_URL = 'https://www.theapexvoyager.in';
const EVENT_LEASE_MS = 2 * 60_000;
const HISTORY_LIMIT = 12;
const STOP_WORDS = new Set(['stop', 'unsubscribe', 'cancel', 'end', 'quit', 'pause']);
const START_WORDS = new Set(['start', 'resume']);

function cleanMessage(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2000);
}

function addHistory(conversation: WhatsAppConversationDocument, role: 'user' | 'assistant', content: string): void {
  conversation.history = [...(conversation.history ?? []), { role, content: cleanMessage(content), at: new Date() }].slice(-HISTORY_LIMIT) as never;
}

function selectionFrom(text: string, packages: WhatsAppOfferedPackage[]): WhatsAppOfferedPackage | undefined {
  const value = text.trim().toLowerCase();
  if (!value) return undefined;
  const index = /^(?:(?:option|package|journey|number)\s*)?#?\s*([1-3])(?:st|nd|rd)?\.?$/.exec(value);
  if (index) return packages[Number(index[1]) - 1];
  const wordIndex: Record<string, number> = {
    first: 1, 'first one': 1, 'first option': 1, pehla: 1, pehli: 1, 'पहला': 1, 'पहली': 1,
    second: 2, 'second one': 2, 'second option': 2, doosra: 2, dusra: 2, doosri: 2, 'दूसरा': 2, 'दूसरी': 2,
    third: 3, 'third one': 3, 'third option': 3, teesra: 3, teesri: 3, 'तीसरा': 3, 'तीसरी': 3
  };
  const ordinal = wordIndex[value];
  if (ordinal) return packages[ordinal - 1];
  return packages.find((item) => value === item.slug.toLowerCase() || value === item.name.toLowerCase());
}

async function ensureConversation(waId: string, phoneNumberId: string, profileName?: string): Promise<WhatsAppConversationDocument> {
  await connectDB();
  await WhatsAppConversation.init();
  try {
    const result = await WhatsAppConversation.findOneAndUpdate(
      { waId },
      { $setOnInsert: { waId, phoneNumberId, routingStatus: 'REVIEW', stage: 'DISCOVERY', history: [], offeredPackages: [], followUpStep: 0, optedOut: false }, ...(profileName ? { $set: { profileName } } : {}) },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    if (result) return result;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  const existing = await WhatsAppConversation.findOne({ waId });
  if (!existing) throw new Error('WHATSAPP_CONVERSATION_UNAVAILABLE');
  if (profileName && !existing.profileName) existing.profileName = profileName;
  return existing;
}

async function ensureLead(conversation: WhatsAppConversationDocument, waId: string, message: string, referral?: WhatsAppReferral): Promise<string> {
  if (conversation.leadId) return conversation.leadId;
  const created = await captureLead({
    name: conversation.profileName,
    phone: '+' + waId,
    whatsappNumber: '+' + waId,
    leadType: 'GENERAL',
    captureKind: 'WHATSAPP_CHAT',
    message: cleanMessage(message),
    attribution: { source: 'whatsapp', sourceDetail: referral ? 'meta-click-to-whatsapp' : 'whatsapp-cloud-api' }
  }, 'whatsapp-cloud');
  if (!created.ok) throw new Error('WHATSAPP_LEAD_SAVE_FAILED');
  conversation.leadId = String(created.value.lead._id);
  return conversation.leadId;
}

async function syncLead(leadId: string, patch: Record<string, unknown>, eventText: string, actor = 'whatsapp-ai', type: 'WHATSAPP_ASSISTANT' | 'WHATSAPP_MESSAGE' = 'WHATSAPP_ASSISTANT'): Promise<void> {
  const allowed = new Set(['destination', 'journeySlug', 'leadType', 'status', 'adults', 'children', 'budget', 'duration', 'whatsappReferral']);
  const safePatch = Object.fromEntries(Object.entries(patch).filter(([key, value]) => allowed.has(key) && value !== undefined && value !== null));
  if (Object.prototype.hasOwnProperty.call(safePatch, 'whatsappReferral')) {
    const cleanReferral = sanitizeStoredWhatsAppReferral(safePatch.whatsappReferral);
    if (cleanReferral) safePatch.whatsappReferral = cleanReferral;
    else delete safePatch.whatsappReferral;
  }
  await connectDB();
  await Lead.updateOne(
    { _id: leadId },
    { ...(Object.keys(safePatch).length ? { $set: safePatch } : {}), $push: { events: { $each: [{ at: new Date(), type, actor, text: eventText.slice(0, 500) }], $slice: -300 } } }
  );
}

interface AssistantAnswer {
  text: string;
  packages: WhatsAppOfferedPackage[];
  handoff: boolean;
  leadPatch: Record<string, unknown>;
  prefill: { travellers?: number; month?: string };
}

/**
 * WhatsApp sales discovery is deliberately deterministic and zero-LLM-cost.
 * Published journeys come from getAllPackages(); pricing and live availability are
 * never inferred here and remain an owner-confirmed step.
 */
async function askAssistant(history: WhatsAppConversationDocument['history']): Promise<AssistantAnswer> {
  const publishedPackages = await getAllPackages({ maxTimeMS: 3000 });
  const result = buildWhatsAppRuleAnswer(history, publishedPackages);
  const offered: WhatsAppOfferedPackage[] = result.packages.map((pkg) => ({
    slug: pkg.slug,
    name: pkg.name,
    destination: pkg.destination,
    duration: pkg.duration,
    url: APP_URL + '/journeys/' + encodeURIComponent(pkg.slug)
  }));
  return {
    text: await naturalizeWhatsAppReply(
      getWhatsAppActiveTripConversationHistory(history),
      result.text,
      result.packages,
      undefined,
      result.preferences
    ),
    packages: offered,
    handoff: result.handoff,
    leadPatch: {
      destination: result.preferences.destination,
      adults: result.preferences.adults,
      children: result.preferences.children
    },
    prefill: {
      travellers: result.preferences.travellers,
      month: result.preferences.monthYear
    }
  };
}

async function claimInbound(messageId: string): Promise<boolean> {
  await connectDB();
  await WhatsAppInboundEvent.init();
  const now = new Date();
  try {
    await WhatsAppInboundEvent.create({
      messageId,
      status: 'PROCESSING',
      attempts: 1,
      lockedUntil: new Date(now.getTime() + EVENT_LEASE_MS),
      expireAt: new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000)
    });
    return true;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  const existing = await WhatsAppInboundEvent.findOne({ messageId });
  if (!existing || existing.status === 'SENT' || (existing.status === 'PROCESSING' && existing.lockedUntil && existing.lockedUntil > now)) return false;
  const claimed = await WhatsAppInboundEvent.findOneAndUpdate(
    { messageId, $or: [{ status: 'FAILED' }, { status: 'PROCESSING', lockedUntil: { $lte: now } }, { status: 'PROCESSING', lockedUntil: { $exists: false } }] },
    { $set: { status: 'PROCESSING', lockedUntil: new Date(now.getTime() + EVENT_LEASE_MS) }, $inc: { attempts: 1 } },
    { new: true }
  );
  return Boolean(claimed);
}

async function finishInbound(messageId: string, status: 'SENT' | 'FAILED'): Promise<void> {
  await WhatsAppInboundEvent.updateOne({ messageId }, { $set: { status, lockedUntil: null } });
}

async function deliver(conversation: WhatsAppConversationDocument, to: string, text: string): Promise<void> {
  const config = readWhatsAppCloudConfig();
  if (!isWhatsAppSendingReady(config)) throw new Error('WHATSAPP_NOT_READY');
  await sendWhatsAppText(config, to, text);
  if (conversation.leadId) {
    await syncLead(conversation.leadId, {}, 'AI reply sent: ' + text, 'whatsapp-ai', 'WHATSAPP_ASSISTANT').catch(() => {});
  }
  addHistory(conversation, 'assistant', text);
  conversation.lastOutboundAt = new Date();
  await conversation.save();
}

export async function processWhatsAppInbound(input: {
  id: string; from: string; phoneNumberId: string; text: string; profileName?: string; referral?: WhatsAppReferral;
}): Promise<'processed' | 'duplicate' | 'ignored' | 'reviewed'> {
  if (!input.id || !/^\d{7,15}$/.test(input.from)) return 'ignored';
  const config = readWhatsAppCloudConfig();
  if (!isWhatsAppSendingReady(config)) return 'ignored';
  let expectedPhoneNumberId: string;
  try {
    expectedPhoneNumberId = await resolveWhatsAppPhoneNumberId(config);
  } catch (error) {
    const code = error instanceof WhatsAppPhoneNumberResolutionError ? error.code : 'UNKNOWN';
    console.error('[whatsapp-cloud] inbound phone-number verification failed', { code });
    return 'ignored';
  }
  if (input.phoneNumberId !== expectedPhoneNumberId) return 'ignored';
  if (!(await claimInbound(input.id))) return 'duplicate';

  try {
    const text = cleanMessage(input.text);
    const command = text.toLowerCase();
    const existingContact = await WhatsAppConversation.findOne({ waId: input.from }).select('routingStatus leadId stage optedOut').lean();
    if (existingContact?.routingStatus === 'PERSONAL') {
      await finishInbound(input.id, 'SENT');
      return 'ignored';
    }
    const isControlCommand = STOP_WORDS.has(command) || START_WORDS.has(command);
    let routing = isControlCommand
      ? { route: 'CUSTOMER' as const, reason: 'customer_control_command' }
      : classifyWhatsAppInbound({ from: input.from, text });

    // Short answers such as "June 2027", "2 adults" or "Option 1" are meaningful
    // only within an already-approved active customer conversation. Never use this
    // shortcut for new/unknown contacts, personal contacts, opted-out users or handoffs.
    if (
      routing.route === 'REVIEW' &&
      existingContact?.routingStatus === 'CUSTOMER' &&
      existingContact.leadId &&
      !existingContact.optedOut &&
      (existingContact.stage === 'DISCOVERY' || existingContact.stage === 'OPTIONS_SENT') &&
      isWhatsAppTripFieldReply(text, existingContact.stage)
    ) {
      routing = { route: 'CUSTOMER', reason: 'active_trip_field_reply' };
    }

    // Personal contacts, marketing broadcasts and transactional notifications never enter
    // the AI/CRM lead path. No message content or phone number is written to logs.
    if (routing.route === 'PERSONAL') {
      const personalConversation = await ensureConversation(input.from, input.phoneNumberId, input.profileName);
      personalConversation.routingStatus = 'PERSONAL';
      personalConversation.routingReason = 'personal_contact_allowlist';
      personalConversation.reviewedAt = new Date();
      personalConversation.stage = 'STOPPED';
      personalConversation.nextFollowUpAt = undefined;
      await personalConversation.save();
      await finishInbound(input.id, 'SENT');
      return 'ignored';
    }
    if (routing.route === 'PROMOTIONAL' || routing.route === 'SYSTEM') {
      console.info('[whatsapp-cloud] inbound message suppressed by routing policy', {
        route: routing.route,
        reason: routing.reason
      });
      await finishInbound(input.id, 'SENT');
      return 'ignored';
    }

    const conversation = await ensureConversation(input.from, input.phoneNumberId, input.profileName);
    const isNewInbound = conversation.lastInboundMessageId !== input.id;
    const needsFirstThankYou = shouldSendFirstCustomerThankYou(conversation);

    if (routing.route === 'INFO') {
      if (conversation.optedOut || conversation.stage === 'STOPPED' || conversation.stage === 'HANDOFF' || conversation.stage === 'PACKAGE_SELECTED') {
        if (isNewInbound) {
          conversation.lastInboundAt = new Date();
          conversation.lastInboundMessageId = input.id;
          addHistory(conversation, 'user', text);
        }
        await conversation.save();
        await finishInbound(input.id, 'SENT');
        return 'ignored';
      }
      if (isNewInbound) {
        conversation.lastInboundAt = new Date();
        conversation.lastInboundMessageId = input.id;
        conversation.serviceWindowExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        addHistory(conversation, 'user', text);
      }
      conversation.routingReason = 'identity_question';
      if (!conversation.leadId && conversation.routingStatus === 'REVIEW') {
        conversation.routingStatus = 'DISMISSED';
        conversation.reviewedAt = new Date();
      }
      conversation.nextFollowUpAt = undefined;
      await conversation.save();
      await deliver(
        conversation,
        input.from,
        'Main The Apex Voyager ka AI-powered travel assistant hoon. Main aapki trip planning aur published packages samajhne mein madad karta hoon; zaroorat padne par hamari human team bhi aapse baat kar sakti hai.'
      );
      await finishInbound(input.id, 'SENT');
      return 'processed';
    }

    // A bare greeting or ambiguous non-trip message is stored for owner review,
    // but does not create a CRM lead, call the language model or send an auto-reply.
    // Existing opted-in customer conversations remain conversational.
    if (routing.route === 'REVIEW' || (routing.route === 'SMALL_TALK' && !conversation.leadId && conversation.routingStatus !== 'CUSTOMER')) {
      if (isNewInbound) {
        conversation.lastInboundAt = new Date();
        conversation.lastInboundMessageId = input.id;
        conversation.serviceWindowExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        addHistory(conversation, 'user', text);
        if (conversation.leadId) {
          await syncLead(conversation.leadId, {}, 'Customer message held for owner review: ' + text, 'whatsapp-customer', 'WHATSAPP_MESSAGE');
        }
      }
      conversation.routingStatus = 'REVIEW';
      conversation.routingReason = routing.reason;
      conversation.reviewedAt = undefined;
      // Preserve an existing customer's active stage; a new/unqualified contact
      // remains in handoff until the owner approves it as a customer.
      if (!conversation.leadId) conversation.stage = 'HANDOFF';
      conversation.nextFollowUpAt = undefined;
      await conversation.save();
      await finishInbound(input.id, 'SENT');
      console.info('[whatsapp-cloud] inbound message queued for owner review', { reason: routing.reason });
      return 'reviewed';
    }

    if (routing.route === 'SMALL_TALK') {
      // Existing customers may exchange a brief greeting or courtesy message,
      // but never receive the old package list merely because it exists in history.
      if (conversation.optedOut || conversation.stage === 'STOPPED' || conversation.stage === 'HANDOFF' || conversation.stage === 'PACKAGE_SELECTED') {
        if (isNewInbound) {
          conversation.lastInboundAt = new Date();
          conversation.lastInboundMessageId = input.id;
          addHistory(conversation, 'user', text);
        }
        conversation.nextFollowUpAt = undefined;
        await conversation.save();
        await finishInbound(input.id, 'SENT');
        return 'ignored';
      }
      if (isNewInbound) {
        const now = new Date();
        conversation.lastInboundAt = now;
        conversation.lastInboundMessageId = input.id;
        conversation.serviceWindowExpiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
        addHistory(conversation, 'user', text);
      }
      conversation.routingReason = routing.reason;
      conversation.nextFollowUpAt = undefined;
      await conversation.save();
      const smallTalkFallback = buildWhatsAppSmallTalkReply(text, (conversation.offeredPackages ?? []).length > 0);
      const reply = await naturalizeWhatsAppReply(
        getWhatsAppActiveTripConversationHistory(conversation.history),
        smallTalkFallback,
        [],
        undefined,
        {
          stage: conversation.stage,
          offeredPackages: (conversation.offeredPackages ?? []).map(item => ({
            slug: item.slug,
            name: item.name,
            destination: item.destination,
            duration: item.duration,
            url: item.url
          }))
        }
      );
      await deliver(conversation, input.from, reply);
      await finishInbound(input.id, 'SENT');
      return 'processed';
    }

    if (routing.route === 'CUSTOMER') {
      const wasOwnerReview = conversation.routingStatus === 'REVIEW';
      const wasDismissed = conversation.routingStatus === 'DISMISSED';
      conversation.routingStatus = 'CUSTOMER';
      conversation.routingReason = routing.reason;
      if (!conversation.leadId && (wasOwnerReview && conversation.stage === 'HANDOFF' || wasDismissed && conversation.stage === 'STOPPED' && !conversation.optedOut)) {
        conversation.stage = 'DISCOVERY';
      }
    }
    if (isNewInbound) {
      const now = new Date();
      conversation.lastInboundAt = now;
      conversation.lastInboundMessageId = input.id;
      conversation.serviceWindowExpiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      conversation.followUpStep = 0;
      conversation.nextFollowUpAt = new Date(now.getTime() + 2 * 60 * 60 * 1000);
      if (text) addHistory(conversation, 'user', text);
    }

    if (STOP_WORDS.has(command)) {
      conversation.optedOut = true;
      conversation.stage = 'STOPPED';
      conversation.nextFollowUpAt = undefined;
      await conversation.save();
      if (isNewInbound) await deliver(conversation, input.from, 'Aapke request ke mutabik WhatsApp follow-up band kar diya gaya hai. Dobara shuru karne ke liye START bhejein.');
      await finishInbound(input.id, 'SENT');
      return 'processed';
    }

    if (START_WORDS.has(command)) {
      conversation.optedOut = false;
      conversation.stage = 'DISCOVERY';
      conversation.history = [];
      conversation.offeredPackages = [];
      conversation.followUpStep = 0;
      conversation.nextFollowUpAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
      await conversation.save();
      await deliver(conversation, input.from, 'Namaste! The Apex Voyager mein welcome. Aap kahan travel karna chahte hain aur kis month mein? Kitne travellers honge?');
      await finishInbound(input.id, 'SENT');
      return 'processed';
    }

    if (conversation.optedOut || conversation.stage === 'STOPPED') {
      conversation.nextFollowUpAt = undefined;
      await conversation.save();
      await finishInbound(input.id, 'SENT');
      return 'ignored';
    }

    if (conversation.stage === 'HANDOFF' || conversation.stage === 'PACKAGE_SELECTED') {
      console.info('[whatsapp-cloud] inbound message recorded after human handoff; AI reply suppressed');
      conversation.nextFollowUpAt = undefined;
      if (isNewInbound && conversation.leadId && text) {
        await syncLead(conversation.leadId, {}, 'Customer message after handoff: ' + text, 'whatsapp-customer', 'WHATSAPP_MESSAGE');
      }
      await conversation.save();
      await finishInbound(input.id, 'SENT');
      return 'ignored';
    }

    if (!text) {
      await conversation.save();
      await deliver(conversation, input.from, 'Kripya apni trip requirement text mein bhejein—destination, travel month aur travellers ki sankhya. Main uske hisaab se madad karunga.');
      await finishInbound(input.id, 'SENT');
      return 'processed';
    }

    const leadId = await ensureLead(conversation, input.from, text, input.referral);
    await conversation.save();
    if (isNewInbound) {
      await syncLead(leadId, {}, 'Customer message: ' + text, 'whatsapp-customer', 'WHATSAPP_MESSAGE');
    }
    if (input.referral) {
      await syncLead(leadId, { whatsappReferral: input.referral }, 'Meta Click-to-WhatsApp campaign attribution captured', 'meta-click-to-whatsapp', 'WHATSAPP_MESSAGE');
    }
    const selected = conversation.stage === 'OPTIONS_SENT' ? selectionFrom(text, conversation.offeredPackages) : undefined;
    if (selected) {
      conversation.stage = 'HANDOFF';
      conversation.selectedPackageSlug = selected.slug;
      conversation.nextFollowUpAt = undefined;
      await syncLead(leadId, { journeySlug: selected.slug, destination: selected.destination, leadType: 'JOURNEY', status: 'QUALIFIED' }, 'Customer selected a published journey via WhatsApp: ' + selected.slug);
      await conversation.save();
      await deliver(conversation, input.from, 'Bahut achha! Aapne *' + selected.name + '* select kiya hai. Hamari team ab travel dates aur supplier availability confirm karke aapko quotation manually share karegi. Abhi booking ya payment confirm nahi hua hai.');
      await finishInbound(input.id, 'SENT');
      return 'processed';
    }

    const answer = await askAssistant(conversation.history);
    // Keep the conversation in DISCOVERY until the outbound reply is confirmed.
    // If delivery fails, later customer messages must not get trapped in a silent HANDOFF state.
    conversation.stage = 'DISCOVERY';
    conversation.offeredPackages = [];
    const crmPreferenceSummary = [
      answer.leadPatch.destination ? 'Destination: ' + answer.leadPatch.destination : undefined,
      answer.prefill.month ? 'Travel month: ' + answer.prefill.month : undefined,
      answer.prefill.travellers !== undefined ? 'Travellers: ' + answer.prefill.travellers : undefined,
      answer.leadPatch.children !== undefined ? 'Children: ' + answer.leadPatch.children : undefined,
      answer.leadPatch.duration ? 'Trip duration: ' + answer.leadPatch.duration : undefined,
      answer.leadPatch.budget ? 'Budget: ' + answer.leadPatch.budget : undefined
    ].filter((item): item is string => Boolean(item)).join(' · ');
    await syncLead(
      leadId,
      answer.leadPatch,
      crmPreferenceSummary ? 'WhatsApp trip preferences: ' + crmPreferenceSummary : 'WhatsApp trip preferences updated'
    );
    await conversation.save();
    const firstThankYou = needsFirstThankYou ? firstCustomerThankYouText(text) : '';
    await deliver(conversation, input.from, firstThankYou ? firstThankYou + '\n\n' + answer.text : answer.text);
    if (firstThankYou) {
      conversation.welcomeMessageSentAt = new Date();
      await conversation.save();
    }
    conversation.offeredPackages = answer.packages;
    conversation.stage = answer.handoff ? 'HANDOFF' : answer.packages.length ? 'OPTIONS_SENT' : 'DISCOVERY';
    if (answer.handoff) conversation.nextFollowUpAt = undefined;
    await conversation.save();
    await finishInbound(input.id, 'SENT');
    return 'processed';
  } catch (error) {
    await finishInbound(input.id, 'FAILED').catch(() => {});
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    const errorCode = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code).slice(0, 40) : undefined;
    console.error('[whatsapp-cloud] inbound processing failed', { errorName, errorCode });
    throw new Error('WHATSAPP_INBOUND_PROCESSING_FAILED');
  }
}
