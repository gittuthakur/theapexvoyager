export type WhatsAppInboundRoute = 'CUSTOMER' | 'INFO' | 'SMALL_TALK' | 'PERSONAL' | 'PROMOTIONAL' | 'SYSTEM' | 'REVIEW';

export interface WhatsAppRoutingResult {
  route: WhatsAppInboundRoute;
  reason: string;
}

/**
 * Recognise short field answers only inside an already-approved active customer
 * conversation. This must never be used to auto-approve an unknown contact.
 */
export function isWhatsAppTripFieldReply(
  text: string,
  stage: 'DISCOVERY' | 'OPTIONS_SENT' | 'HANDOFF' | 'PACKAGE_SELECTED' | 'STOPPED'
): boolean {
  const value = text.replace(/\\s+/g, ' ').trim().toLowerCase();
  if (!value) return false;

  if (stage === 'OPTIONS_SENT') {
    return /^(?:(?:option|package|journey|number)\\s*)?#?\\s*[1-3](?:st|nd|rd)?\\.?$/.test(value) ||
      /^(?:first|first one|first option|second|second one|second option|third|third one|third option|pehla|pehli|doosra|dusra|doosri|teesra|teesri)$/.test(value);
  }

  if (stage !== 'DISCOVERY') return false;

  const months = /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|sept|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\\s+20\\d{2})?$/;
  const isoDate = /^20\\d{2}[-/]\\d{1,2}(?:[-/]\\d{1,2})?$/;
  const dayMonth = /^\\d{1,2}(?:st|nd|rd|th)?\\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|sept|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\\s+20\\d{2})?$/;
  const numericParty = /^\\d{1,3}(?:\\s*(?:adults?|grown[- ]?ups?|children|child|kids?|travellers?|travelers?|people|persons?|pax|bade\\s+log|bachche))?(?:\\s*(?:and|,|&|plus)\\s*\\d{1,3}\\s*(?:adults?|grown[- ]?ups?|children|child|kids?|bade\\s+log|bachche))?$/;
  const wordParty = /^(?:one|two|three|four|five|six|seven|eight|nine|ten|do|teen|char|paanch)\\s+(?:adults?|kids?|children|bade\\s+log|bachche)(?:\\s*(?:and|,|&|plus)\\s*(?:zero|one|two|three|four|five|do|teen|char|paanch|\\d{1,2})\\s*(?:kids?|children|bachche))?$/;
  const noChildren = /^(?:no|zero|without)\\s+(?:children|kids?)$|^bachche\\s+nahi(?:\\s+hain)?$/;
  const duration = /^\\d{1,2}\\s*(?:days?|nights?|din|raat)$/;
  const singleCount = /^\\d{1,2}$/;

  return months.test(value) || isoDate.test(value) || dayMonth.test(value) ||
    numericParty.test(value) || wordParty.test(value) || noChildren.test(value) ||
    duration.test(value) || singleCount.test(value);
}

function normalisePhone(value: string): string {
  return value.replace(/\D/g, '');
}

/** Numbers are configured as a comma/semicolon/newline-separated server-side allowlist. Values are never logged. */
export function isPersonalWhatsAppContact(
  from: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  const sender = normalisePhone(from);
  if (!sender) return false;
  const contacts = (env.WHATSAPP_PERSONAL_CONTACTS ?? '')
    .split(/[\n,;]+/)
    .map(normalisePhone)
    .filter(value => value.length >= 7 && value.length <= 15);
  return contacts.includes(sender);
}

