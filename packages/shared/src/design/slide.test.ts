import { describe, expect, it } from 'vitest';
import {
  SLIDE_BACKGROUND_IDS,
  SLIDE_FONT_IDS,
  SLIDE_FONTS,
  SLIDE_FONT_FILES,
  SLIDE_TONE_IDS,
  repairBox,
  slideBackgrounds,
  slideColorsFor,
  slideContrast,
  slidePlatesFor,
  slideTones,
  slideToneText,
  slideVeil,
} from '../slide/index.ts';
import { blend, contrastRatio } from './contrast.ts';
import { fixed } from './tokens.ts';

const TEXT = 4.5;

describe('slide colors', () => {
  it('sun, dusk and dawn are the values of the design', () => {
    expect(slideTones.sun).toBe('#FFE45C');
    expect(slideBackgrounds.dusk).toMatchObject({
      stops: [
        [slideTones.violet, 0],
        [slideTones.plum, 1],
      ],
    });
    expect(slideBackgrounds.dawn).toMatchObject({
      stops: [
        [slideTones.coral, 0],
        [slideTones.sun, 1],
      ],
    });
  });

  it('the offered colors are exactly those that read at 4.5:1', () => {
    for (const background of SLIDE_BACKGROUND_IDS) {
      const readable = SLIDE_TONE_IDS.filter((tone) => slideContrast(tone, background) >= TEXT);
      expect(readable.length, background).toBeGreaterThan(0);
      expect(slideColorsFor(background, 'none'), background).toEqual(readable);
      expect(slideColorsFor(background, 'fill'), background).toEqual(SLIDE_TONE_IDS);
    }
    expect(slideColorsFor(null, 'none')).toEqual([]);
  });

  it('a box moved to another background or plate takes a color that reads there', () => {
    const box = { tone: 'sun', plate: 'none' } as const;
    expect(repairBox(box, 'dusk')).toBe(box);
    expect(repairBox(box, 'dawn')).toEqual({ tone: 'ink', plate: 'none' });
    expect(repairBox({ tone: 'coral', plate: 'none' }, 'cobalt')).toEqual({
      tone: 'white',
      plate: 'none',
    });
    expect(repairBox({ tone: 'plum', plate: 'none' }, null)).toEqual({
      tone: 'white',
      plate: 'veil',
    });
    expect(slidePlatesFor(null)).toEqual(['fill', 'veil']);
    expect(slidePlatesFor('sky')).toEqual(['none', 'fill', 'veil']);
  });

  it('the words on a filled plate read at 4.5:1 in every tone', () => {
    for (const tone of SLIDE_TONE_IDS) {
      expect(contrastRatio(slideToneText(tone), slideTones[tone]), tone).toBeGreaterThanOrEqual(
        TEXT,
      );
    }
  });

  it('the colors offered on the veil are those that read over a white and a black photo', () => {
    const [r = 0, g = 0, b = 0, alpha = 0] = (slideVeil.match(/[\d.]+/gu) ?? []).map(Number);
    const ink = `#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
    expect(ink.toUpperCase()).toBe(fixed.ink.toUpperCase());
    expect(alpha).toBe(0.72);
    const grounds = [fixed.white, '#000000'].map((photo) => blend(ink, alpha, photo));
    const readable = SLIDE_TONE_IDS.filter((tone) =>
      grounds.every((ground) => contrastRatio(slideTones[tone], ground) >= TEXT),
    );
    expect(slideColorsFor(null, 'veil')).toEqual(readable);
  });
});

describe('slide fonts', () => {
  it('every id has a face, and the interface face is not loaded twice', () => {
    expect(Object.keys(SLIDE_FONTS)).toEqual(SLIDE_FONT_IDS);
    expect(SLIDE_FONT_FILES).toEqual([
      'InstrumentSerif-Regular',
      'Anton-Regular',
      'ZillaSlab-Bold',
      'SpaceMono-Bold',
      'CaveatBrush-Regular',
    ]);
    expect(SLIDE_FONTS['jakarta-bold'].url).toMatch(/^\/fonts\/3\//);
    expect(SLIDE_FONTS.anton.url).toBe('/fonts/slide-1/Anton-Regular.woff2');
  });
});
