/**
 * Failure detection for an <img> WITHOUT passing `onError` to next/image.
 *
 * WHY: when next/image is given an `onError` handler it runs `img.src = img.src` once after hydration, to replay an error React
 * missed. That "retries the whole request" (Next's own source comment) for every image that had failed, or not finished, by then.
 * A display-time Google photo is `no-store` and each request reaches Google, so for those images the replay is a duplicate Google
 * call per failing card. This helper does the same job natively and never touches `src`:
 *   - an image that ALREADY failed before this runs (a server-rendered <img> can error before React is interactive) is reported at
 *     once: it is `complete` with no pixels and a non-empty `currentSrc` (a lazy, still-waiting image is not `complete`);
 *   - an image still loading is watched with ONE `error` listener (`once`), so a later failure is reported exactly once;
 *   - nothing is retried, no timer runs, and no request is made by this code.
 * The caller removes the listener with the returned cleanup (React ref cleanup), so a failed image, which the caller then replaces
 * with its fallback panel, cannot report twice and no error loop is possible.
 */
export interface WatchableImage {
  complete: boolean;
  naturalWidth: number;
  currentSrc: string;
  addEventListener(type: 'error', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'error', listener: () => void): void;
}

export function watchImageFailure(image: WatchableImage, onFail: () => void): (() => void) | undefined {
  if (image.complete && image.naturalWidth === 0 && image.currentSrc !== '') {
    onFail();
    return undefined;
  }
  let reported = false;
  const listener = () => {
    if (reported) return;
    reported = true;
    onFail();
  };
  image.addEventListener('error', listener, { once: true });
  return () => image.removeEventListener('error', listener);
}
