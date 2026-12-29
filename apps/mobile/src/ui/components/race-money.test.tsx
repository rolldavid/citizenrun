import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { CampaignTotals } from './campaign-totals';
import * as TOTALS from './campaign-totals.fixtures';
import type { CampaignTotalsProps } from './campaign-totals';
import { RaceMoney } from './race-money';
import type { RaceMoneyProps } from './race-money';
import * as RACE from './race-money.fixtures';
import { SeatMoney } from './seat-money';
import * as SEAT from './seat-money.fixtures';
import type { SeatMoneyProps } from './seat-money';

// react-native-svg names its CommonJS build as `main`. The test resolver picks that build, and it
// loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const RACES: Readonly<Record<string, RaceMoneyProps>> = RACE.STATES;
const ALL_TOTALS: Readonly<Record<string, CampaignTotalsProps>> = TOTALS.STATES;
const SEATS: Readonly<Record<string, SeatMoneyProps>> = SEAT.STATES;

function drawRace(props: RaceMoneyProps): HTMLElement {
  cleanup();
  renderWithProviders(<RaceMoney {...props} />);
  return screen.getByTestId(props.testID);
}

function drawTotals(props: CampaignTotalsProps): HTMLElement {
  cleanup();
  renderWithProviders(<CampaignTotals {...props} />);
  return screen.getByTestId(props.testID);
}

describe('RaceMoney, CampaignTotals and SeatMoney', () => {
  it('render every state, closed and open, at every size of text', () => {
    const errors = vi.spyOn(console, 'error');
    for (const theme of ['light', 'dark'] as const) {
      for (const textScale of [1, 1.3, 2]) {
        const all: { testID: string; element: JSX.Element }[] = [];
        for (const props of Object.values(RACES)) {
          all.push({ testID: props.testID, element: <RaceMoney {...props} /> });
        }
        for (const props of Object.values(ALL_TOTALS)) {
          all.push({ testID: props.testID, element: <CampaignTotals {...props} /> });
        }
        for (const props of Object.values(SEATS)) {
          all.push({ testID: props.testID, element: <SeatMoney {...props} /> });
        }
        for (const { testID, element } of all) {
          cleanup();
          renderWithProviders(element, { theme, textScale });
          const root = screen.getByTestId(testID);
          for (const button of within(root).queryAllByRole('button')) fireEvent.click(button);
          expect(root.textContent, testID).not.toContain('{{');
          expect(root.textContent, testID).not.toBe('');
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it('a race shows its first people, and all of them after one press', () => {
    const root = drawRace(RACES['ten'] as RaceMoneyProps);
    expect(within(root).getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(screen.getByTestId(`${String(RACES['ten']?.testID)}-all`));
    expect(within(root).getAllByRole('listitem')).toHaveLength(10);
    fireEvent.click(screen.getByTestId(`${String(RACES['ten']?.testID)}-all`));
    expect(within(root).getAllByRole('listitem')).toHaveLength(5);
  });

  it('a person of a race opens to the exact amounts and the way to their funding', () => {
    const props = RACES['default'] as RaceMoneyProps;
    const person = props.people.find(({ detail }) => detail !== null);
    if (person === undefined) throw new Error('somebody has a detail');
    drawRace(props);
    const more = screen.getByTestId(`${person.testID}-more`);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.getAttribute('aria-label')).toBe(person.said);
    expect(screen.queryByTestId(`${person.testID}-detail`)).toBeNull();
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const detail = screen.getByTestId(`${person.testID}-detail`);
    expect(detail.textContent).toContain(person.detail?.groups[0]?.facts[0]?.value);
    const link = screen.getByTestId(`${person.testID}-funding`);
    expect(link.getAttribute('href')).toBe(person.detail?.link?.href);
    expect(link.getAttribute('aria-label')).toBe(person.detail?.link?.said);
  });

  it('draws a bar only for the people it compares', () => {
    const props = RACE.STATES.truth;
    const rows = within(drawRace(props)).getAllByRole('listitem');
    const bars = (row: HTMLElement | undefined): number =>
      [...(row?.querySelectorAll<HTMLElement>('*') ?? [])].filter(
        ({ style }) => style.width.endsWith('%') && style.width !== '100%',
      ).length;
    const drawn = rows.map((row) => bars(row) > 0);
    expect(drawn.slice(2)).toEqual([false, false, false]);
    expect(rows[2]?.textContent).toContain('Not known yet for this race alone');
    expect(rows[4]?.textContent).toContain('No longer running');
  });

  it('a race nothing is known of is one line and no list', () => {
    const props = RACES['notKnown'] as RaceMoneyProps;
    const root = drawRace(props);
    expect(root.textContent).toContain(props.notKnown);
    expect(within(root).queryByRole('list')).toBeNull();
    expect(within(root).queryByRole('button')).toBeNull();
  });

  it('a campaign says three amounts and its day, and the rest after one press', () => {
    const props = TOTALS.STATES.default;
    const root = drawTotals(props);
    for (const text of [props.raised.value, ...props.beside.map(({ value }) => value), props.day]) {
      expect(root.textContent).toContain(text);
    }
    expect(root.textContent).not.toContain('Loans paid back');
    fireEvent.click(screen.getByTestId(`${props.testID}-more`));
    const detail = screen.getByTestId(`${props.testID}-detail`);
    const headings = props.detail.groups.map(({ heading }) => heading);
    expect(headings).toEqual(['Where it came from', 'Own money']);
    // The debt stands in the open, and is not said again behind the press.
    expect(root.textContent.match(/\$120,000/gu)).toHaveLength(1);
    for (const heading of headings) expect(detail.textContent).toContain(heading);
    expect(detail.textContent).toMatch(/Loans paid back\s*\$30,000/u);
  });

  it('keeps the width of the share control free beside a long label', () => {
    const { share: _share, ...props } = TOTALS.STATES.default as CampaignTotalsProps;
    const label = (root: HTMLElement): HTMLElement | null | undefined =>
      within(root).getByText(String(props.raised?.label)).parentElement;
    expect(label(drawTotals(props))?.style.marginRight ?? '').toBe('');
    const room = label(drawTotals({ ...props, share: <i /> }))?.style.marginRight ?? '';
    expect(parseFloat(room)).toBeGreaterThan(0);
  });

  it('an amount that is not known says so, and a reported zero is a zero', () => {
    expect(drawTotals(TOTALS.STATES.notKnown).textContent).toMatch(/not known yet/iu);
    const zero = drawTotals(TOTALS.STATES.zero);
    expect(zero.textContent.match(/\$0/gu)).toHaveLength(3);
    expect(zero.textContent).not.toMatch(/not known/iu);
  });

  it('the last races of a seat are one line that opens', () => {
    const props = SEAT.STATES.default;
    cleanup();
    renderWithProviders(<SeatMoney {...props} />);
    const more = screen.getByTestId(`${props.testID}-more`);
    expect(more.getAttribute('aria-label')).toBe(`${props.line}. ${props.day}`);
    expect(more.textContent).toContain(props.day);
    expect(screen.queryByTestId(`${props.testID}-detail`)).toBeNull();
    fireEvent.click(more);
    const detail = screen.getByTestId(`${props.testID}-detail`);
    // Opened, the day stands over its race alone.
    expect(more.textContent).not.toContain(props.day);
    expect(detail.textContent).toContain('$1,904,220');
    expect(detail.textContent).toContain('$10.42 spent for each vote');
    fireEvent.click(more);
    expect(screen.queryByTestId(`${props.testID}-detail`)).toBeNull();
  });
});
