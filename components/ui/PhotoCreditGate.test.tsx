import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GOOGLE_PHOTO_IMG_SELECTOR, GOOGLE_PHOTO_SRC_FRAGMENTS, isGooglePhotoProxySrc } from '@/lib/photoImageProps';
import { PhotoCreditGate } from './PhotoCreditGate';

// There is no DOM in this test environment, so the effect that watches the <img> cannot run here. What can be pinned is the part that was
// wrong: WHICH images the gate treats as "the Google photo this credit belongs to". It looked only for the by-place shape, so for a legacy
// /api/places/photo?name=... image it found no photo at all, concluded the photo had failed, and removed the credit on mount.
const BY_PLACE = '/api/places/photo/by-place?placeId=ChIJa&i=0&w=640';
const LEGACY = '/api/places/photo?name=places%2FChIJa%2Fphotos%2Fp&w=640';
const CURATED = '/images/destination-manali.jpg';

/** What `img[src*="..."], img[src*="..."]` does for an attribute value, evaluated by hand. */
const selectorMatches = (src: string) => GOOGLE_PHOTO_SRC_FRAGMENTS.some((fragment) => src.includes(fragment));

describe('the images a credit is tied to', () => {
  it('the selector is built from both URL shapes', () => {
    expect(GOOGLE_PHOTO_IMG_SELECTOR).toBe('img[src*="/api/places/photo/"], img[src*="/api/places/photo?"]');
  });

  it.each([
    ['display-time (by-place) image', BY_PLACE, true],
    ['legacy proxy image', LEGACY, true],
    ['first-party image', CURATED, false]
  ])('%s: matched = %s', (_label, src, expected) => {
    expect(selectorMatches(src)).toBe(expected);
  });

  it('agrees with the rule SafeImage uses to decide an image is a Google photo, for every shape', () => {
    for (const src of [BY_PLACE, LEGACY, CURATED, '/api/places/photography', 'https://example.com/a.jpg']) {
      expect(selectorMatches(src), src).toBe(isGooglePhotoProxySrc(src));
    }
  });
});

describe('rendering', () => {
  it('shows the credit by default (before any image has failed), so a visitor without JavaScript still sees it next to the photo', () => {
    const html = renderToStaticMarkup(
      <div data-photo-credit-scope>
        <span data-photo={LEGACY} />
        <PhotoCreditGate>
          <p>Photo by Asha Verma</p>
        </PhotoCreditGate>
      </div>
    );
    expect(html).toContain('Photo by Asha Verma');
  });
});
