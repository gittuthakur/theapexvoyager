import { searchJourneys } from '@/lib/assistant/search';
import type { SearchCriteria } from '@/lib/assistant/schema';
import type { TravelPackage } from '@/types/package';
import { APEX_DESTINATION_ALIASES } from '@/lib/leadAgent/knowledge';

export interface WhatsAppRulePreferences {
  destination?: string;
  monthYear?: string;
  adults?: number;
  children?: number;
  travellers?: number;
}

export interface WhatsAppRuleAnswer {
  text: string;
  packages: TravelPackage[];
  handoff: boolean;
  preferences: WhatsAppRulePreferences;
}

const MONTHS: Record<string, string> = {
  january: 'January', jan: 'January',
  february: 'February', feb: 'February',
  march: 'March', mar: 'March',
  april: 'April', apr: 'April',
  may: 'May',
  june: 'June', jun: 'June',
  july: 'July', jul: 'July',
  august: 'August', aug: 'August',
  september: 'September', sep: 'September', sept: 'September',
  october: 'October', oct: 'October',
  november: 'November', nov: 'November',
  december: 'December', dec: 'December'
};

const DESTINATION_ALIASES = APEX_DESTINATION_ALIASES;

const normalise = (value: string) => value.toLocaleLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

function findDestinations(text: string): string[] {
  const haystack = normalise(text);
  const matches: Array<{ destination: string; alias: string; index: number }> = [];

  for (const item of DESTINATION_ALIASES) {
    const aliases = item.aliases
      .map(alias => normalise(alias))
      .filter(Boolean)
      .map(alias => ({ alias, index: haystack.indexOf(alias) }))
      .filter(match => match.index >= 0)
      .sort((a, b) => a.index - b.index || b.alias.length - a.alias.length);
    if (aliases.length) {
      matches.push({ destination: item.destination, alias: aliases[0].alias, index: aliases[0].index });
    }
  }

  // Preserve the order in which a customer names places (e.g. "Shimla Manali").
  matches.sort((a, b) => a.index - b.index || b.alias.length - a.alias.length);
  return [...new Set(matches.map(match => match.destination))];
}

function sameDestinationSet(left: readonly string[], right: readonly string[]): boolean {
  return JSON.stringify(left.map(normalise).sort()) === JSON.stringify(right.map(normalise).sort());
}

/**
 * Keep facts from the current trip only. When a customer clearly names a different
 * destination after an existing trip, start a fresh context so old dates and party
 * sizes cannot leak into the new enquiry. Before the first destination is known,
 * earlier date/party answers are retained.
 */
function activeTripUserHistory(
  history: readonly { role: string; content: string }[]
): { messages: string[]; destinations: string[]; historyStartIndex: number } {
  const userEntries = history
    .map((item, historyIndex) => ({ ...item, historyIndex }))
    .filter(item => item.role === 'user');
  let activeDestinations: string[] = [];
  let contextStart = 0;

  userEntries.forEach((entry, index) => {
    const mentioned = findDestinations(entry.content);
    if (!mentioned.length) return;
    if (activeDestinations.length && !sameDestinationSet(activeDestinations, mentioned)) {
      contextStart = index;
    }
    activeDestinations = mentioned;
  });

  return {
    messages: userEntries.slice(contextStart).map(item => item.content),
    destinations: activeDestinations,
    historyStartIndex: userEntries[contextStart]?.historyIndex ?? 0
  };
}

/**
 * Return only the conversation from the start of the active trip. This keeps the
 * language model from seeing a previous destination's assistant messages after a
 * customer has explicitly switched destinations.
 */
export function getWhatsAppActiveTripConversationHistory<T extends { role: string; content: string }>(
  history: readonly T[]
): T[] {
  const context = activeTripUserHistory(history);
  return history.slice(context.historyStartIndex);
}

