import { userPageMeta } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useImperativeHandle } from 'react';
import type { ReactElement, ReactNode, Ref } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { headFake } from '@/test/platform/head';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock } from '@/test/router-mock';

import { UserDocumentTitle } from '../components/user-document-title';
import { loadUserPage } from '../components/user-page-loader';
import * as fixtures from '../view-models/user-profile.fixtures';
import type { FollowListViewModel, UserProfileViewModel } from '../view-models/user-profile.types';

import { UserProfileScreen, UserProfileScreenView } from './user-profile-screen';

/** The two methods of the library's list that the screen's lists call. */
type Handle = { scrollToOffset: () => void; getScrollableNode: () => null };

/** What a list hands the list library, as far as the stand-in reads it. */
type Handed = {
  ref?: Ref<Handle>;
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};

// jsdom lays nothing out, so the library draws a header and a footer and no item there. A stand-in
// that draws every item takes its place.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    const { ref, data, renderItem, keyExtractor } = props;
    // The stand-in draws no scroll element, so there is nothing to scroll and no node to give.
    useImperativeHandle(
      ref,
      () => ({ scrollToOffset: () => undefined, getScrollableNode: () => null }),
      [],
    );
    const items = data ?? [];
    return createElement(
      'div',
      { 'data-stand-in': 'list' },
      createElement('div', { 'data-part': 'header' }, props.ListHeaderComponent),
      items.map((item, index) =>
        createElement(
          'div',
          { key: keyExtractor?.(item, index) ?? String(index), 'data-cell': index },
          renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
      createElement('div', { 'data-part': 'footer' }, props.ListFooterComponent),
    );
  }
  return { ...actual, FlashList: StandIn };
});

// The screen's links go through the router; the screen asks it whether it is in front.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    Link: TestLink,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// The image library does not load in this environment. This stands in for its view: a picture
// named by nothing.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div', { 'data-stand-in': 'photo' }),
}));

// The route's screen reads its view-model from a hook; here the hook answers the value a case sets.
const hook = vi.hoisted(() => {
  const state: { vm: unknown; handles: string[] } = { vm: null, handles: [] };
  return state;
});

vi.mock('../view-models/use-user-profile-view-model', () => ({
  useUserProfileViewModel: (input: { handle: string }): unknown => {
    hook.handles.push(input.handle);
    return hook.vm;
  },
}));

type ReadyUser = Extract<UserProfileViewModel, { status: 'ready' }>;

const FIXTURES: Readonly<Record<string, UserProfileViewModel>> = fixtures;
/** The moment the fixtures' days were worked out from: their "today". */
const NOW = new Date();
const NARROW = [360, 740] as const;
const COMPACT = [430, 932] as const;
/** The roles of everything a person can press, tick, choose or type in. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on the page has a name a screen reader says. */
function expectNamedControls(fixture: string): void {
  for (const role of CONTROL_ROLES) {
    expect(
      screen.queryAllByRole(role, { name: /\S/u }),
      `${fixture}: a ${role} with no name`,
    ).toHaveLength(screen.queryAllByRole(role).length);
  }
}
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
const SCREEN = 'profile.user-screen';
const GRID = 'profile.post-grid';
const LIST = 'profile.follow-list';
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9_.-]+$/;

/** Renders the screen from one view-model in a window, in place of whatever was drawn before. */
function draw(
  vm: UserProfileViewModel,
  viewport: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <UserProfileScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  );
  return screen.getByTestId(SCREEN);
}

/** A ready fixture with its data changed as given. */
function withData(vm: ReadyUser, data: Partial<ReadyUser['data']>): ReadyUser {
  return { ...vm, data: { ...vm.data, ...data } };
}

/** The list a fixture holds open. */
function listOf(vm: ReadyUser): FollowListViewModel {
  const list = vm.data.followList;
  if (list === null) {
    throw new Error('the fixture holds no list');
  }
  return list;
}

function readsLayout(element: Element): boolean {
  return typeof Reflect.get(element, '__reactLayoutHandler') === 'function';
}

/**
 * Tells an element its size, as the first layout does. jsdom lays nothing out, so the handler the
 * page keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function tell(element: Element, width: number): void {
  const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
  if (typeof handler !== 'function') {
    throw new Error('the element does not read its layout');
  }
  Reflect.apply(handler, element, [
    { nativeEvent: { layout: { x: 0, y: 0, width, height: width } } },
  ]);
}

/**
 * The grid of posts, laid out at this width with the box round it, as a page lays both out
 * together: the grid draws nothing until it knows how wide it is.
 */
function gridAt(width: number): HTMLElement {
  const part = screen.getAllByTestId(GRID).find(readsLayout);
  if (part === undefined) {
    throw new Error('the grid does not read its layout');
  }
  const box = part.parentElement;
  act(() => {
    if (box !== null && readsLayout(box)) tell(box, width);
    tell(part, width);
  });
  return screen.getByTestId(GRID);
}

/** The posts the grid draws: one link a cell. */
function cellsOf(grid: HTMLElement): HTMLElement[] {
  return [...grid.querySelectorAll<HTMLElement>('[data-cell] [role="link"]')];
}

