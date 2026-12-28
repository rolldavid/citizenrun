import { personPageMeta } from '@citizenrun/shared';
import type { PersonDetail, TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement, useImperativeHandle, useState } from 'react';
import type { JSX, ReactElement, ReactNode, Ref } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { personSectionFixtures as sections } from '@/features/funding/fixtures';
import { loadTrackRecordParts } from '@/features/track-record';
import { loadPersonFunding } from '@/features/profile/components/funding-parts';
import { PersonDocumentTitle } from '@/features/profile/components/person-document-title';
import { loadPersonPage } from '@/features/profile/components/person-page-loader';
import { loadPersonRecord } from '@/features/profile/components/record-parts';
import { OPENING_WAIT_MS } from '@/features/profile/components/use-person-tab';
import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type {
  PersonClaim,
  PersonReadyData,
  PersonViewModel,
} from '@/features/profile/view-models/person.types';
import { getI18n } from '@/lib/i18n';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { StubReply } from '@/test/api-stub';
import { emptySections } from '@/test/empty-sections';
import { headFake } from '@/test/platform/head';
import { queryClient, queryClientFake } from '@/test/platform/query-client';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { openSharing } from '@/test/shares';
import { WithTestClient } from '@/test/render-hook';
import { NowOverrideContext } from '@/lib/now';
import { personDepthOf } from '@/lib/view-models/depth';
import { positionsOf, supportLinksOf } from '@/lib/view-models/win';
import { motion } from '@/ui/motion';
import { color, size } from '@/ui/tokens';

import { PersonScreen, PersonScreenView } from './person-screen';

/** The two methods of the library's list that the page's grid calls. */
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

// The image library does not load in this environment. This stands in for its view: a picture
// named by nothing but its address.
vi.mock('expo-image', () => ({
  Image: ({ source }: { source?: { uri?: string } }): ReactElement =>
    createElement('div', { 'data-stand-in': 'photo', 'data-address': source?.uri }),
}));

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

// The route's screen asks its hook for the person: the hook answers what a case hands it.
const hook = vi.hoisted(() => {
  const state: { vm: unknown } = { vm: null };
  return state;
});

vi.mock('@/features/profile/view-models/use-person-view-model', () => ({
  usePersonViewModel: (): unknown => hook.vm,
}));

const FIXTURES: Readonly<Record<string, PersonViewModel>> = fixtures;
const COMPACT = [390, 844] as const;
/** Five days after the names of the fixtures were read. */
const NOVEMBER = '2026-11-15T17:00:00.000Z';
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

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: PersonViewModel, options: RenderWithProvidersOptions = {}): void {
  cleanup();
  renderWithProviders(<PersonScreenView vm={vm} />, options);
}

/** Renders the screen as it is read in the year the fixtures' sources were checked. */
function drawThatYear(vm: PersonViewModel): void {
  cleanup();
  renderWithProviders(
    <NowOverrideContext.Provider value={new Date('2026-12-20T17:00:00.000Z')}>
      <PersonScreenView vm={vm} />
    </NowOverrideContext.Provider>,
  );
}

