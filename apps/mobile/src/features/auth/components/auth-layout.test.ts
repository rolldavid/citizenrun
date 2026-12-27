import { describe, expect, it } from 'vitest';

import { size, textScale } from '@/ui/tokens';

import { HERO_PICTURES, PICTURE_RATIO, bandTile } from './auth-layout';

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

  it('they are whole or not there: not in a low room, and not at a large text size', () => {
    for (let height = 0; height < 400; height += 5) {
      const tile = bandTile(318, height, true, 1);
      if (tile !== null) expect(tile.height).toBeLessThan(height);
    }
    expect(bandTile(318, 24, true, 1)).toBeNull();
    expect(bandTile(318, 1000, true, textScale.tightFrom)).toBeNull();
  });

  it('a tablet has canvases, never narrower than their words can be read at', () => {
    expect(bandTile(748, 460, false, 1)).toEqual({ kind: 'canvas', width: 241, height: 301 });
    const least = size.canvasMinCell * PICTURE_RATIO + 32;
    expect(bandTile(748, least - 2, false, 1)).toBeNull();
    expect(bandTile(748, least + 2, false, 1)?.width).toBeGreaterThanOrEqual(size.canvasMinCell);
  });
});
