import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { color, level as levelColor, rule } from '@/ui/tokens';

import { LEVEL_ORDER } from '../layer-ids';
import type { MapLevel, MapPicture } from '../layer-ids';
import { LevelControl, offsetShowing } from './level-control';
import type { LevelControlProps } from './level-control';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const CHOICES: readonly MapPicture[] = ['all', ...LEVEL_ORDER];
const WORDS: Readonly<Record<MapPicture, string>> = {
  all: 'All',
  federal: 'Federal',
  state: 'State',
  county: 'County',
  local: 'Local',
  special: 'Special',
};

function draw(
  change: Partial<LevelControlProps> = {},
  theme: 'light' | 'dark' = 'light',
): { onLevelChange: ReturnType<typeof vi.fn<(level: MapLevel | null) => void>> } {
  const onLevelChange = vi.fn<(level: MapLevel | null) => void>();
  renderWithProviders(
    <LevelControl
      level="county"
      levels={LEVEL_ORDER}
      beside={true}
      onLevelChange={onLevelChange}
      {...change}
    />,
    { theme },
  );
  return { onLevelChange };
}

function cell(level: MapPicture): HTMLElement {
  return screen.getByTestId(`explore.level-${level}`);
}

/** The box that draws a cell's fill and outline: the first element under the radio with a border. */
function boxOf(level: MapPicture): HTMLElement {
  const box = [...cell(level).querySelectorAll<HTMLElement>('*')].find(
    (element) => element.style.borderTopWidth !== '',
  );
  if (box === undefined) throw new Error(`the ${level} cell draws no box`);
  return box;
}