const TRAVEL_CONTEXT = /\b(?:trip|travel|tour|holiday|vacation|journey|itinerary|destination|package|hotel|homestay|cab|taxi|trek|trekking|honeymoon|family vacation|ghoomna|ghumna|ghoomne|jana|jaana|sightseeing)\b/i;
const KNOWN_DESTINATION = /\b(?:spiti|kinnaur|manali|shimla|himachal|kashmir|jibhi|tirthan|dalhousie|dharamshala|srinagar|gulmarg|pahalgam|uttarakhand|rishikesh|mussoorie|nainital)\b/i;
const CUSTOMER_REQUEST = /\b(?:i(?:'m| am)? (?:looking|interested|planning|want|need)|we (?:are looking|want|need|plan)|please (?:suggest|share|send|help)|can you (?:suggest|share|help)|do you have|looking for|need details|plan my trip|book my|mujhe .{0,50}(?:chahiye|jana|ghoomna|ghoomne|ghumna|plan)|hum .{0,50}(?:travel|jana|ghoomna|ghoomne|ghumna|plan)|(?:main|mai|mein) .{0,80}(?:ghoomna|ghoomne|ghumna|jana|jaana|travel|visit|plan))\b/i;
const TRAVEL_FOLLOW_UP_QUESTION = /\b(?:what(?:'s| is| are)? included|what does .{0,30} include|inclusions?|exclusions?|itinerary|day[- ]wise|how many days|kitne (?:din|days|raat|nights)|duration|package details|package includes|hotel included|stay included|stay options|hotel category|pickup|pick up|drop(?:off)?|transport|cab|taxi|vehicle|route|sightseeing|activities|meal plan|breakfast|lunch|dinner|price|pricing|cost|fare|budget|advance|payment terms|children|kids|adults|no children|no kids)\b/i;

const SYSTEM_NOTIFICATION = [
  /\b(?:your )?(?:otp|one[- ]time password|verification code|login code)\b/i,
  /\b(?:credited to|debited from|transaction alert|account statement|upi payment|payment received|payment successful|amount of rs\.?|amount of inr)\b/i,
  /\b(?:order confirmed|order shipped|out for delivery|delivered successfully|delivery update|shipment update|tracking id|ticket booked|boarding pass)\b/i,
  /\b(?:balance is|available balance|minimum due|bill generated|bill payment due|recharge successful|autopay|standing instruction)\b/i
];

const PROMOTIONAL = [
  /\b(?:limited time|exclusive|special|mega|festive|flash)\s+(?:sale|offer|deal|discount)\b/i,
  /\b(?:flat|upto|up to)\s*\d{1,3}\s*%\s*(?:off|discount)\b/i,
  /\b(?:claim|grab|shop|buy|order|subscribe|register|join)\s+now\b/i,
  /\b(?:use|apply)\s+(?:promo|coupon|referral)\s+code\b/i,
  /\b(?:cashback|exclusive deals|offers just for you|pre[- ]approved loan|credit card offer|invest now|mutual fund nfo|insurance offer)\b/i,
  /\b(?:unsubscribe|opt out)\b/i,
  /\b(?:dear customer|valued customer),?\s.{0,100}\b(?:offer|sale|discount|cashback|loan|credit card|insurance|subscribe)\b/i,
  // Company-introduction / catalogue-style outreach (e.g. "warm greetings from ...",
  // lists of hotels, resorts, tours, B2B travel services and "under one roof").
  /\b(?:warm greetings from|we are delighted to connect with you|complete (?:travel )?solutions under one roof|b2b travel solutions|valued b2b partners)\b/i,
  /\b(?:premium hotels|resorts|campsites)\b.{0,220}\b(?:we offer|curated|personalized travel solutions|customized holidays|b2b partners)\b/i,
  /\b(?:hotels\s*\|\s*resorts\s*\|\s*campsites\s*\|\s*tours|customized holidays\s*\|\s*b2b travel solutions)\b/i
];

const GREETING_ONLY = /^(?:hi|hii+|hello|hey|namaste|namaskar|good morning|good afternoon|good evening|gm|good night|hola|howdy)[!.\s]*$/i;
const CASUAL_CHAT = /\b(?:how are you|how's it going|what's up|what are you doing(?: right now)?|what r u doing|tum (?:is waqt |abhi )?(?:kya|kiya) (?:kar|kr) (?:rahe|rhe) ho|aap (?:is waqt |abhi )?(?:kya|kiya) kar rahe hain|tum kya kr rhe ho|kya kar rahe ho|kya kr rahe ho|kaise ho|kaisi ho|sab badhiya|sab theek)\b/i;
const THANKS_ONLY = /^(?:thanks|thank you|thankyou|shukriya|dhanyavaad|dhanyawad|bahut shukriya)[!.\s😊🙏]*$/i;
const IDENTITY_QUESTION = /\b(?:are you (?:an? )?(?:ai|bot|human|real person)|are you human|are you a real person|is this (?:an? )?(?:ai|bot)|who am i talking to|kya tum (?:ai|bot|insaan|insan)|tum (?:ai|bot|insaan|insan) ho)\b/i;

/**
 * Conservative inbound classifier:
 * - explicit owner/personal allowlist always wins;
 * - transactional/security notifications and clear non-travel promotions are suppressed;
 * - clear travel questions go to the sales assistant;
 * - greetings or ambiguous messages wait for owner review instead of guessing.
 */
export function classifyWhatsAppInbound(
  input: { from: string; text: string },
  env: Readonly<Record<string, string | undefined>> = process.env
): WhatsAppRoutingResult {
  if (isPersonalWhatsAppContact(input.from, env)) return { route: 'PERSONAL', reason: 'personal_allowlist' };

  const text = input.text.replace(/\s+/g, ' ').trim();
  if (!text) return { route: 'REVIEW', reason: 'empty_or_non_text_message' };

  const hasCustomerTravelIntent =
    (KNOWN_DESTINATION.test(text) && (CUSTOMER_REQUEST.test(text) || /\?/.test(text) || /\b(?:details|itinerary|duration|options)\b/i.test(text))) ||
    (TRAVEL_CONTEXT.test(text) && CUSTOMER_REQUEST.test(text)) ||
    TRAVEL_FOLLOW_UP_QUESTION.test(text);

  if (SYSTEM_NOTIFICATION.some(pattern => pattern.test(text))) {
    return { route: 'SYSTEM', reason: 'transactional_or_security_notification' };
  }
  if (IDENTITY_QUESTION.test(text)) return { route: 'INFO', reason: 'identity_question' };
  if (PROMOTIONAL.some(pattern => pattern.test(text)) && !hasCustomerTravelIntent) {
    return { route: 'PROMOTIONAL', reason: 'non_travel_marketing_content' };
  }
  if (hasCustomerTravelIntent) return { route: 'CUSTOMER', reason: 'travel_intent_detected' };
  if (GREETING_ONLY.test(text) || CASUAL_CHAT.test(text) || THANKS_ONLY.test(text)) {
    return { route: 'SMALL_TALK', reason: GREETING_ONLY.test(text) ? 'greeting' : THANKS_ONLY.test(text) ? 'courtesy' : 'casual_conversation' };
  }
  return { route: 'REVIEW', reason: 'intent_unclear' };
}
