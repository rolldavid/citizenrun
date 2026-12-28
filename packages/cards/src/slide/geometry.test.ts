import { describe, expect, it } from 'vitest';
import { LIMITS } from '@citizenrun/shared';
import { SLIDE_FONT_IDS, SLIDE_RATIOS } from '@citizenrun/shared/slide';
import { fitBox, freeSpot, oneTurn, slideBoxSize, snapMove } from './geometry.ts';
import { slideSize } from './layout.ts';
import { slideLines } from './lines.ts';

const BOX = { text: 'Vote', font: 'jakarta-bold', scale: 1, wrap: 948, rotation: 0 } as const;

describe('fitBox', () => {
  it('shrinks a box taller than 94% of its canvas, and leaves one that fits', () => {
    expect(fitBox(BOX, 'square')).toBe(BOX);
    const tall = { ...BOX, text: 'one\ntwo\nthree\nfour', scale: 4 };
    const fitted = fitBox(tall, 'square');
    expect(fitted.scale).toBeLessThan(4);
    expect(slideBoxSize(fitted).height).toBeLessThanOrEqual(1080 * 0.94);
    expect(fitBox(tall, 'portrait').scale).toBeGreaterThan(fitted.scale);
  });

  it('the longest ordinary text fits at the smallest size in every face and shape', () => {
    const text = 'Registration closes soon at your county office. '
      .repeat(9)
      .slice(0, LIMITS.slideBoxChars);
    for (const font of SLIDE_FONT_IDS) {
      for (const ratio of SLIDE_RATIOS) {
        const fitted = fitBox({ text, font, scale: 4, wrap: 948 }, ratio);
        expect(fitted.scale).toBeGreaterThanOrEqual(0.6);
        const { height } = slideBoxSize(fitted);
        expect(height, font).toBeLessThanOrEqual(slideSize(ratio).height * 0.94);
        expect(slideLines(fitted).join(' ')).toBe(text.trim());
      }
    }
  });
});

describe('a sticker', () => {
  const STICKER = { sticker: 'vote', text: 'Vote', scale: 1 } as const;

  it('has a size that grows with it, and is kept on its canvas as a text is', () => {
    const { width, height } = slideBoxSize(STICKER);
    expect(width).toBeGreaterThan(200);
    const twice = slideBoxSize({ ...STICKER, scale: 2 });
    expect(twice).toEqual({ width: width * 2, height: height * 2 });
    const fitted = fitBox({ ...STICKER, scale: 4 }, 'square');
    expect(slideBoxSize(fitted).height).toBeLessThanOrEqual(1080 * 0.94);
  });
});

describe('snapMove', () => {
  it('takes the centre lines, and moves freely away from them', () => {
    expect(snapMove(BOX, 0.51, 0.49, 'portrait')).toEqual({
      x: 0.5,
      y: 0.5,
      guides: { x: 540, y: 675 },
    });
    expect(snapMove(BOX, 0.4, 0.3, 'portrait')).toEqual({
      x: 0.4,
      y: 0.3,
      guides: { x: null, y: null },
    });
  });

  it('sets an edge of an upright box on the margin, and not of a turned one', () => {
    const { width } = slideBoxSize(BOX);
    const x = (60 + width / 2 + 8) / 1080;
    const upright = snapMove(BOX, x, 0.3, 'portrait');
    expect(upright.guides.x).toBe(60);
    expect(upright.x * 1080 - width / 2).toBeCloseTo(60);
    expect(snapMove({ ...BOX, rotation: 20 }, x, 0.3, 'portrait').guides.x).toBeNull();
  });

  it('keeps the centre on the canvas', () => {
    expect(snapMove({ ...BOX, rotation: 20 }, -1, 2, 'square')).toMatchObject({ x: 0.04, y: 0.96 });
  });
});

describe('oneTurn', () => {
  it('stays within one turn', () => {
    expect(oneTurn(190)).toBe(-170);
    expect(oneTurn(-180)).toBe(180);
    expect(oneTurn(720)).toBe(0);
  });
});

describe('freeSpot', () => {
  const vote = { sticker: 'vote', text: 'Vote', scale: 1 } as const;
  const words = (y: number, scale = 1.4): Parameters<typeof freeSpot>[1][number] => ({
    text: 'Words in the middle',
    font: 'anton',
    scale,
    wrap: 948,
    x: 0.5,
    y,
    rotation: 0,
  });

  it('is the middle of an empty slide', () => {
    expect(freeSpot(vote, [], 'portrait')).toEqual({ x: 0.5, y: 0.5, scale: 1 });
  });

  it('is beside what stands in the middle, wholly on the slide and near', () => {
    for (const ratio of ['portrait', 'square'] as const) {
      const { height } = slideSize(ratio);
      const at = freeSpot(vote, [words(0.5)], ratio);
      const apart = Math.abs(at.y - 0.5) * height;
      const halves = (slideBoxSize(vote).height + slideBoxSize(words(0.5)).height) / 2;
      expect(apart).toBeGreaterThanOrEqual(halves);
      expect(apart).toBeLessThan(halves + 60);
      expect(Math.abs(at.y - 0.5) * height + slideBoxSize(vote).height / 2).toBeLessThan(
        height / 2,
      );
    }
  });

  it('a second one does not land on the first', () => {
    const first = { ...vote, ...freeSpot(vote, [words(0.5)], 'portrait'), rotation: 0 };
    const second = freeSpot(vote, [words(0.5), first], 'portrait');
    const { width, height } = slideBoxSize(vote);
    const clear =
      Math.abs(second.x - first.x) * 1080 >= width || Math.abs(second.y - first.y) * 1350 >= height;
    expect(clear).toBe(true);
  });

  it('does not lie under the buttons at the foot of the slide', () => {
    const rows = [0.1, 0.25, 0.4, 0.55, 0.7].map((y) => words(y));
    const at = freeSpot(vote, rows, 'portrait');
    const { width, height } = slideBoxSize({ ...vote, scale: at.scale });
    const inRow = at.y * 1350 + height / 2 > 1350 - 168;
    const [left, right] = [at.x * 1080 - width / 2, at.x * 1080 + width / 2];
    expect(inRow && (left < 168 || right > 600)).toBe(false);
  });

  it('is smaller where it has no room at its size, and no smaller than it must be', () => {
    const { height } = slideBoxSize(vote);
    // Two rows of words with a gap between them that is lower than the sticker.
    const gap = (share: number): Parameters<typeof freeSpot>[1] =>
      [-1, 1].map((side) => {
        const row = words(0.5, 4);
        const half = slideBoxSize(row).height / 2;
        return { ...row, y: 0.5 + (side * ((height * share) / 2 + 30 + half)) / 1350 };
      });
    expect(freeSpot(vote, gap(1), 'portrait').scale).toBe(1);
    expect(freeSpot(vote, gap(0.85), 'portrait').scale).toBe(0.8);
    expect(freeSpot(vote, gap(0.7), 'portrait').scale).toBe(0.65);
  });

  it('on a full slide it covers as little as it can, and stays on the slide', () => {
    const full = [0.1, 0.3, 0.5, 0.7, 0.9].map((y) => words(y, 2));
    const at = freeSpot(vote, full, 'square');
    expect(at.x).toBeGreaterThan(0);
    expect(at.x).toBeLessThan(1);
    expect(at.y).toBeGreaterThan(0);
    expect(at.y).toBeLessThan(1);
  });
});
