import { LEVEL_GLYPHS as SPRITE_GLYPHS } from '@citizenrun/cards';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { LEVEL_IDS, level } from '@/ui/tokens';

import { LEVEL_GLYPHS, LevelMark } from './level-mark';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a level mark loads no asset');
  },
}));

const render = renderWithProviders;

/** `rgb(r, g, b)` as `#rrggbb`. */
function rgbOf(value: string): string {
  const parts = /rgb\((\d+), (\d+), (\d+)\)/.exec(value);
  if (parts === null) return value;
  return `#${parts
    .slice(1)
    .map((part) => Number(part).toString(16).padStart(2, '0'))
    .join('')}`;
}

describe('LevelMark', () => {
  it('draws each level on its tint with its glyph in the level color, in both themes', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const id of LEVEL_IDS) {
        const view = render(<LevelMark level={id} label={id} />, { theme });
        const tile = view.getByRole('img', { name: id });
        const path = tile.querySelector('path');
        expect(path?.getAttribute('fill')).toBe(level[id][theme]);
        expect(path?.getAttribute('d')).toBe(LEVEL_GLYPHS[id].d);
        const tint = theme === 'light' ? level[id].tintLight : level[id].tintDark;
        expect(rgbOf(tile.style.backgroundColor)).toBe(tint.toLowerCase());
        view.unmount();
      }
    }
  });

  it('is hidden from a screen reader when the word stands beside it', () => {
    const view = render(<LevelMark level="county" />);
    expect(view.queryByRole('img')).toBeNull();
    expect(view.container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('the five glyphs are five different drawings, and only the hexagon keeps a hole', () => {
    const drawings = LEVEL_IDS.map((id) => LEVEL_GLYPHS[id].d);
    expect(new Set(drawings).size).toBe(5);
    expect(LEVEL_IDS.filter((id) => LEVEL_GLYPHS[id].rule === 'evenodd')).toEqual(['special']);
    for (const d of drawings) expect(d).not.toMatch(/\d\.\d{4,}/);
  });

  it('draws what the map’s own images of the levels are made from', () => {
    expect(LEVEL_GLYPHS).toEqual(SPRITE_GLYPHS);
  });

  it('the heading size is the larger tile', () => {
    const view = render(<LevelMark level="state" size="heading" label="State" />);
    const tile = view.getByRole('img', { name: 'State' });
    expect(tile.style.width).toBe('28px');
    expect(tile.querySelector('svg')?.getAttribute('width')).toBe('20');
  });
});
