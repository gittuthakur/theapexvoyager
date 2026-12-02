import { describe, expect, it } from 'vitest';
import { DISPLAY_TIME_PHOTO_PREFIX, isDisplayTimePhotoSrc, isGooglePhotoProxySrc, withoutPreload } from './photoImageProps';

describe('isDisplayTimePhotoSrc', () => {
  it('is true only for this app\'s display-time by-place URLs', () => {
    expect(isDisplayTimePhotoSrc(`${DISPLAY_TIME_PHOTO_PREFIX}?placeId=ChIJa&i=0&w=640`)).toBe(true);
    expect(isDisplayTimePhotoSrc('/api/places/photo?name=places%2FX%2Fphotos%2Fy&w=640')).toBe(false); // legacy proxy
    expect(isDisplayTimePhotoSrc('/images/destination-manali.jpg')).toBe(false);
    expect(isDisplayTimePhotoSrc('https://example.com/api/places/photo/by-place?x=1')).toBe(false);
    expect(isDisplayTimePhotoSrc(undefined)).toBe(false);
    expect(isDisplayTimePhotoSrc({ src: '/api/places/photo/by-place' })).toBe(false);
  });
});

describe('withoutPreload', () => {
  it.each([
    ['priority', { priority: true }],
    ['preload', { preload: true }],
    ['loading=eager', { loading: 'eager' as const }]
  ])('%s becomes plain eager loading with high fetch priority, and neither Next preload prop survives', (_label, input) => {
    const { props, needsPictureWrapper } = withoutPreload({ ...input, sizes: '360px' });
    expect(props).toEqual({ sizes: '360px', loading: 'eager', fetchPriority: 'high' });
    expect('priority' in props).toBe(false);
    expect('preload' in props).toBe(false);
    expect(needsPictureWrapper).toBe(true);
  });

  it('keeps a caller-supplied fetchPriority, and needs no wrapper for "low" (React never preloads a low-priority image)', () => {
    expect(withoutPreload({ priority: true, fetchPriority: 'auto' })).toEqual({ props: { loading: 'eager', fetchPriority: 'auto' }, needsPictureWrapper: true });
    expect(withoutPreload({ priority: true, fetchPriority: 'low' })).toEqual({ props: { loading: 'eager', fetchPriority: 'low' }, needsPictureWrapper: false });
  });

  it('leaves a non-priority image exactly as it is, so lazy images stay lazy', () => {
    const lazy = { loading: 'lazy' as const, sizes: '360px' };
    const result = withoutPreload(lazy);
    expect(result.props).toBe(lazy);
    expect(result.needsPictureWrapper).toBe(false);
    const bare = {};
    expect(withoutPreload(bare)).toEqual({ props: bare, needsPictureWrapper: false });
  });

  it('does not mutate its input', () => {
    const input = { priority: true, sizes: '1px' };
    withoutPreload(input);
    expect(input).toEqual({ priority: true, sizes: '1px' });
  });
});

describe('isGooglePhotoProxySrc', () => {
  it.each([
    '/api/places/photo?name=places%2FX%2Fphotos%2Fy&w=640',
    '/api/places/photo/by-place?placeId=ChIJa&i=0&w=640',
    '/api/places/photo/by-place/x',
    '/api/places/photo'
  ])('is true for an image served by a Google photo route: %s', (src) => expect(isGooglePhotoProxySrc(src)).toBe(true));

  it.each(['/images/destination-manali.jpg', '/api/places/photography', '/api/places/photos?x=1', 'https://example.com/api/places/photo?name=x', '', undefined, null, 5, { src: '/api/places/photo' }])(
    'is false for anything else: %s',
    (src) => expect(isGooglePhotoProxySrc(src)).toBe(false)
  );
});
