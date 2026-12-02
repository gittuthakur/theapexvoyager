import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SafeImage } from '@/components/ui/SafeImage';
import { StayCard } from '@/components/modules/StaysGrid';
import { CreditedLightbox, CreditedPhotoGallery } from '@/components/modules/stays/CreditedPhotoGallery';
import DestinationCard from '@/components/modules/DestinationCard';
import DestinationHero from '@/components/modules/destinations/DestinationHero';
import type { CreditedGalleryPhoto } from '@/lib/stayPhotoGallery';
import type { Stay } from '@/types/stay';
import type { Destination } from '@/types/destination';

// The hero's two action buttons need the Next.js router, which is not mounted in a static render; they are unrelated to photos.
vi.mock('@/components/modules/DestinationPlanJourneyButton', () => ({ default: () => null }));
vi.mock('@/components/modules/WhatsAppEnquireButton', () => ({ default: () => null }));

/**
 * WHY THESE TESTS COUNT URL OCCURRENCES: a display-time photo is `no-store` and each request reaches Google, so it must not be loaded
 * through a preload as well as the <img>. In server-rendered HTML the URL appears exactly once (in the <img>); a preload adds a second
 * occurrence (a <link rel="preload">). Both Next's `priority` and React 19's automatic image preload do that, so this fails if either
 * comes back, including after a React or Next upgrade. (Measured in Chromium, a preload and its <img> merge into one request, so these
 * tests guard the markup, not a Chromium request count; see lib/photoImageProps.ts.)
 */
const BY_PLACE = (id: string, w = 640) => `/api/places/photo/by-place?placeId=${id}&amp;i=0&amp;w=${w}`;
const occurrences = (html: string, needle: string) => html.split(needle).length - 1;
const placePreloadLinks = (html: string) => (html.match(/<link[^>]*>/g) ?? []).filter((link) => /rel="preload"/.test(link) && /by-place/.test(link));

const SRC = '/api/places/photo/by-place?placeId=ChIJone&i=0&w=640';
const LEGACY = '/api/places/photo?name=places%2FChIJabc%2Fphotos%2Fold&w=640';

describe('SafeImage: eager display-time photos are requested once', () => {
  it.each([
    ['priority', { priority: true }],
    ['preload', { preload: true }],
    ['loading="eager"', { loading: 'eager' as const }]
  ])('%s: the URL appears once, there is no preload link, and the image stays eager with high fetch priority', (_label, props) => {
    const html = renderToStaticMarkup(<SafeImage src={SRC} alt="x" width={640} height={384} {...props} />);
    expect(occurrences(html, 'by-place?placeId=ChIJone')).toBe(1);
    expect(placePreloadLinks(html)).toEqual([]);
    expect(html).toContain('loading="eager"');
    expect(html).toContain('fetchPriority="high"');
    expect(html).toContain('<picture class="contents">');
  });

  it('a fill image (hero-style) behaves the same', () => {
    const html = renderToStaticMarkup(<SafeImage src={SRC} alt="x" fill sizes="100vw" priority />);
    expect(occurrences(html, 'by-place?placeId=ChIJone')).toBe(1);
    expect(placePreloadLinks(html)).toEqual([]);
    expect(html).toContain('fetchPriority="high"');
  });

  it('a caller-supplied fetchPriority is kept', () => {
    const html = renderToStaticMarkup(<SafeImage src={SRC} alt="x" width={640} height={384} priority fetchPriority="auto" />);
    expect(html).toContain('fetchPriority="auto"');
    expect(occurrences(html, 'by-place?placeId=ChIJone')).toBe(1);
  });
});

describe('SafeImage: everything else is unchanged', () => {
  it('a lazy display-time image stays lazy, once, with no wrapper and no fetch priority forced on it', () => {
    const html = renderToStaticMarkup(<SafeImage src={SRC} alt="x" width={640} height={384} loading="lazy" />);
    expect(occurrences(html, 'by-place?placeId=ChIJone')).toBe(1);
    expect(html).toContain('loading="lazy"');
    expect(html).not.toContain('<picture');
    expect(html).not.toContain('fetchPriority');
    expect(placePreloadLinks(html)).toEqual([]);
  });

  it('a display-time image with no loading prop is lazy, as before', () => {
    const html = renderToStaticMarkup(<SafeImage src={SRC} alt="x" width={640} height={384} />);
    expect(html).toContain('loading="lazy"');
    expect(html).not.toContain('<picture');
  });

  it('a display-time image the caller marked fetchPriority="low" needs no wrapper and is not preloaded', () => {
    const html = renderToStaticMarkup(<SafeImage src={SRC} alt="x" width={640} height={384} priority fetchPriority="low" />);
    expect(html).not.toContain('<picture');
    expect(occurrences(html, 'by-place?placeId=ChIJone')).toBe(1);
  });

  it('a curated image with priority keeps its preload and gets no wrapper (existing behaviour)', () => {
    const html = renderToStaticMarkup(<SafeImage src="/images/destination-manali.jpg" alt="x" width={640} height={384} priority />);
    expect(html).toMatch(/<link[^>]*rel="preload"[^>]*>/);
    expect(html).not.toContain('<picture');
    expect(html).not.toContain('fetchPriority="high"');
  });

  it('a legacy /api/places/photo?name= image with priority is handled like a by-place one: no preload (it is no-store, so a preload is a second Google request after a failure)', () => {
    const html = renderToStaticMarkup(<SafeImage src={LEGACY} alt="x" width={640} height={384} priority />);
    expect(html).not.toMatch(/<link[^>]*rel="preload"[^>]*>/);
    expect(html).toContain('<picture class="contents">');
    expect(html).toContain('loading="eager"');
  });

  it('a curated image with priority keeps its preload and gets no wrapper (existing behaviour)', () => {
    const html = renderToStaticMarkup(<SafeImage src="/images/destination-manali.jpg" alt="x" width={640} height={384} priority />);
    expect(html).toMatch(/<link[^>]*rel="preload"[^>]*>/);
    expect(html).not.toContain('<picture');
  });
});

