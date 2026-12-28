import { describe, expect, it } from 'vitest';
import { contrastRatio } from '@citizenrun/shared';
import { SLIDE_STICKER_IDS } from '@citizenrun/shared/slide';
import type { SlideStickerId } from '@citizenrun/shared/slide';
import { measureSlideText } from './measure.ts';
import { stickerShapes } from './stickers.ts';

const LONG = 'Commissioner of the Regional Water District of the Upper Valley, Seat 12, Position B';

/** The stickers that set the words they are given. */
function saysWords(sticker: SlideStickerId): boolean {
  return stickerShapes(sticker, 'Fixture').parts.some((part) => part.kind === 'text');
}

describe('the stickers', () => {
  it('those with words set all of them, however long, within their own room', () => {
    for (const sticker of SLIDE_STICKER_IDS.filter(saysWords)) {
      if (sticker === 'emoji') continue;
      const { width, height, parts } = stickerShapes(sticker, LONG);
      const words = parts.flatMap((part) => (part.kind === 'text' ? [part] : []));
      expect(words.map((part) => part.text).join(' '), sticker).toBe(LONG);
      for (const { text, x, baseline, font, size } of words) {
        const half = measureSlideText(text, font, size) / 2;
        expect(Math.max(Math.abs(x - half), x + half), sticker).toBeLessThan(width / 2);
        expect(Math.abs(baseline), sticker).toBeLessThan(height / 2);
      }
    }
  });

  it('words read on the ground they stand on', () => {
    for (const sticker of SLIDE_STICKER_IDS.filter(saysWords)) {
      if (sticker === 'emoji') continue;
      const { parts } = stickerShapes(sticker, 'Fixture');
      // Under it stand the faint line and the white edge.
      const ground = parts[2];
      const words = parts.find((part) => part.kind === 'text');
      if (ground?.kind !== 'path' || words?.kind !== 'text') throw new Error(sticker);
      expect(contrastRatio(words.color, ground.fill), sticker).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('every number of a path is finite', () => {
    for (const sticker of SLIDE_STICKER_IDS) {
      for (const part of stickerShapes(sticker, 'a').parts) {
        if (part.kind === 'path') expect(part.d, sticker).not.toMatch(/NaN|Infinity|undefined/);
      }
    }
  });
});
