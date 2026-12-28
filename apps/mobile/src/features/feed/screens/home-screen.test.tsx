import { act, cleanup, screen, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import type { SuggestionEntry } from '@/lib/view-models/common.types';
import { setViewerPresence } from '@/lib/viewer';
import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import { resetNudgeVisitForTests } from '@/test/nudges';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders, setViewport } from '@/test/render';
import { openSharing } from '@/test/shares';
import { resetRouterMock, setRoute } from '@/test/router-mock';
import type { RenderWithProvidersOptions } from '@/test/render';
import type * as ListModule from '@/ui/components/list';
import { useScreenTop } from '@/ui/components/screen';
import { motion } from '@/ui/motion';
import { size } from '@/ui/tokens';
import { heroKeyFor, HeroTransitionProvider } from '@/ui/transition';

import type { Row } from '../components/feed-items';
import * as everyFixture from '../view-models/home.fixtures';
import {
  homeExpandedAside,
  homeExpandedAsideLoading,
  homeExpandedAsideOffice,
  homeFeed,
  homeFeedOfficeSuggestion,
  homeItemRunAgainst,
  homeItemSuggestions,
  homeLoading,
  homeNewFilingMenu,
  homeNewFilingReport,
  homeNoFollows,
  homeSuggestionsPerson,
} from '../view-models/home.fixtures';
import type { HomeViewModel } from '../view-models/home.types';

import { HomeScreenView } from './home-feed-screen';

vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no assets expected');
  },
}));

// The list of a case that asks for it draws its items a turn after the screen, as the app's list
// does once it has measured itself. `draw` is that turn. A case that reads the whole feed asks for
// every item.
const late = vi.hoisted(() => ({ wanted: false, every: false, draw: (): void => undefined }));

// jsdom lays nothing out, so the list draws no cell there: a stand-in draws the first item and the
// Suggested follows module, which are the ones most of these cases read, or every item when asked.
vi.mock('@/ui/components/list', async (original) => {
  const actual = await original<typeof ListModule>();
  return {
    ...actual,
    List: (props: ListModule.ListProps<Row>): JSX.Element => {
      const screenTop = useScreenTop();
      const [drawn, setDrawn] = useState(!late.wanted);
      useEffect(() => {
        late.draw = () => {
          setDrawn(true);
        };
      }, []);
      return (
        <>
          {screenTop}
          {props.items.map((row, index) =>
            drawn && (late.every || index === 0 || row.kind === 'suggestions') ? (
              <div key={props.keyOf(row)}>{props.renderItem(row, index)}</div>
            ) : null,
          )}
        </>
      );
    },
  };
});

type Ready = Extract<HomeViewModel, { status: 'ready' }>;

const PHONE = [430, 932] as const;
const SMALL_PHONE = [360, 740] as const;
const COMPACT = [390, 844] as const;
const TABLET = [820, 1180] as const;
const DESKTOP = [1440, 900] as const;
/** A day on which the fixtures' filing windows are open, so the ledger is drawn. */
const OPEN_DAY = new Date('2026-10-02T00:00:00Z');

const t = getI18n().t;

function draw(
  vm: HomeViewModel,
  viewport: readonly [number, number] = PHONE,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  return renderWithProviders(<HomeScreenView vm={vm} />, options).container;
}

/** The people and offices a module or the right column is given, with what each row shows. */
function shown(people: readonly SuggestionEntry[]) {
  return people.flatMap((person) => {
    if (person.kind === 'office') {
      const { office, actions } = person.entry;
      const name = `${office.title}, ${office.jurisdiction.name}`;
      return [{ id: office.id, name, following: actions.following }];
    }
    if (person.entry.href === null) return [];
    const target = person.kind === 'user' ? person.entry.user : person.entry.person;
    return [{ id: target.id, name: target.name ?? '', following: target.viewer.following }];
  });
}