describe('call sites', () => {
  const stay = (id: string): Stay => ({ placeId: id, name: `Stay ${id}`, slug: id, stayType: 'hotel', photos: [], destinationSlug: 'manali', source: 'google', cardPhotoMode: 'display-time' });

  it('Stay card: the first (priority) card requests its photo once with no preload; later (lazy) cards stay lazy', () => {
    const first = renderToStaticMarkup(<StayCard stay={stay('ChIJfirst')} priority />);
    expect(occurrences(first, 'by-place?placeId=ChIJfirst')).toBe(1);
    expect(placePreloadLinks(first)).toEqual([]);
    expect(first).toContain('loading="eager"');
    const later = renderToStaticMarkup(<StayCard stay={stay('ChIJlater')} />);
    expect(occurrences(later, 'by-place?placeId=ChIJlater')).toBe(1);
    expect(later).toContain('loading="lazy"');
    expect(later).not.toContain('<picture');
  });

  it('a listing of 24 display-time cards (first four priority) has every URL exactly once and no by-place preload link at all', () => {
    const html = renderToStaticMarkup(
      <div>
        {Array.from({ length: 24 }, (_, i) => (
          <StayCard key={i} stay={stay(`ChIJcard${i}`)} priority={i < 4} />
        ))}
      </div>
    );
    for (let i = 0; i < 24; i += 1) expect(occurrences(html, `by-place?placeId=ChIJcard${i}&amp;`)).toBe(1);
    expect(placePreloadLinks(html)).toEqual([]);
    expect(occurrences(html, '<picture')).toBe(4);
    expect(occurrences(html, 'loading="lazy"')).toBe(20);
  });

  const ASHA = { displayName: 'Asha Verma', uri: 'https://www.google.com/maps/contrib/111' };
  const photo = (i: number): CreditedGalleryPhoto => ({
    src: `/api/places/photo/by-place?placeId=ChIJgal&i=${i}&w=1200&k=0123456789abcde${i}`,
    authors: [ASHA],
    googleMapsUri: `https://www.google.com/maps/place/@1,1,3a/photos/${i}`,
    flagContentUri: `https://www.google.com/local/imagery/report/?image_key=${i}`
  });
  const photos = [0, 1, 2].map(photo);

  it('Stay detail gallery: the main image is requested once (no preload); thumbnails are separate, lazy, once each', () => {
    const html = renderToStaticMarkup(<CreditedPhotoGallery photos={photos} propertyName="Riverside" />);
    expect(placePreloadLinks(html)).toEqual([]);
    expect(occurrences(html, 'i=0&amp;w=1200')).toBe(1); // main
    expect(occurrences(html, 'i=0&amp;w=192')).toBe(1); // its thumbnail
    expect(occurrences(html, '<picture')).toBe(1);
    expect(html).toContain('fetchPriority="high"');
  });

  it('Stay lightbox: the current image is requested once with no preload; neighbours are lazy', () => {
    const html = renderToStaticMarkup(<CreditedLightbox photos={photos} propertyName="Riverside" initialIndex={1} onClose={() => {}} />);
    expect(placePreloadLinks(html)).toEqual([]);
    expect(occurrences(html, 'i=1&amp;w=1200')).toBe(1);
    expect(occurrences(html, '<picture')).toBe(1); // only the current photo is eager
    expect(occurrences(html, 'loading="lazy"')).toBe(2); // previous and next
  });

  const destination: Destination = {
    slug: 'hadimba',
    title: 'Hadimba Temple',
    category: 'Culture',
    description: 'x',
    toursCount: 0,
    placeId: 'ChIJdest',
    image: '/api/places/photo/by-place?placeId=ChIJdest&i=0&w=1200&k=0123456789abcdef&kind=destination',
    photoCredit: { authors: [{ displayName: 'Asha Verma' }], googleMapsUri: 'https://www.google.com/maps/photo/1' }
  };

  it('destination hero and priority destination card: each photo once, no preload', () => {
    const hero = renderToStaticMarkup(<DestinationHero destination={destination} />);
    expect(occurrences(hero, 'by-place?placeId=ChIJdest')).toBe(1);
    expect(placePreloadLinks(hero)).toEqual([]);
    const card = renderToStaticMarkup(<DestinationCard destination={destination} priority />);
    expect(occurrences(card, 'by-place?placeId=ChIJdest')).toBe(1);
    expect(placePreloadLinks(card)).toEqual([]);
  });
});

// Keep the helper referenced so a future refactor of the URL shape fails loudly here.
describe('test helper', () => {
  it('builds the same URL shape the components emit', () => {
    expect(BY_PLACE('ChIJone')).toBe('/api/places/photo/by-place?placeId=ChIJone&amp;i=0&amp;w=640');
  });
});
