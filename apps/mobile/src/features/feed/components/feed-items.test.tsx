import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { JSX } from 'react';
import { setSharesOpen } from '@/lib/shares-open';
import type { SuggestionEntry } from '@/lib/view-models/common.types';
import { renderWithProviders, setViewport } from '@/test/render';
import { FontsProvider } from '@/ui/fonts';
import { pressOrder } from '@/ui/components/__fixtures__/following-link';
import {
  homeAllUnknown,
  homeConfirmDistricts,
  homeFeed,
  homeFeedOfficeSuggestion,
  homeItemDeadline,
  homeItemIssueSpotlight,
  homeItemNationwideStory,
  homeItemNewFiling,
  homeItemOfficeShare,
  homeItemPaidOffices,
  homeItemRepost,
  homeItemResults,
  homeItemRunAgainst,
  homeItemSleeperWin,
  homeItemSuggestions,
  homeItemVideo,
  homeLongText,
  homeNoLocation,
  homeShares,
  homeSuggestionsPerson,
} from '../view-models/home.fixtures';
import { FeedItemView, useFeedCanvases } from './feed-items';
import type { Row } from './feed-items';
import { menuFor } from './home-overlays';
import { presentReasonLabel } from './present-home';
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { useTestIsFocused, useTestNavigation } = await import('@/test/router');
  const { FollowingLink } = await import('@/ui/components/__fixtures__/following-link');
  return {
    ...routerModule,
    Link: FollowingLink,
    useRouter: () => ({ push: () => undefined }),
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// The image library does not load in this environment. This stands in for its view.
vi.mock('expo-image', () => ({ Image: (): JSX.Element => <div /> }));
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const i18n = createI18n();
const t = i18n.t.bind(i18n) as unknown as TFunction;
const ctx = { locale: 'en', now: new Date('2026-10-02T00:00:00Z') };
const data = homeFeed.data;
function Item({
  row,
  onOpenItem = data.onOpenItem,
}: {
  row: Row;
  onOpenItem?: typeof data.onOpenItem;
}) {
  const canvases = useFeedCanvases(data.items, t, ctx);
  return (
    <FeedItemView
      offline={false}
      row={row}
      data={{ ...data, onOpenItem }}
      t={t}
      ctx={ctx}
      canPlay={false}
      canvases={canvases}
      onSources={vi.fn()}
    />
  );
}
it('keeps the office link and its alt text while the canvas waits for fonts', () => {
  const row = data.items.find((item) => item.kind === 'office');
  if (!row) throw new Error('missing office');
  const draw = (ready: boolean) => (
    <FontsProvider ready={ready}>
      <Item row={row} />
    </FontsProvider>
  );
  const view = renderWithProviders(draw(false));
  const box = screen.getByTestId('feed.item-box');
  const alt = box.getAttribute('aria-label');
  expect(alt).toContain(row.office.office.title);
  expect(box.getAttribute('href')).toBe(row.boxHref);
  expect(screen.queryByTestId('feed.canvas-live')).toBeNull();
  expect(view.container.querySelector('[role="progressbar"]')).toBeTruthy();
  view.rerender(draw(true));
  expect(view.container.querySelector('[role="progressbar"]')).toBeNull();
  expect(screen.getByTestId('feed.canvas-live').querySelector('svg')).toBeTruthy();
  expect(screen.getByTestId('feed.item-box').getAttribute('aria-label')).toBe(alt);
});

it('draws the card of a share, whose box opens the thing and tells the feed where it goes', async () => {
  const row = homeShares.data.items[0];
  if (row?.kind !== 'post') throw new Error('missing share');
  const open = vi.fn();
  renderWithProviders(<Item row={row} onOpenItem={open} />);
  const href = row.post.post.shared?.href;
  const card = await screen.findByRole('link', { name: /Voted yes|voted yes/u });
  fireEvent.click(card);
  // A second press would be a like, so the first one waits for it.
  await waitFor(() => {
    expect(open.mock.calls).toEqual([[row.item.id, null, href]]);
  });
  // The words of the share stand under its card, and its comments open the post.
  expect(screen.getAllByText('This is the bridge on my way to work.').length).toBeGreaterThan(0);
});

it('opens comments once with the feed item before following the post link', () => {
  const row = data.items.find((item) => item.kind === 'post');
  if (!row) throw new Error('missing post');
  pressOrder.length = 0;
  const open = vi.fn(() => pressOrder.push('open'));
  renderWithProviders(<Item row={row} onOpenItem={open} />);
  const comments = screen.getByTestId('feed.item-comments');
  expect(comments.getAttribute('href')).toBe(row.post.href);
  fireEvent.click(comments);
  expect(open).toHaveBeenCalledExactlyOnceWith(row.item.id, null);
  expect(pressOrder).toEqual(['open', `follow ${row.post.href}`]);
});

it('uses the office destination for the filing header and the candidate for the box', () => {
  const row = data.items.find((item) => item.item.type === 'new_filing');
  if (row?.kind !== 'office') throw new Error('missing filing');
  const open = vi.fn();
  renderWithProviders(<Item row={row} onOpenItem={open} />);
  const header = screen.getByTestId('feed.item-header');
  const box = screen.getByTestId('feed.item-box');
  expect(header.getAttribute('href')).toBe(row.office.href);
  expect(box.getAttribute('href')).toBe(row.boxHref);
  expect(row.boxHref).not.toBe(row.office.href);
  fireEvent.click(header);
  fireEvent.click(box);
  expect(open.mock.calls).toEqual([
    [row.item.id, null, row.office.href],
    [row.item.id, null],
  ]);
});

it('draws each populated feed row and device prompt without leaking interpolation markers', () => {
  setViewport(360, 740);
  for (const row of [...data.items, ...homeNoLocation.data.items.slice(0, 1)]) {
    cleanup();
    const { container } = renderWithProviders(<Item row={row} />);
    expect(container.textContent).not.toContain('{{');
    if (row.kind === 'prompt') expect(screen.getByTestId('feed.set-location-device')).toBeTruthy();
    else if (row.kind !== 'suggestions')
      expect(screen.getAllByTestId('feed.item').length).toBeGreaterThan(0);
  }
});

/** The words of a text, one space before and after each, so a run of whole words can be found. */
function wordsOf(text: string): string {
  return ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `.replace(/ +/g, ' ');
}

/** A post that tags an office, and an office and two accounts. */
function taggedPosts(): Row[] {
  const row = data.items.find((item) => item.kind === 'post');
  if (row?.kind !== 'post') throw new Error('missing post');
  const account = {
    targetType: 'user' as const,
    label: 'test_fixture',
    slug: null,
    handle: 'test_fixture',
  };
  const office = {
    targetType: 'office' as const,
    id: 'fixture-office',
    label: 'Fixture County Board of Commissioners, Fixture District 2',
    slug: 'fixture-county-board-2',
    handle: null,
  };
  return [
    [office],
    [office, { ...account, id: 'fixture-account-1' }, { ...account, id: 'fixture-account-2' }],
  ].map((tags) => ({ ...row, post: { ...row.post, post: { ...row.post.post, tags } } }));
}

/** The links and buttons of a card. */
const CONTROLS = 'a[href], button, [role="link"], [role="button"]';

it.each([
  [360, 740],
  [1440, 900],
])(
  'every link and button of every card is named by the words it shows at %i x %i',
  (width, height) => {
    const rows: Row[] = [
      ...taggedPosts(),
      ...[
        homeFeed,
        homeLongText,
        homeAllUnknown,
        homeNoLocation,
        homeConfirmDistricts,
        homeItemVideo,
        homeItemRepost,
        homeItemOfficeShare,
        homeItemRunAgainst,
        homeItemSleeperWin,
        homeItemResults,
        homeItemDeadline,
        homeItemNewFiling,
        homeItemIssueSpotlight,
        homeItemPaidOffices,
        homeItemNationwideStory,
        homeItemSuggestions,
        homeFeedOfficeSuggestion,
      ].flatMap((state) => state.data.items),
    ];
    setViewport(width, height);
    // One cell takes one row after another, as the list hands a cell on.
    const view = renderWithProviders(<Item row={rows[0] as Row} />);
    let spaces = 0;
    let tagged = 0;
    for (const row of rows) {
      view.rerender(<Item row={row} />);
      // Found by selector: a search by role reads the style of every element, for every row.
      for (const control of view.container.querySelectorAll(CONTROLS)) {
        if (control.closest('[aria-hidden="true"]') !== null) continue;
        const name = control.getAttribute('aria-label') ?? control.textContent;
        expect(wordsOf(name), row.kind).toContain(wordsOf(control.textContent));
        // A space between two parts is as high as the box they share: a card scrolled part-way
        // never shows two parts without it.
        for (const hidden of control.querySelectorAll('[aria-hidden="true"]')) {
          if (hidden.textContent !== ' ') continue;
          const { position, top, bottom } = (hidden.parentElement as HTMLElement).style;
          expect([position, top, bottom], name).toEqual(['absolute', '0px', '0px']);
          spaces += 1;
        }
      }
      if (screen.queryByTestId('feed.item-office')?.textContent.includes('and 2 more tags')) {
        tagged += 1;
      }
    }
    expect(spaces).toBeGreaterThan(0);
    expect(tagged).toBe(1);
  },
);

it('exposes the visibility controls in order and closes the menu before acting', () => {
  const row = data.items.find((item) => item.kind === 'office');
  if (!row) throw new Error('Missing office fixture');
  const calls: string[] = [];
  const items = menuFor(
    {
      ...row,
      menu: { ...row.menu, onWhy: () => calls.push('why'), onHide: () => calls.push('hide') },
    },
    t,
    () => calls.push('close'),
  );
  expect(items.map((item) => item.id).filter((id) => id === 'why' || id === 'hide')).toEqual([
    'why',
    'hide',
  ]);
  items.find((item) => item.id === 'why')?.onSelect();
  expect(calls).toEqual(['close', 'why']);
  expect(presentReasonLabel({ ...row.item.reason, labelKey: 'future' }, t)).toBe(
    t('feed:why.popular'),
  );
});

it('disables write actions offline without disabling the explanation or share action', () => {
  const row = data.items.find((item) => item.kind === 'post');
  if (!row) throw new Error('missing post');
  const close = vi.fn();
  const menu = menuFor(row, t, close, true);
  expect(menu.find((item) => item.id === 'hide')?.disabled).toBe(true);
  expect(menu.find((item) => item.id === 'why')?.disabled).toBe(false);
  expect(menu.find((item) => item.id === 'share')?.disabled).toBe(false);
  for (const item of menu) if (item.disabled) item.onSelect();
  expect(close).not.toHaveBeenCalled();
});

type SuggestionsRow = Extract<Row, { kind: 'suggestions' }>;

/** The suggested candidates' module, each entry's follow action a spy kept under the entry's name. */
function watchedSuggestions(): { row: SuggestionsRow; follows: Map<string, Mock<() => void>> } {
  const row = homeSuggestionsPerson.data.items.find((item) => item.kind === 'suggestions');
  if (row?.kind !== 'suggestions') throw new Error('missing suggestions');
  const follows = new Map<string, Mock<() => void>>();
  const people = row.people.map((person): SuggestionEntry => {
    if (person.kind !== 'person') throw new Error('not a person');
    const follow = vi.fn<() => void>();
    follows.set(person.entry.person.name, follow);
    return { ...person, entry: { ...person.entry, onToggleFollow: follow } };
  });
  return { row: { ...row, people }, follows };
}

it('follows a suggested person from the module, and only that person', () => {
  const { row, follows } = watchedSuggestions();
  renderWithProviders(<Item row={row} />);
  const names = ['Fixture Candidate Lee', 'Fixture Candidate Ortiz', 'Fixture Candidate Park'];
  expect([...follows.keys()]).toEqual(names);
  const states = row.people.map((person) => {
    if (person.kind !== 'person') throw new Error('not a person');
    const { id, name, viewer } = person.entry.person;
    const button = screen.getByTestId(`feed.suggestions-${id}`);
    expect(button.getAttribute('role')).toBe('button');
    expect(button.getAttribute('aria-label')).toBe(
      `${viewer.following ? 'Following' : 'Follow'} ${name}`,
    );
    return button.textContent;
  });
  expect(states).toEqual(['Follow', 'Following', 'Follow']);
  // A candidate's row is an account's row: a name and the public reason, nothing more.
  const module = screen.getByTestId('feed.suggestions');
  expect(module.textContent).not.toMatch(/Filed|Qualified|On the ballot|Claimed|Verified/);

  fireEvent.click(screen.getByRole('button', { name: 'Follow Fixture Candidate Lee' }));
  expect(follows.get('Fixture Candidate Lee')).toHaveBeenCalledTimes(1);
  expect(follows.get('Fixture Candidate Ortiz')).not.toHaveBeenCalled();
  expect(follows.get('Fixture Candidate Park')).not.toHaveBeenCalled();
});

it('does not open the person when the follow button is pressed', () => {
  const { row, follows } = watchedSuggestions();
  renderWithProviders(<Item row={row} />);
  const lee = row.people[0];
  if (lee?.kind !== 'person') throw new Error('not a person');
  const link = screen.getByTestId(`feed.suggestions-row-${lee.entry.person.id}`);
  const button = screen.getByTestId(`feed.suggestions-${lee.entry.person.id}`);
  expect(link.getAttribute('href')).toBe(`/c/${lee.entry.person.slug}`);
  // Two targets side by side: the button is no part of the link.
  expect(link.contains(button)).toBe(false);
  expect(button.closest('a')).toBeNull();
  pressOrder.length = 0;
  fireEvent.click(button);
  expect(follows.get(lee.entry.person.name)).toHaveBeenCalledTimes(1);
  expect(pressOrder).toEqual([]);
  // The link still opens the person.
  fireEvent.click(link);
  expect(pressOrder).toEqual([`follow /c/${lee.entry.person.slug}`]);
  expect(follows.get(lee.entry.person.name)).toHaveBeenCalledTimes(1);
});

it('never follows an account for a person that shares its id', () => {
  const { row } = watchedSuggestions();
  const account = homeFeed.data.aside?.suggestions;
  if (!account || typeof account === 'string') throw new Error('missing aside suggestions');
  const user = account.find((entry) => entry.kind === 'user');
  const person = row.people[0];
  if (user?.kind !== 'user' || person?.kind !== 'person') throw new Error('missing entries');
  const followUser = vi.fn<() => void>();
  const followPerson = vi.fn<() => void>();
  const people: SuggestionEntry[] = [
    { ...user, entry: { ...user.entry, onToggleFollow: followUser } },
    {
      ...person,
      entry: {
        ...person.entry,
        person: { ...person.entry.person, id: user.entry.user.id },
        onToggleFollow: followPerson,
      },
    },
  ];
  renderWithProviders(<Item row={{ ...row, people }} />);
  fireEvent.click(screen.getByRole('button', { name: `Follow ${person.entry.person.name}` }));
  expect(followPerson).toHaveBeenCalledTimes(1);
  expect(followUser).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: `Follow ${user.entry.user.name ?? ''}` }));
  expect(followUser).toHaveBeenCalledTimes(1);
  expect(followPerson).toHaveBeenCalledTimes(1);
});

it('the suggestions module with an office', () => {
  const [first] = homeFeedOfficeSuggestion.data.items;
  if (first?.kind !== 'suggestions') throw new Error('the first item is no suggestions module');
  const [suggested, account, candidate] = first.people;
  if (suggested?.kind !== 'office' || account?.kind !== 'user' || candidate?.kind !== 'person') {
    throw new Error('not an office, an account and a candidate');
  }
  const follow = vi.fn<() => void>();
  const followAccount = vi.fn<() => void>();
  const people: SuggestionEntry[] = [
    {
      ...suggested,
      entry: {
        ...suggested.entry,
        actions: { ...suggested.entry.actions, onToggleFollow: follow },
      },
    },
    { ...account, entry: { ...account.entry, onToggleFollow: followAccount } },
    candidate,
  ];
  renderWithProviders(<Item row={{ ...first, people }} />);
  const module = screen.getByTestId('feed.suggestions');
  expect(within(module).getByRole('heading', { name: 'Suggested follows' })).toBeTruthy();
  expect(within(module).queryByText('People in your races')).toBeNull();
  const { office } = suggested.entry;
  expect(
    within(module)
      .getAllByRole('link')
      .map((link) => link.getAttribute('data-testid')),
  ).toEqual(
    [office.id, account.entry.user.id, candidate.entry.person.id].map(
      (id) => `feed.suggestions-row-${id}`,
    ),
  );
  const row = within(module).getByTestId(`feed.suggestions-row-${office.id}`);
  expect(within(row).getByText('Fixture Town Council, Fixture Second County')).toBeTruthy();
  expect(within(row).getByText('Similar to your offices')).toBeTruthy();
  expect(row.getAttribute('aria-label')).toBe(
    'Fixture Town Council, Fixture Second County. Similar to your offices',
  );
  expect(row.getAttribute('href')).toBe(`/office/${office.slug}`);
  const button = within(module).getByTestId(`feed.suggestions-${office.id}`);
  expect(button.getAttribute('aria-label')).toBe(
    'Follow Fixture Town Council, Fixture Second County',
  );
  expect(row.contains(button)).toBe(false);
  pressOrder.length = 0;
  fireEvent.click(button);
  expect(follow).toHaveBeenCalledTimes(1);
  expect(followAccount).not.toHaveBeenCalled();
  // Following from the row opens no office.
  expect(pressOrder).toEqual([]);
});

it('the people module keeps its title', () => {
  const [first] = homeItemSuggestions.data.items;
  if (first?.kind !== 'suggestions') throw new Error('the first item is no suggestions module');
  expect(first.people.some((entry) => entry.kind === 'office')).toBe(false);
  renderWithProviders(<Item row={first} />);
  const module = screen.getByTestId('feed.suggestions');
  expect(within(module).getByRole('heading', { name: 'People in your races' })).toBeTruthy();
  expect(within(module).queryByText('Suggested follows')).toBeNull();
});

it('offers Report on a new filing and on no other office card', () => {
  const ids = (row: Row | undefined) => menuFor(row, t, vi.fn()).map((item) => item.id);
  const offices = data.items.filter((item) => item.kind === 'office');
  const filing = offices.find((item) => item.item.type === 'new_filing');
  if (!filing) throw new Error('missing filing');
  expect(ids(filing)).toEqual(['share', 'why', 'hide', 'report']);
  // Report is worded and drawn as the items before it: nothing in the menu is destructive.
  expect(menuFor(filing, t, vi.fn()).some((item) => item.destructive === true)).toBe(false);
  offices.push(...homeItemResults.data.items.slice(0, 1).filter((item) => item.kind === 'office'));
  for (const type of ['run_against', 'sleeper_win', 'results', 'deadline'] as const) {
    const row = offices.find((item) => item.item.type === type);
    if (!row) throw new Error(`missing ${type}`);
    expect(ids(row)).toEqual(['share', 'why', 'hide']);
  }
  const carousels = data.items.filter((item) => item.kind === 'carousel');
  expect(carousels.length).toBeGreaterThan(0);
  for (const row of carousels) {
    expect(ids(row)).toEqual(expect.arrayContaining(['why', 'hide']));
    expect(ids(row)).not.toContain('report');
  }
  // The menu follows the item's own menu: with no report target there is no Report.
  expect(ids({ ...filing, menu: { ...filing.menu, onReport: null } })).toEqual([
    'share',
    'why',
    'hide',
  ]);
});

it('a card drawn before the account has said whether sharing is open keeps the place of its icon', () => {
  const row = data.items.find((item) => item.kind === 'office');
  if (!row) throw new Error('missing office');
  const actions = { ...row.office.actions, onShare: vi.fn() };
  const shared = { ...row, office: { ...row.office, actions } };
  setSharesOpen(null);
  const { unmount } = renderWithProviders(<Item row={shared} />);
  const held = 'feed.item-share-held';
  expect(screen.queryByTestId(held)).not.toBeNull();
  expect(screen.queryByTestId('feed.item-share')).toBeNull();
  // Closed: the place stays empty, so nothing on the card moves.
  act(() => {
    setSharesOpen(false);
  });
  expect(screen.queryByTestId(held)).not.toBeNull();
  // Open: the icon stands in it.
  act(() => {
    setSharesOpen(true);
  });
  expect(screen.queryByTestId(held)).toBeNull();
  expect(screen.queryByTestId('feed.item-share')).not.toBeNull();
  unmount();
  // A card drawn after the answer has no place for what never comes.
  act(() => {
    setSharesOpen(false);
  });
  renderWithProviders(<Item row={shared} />);
  expect(screen.queryByTestId(held)).toBeNull();
});
