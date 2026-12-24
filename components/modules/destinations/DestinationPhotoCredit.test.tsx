import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The hero's two action buttons need the Next.js router, which is not mounted in a static render; they are unrelated to photos.
vi.mock('@/components/modules/DestinationPlanJourneyButton', () => ({ default: () => null }));
vi.mock('@/components/modules/WhatsAppEnquireButton', () => ({ default: () => null }));

import DestinationCard from '@/components/modules/DestinationCard';
import PopularDestinationCard from '@/components/modules/PopularDestinationCard';
import DestinationHero from '@/components/modules/destinations/DestinationHero';
import SeasonalDiscovery from '@/components/modules/destinations/SeasonalDiscovery';
import DestinationStayCard from '@/components/modules/DestinationStayCard';
import { seasons } from '@/config/seasons.config';
import { canShowImageWithoutCredit, destinationImageState } from '@/lib/destinationPhoto';
import type { Destination } from '@/types/destination';
import { DestinationPhotoCredit } from './DestinationPhotoCredit';

const BY_PLACE = '/api/places/photo/by-place?placeId=ChIJd1&i=0&w=1200&k=0123456789abcdef&kind=destination';
const CREDIT = { authors: [{ displayName: 'Asha Verma', uri: 'https://www.google.com/maps/contrib/1' }, { displayName: 'Ravi Rao' }], googleMapsUri: 'https://www.google.com/maps/photo/1' };
const base: Destination = { slug: 'hadimba', title: 'Hadimba Temple', category: 'Culture', description: 'x', toursCount: 0, image: '/curated.jpg', placeId: 'ChIJd1', rating: 4.6, userRatingCount: 120 };
const credited: Destination = { ...base, image: BY_PLACE, photoCredit: CREDIT };
const uncredited: Destination = { ...base, image: BY_PLACE };
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

afterEach(() => vi.unstubAllEnvs());

describe('destinationImageState', () => {
  it('curated image -> curated; by-place + complete credit -> credited; by-place without one -> blocked', () => {
    expect(destinationImageState(base)).toBe('curated');
    expect(destinationImageState(credited)).toBe('credited');
    expect(destinationImageState(uncredited)).toBe('blocked');
    expect(destinationImageState({ image: BY_PLACE, photoCredit: { authors: [], googleMapsUri: 'https://x.test/' } })).toBe('blocked');
    expect(destinationImageState({ image: BY_PLACE, photoCredit: { authors: [{ displayName: 'A' }], googleMapsUri: '' } })).toBe('blocked');
    expect(canShowImageWithoutCredit(base)).toBe(true);
    expect(canShowImageWithoutCredit(credited)).toBe(false);
  });
});

