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

const STATE_NAMES = [
  'threeRows',
  'fiveRows',
  'led',
  'sixGiven',
  'oneDay',
  'today',
  'longNames',
] as const;

/** The states whose offices are all rows. */
const ROW_STATES = STATE_NAMES.filter((state) => state !== 'led');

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

/** The parts of a row's day tile: the count, null on the last day, and the word with it. */
function tileOf(row: HTMLElement): { count: HTMLElement | null; unit: HTMLElement } {
  // The tile is hidden from screen readers; so are the spaces between a row's parts.
  const texts = [...row.querySelectorAll<HTMLElement>('[dir="auto"][aria-hidden="true"]')];
  const inFace = (role: 'numeralHeading' | 'meta'): HTMLElement | undefined =>
    texts.find(
      (text) =>
        text.style.fontFamily === typography[role].style.fontFamily &&
        text.textContent.trim() !== '',
    );
  const unit = inFace('meta');
  if (unit === undefined) {
    throw new Error('the row draws no day word');
  }
  return { count: inFace('numeralHeading') ?? null, unit };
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
        for (const state of ROW_STATES) {
          const props = ALL[state];
          const root = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const rows = rowsOf(props);
          expect(rows, name).toHaveLength(drawnOf(props).length);
          for (const [place, item] of drawnOf(props).entries()) {
            const row = rows[place] as HTMLElement;
            // The count: a tabular numeral in the text color, in a column of 48 points on a tint.
            const { count, unit } = tileOf(row);
            if (item.daysLeft === 0) {
              // The last day is a word, with no number.
              expect(count, name).toBeNull();
            } else {
              expect(count?.textContent, name).toBe(String(item.daysLeft));
              expect(count?.style.color, name).toBe(written(color[theme].text));
              expect(count?.style.fontVariant, name).toBe('tabular-nums');
            }
            expect(unit.textContent, name).toBe(item.unit);
            const column = unit.parentElement as HTMLElement;
            expect(count === null || column.contains(count), name).toBe(true);
            expect(column.style.minWidth, name).toBe(`${String(size.dayColumn)}px`);
            expect(column.style.minHeight, name).toBe(`${String(size.dayColumn)}px`);
            expect(column.style.backgroundColor, name).toBe(written(color[theme].tintBlue));
            expect(column.style.borderRadius, name).toBe(`${String(radius.tile)}px`);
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

  it('the fixtures hold the seven states', () => {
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
    expect(STATES.today.items.map((item) => item.daysLeft)).toEqual([0]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of ROW_STATES) {
      const props = ALL[state];
      const root = draw(props);
      expect(
        within(root).getByRole('heading', { level: 2, name: props.title }),
        state,
      ).toBeDefined();
      const links = within(root).getAllByRole('link');
      expect(links, state).toHaveLength(drawnOf(props).length);
      for (const link of links) {
        expect(link.getAttribute('aria-label'), state).toMatch(
          /\. (\d+ days? left to file|Today)\.$/,
        );
      }
      expect(within(root).queryByRole('button'), state).toBeNull();
    }
  });

  it('has a testID', () => {
    for (const state of ROW_STATES) {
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
      for (const state of ROW_STATES) {
        const root = draw(ALL[state], { reducedMotion });
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(AT_REST, state).toContain(part.style.transform);
          expect(part.style.animationName, state).toBe('');
          expect(part.style.opacity, state).toBe('');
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
    draw(STATES.today);
    expect(
      screen
        .getByTestId(`${STATES.today.testID}-fixture-city-council-ward-3`)
        .getAttribute('aria-label'),
    ).toBe('City Council Ward 3, Alder · closes Sun, Nov 15. Today.');
  });

  it("holds a row's text, in the order it is written, in the row's name", () => {
    // Speech input finds a link by the words it shows: the name holds them, in their order.
    const words = (text: string): string =>
      text
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    for (const state of ROW_STATES) {
      const props = ALL[state];
      draw(props);
      for (const [place, row] of rowsOf(props).entries()) {
        const item = drawnOf(props)[place];
        const shown = words(row.textContent);
        expect(shown, state).toBe(
          words(
            [item?.office, item?.line, item?.daysLeft === 0 ? '' : item?.daysLeft, item?.unit]
              .map(String)
              .join(' '),
          ),
        );
        expect(words(String(row.getAttribute('aria-label'))), state).toContain(shown);
      }
    }
    // The count is still drawn first: the row runs from its far end.
    draw(STATES.threeRows);
    const card = rowsOf(STATES.threeRows)[0]?.querySelector<HTMLElement>('[style*="min-height"]');
    expect(card?.style.flexDirection).toBe('row-reverse');
    expect(card?.lastElementChild?.textContent).toMatch(/^5\s*days$/);
  });

  it('each row links to its href', () => {
    for (const state of ROW_STATES) {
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
    for (const state of ROW_STATES) {
      const props = ALL[state];
      draw(props);
      for (const [place, row] of rowsOf(props).entries()) {
        const { count, unit } = tileOf(row);
        expect(count?.getAttribute('aria-hidden') ?? 'true', state).toBe('true');
        expect(unit.getAttribute('aria-hidden'), state).toBe('true');
        // The row's name says it, with what it counts.
        const days = drawnOf(props)[place]?.daysLeft;
        expect(row.getAttribute('aria-label'), state).toContain(
          days === 0 ? 'Today' : `${String(days)} day`,
        );
      }
    }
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

  it('leads with the nearest deadline as the one featured card, then rows, five in all', () => {
    const ledger = draw(STATES.led);
    const [nearest, ...rest] = drawnOf(STATES.led);
    if (nearest === undefined) throw new Error('missing deadline');
    const card = within(ledger).getByTestId(`${STATES.led.testID}-lead`);
    expect(card.getAttribute('role')).toBe('group');
    expect(card.textContent).toContain(nearest.office);
    // The day count keeps its closing date beside it.
    expect(card.textContent).toContain(`${String(nearest.daysLeft)} days left`);
    expect(card.textContent).toContain(nearest.line);
    const links = within(ledger).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      [nearest, ...rest].map((item) => item.href),
    );
    expect(links[0]?.textContent).toBe('See this seat');
    expect(card.contains(links[0] ?? null)).toBe(true);
    expect(rest.length).toBe(DEADLINE_LEDGER_MAX_ROWS - 1);
    // On the last day the pill says so, with no number.
    draw({ ...STATES.today, lead: true });
    const last = screen.getByTestId(`${STATES.today.testID}-lead`);
    expect(last.textContent).toContain('Closes today');
    expect(last.textContent).not.toContain('0 days');
    // One day is one day.
    draw({ ...STATES.oneDay, lead: true });
    expect(screen.getByTestId(`${STATES.oneDay.testID}-lead`).textContent).toContain('1 day left');
  });

  it('draws nothing without rows', () => {
    cleanup();
    const { container } = renderWithProviders(<DeadlineLedger {...STATES.threeRows} items={[]} />);
    expect(screen.queryByTestId(STATES.threeRows.testID)).toBeNull();
    expect(container.textContent).toBe('');
  });
});