/** Checks one Follow button per shown row, by its derived id and its accessible name. */
function expectFollowButtons(testID: string, people: readonly SuggestionEntry[]): void {
  const module = screen.getByTestId(testID);
  const rows = shown(people);
  expect(within(module).getAllByRole('link')).toHaveLength(rows.length);
  expect(within(module).getAllByRole('button')).toHaveLength(rows.length);
  for (const row of rows) {
    const button = within(module).getByTestId(`${testID}-${row.id}`);
    expect(button.getAttribute('aria-label')).toBe(
      `${row.following ? 'Following' : 'Follow'} ${row.name}`,
    );
  }
}

/** The two modules that hold an office row: in the feed on a phone, and in the right column. */
const OFFICE_MODULES = [
  [homeFeedOfficeSuggestion, PHONE, 'feed.suggestions'],
  [homeExpandedAsideOffice, DESKTOP, 'feed.aside-people'],
] as const;

/** The rows of one of those modules, each with the line under its name. */
function shownOffices(vm: Ready, testID: 'feed.suggestions' | 'feed.aside-people') {
  const people = testID === 'feed.suggestions' ? moduleOf(vm) : asideOf(vm);
  const lines = {
    office: 'Similar to your offices',
    user: 'Followed by people you follow',
    person: 'Candidate near you',
  };
  const rows = shown(people);
  expect(rows).toHaveLength(people.length);
  return rows.map((row, index) => ({ ...row, line: lines[people[index]?.kind ?? 'user'] }));
}

function moduleOf(vm: Ready): readonly SuggestionEntry[] {
  const row = vm.data.items.find((item) => item.kind === 'suggestions');
  if (row?.kind !== 'suggestions') throw new Error('missing suggestions');
  return row.people;
}

function asideOf(vm: Ready): readonly SuggestionEntry[] {
  const suggestions = vm.data.aside?.suggestions;
  if (!suggestions || typeof suggestions === 'string') throw new Error('missing aside');
  return suggestions;
}

/**
 * Tells the menu's popover how tall its rows are, as the page does. jsdom lays nothing out, so the
 * handler the page keeps on the element is called directly.
 */
function layOut(surface: HTMLElement, height: number): void {
  const content = [...surface.querySelectorAll('*')].find(
    (element) => typeof Reflect.get(element, '__reactLayoutHandler') === 'function',
  );
  if (content === undefined) throw new Error('the popover listens for no layout');
  const handler: unknown = Reflect.get(content, '__reactLayoutHandler');
  act(() => {
    Reflect.apply(handler as () => void, content, [
      { nativeEvent: { layout: { x: 0, y: 0, width: 200, height } } },
    ]);
  });
}

beforeEach(() => {
  setViewport(...PHONE);
});
afterEach(() => {
  late.wanted = false;
  setViewport(...PHONE);
});