function packageMatchesDestinations(pkg: TravelPackage, destinations: readonly string[]): boolean {
  if (!destinations.length) return false;
  const searchableText = normalise([
    pkg.name,
    pkg.destination,
    ...(pkg.destinationSlugs ?? []),
    ...(pkg.highlights ?? [])
  ].join(' '));

  // For a multi-stop request, every requested place must be represented by the published journey.
  return destinations.every(destination => {
    const aliases = DESTINATION_ALIASES.find(item => item.destination === destination)?.aliases ?? [destination];
    return aliases.some(alias => searchableText.includes(normalise(alias)));
  });
}

function allMatches(pattern: RegExp, text: string): RegExpExecArray[] {
  const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
  const expression = new RegExp(pattern.source, flags);
  const matches: RegExpExecArray[] = [];
  let match: RegExpExecArray | null;
  while ((match = expression.exec(text)) !== null) {
    matches.push(match);
    if (!match[0].length) expression.lastIndex += 1;
  }
  return matches;
}

function findMonth(text: string): { monthYear?: string; monthOnly?: string } {
  const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const monthAlternation = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
  const fullDates: Array<{ index: number; monthYear: string }> = [];

  for (const match of allMatches(/\\b(20\\d{2})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\\d|3[01]))?\\b/i, text)) {
    fullDates.push({ index: match.index ?? 0, monthYear: monthNames[Number(match[2]) - 1] + ' ' + match[1] });
  }
  const monthFirstPattern = new RegExp('\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?(' + monthAlternation + ')\\b[\\s,/-]*(20\\d{2})\\b', 'ig');
  for (const match of allMatches(monthFirstPattern, text)) {
    fullDates.push({ index: match.index ?? 0, monthYear: MONTHS[match[1].toLowerCase()] + ' ' + match[2] });
  }
  const yearFirstPattern = new RegExp('\\b(20\\d{2})[\\s,/-]+(' + monthAlternation + ')\\b', 'ig');
  for (const match of allMatches(yearFirstPattern, text)) {
    fullDates.push({ index: match.index ?? 0, monthYear: MONTHS[match[2].toLowerCase()] + ' ' + match[1] });
  }
  fullDates.sort((a, b) => b.index - a.index);
  const monthOnlyPattern = new RegExp('\\b(' + monthAlternation + ')\\b', 'ig');
  const months = allMatches(monthOnlyPattern, text);
  const latestMonthOnly = months[months.length - 1];
  const latestFullDate = fullDates[0];

  // A later month-only correction (e.g. "actually July") keeps the year from
  // the active trip's previously stated full date.
  if (latestMonthOnly && latestFullDate && (latestMonthOnly.index ?? -1) > latestFullDate.index) {
    const year = /\b(20\d{2})\b/.exec(latestFullDate.monthYear)?.[1];
    if (year) return { monthYear: MONTHS[latestMonthOnly[1].toLowerCase()] + ' ' + year };
    return { monthOnly: MONTHS[latestMonthOnly[1].toLowerCase()] };
  }
  if (latestFullDate) return { monthYear: latestFullDate.monthYear };
  return latestMonthOnly ? { monthOnly: MONTHS[latestMonthOnly[1].toLowerCase()] } : {};
}

function countMatch(text: string, pattern: RegExp): number | undefined {
  const matches = allMatches(pattern, text);
  const match = matches[matches.length - 1];
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isInteger(value) && value >= 0 && value <= 100 ? value : undefined;
}

