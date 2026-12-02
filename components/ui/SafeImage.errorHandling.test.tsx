import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StayCard } from '@/components/modules/StaysGrid';
import { CreditedPhotoGallery } from '@/components/modules/stays/CreditedPhotoGallery';
import { PropertyPhotoGallery } from '@/components/modules/stays/PropertyPhotoGallery';
import { SafeImage } from '@/components/ui/SafeImage';
import type { CreditedGalleryPhoto } from '@/lib/stayPhotoGallery';
import type { Stay } from '@/types/stay';

// next/image is replaced by a stub that RECORDS the props and ref it receives, so these tests can see exactly what SafeImage hands to
// Next. (The real component is what re-assigns `img.src` when it is given `onError`; the canary test below pins that premise.)
interface Call {
  props: Record<string, unknown>;
  ref: ((image: unknown) => unknown) | undefined;
}
vi.mock('next/image', async () => {
  const React = await import('react');
  const calls: Call[] = [];
  (globalThis as { __imageCalls?: Call[] }).__imageCalls = calls;
  function StubImage(props: Record<string, unknown>, ref: unknown) {
    calls.push({ props, ref: ref as Call['ref'] });
    return React.createElement('img', { alt: String(props.alt ?? ''), src: String(props.src ?? '') });
  }
  return { default: React.forwardRef<unknown, Record<string, unknown>>(StubImage) };
});
const calls = () => (globalThis as { __imageCalls?: Call[] }).__imageCalls as Call[];
beforeEach(() => calls().splice(0));

const BY_PLACE = '/api/places/photo/by-place?placeId=ChIJone&i=0&w=640';
const LEGACY = '/api/places/photo?name=places%2FChIJabc%2Fphotos%2Fold&w=640';
const CURATED = '/images/destination-manali.jpg';

/** A fake <img> whose `src` must never be re-assigned, with a real EventTarget for `error`. */
function fakeImage(state: { complete: boolean; naturalWidth: number; currentSrc: string }) {
  const target = new EventTarget();
  const image = {
    ...state,
    addEventListener: (type: string, listener: () => void, options?: { once?: boolean }) => target.addEventListener(type, listener, options),
    removeEventListener: (type: string, listener: () => void) => target.removeEventListener(type, listener),
    set src(_value: string) {
      throw new Error('src was re-assigned');
    }
  };
  return { image, fire: () => target.dispatchEvent(new Event('error')) };
}
const FAILED = { complete: true, naturalWidth: 0, currentSrc: 'x' };
const PENDING = { complete: false, naturalWidth: 0, currentSrc: '' };
const LOADED = { complete: true, naturalWidth: 640, currentSrc: 'x' };

describe('what SafeImage passes to next/image', () => {
  it.each([
    ['display-time by-place photo', BY_PLACE],
    ['legacy /api/places/photo?name= proxy photo (also no-store: every request reaches Google)', LEGACY]
  ])('%s: NO onError (so Next never re-assigns src after hydration, which would re-request it)', (_label, src) => {
    renderToStaticMarkup(<SafeImage src={src} alt="x" width={640} height={384} />);
    expect(calls()).toHaveLength(1);
    expect(calls()[0].props.onError).toBeUndefined();
  });

  it('curated image: onError is passed exactly as before', () => {
    renderToStaticMarkup(<SafeImage src={CURATED} alt="x" width={640} height={384} />);
    expect(typeof calls()[0].props.onError).toBe('function');
  });
});

