/**
 * Mode switch for how Google photo identifiers are handled where data is PERSISTED (MongoDB) and where stored data is READ.
 * Pure: it only interprets an environment object the caller passes in.
 *
 * Why: Google's Place Photos documentation says a photo name cannot be cached and can expire
 * (https://developers.google.com/maps/documentation/places/web-service/place-photos). Place IDs may be stored; photo names, and the
 * `/api/places/photo?name=...` URLs built from them, may not.
 *
 * Environment variable: GOOGLE_PHOTO_PERSISTENCE_MODE
 *
 *   enforce - DEFAULT. Every production write path removes Google-origin photo references before they reach MongoDB, and every read
 *             of an older stored record drops any it still carries. A photo is then shown only by the display-time route
 *             (GOOGLE_PHOTO_DISPLAY_MODE=display-time) or not at all, never from a stored Google reference.
 *   shadow  - EXPLICIT opt-out. Writes and reads are unchanged (stored Google photo names are still written), plus aggregate-only
 *             counts are logged (lib/photoProvenanceShadow.ts). A warning is logged the first time a write happens in this mode.
 *   legacy  - EXPLICIT opt-out. Writes and reads are unchanged; a warning is logged the first time a write happens in this mode.
 *
 * Only an explicit `legacy` or `shadow` (ignoring case and surrounding whitespace) turns enforcement off. Unset, empty, mistyped and
 * unrecognised values all resolve to `enforce`, so a missing or garbled variable can never silently re-enable storage of photo names.
 * This is a safe default, not a statement that the rest of the Google data this site stores is compliant.
 */
export type PhotoPersistenceMode = 'enforce' | 'shadow' | 'legacy';

export const PHOTO_PERSISTENCE_MODE_ENV = 'GOOGLE_PHOTO_PERSISTENCE_MODE';

export function photoPersistenceMode(env: Record<string, string | undefined>): PhotoPersistenceMode {
  const raw = env[PHOTO_PERSISTENCE_MODE_ENV];
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (value === 'legacy') return 'legacy';
  if (value === 'shadow') return 'shadow';
  return 'enforce';
}

export function isPhotoPersistenceEnforced(env: Record<string, string | undefined>): boolean {
  return photoPersistenceMode(env) === 'enforce';
}
