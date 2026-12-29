import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { SuggestionEntry } from '@/lib/view-models/common.types';
import { renderWithProviders, setViewport } from '@/test/render';
import {
  homeExpandedAside,
  homeExpandedAsideLoading,
  homeExpandedAsideOffice,
  homeSuggestionsPerson,
} from '../view-models/home.fixtures';
import type { HomeData } from '../view-models/home.types';
import { HomeAside } from './home-aside';

vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const i18n = createI18n();
const t = i18n.t.bind(i18n) as unknown as TFunction;
const NOW = new Date('2026-10-02T00:00:00Z');

type Aside = NonNullable<HomeData['aside']>;
type Person = Extract<SuggestionEntry, { kind: 'person' }>;

/** The suggested candidates of the right column. */
function candidates(): { aside: Aside; people: Person[] } {
  const aside = homeSuggestionsPerson.data.aside;
  if (!aside || typeof aside.suggestions === 'string') throw new Error('missing suggestions');
  const people = aside.suggestions.filter((entry) => entry.kind === 'person');
  expect(people).toHaveLength(aside.suggestions.length);
  return { aside, people };
}

function draw(aside: Aside, suggestions: readonly SuggestionEntry[]): HTMLElement {
  setViewport(1440, 900);
  renderWithProviders(
    <HomeAside aside={{ ...aside, suggestions }} lead={true} t={t} now={NOW} locale="en" />,
  );
  return screen.getByTestId('feed.aside-people');
}

it('lets the people in your races be followed from the right column', () => {
  const { aside, people } = candidates();
  const follows: Mock<() => void>[] = [];
  const watched = people.map((person): Person => {
    const follow = vi.fn<() => void>();
    follows.push(follow);
    return { ...person, entry: { ...person.entry, onToggleFollow: follow } };
  });
  const module = draw(aside, watched);
  expect(within(module).getByRole('heading', { name: 'People in your races' })).toBeTruthy();
  expect(within(module).getAllByRole('link')).toHaveLength(3);
  const buttons = people.map(({ entry }) => {
    const button = within(module).getByTestId(`feed.aside-people-${entry.person.id}`);
    expect(button.getAttribute('aria-label')).toBe(
      `${entry.person.viewer.following ? 'Following' : 'Follow'} ${entry.person.name}`,
    );
    const link = within(module).getByTestId(`feed.aside-people-row-${entry.person.id}`);
    expect(link.getAttribute('href')).toBe(`/c/${entry.person.slug}`);
    expect(link.contains(button)).toBe(false);
    return button;
  });
  expect(buttons.map((button) => button.textContent)).toEqual(['Follow', 'Following', 'Follow']);
  const park = buttons[2];
  if (!park) throw new Error('missing button');
  fireEvent.click(park);
  expect(follows.map((follow) => follow.mock.calls.length)).toEqual([0, 0, 1]);
});

it('draws a person nobody can follow yet as a link with no button', () => {
  const { aside, people } = candidates();
  const [first, ...rest] = people;
  if (!first) throw new Error('missing person');
  const module = draw(aside, [
    { ...first, entry: { ...first.entry, onToggleFollow: null } },
    ...rest,
  ]);
  expect(within(module).getAllByRole('link')).toHaveLength(3);
  expect(within(module).getAllByRole('button')).toHaveLength(2);
  expect(within(module).queryByTestId(`feed.aside-people-${first.entry.person.id}`)).toBeNull();
  expect(
    within(module)
      .getByTestId(`feed.aside-people-row-${first.entry.person.id}`)
      .getAttribute('href'),
  ).toBe(`/c/${first.entry.person.slug}`);
});

it('office suggestions in the right column', () => {
  const aside = homeExpandedAsideOffice.data.aside;
  if (!aside || typeof aside.suggestions === 'string') throw new Error('missing suggestions');
  expect(aside.suggestions.map((entry) => entry.kind)).toEqual(['office', 'office', 'user']);
  const follows: Mock<() => void>[] = [];
  const watched = aside.suggestions.map((entry): SuggestionEntry => {
    const follow = vi.fn<() => void>();
    follows.push(follow);
    if (entry.kind === 'office') {
      const actions = { ...entry.entry.actions, onToggleFollow: follow };
      return { ...entry, entry: { ...entry.entry, actions } };
    }
    if (entry.kind === 'user') {
      return { ...entry, entry: { ...entry.entry, onToggleFollow: follow } };
    }
    return { ...entry, entry: { ...entry.entry, onToggleFollow: follow } };
  });
  const [long, followed] = watched;
  if (long?.kind !== 'office' || followed?.kind !== 'office') throw new Error('not offices');
  const module = draw(aside, watched);
  expect(within(module).getByRole('heading', { name: 'Suggested follows' })).toBeTruthy();
  expect(within(module).queryByText('People in your races')).toBeNull();
  expect(within(module).getAllByRole('link')).toHaveLength(3);
  // The long name wraps, to four lines in the narrow column; the row's name says it whole.
  const name = 'Fixture Soil and Water Conservation District Supervisor, Fixture Far County';
  const title = within(module).getByText(name);
  expect(title.style.webkitLineClamp).toBe('4');
  expect(title.style.whiteSpace).not.toBe('nowrap');
  const row = within(module).getByTestId(`feed.aside-people-row-${long.entry.office.id}`);
  expect(row.getAttribute('href')).toBe(`/office/${long.entry.office.slug}`);
  expect(row.getAttribute('aria-label')).toBe(`${name}. Similar to your offices`);
  // Two offices are told apart by their place, in the row and in the button's name.
  const done = within(module).getByTestId(`feed.aside-people-${followed.entry.office.id}`);
  expect(done.textContent).toBe('Following');
  expect(done.getAttribute('aria-label')).toBe(
    `Following ${followed.entry.office.title}, ${followed.entry.office.jurisdiction.name}`,
  );
  const button = within(module).getByTestId(`feed.aside-people-${long.entry.office.id}`);
  expect(button.textContent).toBe('Follow');
  expect(button.getAttribute('aria-label')).toBe(`Follow ${name}`);
  fireEvent.click(button);
  expect(follows.map((follow) => follow.mock.calls.length)).toEqual([1, 0, 0]);
});

