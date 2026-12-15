export interface WhatsAppRecommendedPackage {
  slug: string;
  name: string;
  destination: string;
  duration: string;
  shortDescription?: string;
  highlights?: string[];
  itinerary?: Array<{ day: number; title: string; description: string }>;
  inclusions?: string[];
}

export interface WhatsAppPackageSelection {
  selected?: WhatsAppRecommendedPackage;
  needsClarification: boolean;
}

/** Price and quotation questions must never be mistaken for an affirmative package selection. */
export function isWhatsAppPricingQuestion(message: string): boolean {
  return /\b(?:price|pricing|cost|rate|how much|quotation|quote|kitna|kitne|kitni|daam|dam|kimat)\b|कीमत|दाम|कितना|कितने|कितनी/i.test(message);
}

function normalizeText(value: string): string {
  return value
    .toLocaleLowerCase("en-IN")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Detect only an explicit package name/number or a clear affirmative to a single offered package. */
export function resolveWhatsAppPackageSelection(
  message: string,
  recommended: readonly WhatsAppRecommendedPackage[]
): WhatsAppPackageSelection {
  if (!message.trim() || recommended.length === 0) return { needsClarification: false };

  const normalized = normalizeText(message);
  if (/\b(?:not this|not interested|do not want|don t want|don't want|no thanks|instead|another|different|more options|show options|nahi chahiye|nahin chahiye|नहीं चाहिए|दूसरा|दूसरी)\b/.test(normalized)) {
    return { needsClarification: false };
  }
  const selectionVerb = /\b(?:choose|select|book this|take this|go with|finalize|i will take|we will take|le lo|pasand hai|final kar|चुनना|चुनता|चुनती|ले लेंगे|इसी को)\b/.test(normalized);
  const named = recommended.find((pkg) => {
    const name = normalizeText(pkg.name);
    const slug = normalizeText(pkg.slug.replace(/-/g, " "));
    const isExactName = normalized === name || normalized === slug;
    const namesPackageWithIntent = selectionVerb && ((name.length >= 5 && normalized.includes(name)) || (slug.length >= 5 && normalized.includes(slug)));
    return isExactName || namesPackageWithIntent;
  });
  if (named) return { selected: named, needsClarification: false };

  const optionMatch = normalized.match(/^(?:please )?(?:option|package|choice|विकल्प|पैकेज)\s*(1|2|3)(?: please)?$/);
  const bareNumber = normalized.match(/^(1|2|3)$/);
  const option = Number(optionMatch?.[1] ?? bareNumber?.[1]);
  if (option >= 1 && option <= recommended.length) {
    return { selected: recommended[option - 1], needsClarification: false };
  }

  // Do not treat requests for more details or alternatives as a package selection.
  if (/\b(?:more|another|other|different|options|details|itinerary|schedule|compare|not|no|nahi|नहीं|और|दूसरा|दूसरी|अधिक)\b/.test(normalized)) {
    return { needsClarification: false };
  }

  const affirmative = /^(?:(?:yes|yeah|yep|ok|okay|sure|haan|han|ha|ji)\s+)?(?:interested|this one|that one|i want this|i choose this|choose this|select this|book this|go with this|i will take it|we will take it|finalize this|haan|han|ha|ji haan|theek hai|thik hai|ye wala|yeh wala|yahi|yahi wala|isi ko|pasand hai|final kar do|mujhe ye package chahiye|mujhe yahi chahiye|ye package chahiye|le lenge|yeh lena hai|ले लेंगे|यही|हाँ|हां|जी हाँ|ठीक है|यही वाला|इसी को|yes|yeah|yep|ok|okay|sure)$/.test(normalized);
  if (!affirmative) return { needsClarification: false };
  return recommended.length === 1
    ? { selected: recommended[0], needsClarification: false }
    : { needsClarification: true };
}

/** WhatsApp sales replies intentionally omit prices; final pricing belongs to the owner. */
export function composeWhatsAppPackageReply(
  cards: readonly WhatsAppRecommendedPackage[],
  siteUrl: string
): string {
  if (cards.length === 0) {
    return "Thanks for contacting The Apex Voyager India. Please tell me your preferred destination, travel dates, number of travellers and trip duration. Our travel team will help you find a suitable package. Reply HUMAN to speak with our team.";
  }

  const parts = ["Based on what you shared, these published packages may suit your trip:"];
  cards.slice(0, 3).forEach((card, index) => {
    const url = `${siteUrl.replace(/\/$/, "")}/journeys/${encodeURIComponent(card.slug)}`;
    const lines = [
      `${index + 1}. *${card.name}* — ${card.destination}`,
export interface WhatsAppRecommendedPackage {
  slug: string;
  name: string;
  destination: string;
  duration: string;
  shortDescription?: string;
  highlights?: string[];
  itinerary?: Array<{ day: number; title: string; description: string }>;
  inclusions?: string[];
}

export interface WhatsAppPackageSelection {
  selected?: WhatsAppRecommendedPackage;
  needsClarification: boolean;
}

/** Price and quotation questions must never be mistaken for an affirmative package selection. */
export function isWhatsAppPricingQuestion(message: string): boolean {
  return /\b(?:price|pricing|cost|rate|how much|quotation|quote|kitna|kitne|kitni|daam|dam|kimat)\b|कीमत|दाम|कितना|कितने|कितनी/i.test(message);
}

function normalizeText(value: string): string {
  return value
    .toLocaleLowerCase("en-IN")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Detect only an explicit package name/number or a clear affirmative to a single offered package. */
export function resolveWhatsAppPackageSelection(
  message: string,
  recommended: readonly WhatsAppRecommendedPackage[]
): WhatsAppPackageSelection {
  if (!message.trim() || recommended.length === 0) return { needsClarification: false };

  const normalized = normalizeText(message);
  if (/\b(?:not this|not interested|do not want|don t want|don't want|no thanks|instead|another|different|more options|show options|nahi chahiye|nahin chahiye|नहीं चाहिए|दूसरा|दूसरी)\b/.test(normalized)) {
    return { needsClarification: false };
  }
  const selectionVerb = /\b(?:choose|select|book this|take this|go with|finalize|i will take|we will take|le lo|pasand hai|final kar|चुनना|चुनता|चुनती|ले लेंगे|इसी को)\b/.test(normalized);
  const named = recommended.find((pkg) => {
    const name = normalizeText(pkg.name);
    const slug = normalizeText(pkg.slug.replace(/-/g, " "));
    const isExactName = normalized === name || normalized === slug;
    const namesPackageWithIntent = selectionVerb && ((name.length >= 5 && normalized.includes(name)) || (slug.length >= 5 && normalized.includes(slug)));
    return isExactName || namesPackageWithIntent;
  });
  if (named) return { selected: named, needsClarification: false };

  const optionMatch = normalized.match(/^(?:please )?(?:option|package|choice|विकल्प|पैकेज)\s*(1|2|3)(?: please)?$/);
  const bareNumber = normalized.match(/^(1|2|3)$/);
  const option = Number(optionMatch?.[1] ?? bareNumber?.[1]);
  if (option >= 1 && option <= recommended.length) {
    return { selected: recommended[option - 1], needsClarification: false };
  }

  // Do not treat requests for more details or alternatives as a package selection.
  if (/\b(?:more|another|other|different|options|details|itinerary|schedule|compare|not|no|nahi|नहीं|और|दूसरा|दूसरी|अधिक)\b/.test(normalized)) {
    return { needsClarification: false };
  }

  const affirmative = /^(?:(?:yes|yeah|yep|ok|okay|sure|haan|han|ha|ji)\s+)?(?:interested|this one|that one|i want this|i choose this|choose this|select this|book this|go with this|i will take it|we will take it|finalize this|haan|han|ha|ji haan|theek hai|thik hai|ye wala|yeh wala|yahi|yahi wala|isi ko|pasand hai|final kar do|mujhe ye package chahiye|mujhe yahi chahiye|ye package chahiye|le lenge|yeh lena hai|ले लेंगे|यही|हाँ|हां|जी हाँ|ठीक है|यही वाला|इसी को|yes|yeah|yep|ok|okay|sure)$/.test(normalized);
  if (!affirmative) return { needsClarification: false };
  return recommended.length === 1
    ? { selected: recommended[0], needsClarification: false }
    : { needsClarification: true };
}

/** WhatsApp sales replies intentionally omit prices; final pricing belongs to the owner. */
export function composeWhatsAppPackageReply(
  cards: readonly WhatsAppRecommendedPackage[],
  siteUrl: string
): string {
  if (cards.length === 0) {
    return "Thanks for contacting The Apex Voyager India. Please tell me your preferred destination, travel dates, number of travellers and trip duration. Our travel team will help you find a suitable package. Reply HUMAN to speak with our team.";
  }

  const parts = ["Based on what you shared, these published packages may suit your trip:"];
  cards.slice(0, 3).forEach((card, index) => {
    const url = `${siteUrl.replace(/\/$/, "")}/journeys/${encodeURIComponent(card.slug)}`;
    const lines = [
      `${index + 1}. *${card.name}* — ${card.destination}`,

      card.inclusions?.length ? `Includes: ${card.inclusions.slice(0, 4).join(", ")}` : undefined,
      url
    ].filter(Boolean);
    parts.push(lines.join("\n"));
  });
  parts.push(
    cards.length === 1
      ? "Would you like to select this package, or would you prefer to explore another option? Once you choose, our travel expert will share the final quotation."
      : "Please reply with the package name or option number you prefer. Once you choose, our travel expert will share the final quotation."
  );
  return parts.join("\n\n").slice(0, 3500);
}
