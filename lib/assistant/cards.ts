import { isValidPrice } from '@/lib/pricing';
import { buildStartingFromLabel } from '@/lib/journeyPriceDisplay';
import type { TravelPackage } from '@/types/package';

export interface AssistantCard {
  slug: string;
  name: string;
  /** Always the real journey detail page. */
  url: string;
  destination: string;
  duration: string;
  image?: string;
  shortDescription?: string;
  highlights?: string[];
  itinerary?: Array<{ day: number; title: string; description: string }>;
  /** Present only when the stored price is a real positive number; built by the site's own price formatter. */
  priceLabel?: string;
  /** Verbatim `inclusions` entries from the database, only when any exist. */
  inclusions?: string[];
}

const MAX_INCLUSIONS = 4;
const MAX_INCLUSION_CHARS = 140;
const MAX_HIGHLIGHTS = 3;
const MAX_HIGHLIGHT_CHARS = 120;
const MAX_ITINERARY_DAYS = 3;
const MAX_ITINERARY_CHARS = 180;

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/[\\u0000-\\u001F\\u007F]/g, " ").replace(/\\s+/g, " ").trim();
  return text ? text.slice(0, max) : undefined;
}

function safeImage(value: unknown): string | undefined {
  return typeof value === 'string' && (value.startsWith('/') && !value.startsWith('//') ? true : value.startsWith('https://')) ? value : undefined;
}

/** Cards are built only from a published package's own verified fields. Nothing here comes from the model. */
export function buildCard(pkg: TravelPackage): AssistantCard {
  const inclusions = (pkg.inclusions ?? [])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, MAX_INCLUSIONS)
    .map((item) => item.trim().slice(0, MAX_INCLUSION_CHARS));
  const highlights = (pkg.highlights ?? [])
    .map((item) => cleanText(item, MAX_HIGHLIGHT_CHARS))
    .filter((item): item is string => Boolean(item))
    .slice(0, MAX_HIGHLIGHTS);
  const itinerary = (pkg.itinerary ?? [])
    .filter((item) => Number.isInteger(item.day) && item.day > 0)
    .slice(0, MAX_ITINERARY_DAYS)
    .map((item) => ({
      day: item.day,
      title: cleanText(item.title, 100) ?? `Day ${item.day}`,
      description: cleanText(item.description, MAX_ITINERARY_CHARS) ?? ""
    }));
  return {
    slug: pkg.slug,
    name: pkg.name,
    url: `/journeys/${encodeURIComponent(pkg.slug)}`,
    destination: pkg.destination,
    duration: pkg.duration,
    image: safeImage(pkg.image),
    shortDescription: cleanText(pkg.shortDescription, 260),
    highlights: highlights.length ? highlights : undefined,
    itinerary: itinerary.length ? itinerary : undefined,
    priceLabel: isValidPrice(pkg.price) ? buildStartingFromLabel(pkg.price) : undefined,
    inclusions: inclusions.length ? inclusions : undefined
  };
}
