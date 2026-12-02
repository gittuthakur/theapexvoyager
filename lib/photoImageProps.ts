/**
 * Preload handling for display-time Google photos (/api/places/photo/by-place).
 *
 * Every request for such a photo reaches Google (Place Details + Photo media) and the response is `no-store`, so a preloaded copy
 * cannot be served from any cache. Measured in Chromium on a 29-image fixture where every Google request fails: while an image
 * SUCCEEDS the browser merges a preload with the matching <img> into one request, but when the response FAILS the preload and the
 * <img> are two requests, so the five eager images (first four cards, detail main image) were each requested twice: 34 requests,
 * against 29 with this wrapper (error handling in components/ui/SafeImage.tsx held constant). Other browsers and bots are unmeasured.
 * Two things emit that preload on an eager image (Next.js 16.3, React 19.0.0):
 *   1. Next's `priority` / `preload` props, which add a <link rel="preload">;
 *   2. React itself, whose server renderer adds a preload for ANY <img> that is not `loading="lazy"` and not `fetchPriority="low"`
 *      (data URLs and images inside <picture> or <noscript> are exempt).
 * So `loading="eager"` plus `fetchPriority="high"` alone still produces the duplicate. The fix drops Next's props, keeps the image
 * eager and high priority, and has the caller wrap it in <picture className="contents"> (no layout box) to skip React's own preload.
 */
export const DISPLAY_TIME_PHOTO_PREFIX = '/api/places/photo/by-place';

export function isDisplayTimePhotoSrc(src: unknown): src is string {
  return typeof src === 'string' && src.startsWith(DISPLAY_TIME_PHOTO_PREFIX);
}

const LEGACY_PROXY_PREFIX = '/api/places/photo';

/**
 * The two URL shapes a Google photo <img> can have in the DOM: the display-time route (/api/places/photo/by-place?...) and the legacy proxy
 * (/api/places/photo?name=...). components/ui/PhotoCreditGate.tsx finds the photo a credit belongs to with this selector; matching only one
 * shape hid every credit shown next to the other.
 */
export const GOOGLE_PHOTO_SRC_FRAGMENTS = ['/api/places/photo/', '/api/places/photo?'] as const;
export const GOOGLE_PHOTO_IMG_SELECTOR = GOOGLE_PHOTO_SRC_FRAGMENTS.map((fragment) => `img[src*="${fragment}"]`).join(', ');

/**
 * Any image served by one of the two Google photo routes: the display-time route (/api/places/photo/by-place...) or the legacy proxy
 * (/api/places/photo?name=...). Both are `no-store` (Google photo bytes are not cached), so EVERY request for such an image reaches Google and a
 * duplicate request, a preload that is requested again after a failure, or a framework retry costs a Google call each. SafeImage therefore
 * treats both the same way. Curated images (/images/...) and other URLs are not covered.
 */
export function isGooglePhotoProxySrc(src: unknown): src is string {
  if (typeof src !== 'string' || !src.startsWith(LEGACY_PROXY_PREFIX)) return false;
  const next = src.charAt(LEGACY_PROXY_PREFIX.length);
  return next === '' || next === '?' || next === '/';
}

interface PreloadProps {
  priority?: boolean;
  preload?: boolean;
  loading?: 'eager' | 'lazy';
  fetchPriority?: 'high' | 'low' | 'auto';
}

/**
 * For a display-time photo only. Anything that is not asking for eager loading (no `priority`, `preload` or `loading="eager"`) is
 * returned unchanged, so lazy images stay lazy. `fetchPriority="low"` is never preloaded by React, so it needs no wrapper.
 */
export function withoutPreload<T extends PreloadProps>(props: T): { props: T; needsPictureWrapper: boolean } {
  const wantsEager = Boolean(props.priority || props.preload || props.loading === 'eager');
  if (!wantsEager) return { props, needsPictureWrapper: false };
  const { priority: droppedPriority, preload: droppedPreload, ...rest } = props;
  void droppedPriority;
  void droppedPreload;
  const fetchPriority = props.fetchPriority ?? 'high';
  return { props: { ...rest, loading: 'eager', fetchPriority } as unknown as T, needsPictureWrapper: fetchPriority !== 'low' };
}
