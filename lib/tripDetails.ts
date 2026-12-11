/**
 * Extract only explicitly labelled traveller counts from legacy enquiry free text.
 * This deliberately does not infer a group breakdown from a generic total such as "3 travellers".
 */
export interface TravellerCounts {
  adults?: number;
  children?: number;
  infants?: number;
  rooms?: number;
}

function count(line: string, pattern: RegExp, min: number, max: number): number | undefined {
  const match = line.match(pattern);
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isInteger(value) && value >= min && value <= max ? value : undefined;
}

/**
 * Reads the single line beginning "Travellers:" (or "Traveller:") and recognises
 * values such as "2 Adults · 1 Child · 1 Room". Unlabelled prose is ignored.
 */
export function parseTravellerCounts(message: unknown): TravellerCounts {
  if (typeof message !== 'string' || !message.trim()) return {};
  const line = message.split(/\r?\n/, 20).find(part => /^\s*travellers?\s*:/i.test(part));
  if (!line) return {};

  const bounded = line.slice(0, 300);
  const adults = count(bounded, /\b(\d{1,3})\s*adults?\b/i, 1, 100);
  const children = count(bounded, /\b(\d{1,3})\s*child(?:ren)?\b/i, 0, 100);
  const infants = count(bounded, /\b(\d{1,3})\s*infants?\b/i, 0, 100);
  const rooms = count(bounded, /\b(\d{1,2})\s*rooms?\b/i, 1, 50);

  return {
    ...(adults !== undefined ? { adults } : {}),
    ...(children !== undefined ? { children } : {}),
    ...(infants !== undefined ? { infants } : {}),
    ...(rooms !== undefined ? { rooms } : {})
  };
}
