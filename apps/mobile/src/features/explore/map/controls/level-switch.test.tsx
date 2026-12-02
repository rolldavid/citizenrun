import { act, fireEvent, screen } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { radius, rule, size, space } from '@/ui/tokens';

import type { MapLevel } from '../layers';
import { LevelSwitch } from './level-switch';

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

const LEVELS: readonly MapLevel[] = ['local', 'county', 'state', 'federal'];
// The words' widths, as a browser draws them in the `label` role.
const WORDS: Readonly<Record<MapLevel, number>> = { local: 34, county: 48, state: 36, federal: 50 };
// Each word with the least room at its sides, the gaps between the cells and the track's padding.
const LEAST = 34 + 48 + 36 + 50 + 4 * 2 * space.x1 + 3 * space.pip + 2 * (space.x1 - 1);
// The map pane beside the open filter panel: 196 points less the insets.
const NARROW = 172;
// The track's padding, and what of a focused cell's ring reaches past it: the room the scroller
// gives at each end of the track.
const TRACK_INSET = space.x1 - rule.hairline;
const RING_PAST_TRACK = rule.focus + rule.focusGap - TRACK_INSET;
// How far the track scrolls in the narrow pane: what it and its room are wider than the pane.
const REACH = LEAST + 2 * RING_PAST_TRACK - NARROW;

/**
 * Calls the layout handler react-native-web keeps on an element, as the first layout does; jsdom lays
 * nothing out:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function layOut(element: Element, width: number, x = 0): void {
  const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
  if (typeof handler !== 'function') throw new Error('the element listens for no layout');
  act(() => {
    Reflect.apply(handler as () => void, element, [
      { nativeEvent: { layout: { x, y: 0, width, height: space.x3 } } },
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
function draw(
  room: number,
  level: MapLevel = 'local',
  options: { reducedMotion?: boolean } = {},
): RenderResult {
  const drawn = renderWithProviders(
    <LevelSwitch level={level} onLevelChange={() => undefined} />,
    options,
  );
  for (const each of LEVELS) layOut(wordsOf(each), WORDS[each]);
  layOut(screen.getByTestId('explore.level'), room);
  return drawn;
}

/** The slot around a cell: the cell's parent. */
function slotOf(level: MapLevel): HTMLElement {
  const slot = screen.getByTestId(`explore.level-${level}`).parentElement;
  if (slot === null) throw new Error('a cell with no slot');
  return slot;
}

/** The track: what holds the four slots. */
function trackOf(): HTMLElement {
  const track = slotOf('local').parentElement;
  if (track === null) throw new Error('a slot with no track');
  return track;
}

/** The element itself, where it is one the page styles. */
function styled(element: Element | null | undefined): HTMLElement {
  if (!(element instanceof HTMLElement)) throw new Error('no such element');
  return element;
}

/** Lays the four cells out along the track at their least widths, as the narrow pane does. */
function placeCells(): void {
  let x = TRACK_INSET;
  for (const level of LEVELS) {
    const width = WORDS[level] + 2 * space.x1;
    layOut(slotOf(level), width, x);
    x += width + space.pip;
  }
}

/** The scrolls the switch asks of the page from here on. */
function watchScrolls(): ReturnType<typeof vi.fn> {
  const scroll = vi.fn();
  Object.defineProperty(screen.getByTestId('explore.level-scroller'), 'scroll', {
    configurable: true,
    value: scroll,
  });
  return scroll;
}

