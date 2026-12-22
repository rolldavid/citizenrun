import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { fireEvent, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { SuggestionEntry } from '@/lib/view-models/common.types';
import { renderWithProviders, setViewport } from '@/test/render';
import { homeSuggestionsPerson } from '../view-models/home.fixtures';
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
  renderWithProviders(<HomeAside aside={{ ...aside, suggestions }} t={t} now={NOW} locale="en" />);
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