function dataOf(vm: PersonViewModel): PersonReadyData {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm.data;
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

const POST_GRID = 'person.post-grid';
/** A phone's grid: the screen less its gutters. */
const PHONE_GRID = 328;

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
 * The grid of tagged posts, laid out at this width with the box round it, as a page lays both out
 * together: the grid draws nothing until it knows how wide it is.
 */
function gridAt(width: number): HTMLElement {
  const part = screen.getAllByTestId(POST_GRID).find(readsLayout);
  if (part === undefined) {
    throw new Error('the grid does not read its layout');
  }
  const box = part.parentElement;
  act(() => {
    if (box !== null && readsLayout(box)) tell(box, width);
    tell(part, width);
  });
  return screen.getByTestId(POST_GRID);
}

/** Every control the page draws. */
function controls(): HTMLElement[] {
  return [
    ...screen.queryAllByRole('button'),
    ...screen.queryAllByRole('link'),
    ...screen.queryAllByRole('textbox'),
  ];
}

/** Opens one of the page's sections by its tab. */
function openTab(tab: 'posts' | 'record' | 'funding' | 'filings'): void {
  fireEvent.click(screen.getByTestId(`person.tab-${tab}`));
}

/** The words of the tabs marked as open: one, and none before the page knows where it opens. */
function openTabs(): string[] {
  return screen
    .getAllByRole('tab')
    .filter((each) => each.getAttribute('aria-selected') === 'true')
    .map(nameOf);
}

/** The words of the page's tabs, in order. */
function tabWords(): string[] {
  return screen.getAllByRole('tab').map(nameOf);
}

/** The window over the page that says a press leaves the app, opened from the header. */
function openLeave(kind: 'donate' | 'volunteer'): void {
  fireEvent.click(screen.getByTestId(`person.${kind}-open`));
}

/** The words of the headings under the page's own, in order. */
function sectionHeadings(): string[] {
  return screen.queryAllByRole('heading', { level: 2 }).map((each) => each.textContent);
}

// What draws a loaded person arrives on demand: loaded first, every case draws the page at once.
beforeAll(async () => {
  await loadPersonPage();
});

/** The links of a campaign, which stand beside the tabs or under them. */
const SUPPORT: PersonReadyData['support'] = {
  site: null,
  donate: {
    url: 'https://campaign.example.test/give',
    host: 'campaign.example.test',
    sourceKind: 'campaign_site',
    sourceUrl: 'https://campaign.example.test/',
    checkedAt: '2026-11-09T12:00:00.000Z',
    reachable: true,
  },
  volunteer: null,
};

describe('PersonScreenView', () => {
  /** Draws every fixture at one window size and checks what holds for each of them. */
  function drawsEveryFixture(viewport: readonly [number, number], theme: 'light' | 'dark'): void {
    setViewport(viewport[0], viewport[1]);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      draw(vm, { theme });
      if (vm.status === 'ready') {
        openTab('posts');
        gridAt(viewport[0]);
      }
      const root =
        vm.status === 'loading'
          ? screen.getByTestId('person.loading')
          : screen.getByTestId('person.screen');
      expect(root.textContent, name).not.toContain('{{');
      expect(root.textContent, name).not.toContain('profile:');
      expect(root.textContent, name).not.toContain('errors:');
      // Every control has a role, a name and an id a test can find it by.
      for (const control of controls()) {
        expect(nameOf(control), name).not.toBe('');
        expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).not.toBe(
          '',
        );
      }
      if (theme === 'light') {
        expectNamedControls(name);
      }
      // One level 1 heading: the person's name, or the sentence of a full-screen state.
      expect(screen.queryAllByRole('heading', { level: 1 }), name).toHaveLength(
        vm.status === 'loading' ? 0 : 1,
      );
      if (vm.status === 'ready') {
        expect(
          screen.getByRole('heading', { level: 1, name: vm.data.person.name }),
          name,
        ).toBeTruthy();
        expect(screen.getByTestId('person.header'), name).toBeTruthy();
        // One row for each seat, in the order sent, with the other public records.
        openTab('filings');
        expect(root.isConnected ? root.textContent : '', name).not.toContain('{{');
        expect(
          screen.queryAllByTestId(/^person\.seat-/u).map((row) => row.getAttribute('data-testid')),
          name,
        ).toEqual(vm.data.seats.map((each) => `person.seat-${each.seat.office.slug}`));
      }
    }
    setViewport(...COMPACT);
  }

  it('renders every fixture with named controls', { timeout: 60_000 }, () => {
    expect(Object.keys(FIXTURES)).toHaveLength(66);
    drawsEveryFixture(COMPACT, 'light');
  });

  it('renders every fixture in the wide column', () => {
    drawsEveryFixture(EXPANDED, 'dark');
  });

  it('minimal page only', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOfficeholder);
    openTab('posts');
    const header = screen.getByTestId('person.header');
    expect(within(header).getByRole('heading', { level: 1, name: 'Carol Wynn' })).toBeTruthy();
    // One tag, and one line: the office as a link, its place and the party as a word.
    expect(screen.getByTestId('person.badge').textContent).toBe('In office');
    const office = within(header).getByTestId('person.office');
    expect(office.textContent).toBe('County Treasurer');
    expect(office.getAttribute('href')).toBe('/office/county-treasurer-wren');
    expect(header.textContent).toContain(
      'County Treasurer\u00a0· Fixture Wren County\u00a0· Democratic',
    );
    // No photo is the normal case: the initials stand in the header.
    expect(within(header).getByText('CW')).toBeTruthy();
    expect(within(header).queryByRole('img')).toBeNull();
    // Nobody has claimed the page: it is a record of a person, with no handle and no followers.
    expect(header.textContent).not.toMatch(/followers?|@/u);
    expect(within(header).getByText('Created from public records')).toBeTruthy();
    // The sections are tabs: the posts first, and what public records say after them.
    expect(nameOf(screen.getByRole('tablist'))).toBe('Sections of this profile');
    expect(tabWords()).toEqual(['Posts', 'Filings']);
    // The website is the header's one link, shown as its domain.
    const website = screen.getByTestId('person.website');
    expect(website.textContent).toBe('carolwynn.example');
    expect(nameOf(website)).toBe('carolwynn.example, opens in your browser');
    expect(website.getAttribute('href')).toBe('https://carolwynn.example');
    // The back button, the menu, the office twice and the website: nothing else can be pressed. The
    // office's row stands above the posts.
    expect(controls().map((each) => each.getAttribute('data-testid'))).toEqual([
      'shell.app-bar-back',
      'person.more-bar',
      'person.office',
      'person.website',
      'person.office-row',
    ]);
    expect(nameOf(screen.getByTestId('person.more-bar'))).toBe('More actions');
    for (const name of ['Follow', 'Claim this profile', 'Donate', 'Volunteer', "I'll help"]) {
      expect(screen.queryByRole('button', { name }), name).toBeNull();
      expect(screen.queryByRole('link', { name }), name).toBeNull();
      expect(screen.queryByText(name), name).toBeNull();
    }
    expect(screen.queryByTestId('person.notice-retired')).toBeNull();
    openTab('filings');
    expect(sectionHeadings()).toEqual(['Facts', 'Offices held']);
    expect(screen.getAllByTestId(/^person\.seat-/u).map((row) => nameOf(row))).toEqual([
      'County Treasurer. Fixture Wren County',
      'Deputy Treasurer. Until 2018',
    ]);
    expect(screen.getByTestId('person.facts-since').textContent).toContain('2019');
    expect(screen.queryByTestId('person.timeline')).toBeNull();
  });

  it('personMessage shows Message with profile.message-button', () => {
    setViewport(...COMPACT);
    const { messageHref } = dataOf(fixtures.personMessage);
    expect(messageHref).not.toBeNull();
    draw(fixtures.personMessage);
    openTab('posts');
    const message = screen.getByTestId('profile.message-button');
    expect(screen.getByTestId('person.header').contains(message)).toBe(true);
    expect(message.getAttribute('role')).toBe('link');
    expect(message.getAttribute('href')).toBe(messageHref);
    expect(message.textContent).toBe('Message');
    expect(nameOf(message)).toBe('Message');
    expect(message.querySelector('svg')).toBeNull();
    // The last of the header: after the name, the office held and the website.
    expect(pressableIds(screen.getByTestId('person.header'))).toEqual([
      'person.office',
      'person.website',
      'profile.message-button',
    ]);
    // The page is otherwise the officeholder's: the one control more is Message.
    expect(controls()).toHaveLength(6);
  });

  it('personOfficeholder and personFromFilings show no Message', () => {
    setViewport(...COMPACT);
    expect(dataOf(fixtures.personOfficeholder).messageHref).toBeNull();
    expect(dataOf(fixtures.personFromFilings).messageHref).toBeNull();
    for (const [name, vm] of Object.entries(FIXTURES)) {
      draw(vm);
      const shown = screen.queryAllByTestId('profile.message-button');
      expect(shown, name).toHaveLength(
        vm.status === 'ready' && (vm.data.messageHref !== null || vm.data.onAskToMessage !== null)
          ? 1
          : 0,
      );
      if (shown.length === 0) {
        expect(screen.queryByRole('link', { name: 'Message' }), name).toBeNull();
        expect(screen.queryByRole('button', { name: 'Message' }), name).toBeNull();
      }
    }
  });

  it('the menu offers Share and Report', () => {
    setViewport(...COMPACT);
    const onShare = vi.fn<() => void>();
    const onReport = vi.fn<() => void>();
    const base = dataOf(fixtures.personOfficeholder);
    draw({
      status: 'ready',
      data: { ...base, menu: { ...base.menu, onShare, onReport } },
      refreshing: false,
      stale: false,
    });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByTestId('person.more-bar'));
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items.map((item) => item.getAttribute('data-testid'))).toEqual([
      'person.menu-share',
      'person.menu-report',
    ]);
    expect(items.map(nameOf)).toEqual(['Share', 'Report']);
    fireEvent.click(screen.getByTestId('person.menu-report'));
    expect(onReport).toHaveBeenCalledTimes(1);
    expect(onShare).not.toHaveBeenCalled();
  });

  it('from medium up the page has no bar, and its menu stands after the header buttons', () => {
    for (const viewport of [MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.personUnclaimed);
      expect(screen.queryByTestId('shell.app-bar-back')).toBeNull();
      expect(screen.queryByTestId('person.more-bar')).toBeNull();
      const header = screen.getByTestId('person.header');
      expect(pressableIds(header).at(-1)).toBe('person.more');
      fireEvent.click(screen.getByTestId('person.more'));
      expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map(nameOf)).toEqual([
        'Share',
        'Report',
      ]);
    }
    // On a phone the bar holds both, and the header repeats neither.
    setViewport(...COMPACT);
    draw(fixtures.personUnclaimed);
    expect(screen.getByTestId('shell.app-bar-back')).toBeTruthy();
    expect(screen.queryByTestId('person.more')).toBeNull();
  });

  it("a person's menu has no Block", () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personOfficeholder);
    // Even where a view-model offered one: a person from public records is no account to block.
    draw({
      status: 'ready',
      data: { ...base, menu: { ...base.menu, onBlock: vi.fn<() => void>() } },
      refreshing: false,
      stale: false,
    });
    fireEvent.click(screen.getByTestId('person.more-bar'));
    const menu = screen.getByRole('menu');
    expect(within(menu).queryByTestId('person.menu-block')).toBeNull();
    expect(menu.textContent).not.toMatch(/block/i);
  });

  it('a visitor is offered Share alone', () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personOfficeholder);
    draw({
      status: 'ready',
      data: { ...base, menu: { ...base.menu, onReport: null } },
      refreshing: false,
      stale: false,
    });
    fireEvent.click(screen.getByTestId('person.more-bar'));
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map(nameOf)).toEqual([
      'Share',
    ]);
  });

  it('the report sheet and the share menu open over the page', () => {
    setViewport(...COMPACT);
    draw(fixtures.personReportSheet);
    expect(screen.getByTestId('safety.report-sheet')).toBeTruthy();
    expect(screen.getByTestId('person.header')).toBeTruthy();
    draw(fixtures.personShareMenu);
    expect(screen.getByTestId('safety.share-menu')).toBeTruthy();
    draw(fixtures.personOfficeholder);
    expect(screen.queryByTestId('safety.report-sheet')).toBeNull();
    expect(screen.queryByTestId('safety.share-menu')).toBeNull();
  });

  it('the posts that tag the person are the first tab, as the grid of every profile', () => {
    setViewport(...COMPACT);
    draw(withData(fixtures.personPosts, { support: SUPPORT }));
    const grid = gridAt(PHONE_GRID);
    expect(screen.getByTestId('person.tab-posts').getAttribute('aria-selected')).toBe('true');
    expect(nameOf(screen.getByRole('tabpanel'))).toBe('Posts');
    const cells = [...grid.querySelectorAll('[data-cell] [role="link"]')];
    expect(cells).toHaveLength(6);
    for (const cell of cells) {
      expect(cell.getAttribute('href')).toMatch(/^\/p\/[0-9a-f-]+$/);
      expect(cell.getAttribute('data-testid')).toMatch(/^person\.post-grid-/);
    }
    // The page is drawn once: the grid carries it as its first item, and what stands beside it at
    // expanded as its last.
    expect(screen.getAllByTestId('person.header')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getAllByTestId('person.aside')).toHaveLength(1);
    const isAfter =
      grid.compareDocumentPosition(screen.getByTestId('person.aside')) &
      (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY);
    expect(isAfter).not.toBe(0);
  });

  it('the tabs move with the arrow keys, and another person starts at their own first tab', () => {
    setViewport(...COMPACT);
    draw(fixtures.personPosts);
    const posts = screen.getByTestId('person.tab-posts');
    act(() => {
      posts.focus();
    });
    fireEvent.keyDown(posts, { key: 'ArrowRight' });
    const filings = screen.getByTestId('person.tab-filings');
    expect(filings.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(filings);
    expect(screen.queryByTestId(POST_GRID)).toBeNull();

    cleanup();
    const view = renderWithProviders(<PersonScreenView vm={fixtures.personPosts} />);
    openTab('filings');
    const other: PersonDetail = {
      ...dataOf(fixtures.personPosts).person,
      id: '01890000-0000-7000-8000-000000000999',
    };
    view.rerender(<PersonScreenView vm={withData(fixtures.personPosts, { person: other })} />);
    expect(openTabs()).toEqual(['Posts, 6']);
  });

  describe('the tab the page opens on', () => {
    const waiting = withData(fixtures.personOfficeholder, { posts: null });
    const none = fixtures.personOfficeholder;
    const some = fixtures.personPosts;
    const NO_POSTS_TAG = /No posts tag/u;

    beforeEach(() => {
      vi.useFakeTimers();
      setViewport(...COMPACT);
    });
    afterEach(() => {
      cleanup();
      vi.useRealTimers();
    });

    /** Draws a first view-model and gives the way to the next ones, as answers come. */
    function open(vm: PersonViewModel): (next: PersonViewModel) => void {
      cleanup();
      const view = renderWithProviders(<PersonScreenView vm={vm} />);
      return (next) => {
        view.rerender(<PersonScreenView vm={next} />);
      };
    }

    /** A page with no posts whose first section with something is the Record or Funding. */
    function withSection(tab: 'record' | 'funding'): PersonViewModel {
      const { person } = dataOf(none);
      const own = { personId: person.id, slug: person.slug, personName: person.name };
      return tab === 'record'
        ? withData(none, {
            person: {
              ...person,
              record: { coverage: 'covered', countedVotes: null, topicsWithCounts: null },
            },
            record: {
              href: '/c/carol-wynn/record',
              section: { person: { ...own, isOwner: false } },
            },
          })
        : withData(none, {
            person: { ...person, funding: { cycle: 2026 } },
            funding: { href: '/c/carol-wynn/funding', section: { personId: person.id } },
          });
    }
    function sectionPath(tab: 'record' | 'funding'): string {
      return `/v1/people/${dataOf(none).person.id}/${tab === 'record' ? 'record' : 'money'}`;
    }
    /** What the section's own fixture was drawn from, as the API sends it. */
    function sectionAnswer(tab: 'record' | 'funding'): StubReply {
      const { record, funding } = dataOf(sections.personSectionsInline);
      const section = tab === 'record' ? record?.section : funding?.section;
      if (section == null || !('model' in section) || section.model?.status !== 'ready') {
        throw new Error('the fixture has both sections');
      }
      const { data } = section.model;
      const answer = 'money' in data ? data.money : data.record;
      return json(200, { ...answer, personId: dataOf(none).person.id });
    }
    /** Whether every request of the page has come to an end, whatever it was answered with. */
    function settled(): boolean {
      const asked = queryClient.get().getQueryCache().getAll();
      return asked.length > 0 && asked.every((query) => query.state.fetchStatus === 'idle');
    }
    function drawSection(tab: 'record' | 'funding'): void {
      cleanup();
      queryClientFake.reset();
      renderWithProviders(
        <WithTestClient>
          <PersonScreenView vm={withData(withSection(tab), { support: SUPPORT })} />
        </WithTestClient>,
      );
    }

    it('is not marked until the posts answer, and nothing says that there are none', () => {
      open(waiting);
      expect(tabWords()).toEqual(['Posts', 'Filings']);
      expect(openTabs()).toEqual([]);
      expect(screen.getByTestId('person.header')).toBeTruthy();
      expect(screen.getByTestId(POST_GRID)).toBeTruthy();
      expect(screen.queryByText(NO_POSTS_TAG)).toBeNull();
    });

    it('is the posts where there are some, and the first with something where there are none', () => {
      open(waiting)(some);
      expect(openTabs()).toEqual(['Posts, 6']);
      open(waiting)(none);
      expect(openTabs()).toEqual(['Filings']);
      expect(screen.getByTestId('person.facts-since')).toBeTruthy();
      expect(screen.queryByText(NO_POSTS_TAG)).toBeNull();
      // An answer that is there with the page needs no wait.
      open(none);
      expect(openTabs()).toEqual(['Filings']);
    });

    it('is chosen once: posts that come later move nobody', () => {
      const next = open(none);
      next(some);
      expect(openTabs()).toEqual(['Filings']);
      next(waiting);
      expect(openTabs()).toEqual(['Filings']);
      openTab('posts');
      next(none);
      expect(openTabs()).toEqual(['Posts']);
    });

    it('does not wait long for slow posts', () => {
      const next = open(waiting);
      act(() => {
        vi.advanceTimersByTime(OPENING_WAIT_MS - 1);
      });
      expect(openTabs()).toEqual([]);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(openTabs()).toEqual(['Filings']);
      next(some);
      expect(openTabs()).toEqual(['Filings']);
    });

    it('waits as long for the office of the seat where it is the filings, whose facts it completes', () => {
      const pending = withData(none, { seatPending: true });
      open(pending)(none);
      expect(openTabs()).toEqual(['Filings']);
      const next = open(pending);
      expect(openTabs()).toEqual([]);
      act(() => {
        vi.advanceTimersByTime(OPENING_WAIT_MS);
      });
      expect(openTabs()).toEqual(['Filings']);
      // Posts that are there wait for nothing, and neither does a reader.
      next(none);
      open(withData(some, { seatPending: true }));
      expect(openTabs()).toEqual(['Posts, 6']);
      open(pending);
      openTab('filings');
      expect(openTabs()).toEqual(['Filings']);
    });

    it('is the one the reader pressed before the posts answered', () => {
      const next = open(waiting);
      openTab('posts');
      expect(openTabs()).toEqual(['Posts']);
      next(none);
      expect(openTabs()).toEqual(['Posts']);
    });

    it('does not wait for posts that failed or cannot come', () => {
      open(withData(waiting, { onRetryPosts: () => undefined }));
      expect(openTabs()).toEqual(['Filings']);
      open({ status: 'ready', refreshing: false, stale: true, data: dataOf(waiting) });
      expect(openTabs()).toEqual(['Filings']);
    });

    it('is the posts, with what they say of none, where the page holds nothing at all', () => {
      const { person } = dataOf(none);
      open(withData(none, { person: { ...person, seats: [], candidacies: [] }, seats: [] }));
      expect(openTabs()).toEqual(['Posts']);
      gridAt(PHONE_GRID);
      expect(screen.getByRole('heading', { name: 'No posts tag Carol Wynn yet.' })).toBeTruthy();
    });

    it.each(['record', 'funding'] as const)(
      'holds what stands under the %s until it has answered, and never once the reader chose',
      async (tab) => {
        vi.useRealTimers();
        await Promise.all([loadPersonFunding(), loadPersonRecord()]);
        configureTestApiClient();
        let answer = (): void => undefined;
        const ready = new Promise<void>((resolve) => {
          answer = resolve;
        });
        installApiStub([
          {
            method: 'GET',
            path: sectionPath(tab),
            reply: { kind: 'held', ready, reply: sectionAnswer(tab) },
          },
        ]);
        const word = tab === 'record' ? 'Record' : 'Funding';
        drawSection(tab);
        expect(openTabs()).toEqual([word]);
        expect(screen.queryByTestId('person.aside')).toBeNull();
        openTab('filings');
        expect(screen.getByTestId('person.aside')).toBeTruthy();
        openTab(tab);
        expect(screen.getByTestId('person.aside')).toBeTruthy();

        drawSection(tab);
        expect(screen.queryByTestId('person.aside')).toBeNull();
        answer();
        await waitFor(() => {
          expect(screen.getByTestId('person.aside')).toBeTruthy();
        });
        // What it holds is there, so the page stays on it.
        expect(openTabs()).toEqual([word]);
        vi.unstubAllGlobals();
      },
    );

    it.each([
      ['record', 'fails', apiError(500, 'internal')],
      ['funding', 'fails', apiError(500, 'internal')],
      ['record', 'is not sent', apiError(404, 'not_found')],
      ['funding', 'is not sent', apiError(404, 'not_found')],
    ] as const)('is the filings where the %s it opened on %s', async (tab, _what, reply) => {
      vi.useRealTimers();
      await Promise.all([loadPersonFunding(), loadPersonRecord()]);
      configureTestApiClient();
      installApiStub([{ method: 'GET', path: sectionPath(tab), reply }]);
      const word = tab === 'record' ? 'Record' : 'Funding';
      drawSection(tab);
      expect(openTabs()).toEqual([word]);
      await waitFor(() => {
        expect(openTabs()).toEqual(['Filings']);
      });
      expect(screen.getByTestId('person.facts-since')).toBeTruthy();
      expect(screen.getByTestId('person.aside')).toBeTruthy();
      // The reader who opens it is told what became of it, and stays.
      openTab(tab);
      expect(openTabs()).toEqual([word]);

      // So does one who had pressed it before the answer.
      drawSection(tab);
      openTab('filings');
      openTab(tab);
      await waitFor(() => {
        expect(settled()).toBe(true);
      });
      expect(openTabs()).toEqual([word]);
      vi.unstubAllGlobals();
    });

    it.each(['comes late', 'never comes'])(
      'stays the record where it %s, with the way to ask again',
      async (what) => {
        await Promise.all([loadPersonFunding(), loadPersonRecord()]);
        configureTestApiClient();
        let answer = (): void => undefined;
        const ready = new Promise<void>((resolve) => {
          answer = resolve;
        });
        const reply: StubReply =
          what === 'never comes'
            ? { kind: 'hang' }
            : { kind: 'held', ready, reply: sectionAnswer('record') };
        installApiStub([{ method: 'GET', path: sectionPath('record'), reply }]);
        const pass = (ms: number): Promise<void> =>
          act(async () => {
            await vi.advanceTimersByTimeAsync(ms);
          });
        drawSection('record');
        await pass(4_000);
        expect(openTabs()).toEqual(['Record']);
        expect(screen.queryByTestId('person.aside')).toBeNull();
        await pass(2_000);
        expect(openTabs()).toEqual(['Record']);
        expect(screen.getByTestId('record.section-retry').textContent).toBe('Try again');
        expect(screen.getByTestId('person.aside')).toBeTruthy();
        if (what === 'comes late') {
          answer();
          await pass(100);
          expect(screen.queryByTestId('record.section-retry')).toBeNull();
          expect(screen.getByTestId('record.footers')).toBeTruthy();
        }
        await pass(10_000);
        expect(openTabs()).toEqual(['Record']);
        vi.unstubAllGlobals();
      },
    );

    it('is the filings in their own panel, once the office of the seat has come', async () => {
      vi.useRealTimers();
      await Promise.all([loadPersonFunding(), loadPersonRecord()]);
      configureTestApiClient();
      installApiStub([
        { method: 'GET', path: sectionPath('record'), reply: apiError(500, 'internal') },
      ]);
      cleanup();
      queryClientFake.reset();
      const page = (seatPending: boolean): JSX.Element => (
        <WithTestClient>
          <PersonScreenView vm={withData(withSection('record'), { seatPending })} />
        </WithTestClient>
      );
      const view = renderWithProviders(page(true));
      const panel = screen.getByRole('tabpanel');
      await waitFor(() => {
        expect(openTabs()).toEqual([]);
      });
      view.rerender(page(false));
      expect(openTabs()).toEqual(['Filings']);
      expect(screen.getByRole('tabpanel')).not.toBe(panel);

      // With the office there it is one step, and still no panel that moves.
      drawSection('record');
      const own = screen.getByRole('tabpanel');
      await waitFor(() => {
        expect(openTabs()).toEqual(['Filings']);
      });
      expect(screen.getByRole('tabpanel')).not.toBe(own);
      vi.unstubAllGlobals();
    });

    it('says how many posts there are on their tab, and nothing where there are none', () => {
      const next = open(waiting);
      expect(tabWords()).toEqual(['Posts', 'Filings']);
      next(none);
      expect(tabWords()).toEqual(['Posts', 'Filings']);
      expect(openTabs()).toEqual(['Filings']);
      // Posts that come after the choice move nobody, and their tab says that they are there.
      next(some);
      expect(tabWords()).toEqual(['Posts, 6', 'Filings']);
      expect(openTabs()).toEqual(['Filings']);
      // With more to come, the ones at hand are no total.
      const { posts } = dataOf(some);
      if (posts === null) throw new Error('the fixture has posts');
      for (const status of ['ready', 'loadingMore', 'moreFailed'] as const) {
        next(withData(some, { posts: { ...posts, status } }));
        expect(tabWords()).toEqual(['Posts, 6+', 'Filings']);
      }
    });

    it('gives way where the section it showed is gone', () => {
      const next = open(sections.personFundingInline);
      openTab('funding');
      next(withData(sections.personFundingInline, { funding: null }));
      expect(openTabs()).toEqual(['Filings']);
    });
  });

  it('a person no post tags says so, by name', () => {
    setViewport(...COMPACT);
    draw(fixtures.personNoPosts);
    openTab('posts');
    const grid = gridAt(PHONE_GRID);
    expect(screen.getByRole('heading', { name: 'No posts tag Carol Wynn yet.' })).toBeTruthy();
    expect(grid.querySelectorAll('[data-cell]')).toHaveLength(0);
    expect(screen.getAllByTestId('person.header')).toHaveLength(1);
  });

  it('the posts never hold the page back', () => {
    setViewport(...COMPACT);
    // Until their first page answers, squares wait in their place and nothing says there are none.
    draw(withData(fixtures.personOfficeholder, { posts: null }));
    expect(screen.getByTestId('person.header')).toBeTruthy();
    expect(screen.getByTestId(POST_GRID)).toBeTruthy();
    expect(screen.queryByText(/No posts tag/u)).toBeNull();
    // The same on their own tab, once the reader has opened it.
    openTab('posts');
    gridAt(PHONE_GRID);
    expect(screen.queryByText(/No posts tag/u)).toBeNull();
    expect(screen.queryByTestId('person.posts-retry')).toBeNull();
    openTab('filings');
    expect(screen.getAllByTestId(/^person\.seat-/u)).toHaveLength(2);
  });

  it('posts that did not load say so in their place and offer another try', () => {
    setViewport(...COMPACT);
    const onRetryPosts = vi.fn<() => void>();
    draw(withData(fixtures.personOfficeholder, { posts: null, onRetryPosts }));
    openTab('posts');
    gridAt(PHONE_GRID);
    expect(screen.getByRole('heading', { name: "This didn't load." })).toBeTruthy();
    expect(screen.queryByText(/No posts tag/u)).toBeNull();
    fireEvent.click(screen.getByTestId('person.posts-retry'));
    expect(onRetryPosts).toHaveBeenCalledTimes(1);
    // The rest of the page stands.
    expect(screen.getByTestId('person.header')).toBeTruthy();
  });

  it('the party of a holder is a word in the line under the name', () => {
    setViewport(...COMPACT);
    draw(fixtures.personNoPhoto);
    expect(dataOf(fixtures.personNoPhoto).person.party).toBe('democratic');
    const header = screen.getByTestId('person.header');
    expect(within(header).getByText(/ · Democratic$/u)).toBeTruthy();
    // It is a word in a sentence: no tag of its own, and nothing to press.
    expect(screen.getByTestId('person.badge').textContent).toBe('In office');
    expect(pressableIds(header)).toEqual(['person.office']);
  });

  it('the party tile opens the proof sheet', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    draw(fixtures.personPartyKnown);
    openTab('filings');
    const tile = screen.getByTestId('person.facts-party');
    expect(tile.getAttribute('role')).toBe('button');
    expect(nameOf(tile)).toBe('Party: Democratic');
    // The sheet waits for the press.
    expect(screen.queryByTestId('common.field-proof-sheet')).toBeNull();
    tile.focus();
    fireEvent.click(tile);
    const sheet = screen.getByTestId('common.field-proof-sheet');
    expect(within(sheet).getByText('Party')).toBeTruthy();
    expect(within(sheet).getByRole('heading', { name: 'Democratic' })).toBeTruthy();
    const source = within(sheet).getByRole('link', { name: /wrencounty\.example/u });
    expect(source.getAttribute('href')).toBe('https://wrencounty.example/officials/roster');
    expect(sheet.textContent).toContain('Carol Wynn (Democratic), County Treasurer.');
    expect(sheet.textContent).toContain('Checked Nov 9, 2026');
    expect(sheet.textContent).toContain('High confidence');
    // The page has one sheet, whatever opened it.
    expect(screen.getAllByTestId('common.field-proof-sheet')).toHaveLength(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(screen.queryByTestId('common.field-proof-sheet')).toBeNull();
    // Closed, focus is back on the tile that opened it.
    expect(document.activeElement).toBe(tile);
    vi.useRealTimers();
  });

  it('sources that differ: the line names every party, a note says so, and the sheet shows both', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    draw(fixtures.personPartyConflict);
    const header = screen.getByTestId('person.header');
    expect(within(header).getByText(/ · Democratic and Independent$/u)).toBeTruthy();
    const note = within(header).getByTestId('person.party-note');
    expect(note.textContent).toBe('Sources differ on party.');
    // A plain line: no notice says it, and neither party is called "not known yet".
    expect(note.closest('[role="status"], [role="alert"]')).toBeNull();
    expect(header.textContent).not.toMatch(/not known yet/iu);
    openTab('filings');
    fireEvent.click(screen.getByTestId('person.facts-party'));
    const sheet = screen.getByTestId('common.field-proof-sheet');
    expect(sheet.textContent).toContain(
      'These sources disagree. We show both until one is corrected.',
    );
    expect(within(sheet).getAllByRole('link')).toHaveLength(2);
    expect(within(sheet).getByTestId('common.field-proof-sheet-source-1').textContent).toContain(
      'Democratic',
    );
    expect(within(sheet).getByTestId('common.field-proof-sheet-source-2').textContent).toContain(
      'Independent',
    );
    vi.useRealTimers();
  });

  it('a party word is never a color: the header is drawn the same whatever the party', () => {
    setViewport(...COMPACT);
    const looks = new Set<string>();
    const lines: string[] = [];
    for (const vm of [
      fixtures.personPartyKnown,
      fixtures.personPresident,
      fixtures.personNonpartisanJudge,
      fixtures.personFusion,
    ]) {
      drawThatYear(vm);
      const header = screen.getByTestId('person.header');
      const link = within(header).getByTestId('person.office');
      const line = link.closest<HTMLElement>('[dir="auto"]:not([role])') ?? link;
      lines.push(line.textContent);
      const badge = screen.getByTestId('person.badge');
      const pill = [...badge.querySelectorAll<HTMLElement>('*')].find(
        (each) => each.style.backgroundColor !== '',
      );
      const { color: ink, backgroundColor } = window.getComputedStyle(line);
      looks.add([ink, backgroundColor, pill?.style.backgroundColor ?? 'none'].join('|'));
    }
    expect([...looks]).toHaveLength(1);
    expect(lines[2]).toMatch(/\u00a0· Nonpartisan$/u);
    expect(lines[3]).toMatch(/\u00a0· Democratic, Working families$/u);
  });

  it('a long line wraps and is never cut', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.personFusion);
      const words = within(screen.getByTestId('person.header')).getByText(
        / · Democratic, Working families$/u,
      );
      expect(words.style.whiteSpace).not.toBe('nowrap');
      expect(words.style.textOverflow).toBe('');
      expect(words.style.webkitLineClamp).toBe('');
    }
    setViewport(...COMPACT);
  });

  it('the facts group: tiles two to a row, each one tap from its footing', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    draw(fixtures.personTermEnds);
    openTab('filings');
    const facts = screen.getByTestId('person.facts');
    expect(within(facts).getByRole('heading', { level: 2, name: 'Facts' })).toBeTruthy();
    // After the header and before the offices held.
    const position = (other: Element): number => facts.compareDocumentPosition(other);
    expect(
      position(screen.getByTestId('person.header')) & Node.DOCUMENT_POSITION_PRECEDING,
    ).not.toBe(0);
    expect(
      position(screen.getByTestId('person.seat-county-treasurer-wren')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(nameOf(screen.getByTestId('person.facts-party'))).toBe('Party: Democratic');
    expect(screen.getByTestId('person.facts-since').textContent).toContain('2019');
    expect(screen.getByTestId('person.facts-termEnds').textContent).toContain('Jan 4, 2027');
    const next = screen.getByTestId('person.facts-nextElection');
    expect(nameOf(next)).toBe('Next election for this seat: Apr 6, 2027');
    // A tile with a footing is a button; one without is plain.
    expect(next.getAttribute('role')).toBe('button');
    expect(screen.getByTestId('person.facts-party').getAttribute('role')).toBe('button');
    expect(screen.getByTestId('person.facts-since').getAttribute('role')).toBeNull();
    expect(screen.getByTestId('person.facts-termEnds').getAttribute('role')).toBeNull();
    fireEvent.click(next);
    const sheet = screen.getByTestId('common.field-proof-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Apr 6, 2027' })).toBeTruthy();
    expect(sheet.textContent).toContain('The general election is April 6, 2027.');
    expect(
      within(sheet)
        .getByRole('link', { name: /wrencounty\.example/u })
        .getAttribute('href'),
    ).toBe('https://wrencounty.example/elections/calendar');
    // Another tile takes the same sheet over.
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    fireEvent.click(screen.getByTestId('person.facts-party'));
    expect(
      within(screen.getByTestId('common.field-proof-sheet')).getByRole('heading', {
        name: 'Democratic',
      }),
    ).toBeTruthy();
    expect(screen.getAllByTestId('common.field-proof-sheet')).toHaveLength(1);
    vi.useRealTimers();
  });

  it('what no source gives is the dashed tag in its tile', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOfficeholder);
    openTab('filings');
    expect(screen.getByTestId('person.facts-termEnds').textContent).toMatch(/not known yet/iu);
    expect(screen.getByTestId('person.facts-nextElection').textContent).toMatch(/not known yet/iu);
  });

  it('the filings say the dates of a term once, in the facts, and the row of the office its place', () => {
    for (const viewport of [COMPACT, MEDIUM]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.personTermEnds);
      openTab('filings');
      const page = screen.getByRole('tabpanel').textContent;
      expect(page.match(/2019/gu)).toHaveLength(1);
      expect(page.match(/Jan 4, 2027/gu)).toHaveLength(1);
      expect(screen.getByTestId('person.facts-since').textContent).toContain('2019');
      expect(screen.getByTestId('person.facts-termEnds').textContent).toContain('Jan 4, 2027');
      expect(screen.getAllByTestId(/^person\.seat-/u).map((row) => nameOf(row))).toEqual([
        'County Treasurer. Fixture Wren County',
        'Deputy Treasurer. Until 2018',
      ]);
      // The office is not said twice in a row either.
      expect(screen.queryByTestId('person.office-row')).toBeNull();
    }
    setViewport(...COMPACT);
  });

  it('beside the filings the office is not said again, and no date of its term is', () => {
    setViewport(...EXPANDED);
    for (const [vm, day] of [
      [fixtures.personTermEnded, 'Oct 31, 2026'],
      [fixtures.personTermEnds, 'Jan 4, 2027'],
    ] as const) {
      const { where } = dataOf(fixtures.personSeatMap);
      draw(withData(vm, { where }));
      openTab('posts');
      expect(screen.getByTestId('person.office-row').textContent).toContain(day);
      openTab('filings');
      expect(document.body.textContent.split(day), day).toHaveLength(2);
      expect(screen.queryByTestId('person.office-row')).toBeNull();
      expect(nameOf(screen.getByTestId('person.seat-county-treasurer-wren'))).toContain(
        'County Treasurer',
      );
    }
    setViewport(...COMPACT);
  });

  it('the row of the office held says its term, and is never cut', () => {
    setViewport(...COMPACT);
    drawThatYear(fixtures.personTermEnds);
    openTab('posts');
    const row = screen.getByTestId('person.office-row');
    expect(within(row).getByText('County Treasurer')).toBeTruthy();
    const term = within(row).getByText('Since 2019 · term ends Jan 4, 2027');
    // The term wraps on a phone: nothing cuts it at one line.
    expect(term.style.whiteSpace).not.toBe('nowrap');
    expect(term.style.textOverflow).toBe('');
  });

  it('what it says of a term that ended is never cut', () => {
    setViewport(...COMPACT);
    const whole = (row: HTMLElement, words: string): void => {
      const said = within(row).getByText(words);
      expect(said.style.whiteSpace).not.toBe('nowrap');
      expect(said.style.textOverflow).toBe('');
    };
    draw(fixtures.personTermEnded);
    openTab('posts');
    const row = screen.getByTestId('person.office-row');
    whole(row, 'Term ended, successor not confirmed');
    whole(row, 'Term ran to Oct 31, 2026');
    expect(nameOf(row)).toBe(
      'County Treasurer. Term ended, successor not confirmed. Term ran to Oct 31, 2026',
    );

    draw(fixtures.personSeatNotKnown);
    openTab('posts');
    expect(screen.queryByTestId('person.office-row')).toBeNull();
    openTab('filings');
    const seat = screen.getByTestId('person.seat-county-treasurer-wren');
    whole(seat, 'Term ended Oct 31, 2026 · holder not known yet');
    expect(nameOf(seat)).toBe('County Treasurer. Term ended Oct 31, 2026 · holder not known yet');
  });

  it.each([
    ['the days the holder is named', fixtures.personTermEnded],
    ['after them', fixtures.personSeatNotKnown],
  ])('%s: the day a term ended stands with its source, one tap from the quote', (_name, vm) => {
    setViewport(...COMPACT);
    draw(vm);
    openTab('filings');
    // The day stands once: in the facts while the holder is named, else in the row of the seat.
    expect(screen.getByRole('tabpanel').textContent.match(/Oct 31, 2026/gu)).toHaveLength(1);
    const source = screen.getByTestId('person.term-source-county-treasurer-wren');
    expect(nameOf(source)).toContain('wrencounty.example');
    fireEvent.click(source);
    const sheet = screen.getByTestId('common.field-proof-sheet');
    expect(sheet.textContent).toContain('Term ran to');
    expect(sheet.textContent).toContain('Oct 31, 2026');
    expect(sheet.textContent).toContain('runs through October 31, 2026');
  });

  it('a seat whose term has not ended has no source row of its own', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOfficeholder);
    openTab('filings');
    expect(screen.queryByTestId('person.term-source-county-treasurer-wren')).toBeNull();
  });

  it('no seat and no race: no tag, no line, no facts and no party', () => {
    setViewport(...COMPACT);
    draw(fixtures.personNoCurrentSeat);
    expect(dataOf(fixtures.personNoCurrentSeat).person.party).toBe('democratic');
    expect(screen.queryByTestId('person.badge')).toBeNull();
    expect(screen.queryByTestId('person.office')).toBeNull();
    expect(screen.queryByTestId('person.office-row')).toBeNull();
    openTab('filings');
    expect(screen.queryByTestId('person.facts')).toBeNull();
    expect(document.body.textContent).not.toContain('Democratic');
    expect(sectionHeadings()).toEqual(['Offices held']);
  });

  it('photo and its credit', () => {
    setViewport(...COMPACT);
    draw(fixtures.personPhotoCredit);
    const header = screen.getByTestId('person.header');
    expect(within(header).getByText('Photo: Fixture Photographer, CC-BY-4.0.')).toBeTruthy();
    draw(fixtures.personOfficeholder);
    expect(screen.queryByText(/^Photo/u)).toBeNull();
  });

  it('a share-alike photo stands whole under the header, which keeps the initials', async () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.personWholePhoto);
      const header = screen.getByTestId('person.header');
      const block = screen.getByTestId('person.photo');
      const { profilePhoto } = dataOf(fixtures.personWholePhoto).person;
      if (profilePhoto === null) throw new Error('the fixture has a whole photo');
      expect(header.contains(block)).toBe(false);
      expect(header.textContent).toContain('CW');
      expect(block.textContent).toBe(
        'Photo: Fixture Photographer. CC BY-SA 4.0 Source: commons.example',
      );
      expect(
        within(block)
          .getAllByRole('link')
          .map((link) => link.getAttribute('href')),
      ).toEqual([profilePhoto.licenseUrl, profilePhoto.sourceUrl]);
      // Drawn once on the whole page, whatever tab is open: in no avatar, row or card of it.
      const address = profilePhoto.media.url;
      await waitFor(() => {
        expect(block.innerHTML).toContain(address);
      });
      for (const tab of ['filings', 'posts'] as const) {
        openTab(tab);
        expect(document.body.innerHTML.split(address), tab).toHaveLength(2);
      }
      // Its own proportions, square corners.
      const cap = block.firstElementChild as HTMLElement;
      const frame = cap.firstElementChild as HTMLElement;
      expect(frame.style.aspectRatio).toBe('0.8 / 1');
      // The width is capped on a box of its own: with both on one view a phone draws it too tall.
      expect(cap.style.maxWidth).toBe('240px');
      expect(cap.style.aspectRatio).toBe('');
      expect(frame.style.maxWidth).toBe('');
      expect(frame.style.borderTopLeftRadius).toBe('');
    }
    draw(fixtures.personOfficeholder);
    expect(screen.queryByTestId('person.photo')).toBeNull();
  });

  it.each([
    ['read in time', fixtures.personNameChecked, 'wrencounty.example. Checked Nov 10.', null],
    [
      'read too long ago',
      fixtures.personNameAged,
      'wrencounty.example. Last confirmed Oct 12.',
      'Last confirmed Oct 12, 2026, not confirmed since',
    ],
    [
      'read on the current day of the office',
      fixtures.personNameChecked,
      'wrencounty.example. Checked today.',
      null,
      '2026-11-10T17:00:00.000Z',
    ],
  ])('the seat held says where the name was read, %s', (_name, vm, line, aged, now = NOVEMBER) => {
    setViewport(...COMPACT);
    cleanup();
    renderWithProviders(
      <NowOverrideContext.Provider value={new Date(now)}>
        <PersonScreenView vm={vm} />
      </NowOverrideContext.Provider>,
    );
    // Under the office on the page as it opens, and under the seat once the filings are open: once each.
    for (const open of [false, true]) {
      if (open) openTab('filings');
      const source = screen.getByTestId('person.term-source-county-treasurer-wren');
      expect(nameOf(source)).toBe(line);
      expect(screen.getAllByTestId(/^person\.term-source-/u)).toHaveLength(1);
      fireEvent.click(source);
      const sheet = screen.getByTestId('common.field-proof-sheet');
      expect(sheet.textContent).toContain('Holds this office');
      expect(sheet.textContent).toContain('High confidence');
      if (aged !== null) expect(sheet.textContent).toContain(aged);
    }
  });

  it('a name another source disputes says so under the office, before the sheet is opened', () => {
    setViewport(...COMPACT);
    drawThatYear(fixtures.personNameDisputed);
    for (const open of [false, true]) {
      if (open) openTab('filings');
      const source = screen.getByTestId('person.term-source-county-treasurer-wren');
      expect(nameOf(source)).toBe(
        'Sources differ on who holds this office. wrencounty.example. Checked Nov 10.',
      );
    }
    draw(fixtures.personNameChecked);
    expect(document.body.textContent).not.toContain('Sources differ');
  });

  it('a name worked out from a result is not said to be read from a page that names the holder', () => {
    setViewport(...COMPACT);
    drawThatYear(fixtures.personNameResult);
    const source = screen.getByTestId('person.term-source-county-treasurer-wren');
    expect(nameOf(source)).toBe('From the election result. Checked Nov 10.');
    fireEvent.click(source);
    const sheet = screen.getByTestId('common.field-proof-sheet').textContent;
    expect(sheet).toContain('Worked out from an election result.');
    expect(sheet).toContain('Named as the winner');
    expect(sheet).not.toContain('Named as the holder');
  });

  it('a seat whose office has no zone on file never says that its name was read today', () => {
    setViewport(...COMPACT);
    const vm = fixtures.personNameChecked;
    if (vm.status !== 'ready') throw new Error('the fixture is ready');
    const seats = vm.data.seats.map((each) => ({
      ...each,
      seat: { ...each.seat, timezone: null },
    }));
    cleanup();
    renderWithProviders(
      <NowOverrideContext.Provider value={new Date('2026-11-10T17:00:00.000Z')}>
        <PersonScreenView vm={{ ...vm, data: { ...vm.data, seats } }} />
      </NowOverrideContext.Provider>,
    );
    expect(nameOf(screen.getByTestId('person.term-source-county-treasurer-wren'))).toBe(
      'wrencounty.example. Checked Nov 10.',
    );
  });

  it('an answer without the end of a term, its sources and the name as filed says nothing of them', () => {
    setViewport(...COMPACT);
    const vm = fixtures.personOfficeholder;
    if (vm.status !== 'ready') throw new Error('the fixture is ready');
    const person = { ...structuredClone(vm.data.person), nameAsFiled: null };
    for (const seat of person.seats) {
      seat.timezone = null;
      seat.fieldMeta = {};
    }
    const read = (): string => {
      draw({
        ...vm,
        data: {
          ...vm.data,
          person,
          seats: vm.data.seats.flatMap((each, index) => {
            const seat = person.seats[index];
            return seat === undefined ? [] : [{ ...each, seat }];
          }),
          depth: personDepthOf(person),
        },
      });
      const words = document.body.textContent;
      openTab('filings');
      return words + document.body.textContent;
    };
    const before = read();
    Reflect.deleteProperty(person, 'nameAsFiled');
    for (const seat of person.seats) {
      Reflect.deleteProperty(seat, 'termEndedOn');
      Reflect.deleteProperty(seat, 'timezone');
      Reflect.deleteProperty(seat, 'nameProof');
      Reflect.deleteProperty(seat, 'fieldMeta');
    }
    expect(read()).toBe(before);
    expect(screen.queryByTestId('person.name-as-filed')).toBeNull();
    expect(before).not.toContain('Term ended');
  });

  it('an answer without the whole photo and the end of a government draws the page without them', () => {
    setViewport(...COMPACT);
    const vm = fixtures.personOfficeholder;
    if (vm.status !== 'ready') throw new Error('the fixture is ready');
    const read = (): string => {
      const words = document.body.textContent;
      openTab('filings');
      return words + document.body.textContent;
    };
    draw(vm);
    const before = read();
    const person = structuredClone(vm.data.person);
    Reflect.deleteProperty(person, 'profilePhoto');
    for (const seat of person.seats) {
      Reflect.deleteProperty(seat, 'governmentEndedOn');
    }
    draw({ ...vm, data: { ...vm.data, person } });
    expect(read()).toBe(before);
    expect(screen.queryByTestId('person.photo')).toBeNull();
  });

  it('a seat whose government ended closes on that day, with its source', () => {
    setViewport(...COMPACT);
    draw(fixtures.personGovernmentEnded);
    // Nobody is in an office that is no more.
    expect(screen.queryByTestId('person.badge')).toBeNull();
    openTab('filings');
    expect(screen.getByTestId('person.seat-county-treasurer-wren').textContent).toContain(
      'Until Jun 30, 2026, when this government ended',
    );
    expect(screen.getByTestId('person.term-source-county-treasurer-wren').textContent).toContain(
      'wrentown.example',
    );
  });

  it('created from public filings', () => {
    setViewport(...COMPACT);
    draw(fixtures.personFromFilings);
    expect(
      within(screen.getByTestId('person.header')).getByText('Created from public filings'),
    ).toBeTruthy();
  });

  it('retired', () => {
    setViewport(...COMPACT);
    draw(fixtures.personRetired);
    expect(screen.getByTestId('person.notice-retired').textContent).toContain(
      'This profile is no longer listed.',
    );
    // The seats are still listed, each with the year it ended.
    openTab('filings');
    expect(screen.getAllByTestId(/^person\.seat-/u).map((row) => nameOf(row))).toEqual([
      'County Treasurer. Until 2026',
      'Deputy Treasurer. Until 2018',
    ]);
  });

  it('nothing known', () => {
    setViewport(...COMPACT);
    draw(fixtures.personAllUnknown);
    openTab('filings');
    expect(nameOf(screen.getByTestId('person.seat-county-treasurer-wren'))).toBe(
      'County Treasurer. Start year not known yet',
    );
    expect(screen.queryByTestId('person.website')).toBeNull();
    // The start is said once, by the seat's row: no tile repeats it.
    expect(screen.queryByTestId('person.facts-since')).toBeNull();

    const data = dataOf(fixtures.personAllUnknown);
    // With no party in any label and no reading of the ballot, no party is drawn or guessed.
    const noParty = { ...data.person.partyLabel, kind: 'unknown' as const, key: null };
    const person = {
      ...data.person,
      partyLabel: noParty,
      seats: data.person.seats.map((each) => ({ ...each, partyLabel: noParty })),
    };
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, person, depth: personDepthOf(person) },
    });
    expect(document.body.textContent).not.toContain('Democratic');
    openTab('filings');
    expect(document.body.textContent).not.toContain('Democratic');
    expect(screen.queryByTestId('person.facts-party')).toBeNull();
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, person: { ...data.person, seats: [] }, seats: [] },
    });
    openTab('filings');
    expect(screen.getByText('Offices held are not known yet.')).toBeTruthy();
    expect(screen.queryAllByTestId(/^person\.seat-/u)).toEqual([]);
  });

  it('rows link to offices', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOfficeholder);
    openTab('filings');
    for (const slug of ['county-treasurer-wren', 'deputy-treasurer-wren']) {
      const row = screen.getByTestId(`person.seat-${slug}`);
      expect(row.getAttribute('role') ?? row.tagName.toLowerCase(), slug).toMatch(/^(link|a)$/u);
      expect(screen.getAllByRole('link'), slug).toContain(row);
      expect(row.getAttribute('href'), slug).toBe(`/office/${slug}`);
    }
  });

  it('the office stands above the posts and its proof with it, and beside them at expanded', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const { posts } = dataOf(fixtures.personPosts);
      draw({
        status: 'ready',
        refreshing: false,
        stale: false,
        data: {
          ...dataOf(fixtures.personNameChecked),
          support: SUPPORT,
          posts,
        },
      });
      const rows = screen.getAllByTestId('person.office-row');
      const sources = screen.getAllByTestId('person.term-source-county-treasurer-wren');
      expect(rows).toHaveLength(1);
      expect(sources).toHaveLength(1);
      const [row] = rows;
      const [source] = sources;
      const tabs = screen.getByTestId('person.tab-posts');
      if (row === undefined || source === undefined) throw new Error('the office is drawn');
      const follows = (first: Element, next: Element): boolean =>
        (first.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      expect(row.closest('[data-testid="person.aside"]') !== null).toBe(viewport === EXPANDED);
      expect(follows(row, source)).toBe(true);
      if (viewport !== EXPANDED) {
        expect(follows(tabs, row)).toBe(true);
      }
      if (viewport === COMPACT) {
        const [cell] = gridAt(PHONE_GRID).querySelectorAll('[data-cell]');
        if (cell === undefined) throw new Error('the grid has posts');
        expect(follows(source, cell)).toBe(true);
      }
    }
    setViewport(...COMPACT);
  });

  it('the map of the place stands beside every tab on a wide window, and among the filings elsewhere', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.personSeatMap);
      openTab('filings');
      const panel = screen.getByRole('tabpanel');
      const place = screen.getByTestId('person.mini-map');
      expect(screen.getAllByTestId('person.mini-map')).toHaveLength(1);
      expect(panel.contains(place)).toBe(viewport !== EXPANDED);
      const last = screen.getAllByTestId(/^person\.seat-/u).at(-1);
      if (last === undefined) throw new Error('the fixture holds no office');
      expect(last.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
      expect(
        screen.getByTestId('person.header').contains(screen.getByTestId('person.unclaimed-note')),
      ).toBe(true);
      // The filings name the office themselves.
      expect(screen.queryByTestId('person.office-row')).toBeNull();

      openTab('posts');
      const row = screen.getByTestId('person.office-row');
      const map = screen.queryByTestId('person.mini-map');
      expect(map !== null).toBe(viewport === EXPANDED);
      if (map !== null) {
        // The same card as beside the filings: a live map in it does not start again.
        expect(map).toBe(place);
        expect(screen.getByTestId('person.aside').contains(map)).toBe(true);
        expect(row.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
      }
    }
    setViewport(...COMPACT);
  });

  it('with nothing to stand beside it the page is one column, and a claim alone makes none', () => {
    setViewport(...EXPANDED);
    draw(fixtures.personUnclaimed);
    openTab('filings');
    const panel = screen.getByRole('tabpanel');
    const claim = screen.getByTestId('person.claim');
    expect(panel.compareDocumentPosition(claim) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    openTab('posts');
    expect(
      screen
        .getByTestId('person.tab-posts')
        .compareDocumentPosition(screen.getByTestId('person.office-row')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    setViewport(...COMPACT);
  });

  it('the map card says where the office is, opens it, and has its room from the first draw', () => {
    const ready = dataOf(fixtures.personSeatMap).where;
    if (ready?.status !== 'ready') throw new Error('the fixture holds no place');
    for (const [viewport, height] of [
      [COMPACT, size.mapCard],
      [EXPANDED, size.mapCardWide],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      draw(withData(fixtures.personSeatMap, { where: { status: 'loading' } }));
      openTab('filings');
      const waiting = screen.getByTestId('person.mini-map-loading');
      const block = [...waiting.querySelectorAll<HTMLElement>('*')].find(
        (part) => part.style.height !== '',
      );
      // As tall as the card, with the credit's place under it.
      expect(block?.style.height).toBe(`${String(height + size.target)}px`);
      expect(within(waiting).getByText('Map data').closest('[aria-hidden="true"]')).toBeTruthy();
      const onOpen = vi.fn<() => void>();
      draw(
        withData(fixtures.personSeatMap, { where: { ...ready, map: { ...ready.map, onOpen } } }),
      );
      openTab('filings');
      const card = screen.getByTestId('person.mini-map');
      expect(screen.getByTestId('person.mini-map-frame').style.height).toBe(`${String(height)}px`);
      expect(card.textContent).toContain(ready.map.district.name);
      expect(nameOf(card)).toMatch(/ on the map$/u);
      fireEvent.click(card);
      expect(onOpen).toHaveBeenCalledTimes(1);
    }
    setViewport(...COMPACT);
  });

  it('the name as its source prints it stands with the filings, where the page writes it another way', () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personOfficeholder);
    draw(
      withData(fixtures.personOfficeholder, {
        person: { ...base.person, nameAsFiled: 'WYNN, CAROL' },
      }),
    );
    openTab('posts');
    expect(document.body.textContent).not.toContain('WYNN');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Carol Wynn');
    openTab('filings');
    expect(screen.getByTestId('person.name-as-filed').textContent).toBe('Name as filedWYNN, CAROL');
    draw(fixtures.personOfficeholder);
    openTab('filings');
    expect(screen.queryByTestId('person.name-as-filed')).toBeNull();
  });

  it('stale shows the offline line over the page', () => {
    setViewport(...COMPACT);
    draw(fixtures.personStale);
    expect(screen.getByText('No connection. This may be out of date.')).toBeTruthy();
    expect(screen.getByTestId('person.header')).toBeTruthy();
    draw(fixtures.personOfficeholder);
    expect(screen.queryByText('No connection. This may be out of date.')).toBeNull();
  });

  it('not found', () => {
    setViewport(...COMPACT);
    draw(fixtures.personNotFound);
    expect(
      screen.getByRole('heading', { level: 1, name: "We can't find that profile." }),
    ).toBeTruthy();
    const action = screen.getByTestId('person.not-found-action');
    expect(nameOf(action)).toBe('See your offices');
    expect(screen.getAllByRole('link')).toContain(action);
    expect(action.getAttribute('href')).toBe('/');
    // The one button of an empty state is a primary one.
    const brand = document.createElement('span');
    brand.style.color = color.light.brand;
    expect(action.querySelector<HTMLElement>('[style*="min-height"]')?.style.backgroundColor).toBe(
      brand.style.color,
    );
    expect(screen.queryByText('Try again')).toBeNull();
  });

  it('error and offline offer another try', () => {
    setViewport(...COMPACT);
    const onRetry = vi.fn();
    draw({ status: 'error', code: 'internal', onRetry });
    expect(screen.getByRole('heading', { level: 1, name: "This didn't load." })).toBeTruthy();
    fireEvent.click(screen.getByTestId('person.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    draw({ status: 'offline', onRetry });
    expect(screen.getByRole('heading', { level: 1, name: 'No connection.' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('person.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('loading draws no words of a person', () => {
    setViewport(...COMPACT);
    draw(fixtures.personLoading);
    const root = screen.getByTestId('person.loading');
    expect(within(root).queryByRole('heading')).toBeNull();
    expect(screen.queryByTestId('person.header')).toBeNull();
    // One busy indicator is announced; the other blocks are out of a screen reader's way.
    expect(within(root).getAllByRole('progressbar')).toHaveLength(1);
  });

  it('loading keeps the place of the office over the posts where no column stands beside them', () => {
    for (const [viewport, held] of [
      [COMPACT, true],
      [MEDIUM, true],
      [EXPANDED, false],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      cleanup();
      draw(fixtures.personLoading);
      const place = screen.queryByTestId('person.loading-over-posts');
      expect(place !== null, String(viewport[0])).toBe(held);
      if (place === null) continue;
      expect(place.getAttribute('aria-hidden')).toBe('true');
      const grid = screen.getByTestId('person.post-grid');
      expect(place.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    }
  });
});

describe('Funding on the person page', () => {
  // The block's code and words load on demand; loaded first, the page draws it on its first render.
  beforeAll(async () => {
    await loadPersonFunding();
    await loadPersonRecord();
    await loadTrackRecordParts();
  });

  const SECTION_FIXTURES: Readonly<Record<string, PersonViewModel>> = sections;
  const ENTRY_TITLE = 'Funding';

  it('renders every fixture', () => {
    expect(Object.keys(SECTION_FIXTURES)).toEqual([
      'personSectionsOff',
      'personFundingInline',
      'personFundingEntry',
      'personFundingDonate',
      'personFundingNotCovered',
      'personSectionsInline',
      'personSectionsEntry',
      'personRecordOnly',
      'personTrackRecord',
      'personTrackRecordState',
      'personTrackRecordNotKnown',
    ]);
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(SECTION_FIXTURES)) {
        draw(vm);
        const root = screen.getByTestId('person.screen');
        for (const leak of ['{{', 'profile:', 'funding:', 'record:', 'errors:', 'money.']) {
          expect(root.textContent, `${name}: ${leak}`).not.toContain(leak);
        }
        expect(screen.getByTestId('person.header'), name).toBeTruthy();
        for (const control of controls()) {
          expect(nameOf(control), name).not.toBe('');
          expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).not.toBe(
            '',
          );
        }
        // The section the page opens on is drawn, and under the posts neither is.
        const opened = openTabs().join();
        expect(
          screen
            .queryAllByTestId(/^(funding|record)\.section$/u)
            .map((each) => each.dataset.testid),
          name,
        ).toEqual(
          opened === 'Record' || opened === 'Funding' ? [`${opened.toLowerCase()}.section`] : [],
        );
        openTab('posts');
        expect(screen.queryAllByTestId(/^(funding|record)\.section$/u), name).toEqual([]);
        // The tab and the link to the section's own screen never stand together.
        const inline = screen.queryAllByTestId('person.tab-funding');
        const entry = screen.queryAllByTestId('person.funding-entry');
        expect(inline.length + entry.length, name).toBeLessThanOrEqual(1);
        const record = screen.queryAllByTestId('person.tab-record');
        const recordEntry = screen.queryAllByTestId('person.record-entry');
        expect(record.length + recordEntry.length, name).toBeLessThanOrEqual(1);
        // Where one of the two is such a link, so is the other: the page asks for help.
        expect(record.length > 0 && entry.length > 0, name).toBe(false);
        expect(inline.length > 0 && recordEntry.length > 0, name).toBe(false);
        for (const tab of [...inline, ...record]) {
          fireEvent.click(tab);
          const drawn = screen.getByTestId('person.screen').textContent;
          for (const leak of ['{{', 'profile:', 'funding:', 'record:', 'errors:', 'money.']) {
            expect(drawn, `${name}: ${leak}`).not.toContain(leak);
          }
        }
      }
    }
    setViewport(...COMPACT);
  });

  it('Funding is a tab of the page, and the whole section stands in it', () => {
    setViewport(...COMPACT);
    draw(sections.personFundingInline);
    expect(tabWords()).toEqual(['Posts', 'Funding', 'Filings']);
    // With no post and no votes the page opens on it.
    expect(openTabs()).toEqual(['Funding']);
    const section = screen.getByTestId('funding.section');
    const panel = screen.getByRole('tabpanel');
    expect(nameOf(panel)).toBe('Funding');
    expect(panel.contains(section)).toBe(true);
    expect(screen.queryByTestId('person.funding-entry')).toBeNull();
    // The whole section: its rows, the way to the method and the fixed footer.
    expect(screen.getAllByTestId(/^funding\.group-campaign-row-\d+$/u).length).toBeGreaterThan(0);
    expect(screen.getByTestId('funding.method-link')).toBeTruthy();
    expect(screen.getByTestId('funding.footer')).toBeTruthy();
    setViewport(...EXPANDED);
    draw(sections.personFundingInline);
    openTab('funding');
    expect(screen.getByTestId('funding.section')).toBeTruthy();
    setViewport(...COMPACT);
  });

  it('a link to its own screen stands in for the tab where the page asks for help', () => {
    setViewport(...COMPACT);
    draw(sections.personFundingEntry);
    expect(dataOf(sections.personFundingEntry).soliciting).toBe(true);
    expect(tabWords()).toEqual(['Posts', 'Filings']);
    const entry = screen.getByTestId('person.funding-entry');
    // After the tabs and none of them: it opens another screen, by the word that is drawn.
    expect(screen.getByRole('tablist').contains(entry)).toBe(false);
    expect(
      screen.getByRole('tablist').compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(entry.textContent).toBe(ENTRY_TITLE);
    expect(nameOf(entry)).toBe(ENTRY_TITLE);
    expect(screen.getAllByRole('link')).toContain(entry);
    expect(entry.getAttribute('href')).toBe('/c/carol-wynn/funding');
    // No section, and no amount anywhere on the page, whichever tab is open.
    for (const tab of ['posts', 'filings'] as const) {
      openTab(tab);
      expect(screen.queryAllByTestId(/^funding\./u)).toEqual([]);
      expect(screen.getByTestId('person.screen').textContent).not.toMatch(/\$\s?\d/u);
    }
  });

  it('the votes and money stand over the tabs, and never on a page that asks for help', () => {
    setViewport(...COMPACT);
    draw(sections.personTrackRecord);
    const strip = screen.getByTestId('person.track-record');
    expect(strip.getAttribute('aria-label')).toBe('Track record of Carol Wynn');
    expect(strip.textContent).toContain('3,812');
    expect(strip.textContent).toContain('$4,123,456');
    draw(sections.personTrackRecordNotKnown);
    expect(
      screen.getByTestId('person.track-record').textContent.match(/not known yet/gu),
    ).toHaveLength(2);
    const known = dataOf(sections.personTrackRecord).person.trackRecord;
    for (const vm of [sections.personFundingEntry, sections.personSectionsOff]) {
      const data = dataOf(vm);
      draw({
        status: 'ready',
        refreshing: false,
        stale: false,
        data: { ...data, person: { ...data.person, trackRecord: known } },
      });
      expect(screen.queryByTestId('person.track-record')).toBeNull();
    }
  });

  it("the campaign's own links leave the section on the page", () => {
    setViewport(...COMPACT);
    draw(sections.personFundingDonate);
    const data = dataOf(sections.personFundingDonate);
    expect(data.soliciting).toBe(false);
    expect(data.person.donateUrl).not.toBeNull();
    openTab('funding');
    expect(screen.getByTestId('funding.section')).toBeTruthy();
    expect(screen.queryByTestId('person.funding-entry')).toBeNull();
  });

  it('switched off', () => {
    setViewport(...COMPACT);
    draw(sections.personSectionsOff);
    expect(dataOf(sections.personSectionsOff).funding).toBeNull();
    expect(screen.queryByTestId('funding.section')).toBeNull();
    expect(screen.queryByTestId('person.funding-entry')).toBeNull();
    expect(screen.queryAllByTestId(/^funding\./u)).toEqual([]);
    // Nothing is kept for it: no tab and no link.
    expect(tabWords()).toEqual(['Posts', 'Filings']);
    // A page whose Funding is on with no section to draw keeps no room for one either.
    const data = dataOf(sections.personFundingInline);
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, funding: { href: '/c/carol-wynn/funding', section: null } },
    });
    expect(tabWords()).toEqual(['Posts', 'Filings']);
    expect(screen.queryAllByTestId(/^funding\./u)).toEqual([]);
  });

  it('an office that is not covered says so and shows no row', () => {
    setViewport(...COMPACT);
    draw(sections.personFundingNotCovered);
    openTab('funding');
    const section = screen.getByTestId('funding.section');
    expect(within(section).getByText('Funding for this office is not covered yet.')).toBeTruthy();
    expect(within(section).getByTestId('funding.footer')).toBeTruthy();
    expect(screen.queryAllByTestId(/^funding\.group-/u)).toEqual([]);
    expect(section.textContent).not.toMatch(/\$\s?\d/u);
  });

  it('the link is the same for everyone', () => {
    setViewport(...COMPACT);
    draw(sections.personFundingEntry);
    const first = screen.getByTestId('person.funding-entry').outerHTML;
    const data = dataOf(sections.personFundingEntry);
    // Another person, another party, another office, and a page that asks for nothing more.
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: {
        ...data,
        person: { ...data.person, name: 'Morgan Sample', party: 'republican', slug: 'carol-wynn' },
        seats: data.seats.slice(0, 1),
      },
    });
    expect(screen.getByTestId('person.funding-entry').outerHTML).toBe(first);
    // Only the address differs between two people.
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, funding: { href: '/c/morgan-sample/funding', section: null } },
    });
    expect(
      screen
        .getByTestId('person.funding-entry')
        .outerHTML.replaceAll('/c/morgan-sample/funding', '/c/carol-wynn/funding'),
    ).toBe(first);
  });

  it("nothing of the app's own asks the reader to act beside Record or Funding", () => {
    // A claimed person whose page asks for no help keeps Message; anyone else's has the claim. Neither
    // answer says there are votes or money, so both pages open on the filings.
    const { funding, record } = dataOf(sections.personSectionsInline);
    const claimed = withData(fixtures.personClaimed, {
      help: null,
      soliciting: false,
      funding,
      record,
    });
    const unclaimed = withData(fixtures.personUnclaimed, { funding, record });
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(claimed);
      expect(screen.getByTestId('profile.message-button')).toBeTruthy();
      for (const tab of ['record', 'funding'] as const) {
        openTab(tab);
        expect(screen.getByTestId(`${tab}.section`)).toBeTruthy();
        expect(screen.queryByTestId('profile.message-button'), tab).toBeNull();
        expect(screen.queryByTestId('person.help-button'), tab).toBeNull();
        // The campaign's own links are not the app's, and Follow asks nothing for the person.
        expect(screen.getByTestId('person.follow'), tab).toBeTruthy();
        expect(screen.getByTestId('person.donate-open'), tab).toBeTruthy();
      }
      openTab('filings');
      expect(screen.getByTestId('profile.message-button')).toBeTruthy();

      draw(unclaimed);
      expect(screen.getByTestId('person.claim')).toBeTruthy();
      for (const tab of ['record', 'funding'] as const) {
        openTab(tab);
        expect(screen.queryByTestId('person.claim'), tab).toBeNull();
      }
      openTab('posts');
      gridAt(viewport[0]);
      expect(screen.getByTestId('person.claim')).toBeTruthy();
    }
    setViewport(...COMPACT);
  });
});