/** The roles a person presses, types in or picks: each control of one needs a name. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

const EVERY_FIXTURE: Readonly<Record<string, HomeViewModel>> = everyFixture;

describe('HomeScreenView, every fixture', () => {
  // One case for each fixture, so none of them is a long one. The list's stand-in draws the first
  // item and the Suggested follows module: each kind of item is some fixture's first.
  it.each(Object.keys(EVERY_FIXTURE))('renders every fixture with named controls: %s', (name) => {
    const vm = EVERY_FIXTURE[name];
    if (vm === undefined) throw new Error(`no fixture ${name}`);
    for (const viewport of [SMALL_PHONE, DESKTOP]) {
      draw(vm, viewport);
      for (const role of CONTROL_ROLES) {
        expect(
          screen.queryAllByRole(role, { name: /\S/ }),
          `${name}: ${role} at ${String(viewport[0])}`,
        ).toHaveLength(screen.queryAllByRole(role).length);
      }
    }
  });
});

describe('HomeScreenView, suggested candidates and a reported filing', () => {
  it('renders each fixture on a phone and a desktop, light and dark', () => {
    const fixtures = {
      homeNewFilingMenu,
      homeNewFilingReport,
      homeSuggestionsPerson,
      homeItemSuggestions,
      homeNoFollows,
      homeExpandedAside,
      homeFeedOfficeSuggestion,
      homeExpandedAsideOffice,
    };
    for (const [name, vm] of Object.entries(fixtures)) {
      for (const [viewport, theme] of [
        [PHONE, 'light'],
        [DESKTOP, 'dark'],
      ] as const) {
        const container = draw(vm, viewport, { theme });
        expect(screen.getByTestId('feed.screen'), name).toBeTruthy();
        expect(container.textContent, name).not.toContain('{{');
        expect(screen.queryByTestId('feed.right-column') !== null, name).toBe(viewport === DESKTOP);
      }
    }
  });

  it('homeSuggestionsPerson draws three candidates with Follow in the module', () => {
    draw(homeSuggestionsPerson);
    const people = moduleOf(homeSuggestionsPerson);
    expect(shown(people).map((row) => row.name)).toEqual([
      'Fixture Candidate Lee',
      'Fixture Candidate Ortiz',
      'Fixture Candidate Park',
    ]);
    expectFollowButtons('feed.suggestions', people);
    const module = screen.getByTestId('feed.suggestions');
    expect(
      within(module)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Follow', 'Following', 'Follow']);
    expect(screen.queryByTestId('feed.aside-people')).toBeNull();
  });

  it('homeSuggestionsPerson draws the same three under "People in your races" at expanded', () => {
    draw(homeSuggestionsPerson, DESKTOP);
    const people = asideOf(homeSuggestionsPerson);
    expect(shown(people).map((row) => row.id)).toEqual(
      shown(moduleOf(homeSuggestionsPerson)).map((row) => row.id),
    );
    expectFollowButtons('feed.aside-people', people);
    const aside = screen.getByTestId('feed.aside-people');
    expect(within(aside).getByRole('heading', { name: 'People in your races' })).toBeTruthy();
    // The module in the feed keeps its own ids beside the right column's.
    expectFollowButtons('feed.suggestions', moduleOf(homeSuggestionsPerson));
  });

  it('keeps a long name and its Follow button on a small phone at 130% text', () => {
    draw(homeSuggestionsPerson, SMALL_PHONE, { textScale: 1.3 });
    expectFollowButtons('feed.suggestions', moduleOf(homeSuggestionsPerson));
    expect(screen.getByTestId('feed.suggestions').textContent).toContain('Fixture Candidate Ortiz');
  });

  it('the earlier fixtures give their people a Follow button and leave a roster-only person out', () => {
    draw(homeItemSuggestions);
    const mixed = moduleOf(homeItemSuggestions);
    expect(mixed.map((person) => person.kind)).toEqual(['user', 'person', 'person']);
    expect(shown(mixed)).toHaveLength(2);
    expectFollowButtons('feed.suggestions', mixed);

    draw(homeNoFollows);
    const noFollows = moduleOf(homeNoFollows);
    expect(shown(noFollows)).toHaveLength(3);
    expectFollowButtons('feed.suggestions', noFollows);

    draw(homeExpandedAside, DESKTOP);
    const aside = asideOf(homeExpandedAside);
    expect(aside.map((person) => person.kind)).toEqual(['user', 'user', 'person']);
    expectFollowButtons('feed.aside-people', aside);
  });

  it('homeFeedOfficeSuggestion draws an office among people under "Suggested follows"', () => {
    for (const [viewport, theme, textScale] of [
      [SMALL_PHONE, 'light', 1.3],
      [PHONE, 'dark', 1],
      [TABLET, 'light', 1],
    ] as const) {
      draw(homeFeedOfficeSuggestion, viewport, { theme, textScale });
      const people = moduleOf(homeFeedOfficeSuggestion);
      expect(people.map((person) => person.kind)).toEqual(['office', 'user', 'person']);
      expectFollowButtons('feed.suggestions', people);
      const module = screen.getByTestId('feed.suggestions');
      expect(within(module).getByRole('heading', { name: 'Suggested follows' })).toBeTruthy();
      expect(module.textContent).toContain('Fixture Town Council, Fixture Second County');
      expect(module.textContent).toContain('Similar to your offices');
      expect(screen.queryByTestId('feed.right-column')).toBeNull();
    }
  });

  it('homeExpandedAsideOffice draws two offices and an account in the right column', () => {
    for (const theme of ['light', 'dark'] as const) {
      draw(homeExpandedAsideOffice, DESKTOP, { theme });
      const people = asideOf(homeExpandedAsideOffice);
      expect(people.map((person) => person.kind)).toEqual(['office', 'office', 'user']);
      expectFollowButtons('feed.aside-people', people);
      const aside = screen.getByTestId('feed.aside-people');
      expect(within(aside).getByRole('heading', { name: 'Suggested follows' })).toBeTruthy();
      expect(
        within(aside)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['Follow', 'Following', 'Follow']);
      // The module stands in the one right column, and the feed draws no second one.
      expect(screen.getByTestId('feed.right-column').contains(aside)).toBe(true);
      expect(screen.getAllByTestId('feed.aside-people')).toHaveLength(1);
    }
  });

  it('has a label and a role', () => {
    for (const [vm, viewport, testID] of OFFICE_MODULES) {
      draw(vm, viewport);
      const module = screen.getByTestId(testID);
      // The title is a heading; a row is one link named by its name and its line; its button is a
      // separate target that names the office with its place.
      expect(within(module).getAllByRole('heading')).toHaveLength(1);
      const targets = [...module.querySelectorAll<HTMLElement>('a, button, [role], [tabindex]')]
        .filter((part) => part.getAttribute('aria-hidden') !== 'true')
        .filter((part) => part.getAttribute('role') !== 'heading');
      expect(targets.length, testID).toBe(6);
      for (const target of targets) {
        expect(['link', 'button'], testID).toContain(target.getAttribute('role'));
        expect(target.getAttribute('aria-label') ?? '', testID).not.toBe('');
      }
      expect(
        within(module)
          .getAllByRole('link')
          .map((link) => link.getAttribute('aria-label')),
        testID,
      ).toEqual(shownOffices(vm, testID).map((row) => `${row.name}. ${row.line}`));
      // Nothing that is drawn only to be seen is announced: a tile has no name of its own.
      expect(within(module).queryAllByRole('img'), testID).toEqual([]);
    }
  });

  it('has a testID', () => {
    for (const [vm, viewport, testID] of OFFICE_MODULES) {
      draw(vm, viewport);
      const module = screen.getByTestId(testID);
      const ids = [...module.querySelectorAll('[data-testid]')].map((part) =>
        String(part.getAttribute('data-testid')),
      );
      expect(ids, testID).toEqual(
        shownOffices(vm, testID).flatMap((row) => [
          `${testID}-row-${row.id}`,
          `${testID}-${row.id}`,
        ]),
      );
      for (const id of [testID, ...ids]) expect(id, testID).toMatch(/^[a-z0-9-]+\.[a-z0-9-]+$/);
      // Every target of the module is reached by its id.
      for (const target of within(module).getAllByRole('link')) {
        expect(ids, testID).toContain(target.getAttribute('data-testid'));
      }
      for (const target of within(module).getAllByRole('button')) {
        expect(ids, testID).toContain(target.getAttribute('data-testid'));
      }
    }
  });

  it.each([SMALL_PHONE, DESKTOP])(
    'homeNewFilingMenu opens the filing card with Report fourth at %i',
    (...viewport) => {
      draw(homeNewFilingMenu, viewport);
      const first = homeNewFilingMenu.data.items[0];
      if (first?.kind !== 'office' || first.item.type !== 'new_filing') {
        throw new Error('the first item is not a new filing');
      }
      expect(homeNewFilingMenu.data.openMenuItemId).toBe(first.item.id);
      expect(screen.getByTestId('feed.item-box').getAttribute('href')).toBe(first.boxHref);
      const menu = screen.getByRole('menu', { name: 'Item actions' });
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((item) => [item.getAttribute('data-testid'), item.textContent]),
      ).toEqual([
        ['feed.item-share', 'Share'],
        ['feed.item-why', 'Why am I seeing this?'],
        ['feed.item-hide', 'Not interested'],
        ['feed.item-report', 'Report'],
      ]);
      expect(screen.queryByTestId('safety.report-sheet')).toBeNull();
    },
  );

  it('places a menu that is open before its item is drawn', () => {
    vi.useFakeTimers();
    try {
      late.wanted = true;
      draw(homeNewFilingMenu, DESKTOP);
      const surface = () => screen.getByRole('dialog', { name: 'Item actions' });
      const settle = (ms: number) => {
        act(() => {
          vi.advanceTimersByTime(ms);
        });
      };
      layOut(surface(), 176);
      settle(motion.duration.fade);
      // No item, so no header to stand by: the menu waits unseen.
      expect(screen.queryByTestId('feed.item-menu')).toBeNull();
      expect(surface().style.opacity).toBe('0');
      act(() => {
        late.draw();
      });
      expect(screen.getByTestId('feed.item-menu')).toBeTruthy();
      settle(1);
      settle(motion.duration.fade);
      expect(surface().style.opacity).toBe('1');
      expect(within(surface()).getAllByRole('menuitem')).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a new filing as a filing match', () => {
    draw(homeNewFilingReport);
    expect(homeNewFilingReport.data.report.target?.type).toBe('candidacy');
    const sheet = screen.getByTestId('safety.report-sheet');
    expect(
      within(sheet).getByRole('heading', { level: 2, name: 'Report this filing match' }),
    ).toBeTruthy();
    expect(
      within(sheet).getByRole('radiogroup', { name: 'Report this filing match' }),
    ).toBeTruthy();
    // One sheet, the shared one, and no menu beside it.
    expect(screen.getAllByRole('heading', { name: 'Report this filing match' })).toHaveLength(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('HomeScreenView, the feed as the start of a card transition', () => {
  it('feed office cards are hero sources', () => {
    late.every = true;
    try {
      cleanup();
      setViewport(PHONE[0], PHONE[1]);
      renderWithProviders(
        <HeroTransitionProvider
          push={() => undefined}
          release={() => undefined}
          pathname="/"
          viewTransitionsSupported={false}
          runViewTransition={() => Promise.resolve('skipped')}
        >
          <HomeScreenView vm={homeFeed} />
        </HeroTransitionProvider>,
      );
      const { items } = homeFeed.data;
      // The feed holds every kind of item, so the count below is of some and not of all.
      const kinds = new Set(items.map((item) => item.kind));
      for (const kind of ['office', 'carousel', 'post'] as const) {
        expect(kinds.has(kind), kind).toBe(true);
      }
      const types = items.flatMap((item) => (item.kind === 'office' ? [item.item.type] : []));
      expect(types).toContain('deadline');
      expect(types).toContain('new_filing');

      // A card whose box opens an office's page, and each office page of a carousel, is a source.
      // A post, a prompt, a Deadline card (which opens the page at its filing section) and a New
      // filing card (which opens the candidate) are none.
      const opensOffice = (href: string | null): boolean => heroKeyFor(href, 'cardToPage') !== null;
      const cards = items.filter((item) => item.kind === 'office' && opensOffice(item.boxHref));
      const pages = items.flatMap((item) =>
        item.kind === 'carousel' ? item.offices.filter((office) => opensOffice(office.href)) : [],
      );
      expect(cards.length).toBeGreaterThan(0);
      expect(pages.length).toBeGreaterThan(0);
      expect(cards.length).toBeLessThan(items.filter((item) => item.kind === 'office').length);
      const sources = screen.getAllByTestId('feed.item-hero');
      expect(sources).toHaveLength(cards.length + pages.length);

      // Each wraps one canvas, inside the list and inside a card of the feed.
      const list = screen.getByTestId('feed.home');
      for (const source of sources) {
        expect(list.contains(source)).toBe(true);
        expect(source.closest('[data-testid="feed.item"]')).not.toBeNull();
        expect(source.childElementCount).toBe(1);
      }
      // A card's box is still the link it was, to the same address.
      const first = cards[0];
      const boxes = screen
        .getAllByTestId('feed.item-box')
        .filter((box) => box.getAttribute('role') === 'link');
      expect(boxes.map((box) => box.getAttribute('href'))).toContain(
        first?.kind === 'office' ? first.boxHref : null,
      );
    } finally {
      late.every = false;
    }
  });

  it('with no provider above it the feed draws no source', () => {
    late.every = true;
    try {
      draw(homeFeed);
      expect(screen.queryByTestId('feed.item-hero')).toBeNull();
      expect(screen.getAllByTestId('feed.item').length).toBeGreaterThan(1);
    } finally {
      late.every = false;
    }
  });
});

/** Home on a day its fixtures' filing windows are open, in place of whatever was drawn before. */
function drawOn(vm: HomeViewModel, viewport: readonly [number, number]): void {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(
    <NowOverrideContext.Provider value={OPEN_DAY}>
      <HomeScreenView vm={vm} />
    </NowOverrideContext.Provider>,
  );
}

