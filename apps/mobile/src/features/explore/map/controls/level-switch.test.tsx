import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { space } from '@/ui/tokens';

import type { MapLevel } from '../layers';
import { LevelSwitch } from './level-switch';

const LEVELS: readonly MapLevel[] = ['local', 'county', 'state', 'federal'];
// The words' widths, as a browser draws them in the `label` role.
const WORDS: Readonly<Record<MapLevel, number>> = { local: 34, county: 48, state: 36, federal: 50 };
// Each word with the least room at its sides, the gaps between the cells and the track's padding.
const LEAST = 34 + 48 + 36 + 50 + 4 * 2 * space.x1 + 3 * space.pip + 2 * (space.x1 - 1);

/**
 * Calls the layout handler react-native-web keeps on an element, as the first layout does; jsdom lays
 * nothing out:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function layOut(element: Element, width: number): void {
  const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
  if (typeof handler !== 'function') throw new Error('the element listens for no layout');
  act(() => {
    Reflect.apply(handler as () => void, element, [
      { nativeEvent: { layout: { x: 0, y: 0, width, height: space.x3 } } },
    ]);
  });
}

/** The element that holds a cell's words at rest: the first one under the cell that hears its layout. */
function wordsOf(level: MapLevel): Element {
  const cell = screen.getByTestId(`explore.level-${level}`);
  const words = [...cell.querySelectorAll('*')].find(
    (element) => typeof Reflect.get(element, '__reactLayoutHandler') === 'function',
  );
  if (words === undefined) throw new Error(`the ${level} cell measures no words`);
  return words;
}

/** Draws the switch, measures its four words and gives it `room` points. */
function draw(room: number): void {
  renderWithProviders(<LevelSwitch level="local" onLevelChange={() => undefined} />);
  for (const level of LEVELS) layOut(wordsOf(level), WORDS[level]);
  layOut(screen.getByTestId('explore.level'), room);
}

/** The slot around a cell: the cell's parent. */
function slotOf(level: MapLevel): HTMLElement {
  const slot = screen.getByTestId(`explore.level-${level}`).parentElement;
  if (slot === null) throw new Error('a cell with no slot');
  return slot;
}

describe('LevelSwitch on a narrow map', () => {
  it('never lets a cell grow narrower than its word and the least room at its sides', () => {
    draw(LEAST + 40);
    for (const level of LEVELS) {
      expect(slotOf(level).style.minWidth).toBe(`${String(WORDS[level] + 2 * space.x1)}px`);
    }
    expect(screen.queryByTestId('explore.level-scroller')).toBeNull();
  });

  it('keeps the four words whole and scrolls sideways where the map is narrower than them', () => {
    // The map pane beside the open filter panel: 196 points less the insets.
    draw(172);
    const scroller = screen.getByTestId('explore.level-scroller');
    const track = slotOf('local').parentElement;
    expect(track?.style.minWidth).toBe(`${String(LEAST)}px`);
    expect(track?.style.maxWidth).toBe(`${String(LEAST)}px`);
    expect(scroller.contains(screen.getByTestId('explore.level-federal'))).toBe(true);
  });

  it('gives the scroller up again when the map widens', () => {
    draw(172);
    expect(screen.getByTestId('explore.level-scroller')).toBeTruthy();
    layOut(screen.getByTestId('explore.level'), LEAST);
    expect(screen.queryByTestId('explore.level-scroller')).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(4);
  });
});