describe('The Record on the person page', () => {
  // Funding's code and words load on demand; loaded first, the page draws both blocks at once.
  beforeAll(async () => {
    await loadPersonFunding();
    await loadPersonRecord();
  });

  const ENTRY_TITLE = 'Record';

  /** True when `after` stands later on the page than `before`. */
  function follows(before: Element, after: Element): boolean {
    return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }

  it('the Record is a tab before Funding, and the whole section stands in it', () => {
    setViewport(...COMPACT);
    draw(sections.personSectionsInline);
    expect(tabWords()).toEqual(['Posts', 'Record', 'Funding', 'Filings']);
    expect(screen.queryByTestId('person.record-entry')).toBeNull();
    expect(screen.queryByTestId('person.funding-entry')).toBeNull();
    openTab('record');
    const panel = screen.getByRole('tabpanel');
    expect(nameOf(panel)).toBe('Record');
    expect(panel.contains(screen.getByTestId('record.section'))).toBe(true);
    // One section at a time, each with its evidence, its method and its footers.
    expect(screen.queryByTestId('funding.section')).toBeNull();
    expect(screen.getByTestId('record.method-link')).toBeTruthy();
    expect(screen.getByTestId('record.topic-0-family-0')).toBeTruthy();
    expect(screen.getByTestId('record.topic-0-votes')).toBeTruthy();
    expect(screen.getByTestId('record.footers')).toBeTruthy();
    openTab('funding');
    expect(screen.queryByTestId('record.section')).toBeNull();
    expect(screen.getAllByTestId(/^funding\.group-campaign-row-\d+$/u).length).toBeGreaterThan(0);
  });

  it('two links stand in for the tabs where the page asks for help', () => {
    setViewport(...COMPACT);
    draw(sections.personSectionsEntry);
    expect(dataOf(sections.personSectionsEntry).soliciting).toBe(true);
    const record = screen.getByTestId('person.record-entry');
    const funding = screen.getByTestId('person.funding-entry');
    expect(tabWords()).toEqual(['Posts', 'Filings']);
    expect(follows(screen.getByRole('tablist'), record)).toBe(true);
    expect(follows(record, funding)).toBe(true);
    // The Record's link, with its fixed words, leads to the Record's own screen.
    expect(record.textContent).toBe(ENTRY_TITLE);
    expect(nameOf(record)).toBe(ENTRY_TITLE);
    expect(screen.getAllByRole('link')).toContain(record);
    expect(record.getAttribute('href')).toBe('/c/carol-wynn/record');
    expect(within(funding).getByText('Funding')).toBeTruthy();
    expect(funding.getAttribute('href')).toBe('/c/carol-wynn/funding');
    // Neither section, no count of votes and no amount anywhere on the page.
    expect(screen.queryByTestId('record.section')).toBeNull();
    expect(screen.queryByTestId('funding.section')).toBeNull();
    expect(screen.queryAllByTestId(/^record\./u)).toEqual([]);
    expect(screen.queryAllByTestId(/^funding\./u)).toEqual([]);
    const page = screen.getByTestId('person.screen').textContent;
    expect(page).not.toMatch(/\$\s?\d/u);
    expect(page).not.toMatch(/\d+ (of \d+ )?(votes?|measures)/u);
  });

  it('the Record alone where Funding is off', () => {
    setViewport(...COMPACT);
    draw(sections.personRecordOnly);
    expect(dataOf(sections.personRecordOnly).funding).toBeNull();
    expect(tabWords()).toEqual(['Posts', 'Record', 'Filings']);
    openTab('record');
    expect(screen.getByTestId('record.section')).toBeTruthy();
    expect(screen.queryByTestId('funding.section')).toBeNull();
    expect(screen.queryByTestId('person.funding-entry')).toBeNull();
    expect(screen.queryAllByTestId(/^funding\./u)).toEqual([]);
  });

  it('switched off', () => {
    setViewport(...COMPACT);
    draw(sections.personSectionsOff);
    expect(dataOf(sections.personSectionsOff).record).toBeNull();
    expect(screen.queryByTestId('record.section')).toBeNull();
    expect(screen.queryByTestId('person.record-entry')).toBeNull();
    expect(screen.queryAllByTestId(/^record\./u)).toEqual([]);
    expect(tabWords()).toEqual(['Posts', 'Filings']);
    // A page whose Record is on with no section to draw keeps no room for one either.
    const data = dataOf(sections.personRecordOnly);
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, record: { href: '/c/carol-wynn/record', section: null } },
    });
    expect(tabWords()).toEqual(['Posts', 'Filings']);
    expect(screen.queryAllByTestId(/^record\./u)).toEqual([]);
    expect(screen.queryByTestId('person.record-entry')).toBeNull();
  });

  it('the record block carries no data-nosnippet on the web', () => {
    setViewport(...COMPACT);
    // The Record is part of what a search engine may quote of the page (D-949): no part of the
    // page marks it, or anything round it, as text to leave out.
    for (const vm of [sections.personSectionsInline, sections.personRecordOnly]) {
      draw(vm);
      openTab('record');
      const page = screen.getByTestId('person.screen');
      expect(page.querySelectorAll('[data-nosnippet]')).toHaveLength(0);
      expect(screen.getByTestId('record.section').closest('[data-nosnippet]')).toBeNull();
    }
    draw(sections.personSectionsEntry);
    openTab('filings');
    expect(screen.getByTestId('person.record-entry').closest('[data-nosnippet]')).toBeNull();
  });

  it('the link is the same for everyone', () => {
    setViewport(...COMPACT);
    draw(sections.personSectionsEntry);
    const first = screen.getByTestId('person.record-entry').outerHTML;
    const data = dataOf(sections.personSectionsEntry);
    // Another person, another party, another office: the link reads the same.
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: {
        ...data,
        person: {
          ...data.person,
          name: 'Morgan Sample',
          party: 'republican',
          record: { coverage: 'covered', countedVotes: 2, topicsWithCounts: 0 },
        },
        seats: data.seats.slice(0, 1),
      },
    });
    expect(screen.getByTestId('person.record-entry').outerHTML).toBe(first);
    // Only the address differs between two people.
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, record: { href: '/c/morgan-sample/record', section: null } },
    });
    expect(
      screen
        .getByTestId('person.record-entry')
        .outerHTML.replaceAll('/c/morgan-sample/record', '/c/carol-wynn/record'),
    ).toBe(first);
  });
});

