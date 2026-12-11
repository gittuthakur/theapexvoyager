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
 * Reads text after an explicit "Travellers:" (or "Traveller:") marker and recognises
 * values such as "2 Adults · 1 Child · 1 Room", even when the marker follows the package name
 * on the same line in a legacy booking request.
 */
export function parseTravellerCounts(message: unknown): TravellerCounts {
  if (typeof message !== 'string' || !message.trim()) return {};
  const lines = message.split(/\r?\n/, 20);
  const match = lines.map(line => ({ line, marker: /\btravellers?\s*:\s*/i.exec(line) })).find(x => x.marker);
  if (!match?.marker) return {};

  const start = match.marker.index + match.marker[0].length;
  const bounded = match.line.slice(start, start + 300);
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
