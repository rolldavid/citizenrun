import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, space } from '@/ui/tokens';

import { CommitteeTotals } from './committee-totals';
import type { CommitteeTotalsProps } from './committee-totals';
import { GROUND, PREVIEW, STATES } from './committee-totals.fixtures';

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

const STATE_NAMES = ['ready', 'unknown', 'empty'] as const;
const DRAWN = ['ready', 'unknown'] as const;
const PARTS = ['reported', 'shown', 'reach'] as const;

const ALL: Readonly<Record<StateName, CommitteeTotalsProps>> = STATES;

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

/** Renders one block in place of whatever was drawn before, and gives back its root. */
function draw(props: CommitteeTotalsProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<CommitteeTotals {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** True when `after` stands later on the page than `before`. */
function follows(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

describe('CommitteeTotals', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const state of DRAWN) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme });
          const name = `${state} ${theme} ${String(viewport[0])}`;
          const inside = within(root);
          expect(
            inside.getByRole('heading', { level: 2, name: fixture.title }),
            name,
          ).toBeDefined();
          // The three tables in their order, each under its caption in the label role.
          let last: Element | null = null;
          for (const part of PARTS) {
            const caption = inside.getByText(fixture[part].caption);
            expect(caption.style.fontSize, name).toBe('14px');
            expect(caption.style.color, name).toBe(written(color[theme].text));
            const table = inside.getByTestId(fixture.partTestIDs[part]);
            expect(follows(caption, table), name).toBe(true);
            if (last !== null) {
              expect(follows(last, caption), name).toBe(true);
            }
            last = table;
            for (const row of fixture[part].rows) {
              for (const cell of Object.values(row.cells)) {
                expect(table.textContent, name).toContain(cell.text ?? UNKNOWN);
              }
            }
          }
          // The note stands under the counts, in the secondary caption.
          const note = inside.getByText(fixture.reach.note);
          expect(note.style.fontSize, name).toBe('13px');
          expect(note.style.color, name).toBe(written(color[theme].textSecondary));
          expect(follows(inside.getByTestId(fixture.partTestIDs.reach), note), name).toBe(true);
          const tables = root.lastElementChild as HTMLElement;
          expect(tables.style.rowGap, name).toBe(`${String(space.x6)}px`);
          expect(tables.children, name).toHaveLength(3);
        }
        // With no row in any table nothing is drawn, the head and the note included.
        cleanup();
        renderWithProviders(<CommitteeTotals {...STATES.empty} />, { theme });
        expect(screen.queryByTestId(STATES.empty.testID), theme).toBeNull();
        expect(screen.queryByText(STATES.empty.title), theme).toBeNull();
        expect(screen.queryByText(STATES.empty.reach.note), theme).toBeNull();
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
      expect(ALL[state].testID, state).toBe(`gallery.committee-totals-${kebab(state)}`);
      for (const part of PARTS) {
        expect(ALL[state].partTestIDs[part], state).toBe(`${ALL[state].testID}-${part}`);
        expect(ALL[state][part].testID, state).toBe(ALL[state].partTestIDs[part]);
      }
    }
    expect(STATES.unknown.reported.rows[0].cells.line23.text).toBeNull();
    for (const part of PARTS) {
      expect(STATES.empty[part].rows, part).toHaveLength(0);
    }
    // Every count on a row a person could read as people is five or more, or a plain zero.
    for (const state of DRAWN) {
      for (const row of STATES[state].shown.rows) {
        expect(Number(row.cells.rows.text), state).toBeGreaterThanOrEqual(5);
      }
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    setViewport(...EXPANDED);
    for (const state of DRAWN) {
      const fixture = ALL[state];
      const root = draw(fixture);
      // Each table is named by its own caption. The reported totals have five columns, which
      // leave no column the room the unknown tag needs, so their rows are blocks at every width:
      // a list with the same name.
      for (const part of PARTS) {
        const role = fixture[part].columns.length > 4 ? 'list' : 'table';
        const table = within(root).getByRole(role, { name: fixture[part].caption });
        expect(table.getAttribute('data-testid'), `${state} ${part}`).toBe(
          fixture.partTestIDs[part],
        );
      }
      expect(fixture.reported.columns, state).toHaveLength(5);
      expect(within(root).getAllByRole('table'), state).toHaveLength(2);
      expect(within(root).getAllByRole('heading'), state).toHaveLength(1);
    }
  });

  it('has a testID', () => {
    for (const state of DRAWN) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
    }
    // The screen's ids reach the tables whatever id each table's own props carry.
    const named = draw({
      ...STATES.ready,
      partTestIDs: {
        reported: 'committee.totals-reported',
        shown: 'committee.totals-shown',
        reach: 'committee.reach',
      },
      testID: 'committee.totals',
    });
    for (const id of ['committee.totals-reported', 'committee.totals-shown', 'committee.reach']) {
      expect(id).toMatch(TEST_ID);
      expect(within(named).getAllByTestId(id)).toHaveLength(1);
    }
    expect(within(named).queryByTestId(STATES.ready.reported.testID)).toBeNull();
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

  it('44-point targets', () => {
    // The tables open nothing and sort nothing: there is no target at either width.
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const state of DRAWN) {
        const root = draw(ALL[state]);
        expect(
          root.querySelectorAll('[role="button"], [role="link"], a, button'),
          `${state} ${String(viewport[0])}`,
        ).toHaveLength(0);
      }
    }
  });

  it('130% text', () => {
    setViewport(...COMPACT);
    const root = draw(STATES.ready, { textScale: 1.3 });
    for (const node of root.querySelectorAll<HTMLElement>('[dir="auto"]')) {
      expect(node.style.height).toBe('');
      expect(node.style.maxHeight).toBe('');
      expect(node.style.cssText).not.toContain('line-clamp');
    }
    const note = within(root).getByText(STATES.ready.reach.note);
    expect(parseFloat(note.style.fontSize)).toBeCloseTo(13 * 1.3);
  });

  it('shows not known yet', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const root = draw(STATES.unknown);
      const reported = within(root).getByTestId(STATES.unknown.partTestIDs.reported);
      // Both reported lines and both of their dates: the tag, never a zero.
      expect(within(reported).getAllByText(UNKNOWN), String(viewport[0])).toHaveLength(4);
      expect(reported.textContent, String(viewport[0])).not.toContain('$0');
      // A zero the committee did report stays a zero.
      const ready = draw(STATES.ready);
      expect(within(ready).getByTestId(STATES.ready.partTestIDs.reported).textContent).toContain(
        '$0',
      );
      expect(within(ready).queryByText(UNKNOWN)).toBeNull();
    }
  });

  it('about', () => {
    setViewport(...EXPANDED);
    const { shown } = STATES.ready;
    const [first, ...rest] = shown.rows;
    const root = draw({
      ...STATES.ready,
      shown: {
        ...shown,
        rows: [{ ...first, cells: { ...first.cells, rows: { text: '61', about: true } } }, ...rest],
      },
    });
    const table = within(root).getByTestId(STATES.ready.partTestIDs.shown);
    const estimate = within(table).getByText('about 61');
    expect(estimate.style.color).toBe(written(color.light.text));
    expect(within(table).queryByText('61')).toBeNull();
  });

  it('adds no row, names no person and marks no row as first', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const fixture = STATES.ready;
      const root = draw(fixture);
      const name = String(viewport[0]);
      // As many rows as were given, in the order given, and no row of totals under them.
      for (const part of PARTS) {
        const table = within(root).getByTestId(fixture.partTestIDs[part]);
        const ids = fixture[part].rows.map((row) => `${fixture.partTestIDs[part]}-${row.id}`);
        const drawn = [...table.querySelectorAll('[data-testid]')]
          .map((node) => node.getAttribute('data-testid'))
          .filter((id) => id !== null && ids.includes(id));
        expect(drawn, `${part} ${name}`).toEqual(ids);
      }
      expect(root.textContent, name).not.toMatch(/\btotal\b/i);
      expect(root.querySelectorAll('img, svg, canvas'), name).toHaveLength(0);
      expect(root.querySelectorAll('[aria-sort]'), name).toHaveLength(0);
    }
    // A table with no row and no line for none is left out with its caption; the others stay.
    setViewport(...EXPANDED);
    const partial = draw({ ...STATES.ready, reach: STATES.empty.reach });
    expect(within(partial).queryByText(STATES.ready.reach.caption)).toBeNull();
    expect(within(partial).queryByText(STATES.ready.reach.note)).toBeNull();
    expect(within(partial).getByTestId(STATES.ready.partTestIDs.shown)).toBeDefined();
  });
});