function findTravellers(
  text: string,
  history: readonly { role: string; content: string }[]
): Pick<WhatsAppRulePreferences, 'adults' | 'children' | 'travellers'> {
  let adults = countMatch(text, /(\d{1,3})\s*(?:adults?|grown[- ]?ups?|bade\s+log)/i);
  const childCounts = allMatches(/(\d{1,3})\s*(?:children|child|kids?|bachche|bachchon)/i, text);
  const noChildren = allMatches(/\b(?:no|zero|without)\s+(?:children|kids?)\b|bachche\s+nahi/i, text);
  const latestChildCount = childCounts[childCounts.length - 1];
  const latestNoChildren = noChildren[noChildren.length - 1];
  let children: number | undefined;
  if (latestNoChildren && (!latestChildCount || (latestNoChildren.index ?? -1) > (latestChildCount.index ?? -1))) {
    children = 0;
  } else if (latestChildCount) {
    const value = Number(latestChildCount[1]);
    if (Number.isInteger(value) && value >= 0 && value <= 100) children = value;
  }

  const latestUserIndex = history.map(item => item.role).lastIndexOf('user');
  const latestUserMessage = latestUserIndex >= 0 ? history[latestUserIndex].content.trim() : '';
  const previousAssistantMessage = history.slice(0, latestUserIndex).reverse().find(item => item.role === 'assistant')?.content ?? '';
  const standaloneCount = /^(\d{1,2})$/.exec(latestUserMessage);
  if (standaloneCount && latestUserIndex >= 0) {
    const value = Number(standaloneCount[1]);
    const asksChildren = /\bchildren\b[\s\S]{0,180}\b(?:0|zero|reply|bata|honge|saath)\b|\b(?:0|zero)\s+reply\b[\s\S]{0,120}\bchildren\b/i.test(previousAssistantMessage);
    const asksAdults = /\b(?:how many|number of|kitne|sankhya)\b[\s\S]{0,80}\b(?:adults?|grown[- ]?ups?|bade log)\b/i.test(previousAssistantMessage);
    if (asksChildren && value >= 0 && value <= 100) children = value;
    else if (asksAdults && value >= 1 && value <= 100) adults = value;
  }

  const total = countMatch(text, /\b(\d{1,3})\s*(?:travellers?|travelers?|persons?|people|pax|log)\b/i);
  return { adults, children, travellers: adults !== undefined && children !== undefined ? adults + children : total };
}

/**
 * Deterministic WhatsApp discovery. The package list is supplied by getAllPackages(),
 * which reads published Journeys only. This function never invents availability or quotes.
 */
