import { afterEach, describe, expect, it, vi } from 'vitest';
import { watchImageFailure, type WatchableImage } from './imageFailureWatch';

/** A fake <img> built on a real EventTarget. Touching `src` throws: this code must never re-assign it (that is what re-requests). */
function fakeImage(state: { complete: boolean; naturalWidth: number; currentSrc: string }) {
  const target = new EventTarget();
  const added: string[] = [];
  const image = {
    ...state,
    addEventListener: (type: 'error', listener: () => void, options?: { once?: boolean }) => {
      added.push(type);
      target.addEventListener(type, listener, options);
    },
    removeEventListener: (type: 'error', listener: () => void) => target.removeEventListener(type, listener),
    get src(): string {
      throw new Error('src must not be read');
    },
    set src(_value: string) {
      throw new Error('src must not be re-assigned: that re-requests the image');
    }
  };
  return { image: image as WatchableImage, fire: () => target.dispatchEvent(new Event('error')), added };
}

const FAILED = { complete: true, naturalWidth: 0, currentSrc: '/api/places/photo/by-place?placeId=ChIJa&i=0&w=640' };
const LOADED = { complete: true, naturalWidth: 640, currentSrc: '/api/places/photo/by-place?placeId=ChIJa&i=0&w=640' };
const PENDING = { complete: false, naturalWidth: 0, currentSrc: '' };

afterEach(() => vi.useRealTimers());

describe('watchImageFailure', () => {
  it('failure BEFORE hydration: an image that already failed is reported once, immediately, with no listener left behind', () => {
    const onFail = vi.fn();
    const { image, added } = fakeImage(FAILED);
    const cleanup = watchImageFailure(image, onFail);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(cleanup).toBeUndefined();
    expect(added).toEqual([]);
  });

  it('failure AFTER hydration: an image still loading is reported exactly once when it fails, even if the error repeats', () => {
    const onFail = vi.fn();
    const { image, fire } = fakeImage(PENDING);
    watchImageFailure(image, onFail);
    expect(onFail).not.toHaveBeenCalled();
    fire();
    fire();
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it('a lazy image that has not started loading (not complete) is not treated as failed', () => {
    const onFail = vi.fn();
    watchImageFailure(fakeImage(PENDING).image, onFail);
    expect(onFail).not.toHaveBeenCalled();
  });

  it('an image with no source yet (complete, no pixels, empty currentSrc) is not treated as failed', () => {
    const onFail = vi.fn();
    watchImageFailure(fakeImage({ complete: true, naturalWidth: 0, currentSrc: '' }).image, onFail);
    expect(onFail).not.toHaveBeenCalled();
  });

  it('successful loading: a loaded image is never reported, and after cleanup a later error is ignored', () => {
    const onFail = vi.fn();
    const { image, fire } = fakeImage(LOADED);
    const cleanup = watchImageFailure(image, onFail);
    expect(onFail).not.toHaveBeenCalled();
    cleanup?.();
    fire();
    expect(onFail).not.toHaveBeenCalled();
  });

  it('never re-assigns or reads `src` (no retry request) and schedules no timer, in any of the cases', () => {
    vi.useFakeTimers();
    const timers = vi.spyOn(globalThis, 'setTimeout');
    for (const state of [FAILED, LOADED, PENDING]) {
      const { image, fire } = fakeImage(state);
      const cleanup = watchImageFailure(image, () => {});
      fire();
      cleanup?.();
    }
    expect(timers).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
