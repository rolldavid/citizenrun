import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, rule, size, space } from '@/ui/tokens';

import { MethodTable } from './method-table';
import type { MethodTableProps } from './method-table';
import { GROUND, PREVIEW, STATES } from './method-table.fixtures';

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

const STATE_NAMES = ['ready', 'withLinks', 'empty', 'unknown', 'about'] as const;

const ALL: Readonly<Record<StateName, MethodTableProps>> = STATES;

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const UNKNOWN = 'not known yet';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one table in place of whatever was drawn before, and gives back its root. */
function draw(props: MethodTableProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<MethodTable {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The words a value reads as: an estimate behind "about", and the tag's words for none. */
function wordsOf(value: { text: string | null; about: boolean }): string {
  return value.text === null ? UNKNOWN : value.about ? `about ${value.text}` : value.text;
}

describe('MethodTable', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme });
          const name = `${state} ${theme} ${String(viewport[0])}`;
          // Every value of every row is on the page, in the order the rows were given.
          for (const row of fixture.rows) {
            for (const column of fixture.columns) {
              const cell = row.cells[column.id];
              if (cell !== undefined) {
                expect(root.textContent, name).toContain(wordsOf(cell));
              }
            }
          }
          const ids = fixture.rows.map((row) => `${fixture.testID}-${row.id}`);
          const drawn = [...root.querySelectorAll('[data-testid]')]
            .map((node) => node.getAttribute('data-testid'))
            .filter((id) => id !== null && ids.includes(id));
          expect(drawn, name).toEqual(ids);
          if (fixture.rows.length === 0) {
            const line = within(root).getByText(fixture.empty ?? '');
            expect(line.style.fontSize, name).toBe('13px');
            expect(line.style.color, name).toBe(written(color[theme].textSecondary));
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.method-table-${kebab(state)}`);
    }
    expect(STATES.ready.columns.length).toBeGreaterThanOrEqual(3);
    expect(STATES.withLinks.columns).toHaveLength(2);
    expect(STATES.withLinks.rows.every((row) => row.href.startsWith('/committees/'))).toBe(true);
    expect(STATES.empty.rows).toHaveLength(0);
    expect(STATES.unknown.rows[0].cells.amount.text).toBeNull();
    expect(STATES.about.rows[0].cells.rows.about).toBe(true);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    setViewport(...EXPANDED);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      // The caption names the table for a screen reader, and each column has its header.
      expect(root.getAttribute('role'), state).toBe('table');
      expect(root.getAttribute('aria-label'), state).toBe(fixture.caption);
      expect(
        within(root)
          .getAllByRole('columnheader')
          .map((header) => header.textContent),
        state,
      ).toEqual(fixture.columns.map((column) => column.header));
    }
    setViewport(...COMPACT);
    // Drawn as blocks, the rows are a list with the same name.
    const blocks = draw(STATES.ready);
    expect(blocks.getAttribute('role')).toBe('list');
    expect(blocks.getAttribute('aria-label')).toBe(STATES.ready.caption);
  });

  it('has a testID', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const root = draw(fixture);
        expect(fixture.testID, state).toMatch(TEST_ID);
        expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
        // Every row carries the table's id and its own, in either form.
        for (const row of fixture.rows) {
          expect(
            within(root).getAllByTestId(`${fixture.testID}-${row.id}`),
            `${state} ${row.id} ${String(viewport[0])}`,
          ).toHaveLength(1);
        }
      }
    }
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    for (const reducedMotion of [true, false]) {
      const root = draw(STATES.ready, { reducedMotion });
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.transform).toBe('');
        expect(part.style.transition).toBe('');
        expect(part.style.animationName).toBe('');
      }
    }
  });

  it('a row that opens a page is named by all the words it shows', () => {
    setViewport(...EXPANDED);
    const table = draw(STATES.withLinks);
    for (const row of STATES.withLinks.rows) {
      const link = within(table).getByTestId(`${STATES.withLinks.testID}-${row.id}`);
      const name = `${row.cells.name.text} ${row.cells.basis.text}`;
      expect(within(table).getByRole('link', { name })).toBe(link);
    }
  });

  it('44-point targets', () => {
    // A row that opens a page is a full row of the table on a wide window.
    setViewport(...EXPANDED);
    const wide = draw(STATES.withLinks);
    for (const row of STATES.withLinks.rows) {
      const link = within(wide).getByTestId(`${STATES.withLinks.testID}-${row.id}`);
      expect(link.getAttribute('href')).toBe(row.href);
      const line = [link, ...link.querySelectorAll<HTMLElement>('*')].find(
        (part) => parseFloat(part.style.minHeight) >= size.target,
      );
      expect(line).toBeDefined();
    }
    // In a block the name is the link, and it keeps a target's height to itself.
    setViewport(...COMPACT);
    const linked: MethodTableProps = {
      ...STATES.ready,
      rows: STATES.ready.rows.map((row) => ({ ...row, href: `/committees/${row.id}` })),
    };
    const blocks = draw(linked);
    for (const row of linked.rows) {
      const link = within(blocks).getByTestId(`${linked.testID}-${row.id}`);
      expect(link.getAttribute('role')).toBe('link');
      expect(link.getAttribute('href')).toBe(row.href);
      const room = link.querySelector<HTMLElement>('[style*="min-height"]');
      expect(room?.style.minHeight).toBe(`${String(size.target)}px`);
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    setViewport(...COMPACT);
    const root = draw(STATES.ready, { textScale: 1.3 });
    // In a block nothing is cut: every line wraps and grows with the text.
    for (const node of root.querySelectorAll<HTMLElement>('[dir="auto"]')) {
      expect(node.style.height).toBe('');
      expect(node.style.maxHeight).toBe('');
      expect(node.style.cssText).not.toContain('line-clamp');
    }
    const name = within(root).getAllByText('2025-26')[0];
    expect(parseFloat(name?.style.fontSize ?? '0')).toBeCloseTo(14 * 1.3);
    // On a wide window a cell of words wraps inside its column too. Three columns keep the room
    // the larger tag needs; the fourth would not.
    setViewport(...EXPANDED);
    const three: MethodTableProps = { ...STATES.ready, columns: STATES.ready.columns.slice(0, 3) };
    const wide = draw(three, { textScale: 1.3 });
    expect(wide.getAttribute('role')).toBe('table');
    const words = within(wide).getByText('Independent spending, supporting');
    expect(words.style.cssText).not.toContain('line-clamp');
    expect(words.style.whiteSpace).not.toBe('nowrap');
    // And keeps room over and under it, so two rows of sentences never touch.
    expect(words.parentElement?.style.paddingTop).toBe(`${String(space.x2)}px`);
    expect(words.parentElement?.style.paddingBottom).toBe(`${String(space.x2)}px`);
  });

  it('shows not known yet', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const root = draw(STATES.unknown);
      // One tag for the amount nobody knows and one for the kind: never a zero, a dash or a blank.
      expect(within(root).getAllByText(UNKNOWN), String(viewport[0])).toHaveLength(2);
      expect(root.textContent, String(viewport[0])).not.toContain('$0');
      expect(root.textContent, String(viewport[0])).not.toMatch(/[—–]/);
      // A column a row leaves out is a value nobody knows as well.
      const [first] = STATES.ready.rows;
      const partial = draw({
        ...STATES.ready,
        rows: [{ id: first.id, cells: { period: first.cells.period, kind: first.cells.kind } }],
      });
      if (viewport === COMPACT) {
        expect(within(partial).getAllByText(UNKNOWN)).toHaveLength(2);
      }
    }
  });

  it('about', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const root = draw(STATES.about);
      // The estimate reads "about" and stands in the same color as every other value.
      const estimate = within(root).getByText('about 61');
      const exact = within(root).getByText('7');
      expect(estimate.style.color, String(viewport[0])).toBe(exact.style.color);
      expect(estimate.style.color, String(viewport[0])).toBe(written(color.light.text));
      expect(within(root).queryByText('61'), String(viewport[0])).toBeNull();
    }
  });

  it('draws five columns as blocks on a wide window, so no unknown tag is cut', () => {
    setViewport(...EXPANDED);
    // A committee's reported totals: a period, two amounts and the day each runs through.
    const reported: MethodTableProps = {
      caption: 'As the committee reported',
      columns: [
        { id: 'period', header: 'Period' },
        { id: 'line23', header: 'Contributions to committees', numeric: true },
        { id: 'through', header: 'Through' },
        { id: 'independent', header: 'Independent spending', numeric: true },
        { id: 'throughSpending', header: 'Spending through' },
      ],
      rows: [
        {
          id: '2026',
          cells: {
            period: { text: '2025-26', about: false },
            line23: { text: '$1,845,000', about: false },
            through: { text: 'Wednesday, September 30, 2026', about: false },
            independent: { text: null, about: false },
            throughSpending: { text: null, about: false },
          },
        },
      ],
      testID: 'gallery.method-table-reported',
    };
    // Five columns leave no column of a long-form page the room the unknown tag needs.
    expect(reported.columns.length * (size.target * 3 + space.x4)).toBeGreaterThan(size.longForm);
    const root = draw(reported);
    expect(root.getAttribute('role')).toBe('list');
    expect(root.getAttribute('aria-label')).toBe(reported.caption);
    expect(within(root).queryAllByRole('table')).toHaveLength(0);
    expect(within(root).queryAllByRole('columnheader')).toHaveLength(0);
    const block = within(root).getByTestId('gallery.method-table-reported-2026');
    // Each value stands beside its column's name, and each unknown one is a whole tag.
    for (const header of reported.columns.slice(1).map((column) => column.header)) {
      expect(within(block).getByText(header)).toBeTruthy();
    }
    expect(within(block).getByText('$1,845,000')).toBeTruthy();
    expect(within(block).getByText('Wednesday, September 30, 2026')).toBeTruthy();
    const tags = within(block).getAllByText(UNKNOWN);
    expect(tags).toHaveLength(2);
    for (const tag of tags) {
      expect(tag.style.cssText).not.toContain('line-clamp: 2');
      expect(tag.closest('[role="cell"]')).toBeNull();
    }
  });

  it('keeps a table only where every column has room for the unknown tag', () => {
    // Four columns fit a long-form column on a wide window.
    setViewport(...EXPANDED);
    expect(STATES.unknown.columns).toHaveLength(4);
    expect(draw(STATES.unknown).getAttribute('role')).toBe('table');
    // A window just past a phone's width leaves the column less room: the rows are blocks there.
    setViewport(640, 900);
    const narrow = draw(STATES.unknown);
    expect(narrow.getAttribute('role')).toBe('list');
    expect(within(narrow).getAllByText(UNKNOWN)).toHaveLength(2);
    // Two columns are a table at every width.
    expect(draw(STATES.withLinks).getAttribute('role')).toBe('table');
    setViewport(...COMPACT);
    expect(draw(STATES.withLinks).getAttribute('role')).toBe('table');
    // The tag grows with the text: at 130% four columns no longer hold it on a wide window.
    setViewport(...EXPANDED);
    const large = draw(STATES.unknown, { textScale: 1.3 });
    expect(large.getAttribute('role')).toBe('list');
    expect(within(large).getAllByText(UNKNOWN)).toHaveLength(2);
    expect(draw(STATES.unknown, { textScale: 1 }).getAttribute('role')).toBe('table');
  });

  it('blocks at compact', () => {
    setViewport(...COMPACT);
    const root = draw(STATES.ready);
    // Three columns or more on a phone: no table, and one block per row.
    expect(STATES.ready.columns.length).toBeGreaterThanOrEqual(3);
    expect(root.getAttribute('role')).not.toBe('table');
    expect(within(root).queryAllByRole('table')).toHaveLength(0);
    expect(within(root).queryAllByRole('columnheader')).toHaveLength(0);
    const blocks = within(root).getAllByRole('listitem');
    expect(blocks).toHaveLength(STATES.ready.rows.length);
    STATES.ready.rows.forEach((row, index) => {
      const block = within(root).getByTestId(`${STATES.ready.testID}-${row.id}`);
      expect(blocks[index]?.contains(block)).toBe(true);
      expect(block.style.paddingTop).toBe(`${String(space.x3)}px`);
      // The first value in the label role, then each other column as its header and its value.
      const name = within(block).getByText(row.cells.period.text);
      expect(name.style.fontSize).toBe('14px');
      for (const column of STATES.ready.columns.slice(1)) {
        expect(within(block).getByText(column.header)).toBeDefined();
      }
      expect(within(block).getByText(row.cells.amount.text).style.fontFamily).toBe(
        'PlusJakartaSans-Bold',
      );
    });
    // A soft rule stands between two blocks and nowhere else.
    const rules = [...root.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
      (part) => part.style.height === `${String(rule.hairline)}px`,
    );
    expect(rules).toHaveLength(STATES.ready.rows.length - 1);
    // Two columns stay a table on a phone.
    const narrow = draw(STATES.withLinks);
    expect(narrow.getAttribute('role')).toBe('table');
    // On a wide window the same rows are a table named by its caption.
    setViewport(...EXPANDED);
    const wide = draw(STATES.ready);
    expect(wide.getAttribute('role')).toBe('table');
    expect(wide.getAttribute('aria-label')).toBe(STATES.ready.caption);
    expect(within(wide).queryAllByRole('listitem')).toHaveLength(0);
    expect(within(wide).getAllByRole('row')).toHaveLength(STATES.ready.rows.length + 1);
  });

  it('a column of sentences reads from the left in a block', () => {
    setViewport(...COMPACT);
    const worded: MethodTableProps = {
      ...STATES.unknown,
      columns: STATES.unknown.columns.map((column) =>
        column.id === 'kind' ? { ...column, prose: true } : column,
      ),
    };
    for (const scale of [1, 1.3]) {
      const root = draw(worded, { textScale: scale });
      const block = within(root).getByTestId(`${worded.testID}-2026-direct`);
      const words = within(block).getByText("A committee's own contribution");
      // The words are read, so they take the weight and the edge of the page's other sentences.
      expect(words.style.fontFamily, String(scale)).toBe('PlusJakartaSans-Regular');
      expect(words.style.textAlign, String(scale)).not.toBe('right');
      expect(words.style.textAlign, String(scale)).not.toBe('end');
      expect(words.style.color).toBe(written(color.light.text));
      expect(within(block).getByText('Kind').style.color).toBe(written(color.light.textSecondary));
      // The column's name and the words stay apart where the page's text is read as one.
      expect(block.textContent).toContain("Kind A committee's own contribution");
      // A number keeps its weight, and a sentence nobody knows is still the tag.
      expect(within(block).getByText('61').style.fontFamily).toBe('PlusJakartaSans-Bold');
      expect(within(root).getAllByText(UNKNOWN)).toHaveLength(2);
    }
    // Where the columns fit, the table is the one it was.
    setViewport(...EXPANDED);
    const table = draw(worded).outerHTML;
    expect(draw(STATES.unknown).outerHTML).toBe(table);
  });

  it('no sort control', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const state of STATE_NAMES) {
        const root = draw(ALL[state]);
        const name = `${state} ${String(viewport[0])}`;
        // No button anywhere: a header sorts nothing and no row is ranked.
        expect(within(root).queryAllByRole('button'), name).toHaveLength(0);
        expect(root.querySelectorAll('button, [aria-sort]'), name).toHaveLength(0);
        expect(root.querySelectorAll('img, svg, canvas'), name).toHaveLength(0);
      }
    }
  });

  it('an empty table with no line for it draws nothing on a phone', () => {
    setViewport(...COMPACT);
    cleanup();
    const { empty: _empty, ...bare } = STATES.empty;
    renderWithProviders(<MethodTable {...bare} />);
    expect(screen.queryByTestId(bare.testID)).toBeNull();
  });
});