describe('DestinationPhotoCredit', () => {
  it('shows each author (linked when Google gave a profile), and a link to the photo on Google Maps', () => {
    const html = renderToStaticMarkup(<DestinationPhotoCredit credit={CREDIT} />);
    expect(text(html)).toBe('Photo by Asha Verma , Ravi Rao · Google Maps');
    expect(html).toContain('href="https://www.google.com/maps/contrib/1"');
    expect(html).toContain('href="https://www.google.com/maps/photo/1"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html.match(/<a /g)).toHaveLength(2); // Ravi Rao has no profile link: plain text, nothing invented
  });

  it('renders nothing without a complete credit', () => {
    expect(renderToStaticMarkup(<DestinationPhotoCredit credit={undefined} />)).toBe('');
    expect(renderToStaticMarkup(<DestinationPhotoCredit credit={{ authors: [], googleMapsUri: 'https://x.test/' }} />)).toBe('');
    expect(renderToStaticMarkup(<DestinationPhotoCredit credit={{ authors: [{ displayName: 'A' }], googleMapsUri: '' }} />)).toBe('');
  });
});

describe.each([
  ['DestinationCard', (d: Destination) => <DestinationCard destination={d} />],
  ['PopularDestinationCard', (d: Destination) => <PopularDestinationCard destination={d} />]
] as const)('%s', (_name, render) => {
  it('a credited Google photo is shown with the visible credit, and the credit is NOT inside the card link', () => {
    const html = renderToStaticMarkup(render(credited));
    expect(html).toContain('by-place?placeId=ChIJd1');
    expect(text(html)).toContain('Photo by Asha Verma');
    expect(html).toContain('href="https://www.google.com/maps/photo/1"');
    const cardLink = html.slice(html.indexOf('<a '), html.indexOf('</a>') + 4);
    expect(cardLink).not.toContain('Photo by');
    expect(cardLink).not.toContain('google.com/maps');
  });

  it('missing attribution: a Google photo without a credit is NOT rendered at all; the placeholder is shown instead, rating kept', () => {
    const html = renderToStaticMarkup(render(uncredited));
    expect(html).not.toContain('by-place');
    expect(html).not.toContain('Photo by');
    expect(text(html)).toContain('4.6');
  });

  it('fallback: a curated image renders exactly as before, with no credit', () => {
    const html = renderToStaticMarkup(render({ ...base, placeId: undefined }));
    expect(html).toContain('curated.jpg');
    expect(html).not.toContain('Photo by');
  });
});

describe('DestinationHero', () => {
  const hero = (d: Destination) => renderToStaticMarkup(<DestinationHero destination={d} />);

  it('shows the credited photo with its credit over the image', () => {
    const html = hero(credited);
    expect(html).toContain('by-place?placeId=ChIJd1');
    expect(text(html)).toContain('Photo by Asha Verma');
    expect(html).toContain('href="https://www.google.com/maps/photo/1"');
  });

  it('missing attribution: a Google photo without a credit is replaced by the placeholder', () => {
    const html = hero(uncredited);
    expect(html).not.toContain('by-place');
    expect(html).not.toContain('Photo by');
  });

  it('fallback: a curated hero is unchanged and shows no credit', () => {
    const html = hero({ ...base, placeId: undefined });
    expect(html).toContain('curated.jpg');
    expect(html).not.toContain('Photo by');
  });
});

describe('places that cannot carry a visible credit never show a Google photo', () => {
  const seasonal = (d: Destination) => renderToStaticMarkup(<SeasonalDiscovery destinations={[{ ...d, seasons: [seasons[1].label] }]} />);
  const stay = (d: Destination) => renderToStaticMarkup(<DestinationStayCard destinations={[d]} />);

  it.each([
    ['SeasonalDiscovery thumbnail', seasonal],
    ['DestinationStayCard', stay]
  ] as const)('%s: a Google photo (credited or not) is never shown, and no credit text appears', (_name, render) => {
    for (const destination of [credited, uncredited]) {
      const html = render(destination);
      expect(html).toContain('Hadimba Temple'); // the card itself still renders
      expect(html).not.toContain('by-place');
      expect(html).not.toContain('Photo by');
    }
  });

  it.each([
    ['SeasonalDiscovery thumbnail', seasonal],
    ['DestinationStayCard', stay]
  ] as const)('%s: a curated image is unchanged (fallback path)', (_name, render) => {
    expect(render({ ...base, placeId: undefined })).toContain('curated.jpg');
  });
});

describe('the report link (flagContentUri)', () => {
  const REPORT = 'https://www.google.com/local/imagery/report/?image_key=abc';

  it('is shown, opening in a new tab, only when Google supplied it', () => {
    const html = renderToStaticMarkup(<DestinationPhotoCredit credit={{ ...CREDIT, flagContentUri: REPORT }} />);
    expect(html).toContain(`href="${REPORT}"`);
    expect(text(html)).toContain('Report');
    expect(html).toMatch(new RegExp(`href="${REPORT.replace(/[?]/g, '\\?')}"[^>]*rel="noopener noreferrer"`));
  });

  it('is not shown, and nothing stands in for it, when Google supplied none', () => {
    const html = renderToStaticMarkup(<DestinationPhotoCredit credit={CREDIT} />);
    expect(text(html)).not.toContain('Report');
    expect(html).not.toContain('/report');
  });

  it('the author and the photo link are still shown with it', () => {
    const html = text(renderToStaticMarkup(<DestinationPhotoCredit credit={{ ...CREDIT, flagContentUri: REPORT }} />));
    expect(html).toContain('Photo by');
    expect(html).toContain('Asha Verma');
    expect(html).toContain('Google Maps');
  });
});

// Google Maps attribution format (https://developers.google.com/maps/documentation/places/web-service/policies): the logo "whenever possible", the text
// "Google Maps" only where space is limited, then at 12 to 16sp and never wrapped; the outlined logo on a busy background; unmodified; labelled "Google Maps".
describe('Google Maps attribution format', () => {
  const html = (props: { logo?: boolean }) => renderToStaticMarkup(<DestinationPhotoCredit credit={CREDIT} {...props} />);

  it('the roomy variant (destination hero) carries the OFFICIAL outlined logo for a busy background, unmodified, with the accessible name "Google Maps", inside the same container', async () => {
    const { GOOGLE_MAPS_LOGO_ASSETS } = await import('@/components/ui/GoogleMapsAttribution');
    const out = html({ logo: true });
    expect(out).toContain('data-google-maps-attribution="logo"');
    expect(out).toContain(`src="${GOOGLE_MAPS_LOGO_ASSETS.busyDark?.src}"`);
    expect(out).toContain(`width="${GOOGLE_MAPS_LOGO_ASSETS.busyDark?.width}"`);
    expect(out).toContain(`height="${GOOGLE_MAPS_LOGO_ASSETS.busyDark?.height}"`);
    expect(out).toContain('alt="Google Maps"');
    expect(text(out)).toContain('View photo on Google Maps'); // the link to the individual photo is still there
    expect(out.match(/<div[^>]*bg-black\/60/g)).toHaveLength(1); // one container holds the credit line and the logo
  });

  it('the space-limited variant (a card) uses the text form: "Google Maps" at 12px (not 11px), on one line', () => {
    const out = html({});
    expect(out).toContain('text-xs');
    expect(out).not.toContain('text-[11px]');
    expect(out).toMatch(/whitespace-nowrap[^>]*>Google Maps<\/a>/);
    expect(out).not.toContain('data-google-maps-attribution');
  });

  it('every credit still names the author and links to the individual photo on Google Maps', () => {
    for (const logo of [false, true]) {
      const out = html({ logo });
      expect(out).toContain('Asha Verma');
      expect(out).toContain('href="https://www.google.com/maps/contrib/1"');
      expect(out).toContain(`href="${CREDIT.googleMapsUri}"`);
    }
  });

  it('a hero with a Google photo but no complete credit shows the placeholder, never the photo (no attribution = no photo)', () => {
    expect(renderToStaticMarkup(<DestinationPhotoCredit credit={undefined} logo />)).toBe('');
    expect(renderToStaticMarkup(<DestinationPhotoCredit credit={{ ...CREDIT, authors: [] }} logo />)).toBe('');
  });
});

// Google: "Prevent browsers from translating Google Maps by using the HTML attribute translate=\"no\"" (policies page, Google Maps attribution).
describe('"Google Maps" is protected from browser translation', () => {
  const html = (props: { logo?: boolean }) => renderToStaticMarkup(<DestinationPhotoCredit credit={CREDIT} {...props} />);
  const occurrences = (out: string) => (out.match(/translate="no"/g) ?? []).length;

  it('the text form (a card): the "Google Maps" link itself is translate="no", with its URL, tab behaviour, class and text unchanged', () => {
    const out = html({});
    expect(out).toMatch(new RegExp('<a href="' + CREDIT.googleMapsUri.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '" target="_blank" rel="noopener noreferrer" translate="no" class="whitespace-nowrap underline">Google Maps</a>'));
    expect(occurrences(out)).toBe(1);
  });

  it('the logo form (the hero): only the words "Google Maps" are protected, so "View photo on" can still be translated', () => {
    const out = html({ logo: true });
    expect(out).toContain('View photo on <span translate="no">Google Maps</span></a>');
    expect(out).toContain(`href="${CREDIT.googleMapsUri}"`);
    expect(out).toContain('alt="Google Maps"'); // the official logo keeps its accessible name
    expect(occurrences(out)).toBe(1);
  });

  it('nothing else is marked untranslatable: the author name and the "Photo by" words stay translatable, and so does the report link', () => {
    const out = renderToStaticMarkup(<DestinationPhotoCredit credit={{ ...CREDIT, flagContentUri: 'https://www.google.com/local/imagery/report/?image_key=abc' }} />);
    expect(occurrences(out)).toBe(1);
    expect(out).toMatch(/<a href="https:\/\/www\.google\.com\/local\/imagery\/report[^"]*" target="_blank" rel="noopener noreferrer" class="whitespace-nowrap underline">Report<\/a>/);
    expect(out).not.toMatch(/translate="no"[^>]*>Asha Verma/);
  });
});


describe('production local Google photo fallback', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_PHOTOS_MODE', '');
  });

  it('treats Google photo URLs as local editorial images without requiring a Google photo credit', () => {
    expect(destinationImageState(credited)).toBe('curated');
    expect(destinationImageState(uncredited)).toBe('curated');
    expect(canShowImageWithoutCredit(credited)).toBe(true);
  });

  it.each([
    ['DestinationCard', (d: Destination) => <DestinationCard destination={d} />],
    ['PopularDestinationCard', (d: Destination) => <PopularDestinationCard destination={d} />],
    ['DestinationHero', (d: Destination) => <DestinationHero destination={d} />],
    ['SeasonalDiscovery', (d: Destination) => <SeasonalDiscovery destinations={[{ ...d, seasons: [seasons[1].label] }]} />],
    ['DestinationStayCard', (d: Destination) => <DestinationStayCard destinations={[d]} />]
  ] as const)('%s uses a local image and omits Google photo proxy URLs and stale credits', (_name, render) => {
    const html = renderToStaticMarkup(render(credited));
    expect(html).not.toContain('/api/places/photo');
    expect(html).not.toContain('Photo by Asha Verma');
    expect(html).toContain('Villas-and-Cottages.jpg');
  });
});
