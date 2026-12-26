import { runAgainstAltText } from '@citizenrun/cards';
import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement, useImperativeHandle, useState } from 'react';
import type { ComponentType, ReactElement, ReactNode, Ref } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { headFake } from '@/test/platform/head';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import * as fixtures from '../view-models/own-profile.fixtures';
import type { OwnProfileTab, OwnProfileViewModel } from '../view-models/own-profile.types';

import { OwnProfileScreen, OwnProfileScreenView } from './own-profile-screen';
import { loadOwnProfileReady } from '../components/own-profile-ready-loader';

/** The two methods of the library's list that the screen's lists call. */
type Handle = { scrollToOffset: () => void; getScrollableNode: () => null };

/** What a list hands the list library, as far as the stand-in reads it. */
type Handed = {
  ref?: Ref<Handle>;
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
  ItemSeparatorComponent?: ComponentType | null;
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
// named by nothing, as the header's photo is.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div', { 'data-stand-in': 'photo' }),
}));

// The props each Text receives: the page's own styles do not say how many lines a text may take.
const texts = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<{ Text: ComponentType<Record<string, unknown>> }>();
  return {
    ...actual,
    Text: (props: Record<string, unknown>): ReactElement => {
      texts.props.push({ ...props });
      return createElement(actual.Text, props);
    },
  };
});

// The route's screen reads its view-model from a hook; here the hook answers the value a case sets.
const hook = vi.hoisted(() => {
  const state: { vm: unknown } = { vm: null };
  return state;
});

vi.mock('../view-models/use-own-profile-view-model', () => ({
  useOwnProfileViewModel: (): unknown => hook.vm,
}));

type ReadyProfile = Extract<OwnProfileViewModel, { status: 'ready' }>;

const FIXTURES: Readonly<Record<string, OwnProfileViewModel>> = fixtures;
const t = createI18n().getFixedT('en') as unknown as TFunction;
/** The moment the fixtures' days were worked out from: their "today". */
const NOW = new Date();
const ctx = { locale: 'en', now: NOW };
const COMPACT = [390, 844] as const;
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
/** A phone's grid: the screen less its gutters. A cell of three is too narrow for a canvas. */
const PHONE_GRID = 328;
/** The profile column's grid at its widest. A cell of three holds a canvas. */
const WIDE_GRID = 899;
const BIO_HELD = 'Your bio is being reviewed. Only you can see it for now.';
const MONTH_DAY = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}\b/;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const GRID = 'profile.bookmark-grid';
const POST_GRID = 'profile.post-grid';

/** Renders the screen from one view-model in a window, in place of whatever was drawn before. */
function draw(
  vm: OwnProfileViewModel,
  viewport: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  texts.props = [];
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <OwnProfileScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  );
  return screen.getByTestId('profile.screen');
}

function readyOf(vm: OwnProfileViewModel): ReadyProfile {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

/** A ready fixture with its data changed as given. */
function withData(vm: OwnProfileViewModel, data: Partial<ReadyProfile['data']>): ReadyProfile {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...data } };
}

/**
 * Tells an element its size, as the first layout does. jsdom lays nothing out, so the handler the
 * page keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function tell(element: Element, width: number, height: number): void {
  const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
  if (typeof handler !== 'function') {
    throw new Error('the element does not read its layout');
  }
  act(() => {
    Reflect.apply(handler, element, [{ nativeEvent: { layout: { x: 0, y: 0, width, height } } }]);
  });
}

function readsLayout(element: Element): boolean {
  return typeof Reflect.get(element, '__reactLayoutHandler') === 'function';
}

/**
 * A tab's grid, laid out at this width: it draws nothing until it knows how wide it is. The boxes
 * round it, up to the tab's panel, are laid out in the same pass, as a page lays them out together.
 */