/** True when `first` stands before `second` in the page. */
function before(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** `homeExpandedAside` with the right column's last module asked for, or not. */
function asideWithCard(showGetAppCard: boolean): Ready {
  const { aside } = homeExpandedAside.data;
  if (aside === null) throw new Error('the fixture has no right column');
  return {
    ...homeExpandedAside,
    data: { ...homeExpandedAside.data, aside: { ...aside, showGetAppCard } },
  };
}

describe('HomeScreenView, at each width', () => {
  beforeEach(() => {
    resetNudgeVisitForTests();
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedIn');
    // The bar was closed now, so it holds no nudge and no card back.
    storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
    installApiStub([
      { method: 'POST', path: '/v1/me/events', reply: { kind: 'empty', status: 204 } },
    ]);
    configureTestApiClient();
    setRoute('/');
    markNavigationReady();
  });

  afterEach(() => {
    cleanup();
    resetNudgeVisitForTests();
    resetRouterMock();
    resetNavigationState();
    setViewerPresence('unknown');
  });

  it('has the home app bar at compact only', () => {
    drawOn(homeFeed, COMPACT);
    expect(screen.getByTestId('feed.messages-button')).toBeTruthy();
    // From a tablet up the rail carries the mark and Messages.
    for (const viewport of [TABLET, DESKTOP]) {
      drawOn(homeFeed, viewport);
      expect(screen.queryByTestId('feed.messages-button'), String(viewport[0])).toBeNull();
      expect(screen.getByTestId('feed.screen'), String(viewport[0])).toBeTruthy();
    }
  });

  it('draws the right column at expanded only', () => {
    drawOn(homeExpandedAside, DESKTOP);
    expect(screen.getAllByTestId('feed.right-column')).toHaveLength(1);
    drawOn(homeExpandedAside, TABLET);
    expect(screen.queryByTestId('feed.right-column')).toBeNull();
    // Nothing of the column's modules is drawn elsewhere on a tablet.
    expect(screen.queryByText(t('feed:aside.deadlines'))).toBeNull();
    expect(screen.queryByTestId('feed.aside-people')).toBeNull();
  });

  it("orders the right column's modules", () => {
    drawOn(asideWithCard(true), DESKTOP);
    const column = screen.getByTestId('feed.right-column');
    const deadlines = within(column).getByText(t('feed:aside.deadlines'));
    const people = within(column).getByText(t('feed:aside.people'));
    const card = within(column).getByTestId('nudge.right_rail');
    expect(before(deadlines, people)).toBe(true);
    expect(before(people, card)).toBe(true);
    // In the page the feed comes first and the column after it.
    expect(before(screen.getByTestId('feed.home'), column)).toBe(true);
  });

  it('leaves out the get-app card while the registry holds it', () => {
    drawOn(asideWithCard(false), DESKTOP);
    const column = screen.getByTestId('feed.right-column');
    expect(screen.queryByTestId('nudge.right_rail')).toBeNull();
    expect(within(column).getByText(t('feed:aside.deadlines'))).toBeTruthy();
    expect(within(column).getByText(t('feed:aside.people'))).toBeTruthy();
  });

  it('shows loading modules in the right column', () => {
    drawOn(homeExpandedAsideLoading, DESKTOP);
    const column = screen.getByTestId('feed.right-column');
    const deadlines = within(column).getByText(t('feed:aside.deadlines'));
    const people = within(column).getByText(t('feed:aside.people'));
    expect(before(deadlines, people)).toBe(true);
    // Each module waits under its own header, and no person is drawn yet.
    expect(within(column).queryAllByRole('link')).toHaveLength(0);
    expect(within(column).getAllByRole('progressbar').length).toBeGreaterThanOrEqual(4);
  });

  it("stands an item's menu at its card's right edge", () => {
    // On a desktop window, however short, a card fills its column: the two right edges are one.
    draw(homeNewFilingMenu, DESKTOP);
    // The card and its open menu share an id: the card is the one a link stands in.
    const card = screen
      .getAllByTestId('feed.item')
      .find((each) => within(each).queryByTestId('feed.item-box') !== null);
    if (card === undefined) throw new Error('the card is not drawn');
    expect(screen.getByTestId('feed.item-menu-anchor').style.right).toBe('0px');
    expect(Number.parseFloat(card.style.width)).toBe(size.feedColumnWide);

    // At a tablet's width the card fills the column too, and on a phone the menu is a sheet.
    for (const viewport of [TABLET, COMPACT]) {
      draw(homeNewFilingMenu, viewport);
      expect(screen.getByTestId('feed.item-menu-anchor').style.right).toBe('0px');
    }
  });

  it('keeps the right column beside the feed while the first page loads', () => {
    // With the column drawn, the skeletons stand where the feed's cards will, not mid-page.
    drawOn(homeLoading, DESKTOP);
    const column = screen.getByTestId('feed.right-column');
    const deadlines = within(column).getByText(t('feed:aside.deadlines'));
    const people = within(column).getByText(t('feed:aside.people'));
    expect(before(deadlines, people)).toBe(true);
    // Both modules wait: rows of skeleton and nobody to follow yet.
    expect(within(column).queryAllByRole('link')).toHaveLength(0);
    expect(within(column).queryAllByRole('button')).toHaveLength(0);
    expect(within(column).getAllByRole('progressbar')).toHaveLength(4);

    for (const viewport of [TABLET, COMPACT]) {
      drawOn(homeLoading, viewport);
      expect(screen.getByTestId('feed.screen')).toBeTruthy();
      expect(screen.queryByTestId('feed.right-column')).toBeNull();
    }
  });
});

describe('sharing from the feed', () => {
  it('an office card has the share icon in its action row, and none while sharing is closed', () => {
    draw(homeItemRunAgainst, PHONE);
    expect(screen.queryByTestId('feed.item-share')).toBeNull();
    openSharing();
    draw(homeItemRunAgainst, PHONE);
    expect(screen.getByRole('button', { name: 'Share' })).toBe(
      screen.getByTestId('feed.item-share'),
    );
  });
});