/** How many cells of the grid stand in one row of it, from the width its first cell is given. */
function columnsOf(grid: HTMLElement, width: number): number {
  const cell = [...grid.querySelectorAll<HTMLElement>('[data-cell] *')].find((part) =>
    part.style.width.endsWith('px'),
  );
  if (cell === undefined) {
    throw new Error('no cell of the grid is given a width');
  }
  return Math.round(width / Number.parseFloat(cell.style.width));
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

/** True when `first` stands before `second` in the page. */
function before(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** The box a button draws: its fill, its edge and its height. */
function boxOf(target: HTMLElement): HTMLElement {
  const box = target.querySelector<HTMLElement>('[style*="min-height"]');
  if (box === null) {
    throw new Error('the button draws no box');
  }
  return box;
}

/** The menu the bar's action opens, opened. */
function openMenu(): HTMLElement {
  fireEvent.click(screen.getByTestId('profile.more-bar'));
  return screen.getByRole('menu');
}

beforeEach(() => {
  markNavigationReady();
});

afterEach(() => {
  cleanup();
  resetRouterMock();
  resetNavigationState();
  hook.vm = null;
  hook.handles = [];
});

// What draws a loaded account arrives on demand: loaded first, every case draws the page at once.
beforeAll(async () => {
  await loadUserPage();
});

describe('UserProfileScreenView', () => {
  it('has a fixture for every state', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(31);
  });

  // One case a theme and a width, so each stays short on a slow machine.
  it.each([
    ['light', COMPACT],
    ['dark', COMPACT],
    ['light', EXPANDED],
  ] as const)(
    'renders every fixture with named controls (%s, %j)',
    (theme, viewport) => {
      const errors = vi.spyOn(console, 'error');
      const warnings = vi.spyOn(console, 'warn');
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm, viewport, { theme });
        if (vm.status === 'ready' && !vm.data.blockedByViewer) {
          gridAt(viewport[0]);
        }
        expect(document.body.textContent, name).not.toContain('{{');
        expect(document.body.textContent, name).not.toMatch(/\b(profile|common|errors|safety):/);
        // One main heading at most: the name, or the sentence of a full-screen state.
        expect(screen.queryAllByRole('heading', { level: 1 }).length, name).toBeLessThanOrEqual(1);
        // On a phone every state keeps the way back; from medium up an account has no bar over it.
        const bar = viewport === COMPACT || !(vm.status === 'ready' || vm.status === 'loading');
        expect(screen.queryByTestId('shell.app-bar-back') !== null, name).toBe(bar);
        // A name does not change with the theme: the light pass reads them at each width.
        if (theme === 'light') {
          expectNamedControls(name);
        }
        if (vm.status === 'ready') {
          const { profile } = vm.data;
          expect(screen.getAllByTestId('profile.header'), name).toHaveLength(1);
          expect(screen.getByRole('heading', { level: 1 }).textContent, name).toBe(
            profile.name ?? `@${profile.handle}`,
          );
        }
        // Everything a person can press carries an id.
        for (const element of root.querySelectorAll('[role="button"], [role="link"], a')) {
          expect(element.getAttribute('data-testid') ?? '', name).toMatch(TEST_ID);
        }
      }
      expect(errors).not.toHaveBeenCalled();
      expect(warnings).not.toHaveBeenCalled();
      errors.mockRestore();
      warnings.mockRestore();
      // Reading every control's name takes longer than drawing it, on a slow machine most of all.
    },
    60_000,
  );

  it('the app bar shows the handle and the way back', () => {
    draw(fixtures.userDefault);
    const header = screen.getByTestId('profile.header');
    // The handle stands once, in the bar, and is no heading.
    const outside = screen.getAllByText('@test_bell');
    expect(outside).toHaveLength(1);
    expect(outside[0]?.getAttribute('role')).not.toBe('heading');
    expect(before(outside[0] as HTMLElement, header)).toBe(true);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bell Fixture');
    // So does the menu, once.
    expect(nameOf(screen.getByTestId('profile.more-bar'))).toBe('More actions');
    expect(screen.queryByTestId('profile.more')).toBeNull();
    // From medium up the header alone says whose page it is, and holds the menu.
    for (const viewport of [MEDIUM, EXPANDED]) {
      draw(fixtures.userDefault, viewport);
      expect(screen.getAllByText('@test_bell')).toHaveLength(1);
      expect(screen.queryByTestId('profile.more-bar')).toBeNull();
      expect(nameOf(screen.getByTestId('profile.more'))).toBe('More actions');
    }
  });

  it('the header shows the bio, the link and the counts', () => {
    const onOpenFollowers = vi.fn<() => void>();
    const onOpenFollowing = vi.fn<() => void>();
    draw(withData(fixtures.userDefault, { onOpenFollowers, onOpenFollowing }));
    const header = screen.getByTestId('profile.header');
    expect(header.textContent).toContain('Notes on the county board, the schools and the parks');
    const link = screen.getByTestId('profile.header-link');
    expect(link.textContent).toBe('example.test');
    expect(link.getAttribute('href')).toBe('https://example.test/bell');
    const stats = screen.getByTestId('profile.header-stats');
    expect(stats.textContent).toBe('18 posts1,204 followers87 following');
    // The two counts that open a list are buttons; the posts are text.
    expect(within(stats).getAllByRole('button').map(nameOf)).toEqual([
      '1,204 followers',
      '87 following',
    ]);
    fireEvent.click(screen.getByTestId('profile.followers'));
    expect(onOpenFollowers).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('profile.following'));
    expect(onOpenFollowing).toHaveBeenCalledTimes(1);
  });

  it('follow carries profile.follow', () => {
    const onToggleFollow = vi.fn<() => void>();
    draw(withData(fixtures.userDefault, { onToggleFollow }));
    const follow = screen.getByTestId('profile.follow');
    expect(screen.getByTestId('profile.header').contains(follow)).toBe(true);
    expect(follow.getAttribute('role')).toBe('button');
    expect(follow.textContent).toBe('Follow');
    expect(nameOf(follow)).toContain('Bell Fixture');
    fireEvent.click(follow);
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    // Followed already: the same button says so.
    const base = fixtures.userDefault.data.profile;
    draw(
      withData(fixtures.userDefault, {
        profile: { ...base, viewer: { ...base.viewer, following: true } },
      }),
    );
    expect(screen.getByTestId('profile.follow').textContent).toBe('Following');
    // No way to edit another account's profile.
    expect(screen.queryByTestId('profile.edit')).toBeNull();
  });

  it('userCanMessage shows a quieter Message link to its messageHref with profile.message-button', () => {
    const { messageHref } = fixtures.userCanMessage.data;
    for (const theme of ['light', 'dark'] as const) {
      draw(fixtures.userCanMessage, COMPACT, { theme });
      const message = screen.getByTestId('profile.message-button');
      expect(screen.getByTestId('profile.header').contains(message)).toBe(true);
      expect(message.getAttribute('role')).toBe('link');
      expect(message.getAttribute('href')).toBe(messageHref);
      expect(message.textContent).toBe('Message');
      expect(nameOf(message)).toBe('Message');
      expect(message.querySelector('svg')).toBeNull();
      // Follow is the one solid button; Message stands beside it at the same height.
      const follow = boxOf(screen.getByTestId('profile.follow'));
      const box = boxOf(message);
      expect(box.style.backgroundColor).not.toBe('');
      expect(box.style.backgroundColor).not.toBe(follow.style.backgroundColor);
      expect(box.style.minHeight).toBe(follow.style.minHeight);
      expect(box.style.borderRadius).toBe(follow.style.borderRadius);
    }
    // A conversation the two already have is where the link leads.
    draw(withData(fixtures.userCanMessage, { messageHref: '/messages/c1' }));
    expect(screen.getByTestId('profile.message-button').getAttribute('href')).toBe('/messages/c1');
  });

  it('userDefault, userOwn, userBlocked and userSignedOut show no Message', () => {
    for (const vm of [
      fixtures.userDefault,
      fixtures.userOwn,
      fixtures.userBlocked,
      fixtures.userSignedOut,
    ]) {
      expect(vm.data.messageHref).toBeNull();
    }
    for (const [name, vm] of Object.entries(FIXTURES)) {
      draw(vm);
      const shown = screen.queryAllByTestId('profile.message-button');
      expect(shown, name).toHaveLength(
        vm.status === 'ready' && vm.data.messageHref !== null ? 1 : 0,
      );
      if (shown.length === 0) {
        expect(screen.queryByRole('link', { name: 'Message' }), name).toBeNull();
        expect(screen.queryByRole('button', { name: 'Message' }), name).toBeNull();
      }
    }
    // The link alone decides: what the profile says of messaging draws nothing by itself.
    const base = fixtures.userDefault.data.profile;
    draw(withData(fixtures.userDefault, { profile: { ...base, canMessage: true } }));
    expect(screen.queryByTestId('profile.message-button')).toBeNull();
    draw(withData(fixtures.userDefault, { messageHref: '/messages/c1' }));
    expect(screen.getByTestId('profile.message-button').getAttribute('href')).toBe('/messages/c1');
  });

  it('the Message button follows Follow in the actions', () => {
    draw(fixtures.userCanMessage);
    const header = screen.getByTestId('profile.header');
    const follow = screen.getByTestId('profile.follow');
    const message = screen.getByTestId('profile.message-button');
    expect(before(follow, message)).toBe(true);
    // On a phone the two stand under everything else the header says; the bar holds the menu.
    expect(before(screen.getByTestId('profile.header-stats'), follow)).toBe(true);
    expect(
      [...header.querySelectorAll('[role="button"], [role="link"]')]
        .map((each) => each.getAttribute('data-testid'))
        .slice(-2),
    ).toEqual(['profile.follow', 'profile.message-button']);
    expect(header.contains(screen.getByTestId('profile.more-bar'))).toBe(false);
    // Following already: Message keeps its place after the same button.
    const base = fixtures.userCanMessage.data.profile;
    draw(
      withData(fixtures.userCanMessage, {
        profile: { ...base, viewer: { ...base.viewer, following: true } },
      }),
    );
    expect(
      before(screen.getByTestId('profile.follow'), screen.getByTestId('profile.message-button')),
    ).toBe(true);
  });

  it('own profile shows Edit profile and no follow, no report, no block', () => {
    draw(fixtures.userOwn);
    const edit = screen.getByTestId('profile.edit');
    expect(nameOf(edit)).toBe('Edit profile');
    expect(edit.getAttribute('role')).toBe('link');
    expect(edit.getAttribute('href')).toBe('/settings/profile');
    expect(screen.queryByTestId('profile.follow')).toBeNull();
    const menu = openMenu();
    expect(within(menu).getAllByRole('menuitem').map(nameOf)).toEqual(['Share']);
    expect(screen.queryByTestId('profile.menu-report')).toBeNull();
    expect(screen.queryByTestId('profile.menu-block')).toBeNull();
  });

  it('a visitor reads the counts and is offered no follow', () => {
    draw(fixtures.userSignedOut);
    const stats = screen.getByTestId('profile.header-stats');
    expect(stats.textContent).toBe('18 posts1,204 followers87 following');
    expect(within(stats).queryAllByRole('button')).toHaveLength(0);
    expect(within(stats).queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryByTestId('profile.follow')).toBeNull();
    expect(screen.queryByTestId('profile.edit')).toBeNull();
    expect(within(openMenu()).getAllByRole('menuitem').map(nameOf)).toEqual(['Share']);
  });

  it('the menu offers Share, Report and Block @test_bell', () => {
    const onShare = vi.fn<() => void>();
    const onReport = vi.fn<() => void>();
    const onBlock = vi.fn<() => void>();
    const { menu } = fixtures.userDefault.data;
    draw(withData(fixtures.userDefault, { menu: { ...menu, onShare, onReport, onBlock } }));
    expect(screen.queryByRole('menu')).toBeNull();
    const items = within(openMenu()).getAllByRole('menuitem');
    expect(items.map((item) => item.getAttribute('data-testid'))).toEqual([
      'profile.menu-share',
      'profile.menu-report',
      'profile.menu-block',
    ]);
    expect(items.map(nameOf)).toEqual(['Share', 'Report', 'Block @test_bell']);
    fireEvent.click(screen.getByTestId('profile.menu-block'));
    expect(onBlock).toHaveBeenCalledTimes(1);
    expect(onShare).not.toHaveBeenCalled();
    expect(onReport).not.toHaveBeenCalled();
  });

  it('the report sheet, the block dialog and the share menu open over the profile', () => {
    draw(fixtures.userReportOpen);
    expect(screen.getByTestId('safety.report-sheet')).toBeTruthy();
    draw(fixtures.userBlockOpen);
    expect(screen.getByTestId('safety.block-dialog')).toBeTruthy();
    draw(fixtures.userShareMenu);
    expect(screen.getByTestId('safety.share-menu')).toBeTruthy();
    draw(fixtures.userDefault);
    expect(screen.queryByTestId('safety.report-sheet')).toBeNull();
    expect(screen.queryByTestId('safety.block-dialog')).toBeNull();
    expect(screen.queryByTestId('safety.share-menu')).toBeNull();
  });

  it('the blocked state hides counts and grid and offers Unblock', () => {
    const onUnblock = vi.fn<() => void>();
    draw(withData(fixtures.userBlocked, { onUnblock }));
    const header = screen.getByTestId('profile.header');
    // Who it is, and the one sentence.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bell Fixture');
    expect(within(header).getByText('You blocked this account.')).toBeTruthy();
    // Nothing the account wrote, no count, no run and no post.
    expect(header.textContent).not.toContain('Notes on the county board');
    expect(screen.queryByTestId('profile.header-link')).toBeNull();
    expect(screen.queryByTestId('profile.header-stats')).toBeNull();
    expect(header.textContent).not.toMatch(/followers?|following|posts?/i);
    expect(screen.queryByTestId(GRID)).toBeNull();
    expect(screen.queryByText('Running for')).toBeNull();
    expect(screen.queryByTestId('profile.follow')).toBeNull();
    // One action in the header; the menu is the bar's.
    const unblock = screen.getByTestId('profile.unblock');
    expect(nameOf(unblock)).toBe('Unblock');
    expect(within(header).getAllByRole('button')).toEqual([unblock]);
    expect(screen.getByTestId('profile.more-bar')).toBeTruthy();
    fireEvent.click(unblock);
    expect(onUnblock).toHaveBeenCalledTimes(1);
  });

  it('not found reads "This account is not available."', () => {
    const onRetry = vi.fn<() => void>();
    draw({ ...fixtures.userNotFound, onRetry });
    expect(
      screen.getByRole('heading', { level: 1, name: 'This account is not available.' }),
    ).toBeTruthy();
    // Nothing of an account, and nothing to try again: the same sentence whatever the reason.
    expect(screen.queryByTestId('profile.header')).toBeNull();
    expect(screen.queryByTestId('profile.user-retry')).toBeNull();
    expect(screen.queryByTestId('profile.more')).toBeNull();
    expect(screen.queryByTestId('profile.more-bar')).toBeNull();
    expect(screen.queryByText('Try again')).toBeNull();
  });

  it('the followers list', () => {
    const onClose = vi.fn<() => void>();
    const list = listOf(fixtures.userFollowers);
    draw(withData(fixtures.userFollowers, { followList: { ...list, onClose } }));
    const sheet = screen.getByTestId(LIST);
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(within(sheet).getByRole('heading', { name: 'Followers' })).toBeTruthy();
    const rows = within(sheet).getAllByTestId(`${LIST}-row`);
    expect(rows.map((row) => row.getAttribute('href'))).toEqual(
      list.list.items.map((item) => item.entry.href),
    );
    // A small Follow button on every account the view-model offers one for.
    const offered = list.list.items.filter(
      (item) => item.kind === 'user' && item.entry.onToggleFollow !== null,
    );
    expect(within(sheet).getAllByTestId(`${LIST}-follow`)).toHaveLength(offered.length);
    expect(within(sheet).queryByText('Showing the first 1,000.')).toBeNull();
    // The profile stays under it, and the list is not a page of its own.
    expect(screen.getByTestId('profile.header')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('the capped list ends with "Showing the first 1,000."', () => {
    draw(fixtures.userFollowersCapped);
    const sheet = screen.getByTestId(LIST);
    const rows = within(sheet).getAllByTestId(`${LIST}-row`);
    const line = within(sheet).getByText('Showing the first 1,000.');
    expect(before(rows.at(-1) as HTMLElement, line)).toBe(true);
  });

  it('an empty list says so', () => {
    draw(fixtures.userFollowersEmpty);
    const sheet = screen.getByTestId(LIST);
    expect(within(sheet).getByText('No followers yet.')).toBeTruthy();
    expect(within(sheet).queryAllByTestId(`${LIST}-row`)).toHaveLength(0);
    const followList = listOf(fixtures.userFollowersEmpty);
    draw(
      withData(fixtures.userFollowersEmpty, { followList: { ...followList, which: 'following' } }),
    );
    expect(within(screen.getByTestId(LIST)).getByText('Not following anyone yet.')).toBeTruthy();
    expect(
      within(screen.getByTestId(LIST)).getByRole('heading', { name: 'Following' }),
    ).toBeTruthy();
  });

  it('the following list draws accounts, people and offices', () => {
    for (const vm of [fixtures.userFollowing, fixtures.userFollowingOwner]) {
      const list = listOf(vm);
      draw(vm);
      const sheet = screen.getByTestId(LIST);
      const rows = within(sheet).getAllByTestId(`${LIST}-row`);
      expect(rows.map((row) => row.getAttribute('href'))).toEqual(
        list.list.items.map((item) => item.entry.href),
      );
      // A person from public records and an office carry no Follow button here.
      const accounts = list.list.items.filter(
        (item) => item.kind === 'user' && item.entry.onToggleFollow !== null,
      );
      expect(within(sheet).queryAllByTestId(`${LIST}-follow`)).toHaveLength(accounts.length);
    }
    // The owner's list holds every kind.
    expect(listOf(fixtures.userFollowingOwner).list.items.map((item) => item.kind)).toEqual(
      expect.arrayContaining(['user', 'person', 'office']),
    );
  });

  it('the list is a sheet on a phone and a dialog on a wider screen', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      draw(fixtures.userFollowers, viewport);
      const sheet = screen.getByTestId(LIST);
      expect(sheet.getAttribute('role'), String(viewport[0])).toBe('dialog');
      expect(within(sheet).getAllByTestId(`${LIST}-row`).length, String(viewport[0])).toBe(
        listOf(fixtures.userFollowers).list.items.length,
      );
      // A phone's sheet has a grabber; a dialog has none.
      expect(screen.queryAllByTestId(`${LIST}-grabber`).length, String(viewport[0])).toBe(
        viewport === COMPACT ? 1 : 0,
      );
    }
  });

  it('opens the followers list as a dialog at medium and expanded', () => {
    for (const viewport of [MEDIUM, EXPANDED]) {
      draw(fixtures.userFollowers, viewport);
      const dialog = screen.getByRole('dialog', { name: 'Followers' });
      expect(dialog, String(viewport[0])).toBe(screen.getByTestId(LIST));
      // A sheet's handle is the phone's: nothing here closes the list but the dialog's own scrim.
      expect(
        screen.queryAllByLabelText('Close').map((element) => element.getAttribute('data-testid')),
        String(viewport[0]),
      ).toEqual([`${LIST}-scrim`]);
    }
    // On a phone the same list is the sheet, whose handle closes it too.
    draw(fixtures.userFollowers, COMPACT);
    expect(
      screen.queryAllByLabelText('Close').map((element) => element.getAttribute('data-testid')),
    ).toContain(`${LIST}-grabber`);
  });

  it('the Running tab shows only what the view-model holds', () => {
    draw(fixtures.userRunning);
    gridAt(COMPACT[0]);
    // The posts come first, and the offices stand behind their own tab.
    expect(screen.getAllByRole('tab').map(nameOf)).toEqual(['Posts', 'Running']);
    expect(nameOf(screen.getByRole('tablist'))).toBe('Sections of this profile');
    expect(cellsOf(screen.getByTestId(GRID)).length).toBeGreaterThan(0);
    expect(screen.queryAllByTestId('profile.user-running-row')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('profile.tab-running'));
    expect(nameOf(screen.getByRole('tabpanel'))).toBe('Running');
    expect(screen.queryByTestId(GRID)).toBeNull();
    const rows = screen.getAllByTestId('profile.user-running-row');
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.getAttribute('href'))).toEqual(
      fixtures.userRunning.data.running.map((item) => item.officeHref),
    );
    expect(rows[0]?.textContent).toContain('Fixture School Board Member');
    expect(rows[0]?.textContent).toContain('Not verified · ');
    expect(rows[0]?.textContent).not.toContain('Filed · ');
    expect(rows[1]?.textContent).toContain('Fixture City Council Member');
    expect(rows[1]?.textContent).toContain('Filed · ');
    expect(rows[1]?.textContent).not.toContain('Not verified');
    // The header and the tabs stay over them.
    expect(before(screen.getByTestId('profile.header'), screen.getByRole('tablist'))).toBe(true);
    expect(before(screen.getByRole('tablist'), rows[0] as HTMLElement)).toBe(true);
    // An account with no public run has its posts alone: no tab, no chip, no empty section.
    draw(fixtures.userDefault);
    gridAt(COMPACT[0]);
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByTestId('profile.running-chip')).toBeNull();
    // Issues and places are never shown on another account's page.
    expect(screen.getByTestId(SCREEN).textContent).not.toMatch(/issues?|district|location/i);
  });

  it('the first office an account runs for is a chip in its header', () => {
    const [first] = fixtures.userRunning.data.running;
    if (first === undefined) throw new Error('the fixture runs for something');
    for (const viewport of [NARROW, COMPACT, MEDIUM, EXPANDED]) {
      draw(fixtures.userRunning, viewport);
      const chip = screen.getByTestId('profile.running-chip');
      expect(screen.getByTestId('profile.header').contains(chip)).toBe(true);
      expect(chip.getAttribute('href')).toBe(first.officeHref);
      // Said by the person and not found in a filing: the chip says so in its name and its tag.
      expect(nameOf(chip)).toBe('Running for Fixture School Board Member. Not verified');
      expect(within(chip).getByText('Not verified')).toBeTruthy();
      // The words on it, read in a row, are the words of its name.
      expect(chip.textContent).toBe('Running for Fixture School Board Member Not verified');
    }
    // On a phone with large text the tag gives the title its room; the name still says it.
    draw(fixtures.userRunning, COMPACT, { textScale: 1.3 });
    const large = screen.getByTestId('profile.running-chip');
    expect(within(large).queryByText('Not verified')).toBeNull();
    expect(nameOf(large)).toContain('Not verified');
  });

  it('keeps one bar over the page on a phone, and the tabs work with the arrow keys', () => {
    draw(fixtures.userRunning);
    gridAt(COMPACT[0]);
    const posts = screen.getByTestId('profile.tab-posts');
    act(() => {
      posts.focus();
    });
    fireEvent.keyDown(posts, { key: 'ArrowRight' });
    expect(screen.getByTestId('profile.tab-running').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByTestId('profile.tab-running'));
  });

  it('the grid has three columns at every width', () => {
    for (const viewport of [NARROW, COMPACT, MEDIUM, EXPANDED]) {
      draw(fixtures.userDefault, viewport);
      const grid = gridAt(viewport[0]);
      expect(columnsOf(grid, viewport[0]), String(viewport[0])).toBe(3);
      const cells = cellsOf(grid);
      expect(cells, String(viewport[0])).toHaveLength(fixtures.userDefault.data.posts.items.length);
      for (const cell of cells) {
        expect(cell.getAttribute('href')).toMatch(/^\/p\/[0-9a-f-]+$/);
        expect(cell.getAttribute('data-testid')).toMatch(/^profile\.post-grid-/);
      }
      // The header is drawn once: the grid carries it as its first item.
      expect(screen.getAllByTestId('profile.header')).toHaveLength(1);
    }
  });

  it('the grid waits in the shape of nine cells at every width', () => {
    for (const viewport of [NARROW, COMPACT, EXPANDED]) {
      // The whole page is loading: the header's first block says so, and the cells say nothing.
      draw(fixtures.userLoading, viewport);
      act(() => {
        tell(screen.getByTestId(GRID), viewport[0]);
      });
      expect(screen.getAllByRole('progressbar'), String(viewport[0])).toHaveLength(1);
      const quiet = within(screen.getByTestId(GRID)).getAllByRole('progressbar', { hidden: true });
      expect(quiet, String(viewport[0])).toHaveLength(9);
      // Three to a row: each as wide as a third of the grid, less the gaps between them.
      const widths = quiet.map((block) => Number.parseFloat(block.style.width));
      expect(new Set(widths).size).toBe(1);
      expect((widths[0] ?? 0) * 3).toBeLessThanOrEqual(viewport[0]);
      expect((widths[0] ?? 0) * 4).toBeGreaterThan(viewport[0]);

      // The posts alone are loading: the header stays, and one cell says that more is coming.
      const posts = { ...fixtures.userDefault.data.posts, items: [], status: 'loading' as const };
      draw(withData(fixtures.userDefault, { posts }), viewport);
      act(() => {
        tell(screen.getByTestId(GRID), viewport[0]);
      });
      expect(screen.getAllByTestId('profile.header')).toHaveLength(1);
      const grid = screen.getByTestId(GRID);
      expect(within(grid).getAllByRole('progressbar', { hidden: true })).toHaveLength(9);
      expect(within(grid).getAllByRole('progressbar')).toHaveLength(1);
      expect(cellsOf(grid)).toHaveLength(0);
    }
  });

  it('an account with no posts says so under its header', () => {
    draw(fixtures.userNoPosts);
    const grid = gridAt(COMPACT[0]);
    expect(screen.getByRole('heading', { name: 'No posts yet.' })).toBeTruthy();
    expect(cellsOf(grid)).toHaveLength(0);
    expect(screen.getByTestId('profile.header-stats').textContent).toBe(
      '0 posts1,204 followers87 following',
    );
    // Nothing is offered to a reader of someone else's empty page.
    expect(screen.queryByText('Create a post')).toBeNull();
  });

  it('long text wraps, and only a long name is cut', () => {
    const { profile } = fixtures.userLongText.data;
    for (const scale of [1, 1.3]) {
      draw(fixtures.userLongText, NARROW, { textScale: scale });
      gridAt(NARROW[0]);
      const heading = screen.getByRole('heading', { level: 1 });
      expect(heading.textContent, String(scale)).toBe(profile.name);
      // Two lines of it, and all of it with larger text.
      expect(heading.style.webkitLineClamp, String(scale)).toBe(scale === 1 ? '2' : '');
      expect(heading.style.height, String(scale)).toBe('');
      // Counts in the millions are written out with their separators.
      expect(screen.getByTestId('profile.header-stats').textContent, String(scale)).toMatch(
        /\d,\d{3},\d{3} followers/,
      );
    }
  });

  it('generic states', () => {
    // Loading: blocks in the shape of the header and of the grid, and no word of an account.
    draw(fixtures.userLoading);
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.queryByTestId('profile.header')).toBeNull();
    expect(screen.queryByText(/^@/)).toBeNull();
    expect(screen.queryByTestId('profile.more')).toBeNull();
    // A screen reader meets one busy indicator: the others say nothing new.
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.getAllByRole('progressbar', { hidden: true }).length).toBeGreaterThan(1);

    // Error: the sentence is the screen's heading, and the button asks again.
    const onRetry = vi.fn<() => void>();
    draw({ ...fixtures.userError, onRetry });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("This didn't load.");
    const retry = screen.getByTestId('profile.user-retry');
    expect(nameOf(retry)).toBe('Try again');
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Offline with nothing kept: its own sentence, and the same way to ask again.
    draw({ ...fixtures.userOffline, onRetry });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('No connection.');
    fireEvent.click(screen.getByTestId('profile.user-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);

    // Stale: the kept profile under the offline line.
    draw(fixtures.userStale);
    const line = screen.getByText('No connection. This may be out of date.');
    expect(before(line, screen.getByTestId('profile.header'))).toBe(true);
    draw(fixtures.userDefault);
    expect(screen.queryByText('No connection. This may be out of date.')).toBeNull();
  });
});