export function buildWhatsAppRuleAnswer(
  history: readonly { role: string; content: string }[],
  publishedPackages: readonly TravelPackage[]
): WhatsAppRuleAnswer {
  const activeContext = activeTripUserHistory(history);
  const text = activeContext.messages.join(' ').slice(-6000);
  const eligiblePackages = publishedPackages.filter(pkg => pkg.status !== 'draft');
  const destinations = activeContext.destinations;
  const destination = destinations.length ? destinations.join(' + ') : undefined;
  const date = findMonth(text);
  const traveller = findTravellers(text, history);
  const preferences: WhatsAppRulePreferences = {
    ...(destination ? { destination } : {}),
    ...(date.monthYear ? { monthYear: date.monthYear } : {}),
    ...traveller
  };

  const latestCustomerMessage = [...history].reverse().find(item => item.role === 'user')?.content ?? '';
  if (/\b(?:are you (?:an? )?(?:ai|bot|human|real person)|are you human|are you a real person|is this (?:an? )?(?:ai|bot)|who am i talking to|kya tum (?:ai|bot|insaan|insan)|tum (?:ai|bot|insaan|insan) ho)\b/i.test(latestCustomerMessage)) {
    return {
      text: 'Main The Apex Voyager ka AI-powered travel assistant hoon. Main aapki trip planning aur published packages samajhne mein madad karta hoon; zaroorat padne par hamari human team bhi aapse baat kar sakti hai.',
      packages: [],
      handoff: false,
      preferences
    };
  }

  const missing: string[] = [];
  if (!destination) missing.push('destination (jaise Spiti, Kinnaur, Manali ya Kashmir)');
  if (!date.monthYear) missing.push(date.monthOnly ? date.monthOnly + ' ka year bhi bata dein (jaise ' + date.monthOnly + ' 2027)' : 'travel month aur year');
  if (missing.length) {
    // Destination and month/year are enough to show published options. Party details
    // are collected separately before supplier availability and final quotation.
    const nextQuestions = missing.slice(0, 2);
    const prompt = destination && !date.monthYear
      ? date.monthOnly
        ? 'Bilkul, ' + destination + ' trip mein madad karunga. ' + date.monthOnly + ' ka year bhi bata dein (jaise ' + date.monthOnly + ' 2027).'
        : 'Bilkul, ' + destination + ' trip plan karne mein madad karunga. Aap kis month aur year mein travel karna chahte hain?'
      : 'Bilkul! Published packages suggest karne ke liye bas ' + nextQuestions.join('; ') + ' bata dein.';
    return {
      text: prompt,
      packages: [],
      handoff: false,
      preferences
    };
  }

  // The earlier missing-field branch returns to the customer; keep this guard explicit for TypeScript and fail closed.
  if (!destination || !destinations.length) return { text: 'Aap kis destination par jana chahte hain?', packages: [], handoff: false, preferences };
  const criteria: SearchCriteria = { destination: destinations.join(' '), travellers: traveller.travellers, month: date.monthYear };
  const destinationPackages = eligiblePackages.filter(pkg => packageMatchesDestinations(pkg, destinations));
  const matches = searchJourneys(destinationPackages, criteria, 3);
  if (!matches.length) {
    return {
      text: destination + ' ke liye abhi hamare published packages mein exact matching journey nahi mili. Main aapki custom-trip enquiry owner ko bhej raha hoon. Team itinerary, availability aur final price manually confirm karegi. Abhi koi booking ya payment confirm nahi hua hai.',
      packages: [],
      handoff: true,
      preferences
    };
  }

  const partySummary = traveller.adults !== undefined
    ? traveller.adults + ' adults' + (traveller.children !== undefined ? ', ' + traveller.children + ' children' : '')
    : traveller.children !== undefined ? traveller.children + ' children' : 'traveller count not yet confirmed';
  const lines = [
    'Dhanyavaad! ' + destination + ' ke liye ' + date.monthYear + ' ki aapki requirement note kar li hai (' + partySummary + ').',
    'Ye hamare abhi published journeys mein se matching options hain:'
  ];
  matches.forEach((pkg, index) => {
    const dayPreview = (pkg.itinerary ?? []).slice(0, 3).map(day =>
      'Day ' + day.day + ': ' + day.title + (day.description ? ' — ' + day.description.replace(/\s+/g, ' ').trim().slice(0, 140) : '')
    );
    lines.push('', (index + 1) + '. ' + pkg.name, pkg.destination + ' · ' + pkg.duration);
    if (dayPreview.length) {
      lines.push('Day-wise itinerary preview: ' + dayPreview.join(' | '));
      if (pkg.itinerary.length > dayPreview.length) lines.push('Full itinerary: open the journey details link.');
    } else {
      lines.push('Day-wise itinerary: open the journey details link.');
    }
    lines.push('Details: https://www.theapexvoyager.in/journeys/' + encodeURIComponent(pkg.slug));
  });
  if (traveller.adults === undefined) {
    lines.push('', 'Final quotation se pehle kripya adults ki sankhya bata dein.');
  } else if (traveller.children === undefined) {
    lines.push('', 'Aapne ' + traveller.adults + ' adults bataye hain. Kya children bhi saath honge? Agar nahi, 0 reply karein. Is detail ki zaroorat final supplier quotation se pehle hogi.');
  }
  lines.push('', 'Aage badhne ke liye option number ya package ka exact naam reply karein. Hamari team availability aur final pricing manually confirm karegi. Package select hone tak booking ya payment confirm nahi hai.');
  return { text: lines.join('\n').slice(0, 3500), packages: matches, handoff: false, preferences };
}
