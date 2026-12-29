import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { createElement } from 'react';
import type { JSX, ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import type * as GestureHandler from 'react-native-gesture-handler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, radius, rule, size } from '@/ui/tokens';

import { MapSheet } from './map-sheet';
import type { MapSheetProps } from './map-sheet';
import { GROUND, PREVIEW, STATES } from './map-sheet.fixtures';
import { InteractionPreview } from './pressable';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A glyph loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a glyph loads no asset');
  },
}));

// The props each View receives: the layout callbacks the page never runs here, and the accessibility
// actions the page does not carry.
const drawn = vi.hoisted(() => {
  const state: { views: Record<string, unknown>[] } = { views: [] };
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
  };
});

// The sheet's pan, as the library is handed it.
const found = vi.hoisted(() => {
  const state: { pan: PanGesture | null } = { pan: null };
  return state;
});

vi.mock('react-native-gesture-handler', async (importOriginal) => {
  const actual = await importOriginal<typeof GestureHandler>();
  return {
    ...actual,
    usePanGesture: (config: Parameters<typeof actual.usePanGesture>[0]): PanGesture => {
      const pan = actual.usePanGesture(config);
      found.pan = pan;
      return pan;
    },
  };
});

type PanGesture = GestureHandler.PanGesture;
type PanGestureActiveEvent = GestureHandler.PanGestureActiveEvent;
type StateName = keyof typeof STATES;
type Office = MapSheetProps['offices'][number];

const STATE_NAMES = [
  'half',
  'peek',
  'full',
  'myIssues',
  'loading',
  'placeLoading',
  'empty',
  'more',
  'moreFailed',
  'zoomIn',
  'longTitles',
  'wonBy',
  'unopposed',
  'wonByUnofficial',
  'win',
  'payUpTo',
  'president',
  'levels',
  'byLevelFailed',
  'byLevelLoading',
  'byLevelPartFailed',
  'byLevel',
  'byLevelEmpty',
] as const;

/** The states whose rows carry a win line: a last result, or the clauses of what winning takes. */
const RESULT_STATE_NAMES = ['wonBy', 'unopposed', 'wonByUnofficial', 'win'] as const;

const ALL: Readonly<Record<StateName, MapSheetProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
/** The height of the box a test lays the sheet out in. */
const BOX = 600;
/** The measured height of the grabber zone with the header, and of the first row. */
const HANDLE = 72;
const FIRST = 88;
/** What the peek shows, and where each detent stands in the box. */
const PEEK = HANDLE + FIRST;
const TOPS = { full: 0, half: BOX / 2, peek: BOX - PEEK } as const;
/** Longer than a frame: a value set by a worklet is drawn by then. */
const ONE_FRAME_MS = 20;
/** Long enough for any spring here to land. */
const LANDED_MS = 2000;

/** One office of the `half` fixture. */
function officeAt(index: number): Office {
  const office = STATES.half.offices[index];
  if (office === undefined) {
    throw new Error(`the fixture has no office ${String(index)}`);
  }
  return office;
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function part(testID: string, name: string): HTMLElement {
  return screen.getByTestId(`${testID}-${name}`);
}

/** How far down the sheet is drawn; null when it has no transform. */
function topOf(testID: string): number | null {
  const moved = /translateY\(([-0-9.e]+)(?:px)?\)/.exec(part(testID, 'sheet').style.transform);
  return moved?.[1] === undefined ? null : Number(moved[1]);
}

/** The props of the last View drawn under a testID. */
function viewOf(testID: string): Record<string, unknown> {
  const view = drawn.views.findLast((props) => props.testID === testID);
  if (view === undefined) {
    throw new Error(`no view is drawn as ${testID}`);
  }
  return view;
}

/** Lays a view out at a height, as the page never does here. */
function layOut(testID: string, height: number): void {
  const { onLayout } = viewOf(testID);
  if (typeof onLayout !== 'function') {
    throw new Error(`${testID} does not read its layout`);
  }
  act(() => {
    onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: COMPACT[0], height } } });
  });
}

