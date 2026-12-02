import { describe, expect, it } from 'vitest';
import { PHOTO_DISPLAY_KEY_PATTERN, findPhotoByDisplayKey, photoDisplayKey } from './photoDisplayKey';

describe('photoDisplayKey', () => {
  const uri = 'https://www.google.com/maps/place/@1,1,3a/photos/abc';

  it('is a stable 16-hex key derived from the photo Maps link, and differs per photo', () => {
    expect(photoDisplayKey(uri)).toMatch(PHOTO_DISPLAY_KEY_PATTERN);
    expect(photoDisplayKey(uri)).toBe(photoDisplayKey(uri));
    expect(photoDisplayKey(uri)).not.toBe(photoDisplayKey(`${uri}2`));
  });

  it('does not contain the link or any part of a Google photo name', () => {
    const key = photoDisplayKey('places/ChIJabc/photos/SECRETTOKEN');
    expect(key).not.toContain('SECRET');
    expect(key).toHaveLength(16);
  });

  it('rejects anything that is not exactly 16 lowercase hex characters', () => {
    for (const bad of ['', 'abc', 'ABCDEF0123456789', '0123456789abcdeg', '0123456789abcdef0']) expect(PHOTO_DISPLAY_KEY_PATTERN.test(bad)).toBe(false);
  });
});

describe('findPhotoByDisplayKey', () => {
  const base = 'https://www.google.com/maps/place/@1,1,3a/photos';
  const named = (token: string, googleMapsUri: string | undefined = `${base}/${token}`) => ({ token, googleMapsUri });

  it('finds the same photo after Google reorders the fresh list (the position no longer matters)', () => {
    const key = photoDisplayKey(`${base}/two`);
    const before = [named('one'), named('two'), named('three')];
    const reordered = [named('three'), named('one'), named('two')];
    expect(findPhotoByDisplayKey(before, key)?.token).toBe('two');
    expect(findPhotoByDisplayKey(reordered, key)?.token).toBe('two');
    expect(findPhotoByDisplayKey(reordered.reverse(), key)?.token).toBe('two');
  });

  it('returns the very photo object it found (so the caller keeps its name and credit), not a copy', () => {
    const list = [named('one'), named('two')];
    expect(findPhotoByDisplayKey(list, photoDisplayKey(`${base}/two`))).toBe(list[1]);
  });

  it('returns undefined when no photo has the key, for an empty list, and for a malformed key', () => {
    expect(findPhotoByDisplayKey([named('one'), named('two')], photoDisplayKey(`${base}/gone`))).toBeUndefined();
    expect(findPhotoByDisplayKey([], photoDisplayKey(`${base}/one`))).toBeUndefined();
    for (const bad of ['', 'zzz', photoDisplayKey(`${base}/one`).toUpperCase(), `${photoDisplayKey(`${base}/one`)}0`]) expect(findPhotoByDisplayKey([named('one')], bad)).toBeUndefined();
  });

  it('never matches a photo without a usable Maps link (missing, empty or not a string), and never throws on one', () => {
    const list = [named('a', undefined), named('b', ''), { token: 'c', googleMapsUri: null as unknown as string }, { token: 'd' } as { token: string; googleMapsUri?: string }];
    for (const key of [photoDisplayKey(''), photoDisplayKey('undefined'), photoDisplayKey('null'), '0123456789abcdef']) expect(findPhotoByDisplayKey(list, key)).toBeUndefined();
    // ...while a valid photo alongside them is still found.
    expect(findPhotoByDisplayKey([...list, named('ok')], photoDisplayKey(`${base}/ok`))?.token).toBe('ok');
  });

  it('matches one of two photos that share a link: the first (they are the same photo to the viewer)', () => {
    const list = [named('first', `${base}/same`), named('second', `${base}/same`)];
    expect(findPhotoByDisplayKey(list, photoDisplayKey(`${base}/same`))?.token).toBe('first');
  });

  it('does not mutate the list', () => {
    const list = Object.freeze([named('one'), named('two')]);
    expect(() => findPhotoByDisplayKey(list, photoDisplayKey(`${base}/two`))).not.toThrow();
    expect(list.map((p) => p.token)).toEqual(['one', 'two']);
  });
});