/** The app's own translate function: a title names the app as this build does. */
function appT(): TFunction {
  // The typed t accepts catalog keys of one namespace; the titles read here are in several.
  return getI18n().getFixedT('en') as unknown as TFunction;
}

describe('UserProfileScreen', () => {
  it('titles the document with the account and draws its view-model', () => {
    hook.vm = fixtures.userDefault;
    cleanup();
    setViewport(COMPACT[0], COMPACT[1]);
    renderWithProviders(
      <NowOverrideContext.Provider value={NOW}>
        <UserProfileScreen handle="test_bell" />
      </NowOverrideContext.Provider>,
    );
    // A loaded account reads the title of its public page: the name, then the handle.
    expect(headFake.title()).toMatch(/^Bell Fixture \(@test_bell\) \| .+$/);
    expect(hook.handles.every((handle) => handle === 'test_bell')).toBe(true);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bell Fixture');
  });

  it('the screen sets one title per status', () => {
    const { profile } = fixtures.userLoggedOut.data;
    hook.vm = fixtures.userLoggedOut;
    cleanup();
    setViewport(COMPACT[0], COMPACT[1]);
    renderWithProviders(
      <NowOverrideContext.Provider value={NOW}>
        <UserProfileScreen handle={profile.handle} />
      </NowOverrideContext.Provider>,
    );
    expect(headFake.title()).toBe(
      userPageMeta(profile, { t: appT(), origin: '', appStoreId: null, image: null }).title,
    );

    // Before the account is known the title is the handle the address names.
    cleanup();
    hook.vm = fixtures.userLoading;
    renderWithProviders(<UserProfileScreen handle={profile.handle} />);
    expect(headFake.title()).toBe(appT()('common:documentTitle', { title: `@${profile.handle}` }));
  });
});

