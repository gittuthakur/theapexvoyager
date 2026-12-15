import { connectDB } from "@/lib/mongodb";
import { Lead } from "@/models/Lead";
import { WhatsAppConversation } from "@/models/WhatsAppConversation";
import { WhatsAppMessage } from "@/models/WhatsAppMessage";
import { normalizePhone } from "@/lib/leads";
import { captureLead, updateLeadStatus } from "@/services/leads/lead.service";
import { composeWhatsAppPackageReply, isWhatsAppPricingQuestion, resolveWhatsAppPackageSelection, type WhatsAppRecommendedPackage } from "@/lib/whatsapp/sales";
import { readAssistantConfig, isAssistantReady } from "@/lib/assistant/config";
import { reserveRequest, recordTokens } from "@/lib/assistant/budget";
import { callAssistantModel } from "@/lib/assistant/openai";
import { parseChatRequest, type ChatMessage } from "@/lib/assistant/schema";
import { runAssistantTurn } from "@/lib/assistant/turn";
import { getAllPackages } from "@/lib/packages";
import { readWhatsAppConfig, isWhatsAppSendReady, isWhatsAppFollowUpReady } from "@/lib/whatsapp/config";
import { sendWhatsAppFollowUpTemplate, sendWhatsAppText } from "@/lib/whatsapp/client";
import { isInsideWhatsAppServiceWindow, serviceWindowExpiry } from "@/lib/whatsapp/service-window";
import type { WhatsAppAppEcho, WhatsAppInboundMessage } from "@/lib/whatsapp/webhook";

const CLAIM_MS = 2 * 60 * 1000;
const FOLLOWUP_CLAIM_MS = 5 * 60 * 1000;
const MAX_FOLLOWUPS_PER_RUN = 3;
const MESSAGE_HISTORY_LIMIT = 40;

let indexesReady: Promise<void> | undefined;
async function ensureWhatsAppIndexes(): Promise<void> {
  indexesReady ??= Promise.all([WhatsAppConversation.init(), WhatsAppMessage.init()]).then(() => undefined).catch((error) => {
    indexesReady = undefined;
    throw error;
  });
  await indexesReady;
}
const FOLLOWUP_PERMISSION_PROMPT =
  "Would you like up to two follow-up reminders about this travel enquiry? Reply FOLLOWUP YES to consent or FOLLOWUP NO to decline. Reply STOP at any time to opt out. You can select a package by replying with its name or option number.";
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://www.theapexvoyager.in").replace(/\/$/, "");

type InboundResult = "processed" | "duplicate" | "busy" | "ignored";
type MessageSource = "AI" | "AI_TEMPLATE" | "BUSINESS_APP";

function isObjectId(value: string): boolean {
  return /^[a-f\d]{24}$/i.test(value);
}

function cleanCommand(value: string): string {
  return value.trim().toLocaleUpperCase("en-IN").replace(/[.!?\s]+/g, " ");
}

function commandIs(value: string, ...choices: string[]): boolean {
  return choices.includes(cleanCommand(value));
}

function needsHuman(text: string): boolean {
  return /\b(refund|chargeback|payment|paid|transaction|upi|cancel|cancellation|complaint|grievance|booking confirmation|confirm booking|human|agent|executive|call me|talk to (?:a )?person)\b/i.test(text)
    || /(पैसे वापस|रिफंड|पेमेंट|भुगतान|बुकिंग पक्की|शिकायत|कैंसल|रद्द|इंसान से|किसी व्यक्ति से)/i.test(text);
}

