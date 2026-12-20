import { images } from '@/config/images.config';

/**
 * Google Place Photo proxy traffic is disabled in deployed Production builds by default.
 * An explicit NEXT_PUBLIC_GOOGLE_PHOTOS_MODE=live opt-in is required to restore the live image path,
 * and the server proxy additionally requires GOOGLE_PHOTO_PROXY_MODE=enabled.
 */
export function shouldUseLocalGooglePhotoFallback(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  configuredPhotoMode: string | undefined = process.env.NEXT_PUBLIC_GOOGLE_PHOTOS_MODE
): boolean {
  const configuredMode = configuredPhotoMode?.trim().toLowerCase();
  return nodeEnv === 'production' ? configuredMode !== 'live' : configuredMode === 'local';
}

/** Pick an already-shipped editorial image using the visible image label, never a remote lookup. */
const LOCAL_GOOGLE_PHOTO_FALLBACKS: Array<{ match: RegExp; src: string }> = [
  { match: /\b(spiti|kaza|tabo|dhankar|kibber)\b/i, src: images.destinations.spitiValley },
  { match: /\b(kinnaur|sangla|chitkul)\b/i, src: images.destinations.kinnaur },
  { match: /\b(manali|solang|naggar|kullu)\b/i, src: images.destinations.manali },
  { match: /\b(shimla|kufri|narkanda|mashobra)\b/i, src: images.destinations.shimla },
  { match: /\b(kasol|parvati|manikaran)\b/i, src: images.destinations.kasol },
  { match: /\b(dharamshala|mcleod|kangra|palampur)\b/i, src: images.destinations.dharamshala },
  { match: /\b(srinagar|kashmir)\b/i, src: images.destinations.srinagar },
  { match: /\b(gulmarg)\b/i, src: images.destinations.gulmarg },
  { match: /\b(pahalgam)\b/i, src: images.destinations.pahalgam },
  { match: /\b(sonamarg)\b/i, src: images.destinations.sonamarg },
  { match: /\b(dalhousie)\b/i, src: images.destinations.dalhousie },
  { match: /\b(khajjiar)\b/i, src: images.destinations.khajjiar },
  { match: /\b(chamba|bharmour)\b/i, src: images.destinations.chamba },
  { match: /\b(bir[ -]?billing)\b/i, src: images.destinations.birBilling },
  { match: /\b(tirthan|jibhi|banjar)\b/i, src: images.experiences.riversideCamp },
  { match: /\b(munsiyari)\b/i, src: images.destinations.munsiyari },
  { match: /\b(jammu)\b/i, src: images.destinations.jammu },
  { match: /\b(katra)\b/i, src: images.destinations.katra },
  { match: /\b(rishikesh)\b/i, src: images.destinations.rishikesh },
  { match: /\b(haridwar)\b/i, src: images.destinations.haridwar },
  { match: /\b(mussoorie)\b/i, src: images.destinations.mussoorie },
  { match: /\b(auli)\b/i, src: images.destinations.auli },
  { match: /\b(nainital)\b/i, src: images.destinations.nainital },
  { match: /\b(dehradun)\b/i, src: images.destinations.dehradun },
  { match: /\b(joshimath)\b/i, src: images.destinations.joshimath },
  { match: /\b(almora|mukteshwar|ranikhet|kausani)\b/i, src: images.destinations.almora },
  { match: /\b(lansdowne)\b/i, src: images.destinations.lansdowne },
  { match: /\b(kasauli)\b/i, src: images.destinations.kasauli }
];

export function localGooglePhotoFallback(alt?: string): string {
  const label = typeof alt === 'string' ? alt : '';
  return LOCAL_GOOGLE_PHOTO_FALLBACKS.find(({ match }) => match.test(label))?.src ?? images.experiences.hillCottage;
}
