import { runAgainstAltText } from '@citizenrun/cards';
import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type * as FlashListModule from '@shopify/flash-list';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { cloneElement, createElement, isValidElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { presentRowCard } from '@/ui/present/present-row-card';
import { FIXTURE_NOW, OFFICE_FIXTURES } from '@/ui/present/office-summary.fixtures';
import { motion } from '@/ui/motion';
import { color, gutter, radius, rule, size, space } from '@/ui/tokens';
import { HeroTransitionProvider } from '@/ui/transition';

import { MediaGrid, mediaGridLayout } from './media-grid';
import type { MediaGridProps } from './media-grid';
import { GROUND, PREVIEW, STATES } from './media-grid.fixtures';
import { squareCorners } from './media-grid-layout';
import { OfficeTile } from './office-tile';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';

type FlashListProps<T> = FlashListModule.FlashListProps<T>;

/** What the grid's list hands the list library: the stand-in records it. */
const flash = vi.hoisted(() => ({ props: [] as unknown[] }));

// jsdom lays nothing out, so the library draws no item there. A stand-in that draws every item, in
// order, takes its place, and keeps what it was handed.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<typeof FlashListModule>();
  function StandIn(props: FlashListProps<unknown>): ReactElement {
    flash.props.push(props);
    const { data, renderItem, keyExtractor, ListHeaderComponent, ListFooterComponent } = props;
    const items = data ?? [];
    return createElement(
      'div',
      { 'data-stand-in': 'list' },
      ListHeaderComponent as ReactElement | null, // the list under test hands an element
      items.map((item, index) =>
        createElement(
          'div',
          { key: keyExtractor?.(item, index) ?? String(index), 'data-cell': index },
          renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
      ListFooterComponent as ReactElement | null, // the list under test hands an element
    );
  }
  return { ...actual, FlashList: StandIn };
});

// The props each View receives, so a case can run the layout callback the page never runs here.
const views = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      views.props.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

// The image library draws nothing in jsdom. The stand-in keeps the props each photo is drawn with.
const images = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));

vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement => {
    images.props.push({ ...props });
    const source = props['source'] as { uri?: string } | undefined; // every photo here has an address
    return createElement('div', { 'data-photo': props['recyclingKey'], 'data-uri': source?.uri });
  },
}));

/** Each address a link followed, in order. */
const followed = vi.hoisted(() => ({ hrefs: [] as string[] }));

/** As much of a press event as the router's link reads and calls. */
type Pressed = { defaultPrevented?: boolean; preventDefault?: () => void } | undefined;
type LinkProps = {
  href: string;
  target?: string;
  rel?: string;
  children: ReactElement<{ onPress?: (event: Pressed) => void }>;
};

// The router's link follows nothing once its child's own press has prevented the event's default,
// and otherwise follows the address and keeps the browser from loading the page. The stand-in does
// the same, and writes down each address it follows.
function StandInLink({ href, target, rel, children }: LinkProps): ReactElement {
  const own = children.props.onPress;
  return cloneElement(children, {
    href,
    role: 'link',
    ...(target === undefined ? {} : { hrefAttrs: { target, rel } }),
    onPress: (event: Pressed) => {
      own?.(event);
      if (event?.defaultPrevented === true) return;
      event?.preventDefault?.();
      followed.hrefs.push(href);
    },
  } as Record<string, unknown>); // the child's props are not known to the stand-in
}

// The rest of the router is the stand-in every test of the design system has.
vi.mock('expo-router', async () => {
  const { useTestIsFocused, useTestNavigation } = await import('@/test/router');
  const { routerModule } = await import('@/test/router-mock');
  return {
    Link: StandInLink,
    useRouter: () => routerModule.router,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
    useFocusEffect: (effect: Parameters<typeof routerModule.useFocusEffect>[0]): void => {
      routerModule.useFocusEffect(effect);
    },
  };
});

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'explore',
  'results',
  'threeColumns',
  'loading',
  'loadingNarrow',
  'loadingMore',
  'moreFailed',
  'empty',
  'allUnknown',
  'photosThree',
  'photosMarked',
  'photosTwo',
  'photosExpanded',
  'mixedNarrow',
  'photoNoBlurhash',
  'photosLoading',
  'squares',
  'squaresShortRow',
  'squaresLoading',
  'hover',
  'pressed',
] as const;

const ALL: Readonly<Record<StateName, MediaGridProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
/** The width of a canvas thumbnail's box, 1080 by 1350. */
const VIEW_BOX = '0 0 1080 1350';
const UNKNOWN = 'not known yet';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

// The typed t accepts catalog keys only; the builders pass each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_NOW };

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/**
 * Renders one grid, in place of whatever was drawn before, and lays its root out `width` wide, as
 * the page would. Gives back the grid's root.
 */
function draw(
  props: MediaGridProps,
  width: number,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  views.props = [];
  flash.props = [];
  images.props = [];
  const grid = <MediaGrid {...props} />;
  renderWithProviders(
    preview === undefined ? grid : <InteractionPreview state={preview}>{grid}</InteractionPreview>,
    options,
  );
  const onLayout = views.props.findLast(
    (each) => each['testID'] === props.testID && typeof each['onLayout'] === 'function',
  )?.['onLayout'];
  if (typeof onLayout !== 'function') {
    throw new Error(`the grid ${props.testID} is not laid out`);
  }
  act(() => {
    onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: width } } });
  });
  return screen.getByTestId(props.testID);
}

/** The cell links of a grid, in order. */
function cellsOf(grid: HTMLElement, props: MediaGridProps): HTMLElement[] {
  return props.cells.map((cell) => within(grid).getByTestId(`${props.testID}-${cell.id}`));
}

/** The thumbnails drawn in a part of the page: the root svg of each canvas. */
function thumbnailsIn(part: HTMLElement): SVGSVGElement[] {
  return [...part.querySelectorAll('svg')].filter(
    (svg) => svg.getAttribute('viewBox') === VIEW_BOX,
  );
}

/**
 * The frame of a canvas cell: the nearest box round its link that holds the thumbnail, which lies
 * under the link and never inside it.
 */
function frameOf(cell: HTMLElement): HTMLElement {
  let node = cell.parentElement;
  while (node !== null && thumbnailsIn(node).length === 0) {
    node = node.parentElement;
  }
  if (node === null) {
    throw new Error(`the cell ${cell.getAttribute('data-testid') ?? ''} has no thumbnail`);
  }
  return node;
}

/** The outline drawn over a cell under a pointer or with focus: a 2-point rule inside its box. */
function outlinesIn(part: HTMLElement, width: number = rule.tab): HTMLElement[] {
  return [...part.querySelectorAll<HTMLElement>('*')].filter(
    (each) =>
      each.style.position === 'absolute' && each.style.borderTopWidth === `${String(width)}px`,
  );
}

/** The spans the grid asks of the list library, one per item. */
function spans(): (number | undefined)[] {
  const handed = flash.props.at(-1) as FlashListProps<unknown> | undefined;
  const items = handed?.data ?? [];
  return items.map((item, index) => {
    const layout: { span?: number } = {};
    handed?.overrideItemLayout?.(layout, item, index, handed.numColumns ?? 1);
    return layout.span;
  });
}