function gridAt(width: number, id: string = GRID): HTMLElement {
  const part = screen.getAllByTestId(id).find(readsLayout);
  if (part === undefined) {
    throw new Error('the grid does not read its layout');
  }
  const panel = screen.getByRole('tabpanel');
  const boxes: Element[] = [];
  for (let box = part.parentElement; box !== null && panel.contains(box); box = box.parentElement) {
    if (readsLayout(box)) boxes.unshift(box);
  }
  act(() => {
    for (const box of boxes) tell(box, width, width);
    tell(part, width, width);
  });
  return screen.getByTestId(id);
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

/** The word a tab is named by. */
const TAB_NAMES: Readonly<Record<OwnProfileTab, string>> = {
  posts: 'Posts',
  running: 'Running',
  bookmarks: 'Bookmarks',
};

/** The words of a part of the page outside its drawings. */
function nativeWords(part: HTMLElement): string {
  const copy = part.cloneNode(true) as HTMLElement; // a clone of an element is an element
  for (const drawing of copy.querySelectorAll('svg')) {
    drawing.remove();
  }
  return copy.textContent;
}

/** The plain text a Text's children make, where they are strings and nothing else. */
function textOf(children: unknown): string | null {
  if (typeof children === 'string') return children;
  if (!Array.isArray(children)) return null;
  const parts = children.flat().filter((child: unknown) => child !== null && child !== undefined);
  return parts.every((part: unknown) => typeof part === 'string') ? parts.join('') : null;
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

/** True when `first` stands before `second` in the page. */
function before(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** The alt text the cell of each bookmark is named by. */
function altTexts(vm: ReadyProfile): string[] {
  return vm.data.bookmarks.items.map((entry) =>
    runAgainstAltText(
      { office: entry.office, featuredPerson: entry.office.featuredOfficeholder, lastResult: null },
      t,
      ctx,
    ),
  );
}

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadOwnProfileReady();
}, 60_000);

beforeEach(() => {
  markNavigationReady();
});

afterEach(() => {
  cleanup();
  resetRouterMock();
  resetNavigationState();
  hook.vm = null;
});

describe('OwnProfileScreenView', () => {
  it('has a fixture for every state', () => {
    expect(Object.keys(FIXTURES)).toEqual([
      'ownProfileLoading',
      'ownProfileError',
      'ownProfileOffline',
      'ownProfileRunning',
      'ownProfileStale',
      'ownProfileRunningEmpty',
      'ownProfileBookmarksRows',
      'ownProfileBookmarksGrid',
      'ownProfileBookmarksEmpty',
      'ownProfileNoPhotoNoName',
      'ownProfileAvatarPending',
      'ownProfileAllUnknown',
      'ownProfileLongText',
      'ownProfilePosts',
      'ownProfilePostsEmpty',
      'ownProfileBioHeld',
      'ownProfileFollowers',
      'ownProfileClaimed',
      'ownProfileSupporters',
    ]);
  });

  // One case a theme and a width, so each stays short on a slow machine.
  it.each([
    ['light', COMPACT, PHONE_GRID],
    ['light', EXPANDED, WIDE_GRID],
    ['dark', COMPACT, PHONE_GRID],
    ['dark', EXPANDED, WIDE_GRID],
  ] as const)(
    'renders every fixture with named controls (%s, %j)',
    (theme, viewport, gridWidth) => {
      const errors = vi.spyOn(console, 'error');
      const warnings = vi.spyOn(console, 'warn');
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm, viewport, { theme });
        if (vm.status === 'ready' && vm.data.tab === 'bookmarks') {
          gridAt(gridWidth);
        }
        if (vm.status === 'ready' && vm.data.tab === 'posts') {
          gridAt(gridWidth, POST_GRID);
        }
        // Every state keeps the frame: the screen, one main heading at most, and never a back button.
        expect(root.getAttribute('data-testid'), name).toBe('profile.screen');
        expect(screen.queryAllByRole('heading', { level: 1 }).length, name).toBeLessThanOrEqual(1);
        expect(screen.queryByTestId('shell.app-bar-back'), name).toBeNull();
        // A name does not change with the theme: the light pass reads them at each width.
        if (theme === 'light') {
          expectNamedControls(name);
        }
        if (vm.status === 'ready') {
          // The handle in the bar, the header, the tabs, and one panel named by the open tab.
          expect(screen.getByTestId('profile.settings'), name).toBeTruthy();
          expect(screen.getByTestId('profile.header'), name).toBeTruthy();
          expect(screen.getAllByRole('tab'), name).toHaveLength(3);
          const panel = screen.getByRole('tabpanel');
          expect(nameOf(panel), name).toBe(TAB_NAMES[vm.data.tab]);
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
    },
    // Reading every control's name takes longer than drawing it, on a slow machine most of all.
    60_000,
  );

  it('the app bar', () => {
    const root = draw(fixtures.ownProfileRunning);
    // The handle stands in the bar, above the header, and is no heading. The header draws it once
    // more under the name, so the bar's is the one outside the header.
    const header = screen.getByTestId('profile.header');
    const outside = screen
      .getAllByText('@test_fixture')
      .filter((element) => !header.contains(element));
    expect(outside).toHaveLength(1);
    const handle = outside[0] as HTMLElement;
    expect(before(handle, header)).toBe(true);
    expect(handle.getAttribute('role')).not.toBe('heading');
    expect(root.querySelector('h1')?.textContent ?? 'Fixture Person').toBe('Fixture Person');
    // The way into settings is named and goes where the view-model says.
    const settings = screen.getByTestId('profile.settings-bar');
    expect(settings.getAttribute('role')).toBe('button');
    expect(nameOf(settings)).toBe('Settings');
    expect(before(handle, settings)).toBe(true);
    fireEvent.click(settings);
    expect(routerCalls.at(-1)).toEqual({ op: 'push', path: '/settings' });
    // A tab's root has nothing to go back to.
    expect(screen.queryByTestId('shell.app-bar-back')).toBeNull();
  });

  it('keeps the settings action at every width', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      draw(fixtures.ownProfilePosts, viewport);
      const name = String(viewport[0]);
      // A labeled button in the header, and on a phone the gear of the bar over it too.
      const settings = screen.getByTestId('profile.settings');
      expect(settings.textContent, name).toBe(t('profile:own.settings'));
      expect(settings.getAttribute('href'), name).toBe('/settings');
      expect(screen.getByTestId('profile.header').contains(settings), name).toBe(true);
      expect(screen.queryByTestId('profile.settings-bar') !== null, name).toBe(
        viewport === COMPACT,
      );
      // From medium up there is no bar, and the handle stands once, under the name.
      expect(screen.getAllByText('@test_fixture'), name).toHaveLength(viewport === COMPACT ? 2 : 1);
    }
  });

  it('the header', () => {
    draw(fixtures.ownProfileRunning);
    const header = screen.getByTestId('profile.header');
    // The name is the screen's first heading: the bar shows the handle, not a title.
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('Fixture Person');
    expect(header.contains(headings[0] ?? null)).toBe(true);
    expect(within(header).getByText('Night shift, day questions.')).toBeTruthy();
    // The way into editing the profile, as a link, then the one into settings.
    const edit = screen.getByTestId('profile.edit');
    expect(nameOf(edit)).toBe('Edit profile');
    expect(edit.getAttribute('role')).toBe('link');
    expect(edit.getAttribute('href')).toBe('/settings/profile');
    const chip = within(header).queryAllByTestId('profile.running-chip');
    expect(within(header).getAllByRole('link')).toEqual([
      ...chip,
      edit,
      screen.getByTestId('profile.settings'),
    ]);
    // The counts of the public profile, each a whole phrase, over the words and the actions.
    const stats = screen.getByTestId('profile.header-stats');
    expect(stats.textContent).toBe('12 posts48 followers31 following');
    expect(before(stats, within(header).getByText('Night shift, day questions.'))).toBe(true);
    expect(before(stats, edit)).toBe(true);
    // The two that open a list are the header's buttons; the posts are text.
    expect(
      within(header)
        .getAllByRole('button')
        .map((button) => button.getAttribute('data-testid')),
    ).toEqual(['profile.followers', 'profile.following']);
    expect(nameOf(screen.getByTestId('profile.followers'))).toBe('48 followers');
    expect(nameOf(screen.getByTestId('profile.following'))).toBe('31 following');
  });

  it('what the viewer runs for in public is a chip that opens the office', () => {
    const ready = readyOf(fixtures.ownProfileRunning);
    const [run] = ready.data.running.items;
    if (run === undefined || ready.data.profile === null) throw new Error('the fixture has both');
    const { office } = run.declaration;
    const running = [{ declarationId: run.declaration.id, office, filed: true }];
    const profile = { ...ready.data.profile, running };
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(withData(ready, { profile }), viewport);
      const chip = screen.getByTestId('profile.running-chip');
      expect(screen.getByTestId('profile.header').contains(chip)).toBe(true);
      expect(chip.getAttribute('href')).toBe(`/office/${office.slug}`);
      expect(nameOf(chip)).toBe(`Running for ${office.title}. ${t('profile:user.filed')}`);
      expect(within(chip).getByText(office.title)).toBeTruthy();
    }
    // Runs that only the viewer can see are no part of the public profile, and make no chip.
    draw(withData(ready, { profile: { ...profile, running: [] } }));
    expect(screen.queryByTestId('profile.running-chip')).toBeNull();
  });

  it('the counts open the lists', () => {
    const onOpenFollowers = vi.fn<() => void>();
    const onOpenFollowing = vi.fn<() => void>();
    draw(withData(fixtures.ownProfileRunning, { onOpenFollowers, onOpenFollowing }));
    fireEvent.click(screen.getByTestId('profile.followers'));
    expect(onOpenFollowers).toHaveBeenCalledTimes(1);
    expect(onOpenFollowing).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('profile.following'));
    expect(onOpenFollowing).toHaveBeenCalledTimes(1);
    // No list is drawn until the view-model holds one.
    expect(screen.queryByTestId('profile.follow-list')).toBeNull();
  });

  it('no counts until the public profile is known', () => {
    draw(withData(fixtures.ownProfileRunning, { profile: null }));
    const header = screen.getByTestId('profile.header');
    // No counts, and no zero in their place.
    expect(screen.queryByTestId('profile.header-stats')).toBeNull();
    expect(within(header).queryAllByRole('button')).toHaveLength(0);
    expect(header.textContent).not.toMatch(/\d/);
    expect(header.textContent).not.toMatch(/posts?|followers?|following/i);
  });

  it('the followers list', () => {
    const onClose = vi.fn<() => void>();
    const ready = readyOf(fixtures.ownProfileFollowers);
    const list = ready.data.followList;
    if (list === null) throw new Error('the fixture holds no list');
    draw(withData(ready, { followList: { ...list, onClose } }));
    const sheet = screen.getByTestId('profile.follow-list');
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(within(sheet).getByRole('heading', { name: 'Followers' })).toBeTruthy();
    // One row an entry, each a link to where its entry leads.
    const rows = within(sheet).getAllByTestId('profile.follow-list-row');
    expect(rows.map((row) => row.getAttribute('href'))).toEqual(
      list.list.items.map((item) => item.entry.href),
    );
    // The viewer's own list is whole: nothing says it was cut.
    expect(within(sheet).queryByText('Showing the first 1,000.')).toBeNull();
    // The profile stays under it.
    expect(screen.getByTestId('profile.header')).toBeTruthy();
  });

  it('a held bio says so under the bio', () => {
    draw(fixtures.ownProfileBioHeld);
    const header = screen.getByTestId('profile.header');
    const note = within(header).getByText(BIO_HELD);
    expect(before(within(header).getByText('Night shift, day questions.'), note)).toBe(true);
    expect(before(note, screen.getByTestId('profile.edit'))).toBe(true);
    // No other profile says it.
    draw(fixtures.ownProfileRunning);
    expect(screen.queryByText(BIO_HELD)).toBeNull();
  });

  it('the posts tab comes first', () => {
    draw(fixtures.ownProfilePosts);
    const tabs = screen.getAllByRole('tab');
    expect(tabs[0]?.getAttribute('data-testid')).toBe('profile.tab-posts');
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    // The header and the tabs stand before the grid knows its width, and once after it does.
    expect(screen.getAllByRole('tablist')).toHaveLength(1);
    const grid = gridAt(PHONE_GRID, POST_GRID);
    expect(screen.getAllByRole('tablist')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    // Twelve posts, each a link to its page, three to a row at every width.
    const cells = [...grid.querySelectorAll('[data-cell] [role="link"]')];
    expect(cells).toHaveLength(12);
    for (const cell of cells) {
      expect(cell.getAttribute('href')).toMatch(/^\/p\/[0-9a-f-]+$/);
      expect(cell.getAttribute('data-testid')).toMatch(/^profile\.post-grid-/);
    }
    expect(columnsOf(grid, PHONE_GRID)).toBe(3);
    draw(fixtures.ownProfilePosts, EXPANDED);
    expect(columnsOf(gridAt(WIDE_GRID, POST_GRID), WIDE_GRID)).toBe(3);
  });

  it('the empty posts tab offers Create a post', () => {
    const vm = readyOf(fixtures.ownProfilePostsEmpty);
    draw(vm);
    gridAt(PHONE_GRID, POST_GRID);
    expect(screen.getByRole('heading', { name: 'No posts yet.' })).toBeTruthy();
    expect(screen.getByText('Share a photo or a video from where you live.')).toBeTruthy();
    const create = screen.getByTestId('profile.empty-create');
    expect(nameOf(create)).toBe('Create a post');
    expect(create.getAttribute('role')).toBe('link');
    expect(create.getAttribute('href')).toBe(vm.data.createHref);
    // The header and the tabs stay over it, and the count says none.
    expect(screen.getByTestId('profile.header-stats').textContent).toBe(
      '0 posts48 followers31 following',
    );
    expect(screen.getAllByRole('tablist')).toHaveLength(1);
    expect(screen.getByTestId(POST_GRID).querySelectorAll('[data-cell]')).toHaveLength(0);
  });

  it('a link is offered by its domain', () => {
    draw(
      withData(fixtures.ownProfileRunning, {
        me: {
          ...readyOf(fixtures.ownProfileRunning).data.me,
          link: 'https://www.example.test/fixture',
        },
      }),
    );
    const link = screen.getByTestId('profile.header-link');
    expect(link.textContent).toBe('example.test');
    expect(link.getAttribute('href')).toBe('https://www.example.test/fixture');
    // An address that is no https link is not offered as one.
    draw(
      withData(fixtures.ownProfileRunning, {
        me: {
          ...readyOf(fixtures.ownProfileRunning).data.me,
          link: 'http://example.test/fixture',
        },
      }),
    );
    expect(screen.queryByTestId('profile.header-link')).toBeNull();
  });

  it('the tabs', () => {
    const onTabChange = vi.fn<(tab: OwnProfileTab) => void>();
    draw(withData(fixtures.ownProfileRunning, { onTabChange }));
    const list = screen.getByRole('tablist');
    expect(nameOf(list)).toBe('Your profile');
    expect(screen.getAllByRole('tablist')).toHaveLength(1);
    const tabs = within(list).getAllByRole('tab');
    expect(tabs.map((tab) => tab.getAttribute('data-testid'))).toEqual([
      'profile.tab-posts',
      'profile.tab-running',
      'profile.tab-bookmarks',
    ]);
    expect(tabs.map(nameOf)).toEqual(['Posts', 'Running', 'Bookmarks']);
    expect(screen.getByTestId('profile.tab-running').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('profile.tab-bookmarks').getAttribute('aria-selected')).toBe('false');
    // The tabs stand under the header and over the rows.
    expect(before(screen.getByTestId('profile.header'), list)).toBe(true);
    expect(before(list, screen.getAllByTestId('profile.running-row')[0] ?? list)).toBe(true);
    fireEvent.click(screen.getByTestId('profile.tab-bookmarks'));
    expect(onTabChange).toHaveBeenCalledTimes(1);
    expect(onTabChange).toHaveBeenLastCalledWith('bookmarks');
    // The open tab is showing already: a press on it asks for nothing.
    fireEvent.click(screen.getByTestId('profile.tab-running'));
    expect(onTabChange).toHaveBeenCalledTimes(1);

    draw(withData(fixtures.ownProfileBookmarksRows, { onTabChange }));
    // The header and the tabs are there before the grid knows its width, and once after it does.
    expect(screen.getAllByRole('tablist')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    gridAt(PHONE_GRID);
    expect(screen.getAllByRole('tablist')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByTestId('profile.tab-bookmarks').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByTestId('profile.tab-running'));
    expect(onTabChange).toHaveBeenLastCalledWith('running');
  });

  it('a key on the tabs keeps the focus on them', () => {
    // The screen as its route holds it: the view-model answers a change with the other tab.
    function Held(): ReactElement {
      const [tab, setTab] = useState<OwnProfileTab>('running');
      const vm = tab === 'running' ? fixtures.ownProfileRunning : fixtures.ownProfileBookmarksRows;
      return (
        <NowOverrideContext.Provider value={NOW}>
          <OwnProfileScreenView vm={withData(vm, { onTabChange: setTab })} />
        </NowOverrideContext.Provider>
      );
    }
    cleanup();
    setViewport(COMPACT[0], COMPACT[1]);
    renderWithProviders(<Held />);

    const running = screen.getByTestId('profile.tab-running');
    act(() => {
      running.focus();
    });
    // Each tab has its own list with the tabs at its top, so the row is drawn again.
    fireEvent.keyDown(running, { key: 'ArrowRight' });
    expect(running.isConnected).toBe(false);
    expect(screen.getByTestId('profile.tab-bookmarks').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByTestId('profile.tab-bookmarks'));
    // The grid learns its width and draws the tabs itself: the focus stays on them.
    gridAt(PHONE_GRID);
    expect(screen.getAllByRole('tablist')).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByTestId('profile.tab-bookmarks'));
    // The next key is read from there, and leads back.
    fireEvent.keyDown(screen.getByTestId('profile.tab-bookmarks'), { key: 'ArrowLeft' });
    expect(screen.getByTestId('profile.tab-running').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByTestId('profile.tab-running'));
  });

  it('running rows', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      const vm = fixtures.ownProfileRunning;
      draw(vm, viewport);
      // Rows at every width, never a grid.
      const rows = screen.getAllByTestId('profile.running-row');
      expect(rows).toHaveLength(4);
      expect(screen.queryByTestId(GRID)).toBeNull();
      expect(rows.map((row) => row.getAttribute('href'))).toEqual(
        vm.data.running.items.map((entry) => `/office/${entry.declaration.office.slug}/run`),
      );
      for (const row of rows) {
        expect(row.getAttribute('role')).toBe('link');
        expect(row.getAttribute('href')).toMatch(/^\/office\/[a-z0-9-]+\/run$/);
        // The closing date, never a day count alone.
        expect(nameOf(row)).toMatch(MONTH_DAY);
      }
      const names = rows.map(nameOf);
      expect(names[0]).toContain('Fixture County Treasurer. Only you can see this. closes ');
      expect(names[1]).toContain(
        'Fixture School Board Member. Public · listed as not verified. 5 days to file. closes ',
      );
      expect(names[2]).toContain(
        'Fixture Water Board Director. Public · no longer listed. closed ',
      );
      expect(names[3]).toContain('Fixture City Council Member. Filed · verified. closes ');
      // A row is the way to the run plan and nothing else: no Run button anywhere.
      const panel = screen.getByRole('tabpanel');
      for (const button of within(panel).queryAllByRole('button')) {
        expect(nameOf(button)).not.toMatch(/^Run\b/);
      }
      expect(screen.queryByRole('button', { name: /^Run\b/ })).toBeNull();
      expect(screen.getByTestId('profile.running-list')).toBeTruthy();
    }
  });

  it('bookmarks as row cards on a phone', () => {
    const vm = fixtures.ownProfileBookmarksRows;
    draw(vm);
    const grid = gridAt(PHONE_GRID);
    const cards = within(grid)
      .getAllByRole('link')
      .filter((link) => !screen.getByTestId('profile.header').contains(link));
    // Every bookmark is a row card that opens its office, under the grid's id for it.
    expect(cards).toHaveLength(2);
    expect(cards.map((card) => card.getAttribute('data-testid'))).toEqual(
      vm.data.bookmarks.items.map((entry) => `${GRID}-${entry.office.id}`),
    );
    expect(cards.map((card) => card.getAttribute('href'))).toEqual(
      vm.data.bookmarks.items.map((entry) => `/office/${entry.office.slug}`),
    );
    // Native text: the title, and the closing line with its date.
    expect(nameOf(cards[0] ?? grid)).toContain('Fixture Library Trustee');
    expect(nameOf(cards[0] ?? grid)).toMatch(/closes .*\b[A-Z][a-z]{2} \d{1,2}\b/);
    expect(nativeWords(grid)).toContain('Fixture Library Trustee');
    expect(nativeWords(grid)).toContain('Fixture Parks Commissioner');
    // No canvas: a card's words are drawn by no svg.
    expect(grid.querySelectorAll('svg text')).toHaveLength(0);

    // Seven bookmarks at a phone's width are seven row cards too.
    draw(fixtures.ownProfileBookmarksGrid);
    const seven = gridAt(PHONE_GRID);
    expect(
      within(seven)
        .getAllByRole('link')
        .filter((link) => !screen.getByTestId('profile.header').contains(link)),
    ).toHaveLength(7);
    expect(seven.querySelectorAll('svg text')).toHaveLength(0);
    expect(nativeWords(seven)).toContain('filing deadline not known yet');
  });

  it('bookmarks as thumbnails on a wide grid', () => {
    const vm = fixtures.ownProfileBookmarksGrid;
    draw(vm, EXPANDED);
    const grid = gridAt(WIDE_GRID);
    const cells = within(grid)
      .getAllByRole('link')
      .filter((link) => !screen.getByTestId('profile.header').contains(link));
    // Seven canvas cells, each a link named by the card's alt text.
    expect(cells).toHaveLength(7);
    expect(cells.map(nameOf)).toEqual(altTexts(vm));
    expect(cells.map((cell) => cell.getAttribute('href'))).toEqual(
      vm.data.bookmarks.items.map((entry) => `/office/${entry.office.slug}`),
    );
    expect(cells.map((cell) => cell.getAttribute('data-testid'))).toEqual(
      vm.data.bookmarks.items.map((entry) => `${GRID}-${entry.office.id}`),
    );
    // Each is a thumbnail, drawn under its link: the office's words are the canvas's, not the page's.
    expect(grid.querySelectorAll('svg text').length).toBeGreaterThanOrEqual(7);
    expect(nativeWords(grid)).not.toContain('Fixture Library Trustee');

    // The same two bookmarks that are row cards on a phone are thumbnails here.
    draw(fixtures.ownProfileBookmarksRows, EXPANDED);
    const two = gridAt(WIDE_GRID);
    expect(two.querySelectorAll('svg text').length).toBeGreaterThanOrEqual(2);
    expect(nativeWords(two)).not.toContain('Fixture Library Trustee');
  });

  it('empty tabs', () => {
    draw(fixtures.ownProfileRunningEmpty);
    expect(
      screen.getByRole('heading', { name: 'You are not running for anything yet.' }),
    ).toBeTruthy();
    expect(screen.getByText('Tap Run on an office to start a private plan.')).toBeTruthy();
    const explore = screen.getByTestId('profile.empty-explore');
    expect(nameOf(explore)).toBe('Explore offices');
    expect(explore.getAttribute('href')).toBe('/explore');
    // The header and the tabs stay above the sentence, and the name stays the first heading.
    const name = screen.getByRole('heading', { level: 1 });
    expect(name.textContent).toBe('Fixture Person');
    expect(before(screen.getByRole('tablist'), explore)).toBe(true);
    expect(screen.queryAllByTestId('profile.running-row')).toHaveLength(0);

    draw(fixtures.ownProfileBookmarksEmpty);
    gridAt(PHONE_GRID);
    expect(screen.getByRole('heading', { name: 'Nothing saved yet.' })).toBeTruthy();
    expect(
      screen.getByText('Bookmark an office and it stays here with its filing date.'),
    ).toBeTruthy();
    expect(screen.getByTestId('profile.empty-explore').getAttribute('href')).toBe('/explore');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Fixture Person');
    expect(screen.getByTestId('profile.tab-bookmarks').getAttribute('aria-selected')).toBe('true');
  });

  it('no photo and no name', () => {
    draw(fixtures.ownProfileNoPhotoNoName);
    const header = screen.getByTestId('profile.header');
    // The handle stands as the heading, once in the header.
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('test_fixture');
    expect(within(header).getAllByText('test_fixture')).toEqual([heading]);
    // The disc holds the handle's first letter; the type role draws it as a capital.
    const initial = within(header).getByText(/^t$/i);
    expect(header.contains(initial)).toBe(true);
    expect(before(initial, heading)).toBe(true);
    expect(document.querySelector('[data-stand-in="photo"]')).toBeNull();
    // The bar still says whose profile it is.
    expect(screen.getByText('@test_fixture')).toBeTruthy();
  });

  it('a pending photo', async () => {
    draw(fixtures.ownProfileAvatarPending);
    // The photo draws once its image module has loaded, whichever case ran first.
    await waitFor(() => {
      const drawn = screen.getByTestId('profile.header');
      expect(drawn.querySelector('[data-stand-in="photo"]')).not.toBeNull();
    });
    const header = screen.getByTestId('profile.header');
    const note = within(header).getByText('Your new photo is being checked.');
    // Under the bio, and over the way into editing.
    expect(before(within(header).getByText('Night shift, day questions.'), note)).toBe(true);
    expect(before(note, screen.getByTestId('profile.edit'))).toBe(true);
    // No other profile says it.
    draw(fixtures.ownProfileRunning);
    expect(screen.queryByText('Your new photo is being checked.')).toBeNull();
  });

  it('long text', () => {
    const vm = fixtures.ownProfileLongText;
    const { bio, name } = vm.data.me;
    if (bio === null || name === null) throw new Error('the fixture has no long text');
    for (const scale of [1, 1.3]) {
      draw(vm, [360, 740], { textScale: scale });
      // The bio is drawn whole: no line limit and no fixed height, at any text size.
      const drawn = screen.getByText(bio);
      // The bio is drawn as C-LinkifiedText: its text is the C-Text's children, after an empty lead.
      const given = texts.props.find((props) => textOf(props['children']) === bio);
      expect(given, String(scale)).toBeDefined();
      expect(given?.['numberOfLines'], String(scale)).toBeUndefined();
      expect(drawn.style.height, String(scale)).toBe('');
      expect(drawn.style.maxHeight, String(scale)).toBe('');
      expect(drawn.style.webkitLineClamp, String(scale)).toBe('');
      // The name stays the first heading: two lines of it, and all of it with larger text.
      const heading = screen.getByRole('heading', { level: 1 });
      expect(heading.textContent, String(scale)).toBe(name);
      expect(heading.style.webkitLineClamp, String(scale)).toBe(scale === 1 ? '2' : '');
      expect(heading.style.height, String(scale)).toBe('');
      // The link is offered by its domain alone.
      expect(screen.getByTestId('profile.header-link').textContent, String(scale)).toBe(
        'example.test',
      );
      // A long office title takes two lines, and all it needs with larger text; its date stays.
      const rows = screen.getAllByTestId('profile.running-row');
      expect(rows, String(scale)).toHaveLength(2);
      for (const [index, row] of rows.entries()) {
        const title = vm.data.running.items[index]?.declaration.office.title ?? '';
        expect(title, String(scale)).toHaveLength(120);
        expect(within(row).getByText(title).style.webkitLineClamp, String(scale)).toBe(
          scale === 1 ? '2' : '',
        );
        expect(nameOf(row), String(scale)).toMatch(MONTH_DAY);
      }
    }
  });

  it('a tab that is still loading keeps the header', () => {
    const ready = readyOf(fixtures.ownProfileBookmarksRows);
    draw(
      withData(ready, {
        bookmarks: { ...ready.data.bookmarks, items: [], status: 'loading' },
      }),
    );
    gridAt(PHONE_GRID);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Fixture Person');
    expect(screen.getByTestId('profile.tab-bookmarks').getAttribute('aria-selected')).toBe('true');
    expect(screen.getAllByRole('progressbar').length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { name: 'Nothing saved yet.' })).toBeNull();
  });

  it('a tab whose page failed offers to try again', () => {
    const onRetryMore = vi.fn<() => void>();
    const ready = readyOf(fixtures.ownProfileRunning);
    draw(
      withData(ready, {
        running: { ...ready.data.running, status: 'moreFailed', onRetryMore },
      }),
    );
    expect(screen.getAllByTestId('profile.running-row')).toHaveLength(4);
    fireEvent.click(screen.getByTestId('profile.running-list-retry-more'));
    expect(onRetryMore).toHaveBeenCalledTimes(1);
  });

  it('generic states', () => {
    // Loading: blocks in the shape of the header and the rows, with the tab words between them.
    draw(fixtures.ownProfileLoading);
    tell(screen.getByTestId('profile.grid-loading'), PHONE_GRID, PHONE_GRID);
    const blocks = screen.getAllByRole('progressbar', { hidden: true });
    // The header's disc and its lines, then nine squares.
    expect(blocks).toHaveLength(11);
    for (const block of blocks) {
      expect(block.getAttribute('aria-label')).toBe('Loading');
    }
    // A screen reader meets one of them: the others say nothing new.
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.getAllByRole('tab').map(nameOf)).toEqual(['Posts', 'Running', 'Bookmarks']);
    expect(screen.getByTestId('profile.tab-posts').getAttribute('aria-selected')).toBe('true');
    // The bar says nothing of the viewer yet.
    expect(screen.queryByTestId('profile.settings')).toBeNull();
    expect(screen.queryByTestId('profile.settings-bar')).toBeNull();
    expect(screen.queryByText(/^@/)).toBeNull();
    expect(screen.queryByTestId('profile.header')).toBeNull();

    // Error: the sentence is the screen's heading, and the button asks again.
    const onRetry = vi.fn<() => void>();
    draw({ ...fixtures.ownProfileError, onRetry });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("This didn't load.");
    const retry = screen.getByTestId('profile.retry');
    expect(nameOf(retry)).toBe('Try again');
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('profile.settings')).toBeNull();
    expect(screen.queryByTestId('profile.settings-bar')).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();

    // Offline with nothing kept: its own sentence, and the same way to ask again.
    draw({ ...fixtures.ownProfileOffline, onRetry });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('No connection.');
    expect(screen.getByText('This screen needs a connection the first time.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('profile.retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);

    // Stale: the kept profile under the offline line.
    draw(fixtures.ownProfileStale);
    const line = screen.getByText('No connection. This may be out of date.');
    expect(before(line, screen.getByTestId('profile.header'))).toBe(true);
    expect(screen.getAllByTestId('profile.running-row')).toHaveLength(4);
    draw(fixtures.ownProfileRunning);
    expect(screen.queryByText('No connection. This may be out of date.')).toBeNull();
  });
});