function run(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** What a worklet sends the JS thread arrives as a job of its own, after the code that asked. */
async function answer(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

/** Lets a settle land and its answer arrive. */
async function land(): Promise<void> {
  run(ONE_FRAME_MS);
  await answer();
  run(LANDED_MS);
  await answer();
  run(ONE_FRAME_MS);
  await answer();
}

/** Renders a sheet in a window, with nothing laid out yet. */
function draw(
  props: MapSheetProps,
  viewport: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): RenderResult {
  cleanup();
  drawn.views = [];
  found.pan = null;
  setViewport(viewport[0], viewport[1]);
  return renderWithProviders(<MapSheet {...props} />, options);
}

/** Gives the sheet form the layouts a phone would: its box, its grabber zone and header, its first row. */
function measure(testID: string, box: number = BOX): void {
  layOut(testID, box);
  layOut(`${testID}-handle`, HANDLE);
  layOut(`${testID}-first`, FIRST);
}

/** The sheet form, laid out and settled at its first detent. */
async function open(
  props: MapSheetProps,
  viewport: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): Promise<RenderResult> {
  const result = draw(props, viewport, options);
  measure(props.testID);
  await land();
  return result;
}

function pan(): PanGesture {
  if (found.pan === null) {
    throw new Error('no sheet is drawn');
  }
  return found.pan;
}

/** Where a test puts the finger down. */
const DOWN = { x: 195, y: 420 } as const;

/**
 * A pan event of a finger that has travelled (`translationX`, `translationY`) since the gesture
 * started, having gone (`slopX`, `slopY`) from where it went down to start it.
 */
function at(
  translationX: number,
  translationY: number,
  velocityY = 0,
  slop: readonly [number, number] = [0, 0],
): PanGestureActiveEvent {
  return {
    handlerTag: 1,
    numberOfPointers: 1,
    translationX,
    translationY,
    changeX: 0,
    changeY: 0,
    velocityX: 0,
    velocityY,
    x: DOWN.x + slop[0] + translationX,
    y: 40,
    absoluteX: DOWN.x + slop[0] + translationX,
    absoluteY: DOWN.y + slop[1] + translationY,
  } as PanGestureActiveEvent; // the fields the sheet reads, and the place of the finger
}

/**
 * The finger goes down and travels (`slopX`, `slopY`): the gesture starts there, and its travel is
 * counted from that point, as the library counts it on a phone and in a browser.
 */
function activate(slopX: number, slopY: number): void {
  act(() => {
    pan().config.onBegin?.(at(0, 0));
    pan().config.onActivate?.(at(0, 0, 0, [slopX, slopY]));
  });
}

function move(translationX: number, translationY: number): void {
  const update = pan().config.onUpdate;
  if (typeof update !== 'function') {
    throw new Error('the sheet has no update worklet');
  }
  act(() => {
    update(at(translationX, translationY));
    vi.advanceTimersByTime(ONE_FRAME_MS);
  });
}

async function release(
  translationX: number,
  translationY: number,
  velocityY = 0,
  canceled = false,
): Promise<void> {
  act(() => {
    pan().config.onDeactivate?.({ ...at(translationX, translationY, velocityY), canceled });
  });
  await land();
}

/** The office rows of a sheet, in order. */
function rows(testID: string): HTMLElement[] {
  return within(screen.getByTestId(testID)).queryAllByRole('link');
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  found.pan = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('MapSheet', () => {
  for (const theme of ['light', 'dark'] as const) {
    it(`renders every state as a sheet, ${theme}`, async () => {
      const errors = vi.spyOn(console, 'error');
      const warnings = vi.spyOn(console, 'warn');
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        const { testID } = props;
        await open(props, COMPACT, { theme, textScale: theme === 'dark' ? 1.3 : 1 });
        const root = screen.getByTestId(testID);
        // The box clips the sheet and lets every touch outside the sheet through to the map.
        expect(root.style.overflow, state).toMatch(/hidden/);
        expect(window.getComputedStyle(root).pointerEvents, state).toBe('none');
        const sheet = part(testID, 'sheet');
        expect(window.getComputedStyle(sheet).pointerEvents, state).toBe('auto');
        // C-Sheet's frame: the surface, two rounded top corners, the overlay shadow, a square foot.
        expect(sheet.style.backgroundColor, state).toBe(written(color[theme].surface));
        expect(sheet.style.borderTopLeftRadius, state).toBe(`${String(radius.card)}px`);
        expect(sheet.style.borderTopRightRadius, state).toBe(`${String(radius.card)}px`);
        expect(sheet.style.borderBottomLeftRadius, state).toBe('');
        expect(sheet.style.boxShadow, state).not.toBe('');
        expect(sheet.style.height, state).toBe(`${String(BOX)}px`);
        // It stands at its first detent.
        expect(topOf(testID), state).toBe(TOPS[props.initialDetent ?? 'half']);
        // The grabber: a round bar in the rule color.
        // The bar is the last box in the grabber: the press target's reach stands before it.
        const bar = [...part(testID, 'grabber').querySelectorAll('div')].at(-1);
        if (bar === undefined) {
          throw new Error('the grabber draws no bar');
        }
        expect(bar.style.width, state).toBe(`${String(size.sheetGrabber.width)}px`);
        expect(bar.style.height, state).toBe(`${String(size.sheetGrabber.height)}px`);
        expect(bar.style.backgroundColor, state).toBe(written(color[theme].rule));
        expect(bar.style.borderTopLeftRadius, state).toBe(`${String(radius.full)}px`);
        // What stands under the box is added after the last row, so every row can be scrolled to.
        const hidden = TOPS[props.initialDetent ?? 'half'];
        expect(part(testID, 'foot').style.height, state).toBe(`${String(hidden)}px`);
        // Who to confirm with is said of offices: not while none has come, nor where there is none.
        if (props.status !== 'ready') {
          expect(root.textContent, state).not.toContain(props.caution);
        } else {
          expect(root.textContent, state).toContain(props.caution);
        }
      }
      expect(errors).not.toHaveBeenCalled();
      expect(warnings).not.toHaveBeenCalled();
    });

    it(`renders every state as a panel, ${theme}`, () => {
      const errors = vi.spyOn(console, 'error');
      const warnings = vi.spyOn(console, 'warn');
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        draw(props, EXPANDED, { theme, textScale: theme === 'dark' ? 1.3 : 1 });
        const panel = screen.getByTestId(props.testID);
        // A card beside the map: the surface, the card's corners and its shadow.
        expect(panel.style.backgroundColor, state).toBe(written(color[theme].surface));
        expect(panel.style.borderTopLeftRadius, state).toBe(`${String(radius.card)}px`);
        expect(panel.style.borderBottomLeftRadius, state).toBe(`${String(radius.card)}px`);
        expect(panel.style.boxShadow, state).not.toBe('');
        // As high as what it holds, and never higher than its column.
        expect(panel.style.flexGrow, state).toBe('');
        expect(panel.style.flexShrink, state).toBe('1');
        if (props.status !== 'ready') {
          expect(panel.textContent, state).not.toContain(props.caution);
        } else {
          expect(panel.textContent, state).toContain(props.caution);
        }
      }
      expect(errors).not.toHaveBeenCalled();
      expect(warnings).not.toHaveBeenCalled();
    });
  }

  it('the fixtures hold their states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    // Every specimen stands on the well, which stands in for the map.
    expect(Object.keys(GROUND)).toEqual([...STATE_NAMES]);
    expect(new Set(Object.values(GROUND))).toEqual(new Set(['well']));
    expect(STATES.half.offices).toHaveLength(6);
    expect(STATES.longTitles.offices[0].title).toHaveLength(60);
    expect(STATES.longTitles.place.title).toHaveLength(70);
    // Only the result and win states have a row with a win line.
    for (const state of STATE_NAMES) {
      const withResult = (RESULT_STATE_NAMES as readonly string[]).includes(state);
      expect(
        ALL[state].offices.some((office) => office.win !== null),
        state,
      ).toBe(withResult);
    }
    expect(STATES.wonBy.offices.map((office) => office.win)).toEqual([
      'Won by 12.8 points (530 votes) in 2024.',
      'Won by 10.4 points (5,400 votes) in 2024.',
      null,
      null,
      null,
      null,
    ]);
    expect(STATES.unopposed.offices[0].win).toBe('The winner ran unopposed in 2024.');
    expect(STATES.unopposed.offices[3]).toMatchObject({
      win: 'The winner ran unopposed in 2022.',
      deadline: null,
    });
    expect(STATES.wonByUnofficial.offices[0].win).toBe(
      'Won by 12.8 points (530 votes) in 2024, unofficial.',
    );
    // Every place is invented: a place of the state ZZ, or the invented nation.
    for (const state of STATE_NAMES) {
      for (const office of ALL[state].offices) {
        expect(office.line, state).toMatch(/^Fixture (.+, ZZ|Nation, US) · /);
        expect(office.href, state).toMatch(/^\/office\/fixture-/);
      }
      // A row is keyed by its office: no sheet lists one twice.
      const ids = ALL[state].offices.map((office) => office.id);
      expect(new Set(ids).size, state).toBe(ids.length);
    }
    expect(STATES.payUpTo.offices[0]).toMatchObject({
      title: 'County Council, District 2',
      line: 'Fixture Wren County, ZZ · pays up to $12,000 a year',
      deadline: { flagLabel: null, text: 'Closes Fri, Nov 27' },
    });
    expect(STATES.president.offices[0]).toMatchObject({
      illustration: 'us-president',
      title: 'President',
      line: 'Fixture Nation, US · pays $400,000 a year',
      deadline: { flagLabel: null, text: 'Filing closes: date unavailable' },
    });
  });

  it('payUpTo and president states render the line', async () => {
    const CLOSING = { payUpTo: 'Closes Fri, Nov 27', president: 'Filing closes: date unavailable' };
    for (const state of ['payUpTo', 'president'] as const) {
      const props = STATES[state];
      const [first] = props.offices;
      await open(props, COMPACT);
      const sheet = screen.getByTestId(props.testID);
      const line = within(sheet).getByText(first.line);
      expect(line.textContent, state).toBe(first.line);
      // One line of words: "up to" is no tag and takes no color of its own.
      expect(line.children, state).toHaveLength(0);
      expect(line.style.color, state).toBe(written(color.light.textSecondary));
      expect(within(sheet).getByText(first.title), state).toBeTruthy();
      expect(within(sheet).getAllByText(CLOSING[state]).length, state).toBeGreaterThan(0);
      // The panel beside the map writes the same line.
      draw(props, EXPANDED, { theme: 'dark', textScale: 1.3 });
      const panel = screen.getByTestId(props.testID);
      expect(within(panel).getByText(first.line).style.color, state).toBe(
        written(color.dark.textSecondary),
      );
    }
    expect(STATES.payUpTo.offices[0].line).not.toContain('pays $12,000');
  });

  it('has a label and a role', async () => {
    const { testID } = STATES.myIssues;
    await open(STATES.myIssues);
    // The grabber is a button that says what it does.
    const grabber = part(testID, 'grabber');
    expect(grabber.getAttribute('role')).toBe('button');
    expect(grabber.getAttribute('aria-label')).toBe('Expand offices');
    expect(part(testID, 'close').getAttribute('aria-label')).toBe('Whole map');
    // A row is one link to its office, and its name is the text it prints.
    const [first] = rows(testID);
    if (first === undefined) {
      throw new Error('the sheet draws no row');
    }
    expect(first.getAttribute('href')).toBe('/office/fixture-city-council-ward-3');
    expect(first.hasAttribute('aria-label')).toBe(false);
    expect(first.textContent).toContain('City Council, Ward 3');
    expect(first.textContent).toContain('Fixture Alder, ZZ · pays $18,400 a year');
    expect(first.textContent).toContain('5 days to file');
    expect(first.textContent).toContain('Closes Fri, Nov 20');
    // The office tile and the chevron are decoration; the issue tile is named.
    expect(
      within(first)
        .getAllByRole('img')
        .map((img) => img.getAttribute('aria-label')),
    ).toEqual(['Wages']);
    // The place is a heading.
    const heading = within(part(testID, 'header')).getByRole('heading');
    expect(heading.getAttribute('aria-level')).toBe('2');
    // The sheet is no dialog: it traps nothing and dims nothing.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[aria-modal]')).toBeNull();

    // The panel's close button says so.
    draw(STATES.half, EXPANDED);
    const close = part(STATES.half.testID, 'close');
    expect(close.getAttribute('role')).toBe('button');
    expect(close.getAttribute('aria-label')).toBe('Whole map');

    // Loading is one busy bar a row, named.
    draw(STATES.loading, EXPANDED);
    const bars = within(screen.getByTestId(STATES.loading.testID)).getAllByRole('progressbar');
    expect(bars).toHaveLength(3);
    expect(bars.map((bar) => bar.getAttribute('aria-label'))).toEqual([
      'Loading',
      'Loading',
      'Loading',
    ]);
  });

  it('the scroll area shows the focus ring while the keyboard is on it', async () => {
    // Loading rows hold no control, so a browser makes the area that scrolls them a Tab stop.
    await open(STATES.loading);
    const area = part(STATES.loading.testID, 'list').firstElementChild;
    if (!(area instanceof HTMLElement)) throw new Error('the list has no scroll area');
    expect(area.style.outlineStyle).toBe('');
    act(() => {
      area.setAttribute('tabindex', '0');
      area.focus();
    });
    expect(area.style.outlineStyle).toBe('solid');
    expect(area.style.outlineWidth).toBe(`${String(rule.focus)}px`);
    expect(area.style.outlineColor).toBe(written(color.light.focusRing));
    // Inside the edge of the box that clips it.
    expect(area.style.outlineOffset).toBe(`${String(-(rule.focus + rule.focusGap))}px`);
    act(() => {
      area.blur();
    });
    expect(area.style.outlineStyle).toBe('');

    // The panel's list, under its header and rule and above its foot, is the same area.
    draw(STATES.loading, EXPANDED);
    const scroller = screen.getByTestId(STATES.loading.testID).children.item(2);
    if (!(scroller instanceof HTMLElement)) throw new Error('the panel has no scroll area');
    expect(within(scroller).getAllByRole('progressbar')).toHaveLength(3);
    expect(scroller.style.outlineStyle).toBe('');
    act(() => {
      scroller.setAttribute('tabindex', '0');
      scroller.focus();
    });
    expect(scroller.style.outlineStyle).toBe('solid');
  });

  it('has a testID', async () => {
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toMatch(TEST_ID);
    }
    const { testID } = STATES.half;
    await open(STATES.half);
    const ids = [...screen.getByTestId(testID).querySelectorAll('[data-testid]')].map((element) =>
      element.getAttribute('data-testid'),
    );
    expect(ids).toEqual([
      `${testID}-sheet`,
      `${testID}-content`,
      `${testID}-handle`,
      `${testID}-grabber`,
      `${testID}-header`,
      `${testID}-title`,
      `${testID}-close`,
      `${testID}-list`,
      `${testID}-first`,
      ...STATES.half.offices.map((office) => `${testID}-${office.id}`),
      `${testID}-foot`,
    ]);

    draw(STATES.half, EXPANDED);
    const panel = [...screen.getByTestId(testID).querySelectorAll('[data-testid]')].map((element) =>
      element.getAttribute('data-testid'),
    );
    expect(panel).toEqual([
      `${testID}-header`,
      `${testID}-title`,
      `${testID}-close`,
      ...STATES.half.offices.map((office) => `${testID}-${office.id}`),
    ]);
  });

  it('respects reduced motion', async () => {
    const { testID } = STATES.half;
    // With motion: the sheet starts under its box and rises on the spring.
    draw(STATES.half);
    measure(testID);
    expect(topOf(testID)).toBe(BOX);
    run(ONE_FRAME_MS * 3);
    const rising = topOf(testID) ?? Number.NaN;
    expect(rising).toBeLessThan(BOX);
    expect(rising).toBeGreaterThan(TOPS.half - BOX / 4);
    // Its content is whole while it rises: nothing inside animates while it moves.
    expect(part(testID, 'content').style.opacity).toBe('1');
    await land();
    expect(topOf(testID)).toBe(TOPS.half);

    // Reduced: the sheet is in place at once, and its content fades in over the short fade.
    draw(STATES.half, COMPACT, { reducedMotion: true });
    measure(testID);
    expect(part(testID, 'content').style.opacity).toBe('0');
    run(ONE_FRAME_MS);
    expect(topOf(testID)).toBe(TOPS.half);
    await answer();
    run(motion.duration.fade);
    expect(part(testID, 'content').style.opacity).toBe('1');
    // A drag let go lands at once too.
    await land();
    activate(0, -8);
    move(0, -120);
    expect(topOf(testID)).toBe(TOPS.half - 120);
    move(0, -260);
    act(() => {
      pan().config.onDeactivate?.({ ...at(0, -260), canceled: false });
    });
    run(ONE_FRAME_MS);
    expect(topOf(testID)).toBe(TOPS.full);
  });

  it('shows not known yet', async () => {
    const { testID } = STATES.half;
    await open(STATES.half);
    const water = part(testID, 'fixture-office-3');
    // An unknown pay and an unknown deadline are said, never left out and never guessed.
    expect(water.textContent).toContain('pay not known yet');
    expect(water.textContent).toContain('Filing closes: date unavailable');
    // A day count never stands without its date.
    for (const state of ['half', 'myIssues', 'longTitles'] as const) {
      await open(ALL[state]);
      for (const row of rows(ALL[state].testID)) {
        if (/\d+ days? to file/.test(row.textContent)) {
          expect(row.textContent, state).toMatch(/Closes \w{3}, \w{3} \d+/);
        }
      }
    }
    // A place that is not known yet is a skeleton, not an empty heading.
    await open(STATES.placeLoading);
    const header = part(STATES.placeLoading.testID, 'header');
    expect(within(header).queryByRole('heading')).toBeNull();
    expect(within(header).getAllByRole('progressbar')).toHaveLength(1);
  });

  it('rows', async () => {
    const { testID, offices, caution } = STATES.half;
    await open(STATES.half);
    const links = rows(testID);
    expect(links.map((link) => link.getAttribute('data-testid'))).toEqual(
      offices.map((office) => `${testID}-${office.id}`),
    );
    for (const [index, office] of offices.entries()) {
      const link = links[index];
      if (link === undefined) {
        throw new Error('a row is missing');
      }
      expect(link.getAttribute('href'), office.title).toBe(office.href);
      expect(within(link).getByText(office.title), office.title).toBeTruthy();
      expect(within(link).getByText(office.line), office.title).toBeTruthy();
      if (office.deadline === null) {
        // No closing line where no next election is known.
        expect(link.textContent, office.title).not.toMatch(/closes|closed|opens|not known yet/i);
      } else {
        expect(within(link).getByText(office.deadline.text), office.title).toBeTruthy();
      }
      // One tile and one chevron; no issue tile outside "My issues".
      expect(within(link).queryAllByRole('img'), office.title).toHaveLength(0);
      // No rule is drawn under a row.
      expect(link.style.borderBottomWidth, office.title).toBe('');
    }
    // The flag stands before the date it belongs to.
    const [first] = links;
    if (first === undefined) {
      throw new Error('the sheet draws no row');
    }
    const flag = within(first).getByText('5 days to file');
    const date = within(first).getByText('Closes Fri, Nov 20');
    expect(flag.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // Both the title and the pay line wrap.
    const line = within(first).getByText(officeAt(0).line);
    expect(window.getComputedStyle(line).whiteSpace).not.toBe('nowrap');
    expect(window.getComputedStyle(within(first).getByText(officeAt(0).title)).whiteSpace).not.toBe(
      'nowrap',
    );
    // The caution line closes the list.
    const last = links.at(-1);
    const closing = within(part(testID, 'list')).getByText(caution);
    if (last === undefined) {
      throw new Error('the sheet draws no row');
    }
    expect(last.compareDocumentPosition(closing) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it('the result line under the row line', async () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of RESULT_STATE_NAMES) {
        const props = ALL[state];
        await open(props, COMPACT, { theme, textScale: theme === 'dark' ? 1.3 : 1 });
        const links = rows(props.testID);
        for (const [index, office] of props.offices.entries()) {
          const link = links[index];
          if (link === undefined) {
            throw new Error('a row is missing');
          }
          const name = `${state} ${theme} ${office.title}`;
          if (office.win === null) {
            expect(link.textContent, name).not.toMatch(/Won by|unopposed|unofficial/);
            continue;
          }
          const line = within(link).getByText(office.line);
          const result = within(link).getByText(office.win);
          // Under the line, and before the closing date where the row has one.
          expect(
            line.compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING,
            name,
          ).not.toBe(0);
          expect(line.parentElement, name).toBe(result.parentElement);
          if (office.deadline === null) {
            expect(result.parentElement?.lastElementChild, name).toBe(result);
          } else {
            const date = within(link).getByText(office.deadline.text);
            expect(
              result.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING,
              name,
            ).not.toBe(0);
          }
          // A caption in the line's own color, weight and size: no tag and no color of its own.
          for (const property of [
            'fontFamily',
            'fontSize',
            'fontWeight',
            'lineHeight',
            'color',
            'opacity',
            'backgroundColor',
          ] as const) {
            expect(result.style[property], `${name} ${property}`).toBe(line.style[property]);
          }
          expect(result.style.color, name).toBe(written(color[theme].textSecondary));
          // The line is cut at one; the result wraps, so a figure is never cut with an ellipsis.
          expect(window.getComputedStyle(line).whiteSpace, name).not.toBe('nowrap');
          expect(window.getComputedStyle(result).whiteSpace, name).not.toBe('nowrap');
          expect(result.style.webkitLineClamp, name).toBe('');
          // The row is still one link, named by the text it prints.
          expect(link.hasAttribute('aria-label'), name).toBe(false);
        }
      }
    }
    // The panel draws the same line.
    draw(STATES.wonBy, EXPANDED);
    expect(
      within(part(STATES.wonBy.testID, 'fixture-office-1')).getByText(
        'Won by 10.4 points (5,400 votes) in 2024.',
      ),
    ).toBeTruthy();
  });

  it('win states', async () => {
    expect(STATES.win.offices.map((office) => office.win)).toEqual([
      'Won by 530 votes in 2024 · 38.2% turnout · About 640 votes to win · $25 fee',
      'Unopposed in 2024 · Dana Okafor raised $152,000 (winners: about $98,000)',
      null,
      null,
      null,
      null,
    ]);
    const { testID } = STATES.win;
    await open(STATES.win);
    for (const office of STATES.win.offices) {
      if (office.win === null) {
        continue;
      }
      const link = part(testID, office.id);
      const line = within(link).getByText(office.win);
      // Every clause is drawn whole, under the row line: the line wraps and is never cut.
      expect(window.getComputedStyle(line).whiteSpace, office.id).not.toBe('nowrap');
      expect(line.style.webkitLineClamp, office.id).toBe('');
      // The money clause is words of the line: no tag, no tint, no color of its own.
      expect(line.children, office.id).toHaveLength(0);
      expect(line.style.color, office.id).toBe(within(link).getByText(office.line).style.color);
    }
  });

  it('no result, no line', async () => {
    const { testID } = STATES.half;
    await open(STATES.half);
    const council = part(testID, 'fixture-office-2');
    expect(council.textContent).not.toMatch(/Won by|unopposed|unofficial/);
    const words = within(council).getByText(officeAt(0).line).parentElement;
    // The title, the line and the closing line, as before.
    expect(words?.children).toHaveLength(3);
    await open(STATES.wonBy);
    expect(
      within(part(STATES.wonBy.testID, 'fixture-office-2')).getByText(officeAt(0).line)
        .parentElement?.children,
    ).toHaveLength(4);
    for (const state of STATE_NAMES) {
      if ((RESULT_STATE_NAMES as readonly string[]).includes(state)) {
        continue;
      }
      draw(ALL[state], EXPANDED);
      expect(screen.getByTestId(ALL[state].testID).textContent, state).not.toMatch(
        /Won by|unopposed|unofficial/,
      );
    }
  });

  it('expands the list and returns to the map without requiring a drag', async () => {
    const { testID } = STATES.half;
    await open(STATES.half);
    fireEvent.click(part(testID, 'grabber'));
    await land();
    expect(topOf(testID)).toBe(0);
    expect(part(testID, 'grabber').getAttribute('aria-label')).toBe('Show map');
    expect(part(testID, 'grabber').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(part(testID, 'grabber'));
    await land();
    expect(topOf(testID)).toBe(BOX / 2);
    expect(part(testID, 'grabber').getAttribute('aria-expanded')).toBe('false');
  });

  it('shows the return action and closes on Escape from inside either layout', async () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      const onClose = vi.fn();
      const fixture = { ...STATES.longTitles, onClose };
      if (viewport === COMPACT) await open(fixture, viewport, { textScale: 1.3 });
      else draw(fixture, viewport);
      const button = part(fixture.testID, 'close');
      expect(button.textContent).toContain('Whole map');
      const first = part(fixture.testID, fixture.offices[0].id);
      fireEvent.keyDown(first, { key: 'Escape', ctrlKey: true });
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.keyDown(first, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    }
  });

  it('the heading and the count', async () => {
    const { testID } = STATES.half;
    await open(STATES.half);
    const header = part(testID, 'header');
    const heading = within(header).getByRole('heading');
    expect(heading.textContent).toBe('Fixture Alder, Ward 3');
    expect(heading.getAttribute('aria-level')).toBe('2');
    const count = within(header).getByText('1 of 6 offices');
    expect(count.style.color).toBe(written(color.light.textSecondary));
    expect(count.style.fontVariant).toContain('tabular-nums');
    // The heading stands before the count.
    expect(heading.compareDocumentPosition(count) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // A long place stops at two lines.
    await open(STATES.longTitles);
    const long = within(part(STATES.longTitles.testID, 'header')).getByRole('heading');
    expect(window.getComputedStyle(long).webkitLineClamp).toBe('2');
  });

  it('loading and empty', async () => {
    await open(STATES.loading);
    const loading = screen.getByTestId(STATES.loading.testID);
    expect(within(part(STATES.loading.testID, 'list')).getAllByRole('progressbar')).toHaveLength(3);
    expect(within(loading).getByRole('heading').textContent).toBe('Fixture Alder, Ward 3');
    expect(rows(STATES.loading.testID)).toHaveLength(0);

    await open(STATES.placeLoading);
    const header = part(STATES.placeLoading.testID, 'header');
    expect(within(header).queryByRole('heading')).toBeNull();
    expect(within(header).getAllByRole('progressbar')).toHaveLength(1);
    expect(
      within(part(STATES.placeLoading.testID, 'list')).getAllByRole('progressbar'),
    ).toHaveLength(3);

    for (const [state, text] of [
      ['empty', 'No offices here yet.'],
      ['zoomIn', 'Zoom in to see offices.'],
    ] as const) {
      await open(STATES[state]);
      const list = part(STATES[state].testID, 'list');
      expect(within(list).getByText(text), state).toBeTruthy();
      expect(rows(STATES[state].testID), state).toHaveLength(0);
      expect(within(list).queryAllByRole('progressbar'), state).toHaveLength(0);
      // With no office there is nothing to confirm.
      expect(within(list).queryByText(STATES[state].caution), state).toBeNull();
    }

    // A ready place with no office says the same.
    await open({ ...STATES.half, offices: [] });
    expect(within(part(STATES.half.testID, 'list')).getByText('No offices here yet.')).toBeTruthy();
    expect(rows(STATES.half.testID)).toHaveLength(0);
  });

  it('the issue tile in My issues mode', async () => {
    await open(STATES.myIssues);
    const named = rows(STATES.myIssues.testID).map((row) =>
      within(row)
        .queryAllByRole('img')
        .map((img) => img.getAttribute('aria-label')),
    );
    expect(named).toEqual([['Wages'], ['Property taxes'], ['Water and land'], [], ['Schools'], []]);
    // At rest a tile has no keyline; under the pointer it takes one.
    const tile = within(part(STATES.myIssues.testID, 'fixture-office-2')).getByRole('img');
    expect(tile.style.borderTopWidth).toBe('');
    for (const forced of [{ hovered: true }, { pressed: true }]) {
      cleanup();
      setViewport(EXPANDED[0], EXPANDED[1]);
      renderWithProviders(
        <InteractionPreview state={forced}>
          <MapSheet {...STATES.myIssues} />
        </InteractionPreview>,
      );
      const onFill = within(part(STATES.myIssues.testID, 'fixture-office-2')).getByRole('img');
      expect(onFill.style.borderTopWidth).toBe(`${String(rule.control)}px`);
    }

    // A tile with no name is decoration.
    await open({
      ...STATES.half,
      offices: [{ ...officeAt(0), issueId: 'wages-workers', issueName: null }],
    });
    const [row] = rows(STATES.half.testID);
    if (row === undefined) {
      throw new Error('the sheet draws no row');
    }
    expect(within(row).queryAllByRole('img')).toHaveLength(0);
    expect(row.querySelectorAll('svg').length).toBeGreaterThanOrEqual(3);

    await open(STATES.half);
    for (const plain of rows(STATES.half.testID)) {
      expect(within(plain).queryAllByRole('img')).toHaveLength(0);
    }
  });

  it('the form by breakpoint', async () => {
    const { testID } = STATES.half;
    for (const viewport of [COMPACT, MEDIUM]) {
      await open(STATES.half, viewport);
      expect(screen.queryByTestId(`${testID}-grabber`), String(viewport[0])).not.toBeNull();
      expect(screen.queryByTestId(`${testID}-close`), String(viewport[0])).not.toBeNull();
      expect(screen.queryByTestId(`${testID}-sheet`), String(viewport[0])).not.toBeNull();
    }
    draw(STATES.half, EXPANDED);
    expect(screen.queryByTestId(`${testID}-grabber`)).toBeNull();
    expect(screen.queryByTestId(`${testID}-sheet`)).toBeNull();
    expect(screen.queryByTestId(`${testID}-close`)).not.toBeNull();
    // The close button stands in the header beside the name, and the count has the line under both.
    const header = part(testID, 'header');
    const close = part(testID, 'close');
    expect(header.contains(close)).toBe(true);
    const count = within(header).getByText('1 of 6 offices');
    expect(count.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_PRECEDING).not.toBe(0);
    // A seam under the header, with no line.
    const line = header.nextElementSibling;
    if (!(line instanceof HTMLElement)) {
      throw new Error('nothing follows the header');
    }
    expect(line.style.height).toBe(`${String(rule.hairline)}px`);
    expect(line.style.backgroundColor).toBe('');
    expect(line.getAttribute('aria-hidden')).toBe('true');
  });

  it('is a panel at expanded', () => {
    const props = STATES.half;
    draw(props, EXPANDED);
    // A card in the results column: nothing of a sheet, and no dialog over the map.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId(`${props.testID}-sheet`)).toBeNull();
    const panel = screen.getByTestId(props.testID);
    expect(within(panel).getByRole('heading', { level: 2 }).textContent).toBe(props.place.title);
    expect(within(panel).getByText(props.place.countLabel)).toBeDefined();
  });

  it('nothing is drawn until the box is measured', () => {
    const { testID } = STATES.half;
    draw(STATES.half);
    expect(screen.getByTestId(testID).childElementCount).toBe(0);
    layOut(testID, 0);
    expect(screen.getByTestId(testID).childElementCount).toBe(0);
    layOut(testID, BOX);
    expect(screen.queryByTestId(`${testID}-sheet`)).not.toBeNull();
    // Laid out below its box, and not risen before its content is measured.
    run(LANDED_MS);
    expect(topOf(testID)).toBe(BOX);
  });

  it('covered height', async () => {
    const onCoveredHeightChange = vi.fn<(height: number) => void>();
    const onClose = vi.fn<() => void>();
    const reducedMotion = { reducedMotion: true };

    const half = await open(
      { ...STATES.half, onCoveredHeightChange, onClose },
      COMPACT,
      reducedMotion,
    );
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX / 2]]);
    // Unmounting after a report gives the map its room back, once.
    half.unmount();
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX / 2], [0]]);

    onCoveredHeightChange.mockClear();
    await open({ ...STATES.peek, onCoveredHeightChange, onClose }, COMPACT, reducedMotion);
    expect(onCoveredHeightChange.mock.calls).toEqual([[PEEK]]);

    cleanup();
    onCoveredHeightChange.mockClear();
    await open({ ...STATES.full, onCoveredHeightChange, onClose }, COMPACT, reducedMotion);
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX]]);

    // The close button says so at the press. The sheet stands until its place is gone, and slides then.
    cleanup();
    onCoveredHeightChange.mockClear();
    const closing = await open(
      { ...STATES.half, onCoveredHeightChange, onClose },
      COMPACT,
      reducedMotion,
    );
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(part(STATES.half.testID, 'close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    const onLeft = vi.fn<() => void>();
    closing.rerender(
      <MapSheet
        {...STATES.half}
        onCoveredHeightChange={onCoveredHeightChange}
        onLeft={onLeft}
        leaving
      />,
    );
    // Nothing is covered from the press on.
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX / 2], [0]]);
    await land();
    expect(topOf(STATES.half.testID)).toBe(BOX);
    expect(onLeft).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    // Nothing is covered any more, so unmounting says nothing.
    closing.unmount();
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX / 2], [0]]);

    // The panel covers none of the map.
    onCoveredHeightChange.mockClear();
    const panel = draw({ ...STATES.half, onCoveredHeightChange, onClose }, EXPANDED, reducedMotion);
    run(LANDED_MS);
    fireEvent.click(part(STATES.half.testID, 'close'));
    expect(onClose).toHaveBeenCalledTimes(2);
    panel.unmount();
    expect(onCoveredHeightChange).not.toHaveBeenCalled();
  });

  it('another place raises a sheet that is sliding away, and it has not left', async () => {
    const { testID } = STATES.half;
    const onLeft = vi.fn<() => void>();
    const onCoveredHeightChange = vi.fn<(height: number) => void>();
    const props = { ...STATES.half, onLeft, onCoveredHeightChange };
    const drawn = await open(props);
    drawn.rerender(<MapSheet {...props} leaving />);
    run(ONE_FRAME_MS * 5);
    const sliding = topOf(testID) ?? Number.NaN;
    expect(sliding).toBeGreaterThan(TOPS.half);
    expect(sliding).toBeLessThan(BOX);
    // What slides away takes no press and is read to nobody.
    expect(screen.getByTestId(testID).getAttribute('aria-hidden')).toBe('true');
    expect(window.getComputedStyle(screen.getByTestId(testID)).pointerEvents).toBe('none');

    drawn.rerender(<MapSheet {...props} />);
    await land();
    expect(topOf(testID)).toBe(TOPS.half);
    expect(onLeft).not.toHaveBeenCalled();
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX / 2], [0], [BOX / 2]]);
    expect(screen.getByTestId(testID).getAttribute('aria-hidden')).not.toBe('true');

    // And it closes like the first time.
    drawn.rerender(<MapSheet {...props} leaving />);
    await land();
    expect(topOf(testID)).toBe(BOX);
    expect(onLeft).toHaveBeenCalledTimes(1);
  });

  it('another place raises a sheet that was dragged away', async () => {
    const { testID } = STATES.half;
    const onLeft = vi.fn<() => void>();
    const onDismiss = vi.fn<() => void>();
    const props = { ...STATES.half, onLeft, onDismiss };
    const drawn = await open(props);
    activate(0, 8);
    move(0, 40);
    act(() => {
      pan().config.onDeactivate?.({ ...at(0, 40, 2000), canceled: false });
    });
    await answer();
    // Told at the release, while the sheet is still in sight.
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(topOf(testID)).toBeLessThan(BOX);
    drawn.rerender(<MapSheet {...props} leaving />);
    run(ONE_FRAME_MS * 3);
    drawn.rerender(<MapSheet {...props} />);
    await land();
    expect(topOf(testID)).toBe(TOPS.half);
    expect(onLeft).not.toHaveBeenCalled();
  });

  it('its half detent covers no more than the caller lets it', async () => {
    const onCoveredHeightChange = vi.fn<(height: number) => void>();
    const { testID } = STATES.half;
    const drawn = await open({ ...STATES.half, onCoveredHeightChange, halfHeight: 220 });
    expect(topOf(testID)).toBe(BOX - 220);
    expect(onCoveredHeightChange.mock.calls).toEqual([[220]]);
    // More than half of the box is never taken.
    drawn.unmount();
    await open({ ...STATES.half, halfHeight: BOX });
    expect(topOf(testID)).toBe(TOPS.half);
  });

  it('the peek is never more than half of the box', async () => {
    const onCoveredHeightChange = vi.fn<(height: number) => void>();
    const { testID } = STATES.peek;
    draw({ ...STATES.peek, onCoveredHeightChange });
    layOut(testID, 240);
    layOut(`${testID}-handle`, HANDLE);
    layOut(`${testID}-first`, FIRST);
    await land();
    expect(topOf(testID)).toBe(120);
    expect(onCoveredHeightChange.mock.calls).toEqual([[120]]);
  });

  it('a new box keeps the detent', async () => {
    const onCoveredHeightChange = vi.fn<(height: number) => void>();
    const { testID } = STATES.half;
    await open({ ...STATES.half, onCoveredHeightChange });
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX / 2]]);
    // A rotation: the sheet stands at half of the new box at once, and says what it covers.
    layOut(testID, 800);
    run(ONE_FRAME_MS);
    expect(topOf(testID)).toBe(400);
    expect(part(testID, 'sheet').style.height).toBe('800px');
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX / 2], [400]]);
    expect(part(testID, 'foot').style.height).toBe('400px');
    // The same layout again says nothing.
    layOut(testID, 800);
    run(ONE_FRAME_MS);
    expect(onCoveredHeightChange).toHaveBeenCalledTimes(2);
  });

  it('a drag settles on the nearest detent', async () => {
    const onCoveredHeightChange = vi.fn<(height: number) => void>();
    const onClose = vi.fn<() => void>();
    const { testID } = STATES.half;
    await open({ ...STATES.half, onCoveredHeightChange, onClose });
    onCoveredHeightChange.mockClear();

    // The sheet follows the finger, and says nothing while it moves.
    activate(0, -8);
    move(0, -60);
    expect(topOf(testID)).toBe(TOPS.half - 60);
    move(0, -200);
    expect(topOf(testID)).toBe(TOPS.half - 200);
    expect(onCoveredHeightChange).not.toHaveBeenCalled();
    // Nothing inside is laid out again while it moves.
    expect(part(testID, 'foot').style.height).toBe(`${String(TOPS.half)}px`);
    // Let go nearer the top than half: full.
    await release(0, -200);
    expect(topOf(testID)).toBe(TOPS.full);
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX]]);
    expect(part(testID, 'foot').style.height).toBe('0px');

    // It never leaves its box, whatever the finger does.
    activate(0, -8);
    move(0, -500);
    expect(topOf(testID)).toBe(0);
    // Back down, let go a little under half: half.
    move(0, 330);
    expect(topOf(testID)).toBe(330);
    await release(0, 330);
    expect(topOf(testID)).toBe(TOPS.half);
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX], [BOX / 2]]);

    // A slow drag down to near the peek: the peek.
    activate(0, 8);
    move(0, 120);
    await release(0, 120);
    expect(topOf(testID)).toBe(TOPS.peek);
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX], [BOX / 2], [PEEK]]);
    expect(part(testID, 'foot').style.height).toBe(`${String(TOPS.peek)}px`);

    // A flick up from the peek carries it past half: the release is read a moment ahead.
    activate(0, -8);
    move(0, -40);
    await release(0, -40, -1500);
    expect(topOf(testID)).toBe(TOPS.full);

    // A gesture the system takes away puts the sheet back at the nearest detent and closes nothing.
    activate(0, 8);
    move(0, 590);
    await release(0, 590, 4000, true);
    expect(topOf(testID)).toBe(TOPS.peek);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a release below half of the peek closes', async () => {
    const onCoveredHeightChange = vi.fn<(height: number) => void>();
    const onClose = vi.fn<() => void>();
    const { testID } = STATES.peek;
    await open({ ...STATES.peek, onCoveredHeightChange, onClose });
    expect(onCoveredHeightChange.mock.calls).toEqual([[PEEK]]);

    // Short of half of the peek the sheet comes back.
    activate(0, 8);
    move(0, PEEK / 2 - 10);
    await release(0, PEEK / 2 - 10);
    expect(topOf(testID)).toBe(TOPS.peek);
    expect(onClose).not.toHaveBeenCalled();

    // Past it, it leaves. What it covers is the caller's to say, whose place it is.
    activate(0, 8);
    move(0, PEEK / 2 + 10);
    await release(0, PEEK / 2 + 10);
    expect(topOf(testID)).toBe(BOX);
    expect(onCoveredHeightChange.mock.calls).toEqual([[PEEK], [PEEK]]);
    expect(onClose).toHaveBeenCalledTimes(1);

    // A flick down from half closes too.
    onClose.mockClear();
    await open({ ...STATES.half, onCoveredHeightChange, onClose });
    activate(0, 8);
    move(0, 40);
    await release(0, 40, 2000);
    expect(topOf(STATES.half.testID)).toBe(BOX);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Where the button leads back to a larger place, a sheet dragged away still leaves every place.
    onClose.mockClear();
    const onDismiss = vi.fn<() => void>();
    await open({ ...STATES.half, onCoveredHeightChange, onClose, onDismiss });
    activate(0, 8);
    move(0, 40);
    await release(0, 40, 2000);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a sideways swipe of the header asks for another place', async () => {
    const onSwipePlace = vi.fn<(direction: 'next' | 'previous') => void>();
    const onCoveredHeightChange = vi.fn<(height: number) => void>();
    const { testID } = STATES.half;
    await open({ ...STATES.half, onSwipePlace, onCoveredHeightChange });
    expect(onCoveredHeightChange.mock.calls).toEqual([[BOX / 2]]);
    onCoveredHeightChange.mockClear();

    // To the left: the next place. The sheet does not move.
    activate(-8, 2);
    move(-60, 30);
    expect(topOf(testID)).toBe(TOPS.half);
    await release(-60, 30);
    expect(onSwipePlace.mock.calls).toEqual([['next']]);
    expect(topOf(testID)).toBe(TOPS.half);

    // To the right: the previous one.
    activate(8, 0);
    move(size.target, 0);
    await release(size.target, 0);
    expect(onSwipePlace.mock.calls).toEqual([['next'], ['previous']]);

    // Too short, taken away by the system, or ending more down than across: no swipe.
    activate(-8, 0);
    await release(-(size.target - 1), 0);
    activate(-8, 0);
    await release(-120, 0, 0, true);
    activate(-8, 0);
    await release(-50, 80);
    expect(onSwipePlace).toHaveBeenCalledTimes(2);
    // A swipe is no settle: the map is told nothing.
    expect(onCoveredHeightChange).not.toHaveBeenCalled();
    expect(topOf(testID)).toBe(TOPS.half);

    // Without a listener the header still locks sideways and nothing happens.
    const { onSwipePlace: _unused, ...rest } = STATES.half;
    await open(rest);
    activate(-8, 0);
    move(-80, 0);
    await release(-80, 0);
    expect(topOf(testID)).toBe(TOPS.half);
  });

  it('the panel reports hover', () => {
    const onHoverOffice = vi.fn<(id: string | null) => void>();
    const { testID } = STATES.half;
    const [one, two] = [officeAt(0).id, officeAt(1).id];
    draw({ ...STATES.half, onHoverOffice }, EXPANDED);
    const link = part(testID, one);
    const row = link.parentElement;
    if (row === null) {
      throw new Error('the row has no box');
    }
    fireEvent.pointerEnter(row);
    expect(onHoverOffice.mock.calls).toEqual([[one]]);
    fireEvent.pointerLeave(row);
    expect(onHoverOffice.mock.calls).toEqual([[one], [null]]);
    // The keyboard highlights the district too.
    fireEvent.focus(link);
    expect(onHoverOffice.mock.calls).toEqual([[one], [null], [one]]);
    fireEvent.blur(link);
    expect(onHoverOffice.mock.calls).toEqual([[one], [null], [one], [null]]);
    // Each row names its own office.
    const second = part(testID, two).parentElement;
    if (second === null) {
      throw new Error('the row has no box');
    }
    fireEvent.pointerEnter(second);
    expect(onHoverOffice).toHaveBeenLastCalledWith(two);

    // With no listener a pointer changes nothing and throws nothing.
    const { onHoverOffice: _unused, ...rest } = STATES.half;
    draw(rest, EXPANDED);
    const plain = part(testID, one).parentElement;
    if (plain === null) {
      throw new Error('the row has no box');
    }
    fireEvent.pointerEnter(plain);
    fireEvent.pointerLeave(plain);
  });

  it('swipe has an accessible form', async () => {
    const { testID } = STATES.half;
    const ACTIONS = [
      { name: 'nextPlace', label: 'Next place' },
      { name: 'previousPlace', label: 'Previous place' },
    ];
    for (const viewport of [COMPACT, EXPANDED]) {
      const onSwipePlace = vi.fn<(direction: 'next' | 'previous') => void>();
      if (viewport === COMPACT) {
        await open({ ...STATES.half, onSwipePlace }, viewport);
      } else {
        draw({ ...STATES.half, onSwipePlace }, viewport);
      }
      const header = viewOf(`${testID}-header`);
      expect(header.accessibilityActions, String(viewport[0])).toEqual(ACTIONS);
      const dispatch = header.onAccessibilityAction;
      if (typeof dispatch !== 'function') {
        throw new Error('the header takes no action');
      }
      act(() => {
        dispatch({ nativeEvent: { actionName: 'nextPlace' } });
      });
      expect(onSwipePlace.mock.calls, String(viewport[0])).toEqual([['next']]);
      act(() => {
        dispatch({ nativeEvent: { actionName: 'previousPlace' } });
      });
      expect(onSwipePlace.mock.calls, String(viewport[0])).toEqual([['next'], ['previous']]);
      // An action the header does not list does nothing.
      act(() => {
        dispatch({ nativeEvent: { actionName: 'activate' } });
      });
      expect(onSwipePlace, String(viewport[0])).toHaveBeenCalledTimes(2);

      // Without a listener the header lists no action.
      const { onSwipePlace: _unused, ...rest } = STATES.half;
      if (viewport === COMPACT) {
        await open(rest, viewport);
      } else {
        draw(rest, viewport);
      }
      const bare = viewOf(`${testID}-header`);
      expect(bare.accessibilityActions, String(viewport[0])).toBeUndefined();
      expect(bare.onAccessibilityAction, String(viewport[0])).toBeUndefined();
    }
  });

  it('no scrim', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const scrim = written(color[theme].scrim);
      for (const state of STATE_NAMES) {
        for (const viewport of [COMPACT, EXPANDED]) {
          if (viewport === COMPACT) {
            await open(ALL[state], viewport, { theme });
          } else {
            draw(ALL[state], viewport, { theme });
          }
          const root = screen.getByTestId(ALL[state].testID);
          const painted = [root, ...root.querySelectorAll<HTMLElement>('*')].filter(
            (element) => element.style.backgroundColor === scrim,
          );
          expect(painted, `${state} ${theme} ${String(viewport[0])}`).toHaveLength(0);
        }
      }
    }
    // And nothing stands over the map but the sheet: the box holds one child.
    await open(STATES.half);
    expect(screen.getByTestId(STATES.half.testID).childElementCount).toBe(1);
  });

  it('a row says its level by its mark and its word', () => {
    draw(STATES.levels, EXPANDED);
    const { testID, offices } = STATES.levels;
    for (const office of offices) {
      const row = screen.getByTestId(`${testID}-${office.id}`);
      // The word is printed beside the mark, so it is part of the row's own text.
      expect(within(row).getByText(office.level.label), office.id).toBeTruthy();
      expect(row.querySelectorAll('svg').length, office.id).toBeGreaterThan(1);
    }
    // A row with no level prints no level.
    draw(STATES.half, EXPANDED);
    expect(within(screen.getByTestId(STATES.half.testID)).queryByText('Local')).toBeNull();
    expect(
      within(screen.getByTestId(STATES.half.testID)).queryByRole('img', { name: 'Local' }),
    ).toBeNull();
  });

  it('what could not be read says so and can be read again', () => {
    const again = vi.fn();
    const whole = { ...STATES.byLevelFailed, retry: { label: 'Try again', onPress: again } };
    draw(whole, EXPANDED);
    const failed = screen.getByTestId(whole.testID);
    expect(within(failed).getByText('Something went wrong. Try again.')).toBeTruthy();
    fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(again).toHaveBeenCalledTimes(1);

    // One level alone: its button names the level, and the other levels stand.
    const level = vi.fn();
    const { testID, groups } = STATES.byLevelPartFailed;
    const [county, federal] = groups;
    draw(
      {
        ...STATES.byLevelPartFailed,
        groups: [
          {
            ...county,
            failed: { ...county.failed, retry: { label: 'Try again', onPress: level } },
          },
          federal,
        ],
      },
      EXPANDED,
    );
    const part = screen.getByTestId(testID);
    fireEvent.click(within(part).getByRole('button', { name: 'Try again, County · 3 offices' }));
    expect(level).toHaveBeenCalledTimes(1);
    expect(within(part).getByText('Federal · 2 offices')).toBeTruthy();
  });

  it('a place is named before its offices are counted', () => {
    draw(STATES.byLevelLoading, EXPANDED);
    const sheet = screen.getByTestId(STATES.byLevelLoading.testID);
    expect(within(sheet).getByText('Fixture Wren County')).toBeTruthy();
    expect(sheet.textContent).not.toMatch(/\d/);
  });

  it('lists a place by level: a head that opens and closes each group, its rows, and the rest', async () => {
    const onToggle = vi.fn();
    const onMore = vi.fn();
    const props: MapSheetProps = {
      ...STATES.byLevel,
      groups: STATES.byLevel.groups.map((group) => ({
        ...group,
        onToggle: () => {
          onToggle(group.level);
        },
        more: group.more === null ? null : { ...group.more, onPress: onMore },
      })),
    };
    const { testID } = props;
    for (const viewport of [COMPACT, EXPANDED]) {
      if (viewport === COMPACT) {
        await open(props, viewport);
      } else {
        draw(props, viewport);
      }
      const root = screen.getByTestId(testID);
      expect(root.textContent).toContain('19 offices cover some or all of this place');
      // The groups in the order given: the place's own level first.
      const heads = [...root.querySelectorAll('[data-testid$="-head"]')];
      expect(heads.map((head) => head.getAttribute('aria-label'))).toEqual([
        'County · 7 offices',
        'Local · 2 offices',
        'Special · 2 offices',
        'State · 6 offices',
        'Federal · 2 offices',
      ]);
      expect(heads.map((head) => head.getAttribute('aria-expanded'))).toEqual([
        'true',
        'true',
        'true',
        'true',
        'false',
      ]);
      for (const head of heads) expect(head.getAttribute('role')).toBe('button');
      // Each head carries its level's mark: a level is never told by color alone.
      for (const head of heads) expect(head.querySelector('svg')).not.toBeNull();

      const county = screen.getByTestId(`${testID}-group-county`);
      expect(within(county).getAllByRole('link')).toHaveLength(3);
      const more = screen.getByTestId(`${testID}-group-county-more`);
      expect(more.textContent).toBe('Show all 7');
      fireEvent.click(more);
      expect(onMore).toHaveBeenCalledTimes(1);
      onMore.mockClear();
      expect(screen.queryByTestId(`${testID}-group-local-more`)).toBeNull();

      // A group being read shows rows to come; a closed group shows its head alone.
      expect(
        within(screen.getByTestId(`${testID}-group-state`)).getAllByRole('progressbar').length,
      ).toBeGreaterThan(0);
      const federal = screen.getByTestId(`${testID}-group-federal`);
      expect(within(federal).queryByRole('link')).toBeNull();
      expect(within(federal).queryByRole('progressbar')).toBeNull();

      fireEvent.click(screen.getByTestId(`${testID}-group-federal-head`));
      expect(onToggle).toHaveBeenLastCalledWith('federal');
      // An office with no boundary of its own says so in words.
      expect(screen.getByTestId(`${testID}-group-special`).textContent).toContain(
        'Placed approximately',
      );
      expect(root.textContent).toContain(props.caution);
    }
  });

  it('a place with no office under the filters says so, with no group', () => {
    draw(STATES.byLevelEmpty, EXPANDED);
    const root = screen.getByTestId(STATES.byLevelEmpty.testID);
    expect(root.textContent).toContain('No offices here match your filters.');
    expect(root.querySelector('[data-testid$="-head"]')).toBeNull();
  });

  it('a row says its pay and its date on one line, and draws no line for what is not known', () => {
    draw(STATES.byLevel, EXPANDED);
    const { testID } = STATES.byLevel;
    const links = within(screen.getByTestId(`${testID}-group-county`)).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'County TreasurerPays about $52,900 a year · closes Fri, Nov 27',
      expect.stringMatching(/^County ClerkPays \$61,200 a year$/),
      expect.stringMatching(/Closes Fri, Nov 27$/),
    ]);
    // The date alone: nothing stands before it, and no separator either.
    expect(links[2]?.textContent).not.toContain('·');
    // A date a person acts on is in the full ink, on the same line as the pay.
    const date = within(links[0] ?? document.body).getByText('closes Fri, Nov 27');
    expect(date.style.color).toBe(written(color.light.text));
    expect(date.parentElement?.textContent).toBe('Pays about $52,900 a year · closes Fri, Nov 27');
  });

  it('the first row "Show all" brings takes the focus the button held', () => {
    const { testID } = STATES.byLevel;
    const [county, ...others] = STATES.byLevel.groups;
    const drawn = draw(STATES.byLevel, EXPANDED);
    fireEvent.click(screen.getByTestId(`${testID}-group-county-more`));
    const more = STATES.half.offices.slice(0, 2).map((office) => ({
      ...office,
      id: `${office.id}-more`,
    }));
    drawn.rerender(
      <MapSheet
        {...STATES.byLevel}
        groups={[{ ...county, offices: [...county.offices, ...more], more: null }, ...others]}
      />,
    );
    const links = within(screen.getByTestId(`${testID}-group-county`)).getAllByRole('link');
    expect(links).toHaveLength(5);
    expect(document.activeElement).toBe(links[3]);
  });

  describe.each([
    ['the desktop panel', EXPANDED],
    ['the phone sheet', COMPACT],
  ] as const)('a list with more to come, in %s', (_name, viewport) => {
    const { half } = STATES;
    const { testID } = half;
    const onPress = vi.fn();
    const more = { label: 'Show more', shown: '3 of 5', busy: false, onPress };
    const failed = { ...more, label: 'Try again', failed: "The next offices didn't load." };
    const rows = [0, 1, 2, 3, 4].map((index) => ({
      ...officeAt(0),
      id: `fixture-row-${String(index)}`,
      title: `Fixture Seat ${String(index)}`,
    }));
    const listed = (over: Partial<MapSheetProps>): JSX.Element => (
      <MapSheet {...half} offices={rows.slice(0, 3)} more={more} {...over} />
    );
    const open = (): ReturnType<typeof renderWithProviders> => {
      onPress.mockClear();
      const shown = draw({ ...half, offices: rows.slice(0, 3), more }, viewport);
      if (viewport === COMPACT) layOut(testID, BOX);
      return shown;
    };
    const titles = (): string[] =>
      within(screen.getByTestId(testID))
        .getAllByRole('link')
        .map((link) => /Fixture Seat \d/u.exec(link.textContent)?.[0] ?? '');

    it('says how many are shown, and its button asks for the rest', () => {
      open();
      expect(screen.getByText('3 of 5')).toBeTruthy();
      fireEvent.click(part(testID, 'more'));
      expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('a page that fails leaves the rows, is said, and is asked for again from the same button', () => {
      const shown = open();
      const button = part(testID, 'more');
      button.focus();
      fireEvent.click(button);
      shown.rerender(listed({ more: { ...more, busy: true } }));
      shown.rerender(listed({ more: failed }));
      expect(titles()).toHaveLength(3);
      const said = screen.getByText("The next offices didn't load.");
      expect(said.closest('[aria-live="polite"]')).not.toBeNull();
      // The same element: the focus never left it.
      expect(part(testID, 'more')).toBe(button);
      expect(document.activeElement).toBe(button);
      expect(button.textContent).toBe('Try again');
      fireEvent.click(button);
      expect(onPress).toHaveBeenCalledTimes(2);
      shown.rerender(listed({ offices: rows, more: null }));
      expect(titles()).toHaveLength(5);
      expect(screen.queryByTestId(`${testID}-more`)).toBeNull();
      expect(document.activeElement?.textContent).toContain('Fixture Seat 3');
    });

    it('rows of another place take no focus, also when the first place comes back whole', () => {
      const shown = open();
      const button = part(testID, 'more');
      button.focus();
      fireEvent.click(button);
      const other = rows.map((row) => ({ ...row, id: `other-${row.id}` }));
      shown.rerender(listed({ offices: other, more: null }));
      const links = (): HTMLElement[] => within(screen.getByTestId(testID)).getAllByRole('link');
      expect(links()).not.toContain(document.activeElement);
      shown.rerender(listed({ offices: rows, more: null }));
      expect(links()).not.toContain(document.activeElement);
    });

    it('a first page with nothing on it is not an empty place while more is to come', () => {
      const shown = open();
      shown.rerender(listed({ offices: [], more: { ...more, shown: null } }));
      expect(part(testID, 'more')).toBeTruthy();
      expect(screen.queryByText(half.emptyText)).toBeNull();
    });
  });

  it('over the map: an icon closes it by the same name, and its box alone casts the shadow', () => {
    const onClose = vi.fn();
    draw({ ...STATES.byLevel, focusHeading: true, onClose }, EXPANDED);
    const { testID, closeLabel } = STATES.byLevel;
    expect(screen.getByTestId(testID).style.boxShadow).toBe('');
    const close = screen.getByTestId(`${testID}-close`);
    expect(close.getAttribute('aria-label')).toBe(closeLabel);
    expect(close.textContent).toBe('');
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Escape closes the place alone: the key goes no further than the panel', () => {
    const onClose = vi.fn();
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    try {
      draw({ ...STATES.byLevel, onClose }, EXPANDED);
      const head = screen.getByTestId(`${STATES.byLevel.testID}-group-county-head`);
      fireEvent.keyDown(head, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(heard).not.toHaveBeenCalled();
      // Any other key is left alone.
      fireEvent.keyDown(head, { key: '/' });
      expect(heard).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', heard);
    }
  });

  it('the panel says who to confirm with once, after the last row that scrolls', () => {
    draw(STATES.byLevel, EXPANDED);
    const panel = screen.getByTestId(STATES.byLevel.testID);
    const { caution } = STATES.byLevel;
    expect(panel.textContent.split(caution)).toHaveLength(2);
    expect(panel.textContent.endsWith(caution)).toBe(true);
    // The rows and the words are in the one part that scrolls.
    expect(panel.lastElementChild?.textContent).toContain('County Treasurer');
  });

  it('leads back to the larger place in words, and says which to a screen reader', async () => {
    const onClose = vi.fn();
    const onDismiss = vi.fn();
    const back = {
      ...STATES.half,
      closeLabel: 'Fixture State',
      backName: 'Back to Fixture State',
      onClose,
      onDismiss,
    };
    draw(back, EXPANDED);
    const button = part(back.testID, 'close');
    expect(button.textContent).toBe('Fixture State');
    expect(button.getAttribute('aria-label')).toBe('Back to Fixture State');
    fireEvent.click(button);
    expect(onClose).toHaveBeenCalledTimes(1);

    // The sheet stays for the place it goes back to: it does not slide away first.
    await open(back);
    fireEvent.click(part(back.testID, 'close'));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("moves focus to the place's name when asked, and takes none otherwise", () => {
    draw({ ...STATES.byLevel, focusHeading: true }, EXPANDED);
    const title = screen.getByTestId(`${STATES.byLevel.testID}-title`);
    expect(document.activeElement).toBe(title);
    expect(title.getAttribute('tabindex')).toBe('-1');
    expect(title.textContent).toBe('Fixture Wren County');

    draw(STATES.byLevel, EXPANDED);
    expect(document.activeElement).not.toBe(screen.getByTestId(`${STATES.byLevel.testID}-title`));
  });
});