describe("the account's page of a visitor with no session on the web", () => {
  /** The logged-out account whose chrome tells `onReady`. */
  function tells(onReady: () => void): ReadyUser {
    const chrome = fixtures.userLoggedOut.data.publicPage;
    if (chrome === null) {
      throw new Error('the fixture is not a public page');
    }
    return withData(fixtures.userLoggedOut, { publicPage: { ...chrome, onReady } });
  }

  it('every fixture renders: the logged-out page is among them', () => {
    expect(Object.keys(FIXTURES)).toContain('userLoggedOut');
    const root = draw(fixtures.userLoggedOut);
    gridAt(COMPACT[0]);
    expect(root.textContent).not.toContain('{{');
  });

  it('a visitor reads the same page as a member: no footer of its own at any width', () => {
    for (const viewport of [NARROW, COMPACT, MEDIUM, EXPANDED]) {
      draw(fixtures.userLoggedOut, viewport);
      expect(screen.queryByTestId('public.footer')).toBeNull();
      // What takes an account is offered all the same, and asks when it is pressed.
      expect(screen.getByTestId('profile.follow').textContent).toBe('Follow');
    }
  });

  it('the whole content carries data-nosnippet', () => {
    draw(fixtures.userLoggedOut);
    const grid = gridAt(COMPACT[0]);
    const content = screen.getByTestId('profile.content');
    expect(content.getAttribute('data-nosnippet')).toBe('');
    expect(content.contains(grid)).toBe(true);
    expect(cellsOf(grid).length).toBeGreaterThan(0);
    expect(content.contains(screen.getByTestId('profile.header'))).toBe(true);
    // The offices an account runs for are its own words too.
    draw(fixtures.userRunning);
    fireEvent.click(screen.getByTestId('profile.tab-running'));
    const rows = screen.getAllByTestId('profile.user-running-row');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(screen.getByTestId('profile.content').contains(row)).toBe(true);
    }
    // An account the viewer has just blocked shows who it is in the same view.
    draw(fixtures.userBlocked);
    const blocked = screen.getByTestId('profile.content');
    expect(blocked.getAttribute('data-nosnippet')).toBe('');
    expect(blocked.contains(screen.getByTestId('profile.header'))).toBe(true);
  });

  it('counts are text when the lists are closed', () => {
    draw(fixtures.userLoggedOut);
    const stats = screen.getByTestId('profile.header-stats');
    expect(stats.textContent).toBe('18 posts1,204 followers87 following');
    expect(within(stats).queryAllByRole('button')).toHaveLength(0);
    expect(within(stats).queryAllByRole('link')).toHaveLength(0);
    for (const id of ['profile.followers', 'profile.following']) {
      for (const count of screen.queryAllByTestId(id)) {
        expect(count.getAttribute('role')).not.toBe('button');
        expect(count.getAttribute('role')).not.toBe('link');
        expect(count.closest('a, button, [role="button"], [role="link"]')).toBeNull();
      }
    }
  });

  it('Follow calls its handler', () => {
    const onToggleFollow = vi.fn<() => void>();
    draw(withData(fixtures.userLoggedOut, { onToggleFollow }));
    const follow = screen.getByTestId('profile.follow');
    expect(follow.textContent).toBe('Follow');
    fireEvent.click(follow);
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
  });

  it('onReady runs once', () => {
    cleanup();
    setViewport(COMPACT[0], COMPACT[1]);
    const onReady = vi.fn<() => void>();
    const vm = tells(onReady);
    // While the account loads the server's hero stays.
    const view = renderWithProviders(<UserProfileScreenView vm={fixtures.userLoading} />);
    expect(onReady).not.toHaveBeenCalled();
    view.rerender(<UserProfileScreenView vm={vm} />);
    expect(screen.getByTestId('profile.content')).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
    view.rerender(<UserProfileScreenView vm={vm} />);
    view.rerender(<UserProfileScreenView vm={{ ...vm, refreshing: true }} />);
    view.rerender(<UserProfileScreenView vm={withData(vm, {})} />);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('the document title is the user page title', () => {
    cleanup();
    const { profile } = fixtures.userLoggedOut.data;
    renderWithProviders(<UserDocumentTitle profile={profile} />);
    const { title } = userPageMeta(profile, {
      t: appT(),
      origin: '',
      appStoreId: null,
      image: null,
    });
    expect(title).toMatch(/^Bell Fixture \(@test_bell\) \| .+$/);
    expect(headFake.title()).toBe(title);
  });
});

describe("I'll help on an account's page", () => {
  it("shows I'll help for a user who accepts offers", () => {
    draw(fixtures.userHelp);
    const help = screen.getByTestId('person.help-button');
    expect(help.textContent).toBe("I'll help");
    expect(help.querySelector('svg')).not.toBeNull();
    // Last among the header's actions: after Follow and Message.
    const header = screen.getByTestId('profile.header');
    expect(header.contains(help)).toBe(true);
    expect(before(screen.getByTestId('profile.follow'), help)).toBe(true);
    expect(screen.queryByTestId('person.help-notice')).toBeNull();

    draw(fixtures.userHelpOffered);
    const offered = screen.getByTestId('person.help-button');
    expect(offered.textContent).toBe('You offered to help');
    expect(offered.querySelector('svg')).not.toBeNull();

    draw(fixtures.userHelpError);
    const notice = screen.getByTestId('person.help-notice');
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain("This person isn't taking offers of help right now.");
    // Under the header, over the tabs.
    expect(before(screen.getByTestId('profile.header'), notice)).toBe(true);
    expect(before(notice, screen.getByRole('tablist'))).toBe(true);
  });

  it("shows no I'll help without the object", () => {
    for (const vm of [fixtures.userDefault, fixtures.userOwn]) {
      draw(vm);
      expect(screen.queryByTestId('person.help-button')).toBeNull();
      expect(screen.queryByTestId('person.help-notice')).toBeNull();
      expect(screen.queryByText("I'll help")).toBeNull();
    }
  });

  it('a press makes the offer through the view-model, and waits while it is sent', () => {
    const onToggle = vi.fn<() => void>();
    draw(
      withData(fixtures.userHelp, {
        help: { offered: false, sending: false, errorCode: null, onToggle },
      }),
    );
    fireEvent.click(screen.getByTestId('person.help-button'));
    expect(onToggle).toHaveBeenCalledTimes(1);
    draw(
      withData(fixtures.userHelp, {
        help: { offered: false, sending: true, errorCode: null, onToggle },
      }),
    );
    const busy = screen.getByTestId('person.help-button');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(busy);
    expect(onToggle).toHaveBeenCalledTimes(1);
    // With no connection the button says so and takes no press.
    draw({
      ...withData(fixtures.userHelp, {
        help: { offered: false, sending: false, errorCode: null, onToggle },
      }),
      stale: true,
    });
    const waiting = screen.getByTestId('person.help-button');
    expect(waiting.textContent).toBe('Needs a connection');
    fireEvent.click(waiting);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('an account the viewer has just blocked is offered no help button', () => {
    draw(withData(fixtures.userHelp, { blockedByViewer: true }));
    expect(screen.getByTestId('profile.unblock')).toBeTruthy();
    expect(screen.queryByTestId('person.help-button')).toBeNull();
  });
});
