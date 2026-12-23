import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, rule, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { FIXTURE_CHROME_STRINGS } from './__fixtures__/feed-chrome';
import { pressOrder } from './__fixtures__/following-link';
import { DEADLINE_LEDGER_MAX_ROWS, DeadlineLedger } from './deadline-ledger';
import type { DeadlineLedgerProps } from './deadline-ledger';
import { GROUND, PREVIEW, STATES } from './deadline-ledger.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// The ledger draws nothing with it and loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('the ledger loads no asset');
  },
}));

// The router's link, standing in a test: it gives its child the anchor a browser would get and
// follows it after the child's own press, so a case reads where a row goes.
vi.mock('expo-router', async () => {
  const { FollowingLink } = await import('./__fixtures__/following-link');
  return { Link: FollowingLink };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = ['threeRows', 'fiveRows', 'sixGiven', 'oneDay', 'longNames'] as const;

const ALL: Readonly<Record<StateName, DeadlineLedgerProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const CAUTION = 'Confirm with your election office.';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
/** A closing date as a row writes it: the weekday, the month and the day. */
const DATED = /closes (Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d{1,2}/;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one ledger, in place of whatever was drawn before, and gives back its root. */
function draw(props: DeadlineLedgerProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<DeadlineLedger {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The rows a ledger draws, in order: every part named after the ledger but the ledger itself. */
function rowsOf(props: DeadlineLedgerProps): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[data-testid^="${props.testID}-"]`)];
}

/** The items a ledger draws of those it is given. */
function drawnOf(props: DeadlineLedgerProps): DeadlineLedgerProps['items'] {
  return props.items.slice(0, DEADLINE_LEDGER_MAX_ROWS);
}

/** The texts set in the numeral role under a part, in the order they are drawn. */
function numeralsIn(part: HTMLElement): HTMLElement[] {
  return [...part.querySelectorAll<HTMLElement>('[dir="auto"]')].filter(
    (text) => text.style.fontFamily === typography.numeralTitle.style.fontFamily,
  );
}

/** What moves as one when a row is pressed: the row's link and the day count drawn over it. */
function moverOf(row: HTMLElement): HTMLElement {
  const mover = row.parentElement;
  if (mover === null) {
    throw new Error('the row stands in nothing');
  }
  return mover;
}

/** The day count a row shows: the one numeral drawn over the row's link, and not in it. */
function countOf(row: HTMLElement): HTMLElement {
  const count = numeralsIn(moverOf(row)).find((text) => !row.contains(text));
  if (count === undefined) {
    throw new Error('the row draws no day count');
  }
  return count;
}

/** The room the link keeps for the day count: a copy of the tile, unseen. */
function roomOf(row: HTMLElement): HTMLElement {
  const room = numeralsIn(row)[0]?.parentElement?.parentElement;
  if (!(room instanceof HTMLElement)) {
    throw new Error('the link keeps no room for the day count');
  }
  return room;
}

/** The words of a sentence, as a person says them: letters and digits, in order. */
function said(sentence: string): string[] {
  return sentence
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');
}

afterEach(() => {
  pressOrder.length = 0;
});

describe('DeadlineLedger', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const root = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const rows = rowsOf(props);
          expect(rows, name).toHaveLength(drawnOf(props).length);
          for (const [place, item] of drawnOf(props).entries()) {
            const row = rows[place] as HTMLElement;
            // The count: a tabular numeral in the text color, in a column of 48 points on a tint.
            const count = countOf(row);
            expect(count.textContent, name).toBe(String(item.daysLeft));
            expect(count.style.color, name).toBe(written(color[theme].text));
            expect(count.style.fontVariant, name).toBe('tabular-nums');
            const column = count.parentElement as HTMLElement;
            expect(column.style.minWidth, name).toBe(`${String(size.dayColumn)}px`);
            expect(column.style.minHeight, name).toBe(`${String(size.dayColumn)}px`);
            expect(column.style.backgroundColor, name).toBe(written(color[theme].tintBlue));
            expect(column.style.borderRadius, name).toBe(`${String(radius.tile)}px`);
            // The link keeps a room of the same least size for it, with no fill of its own.
            const kept = roomOf(row).firstElementChild as HTMLElement;
            expect(kept.style.minWidth, name).toBe(`${String(size.dayColumn)}px`);
            expect(kept.style.minHeight, name).toBe(`${String(size.dayColumn)}px`);
            expect(kept.style.backgroundColor, name).toBe('');
            // The office over the line that carries its date; both wrap and neither is cut.
            const office = within(row).getByText(item.office);
            const line = within(row).getByText(item.line);
            expect(office.style.fontFamily, name).toBe(typography.label.style.fontFamily);
            expect(office.style.color, name).toBe(written(color[theme].text));
            expect(line.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
            expect(line.style.color, name).toBe(written(color[theme].textSecondary));
            for (const words of [office, line]) {
              expect(words.style.webkitLineClamp, name).toBe('');
              expect(words.style.whiteSpace, name).not.toBe('nowrap');
            }
            // No count stands without its date.
            expect(item.line, name).toMatch(DATED);
          }
          // No ring and no flag: the ledger holds no drawing at all.
          expect(root.querySelector('svg'), name).toBeNull();
          // No rule between the rows: each is a card, 8 from the next.
          for (const part of root.querySelectorAll<HTMLElement>('*')) {
            expect(part.style.height, name).not.toBe(`${String(rule.hairline)}px`);
          }
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.deadline-ledger-${kebab(state)}`);
      expect(ALL[state].title, state).toBe(FIXTURE_CHROME_STRINGS.deadlines);
      // Every fixture passes the one caution sentence of the app.
      expect(ALL[state].caution, state).toBe(CAUTION);
    }
    expect(STATES.threeRows.items.map((item) => item.daysLeft)).toEqual([5, 12, 26]);
    expect(STATES.fiveRows.items).toHaveLength(5);
    expect(STATES.sixGiven.items).toHaveLength(6);
    expect(STATES.oneDay.items.map((item) => item.daysLeft)).toEqual([1]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const root = draw(props);
      expect(
        within(root).getByRole('heading', { level: 2, name: props.title }),
        state,
      ).toBeDefined();
      const links = within(root).getAllByRole('link');
      expect(links, state).toHaveLength(drawnOf(props).length);
      for (const link of links) {
        expect(link.getAttribute('aria-label'), state).toMatch(/\. \d+ days? left to file\.$/);
      }
      expect(within(root).queryByRole('button'), state).toBeNull();
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      const ids = [...document.querySelectorAll('[data-testid]')].map((part) =>
        String(part.getAttribute('data-testid')),
      );
      expect(new Set(ids).size, state).toBe(ids.length);
      expect(ids, state).toEqual([
        props.testID,
        ...drawnOf(props).map((item) => `${props.testID}-${item.id}`),
      ]);
    }
  });

  it('respects reduced motion', () => {
    // Deadlines never animate: the ledger arrives whole and stays still, with motion reduced or not.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const root = draw(ALL[state], { reducedMotion });
        // The room a link keeps for its day count is unseen from the first frame, and stays so.
        const rooms = new Set(rowsOf(ALL[state]).map(roomOf));
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(AT_REST, state).toContain(part.style.transform);
          expect(part.style.animationName, state).toBe('');
          expect(part.style.opacity, state).toBe(rooms.has(part) ? '0' : '');
        }
      }
    }
  });

  it('draws at most five rows', () => {
    expect(DEADLINE_LEDGER_MAX_ROWS).toBe(5);
    const props = STATES.sixGiven;
    draw(props);
    expect(rowsOf(props).map((row) => row.getAttribute('data-testid'))).toEqual(
      props.items.slice(0, 5).map((item) => `${props.testID}-${item.id}`),
    );
    expect(screen.queryByText('Water Board Seat 2')).toBeNull();
    draw(STATES.fiveRows);
    expect(rowsOf(STATES.fiveRows)).toHaveLength(5);
    draw(STATES.threeRows);
    expect(rowsOf(STATES.threeRows)).toHaveLength(3);
  });

  it('names each row in one sentence', () => {
    draw(STATES.threeRows);
    expect(
      screen
        .getByTestId(`${STATES.threeRows.testID}-fixture-city-council-ward-3`)
        .getAttribute('aria-label'),
    ).toBe('City Council Ward 3, Alder · closes Fri, Nov 20. 5 days left to file.');
    expect(
      screen
        .getByTestId(`${STATES.threeRows.testID}-fixture-county-treasurer`)
        .getAttribute('aria-label'),
    ).toBe('County Treasurer, Wren County · closes Fri, Nov 27. 12 days left to file.');
    draw(STATES.oneDay);
    expect(
      screen
        .getByTestId(`${STATES.oneDay.testID}-fixture-city-council-ward-3`)
        .getAttribute('aria-label'),
    ).toBe('City Council Ward 3, Alder · closes Mon, Nov 16. 1 day left to file.');
  });

  it('each row links to its href', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      for (const item of drawnOf(props)) {
        const row = screen.getByTestId(`${props.testID}-${item.id}`);
        expect(row.getAttribute('role'), state).toBe('link');
        expect(row.getAttribute('href'), state).toBe(item.href);
      }
    }
    draw(STATES.threeRows);
    fireEvent.click(screen.getByTestId(`${STATES.threeRows.testID}-fixture-county-treasurer`));
    expect(pressOrder).toEqual(['follow /office/fixture-county-treasurer']);
  });

  it('a row is a card of its own, at least a target high', () => {
    for (const theme of ['light', 'dark'] as const) {
      const props = STATES.threeRows;
      const root = draw(props, { theme });
      const rows = root.children[1] as HTMLElement;
      expect(rows.style.rowGap, theme).toBe(`${String(space.x2)}px`);
      for (const row of rowsOf(props)) {
        const card = row.querySelector<HTMLElement>('[style*="min-height"]');
        expect(card?.style.minHeight, theme).toBe(`${String(size.target)}px`);
        expect(card?.style.paddingTop, theme).toBe(`${String(space.x2)}px`);
        expect(card?.style.paddingBottom, theme).toBe(`${String(space.x2)}px`);
        expect(card?.style.borderRadius, theme).toBe(`${String(radius.row)}px`);
        expect(card?.style.backgroundColor, theme).toBe(written(color[theme].surface));
        expect(card?.style.boxShadow, theme).not.toBe('');
        // The row grows with its words: no height is fixed.
        expect(card?.style.height, theme).toBe('');
      }
    }
  });

  it('hides the bare day count from screen readers', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      for (const [place, row] of rowsOf(props).entries()) {
        const count = countOf(row);
        expect(count.getAttribute('aria-hidden'), state).toBe('true');
        // The row's name says it, with what it counts.
        expect(row.getAttribute('aria-label'), state).toContain(
          `${String(drawnOf(props)[place]?.daysLeft)} day`,
        );
      }
    }
  });

  it('draws the day count over the link, so the words in the link are the words its name begins with', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      for (const [place, row] of rowsOf(props).entries()) {
        const item = drawnOf(props)[place];
        if (item === undefined) {
          throw new Error('a row without its item');
        }
        // The count a person sees stands outside the link, where no press and no reader meets it.
        const count = countOf(row);
        expect(row.contains(count), state).toBe(false);
        const over = count.parentElement?.parentElement;
        if (!(over instanceof HTMLElement)) {
          throw new Error('the day count stands in nothing');
        }
        expect(over.parentElement, state).toBe(moverOf(row));
        expect(over.getAttribute('aria-hidden'), state).toBe('true');
        expect(over.style.position, state).toBe('absolute');
        expect(window.getComputedStyle(over).pointerEvents, state).toBe('none');
        // It lies where the link keeps its room: the row's own padding from the edge.
        expect(over.style.left, state).toBe(`${String(space.rowPadding)}px`);
        const room = roomOf(row);
        expect(row.contains(room), state).toBe(true);
        expect(room.style.opacity, state).toBe('0');
        expect(room.getAttribute('aria-hidden'), state).toBe('true');
        expect(room.style.marginRight, state).toBe(`${String(space.x3)}px`);
        // The room is the tile again, with the same count, so the two are one size.
        expect(
          numeralsIn(room).map((text) => text.textContent),
          state,
        ).toEqual([String(item.daysLeft)]);
        expect(numeralsIn(row), state).toHaveLength(1);
        // What the link shows, in order: the office, then its line. Its name begins with them.
        const shown = [...row.querySelectorAll<HTMLElement>('[dir="auto"]')]
          .filter((text) => !room.contains(text))
          .map((text) => text.textContent)
          .join('');
        expect(said(shown), state).toEqual(said(`${item.office} ${item.line}`));
        const name = said(row.getAttribute('aria-label') ?? '');
        expect(name.slice(0, said(shown).length), state).toEqual(said(shown));
        // The count is said after them, with what it counts.
        expect(name.slice(said(shown).length)[0], state).toBe(String(item.daysLeft));
      }
    }
  });

  it('a row and its day count stand in one part, the one a press moves', () => {
    const props = STATES.threeRows;
    draw(props);
    const row = rowsOf(props)[0] as HTMLElement;
    const mover = moverOf(row);
    expect(AT_REST).toContain(mover.style.transform);
    // The link moves nothing itself: what holds it and the count does.
    for (const part of row.querySelectorAll<HTMLElement>('*')) {
      expect(AT_REST).toContain(part.style.transform);
    }
    expect(mover.contains(countOf(row))).toBe(true);
    expect(mover.parentElement?.style.rowGap).toBe(`${String(space.x2)}px`);
  });

  it('draws the caution line it is given', () => {
    for (const theme of ['light', 'dark'] as const) {
      const root = draw(STATES.threeRows, { theme });
      const caution = within(root).getByText(CAUTION);
      expect(caution.style.fontFamily, theme).toBe(typography.caption.style.fontFamily);
      expect(caution.style.color, theme).toBe(written(color[theme].textSecondary));
      // Under the list, 8 from it, and in no row.
      const holder = caution.parentElement as HTMLElement;
      expect(root.lastElementChild, theme).toBe(holder);
      expect(holder.style.marginTop, theme).toBe(`${String(space.x2)}px`);
      expect(within(root).getAllByText(CAUTION), theme).toHaveLength(1);
    }
    // Whatever the caller passes is what it prints.
    const other = draw({ ...STATES.threeRows, caution: 'Check with your county clerk.' });
    expect(within(other).getByText('Check with your county clerk.')).toBeDefined();
    expect(within(other).queryByText(CAUTION)).toBeNull();
  });

  it('draws nothing without rows', () => {
    cleanup();
    const { container } = renderWithProviders(<DeadlineLedger {...STATES.threeRows} items={[]} />);
    expect(screen.queryByTestId(STATES.threeRows.testID)).toBeNull();
    expect(container.textContent).toBe('');
  });
});
