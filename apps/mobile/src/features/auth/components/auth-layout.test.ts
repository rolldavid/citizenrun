import { signInMeasures } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import { size, textScale } from '@/ui/tokens';

import {
  HALF_EDGE,
  HERO_PICTURES,
  PANEL_FOOT,
  PANEL_SIDE,
  PICTURE_RATIO,
  PLATE_PICTURE_MIN,
  bandTile,
  plateWords,
  stepTop,
} from './auth-layout';

describe('bandTile', () => {
  it('three plates stand across a phone, and grow with the room up to a limit', () => {
    const low = bandTile(318, 190, true, 1);
    const high = bandTile(318, 260, true, 1);
    expect(low?.kind).toBe('plate');
    expect(high?.width).toBe(low?.width);
    expect((low?.width ?? 0) * HERO_PICTURES).toBeLessThan(390);
    expect(high?.height).toBeGreaterThan(low?.height ?? 0);
    expect(bandTile(318, 2000, true, 1)?.height).toBe(bandTile(318, 1000, true, 1)?.height);
  });

  it('they are whole or not there', () => {
    for (let height = 0; height < 400; height += 5) {
      const tile = bandTile(318, height, true, 1);
      if (tile !== null) expect(tile.height).toBeLessThan(height);
      // A plate always has the room for its title, its place and a drawing.
      if (tile?.kind === 'plate') {
        expect(tile.height).toBeGreaterThanOrEqual(PLATE_PICTURE_MIN + plateWords('place', 1));
      }
    }
    expect(bandTile(318, 24, true, 1)).toBeNull();
  });

  it('drawings without words stand in a room too low for plates, and at a large text size', () => {
    expect(bandTile(318, 150, true, 1)).toMatchObject({ kind: 'drawing', width: 108, height: 118 });
    expect(bandTile(318, 170, true, textScale.tightFrom)?.kind).toBe('drawing');
    // They grow no further than their width carries.
    expect(bandTile(318, 1000, true, 1.3)).toEqual(bandTile(318, 500, true, 1.3));
  });

  it('a tablet has canvases, never narrower than their words can be read at', () => {
    expect(bandTile(748, 460, false, 1)).toEqual({ kind: 'canvas', width: 241, height: 301 });
    const least = size.canvasMinCell * PICTURE_RATIO + 32;
    expect(bandTile(748, least - 2, false, 1)?.kind).toBe('drawing');
    expect(bandTile(748, 60, false, 1)).toBeNull();
    expect(bandTile(748, least + 2, false, 1)?.width).toBeGreaterThanOrEqual(size.canvasMinCell);
  });
});

describe('the view the server draws of the first step', () => {
  it('starts its headline and its form on the line the app does, inside the same room', () => {
    const { centered, leastTop, edge, side, foot } = signInMeasures;
    for (const height of [400, 740, 900, 1180]) {
      expect(stepTop(height)).toBe(Math.max(leastTop, Math.round((height - centered) / 2)));
    }
    expect([edge, side, foot]).toEqual([HALF_EDGE, PANEL_SIDE, PANEL_FOOT]);
  });
});