/** A length the page wrote in points, as a number: the page rounds a third of a point. */
function pointsOf(written: string): number {
  expect(written.endsWith('px'), written).toBe(true);
  return Number.parseFloat(written);
}

/** The props the photo under `key` was drawn with last. */
function photo(key: string): Record<string, unknown> {
  const found = images.props.findLast((each) => each['recyclingKey'] === key);
  if (found === undefined) {
    throw new Error(`no photo ${key} is drawn`);
  }
  return found;
}

/** The box of a photo cell: the 4:5 ground inside its link, which holds the photo. */
function photoBoxOf(cell: HTMLElement): HTMLElement {
  const box = cell.querySelector<HTMLElement>('[data-photo]')?.parentElement?.parentElement;
  if (!(box instanceof HTMLElement)) {
    throw new Error(`the cell ${cell.getAttribute('data-testid') ?? ''} draws no photo`);
  }
  return box;
}

// The image library is taken in when the first photo cell is drawn. It loads here before any
// case, so every case draws its photos at once.
beforeAll(async () => {
  draw(STATES.photosTwo, 360);
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  cleanup();
});

describe('MediaGrid', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          for (const width of [360, 488]) {
            const grid = draw(props, width, { theme, textScale: scale });
            const name = `${state} ${theme} ${String(scale)} ${String(width)}`;
            expect(grid.getAttribute('data-testid'), name).toBe(props.testID);
            if (props.status === 'loading') {
              expect(screen.getAllByRole('progressbar').length, name).toBeGreaterThan(0);
              continue;
            }
            if (props.cells.length === 0) {
              expect(within(grid).getByText('No offices match.'), name).toBeDefined();
              continue;
            }
            // Every cell is drawn, as its canvas or as its row card.
            expect(cellsOf(grid, props), name).toHaveLength(props.cells.length);
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the twenty-one states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.media-grid-${kebab(state)}`);
    }
    expect(STATES.explore).toMatchObject({ columns: 2, gap: 'pip', status: 'ready' });
    expect(STATES.explore.cells.map((cell) => cell.id)).toEqual([
      'fixture-office-1-a',
      'fixture-office-2-a',
      'fixture-office-3-a',
      'fixture-office-1-b',
      'fixture-office-2-b',
      'fixture-office-3-b',
    ]);
    expect(STATES.results).toMatchObject({ columns: 2, gap: 'x2' });
    expect(STATES.threeColumns).toMatchObject({ columns: 3, gap: 'pip' });
    expect(STATES.loading.status).toBe('loading');
    expect(STATES.loadingNarrow).toMatchObject({ columns: 3, status: 'loading' });
    expect(STATES.loadingMore.status).toBe('loadingMore');
    expect(STATES.moreFailed.status).toBe('moreFailed');
    expect(STATES.empty.cells).toHaveLength(0);
    expect(STATES.allUnknown.cells).toHaveLength(2);
    // Each canvas cell's row card carries the cell's own id.
    for (const state of STATE_NAMES) {
      for (const cell of ALL[state].cells) {
        if (cell.kind === 'canvas') {
          expect(cell.row.testID, `${state} ${cell.id}`).toBe(`${ALL[state].testID}-${cell.id}`);
        }
      }
    }
    // The photo states: a profile's three columns, Explore's two, and the results column's.
    expect(STATES.photosThree).toMatchObject({ columns: 3, gap: 'pip', status: 'ready' });
    expect(STATES.photosThree.cells).toHaveLength(9);
    expect(STATES.photosTwo).toMatchObject({ columns: 2, gap: 'pip' });
    expect(STATES.photosTwo.cells).toHaveLength(6);
    expect(STATES.photosExpanded).toMatchObject({ columns: 2, gap: 'x2' });
    expect(STATES.mixedNarrow.columns).toBe(3);
    expect(STATES.mixedNarrow.cells.map((cell) => cell.kind)).toEqual([
      'canvas',
      'photo',
      'photo',
      'photo',
      'canvas',
      'photo',
      'photo',
    ]);
    expect(STATES.photoNoBlurhash.cells.map((cell) => cell.image.blurhash)).toEqual([null, null]);
    expect(STATES.photosLoading).toMatchObject({ columns: 3, status: 'loading' });
    for (const state of [
      'photosThree',
      'photosTwo',
      'photosExpanded',
      'photoNoBlurhash',
    ] as const) {
      for (const cell of STATES[state].cells) {
        expect(cell.kind, state).toBe('photo');
        expect(cell.href, state).toBe(`/p/${cell.id}`);
      }
    }
    // Every cell of a grid has an id of its own.
    for (const state of STATE_NAMES) {
      const ids = ALL[state].cells.map((cell) => cell.id);
      expect(new Set(ids).size, state).toBe(ids.length);
    }
    // The two states a pointer makes are Explore's grid again, each under its own test id; what
    // forces the state is the preview, never a prop.
    for (const state of ['hover', 'pressed'] as const) {
      expect(STATES[state]).toMatchObject({ columns: 2, gap: 'pip', status: 'ready' });
      expect(STATES[state].cells.map((cell) => cell.id)).toEqual(
        STATES.explore.cells.map((cell) => cell.id),
      );
      expect(Object.keys(STATES[state]).sort()).toEqual(Object.keys(STATES.explore).sort());
    }
    expect(PREVIEW).toEqual({ hover: { hovered: true }, pressed: { pressed: true } });
    expect(GROUND).toEqual({});
  });

  it('its failed line keeps the gutter only where the grid runs to the edges of the window', () => {
    try {
      for (const [width, height, given, side] of [
        // From edge to edge of a phone.
        [360, 740, { gap: 'pip' }, gutter.narrow],
        [430, 932, { gap: 'pip' }, gutter.regular],
        [430, 932, { form: 'squares' }, gutter.regular],
        // Inside the gutter already: as wide as the cells, whose slot is half a gap.
        [430, 932, { gap: 'x2' }, space.x2 / 2],
        [1440, 900, { gap: 'x2' }, space.x2 / 2],
      ] as const) {
        setViewport(width, height);
        const { gap: dropped, ...state } = STATES.moreFailed;
        expect(dropped).toBeDefined();
        const grid = draw({ ...state, ...given }, width);
        const line = within(grid).getByRole('alert').parentElement;
        expect(line?.style.paddingLeft, JSON.stringify([width, given])).toBe(`${String(side)}px`);
      }
    } finally {
      setViewport(1024, 768);
    }
  });

  it('renders the hover state', () => {
    for (const theme of ['light', 'dark'] as const) {
      const grid = draw(STATES.hover, 360, { theme }, PREVIEW.hover);
      const cells = cellsOf(grid, STATES.hover);
      expect(cells).toHaveLength(6);
      for (const cell of cells) {
        // Each cell draws the one outline of a cell under a pointer, in the text's color.
        const outlines = outlinesIn(cell);
        expect(outlines).toHaveLength(1);
        expect(outlines[0]?.style.borderTopColor).toBe(written(color[theme].text));
        // Nothing is pressed: the content is where it rests.
        expect(AT_REST).toContain(frameOf(cell).style.transform);
      }
    }
  });

  it('renders the pressed state', () => {
    const grid = draw(STATES.pressed, 360, {}, PREVIEW.pressed);
    const cells = cellsOf(grid, STATES.pressed);
    expect(cells).toHaveLength(6);
    for (const cell of cells) {
      // Each cell's content is where a press moves it, and no outline is drawn.
      expect(frameOf(cell).style.transform).toBe(`scale(${String(motion.scale.press)})`);
      expect(outlinesIn(cell)).toHaveLength(0);
    }
  });

  it('has a label and a role', () => {
    // Each cell is a link named by its alt text, canvas or row card alike.
    for (const width of [360, 359]) {
      const grid = draw(STATES.explore, width);
      const links = within(grid).getAllByRole('link');
      expect(links, String(width)).toHaveLength(6);
      cellsOf(grid, STATES.explore).forEach((cell, index) => {
        const given = STATES.explore.cells[index];
        expect(cell.getAttribute('role'), String(width)).toBe('link');
        expect(cell.getAttribute('href'), String(width)).toBe(given?.href);
        if (width === 360) {
          expect(cell.getAttribute('aria-label')).toBe(given?.altText);
        }
      });
    }
    // The canvas itself says nothing: the cell carries the alt text.
    for (const svg of thumbnailsIn(draw(STATES.explore, 360))) {
      expect(svg.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const grid = draw(props, 360);
      expect(props.testID, state).toMatch(TEST_ID);
      expect(grid.getAttribute('data-testid'), state).toBe(props.testID);
      // Each cell's press target: `<testID>-<id>`. A grid that is loading draws none.
      for (const cell of props.status === 'loading' ? [] : props.cells) {
        const id = `${props.testID}-${cell.id}`;
        expect(id, state).toMatch(TEST_ID);
        expect(within(grid).getByTestId(id).getAttribute('role'), state).toBe('link');
      }
    }
  });

  it('respects reduced motion', () => {
    // Pressed, a canvas cell runs MO-press as a whole: the canvas and the link over it.
    const pressed = draw(STATES.explore, 360, {}, { pressed: true });
    for (const cell of cellsOf(pressed, STATES.explore)) {
      expect(frameOf(cell).style.transform).toBe(`scale(${String(motion.scale.press)})`);
    }
    // Pressed under reduced motion, a cell's content does not move, as a canvas or as a row card.
    for (const width of [360, 359]) {
      const grid = draw(STATES.explore, width, { reducedMotion: true }, { pressed: true });
      for (const cell of cellsOf(grid, STATES.explore)) {
        const whole = width === 360 ? frameOf(cell) : cell;
        for (const part of [whole, ...whole.querySelectorAll<HTMLElement>('*')]) {
          expect(AT_REST, String(width)).toContain(part.style.transform);
        }
      }
    }
    // A photo cell moves its content the same way, and not at all under reduced motion.
    const photos = draw(STATES.photosTwo, 360, {}, { pressed: true });
    for (const cell of cellsOf(photos, STATES.photosTwo)) {
      expect(photoBoxOf(cell).parentElement?.style.transform).toBe(
        `scale(${String(motion.scale.press)})`,
      );
    }
    const still = draw(STATES.photosTwo, 360, { reducedMotion: true }, { pressed: true });
    for (const cell of cellsOf(still, STATES.photosTwo)) {
      for (const part of [cell, ...cell.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST).toContain(part.style.transform);
      }
    }
    // A photo fades in over its flat color; under reduced motion the fade is the short one.
    draw(STATES.photosTwo, 360);
    expect(photo('fixture-post-1-photo')['transition']).toBe(motion.duration.photoFade);
    draw(STATES.photosTwo, 360, { reducedMotion: true });
    expect(photo('fixture-post-1-photo')['transition']).toBe(motion.duration.fade);
    // Loading pulses as one skeleton per block group, never a shimmer; under reduced motion the
    // skeletons stand still.
    const loading = draw(STATES.loading, 360, { reducedMotion: true });
    for (const part of loading.querySelectorAll<HTMLElement>('*')) {
      expect(part.style.animationName).toBe('');
    }
  });

  it('shows not known yet', () => {
    // An office that knows nothing: its alt text says so in words, its row card has a line less.
    const canvas = draw(STATES.allUnknown, 360);
    for (const cell of cellsOf(canvas, STATES.allUnknown)) {
      expect(cell.getAttribute('aria-label')).toContain(UNKNOWN);
      expect(thumbnailsIn(frameOf(cell))).toHaveLength(1);
    }
    const narrow = draw(STATES.allUnknown, 359);
    for (const cell of cellsOf(narrow, STATES.allUnknown)) {
      expect(within(cell).getByText('Fixture Alder, ZZ')).toBeDefined();
      expect(cell.textContent).not.toMatch(/not known yet/iu);
      // It keeps the line's room, so it stands as high as a row with a deadline.
      expect(
        within(cell).getByText('\u00a0', { trim: false, collapseWhitespace: false }),
      ).toBeDefined();
    }
  });

  it('canvas cells', () => {
    const grid = draw(STATES.explore, 360);
    const cells = cellsOf(grid, STATES.explore);
    expect(cells).toHaveLength(6);
    cells.forEach((cell, index) => {
      const given = STATES.explore.cells[index];
      expect(cell.getAttribute('data-testid')).toBe(
        `gallery.media-grid-explore-${given?.id ?? ''}`,
      );
      expect(cell.getAttribute('aria-label')).toBe(given?.altText);
      // The fixture thumbnail, cloned at the cell's width: 179, never rounded.
      const [svg, ...more] = thumbnailsIn(frameOf(cell));
      expect(more).toHaveLength(0);
      expect(svg?.getAttribute('width')).toBe('179');
      // The 4:5 box the thumbnail fills.
      const box = svg?.parentElement;
      expect(box?.style.width).toBe('179px');
      expect(['0.8', '0.8 / 1']).toContain(box?.style.aspectRatio);
    });
    // A canvas takes one column: the list is asked for no span wider.
    expect(spans()).toEqual([1, 1, 1, 1, 1, 1]);
    // In the results column, 8 apart: 240.
    const results = draw(STATES.results, 488);
    for (const cell of cellsOf(results, STATES.results)) {
      expect(thumbnailsIn(frameOf(cell))[0]?.getAttribute('width')).toBe('240');
    }
  });

  it('row cards under 179', () => {
    const grid = draw(STATES.explore, 359);
    expect(thumbnailsIn(grid)).toHaveLength(0);
    const cells = cellsOf(grid, STATES.explore);
    expect(cells).toHaveLength(6);
    cells.forEach((cell, index) => {
      const given = STATES.explore.cells[index];
      // C-SharedItemCard: a link named by its title and lines.
      expect(cell.getAttribute('role')).toBe('link');
      expect(cell.getAttribute('aria-label')).toBe(
        [given?.row.title, ...(given?.row.lines ?? [])].join('. '),
      );
    });
    // Each spans every column, on a line of its own.
    expect(spans()).toEqual([2, 2, 2, 2, 2, 2]);
    // Three columns in the results column: row cards on every screen.
    draw(STATES.threeColumns, 488);
    expect(thumbnailsIn(screen.getByTestId(STATES.threeColumns.testID))).toHaveLength(0);
    expect(spans()).toEqual([3, 3, 3, 3, 3, 3]);
    // 179 exactly holds its canvas.
    expect(thumbnailsIn(draw(STATES.threeColumns, 541))).toHaveLength(6);
  });

  it('a heading stands across the whole grid, over tiles and over row cards', () => {
    const [first, second, third] = STATES.explore.cells;
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error('the fixture has too few cells');
    }
    const words = 'More offices in Fixture State';
    const cells = [
      first,
      second,
      { kind: 'heading', id: 'phase-state', text: words },
      third,
    ] as const;
    const grid = draw({ ...STATES.explore, cells }, 360);
    const heading = within(grid).getByRole('heading', { name: words, level: 2 });
    expect(spans()).toEqual([1, 1, 2, 1]);
    // It is no cell: nothing of it can be pressed, and what follows it stands after it.
    expect(heading.closest('a, button')).toBeNull();
    expect(within(grid).getAllByRole('link')).toHaveLength(3);
    const after = within(grid).getByTestId(`${STATES.explore.testID}-${third.id}`);
    expect(heading.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    draw({ ...STATES.explore, cells }, 359);
    expect(spans()).toEqual([2, 2, 2, 2]);
  });

  it('a hidden grid keeps its cells', () => {
    const grid = draw(STATES.explore, 360);
    expect(thumbnailsIn(grid)).toHaveLength(6);
    // Under a pushed screen on the web the grid is not displayed and measures nothing.
    const onLayout = views.props.findLast(
      (each) => each['testID'] === STATES.explore.testID && typeof each['onLayout'] === 'function',
    )?.['onLayout'];
    if (typeof onLayout !== 'function') {
      throw new Error('the grid is not laid out');
    }
    act(() => {
      onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 0, height: 0 } } });
    });
    const after = screen.getByTestId(STATES.explore.testID);
    expect(thumbnailsIn(after)).toHaveLength(6);
    for (const svg of thumbnailsIn(after)) {
      expect(svg.getAttribute('width')).toBe('179');
    }
    expect(spans()).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('loading', () => {
    const grid = draw(STATES.loading, 360);
    const skeletons = within(grid).getAllByRole('progressbar');
    // Six cell skeletons, one cell wide each, in two columns.
    expect(skeletons).toHaveLength(6);
    for (const skeleton of skeletons) {
      expect(skeleton.style.width).toBe('179px');
    }
    // Where the cells would be narrow: three row skeletons.
    const narrow = draw(STATES.loadingNarrow, 360);
    const rows = within(narrow).getAllByRole('progressbar');
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.style.width).toBe('');
      expect(
        [...row.querySelectorAll<HTMLElement>('*')].some(
          (part) => part.style.minHeight === `${String(size.listRowMin)}px`,
        ),
      ).toBe(true);
    }
    // Before the grid knows its width it draws its root alone.
    cleanup();
    renderWithProviders(<MediaGrid {...STATES.loading} />);
    expect(screen.getByTestId(STATES.loading.testID).childElementCount).toBe(0);
  });

  it('the list keeps the room of a focus ring at each side beside a column, and none on a phone', () => {
    const room = rule.focus + rule.focusGap;
    const list = (): HTMLElement => screen.getByTestId(`${STATES.threeColumns.testID}-list`);
    const inset = (): unknown =>
      (flash.props.at(-1) as FlashListProps<unknown> | undefined)?.contentContainerStyle;
    for (const viewport of [
      [820, 1180],
      [1440, 900],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      draw(STATES.threeColumns, 889);
      // The scroller reaches that far past the cells on each side and its content is inset by the
      // same: the cells stand where they stood, and a ring at the grid's edge is drawn whole.
      expect(list().style.marginLeft, String(viewport[0])).toBe(`-${String(room)}px`);
      expect(list().style.marginRight, String(viewport[0])).toBe(`-${String(room)}px`);
      expect(inset(), String(viewport[0])).toEqual({ paddingHorizontal: room });
    }
    // A phone's grid runs to the window's edges: there is no room to take.
    setViewport(390, 844);
    draw(STATES.explore, 390);
    expect(screen.getByTestId(`${STATES.explore.testID}-list`).style.marginLeft).toBe('');
    expect(inset()).toBeUndefined();
    // The window the cases after this one draw in.
    setViewport(1024, 768);
  });

  it('the focus ring stands inside a cell where the grid touches the edges of the window', () => {
    /** How the cell that has the focus is ringed: inside it, over what it shows, or round it. */
    const ringOf = (state: Parameters<typeof draw>[0], width: number): string => {
      const [cell] = cellsOf(draw(state, width, {}, { focused: true }), state);
      if (cell === undefined) throw new Error('the grid draws no cell');
      if (outlinesIn(cell, rule.focus).length > 0) return 'inside';
      const parts = [cell, ...cell.querySelectorAll<HTMLElement>('*')];
      return parts.some((part) => part.style.outlineOffset === `${String(rule.focusGap)}px`)
        ? 'round'
        : 'none';
    };
    setViewport(390, 844);
    expect(ringOf(STATES.explore, 390)).toBe('inside');
    // One ring to a cell, and no line of the cell's own beside it.
    for (const cell of cellsOf(screen.getByTestId(STATES.explore.testID), STATES.explore)) {
      expect(outlinesIn(cell)).toHaveLength(0);
      const rings = outlinesIn(cell, rule.focus);
      expect(rings).toHaveLength(1);
      expect(rings[0]?.style.borderTopColor).toBe(written(color.light.focusRing));
    }
    expect(ringOf(STATES.explore, 358)).toBe('round');
    setViewport(1024, 768);
    expect(ringOf(STATES.explore, 390)).toBe('round');
  });

  it('the hover outline', () => {
    for (const preview of [{ hovered: true }, { focused: true }] as const) {
      for (const theme of ['light', 'dark'] as const) {
        const grid = draw(STATES.explore, 360, { theme }, preview);
        for (const cell of cellsOf(grid, STATES.explore)) {
          const outlines = outlinesIn(cell);
          expect(outlines, JSON.stringify(preview)).toHaveLength(1);
          const [outline] = outlines as [HTMLElement];
          // A 2-point rule inside the cell's own box, over nothing but the cell.
          expect(outline.style.borderTopColor).toBe(written(color[theme].text));
          expect(outline.style.top).toBe('0px');
          expect(outline.style.left).toBe('0px');
          expect(outline.style.right).toBe('0px');
          expect(outline.style.bottom).toBe('0px');
          expect(outline.style.pointerEvents).toBe('none');
          expect(cell.contains(outline)).toBe(true);
        }
      }
    }
    // An idle cell draws no outline.
    const idle = draw(STATES.explore, 360);
    expect(outlinesIn(idle)).toHaveLength(0);
    // A photo cell: the same rule, inside its own box, over the photo and under nothing.
    for (const preview of [{ hovered: true }, { focused: true }] as const) {
      const grid = draw(STATES.photosThree, 360, {}, preview);
      for (const cell of cellsOf(grid, STATES.photosThree)) {
        const outlines = outlinesIn(cell);
        expect(outlines, JSON.stringify(preview)).toHaveLength(1);
        const [outline] = outlines as [HTMLElement];
        expect(outline.style.borderTopColor).toBe(written(color.light.rule));
        expect(outline.style.pointerEvents).toBe('none');
        expect(outline.parentElement).toBe(photoBoxOf(cell));
        // It comes after the photo, so it is drawn over it, and moves nothing.
        expect(photoBoxOf(cell).lastElementChild).toBe(outline);
      }
    }
    expect(outlinesIn(draw(STATES.photosThree, 360))).toHaveLength(0);
  });

  it('says which cell the pointer or the focus is on, and when it has left', () => {
    const onCellHover = vi.fn<(id: string | null) => void>();
    draw({ ...STATES.explore, onCellHover }, 360);
    expect(onCellHover).not.toHaveBeenCalled();
    draw({ ...STATES.explore, onCellHover }, 360, {}, { focused: true });
    expect(onCellHover.mock.calls.map(([id]) => id)).toEqual(
      STATES.explore.cells.map((cell) => cell.id),
    );
    onCellHover.mockClear();
    cleanup();
    expect(onCellHover).toHaveBeenLastCalledWith(null);
  });

  it('outlines the marked canvas cells as a pointer does, and no other', () => {
    const [first] = STATES.explore.cells;
    if (first === undefined) throw new Error('no cell');
    const grid = draw({ ...STATES.explore, marked: [first.id] }, 488);
    const outlined = cellsOf(grid, STATES.explore).map((cell) => outlinesIn(cell).length);
    expect(outlined).toEqual(STATES.explore.cells.map((cell) => (cell.id === first.id ? 1 : 0)));
  });

  it('the link over the canvas', () => {
    for (const width of [360, 488]) {
      const grid = draw(STATES.explore, width);
      const cellWidth = mediaGridLayout({ width, columns: 2, gap: space.pip }).cellWidth;
      cellsOf(grid, STATES.explore).forEach((cell, index) => {
        const given = STATES.explore.cells[index];
        if (given === undefined) {
          throw new Error(`no cell ${String(index)}`);
        }
        const name = `${String(width)} ${given.id}`;
        // The link is named by the card's alt text, unchanged, and holds no text of its own.
        expect(cell.getAttribute('role'), name).toBe('link');
        expect(cell.getAttribute('aria-label'), name).toBe(given.altText);
        expect(cell.textContent, name).toBe('');
        expect(within(grid).getAllByRole('link', { name: given.altText }), name).toContain(cell);
        // It lies over the canvas, which is beside it and hidden from screen readers.
        const frame = frameOf(cell);
        const [svg] = thumbnailsIn(frame);
        expect(cell.contains(svg ?? null), name).toBe(false);
        expect(svg?.parentElement?.getAttribute('aria-hidden'), name).toBe('true');
        const over = cell.parentElement;
        expect(over?.style.position, name).toBe('absolute');
        for (const side of ['top', 'right', 'bottom', 'left'] as const) {
          expect(over?.style[side], `${name} ${side}`).toBe('0px');
        }
        // The link's box is the cell's: as wide, 4:5.
        const box = cell.firstElementChild as HTMLElement | null;
        expect(box?.style.width, name).toBe(`${String(cellWidth)}px`);
        expect(['0.8', '0.8 / 1'], name).toContain(box?.style.aspectRatio);
      });
    }
  });

  it('nothing over a cell', () => {
    for (const preview of [undefined, { hovered: true }] as const) {
      const grid = draw(STATES.explore, 360, {}, preview);
      for (const cell of cellsOf(grid, STATES.explore)) {
        const frame = frameOf(cell);
        const [svg] = thumbnailsIn(frame);
        if (svg === undefined) {
          throw new Error('the cell draws no thumbnail');
        }
        // Every word in the cell is the canvas's own: no badge, no count, no label over it.
        expect(frame.textContent).toBe(svg.textContent);
        // Outside the canvas: boxes only, no icon or picture; the link is the one anchor.
        const outside = [...frame.querySelectorAll<HTMLElement>('*')].filter(
          (part) => !svg.contains(part) && part !== cell,
        );
        for (const part of outside) {
          expect(part.tagName).toBe('DIV');
        }
        // In the link: its own box, and the outline alone when hovered.
        const drawn = [...cell.querySelectorAll<HTMLElement>('*')];
        expect(drawn).toHaveLength(preview === undefined ? 1 : 2);
        expect(outlinesIn(cell)).toHaveLength(preview === undefined ? 0 : 1);
      }
    }
  });

  it('photo cells are links', () => {
    const grid = draw(STATES.photosThree, 360);
    const { cellWidth } = mediaGridLayout({ width: 360, columns: 3, gap: space.pip });
    const links = within(grid).getAllByRole('link');
    expect(links).toHaveLength(9);
    const cells = cellsOf(grid, STATES.photosThree);
    expect(cells).toEqual(links);
    cells.forEach((cell, index) => {
      const given = STATES.photosThree.cells[index];
      if (given === undefined) {
        throw new Error(`no cell ${String(index)}`);
      }
      expect(cell.getAttribute('data-testid')).toBe(`gallery.media-grid-photos-three-${given.id}`);
      expect(cell.tagName).toBe('A');
      expect(cell.getAttribute('href')).toBe(given.href);
      expect(cell.getAttribute('aria-label')).toBe(given.alt);
      // A 4:5 cell of the grid's cell width, cropped to it, with the cell's own corners.
      const box = photoBoxOf(cell);
      expect(pointsOf(box.style.width)).toBeCloseTo(cellWidth, 2);
      expect(['0.8', '0.8 / 1']).toContain(box.style.aspectRatio);
      expect(box.style.overflow).toBe('hidden');
      expect(photo(given.image.key)).toMatchObject({
        source: { uri: given.image.url },
        contentFit: 'cover',
        alt: '',
        accessibilityLabel: '',
      });
      // No blurred placeholder is ever handed to the image library.
      expect(photo(given.image.key)['placeholder']).toBeUndefined();
      // The photo itself reaches no screen reader: the cell says its alt text.
      expect(cell.querySelector('[data-photo]')?.parentElement?.getAttribute('aria-hidden')).toBe(
        'true',
      );
    });
    // The ground is the photo's own flat color, and the well where it has none.
    expect(cells.slice(0, 4).map((cell) => photoBoxOf(cell).style.backgroundColor)).toEqual([
      written('#979695'),
      written('#ddd9d5'),
      written('#837e98'),
      written(color.light.well),
    ]);
    for (const theme of ['light', 'dark'] as const) {
      const bare = draw(STATES.photoNoBlurhash, 360, { theme });
      for (const cell of cellsOf(bare, STATES.photoNoBlurhash)) {
        expect(photoBoxOf(cell).style.backgroundColor).toBe(written(color[theme].well));
      }
    }
    // A photo takes one column at every width, and no canvas is drawn for it.
    draw(STATES.photosThree, 360);
    expect(spans()).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(thumbnailsIn(screen.getByTestId(STATES.photosThree.testID))).toHaveLength(0);
    // In the results column, 8 apart: 240.
    const results = draw(STATES.photosExpanded, 488);
    for (const cell of cellsOf(results, STATES.photosExpanded)) {
      expect(photoBoxOf(cell).style.width).toBe('240px');
    }
  });

  it('nothing over a photo cell', () => {
    for (const preview of [undefined, { hovered: true }] as const) {
      const grid = draw(STATES.photosThree, 360, {}, preview);
      for (const cell of cellsOf(grid, STATES.photosThree)) {
        // No word, no badge, no count, no icon: boxes alone, and the photo.
        expect(cell.textContent).toBe('');
        expect(cell.querySelector('svg')).toBeNull();
        const box = photoBoxOf(cell);
        // In the box: the photo's holder, and the outline alone when hovered.
        expect(box.childElementCount).toBe(preview === undefined ? 1 : 2);
        expect(box.querySelectorAll('[data-photo]')).toHaveLength(1);
        expect(outlinesIn(cell)).toHaveLength(preview === undefined ? 0 : 1);
      }
      expect(grid.textContent).toBe('');
    }
  });

  it('a photo of several slides and a video carry one mark at the corner', () => {
    const grid = draw(STATES.photosMarked, 360);
    const cells = cellsOf(grid, STATES.photosMarked);
    const drawn = cells.map((cell) => {
      const mark = photoBoxOf(cell).querySelector<HTMLElement>('[data-testid$="-mark"]');
      return mark;
    });
    expect(drawn.map((mark) => mark?.style.width ?? null)).toEqual([
      `${String(size.gridBadge)}px`,
      `${String(size.gridBadge)}px`,
      null,
    ]);
    const [slides, video] = drawn.map((mark) => mark?.querySelector('path')?.getAttribute('d'));
    expect(slides).not.toBe(video);
    // The link says the photo: the mark stands with the picture, out of the accessible name.
    expect(cells.map((cell) => cell.getAttribute('aria-label'))).toEqual(
      STATES.photosMarked.cells.map((cell) => cell.alt),
    );
  });

  it('photos stay cells beside row cards', () => {
    // Three columns in the results column: every cell is under 179.
    const grid = draw(STATES.mixedNarrow, 488);
    const { cellWidth, narrow } = mediaGridLayout({ width: 488, columns: 3, gap: space.pip });
    expect(narrow).toBe(true);
    expect(thumbnailsIn(grid)).toHaveLength(0);
    cellsOf(grid, STATES.mixedNarrow).forEach((cell, index) => {
      const given = STATES.mixedNarrow.cells[index];
      if (given === undefined) {
        throw new Error(`no cell ${String(index)}`);
      }
      expect(cell.getAttribute('role'), given.id).toBe('link');
      if (given.kind === 'canvas') {
        // C-SharedItemCard: a link named by its title and lines, with no photo.
        expect(cell.getAttribute('aria-label'), given.id).toBe(
          [given.row.title, ...given.row.lines].join('. '),
        );
        expect(cell.querySelector('[data-photo]'), given.id).toBeNull();
      } else {
        expect(cell.getAttribute('aria-label'), given.id).toBe(given.alt);
        expect(pointsOf(photoBoxOf(cell).style.width), given.id).toBeCloseTo(cellWidth, 2);
      }
    });
    // A row card takes a line of its own; a photo takes one column.
    expect(spans()).toEqual([3, 1, 1, 1, 3, 1, 1]);
    // Where the cells are wide enough the offices are canvases again.
    expect(thumbnailsIn(draw(STATES.mixedNarrow, 541))).toHaveLength(2);
    expect(spans()).toEqual([1, 1, 1, 1, 1, 1, 1]);
    // A grid of photos alone is cells at every width.
    draw(STATES.photosThree, 320);
    expect(spans()).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it('loading cells', () => {
    for (const width of [360, 488]) {
      const grid = draw(STATES.photosLoading, width);
      const { cellWidth, narrow } = mediaGridLayout({ width, columns: 3, gap: space.pip });
      // Narrow as they are, the cells of a grid of photos wait as cells: three lines of three.
      expect(narrow).toBe(true);
      const skeletons = within(grid).getAllByRole('progressbar');
      expect(skeletons).toHaveLength(9);
      for (const skeleton of skeletons) {
        expect(pointsOf(skeleton.style.width)).toBeCloseTo(cellWidth, 2);
      }
      expect(within(grid).queryByRole('link')).toBeNull();
      expect(grid.querySelector('[data-photo]')).toBeNull();
    }
  });

  it('squares stand as one shape', () => {
    setViewport(1440, 900);
    const grid = draw(STATES.squares, 630);
    const cells = cellsOf(grid, STATES.squares);
    expect(cells).toHaveLength(9);
    // Three to a row with the grid gap between them, each as high as it is wide.
    const side = mediaGridLayout({ width: 630, columns: 3, gap: size.gridGap }).cellWidth;
    const boxes = cells.map((cell) => {
      const box = cell.querySelector<HTMLElement>('[style*="aspect-ratio"]');
      if (box === null) throw new Error('the cell draws no box');
      return box;
    });
    for (const box of boxes) {
      expect(parseFloat(box.style.width)).toBeCloseTo(side);
      expect(['1', '1 / 1']).toContain(box.style.aspectRatio);
    }
    // Round only at the corners of the whole.
    const card = `${String(radius.card)}px`;
    expect(boxes[0]?.style.borderTopLeftRadius).toBe(card);
    expect(boxes[2]?.style.borderTopRightRadius).toBe(card);
    expect(boxes[6]?.style.borderBottomLeftRadius).toBe(card);
    expect(boxes[8]?.style.borderBottomRightRadius).toBe(card);
    expect(boxes[4]?.style.borderTopLeftRadius).toBe('0px');
    expect(boxes[0]?.style.borderBottomLeftRadius).toBe('0px');
  });

  it('a square never becomes a row card, and a phone draws it to the edges', () => {
    setViewport(390, 844);
    draw(STATES.squaresShortRow, 390);
    // An office is a cell here too, however narrow: three to a row at every width.
    expect(spans()).toEqual([1, 1, 1, 1, 1]);
    const [first] = cellsOf(draw(STATES.squares, 390), STATES.squares);
    const box = first?.querySelector<HTMLElement>('[style*="aspect-ratio"]');
    expect(box?.style.borderTopLeftRadius).toBe('0px');
  });

  it('what stands after the cells scrolls with them, once', () => {
    setViewport(390, 844);
    const after = createElement('div', { 'data-testid': 'after-the-cells' });
    const grid = draw({ ...STATES.squares, status: 'end', end: after }, 390);
    const drawn = screen.getAllByTestId('after-the-cells');
    expect(drawn).toHaveLength(1);
    const last = cellsOf(grid, STATES.squares).at(-1);
    expect(last?.compareDocumentPosition(drawn[0] as HTMLElement)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // While there are more cells to come it is not reached.
    draw({ ...STATES.squares, status: 'ready', end: after }, 390);
    expect(screen.queryByTestId('after-the-cells')).toBeNull();
  });

  it('the corners of a grid whose last row is not full', () => {
    const at = (index: number): object =>
      squareCorners({ index, count: 5, columns: 3, radius: radius.card });
    expect(at(3)).toMatchObject({ borderBottomLeftRadius: radius.card });
    // The last corner of the shape is empty, so no cell rounds it.
    expect(at(4)).toMatchObject({ borderBottomRightRadius: 0 });
    expect(at(2)).toMatchObject({ borderTopRightRadius: radius.card, borderBottomRightRadius: 0 });
  });

  it('fixtures match the builders', () => {
    for (const state of ['explore', 'allUnknown'] as const) {
      for (const cell of STATES[state].cells) {
        const id = cell.id.replace(/-[ab]$/, '');
        const office = Object.values(OFFICE_FIXTURES).find((each) => each.id === id);
        if (office === undefined) {
          throw new Error(`no fixture office ${id}`);
        }
        const name = `${state} ${cell.id}`;
        expect(cell.altText, name).toBe(
          runAgainstAltText({ office, featuredPerson: null, lastResult: null }, t, ctx),
        );
        expect(cell.href, name).toBe(`/office/${office.slug}`);
        const built = presentRowCard(office, t, ctx);
        const { testID: _testID, leading, ...row } = cell.row;
        const { leading: builtLeading, ...builtRow } = built;
        expect(row, name).toEqual(builtRow);
        expect(isValidElement(leading) && leading.type === OfficeTile, name).toBe(true);
        expect(isValidElement(builtLeading) && builtLeading.type === OfficeTile, name).toBe(true);
        expect(leading.props, name).toEqual(builtLeading.props);
      }
    }
  });
});

// MO-grid-to-post: a photo cell as the source of the transition to its post. These cases run on
// the test's clock, which the page answers a measurement on, and set the window the transition
// reads, which stays for the rest of the file, so they come last.
describe('MediaGrid as a source of the transition to a post', () => {
  /** Where the page draws the first cell of a three-column grid on a phone. */
  const CELL_FRAME = { x: 0, y: 200, width: 118.67, height: 148.33 };

  /** A phone's window: the cell's frame is inside it. */
  const PHONE = { width: 390, height: 844 };

  const heroPush = vi.fn<(href: string) => void>();
  const heroRelease = vi.fn<(href: string) => void>();

  beforeEach(() => {
    heroPush.mockReset();
    heroRelease.mockReset();
    followed.hrefs.length = 0;
    setViewport(PHONE.width, PHONE.height);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Renders one grid under the transition's provider and lays it out `width` wide. */
  function drawInApp(props: MediaGridProps, width: number): HTMLElement {
    cleanup();
    views.props = [];
    flash.props = [];
    images.props = [];
    renderWithProviders(
      <HeroTransitionProvider
        push={heroPush}
        release={heroRelease}
        pathname="/explore"
        viewTransitionsSupported={false}
        runViewTransition={() => Promise.resolve('skipped')}
      >
        <MediaGrid {...props} />
      </HeroTransitionProvider>,
    );
    const onLayout = views.props.findLast(
      (each) => each['testID'] === props.testID && typeof each['onLayout'] === 'function',
    )?.['onLayout'];
    if (typeof onLayout !== 'function') {
      throw new Error(`the grid ${props.testID} is not laid out`);
    }
    act(() => {
      onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: width } } });
    });
    return screen.getByTestId(props.testID);
  }

  /** The first photo cell of a state, as the grid was given it. */
  function firstPhoto(
    props: MediaGridProps,
  ): Extract<MediaGridProps['cells'][number], { kind: 'photo' }> {
    const found = props.cells.find((cell) => cell.kind === 'photo');
    if (found === undefined) throw new Error('the state has no photo cell');
    return found;
  }

  /** Says where the page drew a cell's photo, for the measurement the transition asks for. */
  function placePhoto(cellTestID: string): HTMLElement {
    const source = screen.getByTestId(`${cellTestID}-hero`);
    source.getBoundingClientRect = () =>
      new DOMRect(CELL_FRAME.x, CELL_FRAME.y, CELL_FRAME.width, CELL_FRAME.height);
    return source;
  }

  /** Lets the measurement come back and the overlay be drawn: the page answers on the next turn. */
  function settle(): void {
    act(() => {
      vi.advanceTimersByTime(1);
    });
  }

  it('photo cells are hero sources', () => {
    const props = STATES.photosThree;
    const grid = drawInApp(props, 360);
    // Every photo cell holds the view the transition measures, under the cell's own id.
    for (const cell of props.cells) {
      const link = within(grid).getByTestId(`${props.testID}-${cell.id}`);
      expect(within(link).getByTestId(`${props.testID}-${cell.id}-hero`)).toBeTruthy();
    }
    const first = firstPhoto(props);
    const cellTestID = `${props.testID}-${first.id}`;
    placePhoto(cellTestID);
    const followedByBrowser = fireEvent.click(screen.getByTestId(cellTestID));
    settle();
    // The transition opened the post: once, with the cell's address, over the photo it drew.
    expect(screen.getByTestId('transition.overlay')).toBeTruthy();
    expect(heroPush.mock.calls).toEqual([[first.href]]);
    expect(first.href).toMatch(/^\/p\/[^/]+$/u);
    // The cell did not navigate as well: the link followed nothing, and the browser loads nothing.
    expect(followed.hrefs).toEqual([]);
    expect(followedByBrowser).toBe(false);
    expect(heroRelease).not.toHaveBeenCalled();

    // With no provider round the grid a cell is the link it always was, with nothing round its box.
    followed.hrefs.length = 0;
    const plain = draw(props, 360);
    expect(plain.querySelector('[data-testid$="-hero"]')).toBeNull();
    fireEvent.click(screen.getByTestId(cellTestID));
    settle();
    expect(followed.hrefs).toEqual([first.href]);
    expect(heroPush).toHaveBeenCalledTimes(1);
  });

  it("the overlay shows the cell's photo", () => {
    const props = STATES.photosThree;
    drawInApp(props, 360);
    const first = firstPhoto(props);
    const cellTestID = `${props.testID}-${first.id}`;
    placePhoto(cellTestID);
    images.props = [];
    fireEvent.click(screen.getByTestId(cellTestID));
    settle();
    const overlay = screen.getByTestId('transition.overlay');
    // One photo flies: the cell's own, from the address the cell shows it from.
    const flying = [...overlay.querySelectorAll<HTMLElement>('[data-photo]')];
    expect(flying).toHaveLength(1);
    expect(flying[0]?.getAttribute('data-photo')).toBe(first.image.key);
    expect(flying[0]?.getAttribute('data-uri')).toBe(first.image.url);
    // Cropped as the cell crops it, with no fade and no placeholder of its own.
    const drawn = images.props.filter(
      (each) => each['recyclingKey'] === first.image.key && each['transition'] === undefined,
    );
    expect(drawn.length).toBeGreaterThan(0);
    for (const each of drawn) {
      expect(each).toMatchObject({ source: { uri: first.image.url }, contentFit: 'cover' });
      expect(each['placeholder']).toBeUndefined();
    }
    // Nothing over the photo, and nothing round it: no word, no icon, no outline, no ground.
    expect(overlay.textContent).toBe('');
    expect(overlay.querySelector('svg')).toBeNull();
    expect(outlinesIn(overlay)).toHaveLength(0);
    for (const part of overlay.querySelectorAll<HTMLElement>('*')) {
      expect(part.style.backgroundColor).toBe('');
      expect(part.style.borderRadius).toBe('');
      expect(part.style.boxShadow).toBe('');
    }
    // The photo is laid out as large as the cell it left.
    const box = flying[0]?.parentElement;
    expect(pointsOf(box?.style.width ?? '')).toBeCloseTo(CELL_FRAME.width, 2);
    expect(pointsOf(box?.style.height ?? '')).toBeCloseTo(CELL_FRAME.height, 2);
  });

  it('canvas cells navigate as before', () => {
    const props = STATES.explore;
    const grid = drawInApp(props, 360);
    expect(thumbnailsIn(grid)).toHaveLength(props.cells.length);
    expect(grid.querySelector('[data-testid$="-hero"]')).toBeNull();
    const first = props.cells[0];
    if (first === undefined) throw new Error('the state has no cell');
    fireEvent.click(screen.getByTestId(`${props.testID}-${first.id}`));
    settle();
    expect(followed.hrefs).toEqual([first.href]);
    expect(heroPush).not.toHaveBeenCalled();
    expect(screen.queryByTestId('transition.overlay')).toBeNull();
  });

  it('row cards are not sources', () => {
    // Three columns on a phone: every cell is under the least width of a canvas.
    const props = STATES.threeColumns;
    const grid = drawInApp(props, 360);
    const { cellWidth, narrow } = mediaGridLayout({ width: 360, columns: 3, gap: space.pip });
    expect(cellWidth).toBeLessThan(size.canvasMinCell);
    expect(narrow).toBe(true);
    expect(grid.querySelector('[data-testid$="-hero"]')).toBeNull();
    const first = props.cells[0];
    if (first === undefined) throw new Error('the state has no cell');
    fireEvent.click(screen.getByTestId(`${props.testID}-${first.id}`));
    settle();
    expect(followed.hrefs).toEqual([first.href]);
    expect(heroPush).not.toHaveBeenCalled();
    expect(screen.queryByTestId('transition.overlay')).toBeNull();

    // Beside row cards the photos are sources still, and the row cards are not.
    const mixed = drawInApp(STATES.mixedNarrow, 488);
    for (const cell of STATES.mixedNarrow.cells) {
      const id = `${STATES.mixedNarrow.testID}-${cell.id}`;
      expect(within(mixed).queryByTestId(`${id}-hero`) !== null, cell.id).toBe(
        cell.kind === 'photo',
      );
    }
    // Neither is a cell that still loads.
    expect(drawInApp(STATES.photosLoading, 360).querySelector('[data-testid$="-hero"]')).toBeNull();
  });

  it('a photo cell keeps its link role and alt text', () => {
    const props = STATES.photosThree;
    const grid = drawInApp(props, 360);
    const { cellWidth } = mediaGridLayout({ width: 360, columns: 3, gap: space.pip });
    expect(within(grid).getAllByRole('link')).toHaveLength(props.cells.length);
    for (const given of props.cells) {
      const cell = within(grid).getByRole('link', { name: given.alt });
      expect(cell.getAttribute('data-testid')).toBe(`${props.testID}-${given.id}`);
      expect(cell.tagName).toBe('A');
      expect(cell.getAttribute('href')).toBe(given.href);
      // The view the transition measures holds the cell's 4:5 box and nothing else, and has no
      // size, room or ground of its own: the cell is drawn as it was.
      const source = within(cell).getByTestId(`${props.testID}-${given.id}-hero`);
      expect(source.childElementCount).toBe(1);
      for (const property of ['width', 'height', 'margin', 'padding', 'backgroundColor'] as const) {
        expect(source.style[property], property).toBe('');
      }
      expect(source.style.opacity).toBe('');
      const box = photoBoxOf(cell);
      expect(box.parentElement).toBe(source);
      expect(pointsOf(box.style.width)).toBeCloseTo(cellWidth, 2);
      expect(['0.8', '0.8 / 1']).toContain(box.style.aspectRatio);
      // The photo in the cell keeps its fade over the flat color.
      expect(photo(given.image.key)).toMatchObject({
        source: { uri: given.image.url },
        contentFit: 'cover',
        transition: motion.duration.photoFade,
      });
    }
    // Under a pointer the cell is outlined, inside its own box, as before.
    cleanup();
    renderWithProviders(
      <HeroTransitionProvider
        push={heroPush}
        release={heroRelease}
        pathname="/explore"
        viewTransitionsSupported={false}
        runViewTransition={() => Promise.resolve('skipped')}
      >
        <InteractionPreview state={{ hovered: true }}>
          <MediaGrid {...props} />
        </InteractionPreview>
      </HeroTransitionProvider>,
    );
    const onLayout = views.props.findLast(
      (each) => each['testID'] === props.testID && typeof each['onLayout'] === 'function',
    )?.['onLayout'] as ((event: unknown) => void) | undefined;
    act(() => {
      onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 360 } } });
    });
    for (const cell of cellsOf(screen.getByTestId(props.testID), props)) {
      expect(outlinesIn(cell)).toHaveLength(1);
      expect(photoBoxOf(cell).contains(outlinesIn(cell)[0] ?? null)).toBe(true);
    }
  });

  it('a modified press navigates as before', () => {
    const props = STATES.photosThree;
    drawInApp(props, 360);
    const first = firstPhoto(props);
    const cellTestID = `${props.testID}-${first.id}`;
    placePhoto(cellTestID);
    // The key that opens a link in a new tab: the press is the link's own.
    fireEvent.click(screen.getByTestId(cellTestID), { metaKey: true });
    settle();
    expect(followed.hrefs).toEqual([first.href]);
    expect(heroPush).not.toHaveBeenCalled();
    expect(screen.queryByTestId('transition.overlay')).toBeNull();
    // So is a press with another button.
    followed.hrefs.length = 0;
    fireEvent.click(screen.getByTestId(cellTestID), { button: 1 });
    settle();
    expect(followed.hrefs).toEqual([first.href]);
    expect(heroPush).not.toHaveBeenCalled();
  });
});
