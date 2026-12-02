import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GOOGLE_MAPS_LOGO_ASSETS } from '@/components/ui/GoogleMapsAttribution';
import RegionTravelGuide from './RegionTravelGuide';

// Region "Nearby to Explore" tiles: hot, uncached Google photos. Pins that they are lazy (nothing outside the viewport is fetched), carry
// no preload, show their credit for BOTH photo URL shapes, show the official Google Maps mark, and never invent a link or an author.
const region = { name: 'Himachal', travelGuide: {} } as never;
const MAPS = 'https://www.google.com/maps/photo/abc';
const AUTHOR = 'https://www.google.com/maps/contrib/1';
const BY_PLACE = '/api/places/photo/by-place?placeId=ChIJa&i=0&w=640&kind=attraction';
const LEGACY = '/api/places/photo?name=places%2FChIJa%2Fphotos%2Fp&w=640';
const credit = { authors: [{ displayName: 'Asha Verma', uri: AUTHOR }], googleMapsUri: MAPS };
const render = (attractions: unknown[], attribution: string | undefined = 'Places data by Google') =>
  renderToStaticMarkup(RegionTravelGuide({ region, googleContext: { attractions, attribution } as never }));

describe('lazy loading and preload', () => {
  const html = render([
    { id: 'a', name: 'A', photoUrl: BY_PLACE, photoCredit: credit },
    { id: 'b', name: 'B', photoUrl: LEGACY, photoCredit: credit }
  ]);
  const photoImgs = html.match(/<img[^>]*api\/places\/photo[^>]*>/g) ?? [];

  it('every Google photo tile is lazy (the browser fetches it only near the viewport), for both URL shapes', () => {
    expect(photoImgs).toHaveLength(2);
    for (const tag of photoImgs) {
      expect(tag).toContain('loading="lazy"');
      expect(tag).not.toContain('fetchPriority="high"');
    }
  });

  it('no preload is emitted for a Google photo (the only preload is the static, cacheable Google Maps logo file)', () => {
    const preloads = html.match(/<link[^>]*rel="preload"[^>]*>/g) ?? [];
    expect(preloads.filter((link) => link.includes('api/places/photo'))).toEqual([]);
    expect(preloads.every((link) => link.includes('/brand/google-maps/'))).toBe(true);
  });
});

describe('credit visibility', () => {
  it.each([
    ['display-time (by-place) photo', BY_PLACE],
    ['legacy proxy photo', LEGACY]
  ])('%s: the author, the author link and the photo link are shown exactly as Google gave them', (_label, photoUrl) => {
    const html = render([{ id: 'a', name: 'Rohtang Pass', photoUrl, photoCredit: credit }]);
    expect(html).toContain('Photo by');
    expect(html).toContain('Asha Verma');
    expect(html).toContain(`href="${AUTHOR}"`);
    expect(html).toContain(`href="${MAPS}"`);
  });

  it('shows no credit line without a photo or without a credit, and never makes one up', () => {
    expect(render([{ id: 'a', name: 'Solang Valley' }])).not.toContain('Photo by');
    expect(render([{ id: 'a', name: 'Solang Valley', photoUrl: LEGACY }])).not.toContain('Photo by');
  });

  it('an author without a Google link is shown as plain text, with no link invented', () => {
    const html = render([{ id: 'a', name: 'A', photoUrl: LEGACY, photoCredit: { authors: [{ displayName: 'Plain Name' }], googleMapsUri: MAPS } }]);
    expect(html).toContain('Plain Name');
    expect(html).not.toContain('href="undefined"');
    expect(html.match(/href="https:\/\/www\.google\.com\/maps\/contrib/g)).toBeNull();
  });
});

describe('Google Maps attribution for the Places data in this section', () => {
  it('shows the source statement AND the official, unmodified Google Maps logo (not hand-drawn, not re-typed)', () => {
    const html = render([{ id: 'a', name: 'A', photoUrl: LEGACY, photoCredit: credit }]);
    expect(html).toContain('Places data by Google');
    expect(html).toContain('data-google-maps-attribution="logo"');
    expect(html).toContain(`src="${GOOGLE_MAPS_LOGO_ASSETS.plain?.src}"`);
    expect(html).toContain('alt="Google Maps"');
    expect(html).toContain(`width="${GOOGLE_MAPS_LOGO_ASSETS.plain?.width}"`);
    expect(html).toContain(`height="${GOOGLE_MAPS_LOGO_ASSETS.plain?.height}"`);
  });

  it('shows neither the statement nor the logo when there is no Google data to attribute', () => {
    const html = render([], undefined);
    expect(html).not.toContain('Places data by Google');
    expect(html).not.toContain('data-google-maps-attribution');
  });
});

describe('the report link (flagContentUri)', () => {
  const REPORT = 'https://www.google.com/local/imagery/report/?image_key=abc';
  it.each([
    ['display-time (by-place) photo', BY_PLACE],
    ['legacy proxy photo', LEGACY]
  ])('%s: shown only when Google supplied it', (_label, photoUrl) => {
    const withFlag = render([{ id: 'a', name: 'A', photoUrl, photoCredit: { ...credit, flagContentUri: REPORT } }]);
    expect(withFlag).toContain(`href="${REPORT}"`);
    expect(withFlag).toContain('Report');
    const without = render([{ id: 'a', name: 'A', photoUrl, photoCredit: credit }]);
    expect(without).not.toContain('Report');
    expect(without).not.toContain('/report');
  });
});

describe('"Google Maps" is protected from browser translation (Google: translate="no")', () => {
  it.each([
    ['display-time (by-place) photo', BY_PLACE],
    ['legacy proxy photo', LEGACY]
  ])('%s: the tile\'s "Google Maps" link is translate="no", with its URL and text unchanged, and nothing else on the tile is', (_label, photoUrl) => {
    const html = render([{ id: 'a', name: 'Rohtang Pass', photoUrl, photoCredit: credit }]);
    expect(html).toContain(`<a href="${MAPS}" target="_blank" rel="noopener noreferrer" translate="no" class="whitespace-nowrap underline">Google Maps</a>`);
    expect(html.match(/translate="no"/g)).toHaveLength(1);
  });

  it('the author link and the report link stay translatable', () => {
    const html = render([{ id: 'a', name: 'A', photoUrl: LEGACY, photoCredit: { ...credit, flagContentUri: 'https://www.google.com/local/imagery/report/?image_key=abc' } }]);
    expect(html.match(/translate="no"/g)).toHaveLength(1);
    expect(html).toMatch(/Report<\/a>/);
  });
});