/** A ready state with some of its data replaced. */
function withData(
  vm: PersonViewModel,
  over: Partial<PersonReadyData>,
): Extract<PersonViewModel, { status: 'ready' }> {
  return { status: 'ready', data: { ...dataOf(vm), ...over }, refreshing: false, stale: false };
}

/** The claim control of a fixture that draws one. */
function claimOf(vm: PersonViewModel): PersonClaim {
  const { claim } = dataOf(vm);
  if (claim === null) {
    throw new Error('the fixture has a claim control');
  }
  return claim;
}

/** The ids of what can be pressed inside an element, in the order drawn. */
function pressableIds(root: Element): (string | null)[] {
  return [...root.querySelectorAll('[role="button"][data-testid], [role="link"][data-testid]')].map(
    (each) => each.getAttribute('data-testid'),
  );
}

/** The words that describe a field: its helper line or its error line. */
function describedBy(field: Element): string {
  return (field.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter((id) => id !== '')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
}

function type(testID: string, value: string): void {
  fireEvent.change(screen.getByTestId(testID), { target: { value } });
}

const NONE_OF_THE_TOOLS = [
  'person.claim',
  'person.help-button',
  'person.donate-open',
  'person.donate',
  'person.volunteer-open',
  'person.volunteer',
] as const;

const MISMATCH = "Use an email address at your campaign website's domain.";
const LINK_INVALID = 'Use a full link that starts with https:// and names a website.';

/**
 * The page with a claim dialog that opens and closes as the view-model's does: the fixture's
 * state, with the dialog's stage held here.
 */
function ClaimPage({
  vm,
  onClaim,
}: {
  vm: PersonViewModel;
  onClaim: PersonClaim['onClaim'];
}): JSX.Element {
  const claim = claimOf(vm);
  const [dialog, setDialog] = useState(claim.dialog);
  return (
    <PersonScreenView
      vm={withData(vm, {
        claim: {
          ...claim,
          dialog,
          onOpen: () => {
            setDialog('form');
          },
          onClose: () => {
            setDialog('closed');
          },
          onClaim,
        },
      })}
    />
  );
}

describe('The candidate profile', () => {
  it('unclaimed: a public record with Follow, and the claim as one quiet button', () => {
    setViewport(...COMPACT);
    draw(fixtures.personUnclaimed);
    const header = screen.getByTestId('person.header');
    const note = screen.getByTestId('person.unclaimed-note');
    expect(note.textContent).toBe('Created from public filings');
    expect(header.contains(note)).toBe(true);
    // A plain line under the name: no notice and no tag says it.
    expect(note.closest('[role="status"], [role="alert"]')).toBeNull();
    expect(nameOf(screen.getByTestId('person.follow'))).toBe('Follow Carol Wynn');
    expect(screen.getByTestId('person.claim').textContent).toBe('Claim this profile');
    // The claim is no button of the header: it stands after the page, with the person's office.
    expect(pressableIds(header)).toEqual(['person.office', 'person.follow']);
    expect(screen.getByTestId('person.aside').contains(screen.getByTestId('person.claim'))).toBe(
      true,
    );
    // No handle, no bio and no followers: this is nobody's account.
    expect(header.textContent).not.toMatch(/followers?|@/u);
    for (const id of ['person.donate-open', 'person.volunteer-open', 'person.help-button']) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    // The status of the filing stands beside the name; the page says nothing of being verified.
    expect(screen.getByTestId('person.badge').textContent).toBe('Filed');
    expect(document.body.textContent).not.toMatch(/verified/iu);
    // The dialog waits for the press.
    expect(screen.queryByTestId('person.claim-dialog')).toBeNull();
  });

  it('unclaimed: the note is drawn once while the grid of posts is laid out', () => {
    setViewport(...COMPACT);
    const note = 'person.unclaimed-note';
    // A browser tells the grid and the box round it their sizes one after the other, in either
    // order, and the page may be drawn between the two.
    const order = [
      ['the grid', 'the box'],
      ['the box', 'the grid'],
    ] as const;
    for (const posts of [
      dataOf(fixtures.personNoPosts).posts,
      dataOf(fixtures.personPosts).posts,
    ]) {
      for (const told of order) {
        draw(withData(fixtures.personUnclaimed, { posts }));
        openTab('posts');
        // Before either is laid out the page stands over the grid.
        expect(screen.getAllByTestId(note)).toHaveLength(1);
        const grid = screen.getAllByTestId(POST_GRID).find(readsLayout);
        const box = grid?.parentElement;
        if (grid === undefined || box === null || box === undefined || !readsLayout(box)) {
          throw new Error('the grid and the box round it read their layouts');
        }
        for (const each of told) {
          act(() => {
            tell(each === 'the grid' ? grid : box, PHONE_GRID);
          });
          expect(screen.queryAllByTestId(note).length, told.join(', then ')).toBeLessThanOrEqual(1);
        }
        // Once both are laid out the grid carries the page, header and note, as its first item.
        const list = screen.getByTestId(`${POST_GRID}-list`);
        expect(screen.getAllByTestId(note)).toHaveLength(1);
        expect(list.contains(screen.getByTestId(note))).toBe(true);
        expect(screen.getAllByTestId('person.header')).toHaveLength(1);
      }
    }
  });

  it('claimed: the tools with their domains', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimed);
    const header = screen.getByTestId('person.header');
    expect(screen.getByTestId('person.badge').textContent).toBe('Qualified');
    expect(screen.getByTestId('person.help-button').textContent).toBe("I'll help");
    // Donate and Volunteer say where they lead before anything leaves the app.
    for (const kind of ['donate', 'volunteer'] as const) {
      expect(screen.getByTestId(`person.${kind}-open`).textContent).toBe(
        kind === 'donate' ? 'Donate' : 'Volunteer',
      );
      expect(screen.queryByTestId(`person.${kind}`)).toBeNull();
      openLeave(kind);
      expect(screen.getByTestId(`person.${kind}-domain`).textContent).toBe('example.test');
      fireEvent.click(screen.getByTestId(`person.${kind}-leave-cancel`));
    }
    expect(screen.getByTestId('profile.message-button').getAttribute('href')).toBe(
      dataOf(fixtures.personClaimed).messageHref,
    );
    const website = screen.getByTestId('person.website');
    expect(website.textContent).toBe('example.test');
    expect(website.getAttribute('href')).toBe('https://example.test/okafor');
    // The office and the website, then the solid buttons, then the quiet ones.
    expect(pressableIds(header)).toEqual([
      'person.office',
      'person.website',
      'person.follow',
      'person.help-button',
      'profile.message-button',
      'person.donate-open',
      'person.volunteer-open',
    ]);
    expect(screen.queryByTestId('person.claim')).toBeNull();
    expect(screen.queryByTestId('person.unclaimed-note')).toBeNull();
    expect(screen.queryByText('Created from public filings')).toBeNull();
    // The owner's handle, bio and follower count stand in the header.
    expect(within(header).getByText('@test_dana · 31 followers')).toBeTruthy();
    expect(within(header).getByText('Fixture bio for a claimed candidate.')).toBeTruthy();
  });

  it("Donate and Volunteer are plain links to the campaign's own pages", () => {
    setViewport(...COMPACT);
    const donate = vi.fn<() => void>();
    const volunteer = vi.fn<() => void>();
    const website = vi.fn<() => void>();
    const onToggle = vi.fn<() => void>();
    const base = dataOf(fixtures.personClaimed);
    draw(
      withData(fixtures.personClaimed, {
        links: { website, donate, volunteer },
        help: base.help === null ? null : { ...base.help, onToggle },
      }),
    );
    // A press asks first: it opens nothing outside the app.
    openLeave('donate');
    const leave = screen.getByTestId('person.donate-leave');
    expect(leave.textContent).toContain("This opens the campaign's own page");
    expect(within(leave).getByTestId('person.donate-domain').textContent).toBe('example.test');
    // Each is an anchor to the page as the campaign sent it, opened outside the app in a new tab.
    const donateLink = screen.getByTestId('person.donate');
    openLeave('volunteer');
    const volunteerLink = screen.getByTestId('person.volunteer');
    expect(donateLink.tagName).toBe('A');
    expect(donateLink.getAttribute('role')).toBe('link');
    expect(donateLink.getAttribute('href')).toBe(base.person.donateUrl);
    expect(donateLink.getAttribute('href')).toBe('https://example.test/okafor/donate');
    expect(volunteerLink.getAttribute('href')).toBe('https://example.test/okafor/volunteer');
    for (const link of [donateLink, volunteerLink]) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
    }
    expect(nameOf(donateLink)).toBe('Open, opens in your browser');
    expect(nameOf(volunteerLink)).toBe('Open, opens in your browser');
    // The link is the whole of it: a press sends nothing through the app.
    fireEvent.click(donateLink);
    fireEvent.click(volunteerLink);
    expect(donate).not.toHaveBeenCalled();
    expect(volunteer).not.toHaveBeenCalled();
    expect(website).not.toHaveBeenCalled();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('Donate and Volunteer are drawn only where the view-model offers them', () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personClaimed);
    draw(withData(fixtures.personClaimed, { links: { ...base.links, donate: null } }));
    expect(screen.queryByTestId('person.donate-open')).toBeNull();
    expect(screen.queryByTestId('person.donate')).toBeNull();
    expect(screen.getByTestId('person.volunteer-open')).toBeTruthy();
  });

  it('no Donate or Volunteer for an address that is no link', () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personClaimed);
    draw(
      withData(fixtures.personClaimed, {
        person: { ...base.person, donateUrl: 'http://example.test/give' },
      }),
    );
    expect(screen.queryByTestId('person.donate-open')).toBeNull();
    expect(screen.queryByTestId('person.donate')).toBeNull();
    expect(screen.getByTestId('person.volunteer-open')).toBeTruthy();
  });

  it("I'll help calls the view-model and waits while the offer is sent", () => {
    setViewport(...COMPACT);
    const onToggle = vi.fn<() => void>();
    draw(
      withData(fixtures.personClaimed, {
        help: { offered: false, sending: false, errorCode: null, onToggle },
      }),
    );
    fireEvent.click(screen.getByTestId('person.help-button'));
    expect(onToggle).toHaveBeenCalledTimes(1);
    draw(
      withData(fixtures.personClaimed, {
        help: { offered: false, sending: true, errorCode: null, onToggle },
      }),
    );
    const busy = screen.getByTestId('person.help-button');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(busy);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('offered: the done state', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimedOffered);
    const help = screen.getByTestId('person.help-button');
    expect(help.textContent).toBe('You offered to help');
    // The check stands before the words, where the hand stood.
    const check = help.querySelector('svg')?.innerHTML;
    expect(check).toBeTruthy();
    expect(screen.getByTestId('person.follow').textContent).toBe('Following');
    draw(fixtures.personClaimed);
    const hand = screen.getByTestId('person.help-button').querySelector('svg')?.innerHTML;
    expect(hand).toBeTruthy();
    expect(hand).not.toBe(check);
  });

  it('tools off: no candidate tools', () => {
    setViewport(...COMPACT);
    draw(fixtures.personToolsOff);
    expect(screen.getByTestId('person.follow')).toBeTruthy();
    expect(screen.getByTestId('profile.message-button')).toBeTruthy();
    for (const id of NONE_OF_THE_TOOLS) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
  });

  it('owner: edit controls only', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOwn);
    const edit = screen.getByTestId('person.edit-profile');
    expect(edit.textContent).toBe('Edit profile');
    expect(edit.getAttribute('href')).toBe('/settings/profile');
    expect(screen.getByTestId('person.edit-links').textContent).toBe('Edit links');
    expect(screen.getByTestId('person.change-photo').textContent).toBe('Change photo');
    expect(pressableIds(screen.getByTestId('person.header'))).toEqual([
      'person.office',
      'person.website',
      'person.edit-profile',
      'person.edit-links',
      'person.change-photo',
    ]);
    for (const id of [
      'person.follow',
      'person.help-button',
      'person.donate-open',
      'person.volunteer-open',
      'person.claim',
      'profile.message-button',
    ]) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    // Where the state's tools are off the owner keeps the way into their profile alone.
    const base = dataOf(fixtures.personOwn);
    draw(
      withData(fixtures.personOwn, {
        person: { ...base.person, tools: { claims: false, links: false, help: false } },
      }),
    );
    expect(screen.getByTestId('person.edit-profile')).toBeTruthy();
    expect(screen.queryByTestId('person.edit-links')).toBeNull();
    expect(screen.queryByTestId('person.change-photo')).toBeNull();
  });

  it('owner: pending photo line', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOwnPhotoPending);
    expect(
      within(screen.getByTestId('person.header')).getByText('Your new photo is being checked.'),
    ).toBeTruthy();
    draw(fixtures.personOwn);
    expect(screen.queryByText('Your new photo is being checked.')).toBeNull();
  });

  it('owner: uploading progress', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOwnPhotoUploading);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-label')).toBe('Uploading your photo');
    expect(bar.getAttribute('aria-valuemax')).toBe('1000000');
    expect(bar.getAttribute('aria-valuenow')).toBe('420000');
    expect(screen.getByTestId('person.photo-progress').textContent).toBe('Uploading your photo');
    expect(screen.getByTestId('person.change-photo').getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByTestId('person.photo-notice')).toBeNull();
    draw(fixtures.personOwn);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('owner: failed notice with Try again', () => {
    setViewport(...COMPACT);
    const onChoosePhoto = vi.fn<() => void>();
    const { owner } = dataOf(fixtures.personOwnPhotoFailed);
    if (owner === null) {
      throw new Error('the fixture is the owner view');
    }
    draw(withData(fixtures.personOwnPhotoFailed, { owner: { ...owner, onChoosePhoto } }));
    const notice = screen.getByTestId('person.photo-notice');
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain("The upload didn't finish.");
    const again = screen.getByTestId('person.photo-retry');
    expect(again.textContent).toBe('Try again');
    fireEvent.click(again);
    expect(onChoosePhoto).toHaveBeenCalledTimes(1);
    // Photo access is turned on in the phone's settings: another try would fail the same way.
    draw(
      withData(fixtures.personOwnPhotoFailed, {
        owner: { ...owner, photoUpload: { status: 'failed', failure: 'photos_blocked' } },
      }),
    );
    expect(screen.getByTestId('person.photo-notice').textContent).toContain(
      'Photo access is off for this app.',
    );
    expect(screen.queryByTestId('person.photo-retry')).toBeNull();
  });

  it('claim: the dialog confirms before sending', async () => {
    setViewport(...COMPACT);
    const onClaim = vi.fn<PersonClaim['onClaim']>();
    cleanup();
    renderWithProviders(<ClaimPage vm={fixtures.personUnclaimed} onClaim={onClaim} />);
    expect(screen.queryByTestId('person.claim-dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('person.claim'));
    const dialog = screen.getByTestId('person.claim-dialog');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Is this you?' })).toBeTruthy();
    expect(dialog.textContent).toContain(
      "To confirm it's you, give your campaign's official website and an email address at that website's domain.",
    );
    const website = screen.getByTestId('person.claim-website');
    const email = screen.getByTestId('person.claim-email');
    expect(nameOf(website)).toBe('Campaign website');
    expect(nameOf(email)).toBe('Email address at that website');
    expect(describedBy(email)).toContain("The part after @ must be the website's domain.");
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((each) => each.textContent),
    ).toEqual(['Cancel', 'This is me']);
    // Cancel sends nothing.
    type('person.claim-email', 'someone@elsewhere.example.test');
    fireEvent.click(screen.getByTestId('person.claim-cancel'));
    expect(onClaim).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByTestId('person.claim-dialog')).toBeNull();
    });
    // What was typed is gone when the dialog opens again.
    fireEvent.click(screen.getByTestId('person.claim'));
    expect(screen.getByTestId('person.claim-email')).toHaveProperty('value', '');
    type('person.claim-website', 'https://campaign.example.test');
    type('person.claim-email', 'press@campaign.example.test');
    fireEvent.click(screen.getByTestId('person.claim-confirm'));
    expect(onClaim).toHaveBeenCalledTimes(1);
    expect(onClaim).toHaveBeenCalledWith({
      website: 'https://campaign.example.test',
      senderEmail: 'press@campaign.example.test',
    });
  });

  it("claim: Activity's request opens the dialog", () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimForm);
    expect(screen.getByTestId('person.claim-dialog')).toBeTruthy();
    expect(screen.getByTestId('person.claim-website')).toHaveProperty(
      'value',
      'https://fixture-campaign.example.test',
    );
    expect(screen.getByTestId('person.claim-email')).toHaveProperty('value', '');
    expect(screen.queryByTestId('person.claim-error')).toBeNull();
  });

  it('claim: a field error stays on its field', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimMismatch);
    expect(describedBy(screen.getByTestId('person.claim-email'))).toContain(MISMATCH);
    expect(describedBy(screen.getByTestId('person.claim-website'))).not.toContain(MISMATCH);
    // Said once, on the field: the dialog draws no notice for it.
    expect(screen.queryByTestId('person.claim-error')).toBeNull();
    expect(screen.getAllByText(MISMATCH)).toHaveLength(1);
    draw(
      withData(fixtures.personClaimMismatch, {
        claim: {
          ...claimOf(fixtures.personClaimMismatch),
          errorCode: 'link_invalid',
          fieldError: 'website',
        },
      }),
    );
    expect(describedBy(screen.getByTestId('person.claim-website'))).toContain(LINK_INVALID);
    expect(describedBy(screen.getByTestId('person.claim-email'))).not.toContain(LINK_INVALID);
  });

  it('claim: the sent stage gives the code and the address', async () => {
    setViewport(...COMPACT);
    cleanup();
    renderWithProviders(
      <ClaimPage vm={fixtures.personClaimSent} onClaim={vi.fn<PersonClaim['onClaim']>()} />,
    );
    const dialog = screen.getByTestId('person.claim-dialog');
    expect(within(dialog).getByRole('heading', { name: 'Send us one email' })).toBeTruthy();
    expect(dialog.textContent).toContain(
      'Send an email from press@fixture-campaign.example.test to claims@example.test with this code in the subject.',
    );
    expect(screen.getByTestId('person.claim-code').textContent).toBe('Code: K7QM-2XRP');
    // The form is gone: one action is left.
    expect(screen.queryByTestId('person.claim-website')).toBeNull();
    expect(screen.queryByTestId('person.claim-confirm')).toBeNull();
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((each) => each.textContent),
    ).toEqual(['Done']);
    fireEvent.click(screen.getByTestId('person.claim-done'));
    await waitFor(() => {
      expect(screen.queryByTestId('person.claim-dialog')).toBeNull();
    });
    // The page behind says the same, for a later visit.
    expect(screen.getByTestId('person.claim-notice').textContent).toContain('K7QM-2XRP');
  });

  it('claim: sending and error states hold the dialog open', () => {
    setViewport(...COMPACT);
    const onClaim = vi.fn<PersonClaim['onClaim']>();
    const onClose = vi.fn<() => void>();
    draw(
      withData(fixtures.personClaimSending, {
        claim: { ...claimOf(fixtures.personClaimSending), onClaim, onClose },
      }),
    );
    const confirm = screen.getByTestId('person.claim-confirm');
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    expect(confirm.textContent).toBe('This is me');
    expect(document.body.textContent).not.toMatch(/Sending/iu);
    fireEvent.click(confirm);
    expect(onClaim).not.toHaveBeenCalled();
    // Nothing closes it until the answer arrives: no scrim to press, and Cancel waits.
    expect(screen.queryByTestId('person.claim-dialog-scrim')).toBeNull();
    fireEvent.click(screen.getByTestId('person.claim-cancel'));
    expect(onClose).not.toHaveBeenCalled();

    draw(fixtures.personClaimError);
    expect(screen.getByTestId('person.claim-dialog')).toBeTruthy();
    const refusal = screen.getByTestId('person.claim-error');
    expect(refusal.getAttribute('role')).toBe('alert');
    expect(refusal.textContent).toContain('New accounts can do this after their first 24 hours.');
    expect(screen.getByTestId('person.claim-dialog-scrim')).toBeTruthy();
  });

  it('claim: pending and rejected notices without the button', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimPending);
    const pending = screen.getByTestId('person.claim-notice');
    expect(pending.getAttribute('role')).toBe('status');
    expect(pending.textContent).toContain(
      "Your claim is being reviewed. If you haven't yet, send an email from press@fixture-campaign.example.test to claims@example.test with the code K7QM-2XRP in the subject.",
    );
    expect(screen.queryByTestId('person.claim')).toBeNull();
    expect(screen.queryByTestId('person.claim-dialog')).toBeNull();
    // With nothing to repeat, the notice says only that the claim is being looked at.
    draw(
      withData(fixtures.personClaimPending, {
        claim: { ...claimOf(fixtures.personClaimPending), pending: null },
      }),
    );
    expect(screen.getByTestId('person.claim-notice').textContent).toBe(
      'Your claim is being reviewed.',
    );

    draw(fixtures.personClaimRejected);
    expect(screen.getByTestId('person.claim-notice').textContent).toBe(
      'Your claim was not approved.',
    );
    expect(screen.queryByTestId('person.claim')).toBeNull();
    draw(
      withData(fixtures.personClaimRejected, {
        claim: { ...claimOf(fixtures.personClaimRejected), status: 'revoked' },
      }),
    );
    expect(screen.getByTestId('person.claim-notice').textContent).toBe(
      'Your claim was not approved.',
    );
    // A profile with no claim of the viewer's says nothing.
    draw(fixtures.personUnclaimed);
    expect(screen.queryByTestId('person.claim-notice')).toBeNull();
  });

  it('committee only: no filed wording', () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personCommitteeOnly);
    draw(
      withData(fixtures.personCommitteeOnly, { seats: [], person: { ...base.person, seats: [] } }),
    );
    expect(screen.getByTestId('person.badge').textContent).toBe('Committee registered');
    expect(screen.getByTestId('person.header').textContent).not.toContain('Running for');
    // Whoever holds an office is in office: the committee is a step of the timeline.
    draw(fixtures.personCommitteeOnly);
    expect(screen.getByTestId('person.badge').textContent).toBe('In office');
    expect(document.body.textContent).not.toMatch(/Filed/u);
    openTab('filings');
    const timeline = screen.getByTestId('person.timeline');
    expect(within(timeline).getByText('Registered a campaign committee')).toBeTruthy();
    expect(within(timeline).getByText('Monday, February 15, 2027')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Filed/u);
  });

  it('the timeline draws each candidacy with the steps the list states', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimed);
    openTab('filings');
    const timeline = screen.getByTestId('person.timeline');
    expect(
      within(timeline).getByRole('heading', { level: 2, name: 'Filing timeline' }),
    ).toBeTruthy();
    // Newest election first, each office a way to its page.
    const offices = within(timeline).getAllByTestId('person.candidacy-office');
    expect(offices.map((each) => each.textContent)).toEqual(['Mayor', 'County Commissioner']);
    expect(offices.map((each) => each.getAttribute('href'))).toEqual([
      '/office/mayor-alder',
      '/office/county-commissioner-wren',
    ]);
    expect(within(timeline).getByText('Election on Tuesday, November 2, 2027')).toBeTruthy();
    expect(within(timeline).getByText('Election on Tuesday, November 8, 2022')).toBeTruthy();
    // Oldest step first, no step the list does not state, and no day where it states none.
    expect(
      within(timeline)
        .getAllByRole('listitem')
        .map((step) => step.textContent),
    ).toEqual([
      'FiledWednesday, March 10, 2027',
      'Qualified',
      'FiledMonday, March 14, 2022',
      'LostTuesday, November 8, 2022',
    ]);
    // The list itself, by its site, where the candidacy has one.
    const sources = within(timeline).getAllByTestId('person.timeline-source');
    expect(sources).toHaveLength(1);
    expect(sources[0]?.textContent).toBe('Source: example.test');
    expect(sources[0]?.getAttribute('href')).toBe('https://example.test/filings/okafor-2027');
    expect(sources[0]?.getAttribute('target')).toBe('_blank');
    // The whole row answers a press.
    expect(sources[0]?.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight).toBe(
      '44px',
    );
    // The race whose result the office lists leads there; the other says no more than its day.
    const results = within(timeline).getAllByTestId('person.candidacy-results');
    expect(results.map((each) => each.getAttribute('href'))).toEqual([
      '/office/county-commissioner-wren?section=results',
    ]);
    expect(results.map(nameOf)).toEqual([
      'See the results for County Commissioner, Tuesday, November 8, 2022',
    ]);
    expect(results[0]?.textContent).toBe('See the results');
    // It stands between what the page says under the header and the offices held.
    expect(
      timeline.compareDocumentPosition(screen.getByRole('heading', { name: 'Offices held' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it('the day of a filing stands under the election where no step shows it', () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personClaimed);
    const candidacies = base.person.candidacies.map((candidacy) => ({
      ...candidacy,
      status: 'on_ballot' as const,
      statusHistory: [
        { status: 'on_ballot' as const, on: '2027-05-04', dayKnown: false, sourceUrl: null },
      ],
      filedOn: '2027-05-04',
    }));
    draw(
      withData(fixtures.personClaimed, {
        person: { ...base.person, candidacies: candidacies.slice(0, 1) },
      }),
    );
    openTab('filings');
    const timeline = screen.getByTestId('person.timeline');
    expect(within(timeline).getAllByText('Filed May 4, 2027')).toHaveLength(1);
    expect(within(timeline).getByRole('listitem').textContent).toBe('On the ballot');
  });

  it('retired: the notice and no actions', () => {
    setViewport(...COMPACT);
    draw(fixtures.personRetired);
    expect(screen.getByTestId('person.notice-retired').getAttribute('role')).toBe('alert');
    expect(screen.getByTestId('person.notice-retired').textContent).toContain(
      'This profile is no longer listed.',
    );
    expect(screen.getByTestId('person.header').querySelectorAll('[role="button"]')).toHaveLength(0);
    // Whatever else the view-model holds: a retired profile offers nothing and says nothing more.
    const base = dataOf(fixtures.personHelpError);
    draw(
      withData(fixtures.personHelpError, {
        person: { ...base.person, retiredAt: '2027-01-02T00:00:00.000Z' },
        claim: { ...claimOf(fixtures.personClaimPending) },
      }),
    );
    expect(screen.getByTestId('person.notice-retired')).toBeTruthy();
    expect(screen.getByTestId('person.header').querySelectorAll('[role="button"]')).toHaveLength(0);
    expect(screen.queryByTestId('person.help-notice')).toBeNull();
    expect(screen.queryByTestId('person.claim-notice')).toBeNull();
    expect(screen.queryByTestId('profile.message-button')).toBeNull();
  });

  it('links: the sheet refuses http and sends normalized links', () => {
    setViewport(...COMPACT);
    const onSaveLinks = vi.fn<NonNullable<PersonReadyData['owner']>['onSaveLinks']>();
    const { owner } = dataOf(fixtures.personOwn);
    if (owner === null) {
      throw new Error('the fixture is the owner view');
    }
    draw(withData(fixtures.personOwn, { owner: { ...owner, onSaveLinks } }));
    expect(screen.queryByTestId('person.links-sheet')).toBeNull();
    fireEvent.click(screen.getByTestId('person.edit-links'));
    const sheet = screen.getByTestId('person.links-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Edit links' })).toBeTruthy();
    // The fields hold the live links.
    expect(screen.getByTestId('person.links-website')).toHaveProperty(
      'value',
      'https://example.test/okafor',
    );
    expect(screen.getByTestId('person.links-donate')).toHaveProperty(
      'value',
      'https://example.test/okafor/donate',
    );
    expect(screen.getByTestId('person.links-volunteer')).toHaveProperty(
      'value',
      'https://example.test/okafor/volunteer',
    );
    expect(
      ['person.links-website', 'person.links-donate', 'person.links-volunteer'].map((id) =>
        nameOf(screen.getByTestId(id)),
      ),
    ).toEqual(['Website', 'Donate page', 'Volunteer page']);
    expect(sheet.textContent).toContain('Changes to Donate and Volunteer go live after a review.');
    // With nothing changed there is nothing to save, and the button says so.
    const save = screen.getByTestId('person.links-save');
    expect(save.textContent).toBe('No changes');
    expect(save.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(save);
    expect(onSaveLinks).not.toHaveBeenCalled();

    type('person.links-donate', 'http://example.test');
    expect(screen.getByTestId('person.links-save').textContent).toBe('Save');
    fireEvent.click(screen.getByTestId('person.links-save'));
    expect(describedBy(screen.getByTestId('person.links-donate'))).toContain(LINK_INVALID);
    expect(describedBy(screen.getByTestId('person.links-website'))).not.toContain(LINK_INVALID);
    expect(onSaveLinks).not.toHaveBeenCalled();

    type('person.links-donate', 'HTTPS://Example.test/give');
    // Typing in the field takes its error line away until the next save.
    expect(describedBy(screen.getByTestId('person.links-donate'))).not.toContain(LINK_INVALID);
    type('person.links-volunteer', '   ');
    fireEvent.click(screen.getByTestId('person.links-save'));
    expect(onSaveLinks).toHaveBeenCalledTimes(1);
    expect(onSaveLinks).toHaveBeenCalledWith({
      website: 'https://example.test/okafor',
      donateUrl: 'https://example.test/give',
      volunteerUrl: null,
    });
  });

  it('links: saving and error states hold the sheet open', async () => {
    setViewport(...COMPACT);
    draw(fixtures.personOwnLinksSaving);
    expect(screen.getByTestId('person.links-sheet')).toBeTruthy();
    const save = screen.getByTestId('person.links-save');
    expect(save.getAttribute('aria-busy')).toBe('true');
    // The proposal that waits for its review is what the fields start from.
    expect(screen.getByTestId('person.links-donate')).toHaveProperty(
      'value',
      'https://example.test/okafor/give',
    );
    expect(screen.queryByTestId('person.links-error')).toBeNull();

    draw(fixtures.personOwnLinksError);
    expect(screen.getByTestId('person.links-sheet')).toBeTruthy();
    const refusal = screen.getByTestId('person.links-error');
    expect(refusal.getAttribute('role')).toBe('alert');
    expect(refusal.textContent).toContain(
      "Candidate tools aren't available in this state right now.",
    );
    // Closing the sheet on a refusal puts it away until the next save.
    fireEvent.click(screen.getByTestId('person.links-sheet-scrim'));
    await waitFor(() => {
      expect(screen.queryByTestId('person.links-sheet')).toBeNull();
    });
  });

  it('links: the sheet closes once a save went in', async () => {
    setViewport(...COMPACT);
    const { owner } = dataOf(fixtures.personOwn);
    if (owner === null) {
      throw new Error('the fixture is the owner view');
    }
    const page = (linksSaving: boolean): JSX.Element => (
      <PersonScreenView vm={withData(fixtures.personOwn, { owner: { ...owner, linksSaving } })} />
    );
    cleanup();
    const drawn = renderWithProviders(page(false));
    fireEvent.click(screen.getByTestId('person.edit-links'));
    expect(screen.getByTestId('person.links-sheet')).toBeTruthy();
    drawn.rerender(page(true));
    expect(screen.getByTestId('person.links-save').getAttribute('aria-busy')).toBe('true');
    drawn.rerender(page(false));
    await waitFor(() => {
      expect(screen.queryByTestId('person.links-sheet')).toBeNull();
    });
  });

  it('help error notice', () => {
    setViewport(...COMPACT);
    draw(fixtures.personHelpError);
    const notice = screen.getByTestId('person.help-notice');
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain("You've reached today's limit for this. Try again later.");
    // Under the header, over the tabs.
    expect(
      screen.getByTestId('person.header').compareDocumentPosition(notice) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      notice.compareDocumentPosition(screen.getByRole('tablist')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    draw(fixtures.personClaimed);
    expect(screen.queryByTestId('person.help-notice')).toBeNull();
  });

  it('reports a wrong match from the timeline', () => {
    setViewport(...COMPACT);
    const onOpen = vi.fn<PersonReadyData['report']['onOpen']>();
    const base = dataOf(fixtures.personClaimed);
    draw(withData(fixtures.personClaimed, { report: { ...base.report, onOpen } }));
    openTab('filings');
    const [newest] = base.person.candidacies;
    const menus = screen.getAllByTestId('person.candidacy-menu');
    expect(menus).toHaveLength(base.person.candidacies.length);
    expect(nameOf(menus[0] as HTMLElement)).toBe('More about this filing');
    fireEvent.click(menus[0] as HTMLElement);
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items.map(nameOf)).toEqual(['Report a wrong match']);
    expect(items[0]?.getAttribute('data-testid')).toBe('person.match-menu-report');
    fireEvent.click(items[0] as HTMLElement);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith({ type: 'candidacy', id: newest?.id });
    // A viewer who cannot report is offered no menu.
    draw(withData(fixtures.personClaimed, { menu: { ...base.menu, onReport: null } }));
    openTab('filings');
    expect(screen.getAllByTestId('person.candidacy-office').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('person.candidacy-menu')).toBeNull();
  });

  it('with no connection the actions that write wait and the ones that open a page stay', () => {
    setViewport(...COMPACT);
    const onOpen = vi.fn<() => void>();
    draw({
      ...withData(fixtures.personUnclaimed, {
        claim: { ...claimOf(fixtures.personUnclaimed), onOpen },
      }),
      stale: true,
    });
    const claim = screen.getByTestId('person.claim');
    expect(claim.textContent).toBe('Needs a connection');
    expect(claim.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(claim);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByTestId('person.follow').getAttribute('aria-disabled')).not.toBe('true');

    const claimed = dataOf(fixtures.personClaimed);
    draw({ ...withData(fixtures.personClaimed, {}), stale: true });
    expect(screen.getByTestId('person.help-button').textContent).toBe('Needs a connection');
    expect(screen.getByTestId('person.help-button').getAttribute('aria-disabled')).toBe('true');
    openLeave('donate');
    expect(screen.getByTestId('person.donate').getAttribute('href')).toBe(claimed.person.donateUrl);
    expect(screen.getByTestId('person.donate').getAttribute('aria-disabled')).not.toBe('true');
    openLeave('volunteer');
    expect(screen.getByTestId('person.volunteer').getAttribute('href')).toBe(
      claimed.person.volunteerUrl,
    );
    expect(screen.getByTestId('profile.message-button').textContent).toBe('Message');

    draw({ ...withData(fixtures.personOwn, {}), stale: true });
    expect(screen.getByTestId('person.edit-profile').textContent).toBe('Edit profile');
    for (const id of ['person.edit-links', 'person.change-photo']) {
      expect(screen.getByTestId(id).textContent, id).toBe('Needs a connection');
      expect(screen.getByTestId(id).getAttribute('aria-disabled'), id).toBe('true');
    }
  });

  it('every control has a name, a role and a testID', () => {
    setViewport(...COMPACT);
    for (const vm of [
      fixtures.personClaimed,
      fixtures.personUnclaimed,
      fixtures.personOwn,
      fixtures.personClaimForm,
      fixtures.personClaimSent,
      fixtures.personOwnLinksError,
    ]) {
      draw(vm);
      const found = controls();
      expect(found.length).toBeGreaterThan(3);
      for (const control of found) {
        const name = nameOf(control);
        expect(name).not.toBe('');
        expect(control.getAttribute('data-testid') ?? '', name).toMatch(
          /^[a-z]+\.[a-z0-9]+(-[a-z0-9]+)*$/u,
        );
        expect(control.getAttribute('role') ?? control.tagName.toLowerCase(), name).toMatch(
          /^(button|link|a|input|textarea|textbox)$/u,
        );
      }
    }
  });

  it('the bar shows the handle of a claimed page, and the name is the heading under it', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimed);
    const header = screen.getByTestId('person.header');
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('Dana Okafor');
    expect(header.contains(headings[0] as HTMLElement)).toBe(true);
    const bar = screen.getByText('@test_dana');
    expect(header.contains(bar)).toBe(false);
    // An unclaimed person has no handle: the bar names nobody, and the heading is where it was.
    draw(fixtures.personUnclaimed);
    const title = screen.getByRole('heading', { level: 1, name: 'Carol Wynn' });
    expect(screen.getByTestId('person.header').contains(title)).toBe(true);
    expect(screen.queryByText(/^@/u)).toBeNull();
  });
});