describe.each([
  ['display-time photo', BY_PLACE],
  ['legacy proxy photo', LEGACY]
])('failure handling through the ref, %s', (_label, source) => {
  const setup = () => {
    const onFail = vi.fn();
    renderToStaticMarkup(<SafeImage src={source} alt="x" width={640} height={384} onFail={onFail} />);
    return { onFail, ref: calls()[0].ref! };
  };

  it('failure before hydration: an already-failed image triggers the fallback path once, with src untouched', () => {
    const { onFail, ref } = setup();
    ref(fakeImage(FAILED).image);
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it('failure after hydration: a pending image triggers it once when it later fails, and only once', () => {
    const { onFail, ref } = setup();
    const { image, fire } = fakeImage(PENDING);
    const cleanup = ref(image) as (() => void) | undefined;
    expect(onFail).not.toHaveBeenCalled();
    fire();
    fire();
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(typeof cleanup).toBe('function');
  });

  it('successful loading: a loaded image is never reported as failed', () => {
    const { onFail, ref } = setup();
    ref(fakeImage(LOADED).image);
    expect(onFail).not.toHaveBeenCalled();
  });

  it('detaching (ref(null)) is safe and reports nothing', () => {
    const { onFail, ref } = setup();
    ref(null);
    expect(onFail).not.toHaveBeenCalled();
  });
});

describe('curated images keep the existing detection (pre-hydration check only; later errors come through onError)', () => {
  it.each([CURATED])('%s', (src) => {
    const onFail = vi.fn();
    renderToStaticMarkup(<SafeImage src={src} alt="x" width={640} height={384} onFail={onFail} />);
    const { ref, props } = calls()[0];
    expect(ref!(fakeImage(FAILED).image)).toBeUndefined(); // no native listener, no cleanup
    expect(onFail).toHaveBeenCalledTimes(1);
    (props.onError as () => void)(); // a later failure arrives through Next's onError, as before
    expect(onFail).toHaveBeenCalledTimes(2);
    onFail.mockClear();
    ref!(fakeImage(LOADED).image);
    ref!(fakeImage(PENDING).image);
    expect(onFail).not.toHaveBeenCalled();
  });
});

describe('server-rendered markup is unchanged by the error handling', () => {
  it('the fallback and alt text come from the same SafeImage markup (image rendered, alt kept)', () => {
    const html = renderToStaticMarkup(<SafeImage src={BY_PLACE} alt="A hotel in Manali" width={640} height={384} />);
    expect(html).toContain('alt="A hotel in Manali"');
  });
});

describe('Stay listing card', () => {
  const stay = (over: Partial<Stay>): Stay => ({ placeId: 'ChIJcard', name: 'Riverside', slug: 'riverside', stayType: 'hotel', photos: [], destinationSlug: 'manali', source: 'google', ...over });
  const stored = (n: number) => `/api/places/photo?name=${encodeURIComponent(`places/ChIJcard/photos/p${n}`)}&w=1200`;

  it('display-time card (priority and lazy): its by-place image gets no onError', () => {
    renderToStaticMarkup(<StayCard stay={stay({ cardPhotoMode: 'display-time' })} priority />);
    renderToStaticMarkup(<StayCard stay={stay({ cardPhotoMode: 'display-time' })} />);
    const photoCalls = calls().filter((c) => String(c.props.src).includes('by-place'));
    expect(photoCalls).toHaveLength(2);
    expect(photoCalls.every((c) => c.props.onError === undefined)).toBe(true);
  });

  it('legacy card (stored proxy photos, no-store): no onError either, so a failing photo is not re-requested after hydration', () => {
    renderToStaticMarkup(<StayCard stay={stay({ photos: [stored(0), stored(1)] })} />);
    const legacyCalls = calls().filter((c) => String(c.props.src).includes('api/places/photo?name'));
    expect(legacyCalls.length).toBeGreaterThan(0);
    expect(legacyCalls.every((c) => c.props.onError === undefined)).toBe(true);
  });

  it('a card whose photos are first-party images keeps onError, exactly as before', () => {
    renderToStaticMarkup(<StayCard stay={stay({ photos: [CURATED] })} />);
    const own = calls().filter((c) => String(c.props.src).includes('destination-manali'));
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((c) => typeof c.props.onError === 'function')).toBe(true);
  });
});

describe('Stay detail gallery', () => {
  const photo = (i: number): CreditedGalleryPhoto => ({
    src: `/api/places/photo/by-place?placeId=ChIJgal&i=${i}&w=1200&k=0123456789abcdef`,
    authors: [{ displayName: 'Asha Verma' }],
    googleMapsUri: `https://www.google.com/maps/photo/${i}`,
    flagContentUri: `https://www.google.com/local/imagery/report/?image_key=${i}`
  });

  it('credited gallery (main image and every thumbnail): no onError, and onFail still reaches the gallery through the ref', () => {
    renderToStaticMarkup(<CreditedPhotoGallery photos={[0, 1, 2].map(photo)} propertyName="Riverside" />);
    const photoCalls = calls().filter((c) => String(c.props.src).includes('by-place'));
    expect(photoCalls).toHaveLength(4); // main + 3 thumbnails
    expect(photoCalls.every((c) => c.props.onError === undefined)).toBe(true);
    expect(photoCalls.every((c) => typeof c.ref === 'function')).toBe(true);
    // The gallery drops a failed photo together with its credit: that is driven by SafeImage's onFail, which the ref still triggers.
    expect(() => photoCalls[0].ref!(fakeImage(FAILED).image)).not.toThrow();
  });

  it('legacy gallery (stored proxy photos, no-store): no onError, native failure handling', () => {
    const legacy = [0, 1].map((n) => `/api/places/photo?name=${encodeURIComponent(`places/ChIJgal/photos/p${n}`)}&w=1200`);
    renderToStaticMarkup(<PropertyPhotoGallery photos={legacy} propertyName="Riverside" />);
    const legacyCalls = calls().filter((c) => String(c.props.src).includes('api/places/photo?name'));
    expect(legacyCalls.length).toBeGreaterThan(0);
    expect(legacyCalls.every((c) => c.props.onError === undefined)).toBe(true);
  });
});

describe('canary: the Next.js behaviour this change works around', () => {
  it('next/image still re-assigns img.src after hydration when an onError handler is supplied (if this fails, re-evaluate Release 1b)', () => {
    const source = readFileSync(join(process.cwd(), 'node_modules/next/dist/client/image-component.js'), 'utf8');
    const onErrorBlock = source.slice(source.indexOf('if (onError) {'), source.indexOf('if (onError) {') + 900);
    expect(onErrorBlock).toContain('img.src = img.src');
    expect(onErrorBlock).toContain('retries the whole request');
  });
});
