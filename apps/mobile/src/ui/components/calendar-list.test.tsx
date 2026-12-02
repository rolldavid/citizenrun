import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { CalendarList } from './calendar-list';
import type { CalendarListProps } from './calendar-list';
import { GROUND, PREVIEW, STATES } from './calendar-list.fixtures';
import { InteractionPreview } from './pressable';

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
  'twoMonths',
  'withLinks',
  'withFooter',
  'oneEvent',
  'longEvent',
  'noEvents',
] as const;

const ALL: Readonly<Record<StateName, CalendarListProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const CHEVRON = 'M9.500 5l7 7-7 7';
const ELECTIONS = 'https://example.test/elections';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one list in place of whatever was drawn before, and gives back the element with its id. */
function draw(props: CalendarListProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<CalendarList {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The texts of an element, one for each piece of text, in document order. */
function textsOf(element: HTMLElement): string[] {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const texts: string[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    texts.push(node.textContent ?? '');
  }
  return texts;
}

/** The soft rules drawn in a list: the hairlines in the soft rule color. */
function rulesOf(root: HTMLElement, theme: 'light' | 'dark' = 'light'): HTMLElement[] {
  const soft = written(color[theme].ruleSoft);
  return [...root.querySelectorAll<HTMLElement>('*')].filter(
    (part) => part.style.height === '1px' && part.style.backgroundColor === soft,
  );
}

describe('CalendarList', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const root = draw(ALL[state], { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          let rows = 0;
          for (const month of ALL[state].months) {
            for (const day of month.days) {
              rows += 1;
              const row = within(root).getByTestId(`${ALL[state].testID}-${day.id}`);
              // The day: the title numeral with fixed-width digits, in its column.
              const numeral = within(row).getByText(day.day);
              expect(numeral.style.fontFamily, name).toContain(
                String(typography.numeralTitle.style.fontFamily),
              );
              expect(parseFloat(numeral.style.fontSize), name).toBeCloseTo(28 * scale);
              expect(numeral.style.fontVariant, name).toBe('tabular-nums');
              expect(numeral.parentElement?.style.width, name).toBe(`${String(size.dayColumn)}px`);
              // The weekday under it, secondary; the event in the label role, never cut.
              const weekday = within(row).getByText(day.weekday);
              expect(weekday.style.color, name).toBe(written(color[theme].textSecondary));
              const event = within(row).getByText(day.event);
              expect(parseFloat(event.style.fontSize), name).toBeCloseTo(14 * scale);
              expect(event.style.color, name).toBe(written(color[theme].text));
              expect(event.style.webkitLineClamp, name).toBeFalsy();
              // A time a person acts on is in the text color.
              if (day.note !== null) {
                expect(within(row).getByText(day.note).style.color, name).toBe(
                  written(color[theme].text),
                );
              }
            }
          }
          // A soft rule between the rows of a month, and none after its last.
          const between = ALL[state].months.reduce(
            (sum, month) => sum + Math.max(0, month.days.length - 1),
            0,
          );
          expect(rulesOf(root, theme), name).toHaveLength(between);
          expect(rows, name).toBe(
            ALL[state].months.reduce((sum, month) => sum + month.days.length, 0),
          );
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
      expect(ALL[state].testID, state).toBe(`gallery.calendar-list-${kebab(state)}`);
    }
    expect(STATES.longEvent.months[0].days[0].event).toHaveLength(80);
    expect(STATES.noEvents.months).toEqual([]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      // Each month is a heading; a row with an address is a link named from the catalog.
      expect(within(root).queryAllByRole('heading'), state).toHaveLength(ALL[state].months.length);
      for (const link of root.querySelectorAll<HTMLElement>('a, [role="link"]')) {
        expect(link.getAttribute('aria-label') ?? '', state).toMatch(
          /^\d{1,2} [A-Z][a-z]{2}, .+, opens in your browser$/,
        );
      }
      // The chevron of a link is decoration.
      for (const icon of root.querySelectorAll('svg')) {
        expect(icon.closest('[aria-hidden="true"]'), state).not.toBeNull();
      }
    }
    // A plain row is no control: its words are read as they stand.
    const plain = draw(STATES.twoMonths);
    expect(plain.querySelectorAll('a, button, [role="link"], [role="button"]')).toHaveLength(0);
    expect(plain.querySelector('svg')).toBeNull();
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(ALL[state].testID);
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll(
        '[role="button"], [role="link"], a, button',
      )) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    // Nothing of it animates, with motion or without: a date never moves.
    for (const reducedMotion of [false, true]) {
      for (const state of STATE_NAMES) {
        cleanup();
        renderWithProviders(
          <InteractionPreview state={{ pressed: true }}>
            <CalendarList {...ALL[state]} months={ALL[state].months} />
          </InteractionPreview>,
          { reducedMotion },
        );
        for (const month of ALL[state].months) {
          for (const day of month.days) {
            const row = screen.getByTestId(`${ALL[state].testID}-${day.id}`);
            for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
              expect(part.style.transform, state).toBe('');
              expect(part.style.transition, state).toBe('');
              expect(part.style.animationName, state).toBe('');
              expect(part.style.opacity, state).toBe('');
            }
          }
        }
      }
    }
  });

  it('months are headings', () => {
    const root = draw(STATES.twoMonths);
    const heads = within(root).getAllByRole('heading', { level: 3 });
    expect(heads.map((head) => head.textContent)).toEqual(['November 2026', 'March 2027']);
    expect(within(root).getAllByRole('heading')).toHaveLength(2);
    // The month head is the eyebrow, in capitals.
    expect(heads[0]?.style.textTransform).toBe('uppercase');
  });

  it('rows read in order', () => {
    const root = draw(STATES.twoMonths);
    const first = within(root).getByTestId('gallery.calendar-list-two-months-nov-2');
    // A word space after each part that another follows.
    expect(textsOf(first)).toEqual(['2', ' ', 'Mon', ' ', 'Filing opens']);
    const deadline = within(root).getByTestId('gallery.calendar-list-two-months-nov-27');
    expect(textsOf(deadline)).toEqual([
      '27',
      ' ',
      'Fri',
      ' ',
      'Filing deadline',
      ' ',
      'Closes at 12:00 noon Eastern',
    ]);
    // The rows of a month in the order given, then the next month.
    expect(root.textContent).toBe(
      'November 2026' +
        '2 Mon Filing opens' +
        '20 Fri Petitions due' +
        '27 Fri Filing deadline Closes at 12:00 noon Eastern' +
        'March 2027' +
        '2 Tue Election day',
    );
    // Never a day count, and no time but the one the caller gave.
    expect(root.textContent).not.toMatch(/days? (left|to)/);
    expect(root.textContent.match(/\d{1,2}:\d{2}/g)).toEqual(['12:00']);
  });

  it('a dated link', () => {
    const root = draw(STATES.withLinks);
    const link = screen.getByRole('link', {
      name: '27 Fri, Filing deadline. Closes at 12:00 noon Eastern, opens in your browser',
    });
    expect(link.getAttribute('href')).toBe(ELECTIONS);
    expect(link.getAttribute('data-testid')).toBe('gallery.calendar-list-with-links-nov-27');
    // An outside address opens in a new tab and ends in the chevron.
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.querySelector('path')?.getAttribute('d')).toBe(CHEVRON);
    expect(within(root).getAllByRole('link')).toHaveLength(4);
    // A path inside the app is a plain link, named without the browser.
    const inside = draw({
      months: [
        {
          id: '2026-11',
          label: 'November 2026',
          days: [
            {
              id: 'nov-27',
              day: '27',
              weekday: 'Fri',
              event: 'Filing deadline',
              note: null,
              href: '/settings/calendar',
            },
          ],
        },
      ],
      testID: 'probe.calendar',
    });
    const path = within(inside).getByRole('link', { name: '27 Fri, Filing deadline' });
    expect(path.getAttribute('href')).toBe('/settings/calendar');
    expect(path.getAttribute('target')).toBeNull();
  });

  it('a link says the words its row prints, one after another', () => {
    // The words of a text: letters and digits, apart at anything else.
    const words = (text: string | null): string[] =>
      (text ?? '')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word !== '');
    for (const scale of [1, 1.3]) {
      const root = draw(STATES.withLinks, { textScale: scale });
      const links = within(root).getAllByRole('link');
      expect(links).toHaveLength(4);
      for (const link of links) {
        // The day, the weekday, the event and the note, then what an outside link adds.
        const printed = words(link.textContent);
        expect(words(link.getAttribute('aria-label')).slice(0, printed.length)).toEqual(printed);
        // Each space is out of the row's layout and hidden from a screen reader.
        const spaces = [...link.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
          (part) => part.textContent === ' ',
        );
        expect(spaces.length).toBeGreaterThanOrEqual(2);
        for (const space of spaces) {
          expect(space.parentElement?.style.position).toBe('absolute');
        }
      }
    }
    // A note that ends its sentence is said without the full stop, before what the link adds.
    const noted = draw({
      months: [
        {
          id: '2026-11',
          label: 'November 2026',
          days: [
            {
              id: 'nov-27',
              day: '27',
              weekday: 'Fri',
              event: 'Filing deadline',
              note: 'Closes at 12:00 noon Eastern.',
              href: ELECTIONS,
            },
          ],
        },
      ],
      testID: 'probe.calendar',
    });
    const link = within(noted).getByRole('link');
    expect(link.getAttribute('aria-label')).toBe(
      '27 Fri, Filing deadline. Closes at 12:00 noon Eastern, opens in your browser',
    );
    expect(link.textContent).toBe('27 Fri Filing deadline Closes at 12:00 noon Eastern.');
  });

  it('the footer comes last', () => {
    const root = draw(STATES.withFooter);
    const add = within(root).getByTestId('gallery.calendar-list-add');
    const last = within(root).getByTestId('gallery.calendar-list-with-footer-mar-2');
    expect(last.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(root.lastElementChild?.contains(add)).toBe(true);
    // Room above it, after the last month.
    expect((root.lastElementChild as HTMLElement).style.marginTop).toBe('16px');
    // Without a footer the list ends at its last row.
    const plain = draw(STATES.twoMonths);
    expect(plain.querySelector('button, [role="button"]')).toBeNull();
  });

  it('no events', () => {
    const root = draw(STATES.noEvents);
    expect(within(root).queryAllByRole('heading')).toHaveLength(0);
    expect(root.children).toHaveLength(1);
    expect(root.textContent).toBe('Add to calendar');
    expect(within(root).getByTestId('gallery.calendar-list-no-events-add')).toBeTruthy();
    // The footer alone keeps no room above it.
    expect((root.firstElementChild as HTMLElement).style.marginTop).toBe('');
    // Nothing at all without a footer.
    expect(draw({ months: [], testID: 'probe.calendar' }).children).toHaveLength(0);
  });
});
