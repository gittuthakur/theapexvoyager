'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { GOOGLE_PHOTO_IMG_SELECTOR } from '@/lib/photoImageProps';
import { shouldUseLocalGooglePhotoFallback } from '@/lib/googlePhotoDisplay';

/**
 * Shows a photo credit only while the photo it credits is actually on screen. A credit for a photo that failed to load (Google
 * error, rate limit, expired reference) would sit over the "Photo unavailable" panel and name an author for a photo nobody can see.
 *
 * It looks at the Google photo `<img>` inside the nearest `[data-photo-credit-scope]` element (the card, hero or attraction tile
 * that owns both the image and this credit). The credit is visible by default, so a visitor without JavaScript, or one whose image
 * is still loading, sees it next to the photo; it is removed as soon as that image reports an error, or turns out to have already
 * failed. With no scope or no Google photo found it changes nothing.
 */
export function PhotoCreditGate({ children }: { children: ReactNode }) {
  const marker = useRef<HTMLSpanElement>(null);
  const [failed, setFailed] = useState(false);
  const useLocalGooglePhotos = shouldUseLocalGooglePhotoFallback();

  useEffect(() => {
    if (useLocalGooglePhotos) return;
    const scope = marker.current?.closest('[data-photo-credit-scope]');
    if (!scope) return;
    const images = Array.from(scope.querySelectorAll<HTMLImageElement>(GOOGLE_PHOTO_IMG_SELECTOR));
    // A credit is only ever rendered next to a Google photo, so no photo here means it has already failed and been replaced by the
    // "Photo unavailable" panel (SafeImage can swap it out before this effect runs).
    if (images.length === 0) {
      setFailed(true);
      return;
    }
    const cleanups: Array<() => void> = [];
    for (const image of images) {
      if (image.complete && image.naturalWidth === 0 && image.currentSrc !== '') {
        setFailed(true);
        continue;
      }
      const onError = () => setFailed(true);
      image.addEventListener('error', onError);
      cleanups.push(() => image.removeEventListener('error', onError));
    }
    // The failed-image panel replaces the <img>; if the photo is gone from the scope after its load ended, the credit goes too.
    const observer = new MutationObserver(() => {
      if (!scope.querySelector(GOOGLE_PHOTO_IMG_SELECTOR)) setFailed(true);
    });
    observer.observe(scope, { childList: true, subtree: true });
    return () => {
      for (const cleanup of cleanups) cleanup();
      observer.disconnect();
    };
  }, [useLocalGooglePhotos]);

  if (useLocalGooglePhotos || failed) return null;
  return (
    <>
      <span ref={marker} hidden />
      {children}
    </>
  );
}
