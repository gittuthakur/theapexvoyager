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

function joinUserHistory(history: readonly { role: string; content: string }[]): string {
  return history.filter(item => item.role === 'user').map(item => item.content).join(' ').slice(-6000);
}

function packageMatchesDestination(pkg: TravelPackage, destination: string): boolean {
  const aliases = DESTINATION_ALIASES.find(item => item.destination === destination)?.aliases ?? [destination];
  const searchableText = normalise([
    pkg.name,
    pkg.destination,
    ...(pkg.destinationSlugs ?? []),
    ...(pkg.highlights ?? [])
  ].join(' '));
  // Every alias is destination-specific; do not let a generic word such as "Valley" match Spiti for a Jibhi enquiry.
  return aliases.some(alias => searchableText.includes(normalise(alias)));
}

function findDestination(text: string, packages: readonly TravelPackage[]): string | undefined {
  const haystack = normalise(text);
  const candidates: Array<{ destination: string; alias: string }> = DESTINATION_ALIASES.flatMap(item => item.aliases.map(alias => ({
    destination: item.destination,
    alias: normalise(alias)
  })));
  for (const pkg of packages) {
    const values = [pkg.name, pkg.destination, ...(pkg.destinationSlugs ?? [])];
    for (const value of values) {
      const phrase = normalise(value);
      if (phrase.length >= 3) candidates.push({ destination: value.replace(/[-_]+/g, ' '), alias: phrase });
    }
  }
  candidates.sort((a, b) => b.alias.length - a.alias.length);
  return candidates.find(candidate => haystack.includes(candidate.alias))?.destination;
}

function findMonth(text: string): { monthYear?: string; monthOnly?: string } {
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?\b/.exec(text);
  if (iso) {
    const year = Number(iso[1]), month = Number(iso[2]);
    const monthName = ['January','February','March','April','May','June','July','August','September','October','November','December'][month - 1];
    return { monthYear: monthName + ' ' + year };
  }
  const monthAlternation = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
  const monthFirst = new RegExp('\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?(' + monthAlternation + ')\\b[\\s,/-]*(20\\d{2})\\b', 'i').exec(text);
  const yearFirst = new RegExp('\\b(20\\d{2})[\\s,/-]+(' + monthAlternation + ')\\b', 'i').exec(text);
  const match = monthFirst ?? yearFirst;
  if (match) {
    const monthName = MONTHS[(monthFirst ? match[1] : match[2]).toLowerCase()];
    const year = Number(monthFirst ? match[2] : match[1]);
    return { monthYear: monthName + ' ' + year };
  }
  const monthOnly = new RegExp('\\b(' + monthAlternation + ')\\b', 'i').exec(text);
  return monthOnly ? { monthOnly: MONTHS[monthOnly[1].toLowerCase()] } : {};
}

function countMatch(text: string, pattern: RegExp): number | undefined {
  const match = pattern.exec(text);
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isInteger(value) && value >= 0 && value <= 100 ? value : undefined;
}

function findTravellers(text: string): Pick<WhatsAppRulePreferences, 'adults' | 'children' | 'travellers'> {
  const adults = countMatch(text, /(\d{1,3})\s*(?:adults?|grown[- ]?ups?|bade\s+log)/i);
  let children = countMatch(text, /(\d{1,3})\s*(?:children|child|kids?|bachche|bachchon)/i);
  if (children === undefined && /\b(?:no|zero|without)\s+(?:children|kids?)\b|bachche\s+nahi/i.test(text)) children = 0;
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
  const text = joinUserHistory(history);
  const eligiblePackages = publishedPackages.filter(pkg => pkg.status !== 'draft');
  const destination = findDestination(text, eligiblePackages);
  const date = findMonth(text);
  const traveller = findTravellers(text);
  const preferences: WhatsAppRulePreferences = {
    ...(destination ? { destination } : {}),
    ...(date.monthYear ? { monthYear: date.monthYear } : {}),
    ...traveller
  };

  const latestCustomerMessage = [...history].reverse().find(item => item.role === 'user')?.content ?? '';
  if (/\\b(?:are you (?:an? )?(?:ai|bot|human|real person)|are you human|are you a real person|is this (?:an? )?(?:ai|bot)|who am i talking to|kya tum (?:ai|bot|insaan|insan)|tum (?:ai|bot|insaan|insan) ho)\\b/i.test(latestCustomerMessage)) {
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
    return {
      text: 'Bilkul! Published packages suggest karne ke liye bas ' + nextQuestions.join('; ') + ' bata dein.',
      packages: [],
      handoff: false,
      preferences
    };
  }

  // The earlier missing-field branch returns to the customer; keep this guard explicit for TypeScript and fail closed.
  if (!destination) return { text: 'Aap kis destination par jana chahte hain?', packages: [], handoff: false, preferences };
  const criteria: SearchCriteria = { destination, travellers: traveller.travellers, month: date.monthYear };
  const destinationPackages = eligiblePackages.filter(pkg => packageMatchesDestination(pkg, destination));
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