/** The page says the track is scrolled to `x`, and that the scroll has ended. */
function scrolledTo(x: number): void {
  const scroller = screen.getByTestId('explore.level-scroller');
  vi.useFakeTimers();
  try {
    act(() => {
      scroller.scrollLeft = x;
      fireEvent.scroll(scroller);
      vi.runAllTimers();
    });
  } finally {
    vi.useRealTimers();
  }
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
    draw(NARROW);
    const scroller = screen.getByTestId('explore.level-scroller');
    const track = slotOf('local').parentElement;
    expect(track?.style.minWidth).toBe(`${String(LEAST)}px`);
    expect(track?.style.maxWidth).toBe(`${String(LEAST)}px`);
    expect(scroller.contains(screen.getByTestId('explore.level-federal'))).toBe(true);
  });

  it('gives the scroller up again when the map widens', () => {
    draw(NARROW);
    expect(screen.getByTestId('explore.level-scroller')).toBeTruthy();
    layOut(screen.getByTestId('explore.level'), LEAST);
    expect(screen.queryByTestId('explore.level-scroller')).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(4);
  });

  it('stands on the map as one whole control where it scrolls: its corners, surface and shadow', () => {
    draw(LEAST + 40);
    const shadow = trackOf().style.boxShadow;
    const surface = trackOf().style.backgroundColor;
    expect(shadow).not.toBe('');
    expect(surface).not.toBe('');

    layOut(screen.getByTestId('explore.level'), NARROW);
    // What scrolls is cut by a window, and the window is what is drawn on the map.
    const scroller = screen.getByTestId('explore.level-scroller');
    const window = styled(screen.getByTestId('explore.level').firstElementChild);
    expect(window).not.toBe(scroller);
    expect(window.contains(scroller)).toBe(true);
    expect(window.style.borderRadius).toBe(`${String(radius.control)}px`);
    expect(window.style.boxShadow).toBe(shadow);
    expect(window.style.backgroundColor).toBe(surface);
    // The track inside it draws neither a second time.
    expect(trackOf().style.boxShadow).toBe('');
    expect(trackOf().style.backgroundColor).toBe('');
  });

  it('gives a focused cell its ring and the chosen cell its glow inside what scrolls', () => {
    draw(NARROW);
    const scroller = screen.getByTestId('explore.level-scroller');
    const scrolled = styled(scroller.firstElementChild);
    // The room is given inside and taken back outside, so the window is as tall as the track.
    expect(scrolled.style.paddingTop).toBe(`${String(RING_PAST_TRACK)}px`);
    expect(scroller.style.marginTop).toBe(`${String(-RING_PAST_TRACK)}px`);
    expect(scrolled.style.paddingBottom).toBe(`${String(space.x4)}px`);
    expect(scroller.style.marginBottom).toBe(`${String(-space.x4)}px`);
    // An end cell's ring is whole at the window's edge.
    expect(scrolled.style.paddingLeft).toBe(`${String(RING_PAST_TRACK)}px`);
    expect(scrolled.style.paddingRight).toBe(`${String(RING_PAST_TRACK)}px`);
  });

  it('shows with a cue where levels lie past the window, and a press of it scrolls to them', () => {
    draw(NARROW);
    const scroll = watchScrolls();
    // The window opens at the track's start: levels follow, and none comes before.
    expect(screen.queryByTestId('explore.level-before')).toBeNull();
    fireEvent.click(screen.getByTestId('explore.level-after'));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenLastCalledWith({ left: REACH, top: 0, behavior: 'smooth' });

    scrolledTo(REACH / 2);
    expect(screen.getByTestId('explore.level-before')).toBeTruthy();
    expect(screen.getByTestId('explore.level-after')).toBeTruthy();

    scrolledTo(REACH);
    expect(screen.queryByTestId('explore.level-after')).toBeNull();
    fireEvent.click(screen.getByTestId('explore.level-before'));
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenLastCalledWith({ left: 0, top: 0, behavior: 'smooth' });
  });

  it('keeps a cue to the pointer: no Tab stop, nothing a screen reader reads, four radios', () => {
    draw(NARROW);
    const after = screen.getByTestId('explore.level-after');
    const cap = styled(after.closest('[aria-hidden="true"]'));
    expect(after.getAttribute('tabindex')).toBe('-1');
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.queryByRole('button')).toBeNull();
    // The cue stands at the window's end on the window's own surface, as tall as a cell.
    expect(cap.style.backgroundColor).toBe(styled(cap.parentElement).style.backgroundColor);
    expect(cap.style.right).toBe('0px');
    expect(styled(after.firstElementChild).style.minHeight).toBe(`${String(size.segmented)}px`);
  });

  it('opens on the chosen level with no scroll to watch', () => {
    draw(NARROW, 'federal');
    const scroll = watchScrolls();
    placeCells();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenLastCalledWith({ left: REACH, top: 0, behavior: 'auto' });
  });

  it('brings a level chosen later wholly into view, a cue clear of it', () => {
    const { rerender } = draw(NARROW);
    const scroll = watchScrolls();
    placeCells();
    // Local and County are whole at the track's start: nothing scrolls.
    rerender(<LevelSwitch level="county" onLevelChange={() => undefined} />);
    expect(scroll).not.toHaveBeenCalled();
    // State is cut by the cue there, and whole at the track's end.
    rerender(<LevelSwitch level="state" onLevelChange={() => undefined} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenLastCalledWith({ left: REACH, top: 0, behavior: 'smooth' });
    scrolledTo(REACH);
    rerender(<LevelSwitch level="federal" onLevelChange={() => undefined} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    // County lies under the cue at the end, and is whole at the start again.
    rerender(<LevelSwitch level="county" onLevelChange={() => undefined} />);
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenLastCalledWith({ left: 0, top: 0, behavior: 'smooth' });
  });

  it('brings a level into view at once under reduced motion', () => {
    const { rerender } = draw(NARROW, 'local', { reducedMotion: true });
    const scroll = watchScrolls();
    placeCells();
    rerender(<LevelSwitch level="federal" onLevelChange={() => undefined} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenLastCalledWith({ left: REACH, top: 0, behavior: 'auto' });
    fireEvent.click(screen.getByTestId('explore.level-after'));
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenLastCalledWith({ left: REACH, top: 0, behavior: 'auto' });
  });
});
