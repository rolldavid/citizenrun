import { describe, expect, it } from 'vitest';

import { layoutFor } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { phoneGrid } from './phone-grid';

const on = (width: number) => {
  const layout = layoutFor({ width, height: 800, fontScale: 1, topBarHeight: 0 });
  return { layout, tiles: phoneGrid(layout) };
};

describe('phoneGrid', () => {
  it('stands on the line of what is above it where two whole tiles fit there', () => {
    for (const width of [414, 430]) {
      const { layout, tiles } = on(width);
      expect(tiles).toEqual({ form: 'column', box: { marginHorizontal: 0 } });
      expect((width - 2 * layout.gutter - space.x2) / 2).toBeGreaterThanOrEqual(size.canvasMinCell);
    }
  });

  it('runs from edge to edge on every narrower phone, never with a margin of its own', () => {
    for (const width of [360, 375, 390, 393, 402, 412]) {
      const { layout, tiles } = on(width);
      expect(tiles.form).toBe('edge');
      expect(tiles.box.marginHorizontal).toBe(-layout.gutter);
      expect((width - space.pip) / 2).toBeGreaterThanOrEqual(size.canvasMinCell);
    }
  });
});
