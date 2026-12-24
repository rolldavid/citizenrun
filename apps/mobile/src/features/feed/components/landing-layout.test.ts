import { describe, expect, it } from 'vitest';

import { landingLayout } from './landing-layout';

const at = (width: number, height: number, scale = 1) => landingLayout({ width, height, scale });

/** The card's header line and its action row, over and under the canvas. */
const CARD_AROUND = 112;
const HEADER_AND_ROOM = 76 + 12;

describe('landingLayout', () => {
  it.each([
    [1280, 720],
    [1440, 900],
    [1920, 1080],
  ])('holds the whole card in the first screen at %i by %i', (width, height) => {
    const layout = at(width, height);
    expect(layout.stacked).toBe(false);
    expect(HEADER_AND_ROOM + layout.card / (4 / 5) + CARD_AROUND).toBeLessThanOrEqual(height);
  });

  it('keeps the card between its two widths', () => {
    expect(at(1440, 500).card).toBe(300);
    expect(at(1440, 720).card).toBeCloseTo(390.4);
    expect(at(1920, 1400).card).toBe(440);
    expect(at(820, 1180).card).toBe(300);
    expect(at(360, 740).card).toBe(336);
  });

  it('stands the card beside the words only where the words have room', () => {
    expect(at(820, 1180).stacked).toBe(false);
    expect(at(820, 1180, 1.3).stacked).toBe(true);
    expect(at(620, 900).stacked).toBe(true);
    expect(at(430, 932).stacked).toBe(true);
  });

  it('fills its width with three tiles and their words, and scrolls only where three have no room', () => {
    expect(at(1200, 900).columns).toBe(5);
    expect(at(1199, 900).columns).toBe(4);
    const tablet = at(820, 1180);
    expect(tablet.columns).toBe(3);
    expect(tablet.tile).toBeGreaterThanOrEqual(200);
    for (const layout of [tablet, at(1100, 800), at(1440, 900)]) {
      const columns = layout.columns ?? 0;
      expect(layout.tile * columns + layout.tileGap * (columns - 1)).toBeCloseTo(layout.content);
    }
    expect(at(620, 900)).toMatchObject({ columns: null, tile: 200 });
    expect(at(390, 844)).toMatchObject({ columns: null, tile: 180 });
  });

  it('widens the content on a very wide window', () => {
    expect(at(1440, 900).content).toBe(1120);
    expect(at(1920, 1080).content).toBe(1240);
  });
});
