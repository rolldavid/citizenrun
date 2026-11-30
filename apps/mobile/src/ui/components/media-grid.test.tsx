import { runAgainstAltText } from '@citizenrun/cards';
import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type * as FlashListModule from '@shopify/flash-list';
import { act, cleanup, screen, within } from '@testing-library/react';
import { createElement, isValidElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { presentRowCard } from '@/ui/present/present-row-card';
import { FIXTURE_NOW, OFFICE_FIXTURES } from '@/ui/present/office-summary.fixtures';
import { motion } from '@/ui/motion';
import { color, rule, size, space } from '@/ui/tokens';

import { MediaGrid, mediaGridLayout } from './media-grid';
import type { MediaGridProps } from './media-grid';
import { GROUND, PREVIEW, STATES } from './media-grid.fixtures';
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
function outlinesIn(part: HTMLElement): HTMLElement[] {
  return [...part.querySelectorAll<HTMLElement>('*')].filter(
    (each) =>
      each.style.position === 'absolute' && each.style.borderTopWidth === `${String(rule.tab)}px`,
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

  it('the fixtures hold the nine states', () => {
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
    // Each cell's row card carries the cell's own id.
    for (const state of STATE_NAMES) {
      for (const cell of ALL[state].cells) {
        expect(cell.row.testID, `${state} ${cell.id}`).toBe(`${ALL[state].testID}-${cell.id}`);
      }
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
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
      // Each cell's press target: `<testID>-<id>`.
      for (const cell of props.cells) {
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
    // Loading pulses as one skeleton per block group, never a shimmer; under reduced motion the
    // skeletons stand still.
    const loading = draw(STATES.loading, 360, { reducedMotion: true });
    for (const part of loading.querySelectorAll<HTMLElement>('*')) {
      expect(part.style.animationName).toBe('');
    }
  });

  it('shows not known yet', () => {
    // An office that knows nothing: its alt text and its row card say so in words.
    const canvas = draw(STATES.allUnknown, 360);
    for (const cell of cellsOf(canvas, STATES.allUnknown)) {
      expect(cell.getAttribute('aria-label')).toContain(UNKNOWN);
      expect(thumbnailsIn(frameOf(cell))).toHaveLength(1);
    }
    const narrow = draw(STATES.allUnknown, 359);
    for (const cell of cellsOf(narrow, STATES.allUnknown)) {
      expect(within(cell).getByText('Fixture Alder, ZZ · pay not known yet')).toBeDefined();
      expect(within(cell).getByText('filing deadline not known yet')).toBeDefined();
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

  it('the hover outline', () => {
    for (const preview of [{ hovered: true }, { focused: true }] as const) {
      for (const theme of ['light', 'dark'] as const) {
        const grid = draw(STATES.explore, 360, { theme }, preview);
        for (const cell of cellsOf(grid, STATES.explore)) {
          const outlines = outlinesIn(cell);
          expect(outlines, JSON.stringify(preview)).toHaveLength(1);
          const [outline] = outlines as [HTMLElement];
          // A 2-point rule inside the cell's own box, over nothing but the cell.
          expect(outline.style.borderTopColor).toBe(written(color[theme].rule));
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
