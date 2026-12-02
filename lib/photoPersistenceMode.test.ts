import { describe, expect, it } from 'vitest';
import { PHOTO_PERSISTENCE_MODE_ENV, isPhotoPersistenceEnforced, photoPersistenceMode } from './photoPersistenceMode';

const withMode = (value: string | undefined) => ({ [PHOTO_PERSISTENCE_MODE_ENV]: value });

describe('photoPersistenceMode', () => {
  it('uses the documented variable name', () => {
    expect(PHOTO_PERSISTENCE_MODE_ENV).toBe('GOOGLE_PHOTO_PERSISTENCE_MODE');
  });

  it('defaults to ENFORCE when the variable is unset, undefined or the environment is empty', () => {
    expect(photoPersistenceMode({})).toBe('enforce');
    expect(photoPersistenceMode(withMode(undefined))).toBe('enforce');
    expect(isPhotoPersistenceEnforced({})).toBe(true);
  });

  it.each(['', ' ', '\t', '\n'])('treats an empty or blank value (%j) as enforce', (value) => {
    expect(photoPersistenceMode(withMode(value))).toBe('enforce');
  });

  it.each(['legacy', 'LEGACY', ' Legacy '])('accepts the explicit opt-out legacy (%j)', (value) => {
    expect(photoPersistenceMode(withMode(value))).toBe('legacy');
    expect(isPhotoPersistenceEnforced(withMode(value))).toBe(false);
  });

  it.each(['shadow', 'SHADOW', 'Shadow', '  shadow  ', '\tshadow\n'])('accepts the explicit opt-out shadow (%j)', (value) => {
    expect(photoPersistenceMode(withMode(value))).toBe('shadow');
    expect(isPhotoPersistenceEnforced(withMode(value))).toBe(false);
  });

  it.each(['enforce', 'ENFORCE', 'stop-new-writes', 'enforcement', 'disabled', 'fresh', 'on', 'true', '1', 'yes', 'shadows', 'shadow-enforce', 'shad0w', 'sh adow', 'shadow;enforce', 'shadow,legacy', '"shadow"', "'legacy'", 'photo-shadow', 'undefined', 'null', 'legacy​'])(
    'a typo or unrecognised value (%j) can never switch enforcement off: it resolves to enforce',
    (value) => {
      expect(photoPersistenceMode(withMode(value))).toBe('enforce');
    }
  );

  it('only ever returns one of the three documented modes', () => {
    for (const value of ['x', 'enforce', ' shadow', 'SHADOW ', '', undefined, 'shadow\u0000', 'legacy ', 'LeGaCy']) {
      expect(['enforce', 'shadow', 'legacy']).toContain(photoPersistenceMode(withMode(value)));
    }
  });

  it('ignores other variables, including the other photo mode switches', () => {
    expect(photoPersistenceMode({ GOOGLE_PHOTO_METADATA_MODE: 'legacy', GOOGLE_PHOTO_PROXY_MODE: 'shadow', GOOGLE_PHOTO_DISPLAY_MODE: 'legacy', SHADOW: 'shadow' })).toBe('enforce');
  });

  it('does not read process.env itself (the caller passes the environment)', () => {
    const original = process.env[PHOTO_PERSISTENCE_MODE_ENV];
    process.env[PHOTO_PERSISTENCE_MODE_ENV] = 'legacy';
    try {
      expect(photoPersistenceMode({})).toBe('enforce');
    } finally {
      if (original === undefined) delete process.env[PHOTO_PERSISTENCE_MODE_ENV];
      else process.env[PHOTO_PERSISTENCE_MODE_ENV] = original;
    }
  });
});