async function ensureLead(phone: string, profileName?: string): Promise<string> {
  const normalized = normalizePhone(phone);
  if (!normalized) throw new Error("WHATSAPP_PHONE_INVALID");
  await connectDB();
  const existing = await Lead.findOne({ phoneNormalized: normalized }).sort({ createdAt: -1 }).select({ _id: 1 });
  if (existing) return String(existing._id);

  const created = await captureLead({
    name: profileName,
    phone: normalized,
    whatsappNumber: normalized,
    captureKind: "WHATSAPP_CLICK",
    leadType: "GENERAL",
    attribution: { source: "whatsapp", sourceDetail: "whatsapp-cloud-api" }
  }, "whatsapp-cloud-api", { skipAiAnalysis: true });
  if (!created.ok) throw new Error("WHATSAPP_LEAD_CAPTURE_FAILED");
  return String(created.value.lead._id);
}

async function getOrCreateConversation(input: {
  phoneNumberId: string; waId: string; profileName?: string; leadId?: string; at: Date;
}) {
  const filter = { phoneNumberId: input.phoneNumberId, waId: input.waId };
  try {
    const conversation = await WhatsAppConversation.findOneAndUpdate(
      filter,
      {
        $setOnInsert: {
          phoneNumberId: input.phoneNumberId,
          waId: input.waId,
          ...(input.leadId ? { leadId: input.leadId } : {}),
          state: "AI_ACTIVE",
          followUpConsent: "UNKNOWN",
          followUpStep: 0,
          salesStage: "COLLECTING_REQUIREMENTS",
          recommendedPackages: [],
          stateHistory: [{ state: "AI_ACTIVE", at: input.at, actor: "system", reason: "first customer message" }]
        },
        ...(input.profileName ? { $set: { profileName: input.profileName } } : {})
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    return conversation;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const existing = await WhatsAppConversation.findOne(filter);
    if (!existing) throw error;
    return existing;
  }
}

async function recordOutbound(
  conversationId: unknown,
  providerMessageId: string,
  source: MessageSource,
  text?: string,
  templateName?: string
): Promise<void> {
  try {
    await WhatsAppMessage.create({
      conversationId,
      providerMessageId,
      direction: "OUTBOUND",
      source,
      messageType: templateName ? "template" : "text",
      text: text?.slice(0, 4096),
      templateName,
      eventAt: new Date(),
      processingState: "PROCESSED",
      processedAt: new Date()
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return;
    throw error;
  }
}


async function setConversationState(
  conversationId: unknown,
  state: "AI_ACTIVE" | "HUMAN" | "CLOSED",
  actor: string,
  reason: string,
  clearFollowUp = false
): Promise<void> {
  const now = new Date();
  await WhatsAppConversation.updateOne(
    { _id: conversationId },
    {
      $set: { state, ...(state === "CLOSED" ? { closedAt: now } : {}), ...(state === "HUMAN" ? { lastHumanActivityAt: now } : {}) },
      ...(clearFollowUp ? { $unset: { nextFollowUpAt: 1, followUpLockedUntil: 1 } } : {}),
      $push: { stateHistory: { $each: [{ state, at: now, actor, reason }], $slice: -100 } }
    }
  );
}

function composeReply(body: {
  reply: string;
  cards: Array<{ slug: string; name: string; destination: string; duration: string; inclusions?: string[]; priceLabel?: string; url: string }>;
  priceDisclaimer?: string;
  showEnquiry: boolean;
}): string {
  if (body.cards.length > 0) {
    return composeWhatsAppPackageReply(body.cards, SITE_URL);
  }
  const parts = [body.reply.trim()];
  if (body.showEnquiry) {
    parts.push("To help our travel expert suggest the right package, please share your travel dates, number of travellers, preferred trip duration and pickup city. We will share the final quotation after you choose a package.");
  }
  return parts.filter(Boolean).join("\n\n").slice(0, 3500);
}

async function markProcessed(messageId: string): Promise<void> {
  await WhatsAppMessage.updateOne(
    { providerMessageId: messageId },
    { $set: { processingState: "PROCESSED", processedAt: new Date() }, $unset: { lockedUntil: 1 } }
  );
}

async function releaseClaim(messageId: string): Promise<void> {
  await WhatsAppMessage.updateOne({ providerMessageId: messageId, processingState: "RECEIVED" }, { $unset: { lockedUntil: 1 } });
}

async function claimInbound(message: WhatsAppInboundMessage, conversationId: unknown): Promise<boolean> {
  const now = new Date();
  try {
    await WhatsAppMessage.updateOne(
      { providerMessageId: message.id },
      { $setOnInsert: {
        conversationId,
        providerMessageId: message.id,
        direction: "INBOUND",
        source: "CUSTOMER",
        messageType: message.type,
        text: message.text,
        eventAt: message.timestamp,
        processingState: "RECEIVED"
      } },
      { upsert: true }
    );
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  const claimed = await WhatsAppMessage.findOneAndUpdate(
    {
      providerMessageId: message.id,
      processingState: "RECEIVED",
      $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: { $lte: now } }]
    },
    { $set: { lockedUntil: new Date(now.getTime() + CLAIM_MS) } },
    { new: true }
  ).select({ _id: 1 });
  return Boolean(claimed);
}

async function replyToInbound(message: WhatsAppInboundMessage, conversation: {
  _id: unknown; waId: string; leadId?: unknown; state: string; followUpConsent: string;
  serviceWindowExpiresAt?: Date | null; recommendedPackages?: WhatsAppRecommendedPackage[];
}): Promise<void> {
  const config = readWhatsAppConfig();
  const canSend = isWhatsAppSendReady(config) && config.phoneNumberId === message.phoneNumberId && isInsideWhatsAppServiceWindow(conversation.serviceWindowExpiresAt);
  const body = message.text ?? "";
  const command = cleanCommand(body);

  const sendCommandAck = async (text: string) => {
    if (!canSend) return;
    const current = await WhatsAppConversation.findById(conversation._id);
    if (!current || !isInsideWhatsAppServiceWindow(current.serviceWindowExpiresAt)) return;
    const result = await sendWhatsAppText(config, message.from, text);
    await recordOutbound(conversation._id, result.messageId, "AI", text);
    await WhatsAppConversation.updateOne({ _id: conversation._id }, { $set: { lastOutboundAt: new Date() } });
  };

  // Safety commands always update consent/handoff state, even while a human has paused the AI.
  if (commandIs(command, "HUMAN", "AGENT", "TALK TO HUMAN")) {
    await setConversationState(conversation._id, "HUMAN", "customer", "customer requested a person", true);
    await sendCommandAck("Of course. I have paused the AI assistant. A member of The Apex Voyager India team will take over this conversation.");
    return;
  }

  if (commandIs(command, "STOP", "UNSUBSCRIBE", "BAND", "OPT OUT", "DO NOT MESSAGE ME", "DONT MESSAGE ME", "NO MORE MESSAGES", "BAND KARO", "बंद", "बंद करो", "मैसेज बंद", "रोकें", "अब मैसेज मत भेजो")) {
    await WhatsAppConversation.updateOne({ _id: conversation._id }, {
      $set: { followUpConsent: "OPTED_OUT", consentRecordedAt: new Date() },
      $unset: { nextFollowUpAt: 1, followUpLockedUntil: 1 }
    });
    await sendCommandAck("Understood. We will not send any follow-up reminders on WhatsApp.");
    return;
  }

  if (conversation.followUpConsent === "PENDING" && (commandIs(command, "FOLLOWUP NO", "NO FOLLOWUP", "REMINDER NO") || (!conversation.recommendedPackages?.length && commandIs(command, "NO", "NAHI", "N", "नहीं", "नही", "ना")))) {
    await WhatsAppConversation.updateOne({ _id: conversation._id }, {
      $set: { followUpConsent: "OPTED_OUT", consentRecordedAt: new Date() },
      $unset: { nextFollowUpAt: 1, followUpLockedUntil: 1 }
    });
    await sendCommandAck("Thank you. We will not send follow-up reminders. You can still message us whenever you need travel help.");
    return;
  }

  if (conversation.followUpConsent === "PENDING" && (commandIs(command, "FOLLOWUP YES", "YES FOLLOWUP", "REMINDER YES") || (!conversation.recommendedPackages?.length && commandIs(command, "YES", "Y", "HAAN", "HA", "हाँ", "हां", "जी हाँ")))) {
    const now = new Date();
    await WhatsAppConversation.updateOne({ _id: conversation._id }, {
      $set: { followUpConsent: "OPTED_IN", consentRecordedAt: now, followUpStep: 0, nextFollowUpAt: new Date(now.getTime() + 24 * 60 * 60 * 1000) }
    });
    await sendCommandAck("Thank you. You have opted in to up to two follow-up reminders about this enquiry. Reply STOP at any time to opt out.");
    return;
  }

  if (conversation.state === "AI_ACTIVE" && isWhatsAppPricingQuestion(body)) {
    await sendCommandAck("I can help you shortlist the right travel package first. Please tell me your preferred destination, travel dates, number of travellers and trip duration. Our travel expert will share the final quotation after you choose a package.");
    return;
  }

  // Once a customer selects one of the packages we just recommended, hand the lead to the Owner for pricing.
  if (conversation.state === "AI_ACTIVE" && canSend && conversation.recommendedPackages?.length) {
    const selection = resolveWhatsAppPackageSelection(body, conversation.recommendedPackages);
    if (selection.needsClarification) {
      await sendCommandAck("Great! Which package would you like to choose? Please reply with the package name or its option number. Our travel expert will share the final quotation after your selection.");
      return;
    }
    if (selection.selected) {
      const publishedPackages = await getAllPackages({ maxTimeMS: 3000 });
      const selectedPackage = publishedPackages.find((pkg) => pkg.slug === selection.selected!.slug);
      if (selectedPackage) {
        const now = new Date();
        const leadId = conversation.leadId ? String(conversation.leadId) : "";
        if (isObjectId(leadId)) {
          const lead = await Lead.findById(leadId).select({ status: 1 });
          await Lead.updateOne(
            { _id: leadId },
            {
              $set: {
                leadType: "JOURNEY",
                journeySlug: selectedPackage.slug,
                destination: selectedPackage.destination,
                duration: selectedPackage.duration
              },
              $push: {
                events: {
                  at: now,
                  type: "NOTE",
                  actor: "whatsapp-ai",
                  text: `Customer selected package: ${selectedPackage.name}. Owner pricing pending.`
                }
              }
            }
          );
          if (lead && (lead.status === "NEW" || lead.status === "CONTACTED")) {
            await updateLeadStatus(leadId, "QUALIFIED", { actor: "whatsapp-ai" });
          }
        }

        await setConversationState(conversation._id, "HUMAN", "whatsapp-ai", "customer selected a package; owner pricing pending", true);
        await WhatsAppConversation.updateOne(
          { _id: conversation._id },
          {
            $set: {
              salesStage: "OWNER_PRICING_PENDING",
              selectedPackageSlug: selectedPackage.slug,
              selectedPackageName: selectedPackage.name,
              packageSelectedAt: now,
              followUpConsent: "COMPLETED"
            },
            $unset: { nextFollowUpAt: 1, followUpLockedUntil: 1 }
          }
        );
        const acknowledgement = `Thank you! I have noted your selection: ${selectedPackage.name}. Our travel expert will share the final quotation and booking details with you. The team will take over this conversation now.`;
        try {
          const sent = await sendWhatsAppText(config, message.from, acknowledgement);
          await recordOutbound(conversation._id, sent.messageId, "AI", acknowledgement);
          await WhatsAppConversation.updateOne({ _id: conversation._id }, { $set: { lastOutboundAt: now } });
        } catch {
          console.error("[whatsapp] package selection saved; customer acknowledgement could not be sent");
        }
        return;
      }
    }
  }

  // A paused or closed conversation may still send STOP, but never triggers a model call.
  if (conversation.state !== "AI_ACTIVE" || !canSend) return;

  if (!body) {
    const note = "Thanks for contacting The Apex Voyager India. I can currently read text messages only. Please type your destination, travel dates and number of travellers.";
    await sendCommandAck(note);
    return;
  }

  if (needsHuman(body)) {
    await setConversationState(conversation._id, "HUMAN", "system", "message requires staff handling", true);
    await sendCommandAck("Thanks for explaining. This needs confirmation by our travel team, so I have paused the AI assistant and passed the conversation to a person. They will reply here.");
    return;
  }

  const assistantConfig = readAssistantConfig();
  if (!isAssistantReady(assistantConfig)) {
    await setConversationState(conversation._id, "HUMAN", "system", "AI assistant is not configured", true);
    await sendCommandAck("Thank you for contacting The Apex Voyager India. Our AI assistant is not available yet, so our travel team will take over this conversation and reply here.");
    return;
  }

  const stored = await WhatsAppMessage.find({ conversationId: conversation._id, text: { $type: "string" } })
    .sort({ createdAt: -1 }).limit(MESSAGE_HISTORY_LIMIT).lean();
  const chronological = stored.reverse();
  const mapped: { index: number; message: ChatMessage }[] = [];
  chronological.forEach((item, index) => {
    if (item.direction === "INBOUND" && typeof item.text === "string") {
      mapped.push({ index, message: { role: "user", content: item.text } });
    } else if (item.direction === "OUTBOUND" && item.source !== "AI_TEMPLATE" && typeof item.text === "string") {
      mapped.push({ index, message: { role: "assistant", content: item.text } });
    }
  });
  const userEntries = mapped.filter(entry => entry.message.role === "user");
  const firstIndex = userEntries.slice(-6)[0]?.index ?? mapped[0]?.index ?? 0;
  const limitedMessages = mapped.filter(entry => entry.index >= firstIndex).slice(-12).map(entry => entry.message);
  const parsed = parseChatRequest({ messages: limitedMessages });

  let outgoing: string;
  let shouldHandoff = false;
  let recommendedPackagesForReply: WhatsAppRecommendedPackage[] = [];
  if (!parsed.ok) {
    outgoing = "Thanks for your message. Please send a shorter note (up to 500 characters) with your destination, travel dates and number of travellers. A travel expert can also help—reply HUMAN.";
  } else {
    const turn = await runAssistantTurn(parsed.messages, {
      config: assistantConfig,
      reserve: reserveRequest,
      record: recordTokens,
      callModel: callAssistantModel,
      getPackages: () => getAllPackages({ maxTimeMS: 3000 })
    });
    if (turn.status === 200) {
      outgoing = composeReply(turn.body);
      recommendedPackagesForReply = turn.body.cards.slice(0, 3).map((card) => ({
        slug: card.slug, name: card.name, destination: card.destination, duration: card.duration,
        ...(card.shortDescription ? { shortDescription: card.shortDescription } : {}),
        ...(card.highlights?.length ? { highlights: card.highlights.slice(0, 3) } : {}),
        ...(card.itinerary?.length ? { itinerary: card.itinerary.slice(0, 3) } : {}),
        ...(card.inclusions?.length ? { inclusions: card.inclusions.slice(0, 4) } : {})
      }));
    } else {
      outgoing = "Thank you for contacting The Apex Voyager India. Our AI assistant is temporarily unavailable, so I have paused automated replies and passed your enquiry to our travel team.";
      shouldHandoff = true;
    }
  }

  const current = await WhatsAppConversation.findById(conversation._id);
  if (!current || current.state !== "AI_ACTIVE" || !isInsideWhatsAppServiceWindow(current.serviceWindowExpiresAt)) return;

  const consentPromptDue = current.followUpConsent === "UNKNOWN" && !current.consentPromptSentAt;
  const completeReply = consentPromptDue ? `${outgoing}\n\n${FOLLOWUP_PERMISSION_PROMPT}` : outgoing;
  const result = await sendWhatsAppText(config, message.from, completeReply.slice(0, 4096));
  await recordOutbound(conversation._id, result.messageId, "AI", completeReply);
  const now = new Date();
  await WhatsAppConversation.updateOne(
    { _id: conversation._id },
    {
      $set: {
        lastOutboundAt: now,
        lastAiActivityAt: now,
        ...(consentPromptDue ? { followUpConsent: "PENDING", consentPromptSentAt: now } : {}),
        ...(recommendedPackagesForReply.length > 0 ? {
          salesStage: "PACKAGES_RECOMMENDED",
          recommendedPackages: recommendedPackagesForReply
        } : (/(?:more options|another option|different package|show me options|aur options|dusra package|दूसरा पैकेज|और विकल्प)/i.test(body) ? {
          salesStage: "COLLECTING_REQUIREMENTS",
          recommendedPackages: []
        } : {})),
        ...(shouldHandoff ? { state: "HUMAN", lastHumanActivityAt: now } : {})
      },
      ...(shouldHandoff ? { $unset: { nextFollowUpAt: 1, followUpLockedUntil: 1 } } : {})
    }
  );
  if (shouldHandoff) {
    await WhatsAppConversation.updateOne({ _id: conversation._id }, {
      $push: { stateHistory: { $each: [{ state: "HUMAN", at: now, actor: "system", reason: "assistant fallback" }], $slice: -100 } }
    });
  }
}

export async function processWhatsAppInbound(message: WhatsAppInboundMessage): Promise<InboundResult> {
  const normalized = normalizePhone(message.from);
  if (!normalized) return "ignored";
  await connectDB();
  await ensureWhatsAppIndexes();
  const leadId = await ensureLead(message.from, message.profileName);
  const conversation = await getOrCreateConversation({
    phoneNumberId: message.phoneNumberId,
    waId: message.from,
    profileName: message.profileName,
    leadId,
    at: message.timestamp
  });

  const latestInboundAt = conversation.lastInboundAt && conversation.lastInboundAt.getTime() > message.timestamp.getTime()
    ? conversation.lastInboundAt
    : message.timestamp;
  const shouldRescheduleFollowUp = conversation.followUpConsent === "OPTED_IN";
  const followUpDelayMs = conversation.followUpStep === 0 ? 24 * 60 * 60 * 1000 : 48 * 60 * 60 * 1000;
  await WhatsAppConversation.updateOne(
    { _id: conversation._id },
    {
      $set: {
        leadId,
        ...(message.profileName ? { profileName: message.profileName } : {}),
        ...(shouldRescheduleFollowUp ? { nextFollowUpAt: new Date(latestInboundAt.getTime() + followUpDelayMs) } : {})
      },
      $max: {
        lastInboundAt: message.timestamp,
        serviceWindowExpiresAt: serviceWindowExpiry(message.timestamp)
      }
    }
  );

  const claimed = await claimInbound(message, conversation._id);
  if (!claimed) {
    const existing = await WhatsAppMessage.findOne({ providerMessageId: message.id }).select({ processingState: 1, lockedUntil: 1 }).lean();
    if (existing?.processingState === "PROCESSED") return "duplicate";
    return "busy";
  }
  try {
    const latest = await WhatsAppConversation.findById(conversation._id).lean();
    if (latest) {
      await replyToInbound(message, {
        _id: latest._id,
        waId: latest.waId,
        state: latest.state,
        leadId: latest.leadId,
        followUpConsent: latest.followUpConsent,
        serviceWindowExpiresAt: latest.serviceWindowExpiresAt,
        recommendedPackages: latest.recommendedPackages ?? []
      });
    }
    await markProcessed(message.id);
    return "processed";
  } catch (error) {
    await releaseClaim(message.id);
    throw error;
  }
}

export async function processWhatsAppBusinessAppEcho(echo: WhatsAppAppEcho): Promise<void> {
  await connectDB();
  await ensureWhatsAppIndexes();
  const normalized = normalizePhone(echo.to);
  const lead = normalized ? await Lead.findOne({ phoneNormalized: normalized }).sort({ createdAt: -1 }).select({ _id: 1 }) : null;
  const conversation = await getOrCreateConversation({
    phoneNumberId: echo.phoneNumberId, waId: echo.to, leadId: lead ? String(lead._id) : undefined, at: echo.timestamp
  });
  if (lead && !conversation.leadId) await WhatsAppConversation.updateOne({ _id: conversation._id }, { $set: { leadId: lead._id } });
  try {
    await WhatsAppMessage.create({
      conversationId: conversation._id,
      providerMessageId: echo.id,
      direction: "OUTBOUND",
      source: "BUSINESS_APP",
      messageType: echo.type,
      text: echo.text,
      eventAt: echo.timestamp,
      processingState: "PROCESSED",
      processedAt: new Date()
    });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }

  if (conversation.state !== "CLOSED") {
    await setConversationState(conversation._id, "HUMAN", "business-app", "message sent from WhatsApp Business App", true);
    await WhatsAppConversation.updateOne({ _id: conversation._id }, { $set: { lastHumanActivityAt: echo.timestamp, lastOutboundAt: echo.timestamp } });
  }
}

export interface WhatsAppConversationSummary {
  id: string;
  waId: string;
  profileName?: string;
  leadId?: string;
  state: string;
  followUpConsent: string;
  salesStage: string;
  selectedPackageSlug?: string;
  selectedPackageName?: string;
  lastInboundAt?: string;
  lastOutboundAt?: string;
  serviceWindowExpiresAt?: string;
  nextFollowUpAt?: string;
  followUpStep: number;
  messages: Array<{ id: string; direction: string; source: string; type: string; text?: string; at: string }>;
}

export async function listWhatsAppConversations(): Promise<WhatsAppConversationSummary[]> {
  await connectDB();
  const rows = await WhatsAppConversation.find().sort({ lastInboundAt: -1, updatedAt: -1 }).limit(100).lean();
  const ids = rows.map(row => row._id);
  const messages = ids.length
    ? await WhatsAppMessage.find({ conversationId: { $in: ids } }).sort({ createdAt: -1 }).limit(1000).lean()
    : [];
  const byConversation = new Map<string, WhatsAppConversationSummary["messages"]>();
  for (const item of messages) {
    const key = String(item.conversationId);
    const list = byConversation.get(key) ?? [];
    if (list.length < 20) {
      list.push({
        id: String(item._id),
        direction: item.direction,
        source: item.source,
        type: item.messageType,
        text: item.text,
        at: new Date(item.eventAt).toISOString()
      });
      byConversation.set(key, list);
    }
  }
  return rows.map(row => ({
    id: String(row._id),
    waId: row.waId,
    profileName: row.profileName ?? undefined,
    leadId: row.leadId ? String(row.leadId) : undefined,
    state: row.state,
    followUpConsent: row.followUpConsent,
    salesStage: row.salesStage ?? "COLLECTING_REQUIREMENTS",
    selectedPackageSlug: row.selectedPackageSlug ?? undefined,
    selectedPackageName: row.selectedPackageName ?? undefined,
    lastInboundAt: row.lastInboundAt ? new Date(row.lastInboundAt).toISOString() : undefined,
    lastOutboundAt: row.lastOutboundAt ? new Date(row.lastOutboundAt).toISOString() : undefined,
    serviceWindowExpiresAt: row.serviceWindowExpiresAt ? new Date(row.serviceWindowExpiresAt).toISOString() : undefined,
    nextFollowUpAt: row.nextFollowUpAt ? new Date(row.nextFollowUpAt).toISOString() : undefined,
    followUpStep: row.followUpStep,
    messages: byConversation.get(String(row._id)) ?? []
  }));
}

export async function updateWhatsAppConversation(
  id: string,
  action: "resume_ai" | "handoff" | "close",
  actor: string
): Promise<{ ok: true } | { ok: false; status: 400 | 404 | 409; error: string }> {
  if (!isObjectId(id)) return { ok: false, status: 404, error: "Conversation not found" };
  await connectDB();
  const conversation = await WhatsAppConversation.findById(id);
  if (!conversation) return { ok: false, status: 404, error: "Conversation not found" };
  if (action === "resume_ai") {
    if (conversation.state === "CLOSED") return { ok: false, status: 409, error: "Closed conversations cannot be resumed" };
    await setConversationState(id, "AI_ACTIVE", actor, "owner resumed AI replies");
    return { ok: true };
  }
  if (action === "handoff") {
    await setConversationState(id, "HUMAN", actor, "owner paused AI replies", true);
    return { ok: true };
  }
  if (action === "close") {
    await setConversationState(id, "CLOSED", actor, "owner closed conversation", true);
    return { ok: true };
  }
  return { ok: false, status: 400, error: "Invalid action" };
}

/** Called by the daily CRON. Sends only explicitly consented, approved templates, outside the 24h window. */
export async function sendDueWhatsAppFollowUps(now = new Date()): Promise<{ sent: number; skipped: number; failed: number }> {
  const config = readWhatsAppConfig();
  if (!isWhatsAppFollowUpReady(config)) return { sent: 0, skipped: 0, failed: 0 };
  await connectDB();
  const due = await WhatsAppConversation.find({
    phoneNumberId: config.phoneNumberId,
    state: "AI_ACTIVE",
    followUpConsent: "OPTED_IN",
    nextFollowUpAt: { $lte: now },
    followUpStep: { $lt: 2 },
    serviceWindowExpiresAt: { $lte: now }
  }).sort({ nextFollowUpAt: 1 }).limit(MAX_FOLLOWUPS_PER_RUN).select({ _id: 1 }).lean();

  let sent = 0, skipped = 0, failed = 0;
  for (const candidate of due) {
    const claimed = await WhatsAppConversation.findOneAndUpdate(
      {
        _id: candidate._id,
        phoneNumberId: config.phoneNumberId,
        state: "AI_ACTIVE",
        followUpConsent: "OPTED_IN",
        nextFollowUpAt: { $lte: now },
        serviceWindowExpiresAt: { $lte: now },
        followUpStep: { $lt: 2 },
        $or: [{ followUpLockedUntil: { $exists: false } }, { followUpLockedUntil: { $lte: now } }]
      },
      { $set: { followUpLockedUntil: new Date(now.getTime() + FOLLOWUP_CLAIM_MS) } },
      { new: true }
    );
    if (!claimed) { skipped += 1; continue; }

    const step = claimed.followUpStep === 0 ? 0 : 1;
    const templateName = step === 0 ? config.followUpTemplate1 : config.followUpTemplate2;
    try {
      const result = await sendWhatsAppFollowUpTemplate(config, claimed.waId, step);
      await recordOutbound(claimed._id, result.messageId, "AI_TEMPLATE", undefined, templateName);
      const nextStep = step + 1;
      await WhatsAppConversation.updateOne(
        { _id: claimed._id, followUpLockedUntil: { $exists: true } },
        {
          $set: {
            followUpStep: nextStep,
            ...(nextStep === 1 ? { nextFollowUpAt: new Date(now.getTime() + 48 * 60 * 60 * 1000) } : { followUpConsent: "COMPLETED" }),
            lastOutboundAt: now
          },
          $unset: { followUpLockedUntil: 1, ...(nextStep === 2 ? { nextFollowUpAt: 1 } : {}) }
        }
      );
      sent += 1;
    } catch {
      await WhatsAppConversation.updateOne({ _id: claimed._id }, { $unset: { followUpLockedUntil: 1 } });
      failed += 1;
    }
  }
  return { sent, skipped, failed };
}
