import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GOOGLE_MAPS_LOGO_ASSETS, GoogleMapsAttribution, type GoogleMapsAttributionBackground } from './GoogleMapsAttribution';

/**
 * What can and cannot be said about the Google Maps logo height (policies page: "Minimum logo height: 16dp", "Maximum logo height: 19dp").
 *
 * MEASURED once, in a headless browser, with SVG getBBox on the unmodified official files (not re-measurable in this test environment, which has no DOM):
 *   plain / white     98x18 canvas : the logo fills it                           -> logo height 18
 *   outlined (both)  105x22 canvas : #Inner_text (the logo) x 2..102.5, y 2..20  -> logo height 18; #Outline covers the whole 105x22
 * The measurement is tied to the exact bytes below: if a file changes, this test fails and the measurement must be redone.
 *
 * ESTABLISHED: the files are rendered at their own pixel size with no scaling, and the logo is 18 high in every variant.
 * NOT ESTABLISHED: whether Google's 16-19dp includes the outline. As "the logo" 18 fits; as "the whole outlined asset" 22 does not, and scaling the file to 19
 * would make the logo about 15.5, under 16. The outlined variant's compliance is therefore not claimed anywhere.
 */
const ASSET_DIR = path.resolve(__dirname, '..', '..', 'public');
const MEASURED = {
  plain: { sha256: '62c52df68d8f450c860d5d65068fc96d63c2dfaec849b91ac64b3256a898936e', canvas: [98, 18], logoHeight: 18 },
  plainDark: { sha256: '727012e157bc115222e717325d3fb70a3cd1e6ba2407cd320e489285543503ec', canvas: [98, 18], logoHeight: 18 },
  busyLight: { sha256: '16751302519e08d2cdfe3b693c78e1a288a7dc85cc17218bdc971bbdcf427cbe', canvas: [105, 22], logoHeight: 18, outlinePerSide: 2 },
  busyDark: { sha256: '1974830500ca480c8c81daf95b049441927f18061fff040be607467c6b42bc39', canvas: [105, 22], logoHeight: 18, outlinePerSide: 2 }
} as const;

const read = (src: string) => readFileSync(path.join(ASSET_DIR, src.replace(/^\//, '')), 'utf8');
const header = (svg: string) => ({ width: Number(/width="(\d+)px"/.exec(svg)?.[1]), height: Number(/height="(\d+)px"/.exec(svg)?.[1]), viewBox: /viewBox="([^"]+)"/.exec(svg)?.[1] });
const BACKGROUNDS: Array<[keyof typeof MEASURED, GoogleMapsAttributionBackground]> = [
  ['plain', 'plain'],
  ['plainDark', 'plain-dark'],
  ['busyLight', 'busy-light'],
  ['busyDark', 'busy-dark']
];

describe.each(BACKGROUNDS)('%s logo', (key, background) => {
  const asset = GOOGLE_MAPS_LOGO_ASSETS[key]!;
  const svg = read(asset.src);
  const measured = MEASURED[key];

  it('is the exact file that was measured (tied to its bytes)', () => {
    expect(createHash('sha256').update(readFileSync(path.join(ASSET_DIR, asset.src.replace(/^\//, '')))).digest('hex')).toBe(measured.sha256);
  });

  it('is registered at the file\'s own canvas size, so it is never scaled or distorted', () => {
    const head = header(svg);
    expect([head.width, head.height]).toEqual([...measured.canvas]);
    expect(head.viewBox).toBe(`0 0 ${measured.canvas[0]} ${measured.canvas[1]}`);
    expect([asset.width, asset.height]).toEqual([...measured.canvas]);
  });

  it('is rendered as an <img> at exactly that size, with the clear space as padding OUTSIDE it, and with no CSS that could resize it', () => {
    const html = renderToStaticMarkup(createElement(GoogleMapsAttribution, { background }));
    expect(html).toContain(`src="${asset.src}"`);
    expect(html).toContain(`width="${asset.width}"`);
    expect(html).toContain(`height="${asset.height}"`);
    expect(html).toContain('alt="Google Maps"');
    const img = /<img[^>]*>/.exec(html)?.[0] ?? '';
    expect(img).toContain('box-content'); // padding adds to the box, it does not shrink the image
    expect(img).toContain('max-w-none');
    expect(img).toContain('shrink-0');
    expect(img).not.toMatch(/class="(?:[^"]*\s)?(?:h|w|size|scale)-/); // no utility that sets a height, width or scale on the image (max-w-none is fine: it removes a limit)
    expect(img).toMatch(/pt-2\.5/); // 10 above
    expect(img).toMatch(/px-2\.5/); // 10 left and right
    expect(img).toMatch(/pb-\[5px\]/); // 5 below
  });

  it('has a logo height of 18 in the file (measured), which is inside the stated 16-19', () => {
    expect(measured.logoHeight).toBeGreaterThanOrEqual(16);
    expect(measured.logoHeight).toBeLessThanOrEqual(19);
  });
});

describe('the outlined files: the one thing the policy page does not settle', () => {
  it('the outlined canvas is 22 high: the logo is 18 and the outline adds 2 on each side (22 = 18 + 2 x 2)', () => {
    for (const key of ['busyLight', 'busyDark'] as const) {
      const m = MEASURED[key];
      expect(m.canvas[1]).toBe(m.logoHeight + 2 * m.outlinePerSide);
    }
  });

  it('read as "the whole outlined asset", 22 is over 19; and scaling that file to 19 would make the LOGO smaller than 16, so no single size satisfies both readings', () => {
    const outlined = MEASURED.busyDark;
    expect(outlined.canvas[1]).toBeGreaterThan(19);
    const logoWhenFileIs19 = outlined.logoHeight * (19 / outlined.canvas[1]);
    expect(logoWhenFileIs19).toBeLessThan(16);
    expect(Math.round(logoWhenFileIs19 * 10) / 10).toBe(15.5);
  });

  it('the registry therefore keeps the official size and does not scale (no `scale` field exists)', () => {
    for (const asset of Object.values(GOOGLE_MAPS_LOGO_ASSETS)) expect(Object.keys(asset!).sort()).toEqual(['height', 'src', 'width']);
  });
});