describe('On your issues and the campaign links', () => {
  /** True when `after` stands later on the page than `before`. */
  function follows(before: Element, after: Element): boolean {
    return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }

  const QUOTE = 'Fixture words on keeping assessments fair for renters.';

  it('a summary opens its quotes', () => {
    setViewport(...COMPACT);
    draw(withData(fixtures.personPositions, { posts: null }));
    openTab('posts');
    // The group stands with the person's office, under its own heading, whichever tab is open.
    expect(sectionHeadings()).toEqual(['On your issues']);
    const group = screen.getByTestId('person.positions');
    expect(screen.getByTestId('person.aside').contains(group)).toBe(true);
    expect(follows(screen.getByTestId('person.office-row'), group)).toBe(true);
    // One summary to an issue, the starred one first.
    const ids = ['property-taxes', 'rent-housing', 'corporate-subsidies'].map(
      (issue) => `person.position-${issue}`,
    );
    const [taxes, housing, breaks] = ids.map((id) => within(group).getByTestId(id));
    if (taxes === undefined || housing === undefined || breaks === undefined) {
      throw new Error('the group draws three summaries');
    }
    expect(follows(taxes, housing)).toBe(true);
    expect(follows(housing, breaks)).toBe(true);
    expect(within(housing).getByText('Housing costs')).toBeTruthy();
    expect(
      within(housing).getByText('Voted for each of the 3 fixture resolutions on this issue.'),
    ).toBeTruthy();
    expect(within(housing).getByText('Based on 3 votes and 1 statement.')).toBeTruthy();
    expect(
      within(housing).getByText('Summarized by an AI model from the record. Medium confidence.'),
    ).toBeTruthy();
    expect(within(taxes).getByText('Written from the record by a fixed rule.')).toBeTruthy();
    // The words a summary rests on are closed at first, behind one quiet button.
    expect(screen.queryByText(new RegExp(QUOTE, 'u'))).toBeNull();
    const button = screen.getByTestId('person.position-rent-housing-quotes');
    expect(nameOf(button)).toBe('What it is based on');
    expect(button.getAttribute('role') ?? button.tagName.toLowerCase()).toBe('button');
    fireEvent.click(button);
    expect(within(housing).getByText(`“${QUOTE}”`)).toBeTruthy();
    expect(within(housing).getByText('Statement, Oct 1, 2026')).toBeTruthy();
    const page = screen.getByTestId('person.position-rent-housing-quote-1');
    expect(page.getAttribute('href')).toBe('https://example.test/fixture-words/carol-wynn');
    expect(page.getAttribute('target')).toBe('_blank');
    expect(nameOf(page)).toBe('example.test, opens in your browser');
    // Pressed again, they close. A summary that quotes nothing has no button to press.
    fireEvent.click(screen.getByTestId('person.position-rent-housing-quotes'));
    expect(screen.queryByText(`“${QUOTE}”`)).toBeNull();
    expect(screen.queryByTestId('person.position-property-taxes-quotes')).toBeNull();
    expect(screen.queryByTestId('person.position-corporate-subsidies-quotes')).toBeNull();
  });

  it('a summary is the same card whoever wrote it, and never a verdict', () => {
    setViewport(...COMPACT);
    draw(fixtures.personPositions);
    const model = screen.getByTestId('person.position-corporate-subsidies');
    const rule = screen.getByTestId('person.position-property-taxes');
    // The same lines in the same type, on the same card: only the words differ.
    const typeOf = (root: Element): string[] =>
      [...root.querySelectorAll('[dir="auto"]')].map((each) => (each as HTMLElement).style.cssText);
    expect(typeOf(model)).toEqual(typeOf(rule));
    expect(model.parentElement?.style.cssText).toBe(rule.parentElement?.style.cssText);
    // Nothing in the group judges: no tag, and no word of support or opposition.
    const group = screen.getByTestId('person.positions');
    expect(group.textContent).not.toMatch(/\b(supports?|opposes?|for it|against it)\b/iu);
    expect(group.querySelectorAll('[role="img"]')).toHaveLength(0);
  });

  it('with nothing to summarize the group says so once, and switched off it is not drawn', () => {
    setViewport(...COMPACT);
    draw(fixtures.personPositionsNone);
    const group = screen.getByTestId('person.positions');
    expect(within(group).getByRole('heading', { level: 2, name: 'On your issues' })).toBeTruthy();
    expect(screen.getByTestId('person.positions-none').textContent).toBe(
      'No summary yet: there are no votes, bills or statements on your issues to summarize.',
    );
    expect(screen.queryAllByTestId(/^person\.position-/u)).toEqual([]);
    // No summaries sent: no heading and no room kept.
    draw(fixtures.personOfficeholder);
    expect(dataOf(fixtures.personOfficeholder).positions).toBeNull();
    expect(screen.queryByTestId('person.positions')).toBeNull();
    expect(screen.queryByText('On your issues')).toBeNull();
  });

  it("the campaign's own pages from public records: its site beside the page, the rest in the header", () => {
    setViewport(...COMPACT);
    draw(fixtures.personSupportLinks);
    const header = screen.getByTestId('person.header');
    const block = screen.getByTestId('person.support');
    expect(screen.getByTestId('person.aside').contains(block)).toBe(true);
    const campaign = 'https://example.test/fixture-campaign/carol-wynn';
    const site = within(block).getByTestId('person.support-site');
    expect(site.textContent).toBe('Campaign site');
    expect(nameOf(site)).toBe('Campaign site, opens in your browser');
    // The same two buttons a claimed profile has, each with the site it opens before it leaves.
    openLeave('donate');
    const donate = screen.getByTestId('person.support-donate');
    expect(screen.getByTestId('person.donate-domain').textContent).toBe('example.test');
    openLeave('volunteer');
    const volunteer = screen.getByTestId('person.support-volunteer');
    expect(pressableIds(header).slice(-2)).toEqual(['person.donate-open', 'person.volunteer-open']);
    const expected = [
      [site, campaign],
      [donate, `${campaign}/donate`],
      [volunteer, `${campaign}/volunteer`],
    ] as const;
    for (const [link, href] of expected) {
      expect(link.getAttribute('role'), href).toBe('link');
      expect(link.getAttribute('href'), href).toBe(href);
      expect(link.getAttribute('target'), href).toBe('_blank');
      expect(link.getAttribute('rel'), href).toContain('noopener');
    }
    // The site by its domain, then where the links were read and when, with that page.
    expect(within(block).getAllByText('example.test')).toHaveLength(1);
    expect(within(block).getByText('Links from public records, checked Nov 9, 2026.')).toBeTruthy();
    const source = within(block).getByTestId('person.support-source-1');
    expect(source.textContent).toBe('Source: example.test');
    expect(source.getAttribute('href')).toBe(
      'https://example.test/fixture-state-finance/carol-wynn',
    );
    // Each is 44 to press: the site over its name, which lets a press through, and the one page.
    const reach = site.firstElementChild as HTMLElement;
    expect([reach.style.top, reach.style.bottom]).toEqual(['-4px', '-20px']);
    const host = within(block).getByText('example.test').parentElement as HTMLElement;
    expect(window.getComputedStyle(host).pointerEvents).toBe('none');
    const page = source.firstElementChild as HTMLElement;
    expect([page.style.top, page.style.bottom]).toEqual(['-13px', '-13px']);
    // The block reads as words apart, not run together.
    expect(block.textContent).toContain('Campaign site example.test');
    expect(block.textContent).toContain('2026. Source: example.test');
    // A person whose campaign publishes none has no block and no buttons.
    draw(fixtures.personUnclaimed);
    expect(screen.queryByTestId('person.support')).toBeNull();
    expect(screen.queryByTestId('person.donate-open')).toBeNull();
    expect(screen.queryByTestId('person.volunteer-open')).toBeNull();
  });

  it("a claimed profile's own Donate and Volunteer are not offered twice", () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personClaimed);
    const link = (url: string | null): NonNullable<PersonReadyData['support']>['site'] =>
      url === null
        ? null
        : {
            url,
            host: 'example.test',
            sourceKind: 'campaign_site',
            sourceUrl: url,
            checkedAt: '2026-11-09T12:00:00.000Z',
            reachable: true,
          };
    draw(
      withData(fixtures.personClaimed, {
        support: {
          site: link(base.person.website),
          donate: link(base.person.donateUrl),
          volunteer: link(base.person.volunteerUrl),
        },
      }),
    );
    // The header's link and its two buttons stay as they are, and nothing repeats them.
    expect(screen.getAllByTestId('person.donate-open')).toHaveLength(1);
    expect(screen.getAllByTestId('person.volunteer-open')).toHaveLength(1);
    expect(screen.getByTestId('person.website')).toBeTruthy();
    expect(screen.queryByTestId('person.support')).toBeNull();
  });
});

