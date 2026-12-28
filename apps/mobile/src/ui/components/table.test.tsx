import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useEffect } from 'react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { useActiveShortcuts } from '@/ui/shortcuts';
import type { ActiveShortcut } from '@/ui/shortcuts';
import { color, radius, rule, size, space, z } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { Table } from './table';
import type { TableProps } from './table';
import { GROUND, PREVIEW, STATES } from './table.fixtures';
import { Text } from './text';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['results', 'unknown', 'about', 'empty', 'wide', 'pressable'] as const;

const ALL: Readonly<Record<StateName, TableProps>> = STATES;

const COMPACT = [360, 740] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const CAPTION = 'Past results for Fixture Wren County Treasurer';
const UNKNOWN = 'not known yet';
const ROW_IDS = ['2023-general', '2019-general', '2015-general'] as const;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one table, in place of whatever was drawn before, and gives back its box. */
function draw(props: TableProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<Table {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The line of a row: the element that lays its cells side by side at a compact row's height. */
function lineOf(row: HTMLElement): HTMLElement {
  const line = [row, ...row.querySelectorAll<HTMLElement>('*')].find(
    (part) =>
      part.style.flexDirection === 'row' &&
      part.style.minHeight === `${String(size.listRowCompact)}px`,
  );
  if (line === undefined) {
    throw new Error('the row draws no line');
  }
  return line;
}

/** The focus bars drawn in a table: every drawing of the bar's width at the left edge. */
function barsOf(table: HTMLElement): HTMLElement[] {
  return [...table.querySelectorAll<HTMLElement>('*')].filter(
    (part) =>
      part.style.position === 'absolute' &&
      part.style.left === '0px' &&
      part.style.width === `${String(rule.active)}px`,
  );
}

function focus(element: HTMLElement): void {
  act(() => {
    element.focus();
  });
}

/**
 * Tells a view how wide it is, as the page does once it is laid out. jsdom lays nothing out, so
 * the handler the page keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function layOut(element: Element, width: number): void {
  const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
  if (typeof handler !== 'function') {
    throw new Error('the view listens for no layout');
  }
  act(() => {
    Reflect.apply(handler, element, [
      { nativeEvent: { layout: { x: 0, y: 0, width, height: 0 } } },
    ]);
  });
}

/** Lays a table out: its scroller in a box this wide, holding rows that wide. */
function layOutTable(table: HTMLElement, box: number, rows: number): HTMLElement {
  const scroller = table.firstElementChild as HTMLElement;
  layOut(scroller, box);
  layOut(scroller.firstElementChild as HTMLElement, rows);
  return scroller;
}

describe('Table', () => {
  it('leaves a value out where the page says beside the table that nobody knows it', () => {
    const props = {
      caption: 'Fixture results',
      testID: 'fixture.left-out',
      columns: [
        { id: 'year', header: 'Year' },
        { id: 'votes', header: 'Votes' },
        { id: 'turnout', header: 'Turnout' },
      ],
      rows: [
        { id: 'a', cells: { year: { text: '2024', about: false }, turnout: null } },
        {
          id: 'b',
          cells: {
            year: { text: '2022', about: false },
            votes: { text: '9', about: false },
            turnout: null,
          },
          onPress: () => undefined,
        },
      ],
    };
    // Stacked: the row has no line for it, and still says what nobody knows and the page does not.
    const stacked = draw({ ...props, reflow: true, expectedWidth: space.x12 });
    expect(within(stacked).queryByText('Turnout')).toBeNull();
    expect(within(stacked).getAllByText(UNKNOWN)).toHaveLength(1);
    // Side by side: its cell is empty, and the name of the row says nothing of it.
    const beside = draw(props);
    expect(within(beside).getAllByText(UNKNOWN)).toHaveLength(1);
    expect(screen.getByTestId('fixture.left-out-b').getAttribute('aria-label')).toBe('2022, 9');
  });

  it('renders every state', () => {
    setViewport(...COMPACT);
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const table = draw(ALL[state], { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const rows = within(table).getAllByRole('row');
          expect(rows, name).toHaveLength(ALL[state].rows.length + 1);
          // The column heads: eyebrow capitals over a rule of the text's own weight.
          const heads = within(table).getAllByRole('columnheader');
          expect(
            heads.map((head) => head.textContent),
            name,
          ).toEqual(ALL[state].columns.map((column) => column.header));
          for (const [index, head] of heads.entries()) {
            const words = head.querySelector<HTMLElement>('[dir]');
            expect(words?.style.textTransform, name).toBe('uppercase');
            expect(words?.style.fontFamily, name).toBe('PlusJakartaSans-Bold');
            // The first head stands further in, clear of the card's edge.
            expect(head.style.paddingLeft, name).toBe(
              `${String(index === 0 ? space.x4 : space.x2)}px`,
            );
          }
          const [head, ...body] = rows;
          const headLine = lineOf(head as HTMLElement);
          expect(headLine.style.borderBottomWidth, name).toBe('');
          expect(headLine.style.minHeight, name).toBe(`${String(size.listRowCompact)}px`);
          // No line under any row: each is at least as high as a compact list row.
          for (const row of body) {
            const line = lineOf(row);
            expect(line.style.borderBottomWidth, name).toBe('');
            expect(line.style.minHeight, name).toBe(`${String(size.listRowCompact)}px`);
          }
          // The table is one card.
          expect(table.style.borderRadius, name).toBe(`${String(radius.card)}px`);
          expect(table.style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(table.style.boxShadow, name).toBe(drawnShadow(theme, 'card'));
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the six states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.table-${kebab(state)}`);
      expect(ALL[state].caption, state).toBe(CAPTION);
    }
    expect(STATES.results.rows.map((row) => row.id)).toEqual([...ROW_IDS]);
    expect(STATES.results.rows[0].href).toBe('/dev/gallery');
    expect(STATES.empty.rows).toHaveLength(0);
    expect(STATES.wide.columns).toHaveLength(6);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const table = draw(ALL[state]);
      expect(screen.getByRole('table', { name: CAPTION }), state).toBe(table);
      // A row that opens something is named by all it prints, from its first cell on.
      for (const row of ALL[state].rows) {
        if (row.onPress === undefined && row.href === undefined) {
          continue;
        }
        const target = within(table).getByTestId(`${ALL[state].testID}-${row.id}`);
        expect(target.getAttribute('role'), state).toBe(row.href === undefined ? 'button' : 'link');
        expect(target.getAttribute('aria-label'), state).toBe(
          row.id === '2023-general'
            ? state === 'about'
              ? '2023 general, Carol Wynn, 61, about 2,100'
              : '2023 general, Carol Wynn, 61, 2,100'
            : row.id === '2019-general'
              ? '2019 general, Carol Wynn, 412, 1,874'
              : '2015 general, Luis Marrero, 38, 1,650',
        );
      }
    }
  });

  it('has a testID', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const table = draw(ALL[state]);
      expect(table.getAttribute('data-testid'), state).toMatch(TEST_ID);
      for (const target of table.querySelectorAll('a, [role="button"], [role="link"]')) {
        expect(target.getAttribute('data-testid'), state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    // A row cuts to its fill and never moves; the first column moves only with the scroll.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const table = draw(ALL[state], { reducedMotion });
        for (const target of table.querySelectorAll<HTMLElement>(
          '[role="button"], [role="link"]',
        )) {
          fireEvent.keyDown(target, { key: 'Enter' });
        }
        for (const part of [table, ...table.querySelectorAll<HTMLElement>('*')]) {
          expect(['', 'translateX(0px)'], state).toContain(part.style.transform);
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('shows not known yet', () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      const table = draw(STATES.unknown, { theme });
      const row = within(table).getByTestId('gallery.table-unknown-2023-general');
      const words = within(row).getByText(UNKNOWN);
      // The unknown tag, at full contrast, in the cell of the value nobody knows.
      expect(words.parentElement?.style.borderStyle).toBe('dashed');
      expect(words.style.color).toBe(written(color[theme].text));
      expect(within(row).getAllByRole('cell')[2]?.contains(words)).toBe(true);
      expect(within(table).getAllByText(UNKNOWN)).toHaveLength(1);
      for (const part of table.querySelectorAll<HTMLElement>('*')) {
        expect(part.style.opacity).toBe('');
      }
    }
    // An estimate says so.
    const about = draw(STATES.about);
    expect(within(about).getByText('about 2,100')).toBeTruthy();
  });

  it('roles and caption', () => {
    setViewport(...COMPACT);
    const table = draw(STATES.results);
    expect(screen.getByRole('table', { name: CAPTION })).toBe(table);
    expect(within(table).getAllByRole('columnheader')).toHaveLength(4);
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(4);
    // The head is a row of column heads; the rows of values stand in one group.
    expect(within(rows[0] as HTMLElement).getAllByRole('columnheader')).toHaveLength(4);
    const group = within(table).getByRole('rowgroup');
    expect(rows.slice(1).every((row) => row.parentElement === group)).toBe(true);
    // A row that opens nothing has one cell for each column.
    for (const row of rows.slice(2)) {
      expect(within(row).getAllByRole('cell')).toHaveLength(4);
      expect(row.getAttribute('tabindex')).toBeNull();
    }
    // A row that opens something is one target in one cell as wide as the table.
    const cells = within(rows[1] as HTMLElement).getAllByRole('cell');
    expect(cells).toHaveLength(1);
    expect(cells[0]?.getAttribute('aria-colspan')).toBe('4');
    const link = within(cells[0] as HTMLElement).getByRole('link', {
      name: '2023 general, Carol Wynn, 61, 2,100',
    });
    expect(link.getAttribute('href')).toBe('/dev/gallery');
    // A space stands between two cells, so the row's text reads as its name does.
    expect(link.textContent).toBe('2023 general Carol Wynn 61 2,100');
    expect(within(link).queryAllByRole('cell')).toHaveLength(0);
    // The caption is a name, not drawn words.
    expect(table.textContent).not.toContain(CAPTION);
  });

  it('numbers right-aligned and tabular', () => {
    setViewport(...COMPACT);
    const table = draw(STATES.results);
    const heads = within(table).getAllByRole('columnheader');
    expect(heads.map((head) => head.style.alignItems)).toEqual([
      'flex-start',
      'flex-start',
      'flex-end',
      'flex-end',
    ]);
    for (const number of ['61', '412', '38', '2,100', '1,874', '1,650']) {
      const words = within(table).getByText(number);
      expect(words.style.textAlign, number).toBe('right');
      expect(words.style.fontVariantNumeric, number).toBe('tabular-nums');
      expect(words.parentElement?.style.alignItems, number).toBe('flex-end');
    }
    for (const words of ['2019 general', 'Luis Marrero']) {
      const drawn = within(table).getByText(words);
      expect(drawn.style.textAlign, words).toBe('left');
      expect(drawn.style.fontVariantNumeric, words).toBe('');
      expect(drawn.parentElement?.style.alignItems, words).toBe('flex-start');
    }
    // A column that is only end-aligned keeps its own digits.
    const aligned = draw({
      ...STATES.results,
      columns: [
        { id: 'year', header: 'Year' },
        { id: 'winner', header: 'Winner', align: 'end' },
      ],
    });
    const winner = within(aligned).getByText('Luis Marrero');
    expect(winner.style.textAlign).toBe('right');
    expect(winner.style.fontVariantNumeric).toBe('');
  });

  it('cuts a cell at one line, and with larger text wraps it and lets the row grow', () => {
    const cells = ['2023 general', '2019 general', 'about 2,100'];
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const plain = draw(STATES.about);
      for (const words of cells) {
        const drawn = within(plain).getByText(words);
        expect(window.getComputedStyle(drawn).whiteSpace, words).toBe('nowrap');
      }
      const large = draw(STATES.about, { textScale: 1.3 });
      for (const words of cells) {
        const drawn = within(large).getByText(words);
        expect(window.getComputedStyle(drawn).whiteSpace, words).not.toBe('nowrap');
      }
      // The row is no fixed height: it grows with a cell of two lines.
      for (const row of within(large).getAllByRole('row')) {
        expect(row.style.height).toBe('');
        expect(row.style.maxHeight).toBe('');
        expect(row.style.minHeight).toBe(`${String(size.listRowCompact)}px`);
      }
      // A cell that may wrap keeps room above and below its words; at the default size, where it is
      // one line in a row of the least height, it has none to keep.
      const roomOf = (table: HTMLElement, words: string): string =>
        within(table).getByText(words).parentElement?.style.paddingTop ?? '';
      for (const words of cells) {
        expect(roomOf(large, words), words).toBe(`${String(space.x1)}px`);
        expect(within(large).getByText(words).parentElement?.style.paddingBottom, words).toBe(
          `${String(space.x1)}px`,
        );
        expect(roomOf(draw(STATES.about), words), words).toBe('');
      }
      // A column the caller keeps on one line stays cut at any text size.
      const kept = draw(
        {
          ...STATES.about,
          columns: STATES.about.columns.map((column) =>
            column.id === 'year' ? { ...column, singleLine: true } : column,
          ),
        },
        { textScale: 1.3 },
      );
      expect(window.getComputedStyle(within(kept).getByText('2023 general')).whiteSpace).toBe(
        'nowrap',
      );
      expect(window.getComputedStyle(within(kept).getByText('about 2,100')).whiteSpace).not.toBe(
        'nowrap',
      );
    }
  });

  it('a head of several lines stands clear of the rounded corners of the card', () => {
    const table = draw(STATES.results);
    for (const head of within(table).getAllByRole('columnheader')) {
      const { paddingTop, paddingBottom, paddingLeft } = getComputedStyle(head);
      expect(paddingBottom).toBe(paddingTop);
      // How far down the corner's curve still cuts at the edge of the words. The part of a point
      // over is the room a line keeps above its own letters.
      const across = radius.card - parseFloat(paddingLeft);
      const cut = radius.card - Math.sqrt(radius.card ** 2 - across ** 2);
      expect(parseFloat(paddingTop)).toBeGreaterThanOrEqual(Math.floor(cut));
    }
  });

  it('unknown and about cells', () => {
    setViewport(...COMPACT);
    const unknown = draw(STATES.unknown);
    const first = within(unknown).getByTestId('gallery.table-unknown-2023-general');
    expect(within(first).getAllByRole('cell')[2]?.textContent).toBe(UNKNOWN);
    // The other row's margin is known and is drawn as it is.
    const second = within(unknown).getByTestId('gallery.table-unknown-2019-general');
    expect(within(second).getAllByRole('cell')[2]?.textContent).toBe('412');
    const about = draw(STATES.about);
    const estimated = within(about).getByTestId('gallery.table-about-2023-general');
    expect(within(estimated).getAllByRole('cell')[3]?.textContent).toBe('about 2,100');
    expect(within(about).getByText('about 2,100').style.opacity).toBe('');
    // A cell the row does not give is a value nobody knows, and never a blank.
    const missing = draw({
      ...STATES.results,
      rows: [{ id: '2023-general', cells: { year: { text: '2023 general', about: false } } }],
    });
    expect(within(missing).getAllByText(UNKNOWN)).toHaveLength(3);
    // An element is drawn as given.
    const element = draw({
      ...STATES.results,
      rows: [
        {
          id: '2023-general',
          cells: {
            ...STATES.results.rows[0].cells,
            winner: <Text role="bodyStrong">Dana Okafor</Text>,
          },
        },
      ],
    });
    expect(within(element).getByText('Dana Okafor')).toBeTruthy();
  });

  it('arrow keys move row focus', () => {
    setViewport(...COMPACT);
    const onPress = vi.fn<(id: string) => void>();
    const table = draw({
      ...STATES.pressable,
      rows: STATES.pressable.rows.map((row) => ({
        ...row,
        onPress: () => {
          onPress(row.id);
        },
      })),
    });
    const [first, second, third] = ROW_IDS.map((id) =>
      within(table).getByTestId(`gallery.table-pressable-${id}`),
    ) as [HTMLElement, HTMLElement, HTMLElement];
    focus(first);
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(third);
    // At the last row the focus stays.
    fireEvent.keyDown(third, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(third);
    fireEvent.keyDown(third, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: 'ArrowUp' });
    fireEvent.keyDown(first, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(first);
    // The key moves the focus, not the page; with a modifier it is left alone.
    expect(fireEvent.keyDown(first, { key: 'ArrowDown' })).toBe(false);
    focus(first);
    expect(fireEvent.keyDown(first, { key: 'ArrowDown', metaKey: true })).toBe(true);
    expect(document.activeElement).toBe(first);
    // Enter opens the row with focus.
    focus(second);
    expect(onPress).not.toHaveBeenCalled();
    fireEvent.keyDown(second, { key: 'Enter' });
    fireEvent.keyUp(second, { key: 'Enter' });
    fireEvent.click(second);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledWith('2019-general');
  });

  it('arrow keys pass the rows that open nothing', () => {
    setViewport(...COMPACT);
    const table = draw({
      ...STATES.pressable,
      rows: [
        STATES.pressable.rows[0],
        { id: '2019-general', cells: STATES.pressable.rows[1].cells },
        STATES.pressable.rows[2],
      ],
    });
    const first = within(table).getByTestId('gallery.table-pressable-2023-general');
    const third = within(table).getByTestId('gallery.table-pressable-2015-general');
    focus(first);
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(third);
    fireEvent.keyDown(third, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(first);
  });

  it('the ring of the last row lies inside the corners of the card', () => {
    setViewport(...COMPACT);
    const table = draw(STATES.pressable);
    const targets = within(table).getAllByRole('button');
    const last = targets.at(-1);
    const corners = targets.map((target) => target.style.borderTopLeftRadius);
    const room = rule.focus + rule.focusGap;
    expect(corners.at(-1)).toBe(`${String(radius.card - room)}px`);
    expect(new Set(corners.slice(0, -1))).toEqual(new Set([`${String(radius.small)}px`]));
    // The card keeps as much room under it.
    const rowsBox = last?.closest<HTMLElement>('[role="rowgroup"]')?.parentElement;
    expect(rowsBox?.style.paddingBottom).toBe(`${String(room)}px`);
    // The bar of the focused row is cut to the same corners.
    const line = (): CSSStyleDeclaration | undefined =>
      (last?.firstElementChild as HTMLElement | null | undefined)?.style;
    expect(line()?.overflow).toBe('');
    if (last !== undefined) focus(last);
    expect(line()?.overflow).toBe('hidden');
    expect(line()?.borderTopLeftRadius).toBe(`${String(radius.card - room)}px`);
  });

  it('the focused row shows its bar', () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      const table = draw(STATES.pressable, { theme });
      expect(barsOf(table)).toHaveLength(0);
      const second = within(table).getByTestId('gallery.table-pressable-2019-general');
      focus(second);
      const bars = barsOf(table);
      expect(bars).toHaveLength(1);
      const bar = bars[0] as HTMLElement;
      // 4 points wide, in the text color, down the whole row, at its left edge.
      expect(second.contains(bar)).toBe(true);
      expect(bar.style.backgroundColor).toBe(written(color[theme].text));
      expect(bar.style.top).toBe('0px');
      expect(bar.style.bottom).toBe('0px');
      // The focused row stands over its neighbours.
      expect(second.closest<HTMLElement>('[role="row"]')?.style.zIndex).toBe(String(z.sticky));
      // The bar goes with the focus.
      const third = within(table).getByTestId('gallery.table-pressable-2015-general');
      fireEvent.keyDown(second, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(third);
      const moved = barsOf(table);
      expect(moved).toHaveLength(1);
      expect(third.contains(moved[0] as HTMLElement)).toBe(true);
      expect(second.closest<HTMLElement>('[role="row"]')?.style.zIndex).toBe('');
      act(() => {
        third.blur();
      });
      expect(barsOf(table)).toHaveLength(0);
    }
  });

  it('empty', () => {
    setViewport(...COMPACT);
    const table = draw(STATES.empty);
    // The head stays, with no row of values and no group for them.
    expect(within(table).getAllByRole('row')).toHaveLength(1);
    expect(within(table).getAllByRole('columnheader')).toHaveLength(4);
    expect(within(table).queryAllByRole('rowgroup')).toHaveLength(0);
    const words = within(table).getByText('No past results loaded yet.');
    expect(words.parentElement?.style.padding).toBe(`${String(space.cardPadding)}px`);
    const head = within(table).getAllByRole('row')[0] as HTMLElement;
    expect(head.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // With rows the element is not drawn; with neither, the head stands alone.
    const filled = draw({ ...STATES.results, empty: STATES.empty.empty });
    expect(within(filled).queryByText('No past results loaded yet.')).toBeNull();
    const bare = draw({
      columns: STATES.empty.columns,
      rows: [],
      caption: CAPTION,
      testID: STATES.empty.testID,
    });
    expect(bare.textContent).toBe('YearWinnerMarginVotes cast');
  });

  it('every row carries its test id', () => {
    setViewport(...COMPACT);
    const results = draw(STATES.results);
    for (const id of ROW_IDS) {
      const target = within(results).getByTestId(`gallery.table-results-${id}`);
      // On the link of the row that opens its election, and on the row's own view otherwise.
      expect(target.getAttribute('role'), id).toBe(id === '2023-general' ? 'link' : 'row');
    }
    const pressable = draw(STATES.pressable);
    for (const id of ROW_IDS) {
      const target = within(pressable).getByTestId(`gallery.table-pressable-${id}`);
      expect(target.getAttribute('role'), id).toBe('button');
    }
    for (const state of STATE_NAMES) {
      const table = draw(ALL[state]);
      const ids = [...table.querySelectorAll('[data-testid]')].map((part) =>
        part.getAttribute('data-testid'),
      );
      // The row's id follows the table's, with nothing between them.
      expect(ids, state).toEqual(ALL[state].rows.map((row) => `${ALL[state].testID}-${row.id}`));
      expect(
        ids.some((id) => id?.includes('-row-')),
        state,
      ).toBe(false);
    }
  });

  it('the first column is held', () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      const table = draw(STATES.wide, { theme });
      const rows = within(table).getAllByRole('row');
      for (const [place, row] of rows.entries()) {
        const [first, ...others] = [
          ...row.querySelectorAll<HTMLElement>('[role="columnheader"], [role="cell"]'),
        ];
        // The first cell moves with the sideways offset, over the others, on an opaque ground: the
        // card's surface under the heads, then every other row on the ground of the page.
        expect(first?.style.transform).toBe('translateX(0px)');
        expect(first?.style.backgroundColor).toBe(
          written(place % 2 === 1 ? color[theme].bg : color[theme].surface),
        );
        expect(first?.style.zIndex).toBe(String(z.sticky));
        // The whole line of a body row stands on that ground, not the held cell alone.
        if (place > 0) {
          expect(row.style.backgroundColor).toBe(first?.style.backgroundColor);
        }
        for (const other of others) {
          expect(other.style.transform).toBe('');
          expect(other.style.backgroundColor).toBe('');
        }
      }
    }
    // In a row that is one target, the first of its drawn cells is the one that is held.
    const pressable = draw(STATES.pressable);
    const target = within(pressable).getByTestId('gallery.table-pressable-2019-general');
    const held = [...target.querySelectorAll<HTMLElement>('*')].filter(
      (part) => part.style.transform === 'translateX(0px)',
    );
    expect(held).toHaveLength(1);
    expect(held[0]?.textContent).toBe('2019 general');
    // It is the second row of values, which stands on the card's own surface.
    expect(held[0]?.style.backgroundColor).toBe(written(color.light.surface));
    // The rows are as wide as the table's box at least, inside a scroller that goes sideways.
    const scroller = pressable.firstElementChild as HTMLElement;
    expect(window.getComputedStyle(scroller).overflowX).toBe('auto');
  });

  it('a table that scrolls sideways with no row to focus gives the keyboard a stop', () => {
    setViewport(...COMPACT);
    const headOf = (table: HTMLElement): HTMLElement =>
      within(table).getAllByRole('row')[0] as HTMLElement;
    for (const theme of ['light', 'dark'] as const) {
      const table = draw(STATES.wide, { theme });
      const head = headOf(table);
      // Before the page is laid out nothing is known to scroll.
      expect(head.getAttribute('tabindex')).toBeNull();
      // Six columns in a phone's width: the row of column heads, inside the scroller, takes focus,
      // so the arrow keys scroll the columns into view.
      const scroller = layOutTable(table, 328, 712);
      expect(head.getAttribute('tabindex')).toBe('0');
      expect(scroller.contains(head)).toBe(true);
      expect(window.getComputedStyle(scroller).overflowX).toBe('auto');
      // A table holds rows: nothing between it and them takes focus.
      expect(table.querySelectorAll('[tabindex]')).toHaveLength(1);
      expect(scroller.getAttribute('tabindex')).toBeNull();
      expect(head.getAttribute('role')).toBe('row');
      expect(table.style.outlineStyle).toBe('');
      focus(head);
      expect(document.activeElement).toBe(head);
      // The focus ring stands round the card, and the row draws none of its own.
      expect(table.style.outlineStyle).toBe('solid');
      expect(table.style.outlineWidth).toBe(`${String(rule.focus)}px`);
      expect(table.style.outlineOffset).toBe(`${String(rule.focusGap)}px`);
      expect(table.style.outlineColor).toBe(written(color[theme].focusRing));
      expect(table.style.borderRadius).toBe(`${String(radius.card)}px`);
      expect(head.style.outlineWidth).toBe('0px');
      act(() => {
        head.blur();
      });
      expect(table.style.outlineStyle).toBe('');
      // Wide enough for its columns, the table scrolls nothing and has no stop.
      layOutTable(table, 712, 712);
      expect(head.getAttribute('tabindex')).toBeNull();
      expect(head.style.outlineWidth).toBe('');
    }
    // Rows that open something are the stops, and the keyboard scrolls the table from them.
    const pressable = draw(STATES.pressable);
    layOutTable(pressable, 200, 712);
    expect(headOf(pressable).getAttribute('tabindex')).toBeNull();
    // A table whose columns fit has no stop either.
    const results = draw({
      ...STATES.results,
      rows: STATES.results.rows.map((row) => ({ id: row.id, cells: row.cells })),
    });
    layOutTable(results, 328, 328);
    expect(results.querySelectorAll('[tabindex]')).toHaveLength(0);
  });
});

/** Reports the shortcuts the registry lists each time they change. */
function ActiveProbe({ onList }: { onList: (list: readonly ActiveShortcut[]) => void }): null {
  const list = useActiveShortcuts();
  useEffect(() => {
    onList(list);
  }, [list, onList]);
  return null;
}

/** A key as the page hears it, outside a text field and with no modifier down. */
function pressKey(key: string): void {
  act(() => {
    linksFake.emitKey({
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      inTextField: false,
      preventDefault: () => undefined,
    });
  });
}

const KEYED_ID = 'probe.table';
const KEYED_COLUMNS = [
  { id: 'name', header: 'Name' },
  { id: 'count', header: 'Count', numeric: true },
] as const satisfies TableProps['columns'];

type KeyedRow = { id: string; opens: boolean };

/** Whether the screen passes the prop, passes null, or leaves it out. */
type KeyboardCase = 'given' | 'null' | 'absent';

const THREE_ROWS: readonly KeyedRow[] = [
  { id: 'a', opens: true },
  { id: 'b', opens: true },
  { id: 'c', opens: true },
];

const BOTH_KEYS = [
  { key: 'j', description: 'Next row' },
  { key: 'k', description: 'Previous row' },
] as const;

type Keyed = {
  table: () => HTMLElement;
  row: (id: string) => HTMLElement;
  /** The button that stands after the table. */
  outside: () => HTMLElement;
  /** The table's own entries in the list of shortcuts, and Enter's if anything holds it. */
  keys: () => readonly ActiveShortcut[];
  /** What the screen was told of the focused row, in order. */
  changes: (string | null)[];
  /** The rows that were opened, in order. */
  opened: string[];
  redraw: (rows: readonly KeyedRow[], keyboard: KeyboardCase) => void;
};

/** One table, a button after it and a probe of the registry, in place of whatever was drawn before. */
function drawKeyed(
  rows: readonly KeyedRow[],
  keyboard: KeyboardCase,
  more: Partial<TableProps> = {},
  options: RenderWithProvidersOptions = {},
): Keyed {
  cleanup();
  const changes: (string | null)[] = [];
  const opened: string[] = [];
  const lists: (readonly ActiveShortcut[])[] = [];
  const onList = (list: readonly ActiveShortcut[]): void => {
    lists.push(list);
  };
  const onFocusedRowChange = (rowId: string | null): void => {
    changes.push(rowId);
  };
  const tree = (now: readonly KeyedRow[], keys: KeyboardCase): JSX.Element => {
    const props: TableProps = {
      columns: KEYED_COLUMNS,
      rows: now.map(({ id, opens }) => ({
        id,
        cells: { name: { text: `Row ${id}`, about: false }, count: { text: '3', about: false } },
        ...(opens
          ? {
              onPress: () => {
                opened.push(id);
              },
            }
          : {}),
      })),
      caption: 'Rows to walk',
      testID: KEYED_ID,
      ...more,
      ...(keys === 'absent'
        ? {}
        : {
            keyboard:
              keys === 'null'
                ? null
                : { nextLabel: 'Next row', previousLabel: 'Previous row', onFocusedRowChange },
          }),
    };
    return (
      <>
        <Table {...props} />
        {createElement('button', { type: 'button', 'data-testid': 'probe.outside' })}
        <ActiveProbe onList={onList} />
      </>
    );
  };
  const view = renderWithProviders(tree(rows, keyboard), options);
  return {
    table: () => screen.getByTestId(KEYED_ID),
    row: (id) => screen.getByTestId(`${KEYED_ID}-${id}`),
    outside: () => screen.getByTestId('probe.outside'),
    keys: () =>
      (lists.at(-1) ?? []).filter(
        (entry) => entry.key === 'j' || entry.key === 'k' || entry.key === 'Enter',
      ),
    changes,
    opened,
    redraw: (now, keys) => {
      view.rerender(tree(now, keys));
    },
  };
}

describe('Table keyboard', () => {
  it('no keyboard prop, no keys', () => {
    setViewport(...COMPACT);
    const without = drawKeyed(THREE_ROWS, 'absent');
    expect(without.keys()).toEqual([]);
    pressKey('j');
    pressKey('k');
    expect(document.activeElement).toBe(document.body);
    // Focus still moves the bar, and nothing is told to anyone.
    focus(without.row('b'));
    expect(barsOf(without.table())).toHaveLength(1);
    expect(without.changes).toEqual([]);

    const off = drawKeyed(THREE_ROWS, 'null');
    expect(off.keys()).toEqual([]);
    pressKey('j');
    expect(document.activeElement).toBe(document.body);
    focus(off.row('b'));
    expect(off.changes).toEqual([]);

    // A screen that is no longer the one in front passes null, and the keys go.
    const on = drawKeyed(THREE_ROWS, 'given');
    expect(on.keys()).toEqual(BOTH_KEYS);
    on.redraw(THREE_ROWS, 'null');
    expect(on.keys()).toEqual([]);
    pressKey('j');
    expect(document.activeElement).toBe(document.body);
    on.redraw(THREE_ROWS, 'given');
    expect(on.keys()).toEqual(BOTH_KEYS);
  });

  it('J and K walk the rows', () => {
    setViewport(...COMPACT);
    const keyed = drawKeyed(THREE_ROWS, 'given');
    expect(keyed.keys()).toEqual(BOTH_KEYS);
    expect(keyed.changes).toEqual([]);
    pressKey('j');
    expect(document.activeElement).toBe(keyed.row('a'));
    pressKey('j');
    expect(document.activeElement).toBe(keyed.row('b'));
    pressKey('k');
    expect(document.activeElement).toBe(keyed.row('a'));
    // At the first row K does nothing.
    pressKey('k');
    expect(document.activeElement).toBe(keyed.row('a'));
    expect(keyed.changes).toEqual(['a', 'b', 'a']);
    // At the last row J does nothing; the letter counts in either case.
    pressKey('J');
    pressKey('J');
    expect(document.activeElement).toBe(keyed.row('c'));
    pressKey('j');
    expect(document.activeElement).toBe(keyed.row('c'));
    pressKey('K');
    expect(document.activeElement).toBe(keyed.row('b'));
    expect(keyed.changes).toEqual(['a', 'b', 'a', 'b', 'c', 'b']);
    // Nothing was opened on the way.
    expect(keyed.opened).toEqual([]);
  });

  it('K takes the first row when none has focus', () => {
    setViewport(...COMPACT);
    const keyed = drawKeyed(THREE_ROWS, 'given');
    pressKey('k');
    expect(document.activeElement).toBe(keyed.row('a'));
    expect(keyed.changes).toEqual(['a']);
  });

  it('rows that open nothing are skipped', () => {
    setViewport(...COMPACT);
    const keyed = drawKeyed(
      [
        { id: 'a', opens: true },
        { id: 'b', opens: false },
        { id: 'c', opens: true },
      ],
      'given',
    );
    pressKey('j');
    expect(document.activeElement).toBe(keyed.row('a'));
    pressKey('j');
    expect(document.activeElement).toBe(keyed.row('c'));
    pressKey('k');
    expect(document.activeElement).toBe(keyed.row('a'));
    expect(keyed.changes).toEqual(['a', 'c', 'a']);
  });

  it('Enter opens the focused row once', () => {
    setViewport(...COMPACT);
    const keyed = drawKeyed(THREE_ROWS, 'given');
    pressKey('j');
    pressKey('j');
    const second = keyed.row('b');
    expect(document.activeElement).toBe(second);
    // The key on the row is the row's own press, as a browser makes it of a focused button; the
    // page hears the same key and holds nothing for it.
    fireEvent.keyDown(second, { key: 'Enter' });
    pressKey('Enter');
    fireEvent.keyUp(second, { key: 'Enter' });
    fireEvent.click(second);
    expect(keyed.opened).toEqual(['b']);
    expect(keyed.keys()).toEqual(BOTH_KEYS);
    // The row keeps its focus, and the screen is told nothing more.
    expect(document.activeElement).toBe(second);
    expect(keyed.changes).toEqual(['a', 'b']);
  });

  it('the focused row draws its bar', () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      const keyed = drawKeyed(THREE_ROWS, 'given', {}, { theme });
      const table = keyed.table();
      expect(barsOf(table)).toHaveLength(0);
      pressKey('j');
      const bars = barsOf(table);
      expect(bars).toHaveLength(1);
      const bar = bars[0] as HTMLElement;
      // 4 points wide, in the text color, down the whole row, at its left edge.
      expect(keyed.row('a').contains(bar)).toBe(true);
      expect(keyed.row('b').contains(bar)).toBe(false);
      expect(bar.style.width).toBe(`${String(rule.active)}px`);
      expect(bar.style.backgroundColor).toBe(written(color[theme].text));
      expect(bar.style.top).toBe('0px');
      expect(bar.style.bottom).toBe('0px');
      // The focused row stands over its neighbours.
      expect(keyed.row('a').closest<HTMLElement>('[role="row"]')?.style.zIndex).toBe(
        String(z.sticky),
      );
      // The bar goes with the focus.
      pressKey('j');
      const moved = barsOf(table);
      expect(moved).toHaveLength(1);
      expect(keyed.row('b').contains(moved[0] as HTMLElement)).toBe(true);
      expect(keyed.row('a').closest<HTMLElement>('[role="row"]')?.style.zIndex).toBe('');
    }
  });

  it('leaving the table clears focus', () => {
    setViewport(...COMPACT);
    const keyed = drawKeyed(THREE_ROWS, 'given');
    pressKey('j');
    focus(keyed.outside());
    expect(keyed.changes).toEqual(['a', null]);
    expect(barsOf(keyed.table())).toHaveLength(0);
    // With no row focused the next key starts from the first row again.
    pressKey('j');
    expect(document.activeElement).toBe(keyed.row('a'));
    // Focus that leaves for nowhere clears it too.
    act(() => {
      keyed.row('a').blur();
    });
    expect(keyed.changes).toEqual(['a', null, 'a', null]);
  });

  it('focus that a pointer or Tab gives a row is told, and the keys go on from it', () => {
    setViewport(...COMPACT);
    const keyed = drawKeyed(THREE_ROWS, 'given');
    focus(keyed.row('b'));
    expect(keyed.changes).toEqual(['b']);
    pressKey('j');
    expect(document.activeElement).toBe(keyed.row('c'));
    // The arrow keys move the same focus.
    fireEvent.keyDown(keyed.row('c'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(keyed.row('b'));
    pressKey('k');
    expect(document.activeElement).toBe(keyed.row('a'));
    expect(keyed.changes).toEqual(['b', 'c', 'b', 'a']);
  });

  it('a focused row that leaves the table clears focus', () => {
    setViewport(...COMPACT);
    const keyed = drawKeyed(THREE_ROWS, 'given');
    pressKey('j');
    pressKey('j');
    expect(keyed.changes).toEqual(['a', 'b']);
    keyed.redraw(
      THREE_ROWS.filter((row) => row.id !== 'b'),
      'given',
    );
    expect(keyed.changes).toEqual(['a', 'b', null]);
    pressKey('j');
    expect(document.activeElement).toBe(keyed.row('a'));
    // A row that stops opening anything is no longer one the keys reach.
    keyed.redraw(
      [
        { id: 'a', opens: false },
        { id: 'c', opens: true },
      ],
      'given',
    );
    expect(keyed.changes).toEqual(['a', 'b', null, 'a', null]);
    pressKey('j');
    expect(document.activeElement).toBe(keyed.row('c'));
  });

  it('a screen that listens again hears where focus is', () => {
    setViewport(...COMPACT);
    const keyed = drawKeyed(THREE_ROWS, 'given');
    pressKey('j');
    expect(keyed.changes).toEqual(['a']);
    // While the screen is not the one in front, focus leaves the table unheard.
    keyed.redraw(THREE_ROWS, 'null');
    focus(keyed.outside());
    expect(keyed.changes).toEqual(['a']);
    keyed.redraw(THREE_ROWS, 'given');
    expect(keyed.changes).toEqual(['a', null]);
    // A row focused meanwhile is the one it hears of.
    keyed.redraw(THREE_ROWS, 'null');
    focus(keyed.row('c'));
    keyed.redraw(THREE_ROWS, 'given');
    expect(keyed.changes).toEqual(['a', null, 'c']);
    pressKey('k');
    expect(document.activeElement).toBe(keyed.row('b'));
  });

  it('no rows, no keys', () => {
    setViewport(...COMPACT);
    const empty = drawKeyed([], 'given');
    expect(empty.keys()).toEqual([]);
    pressKey('j');
    expect(document.activeElement).toBe(document.body);
    // Rows that open nothing give the keys nowhere to go either.
    const still = drawKeyed(
      [
        { id: 'a', opens: false },
        { id: 'b', opens: false },
      ],
      'given',
    );
    expect(still.keys()).toEqual([]);
    // The keys come with the first row that opens something.
    still.redraw(
      [
        { id: 'a', opens: false },
        { id: 'b', opens: true },
      ],
      'given',
    );
    expect(still.keys()).toEqual(BOTH_KEYS);
    pressKey('j');
    expect(document.activeElement).toBe(still.row('b'));
  });

  it('the keys walk the rows of a table drawn as cards', () => {
    setViewport(...COMPACT);
    const keyed = drawKeyed(THREE_ROWS, 'given', { reflow: true });
    // Narrower than its columns, the table stacks each row into a card of its own.
    layOutTable(keyed.table(), 150, 150);
    expect(keyed.table().getAttribute('role')).toBe('region');
    expect(keyed.keys()).toEqual(BOTH_KEYS);
    pressKey('j');
    expect(document.activeElement).toBe(keyed.row('a'));
    pressKey('j');
    expect(document.activeElement).toBe(keyed.row('b'));
    focus(keyed.outside());
    expect(keyed.changes).toEqual(['a', 'b', null]);
  });

  it('has the layout it keeps from its first drawing where the page knows its width', () => {
    setViewport(...COMPACT);
    const known = drawKeyed(THREE_ROWS, 'given', { reflow: true, expectedWidth: 150 });
    expect(known.table().getAttribute('role')).toBe('region');
    cleanup();
    // Its own box counts once it is measured.
    const roomy = drawKeyed(THREE_ROWS, 'given', { reflow: true, expectedWidth: 5000 });
    expect(roomy.table().getAttribute('role')).not.toBe('region');
    layOutTable(roomy.table(), 150, 150);
    expect(roomy.table().getAttribute('role')).toBe('region');
  });
});
