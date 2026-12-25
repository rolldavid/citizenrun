import { fireEvent, screen } from '@testing-library/react';
import { View } from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { level as levelColor, levelLine, rule } from '@/ui/tokens';

import { LEVEL_ORDER } from '../layer-ids';
import type { MapLevel } from '../layer-ids';
import { LevelControl } from './level-control';
import type { LevelControlProps } from './level-control';
import { LevelKey } from './level-key';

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

const WORDS: Readonly<Record<MapLevel, string>> = {
  federal: 'Federal',
  state: 'State',
  county: 'County',
  local: 'Local',
  special: 'Special',
};

function draw(
  change: Partial<LevelControlProps> = {},
  theme: 'light' | 'dark' = 'light',
): { onLevelChange: ReturnType<typeof vi.fn<(level: MapLevel) => void>> } {
  const onLevelChange = vi.fn<(level: MapLevel) => void>();
  renderWithProviders(
    <LevelControl
      level="county"
      levels={LEVEL_ORDER}
      words={true}
      waiting={[]}
      onLevelChange={onLevelChange}
      {...change}
    />,
    { theme },
  );
  return { onLevelChange };
}

function cell(level: MapLevel): HTMLElement {
  return screen.getByTestId(`explore.level-${level}`);
}

/** The box that draws a cell's fill and outline: the first element under the radio with a border. */
function boxOf(level: MapLevel): HTMLElement {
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

/** The line sample of a cell: its last drawing. */
function sampleOf(level: MapLevel): SVGLineElement {
  const line = cell(level).querySelector('line');
  if (line === null) throw new Error(`the ${level} cell draws no line`);
  return line;
}

describe('LevelControl', () => {
  it('offers the five levels as radios, largest area first, with one checked', () => {
    draw();
    const group = screen.getByRole('radiogroup');
    expect(group.getAttribute('aria-label')).toBe('District level');
    const radios = screen.getAllByRole('radio');
    expect(radios.map((radio) => radio.getAttribute('aria-label'))).toEqual(
      LEVEL_ORDER.map((level) => WORDS[level]),
    );
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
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
          words={true}
          waiting={[]}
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

  it('tells each level by a glyph, a word and a line of its own, never by color alone', () => {
    draw();
    const glyphs = new Set<string>();
    const lines = new Set<string>();
    for (const level of LEVEL_ORDER) {
      const drawings = cell(level).querySelectorAll('svg');
      expect(drawings, level).toHaveLength(2);
      glyphs.add(drawings[0]?.innerHTML ?? '');
      const line = sampleOf(level);
      expect(line.getAttribute('stroke')).toBe(levelColor[level].light);
      expect(line.getAttribute('stroke-width')).toBe(String(levelLine[level].width));
      lines.add(
        [
          line.getAttribute('stroke-width'),
          line.getAttribute('stroke-dasharray'),
          line.getAttribute('stroke-linecap'),
        ].join('|'),
      );
      expect(cell(level).textContent).toBe(WORDS[level]);
    }
    expect(glyphs.size).toBe(5);
    expect(lines.size).toBe(5);
  });

  it('on a narrow map only the chosen level shows its word; every level keeps its name', () => {
    draw({ words: false, level: 'local' });
    for (const level of LEVEL_ORDER) {
      expect(cell(level).textContent, level).toBe(level === 'local' ? 'Local' : '');
      expect(cell(level).getAttribute('aria-label')).toBe(WORDS[level]);
      expect(cell(level).querySelectorAll('svg')).toHaveLength(2);
    }
    // Too narrow for one row, the cells go on to a second.
    expect(screen.getByRole('radiogroup').style.flexWrap).toBe('wrap');
  });

  it('ends its row with a hairline of room, so rounding never sends the last cell to a second row', () => {
    draw({ words: false, level: 'local' });
    const bar = screen.getByRole('radiogroup');
    const end = bar.lastElementChild;
    if (!(end instanceof HTMLElement)) throw new Error('the bar is empty');
    expect(end.getAttribute('role')).toBeNull();
    // The room comes out of the bar's own inset: the bar is as wide as its cells ask.
    const inset = (side: string): number =>
      parseFloat(getComputedStyle(bar).getPropertyValue(side));
    expect(parseFloat(end.style.width)).toBeGreaterThan(0);
    expect(inset('padding-left')).toBe(inset('padding-right') + parseFloat(end.style.width));
    // Where the room itself takes a row, that row has no height and no gap over it.
    expect(end.style.height).toBe('0px');
    expect(bar.style.rowGap).toBe('');
  });

  it('says of a level whose districts start closer that the map must be zoomed in', () => {
    draw({ waiting: ['local', 'special'] });
    expect(cell('local').getAttribute('aria-label')).toBe('Local, zoom in to see it');
    expect(cell('special').getAttribute('aria-label')).toBe('Special, zoom in to see it');
    expect(cell('county').getAttribute('aria-label')).toBe('County');
    // The level can still be chosen.
    expect(cell('local').getAttribute('aria-disabled')).not.toBe('true');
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
    expect(LEVEL_ORDER.filter((level) => cell(level).getAttribute('tabindex') === '0')).toEqual([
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
    const first = draw({ level: 'federal' });
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowLeft' });
    expect(first.onLevelChange).not.toHaveBeenCalled();
  });

  it('stops at the last level', () => {
    const last = draw({ level: 'special' });
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowRight' });
    expect(last.onLevelChange).not.toHaveBeenCalled();
  });

  it('offers only the levels the tiles draw', () => {
    draw({ levels: ['federal', 'state', 'county', 'local'], level: 'local' });
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.queryByTestId('explore.level-special')).toBeNull();
  });
});

describe('LevelKey', () => {
  it('is a closed button until asked, then lists each level with its line over its fill', () => {
    renderWithProviders(<LevelKey levels={LEVEL_ORDER} waiting={['special']} disabled={false} />);
    const button = screen.getByTestId('explore.map-key');
    expect(button.getAttribute('aria-label')).toBe('Levels');
    expect(screen.queryByRole('list')).toBeNull();

    fireEvent.click(button);
    const list = screen.getByRole('list');
    expect(list.getAttribute('aria-label')).toBe('Levels');
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Federal',
      'State',
      'County',
      'Local',
      'Specialzoom in',
    ]);
    rows.forEach((row, index) => {
      const level = LEVEL_ORDER[index];
      if (level === undefined) throw new Error('more rows than levels');
      // The swatch (the fill under the line) and the glyph.
      expect(row.querySelectorAll('svg')).toHaveLength(2);
      expect(row.querySelector('rect')?.getAttribute('fill')).toBe(levelColor[level].fillLight);
      expect(row.querySelector('line')?.getAttribute('stroke')).toBe(levelColor[level].light);
    });

    fireEvent.click(button);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('Escape closes the list and goes no further', () => {
    const onKeyDown = vi.fn();
    renderWithProviders(
      // A stand-in for the page, which hears the keys the key lets through.
      <View onKeyDown={onKeyDown}>
        <LevelKey levels={LEVEL_ORDER} waiting={[]} disabled={false} />
      </View>,
    );
    fireEvent.click(screen.getByTestId('explore.map-key'));
    fireEvent.keyDown(screen.getByRole('list'), { key: 'Escape' });
    expect(screen.queryByRole('list')).toBeNull();
    expect(onKeyDown).not.toHaveBeenCalled();
    // Closed, the key is the page's again.
    fireEvent.keyDown(screen.getByTestId('explore.map-key'), { key: 'Escape' });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it('cannot be opened while the map is loading', () => {
    renderWithProviders(<LevelKey levels={LEVEL_ORDER} waiting={[]} disabled={true} />);
    const button = screen.getByTestId('explore.map-key');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(screen.queryByRole('list')).toBeNull();
  });
});
