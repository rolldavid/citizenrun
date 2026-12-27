import { describe, expect, it, vi } from 'vitest';

import { size } from '@/ui/tokens';

import { mediaGridLayout } from './media-grid';
import { atWindowEdges } from './media-grid-layout';

// The rule is pure. The parts the grid draws with load modules only a page or a phone can, and
// this project has neither; the rule needs none of them.
vi.mock('./icon', () => ({ Icon: (): null => null }));
vi.mock('./list', () => ({ List: (): null => null }));
vi.mock('./pressable', () => ({ Pressable: (): null => null }));
vi.mock('./shared-item-card', () => ({ SharedItemCard: (): null => null }));
vi.mock('./skeleton', () => ({ Skeleton: (): null => null }));
vi.mock('@/ui/theme', () => ({ useTheme: (): null => null }));
vi.mock('@/ui/motion', () => ({ usePressMotion: (): null => null }));
vi.mock('@/ui/transition', () => ({
  HeroSourceView: (): null => null,
  useHeroSource: (): null => null,
}));
vi.mock('react-native-reanimated', () => ({ default: { View: (): null => null } }));

describe('mediaGridLayout', () => {
  it('cell widths', () => {
    // The smallest phone, two columns 2 apart: 179, which holds a canvas.
    expect(mediaGridLayout({ width: 360, columns: 2, gap: 2 })).toEqual({
      cellWidth: 179,
      narrow: false,
    });
    // One point less: 178.5, a row card. The width is never rounded.
    expect(mediaGridLayout({ width: 359, columns: 2, gap: 2 })).toEqual({
      cellWidth: 178.5,
      narrow: true,
    });
    // The results column at expanded, 8 apart.
    expect(mediaGridLayout({ width: 488, columns: 2, gap: 8 })).toEqual({
      cellWidth: 240,
      narrow: false,
    });
    // Three columns in that column: narrow on every screen.
    const three = mediaGridLayout({ width: 488, columns: 3, gap: 2 });
    expect(three.cellWidth).toBeCloseTo(161.33, 2);
    expect(three.narrow).toBe(true);
    expect(mediaGridLayout({ width: 541, columns: 3, gap: 2 })).toEqual({
      cellWidth: 179,
      narrow: false,
    });
    // 179 is the boundary, inclusive.
    expect(size.canvasMinCell).toBe(179);
  });
});

describe('atWindowEdges', () => {
  it('is a grid across the whole window of a phone, and no other', () => {
    const phone = { breakpoint: 'compact', mainWidth: 360 } as const;
    expect(atWindowEdges(phone, 360)).toBe(true);
    // Between the gutters.
    expect(atWindowEdges(phone, 328)).toBe(false);
    // Beside a rail there is a page round it.
    expect(atWindowEdges({ breakpoint: 'medium', mainWidth: 740 }, 740)).toBe(false);
  });
});