describe('OwnProfileScreen', () => {
  it('titles the document and draws its view-model', () => {
    hook.vm = fixtures.ownProfileRunning;
    cleanup();
    setViewport(COMPACT[0], COMPACT[1]);
    renderWithProviders(
      <NowOverrideContext.Provider value={NOW}>
        <OwnProfileScreen />
      </NowOverrideContext.Provider>,
    );
    expect(headFake.title()).toMatch(/^Profile · .+$/);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Fixture Person');
    expect(screen.getAllByTestId('profile.running-row')).toHaveLength(4);
  });
});

describe('The claimed state and the people who offered to help', () => {
  it('claimed: the tag and the public page link', () => {
    draw(fixtures.ownProfileClaimed);
    const header = screen.getByTestId('profile.header');
    expect(within(header).getByRole('heading', { level: 1 }).textContent).toBe('Dana Okafor');
    expect(within(header).getByText('Qualified')).toBeTruthy();
    const link = screen.getByTestId('profile.claimed-link');
    expect(link.getAttribute('role')).toBe('link');
    expect(link.textContent).toBe('See your public page');
    expect(link.getAttribute('href')).toBe('/c/dana-okafor');
    // The tabs begin right under it, so the link's own row is a target high.
    expect(link.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight).toBe('44px');
    // Directly under the header, over the tabs.
    expect(before(header, link)).toBe(true);
    expect(before(link, screen.getByRole('tablist'))).toBe(true);

    // Until the person has answered there is no status to show; the way to the page stays.
    draw(
      withData(fixtures.ownProfileClaimed, {
        claimed: { href: '/c/dana-okafor', currentStatus: null },
      }),
    );
    expect(within(screen.getByTestId('profile.header')).queryByText('Qualified')).toBeNull();
    expect(screen.getByTestId('profile.claimed-link')).toBeTruthy();
    // A candidacy that ended is said in the same plain way.
    draw(
      withData(fixtures.ownProfileClaimed, {
        claimed: { href: '/c/dana-okafor', currentStatus: 'withdrawn' },
      }),
    );
    expect(
      within(screen.getByTestId('profile.header')).getByText('No longer running'),
    ).toBeTruthy();

    draw(fixtures.ownProfileRunning);
    expect(screen.queryByTestId('profile.claimed-link')).toBeNull();
  });

  it('supporters: rows with message links', () => {
    const vm = readyOf(fixtures.ownProfileSupporters);
    const offers = vm.data.supporters ?? [];
    expect(offers).toHaveLength(3);
    draw(vm);
    const section = screen.getByTestId('profile.supporters');
    expect(
      within(section).getByRole('heading', { level: 2, name: 'People who offered to help' }),
    ).toBeTruthy();
    expect(screen.getByTestId('profile.supporters-count').textContent).toBe('3');
    // One row an offer, the newest first, each the way to the person who offered.
    const rows = within(section).getAllByTestId('profile.supporter-row');
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.getAttribute('href'))).toEqual(
      offers.map((row) => row.profileHref),
    );
    // The one who owns a person is shown as that person; the others as their accounts.
    const hrefs = offers.map((row) => row.profileHref);
    expect(hrefs.filter((href) => /^\/c\/[a-z0-9-]+$/u.test(href))).toHaveLength(1);
    expect(hrefs.filter((href) => /^\/u\/[a-z0-9_]+$/u.test(href))).toHaveLength(2);
    for (const row of offers) {
      const owned = row.offer.user.claimedPerson;
      expect(row.profileHref).toBe(
        owned === null ? '/u/' + row.offer.user.handle : '/c/' + owned.slug,
      );
    }
    // A conversation that exists, and two new pairs.
    const messages = within(section).getAllByTestId('profile.supporter-message');
    expect(messages.map((each) => each.textContent)).toEqual(['Message', 'Message', 'Message']);
    expect(offers.map((row) => row.offer.conversationId === null)).toEqual([false, true, true]);
    expect(messages.map((each) => each.getAttribute('href'))).toEqual(
      offers.map((row) =>
        row.offer.conversationId === null
          ? '/messages/to-' + row.offer.user.id
          : '/messages/' + row.offer.conversationId,
      ),
    );
    // It follows the runs of the tab.
    const runs = screen.getAllByTestId('profile.running-row');
    expect(before(runs[runs.length - 1] as HTMLElement, section)).toBe(true);

    // Where messages are closed a row is still the way to the person, with no button.
    draw(
      withData(vm, {
        supporters: offers.map((row) => ({ ...row, messageHref: null })),
      }),
    );
    expect(screen.getAllByTestId('profile.supporter-row')).toHaveLength(3);
    expect(screen.queryByTestId('profile.supporter-message')).toBeNull();
  });

  it('supporters follow the sentence of an empty Running tab', () => {
    const vm = readyOf(fixtures.ownProfileSupporters);
    draw(withData(fixtures.ownProfileRunningEmpty, { supporters: vm.data.supporters }));
    const explore = screen.getByTestId('profile.empty-explore');
    const section = screen.getByTestId('profile.supporters');
    expect(before(explore, section)).toBe(true);
    expect(within(section).getAllByTestId('profile.supporter-row')).toHaveLength(3);
  });

  it('no supporters section when there are none', () => {
    draw(fixtures.ownProfileRunning);
    expect(readyOf(fixtures.ownProfileRunning).data.supporters).toBeNull();
    expect(screen.queryByTestId('profile.supporters')).toBeNull();
    expect(screen.queryByText('People who offered to help')).toBeNull();
    // The section belongs to the Running tab alone.
    draw(withData(fixtures.ownProfileSupporters, { tab: 'posts' }));
    expect(screen.queryByTestId('profile.supporters')).toBeNull();
  });
});

describe('a window that changes its width', () => {
  it('keeps the open list of followers', () => {
    for (const [first, ...rest] of [
      [COMPACT, MEDIUM, COMPACT],
      [EXPANDED, COMPACT, EXPANDED],
    ] as const) {
      draw(fixtures.ownProfileFollowers, first);
      const list = screen.getByTestId('profile.follow-list');
      for (const [width, height] of rest) {
        setViewport(width, height);
        expect(screen.getByTestId('profile.follow-list'), String(width)).toBe(list);
      }
    }
  });
});