describe('the person page of a visitor with no session on the web', () => {
  type ReadyPerson = Extract<PersonViewModel, { status: 'ready' }>;

  /** The app's own translate function: a title names the app as this build does. */
  function appT(): TFunction {
    // The typed t accepts catalog keys of one namespace; the titles read here are in several.
    return getI18n().getFixedT('en') as unknown as TFunction;
  }

  /** The logged-out person with parts of its data replaced. */
  function loggedOutWith(over: Partial<PersonReadyData>): ReadyPerson {
    return {
      status: 'ready',
      data: { ...dataOf(fixtures.personLoggedOut), ...over },
      refreshing: false,
      stale: false,
    };
  }

  /** The logged-out person whose chrome tells `onReady`. */
  function tells(onReady: () => void): ReadyPerson {
    const chrome = dataOf(fixtures.personLoggedOut).publicPage;
    if (chrome === null) {
      throw new Error('the fixture is not a public page');
    }
    return loggedOutWith({ publicPage: { ...chrome, onReady } });
  }

  /** True when `later` comes after `earlier` in the document. */
  function follows(earlier: Element, later: Element): boolean {
    return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }

  it('every fixture renders: the logged-out page is among them', () => {
    expect(Object.keys(FIXTURES)).toContain('personLoggedOut');
    setViewport(...COMPACT);
    draw(fixtures.personLoggedOut);
    gridAt(PHONE_GRID);
    expect(screen.getByTestId('person.screen').textContent).not.toContain('{{');
  });

  it('a visitor reads the same page as a member: no footer of its own at any width', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.personLoggedOut);
      gridAt(PHONE_GRID);
      expect(screen.queryByTestId('public.footer')).toBeNull();
      expect(screen.queryByTestId('public.sign-up')).toBeNull();
      // Following is offered all the same, and asks for an account when pressed.
      expect(nameOf(screen.getByTestId('person.follow'))).toBe('Follow Carol Wynn');
      // The page ends with the person's office and where the page came from.
      expect(follows(screen.getByTestId('person.header'), screen.getByTestId('person.aside'))).toBe(
        true,
      );
    }
    setViewport(...COMPACT);
  });

  it('Follow leads where the view-model says', () => {
    setViewport(...COMPACT);
    const onToggleFollow = vi.fn();
    draw(loggedOutWith({ onToggleFollow }));
    fireEvent.click(screen.getByTestId('person.follow'));
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    // An unclaimed person reads "Created from public filings" by what the person says of itself.
    expect(dataOf(fixtures.personLoggedOut).person.claimed).toBe(false);
    expect(screen.getByTestId('person.unclaimed-note')).toBeTruthy();
  });

  it('posts carry data-nosnippet', () => {
    setViewport(...COMPACT);
    draw(fixtures.personLoggedOut);
    const grid = gridAt(PHONE_GRID);
    const posts = screen.getByTestId('person.posts');
    expect(posts.getAttribute('data-nosnippet')).toBe('');
    // Every cell of their grid is in the one view.
    expect(posts.contains(grid)).toBe(true);
    const cells = grid.querySelectorAll('[data-cell] [role="link"]');
    expect(cells).toHaveLength(6);

    // Until they answer nothing on the page is anyone's post, and nothing is marked.
    draw(withData(fixtures.personOfficeholder, { posts: null }));
    expect(document.querySelector('[data-nosnippet]')).toBeNull();
    openTab('posts');
    expect(document.querySelector('[data-nosnippet]')).toBeNull();
    // Nor is what public records say of the person.
    draw(fixtures.personLoggedOut);
    openTab('filings');
    expect(screen.queryByTestId('person.posts')).toBeNull();
    expect(document.querySelector('[data-nosnippet]')).toBeNull();
  });

  it('onReady runs once', () => {
    setViewport(...COMPACT);
    cleanup();
    const onReady = vi.fn();
    const vm = tells(onReady);
    // While the person loads the server's hero stays.
    const view = renderWithProviders(<PersonScreenView vm={fixtures.personLoading} />);
    expect(screen.getByTestId('person.loading')).toBeTruthy();
    expect(onReady).not.toHaveBeenCalled();
    view.rerender(<PersonScreenView vm={vm} />);
    expect(screen.getByTestId('person.screen')).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
    view.rerender(<PersonScreenView vm={vm} />);
    view.rerender(<PersonScreenView vm={{ ...vm, refreshing: true }} />);
    view.rerender(<PersonScreenView vm={{ ...vm, data: { ...vm.data } }} />);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('the document title is the person page title', () => {
    cleanup();
    const { person } = dataOf(fixtures.personLoggedOut);
    renderWithProviders(<PersonDocumentTitle person={person} />);
    const { title } = personPageMeta(person, {
      t: appT(),
      origin: '',
      appStoreId: null,
      image: null,
    });
    expect(title).toMatch(/^Carol Wynn \| .+$/u);
    expect(headFake.title()).toBe(title);
  });

  it('the screen sets one title per status', () => {
    setViewport(...COMPACT);
    cleanup();
    const { person } = dataOf(fixtures.personLoggedOut);
    hook.vm = fixtures.personLoggedOut;
    renderWithProviders(<PersonScreen slug={person.slug} />);
    expect(headFake.title()).toBe(
      personPageMeta(person, { t: appT(), origin: '', appStoreId: null, image: null }).title,
    );

    cleanup();
    hook.vm = fixtures.personLoading;
    renderWithProviders(<PersonScreen slug={person.slug} />);
    expect(headFake.title()).toBe(appT()('common:documentTitle', { title: 'Profile' }));
    hook.vm = null;
  });
});

