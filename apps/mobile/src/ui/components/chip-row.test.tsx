import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, isValidElement, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { ChipRow } from './chip-row';
import type { ChipRowProps } from './chip-row';
import { GROUND, PREVIEW, STATES } from './chip-row.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A chip loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a chip loads no asset');
  },
}));

// The props each View and each ScrollView receives: the layout callbacks the page never runs here.
const drawn = vi.hoisted(() => {
  const state: { views: Record<string, unknown>[]; scrollers: Record<string, unknown>[] } = {
    views: [],
    scrollers: [],
  };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      drawn.views.push({ ...props });
      return createElement(actual.View, props);
    },
    ScrollView: (props: ReactNative.ScrollViewProps): ReactElement => {
      drawn.scrollers.push({ ...props });
      return createElement(actual.ScrollView, props);
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = ['myIssues', 'issueSelected', 'noneSelected', 'selectedInMore'] as const;

const ALL: Readonly<Record<StateName, ChipRowProps>> = STATES;
const CHIPS = STATES.myIssues.chips;
const IDS = CHIPS.map((chip) => chip.id);
const LABELS = CHIPS.map((chip) => chip.label);

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PROBE = 'probe.topics';
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;
/** The width every chip, and the More chip, is given where a test lays the row out. */
const CHIP_WIDTH = 120;
/** The gutter of a phone 380 points wide or more. */
const GUTTER = 24;
/** Where the chip at `index` starts in a row a test lays out, and how far the row is scrolled to show it at its far edge. */
const startOf = (index: number): number => GUTTER + index * (CHIP_WIDTH + 8);
const scrolledTo = (index: number, room: number): number =>
  startOf(index) + CHIP_WIDTH + GUTTER - room;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** The raised box of the chip a target belongs to: the part that carries the chip's shadow. */
function raisedOf(target: HTMLElement): HTMLElement {
  let node = target.parentElement;
  while (node !== null && node.style.boxShadow === '') {
    node = node.parentElement;
  }
  if (node === null) {
    throw new Error('the chip is not raised');
  }
  return node;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one state of the fixtures in a window. */
function drawState(
  state: StateName,
  viewport: readonly [number, number],
  options: RenderWithProvidersOptions = {},
): void {
  cleanup();
  drawn.views = [];
  drawn.scrollers = [];
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(<ChipRow {...ALL[state]} />, options);
}

/** The row held as a screen holds it, so a choice is drawn. */
function Held({
  start,
  coveredEnd,
  onSelect,
}: {
  start: string | null;
  coveredEnd: number;
  onSelect: (id: string) => void;
}): JSX.Element {
  const [selectedId, setSelectedId] = useState(start);
  return (
    <ChipRow
      chips={CHIPS}
      selectedId={selectedId}
      moreLabel="More"
      label="Topics"
      coveredEnd={coveredEnd}
      testID={PROBE}
      onSelect={(id) => {
        onSelect(id);
        setSelectedId(id);
      }}
    />
  );
}

/** Renders the held row under the probe id in a window. */
function drawHeld(
  start: string | null,
  viewport: readonly [number, number],
  onSelect: (id: string) => void = () => undefined,
  options: RenderWithProvidersOptions = {},
  coveredEnd = 0,
): void {
  cleanup();
  drawn.views = [];
  drawn.scrollers = [];
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(<Held start={start} coveredEnd={coveredEnd} onSelect={onSelect} />, options);
}

type Layout = { nativeEvent: { layout: { x: number; y: number; width: number; height: number } } };

function layout(x: number, width: number): Layout {
  return { nativeEvent: { layout: { x, y: 0, width, height: 44 } } };
}

/** The layout callback of the View that holds the element drawn under `testID`. */
function holderOf(testID: string): (event: Layout) => void {
  const holder = drawn.views.findLast((props) => {
    const inside = props['children'];
    return (
      typeof props['onLayout'] === 'function' &&
      isValidElement<{ testID?: string }>(inside) &&
      inside.props.testID === testID
    );
  });
  const onLayout = holder?.['onLayout'];
  if (typeof onLayout !== 'function') {
    throw new Error(`nothing is laid out under ${testID}`);
  }
  return onLayout as (event: Layout) => void;
}

/** True of the one View that is styled as the row that fits: at least a chip high, and no more than that. */
function isFittingRow(props: Record<string, unknown>): boolean {
  const style = props['style'];
  return (
    typeof props['onLayout'] === 'function' &&
    typeof style === 'object' &&
    style !== null &&
    Object.keys(style).join() === 'minHeight'
  );
}

/**
 * Lays the fitting row out as the page would: the row is `room` wide, and every chip, with the
 * More chip, measures `CHIP_WIDTH`.
 */
function fit(testID: string, room: number): void {
  const onLayout = drawn.views.findLast(isFittingRow)?.['onLayout'];
  if (typeof onLayout !== 'function') {
    throw new Error('the row that fits is not drawn');
  }
  act(() => {
    onLayout(layout(0, room));
    for (const id of [...IDS, 'more']) {
      holderOf(`${testID}-measure-${id}`)(layout(0, CHIP_WIDTH));
    }
  });
}

/** The node the page scrolls: the scroller holds what it scrolls in one box, and the row in that. */
function scrollerOf(group: HTMLElement): HTMLElement {
  const scroller = group.parentElement?.parentElement;
  if (drawn.scrollers.length === 0 || !scroller) {
    throw new Error('the row does not scroll');
  }
  return scroller;
}

/**
 * Lays the scrolling row out as the page would: a window `room` wide, and the chips one after the
 * other from the gutter, each `CHIP_WIDTH` wide and 8 points from the last. Gives back the scrolls
 * the row then asks of the page.
 */
function layOutScroller(testID: string, room: number): ReturnType<typeof vi.fn> {
  const scroller = scrollerOf(screen.getByTestId(testID));
  const scroll = vi.fn();
  Object.defineProperty(scroller, 'scroll', { configurable: true, value: scroll });
  const onLayout = drawn.scrollers.at(-1)?.['onLayout'];
  if (typeof onLayout !== 'function') {
    throw new Error('the row does not scroll');
  }
  act(() => {
    for (const [index, id] of IDS.entries()) {
      holderOf(`${testID}-${id}`)(layout(startOf(index), CHIP_WIDTH));
    }
    onLayout(layout(0, room));
  });
  return scroll;
}

function chip(id: string, testID: string = PROBE): HTMLElement {
  return screen.getByTestId(`${testID}-${id}`);
}

/** Gives the chip focus, as Tab does. */
function focus(id: string): HTMLElement {
  const target = chip(id);
  act(() => {
    target.focus();
  });
  return target;
}

/** The ids of the radios under an element that are in the Tab order. */
function tabStops(under: HTMLElement): string[] {
  return within(under)
    .getAllByRole('radio')
    .filter((radio) => radio.getAttribute('tabindex') === '0')
    .map((radio) => radio.getAttribute('data-testid') ?? '');
}

/** Lets an overlay that was closed leave the page. */
function leave(): void {
  act(() => {
    vi.advanceTimersByTime(Math.max(motion.duration.sheet, motion.duration.fade) + 100);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ChipRow', () => {
  // One theme a case: 20 chips a state is a long case on a slow machine.
  it.each([
    ['renders every state', 'light', 1],
    ['renders every state in the dark at large text', 'dark', 1.3],
  ] as const)('%s', (_case, theme, scale) => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const name = `${state} ${theme} ${String(scale)}`;
      // On a phone: every chip, in its order, in one line.
      drawState(state, COMPACT, { theme, textScale: scale });
      const group = screen.getByRole('radiogroup');
      const radios = within(group).getAllByRole('radio');
      expect(
        radios.map((radio) => radio.getAttribute('aria-label')),
        name,
      ).toEqual(LABELS);
      expect(
        radios.map((radio) => radio.getAttribute('aria-checked') === 'true'),
        name,
      ).toEqual(IDS.map((id) => id === fixture.selectedId));
      const line = group.firstElementChild as HTMLElement;
      expect(line.style.flexDirection, name).toBe('row');
      expect(line.style.flexWrap, name).toBe('');
      expect(line.style.columnGap, name).toBe('8px');
      // The chosen chip is the brand fill with its glow; the plain chip leads, and each issue's
      // chip carries the issue's drawing.
      for (const [index, radio] of radios.entries()) {
        const on = radio.getAttribute('aria-checked') === 'true';
        const raised = raisedOf(radio);
        expect(raised.style.boxShadow, name).toBe(drawnShadow(theme, on ? 'brand' : 'raised'));
        expect(raised.querySelectorAll('svg'), name).toHaveLength(index === 0 ? 0 : 1);
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('renders every state on a wider screen', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const [theme, scale] of [
      ['light', 1.3],
      ['dark', 1],
    ] as const) {
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const name = `${state} ${theme} ${String(scale)}`;
        // The chips that fit, then the More chip, drawn chosen while it holds the choice.
        drawState(state, EXPANDED, { theme, textScale: scale });
        fit(fixture.testID, 700);
        const fitted = within(screen.getByRole('radiogroup')).getAllByRole('radio');
        expect(
          fitted.map((radio) => radio.getAttribute('aria-label')),
          name,
        ).toEqual(LABELS.slice(0, 4));
        expect(
          fitted.map((radio) => radio.getAttribute('aria-checked') === 'true'),
          name,
        ).toEqual(IDS.slice(0, 4).map((id) => id === fixture.selectedId));
        const held = IDS.indexOf(fixture.selectedId ?? '') >= 4;
        const more = screen.getByTestId(`${fixture.testID}-more`);
        expect(within(more).getByText('More').style.color, name).toBe(
          written(held ? color[theme].selectedText : color[theme].text),
        );
        expect(raisedOf(more).style.boxShadow, name).toBe(
          drawnShadow(theme, held ? 'brand' : 'raised'),
        );
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the four states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.chip-row-${kebab(state)}`);
      expect(ALL[state].chips, state).toHaveLength(20);
      expect(ALL[state].moreLabel, state).toBe('More');
    }
    // The plain chip, then the 19 issues, each under its own id.
    expect(CHIPS[0]).toEqual({ kind: 'plain', id: 'mine', label: 'My issues' });
    for (const each of CHIPS.slice(1)) {
      expect(each.kind, each.id).toBe('issue');
      expect('issueId' in each ? each.issueId : null, each.id).toBe(each.id);
    }
    expect(new Set(IDS).size).toBe(20);
    expect(STATES.myIssues.selectedId).toBe('mine');
    expect(STATES.issueSelected.selectedId).toBe('wages-workers');
    expect(STATES.noneSelected.selectedId).toBeNull();
    expect(STATES.selectedInMore.selectedId).toBe('foreign-wars');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      drawState(state, COMPACT);
      const group = screen.getByRole('radiogroup', { name: 'Topics' });
      for (const label of LABELS) {
        expect(within(group).getByRole('radio', { name: label }), state).toBeDefined();
      }
      drawState(state, EXPANDED);
      fit(ALL[state].testID, 700);
      expect(screen.getByRole('radiogroup', { name: 'Topics' }), state).toBeDefined();
      expect(screen.getByRole('button', { name: 'More' }), state).toBeDefined();
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const { testID } = ALL[state];
      expect(testID, state).toMatch(TEST_ID);
      drawState(state, COMPACT);
      expect(screen.getByRole('radiogroup').getAttribute('data-testid'), state).toBe(testID);
      expect(
        screen.getAllByRole('radio').map((radio) => radio.getAttribute('data-testid')),
        state,
      ).toEqual(IDS.map((id) => `${testID}-${id}`));
      drawState(state, EXPANDED);
      fit(testID, 700);
      expect(screen.getByRole('radiogroup').getAttribute('data-testid'), state).toBe(testID);
      expect(screen.getByRole('button').getAttribute('data-testid'), state).toBe(`${testID}-more`);
      // Everything a person can press carries an id of its own.
      const ids = [...document.querySelectorAll('[role="radio"], [role="button"]')].map((target) =>
        target.getAttribute('data-testid'),
      );
      expect(new Set(ids).size, state).toBe(ids.length);
      for (const id of ids) {
        expect(id ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const reducedMotion of [false, true]) {
      drawHeld('mine', COMPACT, undefined, { reducedMotion });
      const scroll = layOutScroller(PROBE, 390);
      // The chosen chip is in view as the row opens: nothing scrolls.
      expect(scroll, String(reducedMotion)).not.toHaveBeenCalled();
      // A chip chosen past the edge is brought wholly into view, a gutter clear of the edge: by the
      // page's own scroll, and at once under reduced motion.
      fireEvent.click(chip('wages-workers'));
      expect(scroll, String(reducedMotion)).toHaveBeenCalledTimes(1);
      expect(scroll, String(reducedMotion)).toHaveBeenLastCalledWith({
        left: scrolledTo(7, 390),
        top: 0,
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
      // Nothing in the row moves by a transform.
      const group = screen.getByRole('radiogroup');
      for (const part of group.querySelectorAll<HTMLElement>('*')) {
        expect(part.style.transform, String(reducedMotion)).toBe('');
        expect(part.style.transition, String(reducedMotion)).toBe('');
      }
    }
  });

  it('a chosen chip is brought clear of what stands over the end of a phone row', () => {
    drawHeld('mine', COMPACT, undefined, { reducedMotion: true }, 100);
    const scroll = layOutScroller(PROBE, 390);
    fireEvent.click(chip('wages-workers'));
    expect(scroll).toHaveBeenLastCalledWith({
      left: scrolledTo(7, 390) + 100,
      top: 0,
      behavior: 'auto',
    });
  });

  it('a radiogroup of radios', () => {
    drawState('myIssues', COMPACT);
    const group = screen.getByRole('radiogroup', { name: 'Topics' });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(20);
    // The group owns its radios and nothing else that has a role.
    expect(group.querySelectorAll('[role]')).toHaveLength(20);
    expect(screen.getByTestId('gallery.chip-row-my-issues-mine')).toBe(radios[0]);
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('gallery.chip-row-my-issues-wages-workers')).toBe(radios[7]);
    expect(radios.filter((radio) => radio.getAttribute('aria-checked') === 'true')).toHaveLength(1);
    // With nothing chosen, no radio is checked.
    drawState('noneSelected', COMPACT);
    expect(
      screen.getAllByRole('radio').filter((radio) => radio.getAttribute('aria-checked') === 'true'),
    ).toHaveLength(0);
  });

  it('one Tab stop', () => {
    drawState('myIssues', COMPACT);
    expect(tabStops(screen.getByRole('radiogroup'))).toEqual(['gallery.chip-row-my-issues-mine']);
    drawState('issueSelected', COMPACT);
    expect(tabStops(screen.getByRole('radiogroup'))).toEqual([
      'gallery.chip-row-issue-selected-wages-workers',
    ]);
    // With nothing chosen the first chip is the stop.
    drawState('noneSelected', COMPACT);
    const group = screen.getByRole('radiogroup');
    expect(tabStops(group)).toEqual(['gallery.chip-row-none-selected-mine']);
    expect(group.hasAttribute('tabindex')).toBe(false);
    // Where the More chip holds the choice, the row's stop is its first chip and More is its own.
    drawState('selectedInMore', EXPANDED);
    fit(STATES.selectedInMore.testID, 700);
    expect(tabStops(screen.getByRole('radiogroup'))).toEqual([
      'gallery.chip-row-selected-in-more-mine',
    ]);
    expect(screen.getByRole('button', { name: 'More' }).getAttribute('tabindex')).toBe('0');
  });

  it('arrow keys move the choice', () => {
    const onSelect = vi.fn();
    drawHeld('mine', COMPACT, onSelect);
    // Left on the first chip does nothing.
    expect(fireEvent.keyDown(focus('mine'), { key: 'ArrowLeft' })).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
    // Right chooses the next chip and takes the focus there.
    expect(fireEvent.keyDown(focus('mine'), { key: 'ArrowRight' })).toBe(false);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenLastCalledWith('rent-housing');
    expect(document.activeElement).toBe(chip('rent-housing'));
    expect(chip('rent-housing').getAttribute('aria-checked')).toBe('true');
    expect(tabStops(screen.getByRole('radiogroup'))).toEqual([`${PROBE}-rent-housing`]);
    // Left goes back.
    fireEvent.keyDown(focus('rent-housing'), { key: 'ArrowLeft' });
    expect(onSelect).toHaveBeenLastCalledWith('mine');
    expect(document.activeElement).toBe(chip('mine'));
    // The last chip is an end as well, and Up and Down are the page's.
    drawHeld('foreign-wars', COMPACT, onSelect);
    fireEvent.keyDown(focus('foreign-wars'), { key: 'ArrowRight' });
    expect(fireEvent.keyDown(focus('foreign-wars'), { key: 'ArrowDown' })).toBe(true);
    expect(onSelect).toHaveBeenCalledTimes(2);
    // In the row that fits, the keys stop at its last chip: More is not one of the radios.
    drawHeld('data-centers-ai', EXPANDED, onSelect);
    fit(PROBE, 700);
    fireEvent.keyDown(focus('data-centers-ai'), { key: 'ArrowRight' });
    expect(onSelect).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(focus('data-centers-ai'), { key: 'ArrowLeft' });
    expect(onSelect).toHaveBeenLastCalledWith('utility-bills');
  });

  it('compact scrolls and draws every chip', () => {
    drawState('myIssues', COMPACT);
    const group = screen.getByRole('radiogroup');
    // One line in a sideways scroller that shows no bar, starting and ending a gutter in.
    expect(drawn.scrollers.length).toBeGreaterThan(0);
    expect(scrollerOf(group).contains(group)).toBe(true);
    expect(drawn.scrollers.at(-1)?.['horizontal']).toBe(true);
    expect(drawn.scrollers.at(-1)?.['showsHorizontalScrollIndicator']).toBe(false);
    const line = group.firstElementChild as HTMLElement;
    expect(line.style.paddingLeft).toBe('24px');
    expect(line.style.paddingRight).toBe('24px');
    // Under 380 points the gutter is the narrow one.
    drawState('myIssues', [360, 740]);
    const narrow = screen.getByRole('radiogroup').firstElementChild as HTMLElement;
    expect(narrow.style.paddingLeft).toBe('16px');
    expect(narrow.style.paddingRight).toBe('16px');
    expect(within(group).getAllByRole('radio')).toHaveLength(20);
    // No More chip, and nothing drawn to be measured.
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('gallery.chip-row-my-issues-more')).toBeNull();
    expect(screen.queryByTestId('gallery.chip-row-my-issues-measure-mine')).toBeNull();
    // A press chooses.
    const onSelect = vi.fn();
    drawHeld('mine', COMPACT, onSelect);
    fireEvent.click(chip('schools'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenLastCalledWith('schools');
  });

  it('a phone opens the row on the chosen chip and scrolls back to one chosen before the edge', () => {
    drawHeld('foreign-wars', COMPACT);
    const scroll = layOutScroller(PROBE, 390);
    // The row opens on the chosen chip with nothing to watch.
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenLastCalledWith({
      left: scrolledTo(19, 390),
      top: 0,
      behavior: 'auto',
    });
    // The page says where the row now is; a chip chosen before that edge is scrolled back to.
    const onScroll = drawn.scrollers.at(-1)?.['onScroll'];
    if (typeof onScroll !== 'function') {
      throw new Error('the row does not say where it is scrolled');
    }
    act(() => {
      onScroll({ nativeEvent: { contentOffset: { x: scrolledTo(19, 390), y: 0 } } });
    });
    fireEvent.keyDown(focus('foreign-wars'), { key: 'ArrowLeft' });
    expect(scroll).toHaveBeenCalledTimes(1);
    act(() => {
      fireEvent.click(chip('mine'));
    });
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenLastCalledWith({ left: 0, top: 0, behavior: 'smooth' });
  });

  it('a row that scrolls on a wider screen says at each end that it goes on', () => {
    drawn.scrollers = [];
    drawn.views = [];
    setViewport(EXPANDED[0], EXPANDED[1]);
    renderWithProviders(<ChipRow {...STATES.myIssues} overflow="scroll" testID={PROBE} />);
    const group = screen.getByRole('radiogroup');
    expect(within(group).getAllByRole('radio')).toHaveLength(IDS.length);
    expect(tabStops(group)).toHaveLength(1);
    expect(drawn.scrollers.at(-1)?.['showsHorizontalScrollIndicator']).toBe(false);
    // Nothing is said of the ends before the row was laid out.
    expect(screen.queryByTestId(`${PROBE}-next`)).toBeNull();

    const scroll = layOutScroller(PROBE, 400);
    const call = (name: string, ...args: unknown[]): void => {
      const handler = drawn.scrollers.at(-1)?.[name];
      if (typeof handler !== 'function') throw new Error(`the row takes no ${name}`);
      act(() => {
        Reflect.apply(handler, undefined, args);
      });
    };
    const at = (x: number): void => {
      call('onScroll', { nativeEvent: { contentOffset: { x, y: 0 } } });
    };
    call('onContentSizeChange', 1000, 44);
    expect(screen.queryByTestId(`${PROBE}-back`)).toBeNull();
    const next = screen.getByTestId(`${PROBE}-next`);
    // The arrow is a pointer's: no Tab stop, and no reader comes to it.
    expect(next.tabIndex).toBe(-1);
    expect(next.closest('[aria-hidden="true"]')).toBeTruthy();
    scroll.mockClear();
    fireEvent.click(next);
    expect(scroll).toHaveBeenLastCalledWith({ left: 300, top: 0, behavior: 'smooth' });
    at(300);
    expect(screen.getByTestId(`${PROBE}-back`)).toBeTruthy();
    expect(screen.getByTestId(`${PROBE}-next`)).toBeTruthy();
    at(600);
    expect(screen.queryByTestId(`${PROBE}-next`)).toBeNull();
    fireEvent.click(screen.getByTestId(`${PROBE}-back`));
    expect(scroll).toHaveBeenLastCalledWith({ left: 300, top: 0, behavior: 'smooth' });
    // A row with room for every chip says nothing at either end.
    at(0);
    call('onContentSizeChange', 380, 44);
    expect(screen.queryByTestId(`${PROBE}-next`)).toBeNull();
    expect(screen.queryByTestId(`${PROBE}-back`)).toBeNull();
  });

  it('wide never cuts a chip', () => {
    drawState('myIssues', EXPANDED);
    // Until every chip is measured nothing a person can reach is drawn: never a cut chip.
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    const measured = screen.getByTestId('gallery.chip-row-my-issues-measure-mine');
    const unseen = measured.closest<HTMLElement>('[aria-hidden="true"]');
    expect(unseen?.style.position).toBe('absolute');
    expect(unseen?.style.opacity).toBe('0');
    // The row that is measured takes no press and is kept from a screen reader.
    expect(
      drawn.views.some(
        (props) =>
          props['aria-hidden'] === true &&
          props['pointerEvents'] === 'none' &&
          props['importantForAccessibility'] === 'no-hide-descendants',
      ),
    ).toBe(true);
    fit('gallery.chip-row-my-issues', 700);
    // Four chips of 120 with their gaps, and the More chip after them: 632 of the 700 points.
    const group = screen.getByRole('radiogroup');
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((radio) => radio.getAttribute('aria-label'))).toEqual(LABELS.slice(0, 4));
    const more = screen.getByTestId('gallery.chip-row-my-issues-more');
    expect(more.getAttribute('role')).toBe('button');
    expect(more.getAttribute('aria-label')).toBe('More');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    // More is a button, outside the group, after it in the same line that neither wraps nor scrolls.
    expect(group.contains(more)).toBe(false);
    const line = group.parentElement as HTMLElement;
    expect(line.contains(more)).toBe(true);
    expect(group.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(line.style.flexDirection).toBe('row');
    expect(line.style.flexWrap).toBe('');
    expect(line.style.columnGap).toBe('8px');
    expect(drawn.scrollers).toHaveLength(0);
    // One more point of room changes nothing; the room of a fifth chip draws it.
    fit('gallery.chip-row-my-issues', 759);
    expect(within(screen.getByRole('radiogroup')).getAllByRole('radio')).toHaveLength(4);
    fit('gallery.chip-row-my-issues', 760);
    expect(within(screen.getByRole('radiogroup')).getAllByRole('radio')).toHaveLength(5);
    // A row with room for every chip has no More chip.
    fit('gallery.chip-row-my-issues', 20 * CHIP_WIDTH + 19 * 8);
    expect(within(screen.getByRole('radiogroup')).getAllByRole('radio')).toHaveLength(20);
    expect(screen.queryByRole('button')).toBeNull();
    // A row with room for More alone draws More alone, and no group that owns nothing.
    fit('gallery.chip-row-my-issues', 200);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByRole('button', { name: 'More' })).toBeDefined();
  });

  it('ends in the More chip at medium and expanded', () => {
    const name = STATES.myIssues.moreLabel;
    for (const viewport of [
      [820, 1180],
      [1440, 900],
    ] as const) {
      drawState('myIssues', viewport);
      fit('gallery.chip-row-my-issues', 700);
      const more = screen.getByRole('button', { name });
      const radios = within(screen.getByRole('radiogroup')).getAllByRole('radio');
      expect(radios, String(viewport[0])).toHaveLength(4);
      for (const radio of radios) {
        expect(
          radio.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING,
          String(viewport[0]),
        ).not.toBe(0);
      }
    }
    // A phone scrolls the row and has no More chip.
    drawState('myIssues', [390, 844]);
    expect(screen.getAllByRole('radio')).toHaveLength(CHIPS.length);
    expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('the chips it measures never widen what the row stands in', () => {
    for (const viewport of [
      [820, 1180],
      [1440, 900],
    ] as const) {
      drawState('myIssues', viewport);
      const unseen = screen
        .getByTestId('gallery.chip-row-my-issues-measure-mine')
        .closest<HTMLElement>('[aria-hidden="true"]');
      // The row of measured chips is as wide as all of them. The box it stands in is the row's
      // own size and cuts it there, so no page scrolls sideways to reach a chip nobody sees.
      const box = window.getComputedStyle(unseen?.parentElement ?? document.body);
      expect(box.position, String(viewport[0])).toBe('absolute');
      expect([box.top, box.right, box.bottom, box.left], String(viewport[0])).toEqual([
        '0px',
        '0px',
        '0px',
        '0px',
      ]);
      expect([box.overflowX, box.overflowY], String(viewport[0])).toEqual(['hidden', 'hidden']);
      expect(box.pointerEvents, String(viewport[0])).toBe('none');
    }
  });

  it('the More chip holds the selection', () => {
    const onSelect = vi.fn();
    drawHeld('foreign-wars', EXPANDED, onSelect);
    fit(PROBE, 700);
    const more = chip('more');
    // More is drawn chosen while it holds the choice, and says so by its fill, not by a state.
    expect(within(more).getByText('More').style.color).toBe(written(color.light.selectedText));
    expect(raisedOf(more).style.boxShadow).toBe(drawnShadow('light', 'brand'));
    expect(more.hasAttribute('aria-checked')).toBe(false);
    expect(screen.queryByTestId(`${PROBE}-popover`)).toBeNull();
    // A press opens the rest in a popover named as the chip is.
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const popover = screen.getByTestId(`${PROBE}-popover`);
    const group = within(popover).getByRole('radiogroup', { name: 'Topics' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((radio) => radio.getAttribute('aria-label'))).toEqual(LABELS.slice(4));
    expect(radios).toHaveLength(16);
    expect(tabStops(group)).toEqual([`${PROBE}-foreign-wars`]);
    expect(chip('foreign-wars').getAttribute('aria-checked')).toBe('true');
    // The chips wrap inside it.
    expect((group.firstElementChild as HTMLElement).style.flexWrap).toBe('wrap');
    // Choosing one tells the screen and closes the popover; More still holds the choice.
    fireEvent.click(chip('transit'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenLastCalledWith('transit');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    leave();
    expect(screen.queryByTestId(`${PROBE}-popover`)).toBeNull();
    expect(within(chip('more')).getByText('More').style.color).toBe(
      written(color.light.selectedText),
    );
    // A chip of the row chosen instead, More is drawn at rest.
    fireEvent.click(chip('rent-housing'));
    expect(onSelect).toHaveBeenLastCalledWith('rent-housing');
    expect(within(chip('more')).getByText('More').style.color).toBe(written(color.light.text));
    expect(raisedOf(chip('more')).style.boxShadow).toBe(drawnShadow('light', 'raised'));
  });

  it('a second press on More, or Escape, closes the popover and chooses nothing', () => {
    const onSelect = vi.fn();
    drawHeld('mine', EXPANDED, onSelect);
    fit(PROBE, 700);
    fireEvent.click(chip('more'));
    expect(screen.getByTestId(`${PROBE}-popover`)).toBeDefined();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(chip('more').getAttribute('aria-expanded')).toBe('false');
    leave();
    expect(screen.queryByTestId(`${PROBE}-popover`)).toBeNull();
    // The arrow keys in the popover choose and leave it open.
    fireEvent.click(chip('more'));
    fireEvent.keyDown(focus('climate'), { key: 'ArrowRight' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenLastCalledWith('corporate-subsidies');
    expect(chip('more').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId(`${PROBE}-popover`)).toBeDefined();
  });
});
