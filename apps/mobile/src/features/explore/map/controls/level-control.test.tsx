import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { color, level as levelColor, size, space } from '@/ui/tokens';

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

/** The box that draws a cell's fill: the first element under the radio with round corners. */
function boxOf(level: MapPicture): HTMLElement {
  const box = [...cell(level).querySelectorAll<HTMLElement>('*')].find(
    (element) => element.style.borderTopLeftRadius !== '',
  );
  if (box === undefined) throw new Error(`the ${level} cell draws no box`);
  return box;
}

/**
 * jsdom lays nothing out, so the handler the page keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function emitLayout(
  element: Element,
  { x = 0, width, height }: { x?: number; width: number; height: number },
): void {
  const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
  if (typeof handler !== 'function') throw new Error('the element listens for no layout');
  Reflect.apply(handler as () => void, element, [
    { nativeEvent: { layout: { x, y: 0, width, height } } },
  ]);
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

  it('can be pressed 44 points high beside each other too, and is drawn no higher for it', () => {
    draw();
    const row = screen.getByTestId('explore.level-row');
    const words = row.firstElementChild as HTMLElement;
    const bar = screen.getByRole('radiogroup');
    const [over, under] = [words.style.paddingTop, words.style.paddingBottom].map(parseFloat);
    // What a press reaches is cut at the row's edge.
    const pressed = parseFloat(boxOf('state').style.minHeight) + (over ?? 0) + (under ?? 0);
    expect(pressed).toBeGreaterThanOrEqual(size.target);
    const drawnHigh =
      pressed + parseFloat(bar.style.marginTop) + parseFloat(bar.style.marginBottom);
    expect(drawnHigh).toBe(size.segmented + 6);
  });

  it('marks the chosen level by its tint, with no outline, and the checked state', () => {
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
      expect(chosen.style.borderTopWidth).toBe('');
      expect(cell('state').getAttribute('aria-checked')).toBe('true');
      const rest = boxOf('county');
      expect(rest.style.backgroundColor).toBe('');
      unmount();
    }
  });

  it("marks All the same way, in no level's color", () => {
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
      expect(boxOf('all').style.borderTopWidth).toBe('');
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
    // Under neither fade already: the row stays where it is.
    expect(offsetShowing({ x: 60, width: 50 }, 0, 320)).toBe(0);
    // Past the end: its end comes into view clear of the fade there.
    expect(offsetShowing({ x: 400, width: 80 }, 0, 320)).toBe(400 + 80 + size.target - 320);
    // Before the start: its start comes back, clear of the fade, and never past the row's own start.
    expect(offsetShowing({ x: 200, width: 80 }, 190, 320)).toBe(200 - size.target);
    expect(offsetShowing({ x: 3, width: 80 }, 120, 320)).toBe(0);
  });

  describe('a row wider than its room', () => {
    const ROOM = 312;
    const CELL = 80;
    const fades = (): string[] =>
      ['before', 'after'].filter((side) => screen.queryByTestId(`explore.level-${side}`) !== null);
    const scroller = (): HTMLElement => {
      const row = cell('all').closest<HTMLElement>('[data-testid="explore.level-row"]');
      if (row === null) throw new Error('the row does not scroll');
      return row;
    };

    function layOut(cellWidth: number, room = ROOM): void {
      const row = scroller();
      const content = row.firstElementChild;
      if (!(content instanceof HTMLElement)) throw new Error('the row holds nothing');
      act(() => {
        CHOICES.forEach((choice, index) => {
          const box = cell(choice).closest('[data-testid="explore.level-row"] > * > *');
          if (box === null) throw new Error('a cell has no box');
          emitLayout(box, { x: index * cellWidth, width: cellWidth, height: 48 });
        });
        emitLayout(row, { width: room, height: 52 });
        emitLayout(content, { width: cellWidth * CHOICES.length + 2 * space.x1, height: 52 });
      });
    }

    function scrollTo(x: number): void {
      const row = scroller();
      Object.defineProperty(row, 'scrollLeft', { configurable: true, value: x });
      vi.useFakeTimers();
      try {
        fireEvent.scroll(row);
        act(() => {
          vi.advanceTimersByTime(200);
        });
      } finally {
        vi.useRealTimers();
      }
    }

    it('fades at the end that holds more, and at both in the middle', () => {
      draw({ beside: false, level: null });
      expect(fades()).toEqual([]);
      layOut(CELL);
      expect(fades()).toEqual(['after']);
      scrollTo(60);
      expect(fades()).toEqual(['before', 'after']);
      scrollTo(CELL * CHOICES.length + 2 * space.x1 - ROOM);
      expect(fades()).toEqual(['before']);
    });

    it('has an arrow on the fade that moves the row on, for a pointer alone', () => {
      const { onLevelChange } = draw({ beside: false, level: null });
      const moved = vi.fn();
      Object.defineProperty(scroller(), 'scroll', { configurable: true, value: moved });
      layOut(CELL);
      const most = CELL * CHOICES.length + 2 * space.x1 - ROOM;
      const on = screen.getByTestId('explore.level-after');
      // The gap between two words can fall on the fade: the arrow is what says that there is more.
      expect(on.querySelectorAll('svg')).toHaveLength(1);
      // A keyboard and a reader reach every level in the group itself.
      expect(on.getAttribute('tabindex')).not.toBe('0');
      expect(on.closest('[aria-hidden="true"]')).toBeTruthy();
      expect(screen.getAllByRole('radio')).toHaveLength(CHOICES.length);
      fireEvent.click(on);
      expect(moved.mock.lastCall?.[0]).toMatchObject({ left: most });
      scrollTo(most);
      fireEvent.click(screen.getByTestId('explore.level-before'));
      expect(moved.mock.lastCall?.[0]).toMatchObject({ left: 0 });
      expect(onLevelChange).not.toHaveBeenCalled();
    });

    it('lets a swipe that starts beside the arrow reach the row under it', () => {
      draw({ beside: false, level: null });
      layOut(CELL);
      for (const side of ['after', 'before'] as const) {
        const arrow = screen.getByTestId(`explore.level-${side}`);
        const end = arrow.parentElement;
        if (end === null) throw new Error('the arrow stands in no box');
        // The end's own box takes nothing; the arrow in it does, no wider than it is drawn.
        expect(getComputedStyle(end).pointerEvents, side).toBe('none');
        expect(getComputedStyle(arrow).pointerEvents, side).not.toBe('none');
        expect(getComputedStyle(end).alignItems, side).toBe(
          side === 'after' ? 'flex-end' : 'flex-start',
        );
        if (side === 'after') scrollTo(CELL * CHOICES.length + 2 * space.x1 - ROOM);
      }
    });

    it('has none where every level fits', () => {
      draw({ beside: false, level: null });
      layOut(50);
      expect(fades()).toEqual([]);
      // Nor where only the room beside a word is out of sight: a fade would cover the word itself.
      layOut(50, 50 * CHOICES.length + 2 * space.x1 - space.x2);
      expect(fades()).toEqual([]);
      layOut(50, 50 * CHOICES.length + 2 * space.x1 - space.x2 - 1);
      expect(fades()).toEqual(['after']);
      // Larger text, or a narrower map, brings it.
      layOut(CELL);
      expect(fades()).toEqual(['after']);
      layOut(CELL, 600);
      expect(fades()).toEqual([]);
    });

    it('brings the chosen level into view, clear of the fade', () => {
      const props = { levels: LEVEL_ORDER, beside: false, onLevelChange: () => undefined };
      const view = renderWithProviders(<LevelControl {...props} level={null} />);
      const moved = vi.fn();
      Object.defineProperty(scroller(), 'scroll', { configurable: true, value: moved });
      layOut(CELL);
      expect(moved).not.toHaveBeenCalled();
      view.rerender(<LevelControl {...props} level="county" />);
      expect(moved.mock.lastCall?.[0]).toMatchObject({ left: 4 * CELL + size.target - ROOM });
      // The last one: the row is scrolled to its end, and not past it.
      view.rerender(<LevelControl {...props} level="special" />);
      expect(moved.mock.lastCall?.[0]).toMatchObject({
        left: CELL * CHOICES.length + 2 * space.x1 - ROOM,
      });
    });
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