describe('sharing from the page of a person', () => {
  const withShare = (
    share: () => void,
    from: PersonViewModel = fixtures.personOfficeholder,
  ): PersonViewModel => ({
    ...(from as Extract<PersonViewModel, { status: 'ready' }>),
    data: { ...dataOf(from), share, menu: { ...dataOf(from).menu, onShare: share } },
  });

  it.each([
    ['a phone', COMPACT],
    ['a tablet', MEDIUM],
    ['a desktop', EXPANDED],
  ] as const)(
    'while sharing is open the icon stands on the page of %s, out of the menu',
    (_, at) => {
      openSharing();
      setViewport(at[0], at[1]);
      const share = vi.fn<() => void>();
      draw(withShare(share));
      fireEvent.click(screen.getByTestId('person.share'));
      expect(share).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByTestId(at === COMPACT ? 'person.more-bar' : 'person.more'));
      expect(screen.queryByRole('menuitem', { name: 'Share' })).toBeNull();
    },
  );

  // The two end the name's line, or follow the header's other buttons: the icon comes on the free side.
  it.each([
    ['an officeholder', fixtures.personOfficeholder, Node.DOCUMENT_POSITION_PRECEDING],
    ['a person with an account', fixtures.personClaimed, Node.DOCUMENT_POSITION_FOLLOWING],
  ] as const)('on the page of %s the way to the menu keeps its place', (_, page, side) => {
    setViewport(...EXPANDED);
    draw(withShare(vi.fn<() => void>(), page));
    const before = screen.getByTestId('person.more');
    act(openSharing);
    const more = screen.getByTestId('person.more');
    expect(more).toBe(before);
    expect(more.compareDocumentPosition(screen.getByTestId('person.share')) & side).toBe(side);
  });

  it('while sharing is closed it stays in the menu', () => {
    setViewport(...COMPACT);
    draw(withShare(vi.fn<() => void>()));
    expect(screen.queryByTestId('person.share')).toBeNull();
    fireEvent.click(screen.getByTestId('person.more-bar'));
    expect(screen.queryByRole('menuitem', { name: 'Share' })).not.toBeNull();
  });
});