/** A color as the page's style object gives it back. */
function rgb(hex: string): string {
  const channel = (at: number): string => String(Number.parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${channel(1)}, ${channel(3)}, ${channel(5)})`;
}

describe('LevelControl', () => {
  it('offers All, then the five levels as radios, largest area first, with one checked', () => {
    draw();
    const group = screen.getByRole('radiogroup');
    expect(group.getAttribute('aria-label')).toBe('Level of government');
    const radios = screen.getAllByRole('radio');
    expect(radios.map((radio) => radio.getAttribute('aria-label'))).toEqual(
      CHOICES.map((level) => WORDS[level]),
    );
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
      'true',
      'false',
      'false',
    ]);
  });

  it('marks the chosen level three ways: its tint, an outline in its color and the checked state', () => {
    for (const theme of ['light', 'dark'] as const) {
      const { unmount } = renderWithProviders(
        <LevelControl
          level="state"
          levels={LEVEL_ORDER}
          beside={true}
          onLevelChange={() => undefined}
        />,
        { theme },
      );
      const tone = levelColor.state;
      const chosen = boxOf('state');
      expect(chosen.style.backgroundColor).toBe(
        rgb(theme === 'light' ? tone.tintLight : tone.tintDark),
      );
      expect(chosen.style.borderTopColor).toBe(rgb(theme === 'light' ? tone.light : tone.dark));
      expect(chosen.style.borderTopWidth).toBe(`${String(rule.control)}px`);
      expect(cell('state').getAttribute('aria-checked')).toBe('true');
      // A level that is not chosen keeps the room of the outline, with nothing drawn in it.
      const rest = boxOf('county');
      expect(rest.style.backgroundColor).toBe('');
      expect(rest.style.borderTopColor).toBe('rgba(0, 0, 0, 0)');
      expect(rest.style.borderTopWidth).toBe(`${String(rule.control)}px`);
      unmount();
    }
  });

  it("marks All the same three ways, in no level's color", () => {
    for (const theme of ['light', 'dark'] as const) {
      const { unmount } = renderWithProviders(
        <LevelControl
          level={null}
          levels={LEVEL_ORDER}
          beside={false}
          onLevelChange={() => undefined}
        />,
        { theme },
      );
      expect(boxOf('all').style.backgroundColor).toBe(rgb(color[theme].well));
      expect(boxOf('all').style.borderTopColor).toBe(rgb(color[theme].text));
      expect(cell('all').getAttribute('aria-checked')).toBe('true');
      for (const level of LEVEL_ORDER) {
        expect(cell(level).getAttribute('aria-checked')).toBe('false');
      }
      unmount();
    }
  });

  it('tells each choice by a glyph and a word of its own, never by color alone, and draws no line', () => {
    for (const beside of [true, false]) {
      const { unmount } = renderWithProviders(
        <LevelControl
          level="local"
          levels={LEVEL_ORDER}
          beside={beside}
          onLevelChange={() => undefined}
        />,
      );
      const glyphs = new Set<string>();
      for (const choice of CHOICES) {
        const drawings = cell(choice).querySelectorAll('svg');
        expect(drawings, choice).toHaveLength(1);
        glyphs.add(drawings[0]?.innerHTML ?? '');
        expect(cell(choice).querySelector('line')).toBeNull();
        expect(cell(choice).textContent).toBe(WORDS[choice]);
        expect(cell(choice).getAttribute('aria-label')).toBe(WORDS[choice]);
      }
      expect(glyphs.size).toBe(CHOICES.length);
      unmount();
    }
  });

  it('shows the chosen cell whole where the row is wider than its room', () => {
    // In view already: the row stays where it is.
    expect(offsetShowing({ x: 60, width: 50 }, 0, 320)).toBe(0);
    // Past the end: its end comes into view with the bar's own inset after it.
    const end = offsetShowing({ x: 400, width: 80 }, 0, 320);
    expect(end).toBeGreaterThanOrEqual(160);
    expect(end).toBeLessThan(170);
    // Before the start: its start comes back.
    expect(offsetShowing({ x: 3, width: 80 }, 120, 320)).toBe(0);
  });

  it('a press chooses a level, and a press on the chosen one does nothing', () => {
    const { onLevelChange } = draw();
    fireEvent.click(cell('special'));
    expect(onLevelChange).toHaveBeenCalledTimes(1);
    expect(onLevelChange).toHaveBeenLastCalledWith('special');
    fireEvent.click(cell('county'));
    expect(onLevelChange).toHaveBeenCalledTimes(1);
  });

  it('is one tab stop, and the arrow keys move the choice and the focus with it', () => {
    const { onLevelChange } = draw();
    const group = screen.getByRole('radiogroup');
    expect(CHOICES.filter((level) => cell(level).getAttribute('tabindex') === '0')).toEqual([
      'county',
    ]);
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(onLevelChange).toHaveBeenLastCalledWith('local');
    expect(document.activeElement).toBe(cell('local'));
    fireEvent.keyDown(group, { key: 'ArrowUp' });
    expect(onLevelChange).toHaveBeenLastCalledWith('state');
    fireEvent.keyDown(group, { key: 'ArrowDown' });
    expect(onLevelChange).toHaveBeenLastCalledWith('local');
    expect(onLevelChange).toHaveBeenCalledTimes(3);
    // A key held with a modifier is the browser's or the system's, and other keys are not the control's.
    fireEvent.keyDown(group, { key: 'ArrowRight', altKey: true });
    fireEvent.keyDown(group, { key: 'ArrowRight', metaKey: true });
    fireEvent.keyDown(group, { key: 'a' });
    expect(onLevelChange).toHaveBeenCalledTimes(3);
  });

  it('stops at either end', () => {
    const first = draw({ level: null });
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowLeft' });
    expect(first.onLevelChange).not.toHaveBeenCalled();
  });

  it('goes from the first level back to All', () => {
    const { onLevelChange } = draw({ level: 'federal' });
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowLeft' });
    expect(onLevelChange).toHaveBeenLastCalledWith(null);
    expect(document.activeElement).toBe(cell('all'));
  });

  it('stops at the last level', () => {
    const last = draw({ level: 'special' });
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowRight' });
    expect(last.onLevelChange).not.toHaveBeenCalled();
  });

  it('offers only the levels the tiles draw', () => {
    draw({ levels: ['federal', 'state', 'county', 'local'], level: 'local' });
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    expect(screen.queryByTestId('explore.level-special')).toBeNull();
  });
});