it('loading keeps the people title', () => {
  const aside = homeExpandedAsideLoading.data.aside;
  if (!aside) throw new Error('missing aside');
  expect(aside.suggestions).toBe('loading');
  setViewport(1440, 900);
  const drawn = (deadlines: Aside['deadlines']): HTMLElement => {
    cleanup();
    renderWithProviders(
      <HomeAside aside={{ ...aside, deadlines }} lead={true} t={t} now={NOW} locale="en" />,
    );
    return screen.getByTestId('feed.right-column');
  };
  // Until the deadlines are known nobody can say where the people stand: no title moves up later.
  expect(within(drawn('loading')).queryAllByRole('heading')).toHaveLength(0);
  expect(within(drawn('loading')).getAllByRole('progressbar').length).toBeGreaterThan(0);
  const column = drawn([]);
  // No row is known yet, so the title cannot follow the rows.
  const head = within(column).getByRole('heading', { name: 'People in your races' });
  expect(within(column).queryByText('Suggested follows')).toBeNull();
  expect(screen.queryByTestId('feed.aside-people')).toBeNull();
  const waiting = [...column.children].find((part) => part.contains(head));
  expect(waiting?.querySelectorAll('[role="progressbar"]')).toHaveLength(2);
});

it('people only keeps the people title', () => {
  const aside = homeExpandedAside.data.aside;
  if (!aside || typeof aside.suggestions === 'string') throw new Error('missing suggestions');
  expect(aside.suggestions.some((entry) => entry.kind === 'office')).toBe(false);
  const module = draw(aside, aside.suggestions);
  expect(within(module).getByRole('heading', { name: 'People in your races' })).toBeTruthy();
  expect(within(module).queryByText('Suggested follows')).toBeNull();
});

it('draws nothing for a failed or an empty list of suggestions', () => {
  const aside = homeExpandedAsideOffice.data.aside;
  if (!aside) throw new Error('missing aside');
  setViewport(1440, 900);
  for (const suggestions of ['error', []] as const) {
    const view = renderWithProviders(
      <HomeAside aside={{ ...aside, suggestions }} lead={true} t={t} now={NOW} locale="en" />,
    );
    const column = screen.getByTestId('feed.right-column');
    expect(screen.queryByTestId('feed.aside-people')).toBeNull();
    expect(within(column).queryByText('Suggested follows')).toBeNull();
    expect(within(column).queryByText('People in your races')).toBeNull();
    view.unmount();
  }
});

it('counts the days to the closing of filing, and never says they are days to file', () => {
  const { aside } = candidates();
  const deadlines = homeExpandedAside.data.aside?.deadlines;
  const first = typeof deadlines === 'object' ? deadlines[0] : undefined;
  if (first === undefined) throw new Error('the fixture has no deadline');
  const filingDeadline = { date: '2026-10-05', time: null, timezone: 'America/New_York' };
  const states = [
    { filingStatus: 'open', filingOpens: '2026-09-01' },
    { filingStatus: 'not_open_yet', filingOpens: '2026-10-03' },
    { filingStatus: 'opens_not_known', filingOpens: null },
  ] as const;
  for (const state of states) {
    cleanup();
    const office = { ...first.office, ...state, filingDeadline };
    const next = { ...first, office: { ...office, id: `${office.id}-next` } };
    draw(
      { ...aside, deadlines: [{ ...first, office }, next] },
      aside.suggestions as SuggestionEntry[],
    );
    const module = screen.getByTestId('feed.aside-deadlines-live');
    expect(module.textContent, state.filingStatus).toContain('Closes in 4 days');
    // The first leads as a card, and the ones after it are rows.
    const row = within(module).getAllByRole('link').at(-1);
    expect(row?.getAttribute('aria-label')).toMatch(/\. 4 days from now\.$/u);
    expect(module.innerHTML, state.filingStatus).not.toMatch(/to file/u);
  }
});
