import { searchJourneys } from '@/lib/assistant/search';
import type { SearchCriteria } from '@/lib/assistant/schema';
import type { TravelPackage } from '@/types/package';

export interface WhatsAppRulePreferences {
  destination?: string;
  monthYear?: string;
  travelStartDate?: Date;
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

const DESTINATION_ALIASES: Array<{ destination: string; aliases: string[] }> = [
  { destination: 'Spiti Valley', aliases: ['spiti valley', 'spiti'] },
  { destination: 'Kinnaur', aliases: ['kinnaur', 'sangla', 'kalpa'] },
  { destination: 'Manali', aliases: ['manali', 'kullu'] },
  { destination: 'Shimla', aliases: ['shimla'] },
  { destination: 'Tirthan Valley', aliases: ['tirthan valley', 'tirthan', 'jibhi'] },
  { destination: 'Dharamshala', aliases: ['dharamshala', 'mcleodganj', 'mcleod ganj'] },
  { destination: 'Dalhousie', aliases: ['dalhousie', 'khajjiar'] },
  { destination: 'Kashmir', aliases: ['jammu and kashmir', 'jammu & kashmir', 'kashmir', 'srinagar', 'gulmarg', 'pahalgam'] },
  { destination: 'Uttarakhand', aliases: ['uttarakhand', 'rishikesh', 'mussoorie', 'nainital'] },
  { destination: 'Himachal Pradesh', aliases: ['himachal pradesh', 'himachal'] }
];

const normalise = (value: string) => value.toLocaleLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

function joinUserHistory(history: readonly { role: string; content: string }[]): string {
  return history.filter(item => item.role === 'user').map(item => item.content).join(' ').slice(-6000);
}

function findDestination(text: string, packages: readonly TravelPackage[]): string | undefined {
  const haystack = normalise(text);
  const candidates = DESTINATION_ALIASES.flatMap(item => item.aliases.map(alias => ({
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

function findMonth(text: string): { monthYear?: string; monthOnly?: string; date?: Date } {
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?\b/.exec(text);
  if (iso) {
    const year = Number(iso[1]), month = Number(iso[2]);
    const date = new Date(Date.UTC(year, month - 1, 1));
    return { monthYear: date.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }) + ' ' + year, date };
  }
  const monthAlternation = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
  const monthFirst = new RegExp('\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?(' + monthAlternation + ')\\b[\\s,/-]*(20\\d{2})\\b', 'i').exec(text);
  const yearFirst = new RegExp('\\b(20\\d{2})[\\s,/-]+(' + monthAlternation + ')\\b', 'i').exec(text);
  const match = monthFirst ?? yearFirst;
  if (match) {
    const monthName = MONTHS[(monthFirst ? match[1] : match[2]).toLowerCase()];
    const year = Number(monthFirst ? match[2] : match[1]);
    const monthNumber = Object.values(MONTHS).indexOf(monthName) >= 0
      ? ['January','February','March','April','May','June','July','August','September','October','November','December'].indexOf(monthName) + 1
      : 1;
    const date = new Date(Date.UTC(year, monthNumber - 1, 1));
    return { monthYear: monthName + ' ' + year, date };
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
  const adults = countMatch(text, /\b(\d{1,3})\s*(?:adults?|grown[- ]?ups?|bade\s+log|वयस्क)\b/i);
  let children = countMatch(text, /\b(\d{1,3})\s*(?:children|child|kids?|bachche|bachchon|बच्चे|बच्चों)\b/i);
  if (children === undefined && /\b(?:no|zero|without)\s+(?:children|kids?)\b|बच्चे\s+नहीं/i.test(text)) children = 0;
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
    ...(date.date ? { travelStartDate: date.date } : {}),
    ...traveller
  };

  const missing: string[] = [];
  if (!destination) missing.push('destination (jaise Spiti, Kinnaur, Manali ya Kashmir)');
  if (!date.monthYear) missing.push(date.monthOnly ? date.monthOnly + ' ' + new Date().getFullYear() + ' ya agle saal ka year' : 'travel month aur year');
  if (traveller.adults === undefined || traveller.children === undefined) missing.push('kitne adults aur kitne children (0 bhi bata sakte hain)');
  if (missing.length) {
    return {
      text: 'Bilkul! Aapki trip plan karne ke liye bas ' + missing.join('; ') + ' bata dein. Hum sirf published packages hi suggest karenge.',
      packages: [],
      handoff: false,
      preferences
    };
  }

  const criteria: SearchCriteria = { destination, travellers: traveller.travellers, month: date.monthYear };
  const matches = searchJourneys(eligiblePackages, criteria, 3);
  if (!matches.length) {
    return {
      text: destination + ' ke liye abhi hamare published packages mein exact matching journey nahi mili. Main aapki custom-trip enquiry owner ko bhej raha hoon. Team itinerary, availability aur final price manually confirm karegi. Abhi koi booking ya payment confirm nahi hua hai.',
      packages: [],
      handoff: true,
      preferences
    };
  }

  const lines = [
    'Dhanyavaad! ' + destination + ' ke liye ' + date.monthYear + ' ki aapki requirement note kar li hai (' + traveller.adults + ' adults, ' + traveller.children + ' children).',
    'Ye hamare abhi published journeys mein se matching options hain:'
  ];
  matches.forEach((pkg, index) => {
    lines.push('', (index + 1) + '. ' + pkg.name, pkg.destination + ' · ' + pkg.duration, 'Details: https://www.theapexvoyager.in/journeys/' + encodeURIComponent(pkg.slug));
  });
  lines.push('', 'Aage badhne ke liye option number ya package ka exact naam reply karein. Hamari team availability aur final pricing manually confirm karegi. Package select hone tak booking ya payment confirm nahi hai.');
  return { text: lines.join('\n').slice(0, 3500), packages: matches, handoff: false, preferences };
}