describe('a person with little on file', () => {
  const VIEWER_ISSUES = [{ issueId: 'property-taxes', starred: true }];

  /** The page built from the person alone, with nothing its other reads would add. */
  function read(person: PersonDetail): void {
    const data = dataOf(fixtures.personAllUnknown);
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: {
        ...data,
        person,
        depth: personDepthOf(person),
        seats: person.seats.map((seat) => ({ seat, officeHref: `/office/${seat.office.slug}` })),
        positions: positionsOf(person.positions, VIEWER_ISSUES),
        support: supportLinksOf(person),
      },
    });
  }
  const BARE: PersonDetail = {
    ...dataOf(fixtures.personAllUnknown).person,
    seats: [],
    candidacies: [],
    campaignLinks: [],
    positions: null,
  };

  /** What each tab the page offers holds. */
  function tabsAreWhole(what: string): void {
    expect(emptySections(), what).toEqual([]);
    for (const tab of screen.queryAllByRole('tab')) {
      fireEvent.click(tab);
      expect(emptySections(), `${tab.textContent}: ${what}`).toEqual([]);
    }
  }

  it('draws no head and no card around nothing', () => {
    for (const [width, height] of [COMPACT, EXPANDED]) {
      setViewport(width, height);
      read(BARE);
      tabsAreWhole('a name alone');
    }
  });

  it('draws a whole section, or none, for each one thing on file', { timeout: 120_000 }, () => {
    const seen = new Set<string>();
    for (const vm of Object.values(FIXTURES)) {
      if (vm.status !== 'ready') continue;
      for (const [key, value] of Object.entries(vm.data.person)) {
        const known = JSON.stringify([key, value]);
        if (seen.has(known) || value === null) continue;
        seen.add(known);
        for (const [width, height] of [COMPACT, EXPANDED]) {
          setViewport(width, height);
          read({ ...BARE, [key]: value });
          tabsAreWhole(known.slice(0, 200));
        }
      }
    }
    expect(seen.size).toBeGreaterThan(50);
  });
});
