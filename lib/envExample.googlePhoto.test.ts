import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHOTO_PERSISTENCE_MODE_ENV } from './photoPersistenceMode';
import { PHOTO_DISPLAY_MODE_ENV, PHOTO_DISPLAY_PILOT_ENV } from './photoDisplayMode';

// Every Google photo variable the code reads must be documented in .env.example, and the persistence/display difference must be stated.
const example = readFileSync(path.resolve(__dirname, '..', '.env.example'), 'utf8');

describe('.env.example documents the Google photo variables', () => {
  it.each([
    PHOTO_PERSISTENCE_MODE_ENV,
    PHOTO_DISPLAY_MODE_ENV,
    PHOTO_DISPLAY_PILOT_ENV,
    'GOOGLE_PHOTO_PROXY_MODE',
    'GOOGLE_PHOTO_METADATA_MODE',
    'GOOGLE_PHOTO_PROXY_MAX_PER_CLIENT_PER_MINUTE',
    'GOOGLE_PHOTO_PROXY_MAX_PER_INSTANCE_PER_MINUTE',
    'GOOGLE_PHOTO_PROXY_MAX_CONCURRENT_UPSTREAM',
    'GOOGLE_PHOTO_PROXY_BOT_POLICY',
    'GOOGLE_PHOTO_PREVIEW_MOCK',
    'GOOGLE_REGION_ATTRACTIONS_MODE',
    'GOOGLE_DESTINATION_LIVE_SEARCH',
    'GOOGLE_API_BUDGET_MODE',
    'GOOGLE_PLACE_COORDINATES_RETENTION',
    'GOOGLE_PLACES_MIGRATION_TREAT_ALL_TARGETS_AS_REMOTE'
  ])('%s', (name) => {
    expect(example).toContain(name);
  });

  it('states that persistence mode and display mode are different switches, and the safe default', () => {
    expect(example).toMatch(/what may be STORED/);
    expect(example).toMatch(/how a photo is SHOWN/);
    expect(example).toMatch(/default when unset: enforce/);
    expect(example).toMatch(/NO photo \(the "No photo available" panel\)/);
  });

  it('says photo bytes are never cached and that the per-instance limits are not a global cap', () => {
    expect(example).toContain("'Cache-Control: no-store'");
    expect(example).toMatch(/PER SERVERLESS INSTANCE/);
  });

  it('contains no secret-looking value for any of these variables (placeholders only)', () => {
    for (const line of example.split(/\r?\n/)) {
      if (!/^#?\s*GOOGLE_[A-Z_]+=/.test(line)) continue;
      expect(line, line).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    }
  });
});
