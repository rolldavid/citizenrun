import { createI18n, officePageMeta, typeRoles } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useContext, useEffect } from 'react';
import type { JSX, ReactElement } from 'react';
import { BackHandler, View } from 'react-native';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadTrackRecordParts } from '@/features/track-record';
import { OfficeDocumentTitle } from '@/features/office/components/office-document-title';
import { loadOfficePage } from '@/features/office/components/office-page-loader';
import { requestNudge } from '@/features/nudges';
import { postGridHeight } from '@/features/office/components/office-posts';
import { useSectionLanding } from '@/features/office/components/use-section-landing';
import * as fixtures from '@/features/office/view-models/office.fixtures';
import { completeOffice } from '@/features/office/view-models/office.build';
import type {
  OfficeReadyData,
  OfficeAnswer,
  OfficeAnsweredData,
  OfficeViewModel,
} from '@/features/office/view-models/office.types';
import { getI18n } from '@/lib/i18n';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { setViewerPresence } from '@/lib/viewer';
import { fixtureReportFlow, fixtureShareMenu } from '@/lib/view-models/__fixtures__/social';
import { officeDepthOf } from '@/lib/view-models/depth';
import { resetNudgeVisitForTests } from '@/test/nudges';
import { headFake } from '@/test/platform/head';
import { emptySections } from '@/test/empty-sections';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock, routerCalls, setCanGoBack, setRoute } from '@/test/router-mock';
import { openSharing, resetSharing, takeShared } from '@/test/shares';
import { offerSeat } from '@/features/share';
import { ToastHost } from '@/ui/components/toast';
import { layoutFor } from '@/ui/shells/use-breakpoint';
import { color, rule, size, space } from '@/ui/tokens';
import {
  HeroSourceScope,
  HeroSourceView,
  HeroTransitionProvider,
  useHeroSource,
} from '@/ui/transition';
import { HeroContext } from '@/ui/transition/provider';
import type { HeroRuntime } from '@/ui/transition/provider';

import { OfficeScreen, OfficeScreenView } from './office-screen';

/** What a list hands the list library, as far as the stand-in reads it. */
type Handed = {
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
};

// jsdom lays nothing out, so the library draws no item there. A stand-in that draws every item
// takes its place: the page's one list is the grid of the posts that tag the office.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    const { data, renderItem, keyExtractor } = props;
    return createElement(
      'div',
      { 'data-stand-in': 'list' },
      (data ?? []).map((item, index) =>
        createElement(
          'div',
          { key: keyExtractor?.(item, index) ?? String(index), 'data-cell': index },
          renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
    );
  }
  return { ...actual, FlashList: StandIn };
});

// The page's nudge slot reads the route it stands on, which the router's stand-in answers.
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

// The image library does not load in this environment. This stands in for its view: a photo is
// named by its cell, never by itself.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div', { 'data-stand-in': 'photo' }),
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

// The route's screen asks its hook for the office: the hook answers what a case hands it.
const hook = vi.hoisted(() => {
  const state: { vm: unknown } = { vm: null };
  return state;
});

// The hook itself, which one test listens to.
vi.mock('@/features/office/components/use-section-landing', async (importOriginal) => {
  const real = await importOriginal<{ useSectionLanding: typeof useSectionLanding }>();
  return { ...real, useSectionLanding: vi.fn(real.useSectionLanding) };
});

vi.mock('@/features/office/view-models/use-office-view-model', () => ({
  useOfficeViewModel: (): unknown => hook.vm,
}));

const FIXTURES: Readonly<Record<string, OfficeViewModel>> = fixtures;
/** Noon on Sunday, November 15 in New York: the time the fixtures are written for. */
const NOW = new Date('2026-11-15T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
/** What no page of a public office says: how sure a fact is, when it was read, where and by whom (D-1175). */
const TALK =
  /confiden|\bchecked\b|\bsources?\b|not known yet|still collecting|public (?:records?|filings)|out of date|by our count|estimate|tell us|report a|report an error|sources? differ|created from/iu;
/** The roles of everything a person can press, tick, choose or type in. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;
// The typed t accepts catalog keys of one namespace; the sentences read here are in several.
const english = createI18n().getFixedT('en') as unknown as TFunction;

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: OfficeViewModel | OfficeAnswer, options: RenderWithProvidersOptions = {}): void {
  drawUnplaced(vm, options);
  // The hero says how high it is, as a browser does: a wide page stands its card beside it then.
  const hero = screen.queryByTestId('office.hero')?.parentElement ?? null;
  if (hero !== null && typeof Reflect.get(hero, '__reactLayoutHandler') === 'function') {
    tell(hero, 840, 320);
  }
}

/** Draws a view-model as it is before anything has been laid out. */
function drawUnplaced(
  vm: OfficeViewModel | OfficeAnswer,
  options: RenderWithProvidersOptions = {},
): void {
  cleanup();
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <OfficeScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  );
}

function dataOf(vm: OfficeViewModel): OfficeReadyData {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm.data;
}

/** The ready office with parts of its data replaced. */
function readyWith(over: Partial<OfficeReadyData>): OfficeViewModel {
  return {
    status: 'ready',
    data: { ...dataOf(fixtures.officeReady), ...over },
    refreshing: false,
    stale: false,
  };
}

/** The words of a text, each with a space before and after it; a text with none is one space. */
function wordsOf(text: string): string {
  return ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `.replace(/ +/g, ' ');
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

/** The page with the report sheet open on the first person who says they are running. */
function runnerReported(): OfficeViewModel {
  const { data } = fixtures.officeDeclaredRunners as Extract<OfficeViewModel, { status: 'ready' }>;
  const [runner] = data.declaredRunners.entries;
  return {
    ...fixtures.officeDeclaredRunners,
    data: {
      ...data,
      report: fixtureReportFlow({
        target: { type: 'declaration', id: runner?.declaration.id ?? '' },
        status: 'idle',
      }),
    },
  } as OfficeViewModel;
}

/** Opens every part of the page that stands behind its section link. */
function openAll(): void {
  for (const link of screen.queryAllByTestId(/^office\.detail-/u)) {
    if (link.getAttribute('aria-expanded') !== 'true') fireEvent.click(link);
  }
}

/** Opens one part of the page and answers the block that holds it. */
function openPart(id: string): HTMLElement {
  const link = screen.getByTestId(`office.detail-${id}`);
  if (link.getAttribute('aria-expanded') !== 'true') fireEvent.click(link);
  return sectionOf(link);
}

/** The parts behind section links, in the order they stand in. */
function partsOf(): string[] {
  return screen
    .queryAllByTestId(/^office\.detail-/u)
    .map((link) => (link.getAttribute('data-testid') ?? '').replace('office.detail-', ''));
}

/** The block of the page that holds an element: a child of the column under the hero, or the hero. */
function sectionOf(element: HTMLElement): HTMLElement {
  const first = screen.getByTestId('office.hero').parentElement;
  const content = first?.parentElement ?? null;
  const column = content?.lastElementChild ?? null;
  let block: HTMLElement | null = element;
  while (block !== null && block !== first && (column === null || block.parentElement !== column)) {
    block = block.parentElement;
  }
  if (block === null) {
    throw new Error('the element is in no block of the page');
  }
  return block;
}

/** The block of the page that holds an element, or null for one outside the scroll area. */
function sectionOfOrNull(element: HTMLElement): HTMLElement | null {
  try {
    return sectionOf(element);
  } catch {
    return null;
  }
}

/** The words of the head that names block 15: its label, then the count beside it. */
function runningHead(): string {
  const heading = screen.getByRole('heading', { name: 'Who is running' });
  let head: HTMLElement = heading;
  // The head is the first part around the label that holds more than the label.
  while (head.parentElement !== null && head.textContent === heading.textContent) {
    head = head.parentElement;
  }
  return head.textContent;
}

/** Tells a part its size, as a phone or a browser does once it is laid out. */
function tell(part: Element, width: number, height: number): void {
  const handler: unknown = Reflect.get(part, '__reactLayoutHandler');
  if (typeof handler !== 'function') {
    throw new Error('the part does not read its layout');
  }
  act(() => {
    Reflect.apply(handler, part, [{ nativeEvent: { layout: { x: 0, y: 0, width, height } } }]);
  });
}

/** Gives the block of the posts its width, and then the grid in it the box that width makes. */
function layOutPosts(width: number): HTMLElement {
  const block = screen.getByTestId('office.posts');
  tell(block, width, 0);
  const grid = screen
    .getAllByTestId('office.post-grid')
    .find((part) => typeof Reflect.get(part, '__reactLayoutHandler') === 'function');
  if (grid === undefined) {
    throw new Error('the grid does not read its layout');
  }
  tell(grid, width, postGridHeight(6, width));
  return block;
}

/** True when `later` comes after `earlier` in the document. */
function follows(earlier: Element, later: Element): boolean {
  return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

// What draws a loaded office arrives on demand: loaded first, every case draws the page at once.
beforeAll(async () => {
  // The parts a person's rows load for themselves, so every case draws the whole page.
  await Promise.all([loadOfficePage(), loadTrackRecordParts()]);
});

describe('OfficeScreenView', () => {
  /** Draws every fixture at one window size and checks what holds for each of them. */
  function drawsEveryFixture(
    viewport: readonly [number, number],
    theme: 'light' | 'dark',
    named = false,
  ): void {
    setViewport(viewport[0], viewport[1]);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      draw(vm, { theme });
      openAll();
      if (vm.status === 'ready') {
        // The facts, and nothing about them: not on the page and not to a screen reader.
        const page = screen.getByTestId('office.screen');
        for (const each of [page, ...page.querySelectorAll('[aria-label], [title]')]) {
          const text = each === page ? page.textContent : '';
          expect(text, name).not.toMatch(TALK);
          expect(each.getAttribute('aria-label') ?? '', name).not.toMatch(TALK);
          expect(each.getAttribute('title') ?? '', name).not.toMatch(TALK);
        }
      }
      if (named) {
        // Everything a person can press, tick, choose or type in has a name a screen reader says.
        for (const role of CONTROL_ROLES) {
          expect(
            screen.queryAllByRole(role, { name: /\S/u }),
            `${name}: a ${role} with no name`,
          ).toHaveLength(screen.queryAllByRole(role).length);
        }
      }
      const root =
        vm.status === 'loading'
          ? screen.getByTestId('office.loading')
          : screen.getByTestId('office.screen');
      expect(root.textContent, name).not.toContain('{{');
      // A key drawn as it is has no space after the colon; "Earlier office: ..." is copy.
      expect(root.textContent, name).not.toMatch(/office:\S/u);
      // Every control has a role, a name and an id a test can find it by.
      const controls = [
        ...screen.queryAllByRole('button'),
        ...screen.queryAllByRole('link'),
        ...screen.queryAllByRole('textbox'),
      ];
      for (const control of controls) {
        expect(nameOf(control), name).not.toBe('');
        expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).not.toBe(
          '',
        );
        // WCAG 2.5.3: a control's name holds every word it shows, in the order it draws them.
        expect(wordsOf(nameOf(control)), `${name}: ${nameOf(control)}`).toContain(
          wordsOf(control.textContent),
        );
      }
      if (vm.status === 'ready') {
        // The hero's title is the page's one level 1 heading (C-Hero); the bar on it draws none.
        expect(
          screen.getByRole('heading', { level: 1, name: vm.data.office.title }),
          name,
        ).toBeTruthy();
        // Block 1 is where a card's transition lands: it holds the hero, and is the one such block.
        const target = screen.getByTestId('office.hero');
        expect(within(target).getByTestId('office.hero-surface'), name).toBeTruthy();
        expect(within(target).getByRole('heading', { level: 1 }), name).toBeTruthy();
      } else if (vm.status === 'loading') {
        // The hero's block while the office loads, with no hero in it yet.
        const target = screen.getByTestId('office.hero');
        expect(within(target).queryByTestId('office.hero-surface'), name).toBeNull();
        expect(within(target).getAllByRole('progressbar'), name).toHaveLength(1);
      } else {
        expect(screen.queryByTestId('office.hero'), name).toBeNull();
      }
    }
    setViewport(...COMPACT);
  }

  it('renders every fixture with named controls', { timeout: 180_000 }, () => {
    expect(Object.keys(FIXTURES).length).toBeGreaterThanOrEqual(32);
    drawsEveryFixture(COMPACT, 'light', true);
  });

  it('renders every fixture beside the action card', { timeout: 90_000 }, () => {
    drawsEveryFixture(EXPANDED, 'dark');
  });

  it('draws the answer of the hook, whose data the page builds, as it draws data that is whole', () => {
    setViewport(...COMPACT);
    const { posts, share, shareMenu, menu, report, block, repostFlow, ...data } = dataOf(
      fixtures.officeCouncilListed,
    );
    const { office, signedIn, publicPage, actions } = data;
    const answered: OfficeAnsweredData = {
      ...{ posts, share, shareMenu, menu, report, block, repostFlow, office, publicPage },
      input: {
        office,
        now: NOW,
        signedIn,
        allCandidates: null,
        publicPage,
        userContentPending: false,
        declaredRunners: { entries: [], total: 0, onShowAll: null },
        callbacks: {
          onRun: actions.onRun,
          onToggleFollow: actions.onToggleFollow,
          onToggleBookmark: actions.onToggleBookmark,
          onToggleFollowPerson: vi.fn(),
          onShowAll: vi.fn(),
          onOpenContact: data.onOpenContact,
          onRefresh: data.onRefresh,
          onOpenMap: vi.fn(),
        },
      },
    };
    const state = { status: 'ready', refreshing: false, stale: false } as const;
    draw({ ...state, data: completeOffice(answered) });
    const whole = document.body.textContent;
    expect(whole).toContain('Vacant since Sep 30, 2026');
    draw({ ...state, data: answered });
    expect(document.body.textContent).toBe(whole);
  });

  it('Run is in the bar', () => {
    setViewport(...COMPACT);
    const onRun = vi.fn();
    const data = dataOf(fixtures.officeReady);
    draw(readyWith({ actions: { ...data.actions, onRun } }));
    // Run and Follow, in that order, in the bar under the page; Save stands with Share on the hero.
    const bar = screen.getByTestId('office.actions');
    const run = screen.getByTestId('office.run-button');
    expect(within(bar).getAllByRole('button')).toEqual([
      run,
      screen.getByTestId('office.follow-button'),
    ]);
    expect(nameOf(run)).toBe('Run for this office');
    expect(run.getAttribute('aria-disabled')).not.toBe('true');
    expect(nameOf(screen.getByTestId('office.follow-button'))).toBe('Follow');
    const save = screen.getByTestId('office.bookmark-button');
    expect(nameOf(save)).toBe('Bookmark');
    expect(screen.getByTestId('office.hero').contains(save)).toBe(true);
    // The bar is no part of the page's scroll area, and no action card stands beside the page.
    expect(sectionOfOrNull(bar)).toBeNull();
    expect(screen.queryByTestId('office.action-card')).toBeNull();
    fireEvent.click(run);
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it('Run in the action card', () => {
    setViewport(...EXPANDED);
    const onRun = vi.fn();
    const data = dataOf(fixtures.officeReady);
    draw(readyWith({ actions: { ...data.actions, onRun } }));
    // The stacked row in the right column's card is the page's only action row: no bar stands under it.
    const card = screen.getByTestId('office.action-card');
    expect(screen.getAllByTestId('office.actions')).toHaveLength(1);
    const run = within(card).getByTestId('office.run-button');
    expect(within(within(card).getByTestId('office.actions')).getAllByRole('button')).toEqual([
      run,
      within(card).getByTestId('office.follow-button'),
    ]);
    expect(nameOf(run)).toBe('Run for this office');
    expect(run.textContent).toBe('Run for this office');
    fireEvent.click(run);
    expect(onRun).toHaveBeenCalledTimes(1);
    setViewport(...COMPACT);
  });

  it('the action card takes no focus before it has its place', () => {
    setViewport(...EXPANDED);
    drawUnplaced(fixtures.officeReady);
    expect(screen.queryByRole('button', { name: 'Run for this office' })).toBeNull();
    draw(fixtures.officeReady);
    expect(screen.getByRole('button', { name: 'Run for this office' })).toBeTruthy();
    setViewport(...COMPACT);
  });

  it('Run before filing opens', () => {
    setViewport(...COMPACT);
    const onRun = vi.fn();
    const data = dataOf(fixtures.officeNotOpenYet);
    draw({
      status: 'ready',
      data: { ...data, actions: { ...data.actions, onRun } },
      refreshing: false,
      stale: false,
    });
    // Run can be taken before the window opens (D-514): the accent button, never a reason.
    const run = screen.getByTestId('office.run-button');
    expect(run.getAttribute('aria-disabled')).not.toBe('true');
    expect(run.textContent).toBe('Run for this office');
    expect(nameOf(run)).toBe('Run for this office');
    fireEvent.click(run);
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it('Run cannot be taken', () => {
    const reasons = [
      ['officeClosed', 'Filing closed'],
      ['officeNoElection', 'No date yet'],
      ['officeNoDateWindow', 'No date yet'],
      ['officePlaceholder', 'No filing details yet'],
      ['officeRetired', 'No longer listed'],
      ['officeEnded', 'Government ended'],
    ] as const satisfies readonly (readonly [keyof typeof fixtures, string])[];
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, reason] of reasons) {
        const onRun = vi.fn();
        const fixture = FIXTURES[name];
        if (fixture === undefined) {
          throw new Error(`no fixture named ${name}`);
        }
        const data = dataOf(fixture);
        draw({
          status: 'ready',
          data: { ...data, actions: { ...data.actions, onRun } },
          refreshing: false,
          stale: false,
        });
        // Never hidden: a disabled button in Run's slot whose words are the reason.
        const run = screen.getByTestId('office.run-button');
        const where = `${name} at ${String(viewport[0])}`;
        expect(run.textContent, where).toBe(reason);
        expect(run.getAttribute('aria-disabled'), where).toBe('true');
        expect(nameOf(run), where).toBe(`${reason}. Run for this office`);
        fireEvent.click(run);
        expect(onRun, where).not.toHaveBeenCalled();
        // Its neighbours keep their places beside it, but for an office whose government has ended.
        const buttons = within(screen.getByTestId('office.actions')).getAllByRole('button');
        expect(buttons, where).toEqual(
          name === 'officeEnded' ? [run] : [run, screen.getByTestId('office.follow-button')],
        );
      }
    }
    setViewport(...COMPACT);
  });

  it('a runner sees Running', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const onRun = vi.fn();
      const data = dataOf(fixtures.officeRunning);
      draw({
        status: 'ready',
        data: { ...data, actions: { ...data.actions, onRun } },
        refreshing: false,
        stale: false,
      });
      const run = screen.getByTestId('office.run-button');
      const where = String(viewport[0]);
      expect(run.textContent, where).toBe('Running');
      expect(run.getAttribute('aria-pressed'), where).toBe('true');
      expect(nameOf(run), where).toBe('Running. Run for this office');
      // The check of a done state, and the only icon Run ever carries.
      expect(run.querySelectorAll('path'), where).toHaveLength(1);
      // Its press opens the plan through the view-model.
      fireEvent.click(run);
      expect(onRun, where).toHaveBeenCalledTimes(1);
    }
    setViewport(...COMPACT);
  });

  it('declared runners', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeDeclaredRunners);
    const section = sectionOf(screen.getByRole('heading', { name: 'Who is running' }));
    // Both runners are counted in the head, though neither has filed.
    expect(runningHead()).toBe('Who is running2');
    const declared = within(section).getByTestId('office.declared-runners');
    // Nothing is said of the people who filed: none is on file.
    expect(section.textContent).not.toMatch(/filed/iu);
    // The head, then the two rows: everything a person only says of themselves is inside the one view.
    expect(within(declared).getByText("Says they're running")).toBeTruthy();
    expect(declared.firstElementChild?.textContent).toBe("Says they're running");
    const rows = [0, 1].map((index) =>
      within(declared).getByTestId(`office.declared-runner-${String(index)}`),
    );
    expect(within(section).queryByTestId('office.declared-runner-2')).toBeNull();
    for (const row of rows) {
      expect(within(row).getByText('Not verified')).toBeTruthy();
      // The row is one link to the account's page, and nothing else in it can be pressed.
      expect(row.getAttribute('role')).toBe('link');
      expect(within(row).queryAllByRole('link')).toEqual([]);
      expect(within(row).queryAllByRole('button')).toEqual([]);
    }
    expect(rows[0]?.textContent).toContain('Ames Fixture');
    expect(rows[0]?.textContent).toContain('test_ames');
    // An account with no name is shown by its handle.
    expect(rows[1]?.textContent).toContain('test_bell');
    expect(within(declared).queryByTestId('office.declared-show-all')).toBeNull();
    // Every other office of the fixtures has no such view at all.
    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.declared-runners')).toBeNull();
    expect(screen.queryByText("Says they're running")).toBeNull();
  });

  it('a claimed runner links to the person', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeCandidatesAndDeclared);
    const section = sectionOf(screen.getByRole('heading', { name: 'Who is running' }));
    expect(runningHead()).toBe('Who is running2');
    // Somebody filed: the sentence that says who did is not known is gone.
    expect(within(section).queryByText('Who has filed is not known yet.')).toBeNull();
    const runner = within(section).getByTestId('office.declared-runner-0');
    expect(runner.getAttribute('role') ?? runner.tagName.toLowerCase()).toMatch(/^(link|a)$/u);
    expect(runner.getAttribute('href')).toBe('/c/cruz-fixture');
    expect(runner.textContent).toContain('Cruz Fixture');
    expect(within(runner).getByText('Not verified')).toBeTruthy();
    // The filed candidate comes first, outside the view of the declared runners, with a filing's tag.
    const filed = within(section).getAllByRole('link')[0];
    expect(filed).not.toBe(runner);
    expect(filed === undefined ? false : follows(filed, runner)).toBe(true);
    expect(filed?.textContent).toContain('Filed');
    expect(filed?.textContent).not.toContain('Not verified');
    expect(screen.getByTestId('office.declared-runners').contains(filed ?? null)).toBe(false);
  });

  it("a declared runner's row links to the user's page", () => {
    setViewport(...COMPACT);
    draw(fixtures.officeDeclaredRunners);
    const declared = screen.getByTestId('office.declared-runners');
    expect(
      [0, 1].map((index) =>
        within(declared)
          .getByTestId(`office.declared-runner-${String(index)}`)
          .getAttribute('href'),
      ),
    ).toEqual(['/u/test_ames', '/u/test_bell']);
    // A runner whose account owns a person goes to that person's page.
    draw(fixtures.officeCandidatesAndDeclared);
    const runner = screen.getByTestId('office.declared-runner-0');
    expect(runner.getAttribute('role')).toBe('link');
    expect(runner.getAttribute('href')).toBe('/c/cruz-fixture');
  });

  it('a declared runner can be reported when signed in', () => {
    const onOpen = vi.fn();
    const data = dataOf(fixtures.officeDeclaredRunners);
    const [first, second] = data.declaredRunners.entries;
    if (first === undefined || second === undefined) throw new Error('two runners');
    const vm: OfficeViewModel = {
      status: 'ready',
      data: { ...data, report: { ...data.report, onOpen } },
      refreshing: false,
      stale: false,
    };
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      onOpen.mockClear();
      draw(vm);
      const declared = screen.getByTestId('office.declared-runners');
      const menus = within(declared).getAllByTestId('office.runner-menu');
      // One for each declared runner, named by the account, beside the row's link and not in it.
      expect(menus.map(nameOf)).toEqual(['Options for @test_ames', 'Options for @test_bell']);
      for (const [index, menu] of menus.entries()) {
        expect(menu.getAttribute('role')).toBe('button');
        const row = within(declared).getByTestId(`office.declared-runner-${String(index)}`);
        expect(row.contains(menu)).toBe(false);
        expect(follows(row, menu)).toBe(true);
      }
      // Closed, the menu draws no action.
      expect(screen.queryByTestId('office.runner-menu-items-report')).toBeNull();
      fireEvent.click(menus[1] ?? declared);
      const report = screen.getByTestId('office.runner-menu-items-report');
      expect(report.getAttribute('role')).toBe('menuitem');
      expect(nameOf(report)).toBe('Report');
      expect(screen.getAllByRole('menuitem')).toHaveLength(1);
      expect(onOpen).not.toHaveBeenCalled();
      fireEvent.click(report);
      // The report is on that runner's declaration, and on nothing else.
      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(onOpen).toHaveBeenLastCalledWith({ type: 'declaration', id: second.declaration.id });
      expect(second.declaration.id).not.toBe(first.declaration.id);
    }
    setViewport(...COMPACT);

    // A person who filed has no such menu: the office page with both kinds draws one, for the
    // declared runner.
    draw(fixtures.officeCandidatesAndDeclared);
    const section = sectionOf(screen.getByRole('heading', { name: 'Who is running' }));
    const all = within(section).getAllByTestId('office.runner-menu');
    expect(all).toHaveLength(1);
    expect(screen.getByTestId('office.declared-runners').contains(all[0] ?? null)).toBe(true);

    // A report is a write: shown from the cache with no connection, the button waits.
    draw({ ...vm, stale: true });
    for (const menu of screen.getAllByTestId('office.runner-menu')) {
      expect(nameOf(menu)).toBe('Needs a connection');
      fireEvent.click(menu);
    }
    expect(screen.queryByTestId('office.runner-menu-items-report')).toBeNull();
  });

  it('the report sheet opens on the runner chosen', () => {
    setViewport(...COMPACT);
    draw(runnerReported());
    // The sheet is the safety feature's own, drawn once by the page.
    expect(screen.getAllByRole('dialog').length).toBeGreaterThan(0);
    expect(screen.getByTestId('office.declared-runners')).toBeTruthy();
    draw(fixtures.officeDeclaredRunners);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a visitor sees no runner menu', () => {
    setViewport(...COMPACT);
    const data = dataOf(fixtures.officeDeclaredRunners);
    draw({
      status: 'ready',
      data: { ...data, signedIn: false },
      refreshing: false,
      stale: false,
    });
    const declared = screen.getByTestId('office.declared-runners');
    expect(within(declared).getAllByTestId(/^office\.declared-runner-\d+$/u)).toHaveLength(2);
    expect(screen.queryByTestId('office.runner-menu')).toBeNull();
    expect(within(declared).queryAllByRole('button')).toEqual([]);
    // The rows are still links.
    expect(within(declared).getAllByRole('link')).toHaveLength(2);
  });

  it('renders every candidate fixture', { timeout: 15_000 }, () => {
    const candidateFixtures = {
      officeCandidates: fixtures.officeCandidates,
      officeCandidatesCommittee: fixtures.officeCandidatesCommittee,
      officeCandidateNoDate: fixtures.officeCandidateNoDate,
      officeCandidatesShowAll: fixtures.officeCandidatesShowAll,
      officeCandidatesSignedOut: fixtures.officeCandidatesSignedOut,
    };
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(candidateFixtures)) {
        draw(vm);
        const section = sectionOf(screen.getByRole('heading', { name: 'Who is running' }));
        const rows = within(section).getAllByTestId('office.candidate-row');
        // One row for each candidacy sent, each a link to its person's page.
        const { entries } = dataOf(vm).candidates;
        expect(
          rows.map((row) => row.getAttribute('href')),
          name,
        ).toEqual(entries.map(({ candidacy }) => `/c/${candidacy.person.slug}`));
        expect(section.textContent, name).not.toContain('{{');
      }
    }
    setViewport(...COMPACT);
    // The line under each name: a dated filing, a committee, a filing with no date.
    draw(fixtures.officeCandidatesCommittee);
    const committee = screen.getByTestId('office.candidate-row');
    expect(nameOf(committee)).toBe('Fixture Candidate Park. Registered a campaign committee');
    expect(runningHead()).toBe('Who is running1');
    draw(fixtures.officeCandidateNoDate);
    expect(nameOf(screen.getByTestId('office.candidate-row'))).toBe(
      'Fixture Candidate Shaw. Filed',
    );
  });

  it('lists filed candidates before declared runners', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeCandidates);
      const section = sectionOf(screen.getByRole('heading', { name: 'Who is running' }));
      // Four people filed and one says so: all five are counted in the head.
      expect(runningHead()).toBe('Who is running5');
      const rows = within(section).getAllByTestId('office.candidate-row');
      expect(rows).toHaveLength(4);
      // In the order they were sent, each with how far the filing got. No source gives these four a
      // party, and the row says nothing of it.
      expect(rows.map(nameOf)).toEqual([
        'Fixture Candidate Lee. Filed Mar 2',
        'Fixture Candidate Ortiz. Qualified',
        'Fixture Candidate Park. Registered a campaign committee',
        'Fixture Candidate Reyes. No longer running',
      ]);
      const head = within(section).getByText("Says they're running");
      const declared = within(section).getByTestId('office.declared-runners');
      for (const row of rows) {
        expect(row.getAttribute('role')).toBe('link');
        expect(follows(row, head)).toBe(true);
        expect(declared.contains(row)).toBe(false);
        // A filing is never marked as a person's own word.
        expect(row.textContent).not.toContain('Not verified');
      }
      // The declared runner keeps its row under that head.
      const runner = within(declared).getByTestId('office.declared-runner-0');
      expect(follows(head, runner)).toBe(true);
      expect(within(runner).getByText('Not verified')).toBeTruthy();
      expect(within(section).queryByTestId('office.running-show-all')).toBeNull();
    }
    setViewport(...COMPACT);
  });

  it('offers show all', () => {
    setViewport(...COMPACT);
    const onShowAll = vi.fn();
    const data = dataOf(fixtures.officeCandidatesShowAll);
    expect(data.candidates.onShowAll).not.toBeNull();
    draw({
      status: 'ready',
      data: { ...data, candidates: { ...data.candidates, onShowAll } },
      refreshing: false,
      stale: false,
    });
    const section = sectionOf(screen.getByRole('heading', { name: 'Who is running' }));
    const all = within(section).getByTestId('office.running-show-all');
    expect(nameOf(all)).toBe('Show all 27');
    // Under the last person who filed, and over the people who only say they are running.
    const rows = within(section).getAllByTestId('office.candidate-row');
    expect(follows(rows.at(-1) ?? all, all)).toBe(true);
    expect(follows(all, within(section).getByTestId('office.declared-runners'))).toBe(true);
    expect(onShowAll).not.toHaveBeenCalled();
    fireEvent.click(all);
    expect(onShowAll).toHaveBeenCalledTimes(1);
    // With every candidacy on the page there is nothing more to show.
    draw(fixtures.officeCandidates);
    expect(screen.queryByTestId('office.running-show-all')).toBeNull();
  });

  it('the share icon opens the share menu', () => {
    const share = vi.fn();
    const onSelect = vi.fn();
    const onClose = vi.fn();
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      share.mockClear();
      onSelect.mockClear();
      draw(readyWith({ share }));
      const icon = screen.getByTestId('office.share');
      expect(icon.getAttribute('role')).toBe('button');
      expect(nameOf(icon)).toBe('Share');
      // It stands on the hero, in the bar's place for an action.
      expect(screen.getByTestId('office.hero').contains(icon)).toBe(true);
      expect(screen.queryByTestId('safety.share-menu-copy-link')).toBeNull();
      fireEvent.click(icon);
      expect(share).toHaveBeenCalledTimes(1);

      // The view-model opens the menu, with what this device offers.
      draw(
        readyWith({
          share,
          shareMenu: fixtureShareMenu({
            open: true,
            items: ['shareLink', 'copyLink'],
            onSelect,
            onClose,
          }),
        }),
      );
      expect(screen.getAllByRole('menuitem').map(nameOf)).toEqual(['Share link', 'Copy link']);
      fireEvent.click(screen.getByTestId('safety.share-menu-copy-link'));
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenLastCalledWith('copyLink');
    }
    setViewport(...COMPACT);
    // An office that cannot be shared has no icon.
    draw(readyWith({ share: null }));
    expect(screen.queryByTestId('office.share')).toBeNull();
  });

  it('six cells and Show more', () => {
    setViewport(...COMPACT);
    const onEndReached = vi.fn();
    const onRetryMore = vi.fn();
    const found = dataOf(fixtures.officePosts).posts;
    if (found === null) throw new Error('the fixture has posts');
    const withPosts = (status: typeof found.status): OfficeViewModel =>
      readyWith({ posts: { ...found, status, onEndReached, onRetryMore } });
    draw(withPosts('ready'));
    const width = COMPACT[0] - 2 * space.x4;
    const block = layOutPosts(width);
    // The block is the last of the page.
    expect(sectionOf(block).nextElementSibling).toBeNull();
    // One view holds the head, the grid and the button.
    expect(within(block).getByRole('heading', { level: 2, name: 'Posts' })).toBeTruthy();
    const grid = within(block).getByTestId('office.post-grid');
    const cells = within(grid).getAllByRole('link');
    expect(cells).toHaveLength(6);
    expect(cells.map((cell) => cell.getAttribute('data-testid'))).toEqual(
      found.items.map((cell) => `office.post-grid-${cell.post.id}`),
    );
    expect(cells.map((cell) => cell.getAttribute('href'))).toEqual(
      found.items.map((cell) => `/p/${cell.post.id}`),
    );
    for (const cell of cells) {
      expect(nameOf(cell)).toBe('Photo by Ames Fixture');
      // Nothing stands over a photo.
      expect(cell.textContent).toBe('');
      expect(cell.querySelector('svg')).toBeNull();
    }
    // The grid's box is as tall as its two rows, so the page scrolls and the grid does not.
    expect(grid.parentElement?.style.height).toBe(`${String(postGridHeight(6, width))}px`);
    expect(postGridHeight(6, width)).toBeGreaterThan(postGridHeight(3, width));
    expect(postGridHeight(4, width)).toBe(postGridHeight(6, width));
    expect(postGridHeight(7, width)).toBeGreaterThan(postGridHeight(6, width));
    const more = within(block).getByTestId('office.posts-more');
    expect(more.getAttribute('role')).toBe('button');
    expect(more.textContent).toBe('Show more');
    expect(follows(grid, more)).toBe(true);
    fireEvent.click(more);
    expect(onEndReached).toHaveBeenCalledTimes(1);

    // While the next ones load the button is busy and takes no press.
    draw(withPosts('loadingMore'));
    const busy = screen.getByTestId('office.posts-more');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(busy);
    expect(onEndReached).toHaveBeenCalledTimes(1);

    // After a page that failed, the same button asks for it again.
    draw(withPosts('moreFailed'));
    fireEvent.click(screen.getByTestId('office.posts-more'));
    expect(onRetryMore).toHaveBeenCalledTimes(1);
    expect(onEndReached).toHaveBeenCalledTimes(1);

    // With every post loaded there is nothing more to show.
    draw(withPosts('end'));
    layOutPosts(width);
    expect(screen.getByTestId('office.post-grid')).toBeTruthy();
    expect(screen.queryByTestId('office.posts-more')).toBeNull();
  });

  it('who was elected and does not hold the office yet stands under the holder', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeIncoming);
    const row = screen.getByTestId('office.incoming-1');
    expect(row.textContent).toContain('Fern Okafor');
    expect(row.textContent).toContain('Elected, term begins on Jan 5, 2027');
    expect(row.getAttribute('href')).toBeNull();
    const [holder] = screen.getAllByTestId(/^office\.holder-/u);
    if (holder === undefined) throw new Error('the fixture has a holder');
    expect(holder.compareDocumentPosition(row)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    // With nobody on file as the holder the block still stands for the winner.
    draw(fixtures.officeIncomingAlone);
    expect(screen.getByTestId('office.incoming-1').textContent).toContain('Fern Okafor');

    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.incoming-1')).toBeNull();
  });

  it('the people of the last ballot stand on the page until a result replaces them', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeLastBallot);
    const block = screen.getByTestId('office.last-ballot');
    expect(within(block).getByRole('heading', { name: 'On the ballot' })).toBeTruthy();
    expect(block.textContent).toContain(
      'The vote was on November 3, 2026. The results are not in yet.',
    );
    expect(screen.getAllByTestId('office.last-ballot-row')).toHaveLength(5);
    fireEvent.click(screen.getByTestId('office.last-ballot-show-all'));
    const rows = screen.getAllByTestId('office.last-ballot-row');
    expect(rows).toHaveLength(6);
    expect(rows[5]?.getAttribute('href')).toBe('/c/fixture-candidate-frye');
    // The next vote is a runoff that is held only where one is needed.
    const next = screen.getByTestId('office.next-date').textContent;
    expect(next).toContain('Runoff if one is needed');
    expect(next).toContain('December 1, 2026');

    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.last-ballot')).toBeNull();
  });

  it('the last ballot, the newest fact, stands above the results of older votes', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeLastBallot);
    const results = sectionOf(screen.getByTestId('office.detail-results'));
    expect(
      screen.getByTestId('office.last-ballot').compareDocumentPosition(results) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each(['wheel', 'keyDown', 'pointerDown'] as const)(
    'a page that lands on its results lets go on a %s of the person',
    (event) => {
      setViewport(...COMPACT);
      const taken = vi.fn();
      vi.mocked(useSectionLanding).mockReturnValue({ onPlaced: vi.fn(), onTaken: taken });
      draw(fixtures.officeLastBallot);
      fireEvent[event](screen.getByTestId('office.last-ballot'));
      expect(taken).toHaveBeenCalled();
      vi.mocked(useSectionLanding).mockReset();
    },
  );

  it('an address opens the part it names, which takes the focus and draws no ring round itself', () => {
    setViewport(...COMPACT);
    for (const [vm, part, drawn] of [
      [fixtures.officeReady, 'results', 'office.results'],
      [fixtures.officePresident, 'electoral', 'office.electoral'],
    ] as const) {
      cleanup();
      renderWithProviders(
        <NowOverrideContext.Provider value={NOW}>
          <OfficeScreenView vm={vm} section="results" />
        </NowOverrideContext.Provider>,
      );
      // The part is open from the first draw, and no other one is.
      expect(screen.getByTestId(drawn), part).toBeTruthy();
      expect(
        screen
          .getAllByTestId(/^office\.detail-/u)
          .filter((link) => link.getAttribute('aria-expanded') === 'true')
          .map((link) => link.getAttribute('data-testid')),
        part,
      ).toEqual([`office.detail-${part}`]);
      const target = screen.getByTestId(`office.detail-${part}`).closest('[tabindex="-1"]');
      expect(target, part).not.toBeNull();
      expect(target === null ? '' : getComputedStyle(target).outlineWidth, part).toBe('0px');
    }
    // While the last vote has no result, its ballot is what the address leads to, in the open.
    draw(fixtures.officeLastBallot);
    expect(
      screen.getByRole('heading', { name: 'On the ballot' }).closest('[tabindex="-1"]'),
    ).not.toBeNull();
  });

  it('a seat nobody is on file for is never said to be vacant, and a vacant one says since when', () => {
    const base = fixtures.officeNobodyKnown;
    if (base.status !== 'ready') throw new Error('the fixture is ready');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const seat = { ...base.data.office, title: 'Director, Division 3', seats: 1, bodySize: 5 };
      draw({ ...base, data: { ...base.data, office: seat } });
      // Nobody knows who holds it: the page says nothing of it.
      expect(screen.queryByTestId('office.open-seat')).toBeNull();
      expect(screen.queryByTestId('office.holders-not-known')).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Who holds it' })).toBeNull();
      expect(document.body.textContent).not.toMatch(/vacant|open seat|holder\b(?! )|who holds/iu);

      const office = { ...seat, holdersNotKnown: 0, openSeat: 'vacant' as const };
      draw({ ...base, data: { ...base.data, office } });
      const open = screen.getByTestId('office.open-seat');
      expect(open.textContent).toContain('Open seat');
      expect(open.textContent).toContain('seat is vacant');
      expect(screen.queryByRole('heading', { name: 'Who holds it' })).toBeNull();
    }
  });

  it('a seat without a name says why at the top, in the words of the fact alone', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeVacant);
      const seat = screen.getByTestId('office.open-seat');
      expect(seat.textContent).toContain('Vacant since Sep 30, 2026');
      expect(seat.textContent).not.toContain('Nov 10');
      // It is said once: no section repeats it, and nothing on it can be pressed.
      expect(screen.queryByTestId('office.unnamed-seats-1')).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Who holds it' })).toBeNull();
      expect(seat.getAttribute('role')).toBeNull();
    }
  });

  it('a reason this build has no words for opens no empty block', () => {
    setViewport(...COMPACT);
    const base = fixtures.officeVacant;
    if (base.status !== 'ready') throw new Error('The fixture is ready.');
    const [answer] = base.data.office.unnamedSeats ?? [];
    if (answer === undefined) throw new Error('The fixture has an answer.');
    const unnamedSeats = [{ ...answer, reason: 'on_leave' as typeof answer.reason }];
    draw({ ...base, data: { ...base.data, office: { ...base.data.office, unnamedSeats } } });
    expect(screen.queryByTestId('office.unnamed-seats-1')).toBeNull();
    expect(document.body.textContent).not.toMatch(/on.leave/iu);
    expect(screen.queryByRole('heading', { name: 'Who holds it' })).toBeNull();
  });

  it('a council names its first holders in one row, and says why a seat has no name', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeCouncilListed);
    // The people on file are not the whole council, so the row gives no number.
    const held = screen.getByTestId('office.held-by');
    expect(nameOf(held)).toMatch(/^Who holds it\. \S+ \S+, \S+ \S+, and \d+ more$/u);
    expect(
      screen.getAllByTestId(/^office\.unnamed-seats-/u).map((line) => line.textContent),
    ).toEqual([
      'Vacant since Sep 30, 2026 District 6',
      'No name was printed on the ballot District 7',
    ]);
    expect(screen.getByTestId('office.holders-not-known').textContent).toBe(
      '1 more holder not listed',
    );

    // A council of which every member is on file says how many there are, and shows four of them.
    draw(fixtures.officeCouncilFigures);
    const whole = screen.getByTestId('office.held-by');
    expect(nameOf(whole)).toMatch(/^30 officeholders\. /u);
    expect(screen.queryByTestId('office.holders-not-known')).toBeNull();
    expect(screen.getAllByTestId(/^office\.holder-/u)).toHaveLength(4);
    // The row leads to them all, and the section takes the focus.
    fireEvent.click(whole);
    const section = screen.getByRole('heading', { name: 'Who holds it' });
    expect(section.closest('[tabindex="-1"]')).toBe(document.activeElement);
  });

  it('a term that ended has its mark, and the official pages open outside', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeTermEnded);
    expect(screen.getByTestId('office.screen').textContent).toMatch(
      /· term ran to \S+ \d+, \d{4}/u,
    );
    openPart('contact');
    const page = screen.getByTestId('office.official-link-bodyPage');
    expect(nameOf(page)).toContain('Official page');
    expect(page.getAttribute('href')).toBe('https://www.wrentown.example/select-board');
    const contact = screen.getByTestId('office.official-link-contact');
    expect(nameOf(contact)).toContain('Contact the town');
    expect(contact.getAttribute('href')).toBe('https://www.wrentown.example/contact');
    expect(contact.getAttribute('target')).toBe('_blank');
    expect(contact.getAttribute('rel')).toContain('noopener');

    draw(fixtures.officeHoldersNotKnown);
    expect(screen.getByTestId('office.holders-not-known').textContent).toBe(
      '2 more holders not listed',
    );
    expect(screen.queryByTestId('office.official-link-contact')).toBeNull();

    // An office with neither a link nor a contact has no such part.
    draw(fixtures.officeReady);
    expect(partsOf()).not.toContain('contact');
  });

  it('the contact points are the last part of the page, and name nobody', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeContactPoints);
    expect(partsOf().at(-1)).toBe('contact');
    expect(screen.queryByTestId('office.contact')).toBeNull();
    const block = openPart('contact');
    expect(within(block).getByTestId('office.contact')).toBeTruthy();
    // Nobody who holds the office or runs for it is named in the block.
    for (const { holder } of dataOf(fixtures.officeContactPoints).officeholders) {
      expect(block.textContent).not.toContain(holder.person.name);
    }
  });

  it('a number is text to copy with a button that calls, a mailbox one that writes', async () => {
    setViewport(...COMPACT);
    const opened: string[] = [];
    const data = dataOf(fixtures.officeContactPoints);
    let outcome: 'opened' | 'failed' = 'opened';
    const vm: OfficeViewModel = {
      status: 'ready',
      refreshing: false,
      stale: false,
      data: {
        ...data,
        onOpenContact: (target) => {
          opened.push(target.kind);
          return Promise.resolve(outcome);
        },
      },
    };
    cleanup();
    renderWithProviders(
      <NowOverrideContext.Provider value={NOW}>
        <ToastHost>
          <OfficeScreenView vm={vm} />
        </ToastHost>
      </NowOverrideContext.Provider>,
    );
    openPart('contact');
    const row = screen.getByTestId('office.contact-phone-1');
    expect(row.getAttribute('role')).toBe('listitem');
    const number = within(row).getByText('(336) 555-7001');
    expect(getComputedStyle(number).userSelect).not.toBe('none');
    const call = screen.getByTestId('office.contact-open-phone-1');
    expect(nameOf(call)).toBe('Call Council office, 336 555 7001');
    expect(call.getAttribute('role')).toBe('button');
    fireEvent.click(call);
    const write = screen.getByTestId('office.contact-open-office-mailbox-1');
    expect(nameOf(write)).toBe("Email Clerk's office, clerk@wrentown.example");
    fireEvent.click(write);
    expect(opened).toEqual(['phone', 'office_mailbox']);
    const page = screen.getByTestId('office.contact-open-contact-page-1');
    expect(page.getAttribute('href')).toBe('https://www.wrentown.example/contact');
    expect(page.getAttribute('target')).toBe('_blank');
    // An address has nothing to press.
    expect(
      within(screen.getByTestId('office.contact-postal-address-1')).queryByRole('button'),
    ).toBeNull();

    await act(async () => Promise.resolve());
    expect(screen.queryByText(/No app on this device/u)).toBeNull();
    outcome = 'failed';
    fireEvent.click(call);
    expect(await screen.findByText(/No app on this device can open this/u)).toBeTruthy();
  });

  it('a few contacts stand open, and one button shows the rest', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeContactPoints);
    openPart('contact');
    const rows = (): number =>
      within(screen.getByTestId('office.contact')).getAllByRole('listitem').length;
    expect(rows()).toBe(4);
    const more = screen.getByTestId('office.contact-show-all');
    expect(nameOf(more)).toBe('Show all 8 contacts');
    fireEvent.click(more);
    expect(rows()).toBe(8);
    expect(screen.getByTestId('office.contact-phone-2').textContent).toMatch(
      /Part of the town governmentCall$/u,
    );
    expect(nameOf(more)).toBe('Show fewer contacts');
    fireEvent.click(more);
    expect(rows()).toBe(4);
    draw(fixtures.officeContactPhoneOnly);
    openPart('contact');
    expect(rows()).toBe(1);
    expect(screen.queryByTestId('office.contact-show-all')).toBeNull();
  });

  it('an office with no contact on file has no such part, and says nothing of it', () => {
    setViewport(...COMPACT);
    for (const vm of [fixtures.officeContactNotKnown, fixtures.officeReady]) {
      draw(vm);
      expect(partsOf()).not.toContain('contact');
      expect(document.body.textContent).not.toMatch(/contact|reach this office/iu);
    }
  });

  it("the government's contact page stands in the contact block and nowhere else", () => {
    setViewport(...COMPACT);
    const vm = fixtures.officeTermEnded;
    if (vm.status !== 'ready') throw new Error('the fixture is ready');
    draw({ ...vm, data: { ...vm.data, contact: { groups: [] } } });
    openPart('contact');
    expect(screen.queryByTestId('office.official-link-contact')).toBeNull();
    expect(screen.getByTestId('office.official-link-bodyPage')).toBeTruthy();
    expect(nameOf(screen.getByTestId('office.contact-open-contact-page-1'))).toContain(
      'Contact the town',
    );
    // With that page alone no other link is left.
    const { office } = vm.data;
    draw({
      ...vm,
      data: { ...vm.data, contact: { groups: [] }, office: { ...office, bodyPageUrl: null } },
    });
    openPart('contact');
    expect(screen.queryByTestId('office.official-link-bodyPage')).toBeNull();
  });

  it('no posts block when there are none', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    expect(dataOf(fixtures.officeReady).posts).toBeNull();
    expect(screen.queryByTestId('office.posts')).toBeNull();
    expect(screen.queryByTestId('office.posts-more')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Posts' })).toBeNull();
    // A list that came back empty draws no head either.
    const found = dataOf(fixtures.officePosts).posts;
    if (found === null) throw new Error('the fixture has posts');
    draw(readyWith({ posts: { ...found, items: [], status: 'end' } }));
    expect(screen.queryByTestId('office.posts')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Posts' })).toBeNull();
  });

  it('show all', () => {
    setViewport(...COMPACT);
    const onShowAll = vi.fn();
    const data = dataOf(fixtures.officeDeclaredRunnersMany);
    draw({
      status: 'ready',
      data: { ...data, declaredRunners: { ...data.declaredRunners, onShowAll } },
      refreshing: false,
      stale: false,
    });
    const declared = screen.getByTestId('office.declared-runners');
    expect(within(declared).getAllByText('Not verified')).toHaveLength(20);
    expect(within(declared).getByTestId('office.declared-runner-19')).toBeTruthy();
    expect(within(declared).queryByTestId('office.declared-runner-20')).toBeNull();
    // The head counts everyone, not the rows drawn.
    expect(runningHead()).toBe('Who is running23');
    const showAll = within(declared).getByTestId('office.declared-show-all');
    expect(showAll.textContent).toBe('Show all 23');
    expect(follows(within(declared).getByTestId('office.declared-runner-19'), showAll)).toBe(true);
    fireEvent.click(showAll);
    expect(onShowAll).toHaveBeenCalledTimes(1);
  });

  it('the two actions call the view-model', () => {
    setViewport(...COMPACT);
    const onToggleFollow = vi.fn();
    const onToggleBookmark = vi.fn();
    const data = dataOf(fixtures.officeReady);
    draw({
      ...fixtures.officeReady,
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, actions: { ...data.actions, onToggleFollow, onToggleBookmark } },
    });
    fireEvent.click(screen.getByTestId('office.follow-button'));
    fireEvent.click(screen.getByTestId('office.bookmark-button'));
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    expect(onToggleBookmark).toHaveBeenCalledTimes(1);
  });

  it('the first answers stand in the open, and everything else behind its section link', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    // Who holds it, then the next date, then what the office is: one holder is said once.
    const now = screen.getByTestId('office.now');
    const [holder] = dataOf(fixtures.officeReady).office.officeholders;
    const row = within(now).getByTestId(`office.holder-${holder?.person.id ?? ''}`);
    const date = within(now).getByTestId('office.next-date');
    expect(follows(row, date)).toBe(true);
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'About this office',
      'More about this office',
    ]);
    // The pay and the term are the two figures of the page.
    expect(
      screen.getAllByTestId(/^office\.field-/u).map((each) => each.getAttribute('data-testid')),
    ).toEqual(['office.field-payAmountCents', 'office.field-termYears']);
    expect(partsOf()).toEqual(['results', 'pay', 'controls', 'lean', 'where']);
    // Each is one button with its state, and opens under itself.
    for (const id of partsOf()) {
      const link = screen.getByTestId(`office.detail-${id}`);
      expect(link.getAttribute('role'), id).toBe('button');
      expect(link.getAttribute('aria-expanded'), id).toBe('false');
      fireEvent.click(link);
      expect(link.getAttribute('aria-expanded'), id).toBe('true');
      fireEvent.click(link);
      expect(link.getAttribute('aria-expanded'), id).toBe('false');
    }
    // The board's part is there for a board alone, with what it says at a glance.
    draw(fixtures.officeBoard);
    expect(partsOf()).toContain('board');
    expect(nameOf(screen.getByTestId('office.detail-board'))).toContain('3 of 7 seats are up');
    openPart('board');
    expect(screen.getByTestId('office.field-seatsUpNext').textContent).toContain(
      '3 of 7 seats are up',
    );
  });

  it('the results and the lean stand in their parts, with no score, no time and no cost', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    expect(nameOf(screen.getByTestId('office.detail-results'))).toMatch(/^Results\. 2024 general/u);
    openAll();
    // The table: a caption, its columns, and a row a result, newest first.
    const table = screen.getByTestId('office.results');
    expect(table.textContent).toContain('2024 general');
    expect(table.textContent).toContain('Nobody else ran');
    expect(table.textContent).not.toContain('Unofficial');
    expect(
      follows(within(table).getByText('2024 general'), within(table).getByText('2020 general')),
    ).toBe(true);

    // The lean is read as one sentence, and the general election decides this seat.
    expect(nameOf(screen.getByTestId('office.lean'))).toBe('How the district votes: D+4.');
    expect(screen.queryByTestId('office.lean-primary-decides')).toBeNull();

    expect(document.body.textContent).not.toMatch(
      /\bease\b|of 100|1,150|6,950|cost to run|entrenched/iu,
    );
  });

  it('the map card opens the place on the map', () => {
    setViewport(...COMPACT);
    const onOpen = vi.fn<() => void>();
    const data = dataOf(fixtures.officeReady);
    draw(readyWith({ where: { ...data.where, onOpen } }));
    openPart('where');
    const map = screen.getByTestId('office.mini-map');
    // One target: the place and its level, then what pressing it does.
    expect(map.getAttribute('role')).toBe('button');
    expect(nameOf(map)).toBe('Fixture Wren County. County. Show Fixture Wren County on the map');
    expect(screen.getByTestId('office.mini-map-frame').style.height).toBe(
      `${String(size.mapCard)}px`,
    );
    fireEvent.click(map);
    expect(onOpen).toHaveBeenCalledTimes(1);

    // A place with no map to open is a picture, not a target.
    draw(readyWith({ where: { ...data.where, onOpen: null } }));
    openPart('where');
    const still = screen.getByTestId('office.mini-map');
    expect(still.getAttribute('role')).not.toBe('button');
    expect(still.closest('a')).toBeNull();
  });

  it('the map stands under the action card on a wide window, else behind its section link', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      const where = String(viewport[0]);
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeReady);
      const wide = viewport === EXPANDED;
      expect(partsOf().includes('where'), where).toBe(!wide);
      expect(screen.queryAllByTestId('office.mini-map'), where).toHaveLength(wide ? 1 : 0);
      if (!wide) {
        openPart('where');
        expect(screen.getAllByTestId('office.mini-map'), where).toHaveLength(1);
        continue;
      }
      const map = screen.getByTestId('office.mini-map');
      // It is read and reached after the actions and before the first answers.
      expect(follows(screen.getByTestId('office.run-button'), map)).toBe(true);
      expect(follows(map, screen.getByTestId('office.now'))).toBe(true);
      expect(screen.getByTestId('office.action-card').contains(map)).toBe(false);
      expect(screen.getByTestId('office.mini-map-frame').style.height).toBe(
        `${String(size.mapCardWide)}px`,
      );
    }
    setViewport(...COMPACT);
  });

  it("the map's credits stand from the first draw on, before there is a map", () => {
    const { where } = dataOf(fixtures.officeReady);
    expect(where.outline).not.toBeNull();
    draw(readyWith({ where }));
    openPart('where');
    const credit = screen.getByTestId('office.mini-map-credit');
    expect(within(credit).getAllByRole('link')).toHaveLength(3);
    // With no shape there is no map to come, and nothing to credit.
    draw(readyWith({ where: { ...where, outline: null } }));
    openPart('where');
    expect(screen.queryByText('Map data')).toBeNull();
  });

  it("an open part keeps a target's room under the credits of its map", () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    openPart('where');
    let part = screen.getByTestId('office.mini-map').parentElement;
    while (part !== null && part.style.paddingBottom === '') part = part.parentElement;
    // A credit's target ends 20 under its words (the map's own test holds it).
    expect(parseFloat(part?.style.paddingBottom ?? '0')).toBeGreaterThanOrEqual(20);
  });

  it("the members line leaves the last line of the credits its target's room", () => {
    setViewport(...COMPACT);
    const { where } = dataOf(fixtures.officeMembersOnly);
    draw(fixtures.officeMembersOnly);
    openPart('where');
    const said = english('office:electorate.members');
    const roomOver = (): string | undefined =>
      screen.getByText(said).parentElement?.style.marginTop;
    // A credit's target ends 20 under its words (the map's own test holds it).
    expect(roomOver()).toBe('20px');
    // With no shape there is no map to come and no credit to press.
    draw({
      ...fixtures.officeMembersOnly,
      data: { ...dataOf(fixtures.officeMembersOnly), where: { ...where, outline: null } },
    } as OfficeViewModel);
    openPart('where');
    expect(roomOver()).toBe('8px');
  });

  it('the primary decides, and nobody is called hard to beat', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePrimaryDecides);
    openPart('lean');
    const notice = screen.getByTestId('office.lean-primary-decides');
    expect(notice.textContent).toBe('The primary decides this one.');
    expect(sectionOf(notice)).toBe(sectionOf(screen.getByTestId('office.lean')));
    expect(nameOf(screen.getByTestId('office.lean'))).toBe('How the district votes: D+17.');

    draw(fixtures.officeEntrenched);
    expect(document.body.textContent).not.toMatch(/entrenched/iu);
    // Nobody else ran in either of the elections on record.
    openPart('results');
    expect(
      within(screen.getByTestId('office.results')).getAllByText('Nobody else ran'),
    ).toHaveLength(2);
  });

  it('officeShareDialog renders the overlay titled for an office', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const onConfirm = vi.fn();
      const flow = dataOf(fixtures.officeShareDialog).repostFlow;
      if (flow === null) throw new Error('the fixture has no share dialog');
      draw(readyWith({ repostFlow: { ...flow, onConfirm } }));
      const dialog = screen.getByRole('dialog', { name: 'Share this office with your followers?' });
      expect(dialog).toBe(screen.getByTestId('post.repost-dialog'));
      expect(within(dialog).getByLabelText('Add a line (optional)')).toBe(
        screen.getByTestId('post.repost-note'),
      );
      expect(
        within(dialog)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['Cancel', 'Share']);
      fireEvent.click(screen.getByTestId('post.repost-confirm'));
      expect(onConfirm).toHaveBeenCalledWith(null);
      // Closed, the page draws no dialog.
      draw(fixtures.officeReady);
      expect(screen.queryByTestId('post.repost-dialog')).toBeNull();
    }
    setViewport(...COMPACT);
  });

  it('officeShareMenu shows Share with your followers and Send in a message', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const onFollowers = vi.fn();
      const menu = dataOf(fixtures.officeShareMenu).shareMenu;
      draw(
        readyWith({
          shareMenu: {
            ...menu,
            extraItems: menu.extraItems.map((item) =>
              item.id === 'shareToFollowers' ? { ...item, onSelect: onFollowers } : item,
            ),
          },
        }),
      );
      // The device's own rows first, then the two an office adds.
      expect(screen.getAllByRole('menuitem').map(nameOf)).toEqual([
        'Share image',
        'Share link',
        'Copy link',
        'Download image',
        'Share with your followers',
        'Send in a message',
      ]);
      expect(screen.queryByTestId('safety.share-menu-repost')).toBeNull();
      expect(screen.getByTestId('safety.share-menu-send-in-message')).toBeTruthy();
      fireEvent.click(screen.getByTestId('safety.share-menu-share-to-followers'));
      expect(onFollowers).toHaveBeenCalledTimes(1);
    }
    setViewport(...COMPACT);
  });

  it('officeLoggedOut renders no overlay', () => {
    setViewport(...COMPACT);
    expect(dataOf(fixtures.officeSignedOut).repostFlow).toBeNull();
    draw(fixtures.officeSignedOut);
    expect(screen.queryByTestId('post.repost-dialog')).toBeNull();
    expect(screen.queryByTestId('post.repost-note')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['beside the action card', ...EXPANDED],
    ['in a window with no room to spare beside the content', 700, 900],
  ])('%s the page leaves a focus ring its room', (_where, width, height) => {
    setViewport(width, height);
    draw(fixtures.officeRecordComplete);
    // The page's scroll area cuts off what leaves it, and a section link stands at the content's
    // own edge.
    let area: HTMLElement | null = screen.getByTestId('office.detail-results');
    while (area !== null && window.getComputedStyle(area).overflowY !== 'auto') {
      area = area.parentElement;
    }
    const content = area?.firstElementChild ?? null;
    if (area === null || content === null) {
      throw new Error('the page stands in no scroll area');
    }
    const ring = rule.focus + rule.focusGap;
    const reach = window.getComputedStyle(area);
    const column = content.lastElementChild;
    if (column === null) {
      throw new Error('the page has a column of blocks');
    }
    // The scroll area and the column in it: together they keep a ring's room at each side.
    const room = window.getComputedStyle(content);
    const inner = window.getComputedStyle(column);
    const roomOf = (side: 'paddingLeft' | 'paddingRight'): number =>
      Number.parseFloat(room[side] || '0') + Number.parseFloat(inner[side] || '0');
    expect(roomOf('paddingLeft')).toBeGreaterThanOrEqual(ring);
    expect(roomOf('paddingRight')).toBeGreaterThanOrEqual(ring);
    // The area reaches out at both sides alike, never short of its frame.
    expect(Number.parseFloat(reach.marginLeft)).toBeLessThanOrEqual(-ring);
    expect(reach.marginRight).toBe(reach.marginLeft);
    setViewport(...COMPACT);
  });

  it('expanded layout', () => {
    setViewport(...EXPANDED);
    draw(fixtures.officeReady);
    const card = screen.getByTestId('office.action-card');
    // The stacked row is the page's only action row: no bar stands under the content.
    expect(screen.getAllByTestId('office.actions')).toHaveLength(1);
    expect(within(card).getByTestId('office.actions')).toBeTruthy();
    expect(within(card).getByTestId('office.follow-button')).toBeTruthy();
    expect(nameOf(within(card).getByTestId('office.run-button'))).toBe('Run for this office');
    // The card is the actions and nothing else: the date stands once, at the top of the page.
    expect(within(card).getAllByRole('button')).toHaveLength(2);
    expect(card.textContent).not.toMatch(/\d/u);
    expect(screen.getAllByText(/Nov 27/u)).toHaveLength(1);

    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.action-card')).toBeNull();
    expect(screen.getAllByTestId('office.actions')).toHaveLength(1);
  });

  it('the hero is text, read in the order it is drawn', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    const hero = screen.getByTestId('office.hero');
    // The office is the page's heading, on the hero; the bar on it keeps its way back.
    const heading = within(hero).getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('County Treasurer');
    expect(within(hero).getByTestId('shell.app-bar-back')).toBeTruthy();
    expect(hero.getAttribute('role')).toBeNull();
    expect(hero.textContent).toContain('Property taxes');
    expect(hero.textContent).toContain('Fixture Wren County, ZZ');
    // What the office is and where, and nothing more: the dates stand under it.
    expect(hero.textContent).not.toMatch(/\d/u);
    // The drawing beside the title is skipped by a screen reader: the words say the office.
    const drawing = heading.parentElement?.parentElement?.querySelector('svg');
    expect(drawing?.closest('[aria-hidden="true"]')).not.toBeNull();

    // Who holds it and the one date that comes next, over its edge.
    const now = screen.getByTestId('office.now');
    expect(follows(hero, now)).toBe(true);
    expect(now.textContent).toContain('Carol Wynn');
    expect(now.textContent).toContain('In office since 2019');
    const date = within(now).getByTestId('office.next-date-live');
    expect(date.textContent).toContain('Filing closes');
    expect(date.textContent).toContain('Fri, Nov 27');
    expect(date.textContent).toContain('12');
    expect(date.textContent).toContain('days left');
    expect(date.textContent.replaceAll('\u00a0', ' ')).toContain('General election, Apr 6, 2027');

    // Nothing known: the hero stands alone, with nothing on its edge.
    draw(fixtures.officeAllUnknown);
    expect(screen.getByTestId('office.hero').textContent).toContain('County Treasurer');
    expect(screen.queryByTestId('office.now')).toBeNull();
  });

  it('the hero grows with its text at 130%, and what stands on its edge moves down with it', () => {
    setViewport(360, 740);
    draw(fixtures.officeTextScale, { textScale: 1.3 });
    // The hero itself, inside the block a card's transition lands on.
    const hero = screen.getByTestId('office.hero-surface');
    expect(screen.getByTestId('office.hero').contains(hero)).toBe(true);
    const [surface, overlap] = [hero.children[0], screen.getByTestId('office.now')];
    if (!(surface instanceof HTMLElement)) {
      throw new Error('the hero has a surface');
    }
    // The title is drawn at 130%, whole: nothing holds the hero to a height or cuts a line.
    const heading = within(surface).getByRole('heading', { level: 1 });
    expect(Number.parseFloat(heading.style.fontSize)).toBeCloseTo(typeRoles.title.size * 1.3, 5);
    for (let box: HTMLElement | null = heading; box !== null && box !== hero;) {
      expect(box.style.height).toBe('');
      expect(box.style.maxHeight).toBe('');
      box = box.parentElement;
    }
    // At large text the drawing's plate stands above the title, which has the whole measure.
    const stack = heading.parentElement?.parentElement;
    expect(stack?.style.flexDirection).toBe('column-reverse');
    expect(stack?.querySelector('svg')).not.toBeNull();
    // The first answers follow the gradient in the page's flow and ride up over its edge by the overlap:
    // as the hero grows, they move down with it.
    expect(overlap.style.position).not.toBe('absolute');
    expect(overlap.style.marginTop).toBe(`-${String(size.heroOverlap)}px`);
    expect(within(overlap).getByTestId('office.next-date-live')).toBeTruthy();
    expect(surface.contains(screen.getByTestId('office.next-date-live'))).toBe(false);
  });

  it('the holder is one link that says the whole name, and a holder with no row is named in its place', () => {
    const name = 'Carolina Wynn-Abernathy Featherstonehaugh de las Montgomerie';
    const [first] = dataOf(fixtures.officeLongName).office.officeholders;
    for (const { viewport, textScale } of [
      { viewport: [360, 740], textScale: 1 },
      { viewport: [360, 740], textScale: 1.3 },
      { viewport: [430, 932], textScale: 1.3 },
      { viewport: EXPANDED, textScale: 1 },
    ] as const) {
      const where = `${String(viewport[0])} at ${String(textScale)}`;
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeLongName, { textScale });
      const holder = screen.getByTestId(`office.holder-${first?.person.id ?? ''}`);
      expect(holder.getAttribute('role'), where).toBe('link');
      expect(holder.getAttribute('href'), where).toMatch(/^\/c\//u);
      expect(nameOf(holder), where).toBe(`${name}. In office since 2019 · Democratic`);
      expect(screen.queryByTestId('office.open-seat'), where).toBeNull();
    }

    // A holder the page has no person row for is named in its place, with no avatar and no
    // link, and the words wrap too.
    setViewport(360, 740);
    draw(
      {
        status: 'ready',
        refreshing: false,
        stale: false,
        data: { ...dataOf(fixtures.officeLongName), officeholders: [] },
      },
      { textScale: 1.3 },
    );
    const plain = within(screen.getByTestId('office.now')).getByTestId('office.open-seat');
    expect(plain.getAttribute('role')).toBeNull();
    expect(plain.getAttribute('href')).toBeNull();
    for (const words of [name, 'Current holder'].map((each) => within(plain).getByText(each))) {
      const drawn = window.getComputedStyle(words);
      expect(drawn.webkitLineClamp).toBeFalsy();
      expect(drawn.textOverflow).not.toBe('ellipsis');
      expect(drawn.whiteSpace).not.toBe('nowrap');
    }
  });

  it("the holder's initials stand over its link, never in it", () => {
    setViewport(360, 740);
    draw(fixtures.officeReady);
    const [first] = dataOf(fixtures.officeReady).office.officeholders;
    const holder = screen.getByTestId(`office.holder-${first?.person.id ?? ''}`);
    expect(holder.getAttribute('role')).toBe('link');
    const wordsOf = (words: string): string =>
      words
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
    const walker = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    while (walker.nextNode() !== null) {
      parts.push(walker.currentNode.nodeValue ?? '');
    }
    // Every word the link prints is in its name, in the order it is drawn, from the first word on.
    const printed = wordsOf(parts.join(' '));
    expect(printed.startsWith('carol wynn')).toBe(true);
    expect(wordsOf(nameOf(holder))).toBe(printed);
    // The link keeps the avatar's room, empty, so the words stand where they stood.
    const discs = (inside: Element): HTMLElement[] =>
      [...inside.querySelectorAll<HTMLElement>('*')].filter(
        (part) =>
          part.style.width === `${String(size.avatar.sm)}px` &&
          part.style.height === `${String(size.avatar.sm)}px`,
      );
    expect(discs(holder)).toHaveLength(1);
    expect(discs(holder)[0]?.childElementCount).toBe(0);
    // The initials are drawn once, on the card and over the link: at the start of the card and the
    // middle of its height, passed through by a pointer and by a screen reader.
    const card = holder.parentElement;
    if (card === null) {
      throw new Error('the holder stands in a box');
    }
    const initials = within(card).getByText('CW');
    expect(holder.contains(initials)).toBe(false);
    let over: HTMLElement | null = initials;
    while (over !== null && !(over.style.top === '0px' && over.style.bottom === '0px')) {
      over = over.parentElement;
    }
    if (over === null) {
      throw new Error('the initials are drawn in the row, not over it');
    }
    expect(over.parentElement).toBe(card);
    expect(over.style.position).toBe('absolute');
    expect(over.style.left).toBe(`${String(space.rowPadding)}px`);
    expect(over.getAttribute('aria-hidden')).toBe('true');
    expect(window.getComputedStyle(over).pointerEvents).toBe('none');
    expect(discs(over)).toHaveLength(1);
  });

  it('the pay stands as a fact among facts, and grows with large text on a narrow phone', () => {
    setViewport(360, 740);
    const figure = (): HTMLElement =>
      within(screen.getByTestId('office.field-payAmountCents')).getByText('$52,900');
    draw(fixtures.officeTextScale);
    expect(Number.parseFloat(figure().style.fontSize)).toBe(typeRoles.heading.size);
    draw(fixtures.officeTextScale, { textScale: 1.3 });
    expect(Number.parseFloat(figure().style.fontSize)).toBeCloseTo(typeRoles.heading.size * 1.3, 5);
  });

  it('a notice stands only for what happened to the office, never for what is missing', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRetired);
    expect(screen.getByTestId('office.notice-retired')).toBeTruthy();
    for (const vm of [fixtures.officePlaceholder, fixtures.officeMinimal, fixtures.officeReady]) {
      draw(vm);
      expect(screen.queryByTestId(/^office\.notice-/u)).toBeNull();
    }
  });

  it('a government that ended: the day, the successor, and no run', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeEnded);
      const notice = screen.getByTestId('office.notice-ended');
      expect(notice.textContent).toContain(
        'This government ended on June 30, 2026. No one can run for this office.',
      );
      expect(notice.textContent).toContain('Its successor is Fixture Wren town, ZZ.');
      const successor = screen.getByTestId('office.notice-successor');
      expect(successor.textContent).toBe('See Select Board Member');
      expect(successor.getAttribute('href')).toBe('/office/select-board-member-wren-zz');
      expect(successor.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight).toBe(
        '44px',
      );
      expect(notice.textContent).not.toContain('wrentown.example');
      // One notice says it all: not that the office is unlisted, nor that a date is looked for.
      expect(screen.getAllByTestId(/^office\.notice-(ended|retired|no-election)$/u)).toHaveLength(
        1,
      );
      // The last holder and the results stay; what speaks of running does not.
      expect(screen.getByText('Who held it last')).toBeTruthy();
      expect(screen.queryByText('Who holds it')).toBeNull();
      expect(screen.getByText(/^Held the seat from 2019 until Jun 30, 2026/u)).toBeTruthy();
      expect(partsOf()).toContain('results');
      for (const gone of ['The deal', 'Filing', 'What it takes to win', 'How hard, how much']) {
        expect(screen.queryByText(gone), gone).toBeNull();
      }
      // Neither follow nor bookmark is offered.
      expect(screen.queryByTestId('office.follow-button')).toBeNull();
      expect(screen.queryByTestId('office.bookmark-button')).toBeNull();
    }
  });

  it('a government that ended: whoever follows, saved or runs can still undo it', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeEndedFollowed);
    expect(screen.getByTestId('office.run-button').textContent).toBe('Running');
    expect(screen.getByTestId('office.follow-button').textContent).toBe('Following');
    expect(screen.getByTestId('office.bookmark-button')).toBeTruthy();
  });

  it('an ended office names who held it last, and counts nobody it does not know', () => {
    setViewport(...COMPACT);
    const base = fixtures.officeEnded;
    if (base.status !== 'ready') throw new Error('the fixture is ready');
    const office = { ...base.data.office, seatsKnown: false, holdersNotKnown: 2 };
    draw({ ...base, data: { ...base.data, office } });
    expect(document.body.textContent).toContain('Held the seat from 2019 until Jun 30, 2026');
    expect(screen.queryByTestId('office.holders-not-known')).toBeNull();
    // With nobody on record there is no one to name last, so the block is not there.
    draw({
      ...base,
      data: { ...base.data, office: { ...office, officeholders: [] }, officeholders: [] },
    });
    expect(document.body.textContent).not.toContain('Who held it last');
  });

  it('a government that ended with no successor on record names none', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeEndedNoSuccessor);
    const notice = screen.getByTestId('office.notice-ended');
    expect(notice.textContent).toContain('This government ended on June 30, 2026.');
    expect(notice.textContent).not.toContain('successor');
    expect(screen.queryByTestId('office.notice-successor')).toBeNull();
  });

  it('an office whose law leaves the day open says when in the year', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeNoDateWindow);
      const next = screen.getByTestId('office.next-date').textContent;
      expect(next).toContain('Next election');
      expect(next).toContain('Yearly election, usually in January or February');
      expect(screen.queryByTestId('office.notice-no-election')).toBeNull();
      expect(document.body.textContent).not.toMatch(/not known|looking for|shall be held/iu);
    }
  });

  it('a party seat filled at a caucus has no deadline', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePartySelection);
    expect(screen.getByText('Filled at a party caucus, not by filing.')).toBeTruthy();
    expect(screen.queryByTestId('office.next-date')).toBeNull();
  });

  it('not found', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeNotFound);
    expect(
      screen.getByRole('heading', { level: 1, name: "We can't find that office." }),
    ).toBeTruthy();
    const home = screen.getByTestId('office.not-found-action');
    expect(home.getAttribute('role') ?? home.tagName.toLowerCase()).toMatch(/^(link|a)$/u);
    expect(home.getAttribute('href')).toBe('/explore');
    expect(nameOf(home)).toBe('Explore offices');
    // The way on is a secondary button: it is not filled with the brand color.
    const brand = document.createElement('span');
    brand.style.color = color.light.brand;
    expect(
      home.querySelector<HTMLElement>('[style*="min-height"]')?.style.backgroundColor,
    ).not.toBe(brand.style.color);
    expect(screen.queryByTestId('office.actions')).toBeNull();
  });

  it('error and offline', () => {
    setViewport(...COMPACT);
    const onRetry = vi.fn();
    draw({ status: 'error', code: 'internal', onRetry });
    expect(screen.getByRole('heading', { level: 1, name: "This didn't load." })).toBeTruthy();
    expect(screen.getByTestId('office.screen').textContent).toContain(english('errors:internal'));
    fireEvent.click(screen.getByTestId('office.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    draw({ status: 'offline', onRetry });
    expect(screen.getByRole('heading', { level: 1, name: 'No connection.' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('office.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('loading', () => {
    for (const [width, height] of [COMPACT, EXPANDED]) {
      setViewport(width, height);
      draw(fixtures.officeLoading);
      const loading = screen.getByTestId('office.loading');
      // One busy bar to a screen reader, whatever the number of blocks.
      expect(within(loading).getAllByRole('progressbar')).toHaveLength(1);
      expect(screen.queryByTestId('office.follow-button')).toBeNull();
      expect(screen.queryByTestId('office.bookmark-button')).toBeNull();
      // No hero yet: its block is the first of the loading blocks, where a card's transition lands.
      expect(screen.queryByTestId('office.hero-surface')).toBeNull();
      expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
      const block = screen.getByTestId('office.hero');
      expect(loading.contains(block)).toBe(true);
      expect(within(block).getAllByRole('progressbar')).toHaveLength(1);
    }
    setViewport(...COMPACT);
  });
});

describe('the office in depth', () => {
  it('a term limit nobody but our own count found is not said', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeTermLimited);
    expect(document.body.textContent).not.toMatch(/our count|open seat|as many terms/iu);
  });

  it('a result row opens everyone who ran', { timeout: 15_000 }, () => {
    setViewport(...COMPACT);
    draw(fixtures.officeDepthReady);
    const [newest] = dataOf(fixtures.officeDepthReady).office.results;
    if (newest === undefined) {
      throw new Error('the fixture has a result');
    }
    openPart('results');
    // The turnout is a rate with its basis in words, in the result's own cell.
    expect(screen.getByTestId('office.result-turnout').textContent).toBe(
      '31.0% of registered voters',
    );
    const section = sectionOf(screen.getByTestId('office.results'));
    expect(section.textContent).toContain('Fixture Holder, Democratic');
    fireEvent.click(screen.getByTestId(`office.results-${newest.id}`));
    const sheet = screen.getByTestId('office.result-sheet');
    expect(
      within(sheet).getByRole('heading', { name: 'General election, November 5, 2024' }),
    ).toBeTruthy();
    const ran = within(sheet).getAllByTestId('office.result-people-row');
    expect(ran.map((row) => row.textContent.replaceAll(/\s+/gu, ' '))).toEqual([
      expect.stringContaining('Fixture Holder'),
      expect.stringContaining('Fixture Challenger'),
    ]);
    expect(ran[1]?.textContent).toContain('16,301 votes');
    expect(ran[1]?.textContent).toContain('47.2%');
    // The sheet is the race: no page it was read on, and no day it was checked.
    expect(sheet.textContent).not.toMatch(/checked|source|confiden/iu);
    expect(within(sheet).queryAllByRole('link')).toEqual([]);
  });

  it(
    'two seats of one day are told apart in the list and in the sheet',
    { timeout: 60_000 },
    () => {
      const [first] = dataOf(fixtures.officeResultSeats).office.results;
      for (const theme of ['light', 'dark'] as const) {
        for (const viewport of [
          [360, 740],
          [430, 932],
          [820, 1180],
          [1440, 900],
        ] as const) {
          cleanup();
          setViewport(viewport[0], viewport[1]);
          draw(fixtures.officeResultSeats, { theme });
          openPart('results');
          const table = screen.getByTestId('office.results');
          expect(
            within(table)
              .getAllByTestId('office.result-seat')
              .map((seat) => seat.textContent),
          ).toEqual(['Ward 1', 'Ward 2', 'Position 3, short term']);
          expect(table.textContent).not.toMatch(/ward-|chancellor/iu);
          fireEvent.click(screen.getByTestId(`office.results-${first?.id ?? ''}`));
          const sheet = screen.getByTestId('office.result-sheet');
          expect(within(sheet).getByTestId('office.result-sheet-seat').textContent).toBe('Ward 1');
          expect(within(sheet).getAllByTestId('office.result-people-row')).toHaveLength(2);
        }
      }
      // An office whose results name no seat has no such line.
      cleanup();
      draw(fixtures.officeReady);
      openPart('results');
      expect(screen.queryByTestId('office.result-seat')).toBeNull();
    },
  );

  it('a race that no vote decided says so, and never 0 votes', { timeout: 60_000 }, () => {
    const [declared, uncounted] = dataOf(fixtures.officeNoVoteHeld).office.results;
    const sentence = 'Only one person filed. The law declares the winner without a vote.';
    for (const theme of ['light', 'dark'] as const) {
      for (const viewport of [
        [360, 740],
        [430, 932],
        [820, 1180],
        [1440, 900],
      ] as const) {
        cleanup();
        setViewport(viewport[0], viewport[1]);
        draw(fixtures.officeNoVoteHeld, { theme });
        openPart('results');
        expect(screen.getByTestId('office.results').textContent).toContain('No vote held');
        fireEvent.click(screen.getByTestId(`office.results-${declared?.id ?? ''}`));
        const sheet = screen.getByTestId('office.result-sheet');
        expect(sheet.textContent).toContain(sentence);
        expect(sheet.textContent).toContain('Fixture Holder');
        expect(sheet.textContent).not.toMatch(/\b0 votes/u);
        expect(within(sheet).queryAllByRole('link')).toEqual([]);
      }
    }
    // Without the law on file the page does not say that no vote was held.
    cleanup();
    draw(fixtures.officeNoVoteHeld);
    openPart('results');
    fireEvent.click(screen.getByTestId(`office.results-${uncounted?.id ?? ''}`));
    const sheet = screen.getByTestId('office.result-sheet').textContent;
    expect(sheet).toContain('Fixture Holder');
    expect(sheet).not.toMatch(/nobody else ran|without a vote|not known|\b0 votes/iu);
  });

  it("the President's page says how it is won", { timeout: 15_000 }, () => {
    setViewport(...COMPACT);
    draw(fixtures.officePresident);
    expect(partsOf()[0]).toBe('electoral');
    expect(nameOf(screen.getByTestId('office.detail-electoral'))).toContain(
      '270 of 538 electoral votes win it.',
    );
    const part = openPart('electoral');
    expect(nameOf(within(part).getByTestId('office.electoral'))).toBe(
      '270 of 538 electoral votes win it.',
    );
    // The page states electoral votes, never a count of votes to win.
    expect(document.body.textContent).not.toMatch(/votes to win|should win it/iu);

    // The Vice President's page says the two are elected on one ticket.
    draw(fixtures.officeVicePresident);
    const vice = openPart('electoral');
    expect(within(vice).getByText('Elected on one ticket with the President.')).toBeTruthy();
    // Any other office has no such part.
    draw(fixtures.officeDepthReady);
    expect(partsOf()).not.toContain('electoral');
  });

  it('a sentence on a tile stands in the type of running text, a short value in the large one', () => {
    draw(fixtures.officeFilingInWords);
    openPart('pay');
    const pay = within(screen.getByTestId('office.field-payAmountCents')).getByText(/^\$/u);
    // A text whose rest sets a condition on its beginning stands whole.
    const note = screen.getByTestId('office.field-payChangeNote');
    expect(note.textContent).toContain('a treasurer in a first term');
    const words = within(note).getByText(/^Effective Jan\. 1, 2099/u);
    expect(parseFloat(words.style.fontSize)).toBeLessThan(parseFloat(pay.style.fontSize));
    // The steps onto the ballot stand in Run: no fee, no rule, no address and no form here.
    openAll();
    expect(document.body.textContent).not.toMatch(
      /filing fee|board of elections|residence|age 18|signatures/iu,
    );
  });

  it('one link leads to the page of the state on where to vote, once the vote is near', () => {
    draw(fixtures.officeFilingInWords);
    const link = screen.getByTestId('office.where-to-vote');
    expect(link.textContent).toBe('Where to vote');
    expect(link.getAttribute('href')).toBe('https://example.test/fixture-where-to-vote');
    expect(sectionOf(link)).toBe(sectionOf(screen.getByTestId('office.next-date')));
    for (const none of [fixtures.officeReady, fixtures.officePresident]) {
      draw(none);
      expect(screen.queryByTestId('office.where-to-vote')).toBeNull();
    }
  });

  it('how each state voted is closed until it is asked for', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePresident);
    openPart('electoral');
    expect(screen.queryByTestId('office.state-results')).toBeNull();
    const open = screen.getByTestId('office.state-results-open');
    expect(nameOf(open)).toBe('How each state voted, 2024');
    fireEvent.click(open);
    const list = screen.getByTestId('office.state-results');
    expect(within(list).getByText('Nebraska, district 2')).toBeTruthy();
    expect(within(list).getAllByRole('listitem')).toHaveLength(56);
    expect(within(list).queryAllByRole('button')).toEqual([]);
    // With room the same rows are a table, and at large text they stand in lines again.
    for (const [textScale, role, count] of [
      [1, 'row', 57],
      [1.3, 'listitem', 56],
    ] as const) {
      setViewport(...EXPANDED);
      draw(fixtures.officePresident, { textScale });
      openPart('electoral');
      fireEvent.click(screen.getByTestId('office.state-results-open'));
      expect(
        within(screen.getByTestId('office.state-results')).getAllByRole(role),
        String(textScale),
      ).toHaveLength(count);
    }

    // Before the vote: how many electoral votes each state has, closed too.
    setViewport(...COMPACT);
    draw(fixtures.officePresidentNextVote);
    openPart('electoral');
    expect(screen.queryByTestId('office.next-states')).toBeNull();
    const next = screen.getByTestId('office.next-states-open');
    expect(nameOf(next)).toBe('Electoral votes by state, 2028');
    expect(follows(next, screen.getByTestId('office.state-results-open'))).toBe(true);
    fireEvent.click(next);
    const states = screen.getByTestId('office.next-states');
    expect(within(states).getAllByRole('listitem')).toHaveLength(56);
    expect(within(states).getAllByRole('listitem')[0]?.textContent).toBe(
      'Alabama9 electoral votes',
    );
    // The two open apart.
    expect(screen.queryByTestId('office.state-results')).toBeNull();

    // Where neither is on file nothing stands in their place.
    draw(fixtures.officePresidentStatesNotKnown);
    openPart('electoral');
    expect(screen.queryByTestId('office.next-states-open')).toBeNull();
    expect(screen.queryByTestId('office.state-results-open')).toBeNull();
  });

  it("the way to the ticket's other office is a line of words, and 44 to press", () => {
    const vice = fixtures.officeVicePresident;
    if (vice.status !== 'ready' || vice.data.depth.electoral === null) {
      throw new Error('the fixture is won by electoral votes');
    }
    const { depth, office } = vice.data;
    draw({
      ...vice,
      data: {
        ...vice.data,
        depth: {
          ...depth,
          electoral: {
            ...vice.data.depth.electoral,
            jointTicketWith: {
              id: office.id,
              slug: 'fixture-president',
              title: 'President',
              state: 'US',
              jurisdictionName: 'Fixture Nation',
              retiredAt: null,
            },
          },
        },
      },
    });
    openPart('electoral');
    const link = screen.getByTestId('office.electoral-ticket');
    expect(link.getAttribute('href')).toBe('/office/fixture-president');
    const reach = link.firstElementChild as HTMLElement;
    expect([reach.style.top, reach.style.bottom]).toEqual(['-10px', '-10px']);
  });

  it('the pay of earlier years stands in its part, in one table that says what each is paid for', async () => {
    setViewport(...COMPACT);
    draw(fixtures.officePayYears);
    openPart('pay');
    expect(screen.queryByText('Set by law')).toBeNull();
    const table = await screen.findByTestId('office.pay-years-table');
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.textContent);
    expect(rows).toEqual([
      expect.stringMatching(/^2026.*\$60,000 a year$/u),
      expect.stringMatching(/^2026.*\$150 per meeting$/u),
      expect.stringMatching(/^2025.*\$58,000 a year$/u),
      expect.stringMatching(/^2024.*\$56,123\.45 a year$/u),
    ]);
    expect(screen.queryAllByRole('link', { name: /example/u })).toEqual([]);
    // An answer with no year, or of an older API, has no table.
    draw(fixtures.officePayUpTo);
    openAll();
    expect(screen.queryByTestId('office.pay-years-table')).toBeNull();
  });

  it('a pay known only as a maximum says up to', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePayUpTo);
    const figure = screen.getByTestId('office.field-payAmountCents');
    expect(figure.textContent).toContain('up to');
    expect(figure.textContent).toContain('$12,000');
    expect(figure.textContent).toContain('a year, the most the law allows');
    // The maximum is never drawn as the pay, and no second tile repeats it.
    expect(screen.queryByTestId('office.field-payMaxCents')).toBeNull();
  });

  it('a pay known only as its minimum says at least, and never stands as the pay', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePayAtLeast);
    const figure = screen.getByTestId('office.field-payMinCents');
    expect(figure.textContent).toContain('at least');
    expect(figure.textContent).toContain('$30,000');
    expect(figure.textContent).toContain('a year, the least the law allows');
    expect(screen.queryByTestId('office.field-payAmountCents')).toBeNull();
    openAll();
    // The words of the law are not on the page.
    expect(document.body.textContent).not.toContain('shall be not less than');
  });

  it('an office whose number of seats is not known gives no number of its holders', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeSeatsNotKnown);
    expect(document.body.textContent).not.toMatch(/\d officeholder/u);
    // What is known of the body is still said, and the office can be run for.
    openPart('board');
    expect(screen.getByTestId('office.field-seatsUpNext').textContent).toContain(
      '3 of 7 seats are up',
    );
    expect(screen.getAllByTestId(/^office\.run/u).length).toBeGreaterThan(0);
  });

  it('an answer without the end of a term, the links and the open seats says nothing of them', () => {
    setViewport(...COMPACT);
    const vm = fixtures.officeReady;
    if (vm.status !== 'ready') throw new Error('the fixture is ready');
    const office: typeof vm.data.office = {
      ...structuredClone(vm.data.office),
      holdersNotKnown: 0,
      incomingWinners: null,
      bodyPageUrl: null,
      contactUrl: null,
    };
    const show = (listed: boolean): string => {
      const officeholders = listed
        ? vm.data.officeholders.flatMap(({ entry }, index) => {
            const holder = office.officeholders[index];
            return holder === undefined ? [] : [{ holder, entry }];
          })
        : [];
      const depth = officeDepthOf(office);
      draw({ ...vm, data: { ...vm.data, office, officeholders, depth } });
      return document.body.textContent;
    };
    const named = show(true);
    const alone = show(false);
    for (const field of [
      'featuredHolderTermEndedOn',
      'holdersNotKnown',
      'incomingWinners',
      'bodyPageUrl',
      'contactUrl',
    ]) {
      Reflect.deleteProperty(office, field);
    }
    for (const holder of office.officeholders) {
      Reflect.deleteProperty(holder, 'termEndedOn');
    }
    expect(show(true)).toBe(named);
    expect(screen.queryByTestId('office.holders-not-known')).toBeNull();
    expect(show(false)).toBe(alone);
    expect(document.body.textContent).not.toContain('Term ended');
  });

  it('an answer without the fields of an ended government draws the page of an office that stands', () => {
    setViewport(...COMPACT);
    const vm = fixtures.officeReady;
    if (vm.status !== 'ready') throw new Error('the fixture is ready');
    draw(vm);
    const before = document.body.textContent;
    const office = structuredClone(vm.data.office);
    Reflect.deleteProperty(office, 'endedOn');
    Reflect.deleteProperty(office, 'ended');
    const officeholders = structuredClone(vm.data.officeholders.map(({ holder }) => holder)).map(
      (holder, index) => {
        Reflect.deleteProperty(holder, 'until');
        const entry = vm.data.officeholders[index]?.entry;
        if (entry === undefined) throw new Error('each holder has an entry');
        return { holder, entry };
      },
    );
    draw({ ...vm, data: { ...vm.data, office, officeholders } });
    expect(document.body.textContent).toBe(before);
    expect(screen.queryByTestId('office.notice-ended')).toBeNull();
  });

  it('an answer without the minimum and seat fields draws the page as it was drawn before them', () => {
    setViewport(...COMPACT);
    const older = structuredClone(dataOf(fixtures.officePayAtLeast).office);
    for (const key of ['seatsKnown', 'payMinCents', 'payMinPeriod', 'payMinAnnualCents']) {
      Reflect.deleteProperty(older, key);
    }
    Reflect.deleteProperty(older.fieldMeta, 'payMinCents');
    const vm = fixtures.officePayAtLeast;
    if (vm.status !== 'ready') {
      throw new Error('the fixture is ready');
    }
    draw({ ...vm, data: { ...vm.data, office: older } });
    expect(screen.queryByTestId('office.field-payMinCents')).toBeNull();
    const page = document.body.textContent;
    expect(page).not.toMatch(/undefined|NaN/u);
  });

  it('a judge kept by retention votes reads as one', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRetention);
    const [holder] = dataOf(fixtures.officeRetention).office.officeholders;
    if (holder === undefined) {
      throw new Error('the fixture has a holder');
    }
    openPart('results');
    // A vote to keep the holder: its yes and no votes, and never a winner or a loser.
    expect(screen.getByTestId('office.result-retention').textContent).toBe(
      'Kept: 71,000 yes, 29,000 no',
    );
    const results = sectionOf(screen.getByTestId('office.results'));
    expect(results.textContent).toContain('2020 retention');
    expect(results.textContent).not.toMatch(/\bwon\b|\blost\b/iu);
    // The seat is on a nonpartisan ballot, which is no word about the holder, and the next vote is one
    // to keep them.
    const row = screen.getByTestId(`office.holder-${holder.person.id}`);
    expect(nameOf(row)).not.toMatch(/partisan/iu);
    const next = screen.getByTestId('office.next-date').textContent;
    expect(next).toContain('Retention vote');
    expect(next).toContain('November 7, 2028');
  });

  it("a party's precinct seat says who elects it", () => {
    setViewport(...COMPACT);
    draw(fixtures.officePrecinctSeat);
    expect(screen.getByTestId('office.notice-party-seat').textContent).toContain(
      'Only Democratic voters in Precinct 4-12 elect this seat.',
    );
  });

  it('a value past its date stands without a word of its age, and one its sources differ on does not stand', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeStaleFacts);
    openAll();
    expect(screen.getByTestId('office.field-payAmountCents').textContent).toContain('$52,900');
    expect(screen.getByTestId('office.field-hoursPerWeek')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/last confirmed|differ|disagree/iu);
    // Neither of the two budgets is picked.
    expect(screen.queryByTestId('office.field-budget')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\$84M|\$79M/u);
    draw(fixtures.officeDisputedPay);
    openAll();
    expect(screen.queryByTestId('office.field-payAmountCents')).toBeNull();
  });

  it('a closing date its sources differ on is never said, and the vote stands in its place', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeDeadlineConflict);
    const next = screen.getByTestId('office.next-date').textContent;
    expect(next).toContain('General election');
    expect(next).not.toMatch(/filing|Nov 27|days left/iu);
  });
});

describe('the office page of a visitor with no session on the web', () => {
  type Chrome = NonNullable<OfficeReadyData['publicPage']>;

  /** The app's own translate function: a title names the app as this build does. */
  function appT(): TFunction {
    // The typed t accepts catalog keys of one namespace; the titles read here are in several.
    return getI18n().getFixedT('en') as unknown as TFunction;
  }

  /** The footer's chrome of the logged-out fixture. */
  function chromeOf(vm: OfficeViewModel): Chrome {
    const chrome = dataOf(vm).publicPage;
    if (chrome === null) {
      throw new Error('the fixture is not a public page');
    }
    return chrome;
  }

  /** The logged-out office with parts of its data replaced. */
  function loggedOutWith(
    over: Partial<OfficeReadyData>,
  ): Extract<OfficeViewModel, { status: 'ready' }> {
    return {
      status: 'ready',
      data: { ...dataOf(fixtures.officeLoggedOut), ...over },
      refreshing: false,
      stale: false,
    };
  }

  it('every fixture renders: the logged-out page and its placeholder are among them', () => {
    expect(Object.keys(FIXTURES)).toEqual(
      expect.arrayContaining(['officeLoggedOut', 'officeLoggedOutPlaceholder']),
    );
    setViewport(...COMPACT);
    for (const vm of [fixtures.officeLoggedOut, fixtures.officeLoggedOutPlaceholder]) {
      draw(vm);
      expect(screen.getByTestId('office.screen').textContent).not.toContain('{{');
      expect(screen.getByTestId('office.actions')).toBeTruthy();
    }
  });

  it('a visitor has the same actions as anyone, in the bar and on the card', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      const where = String(viewport[0]);
      setViewport(viewport[0], viewport[1]);
      const onRun = vi.fn();
      const onToggleFollow = vi.fn();
      const data = dataOf(fixtures.officeLoggedOut);
      draw(loggedOutWith({ actions: { ...data.actions, onRun, onToggleFollow } }));
      const bar = screen.getByTestId('office.actions');
      const run = within(bar).getByTestId('office.run-button');
      expect(within(bar).getAllByRole('button'), where).toEqual([
        run,
        within(bar).getByTestId('office.follow-button'),
      ]);
      expect(
        screen.getByTestId('office.hero').contains(screen.getByTestId('office.bookmark-button')),
        where,
      ).toBe(true);
      // On the card of a wide window, else in the bar under the page.
      const card = screen.queryByTestId('office.action-card');
      expect(card?.contains(bar) ?? null, where).toBe(viewport === EXPANDED ? true : null);
      // The view-model asks for the account and finishes what was pressed.
      fireEvent.click(run);
      fireEvent.click(within(bar).getByTestId('office.follow-button'));
      expect(onRun, where).toHaveBeenCalledTimes(1);
      expect(onToggleFollow, where).toHaveBeenCalledTimes(1);
      // One set of actions: no second bar asks a visitor to sign up under it.
      expect(screen.queryByTestId('public.sign-up'), where).toBeNull();
    }
    setViewport(...COMPACT);
  });

  it('a signed-in or phone page keeps the sticky action row', () => {
    expect(dataOf(fixtures.officeReady).publicPage).toBeNull();
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    expect(screen.getByTestId('office.actions')).toBeTruthy();
    // Beside the action card there is no bar and no footer under the page.
    setViewport(...EXPANDED);
    draw(fixtures.officeReady);
    expect(screen.getByTestId('office.action-card')).toBeTruthy();
    expect(screen.getAllByTestId('office.actions')).toHaveLength(1);
    setViewport(...COMPACT);
  });

  it('user content carries data-nosnippet', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeLoggedOut);
    const declared = screen.getByTestId('office.declared-runners');
    const posts = screen.getByTestId('office.posts');
    expect(declared.getAttribute('data-nosnippet')).toBe('');
    expect(posts.getAttribute('data-nosnippet')).toBe('');
    // Every declared runner and every post is inside its view.
    const runners = screen.getAllByTestId(/^office\.declared-runner-\d+$/u);
    expect(runners).toHaveLength(dataOf(fixtures.officeLoggedOut).declaredRunners.entries.length);
    for (const runner of runners) {
      expect(declared.contains(runner)).toBe(true);
    }
    const grid = within(layOutPosts(360)).getByTestId('office.post-grid');
    expect(posts.contains(grid)).toBe(true);
    expect(grid.querySelectorAll('[data-cell]').length).toBeGreaterThan(0);
    // What the record says of the office stands outside both views.
    expect(screen.getByTestId('office.about').closest('[data-nosnippet]')).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Who is running' }).closest('[data-nosnippet]'),
    ).toBeNull();
  });

  it('the declared runners wait while the placeholder shows', () => {
    setViewport(...COMPACT);
    const placeholder = dataOf(fixtures.officeLoggedOutPlaceholder);
    expect(placeholder.userContentPending).toBe(true);
    // With nobody on file the page keeps no place for them: most offices have none.
    draw(fixtures.officeLoggedOutPlaceholder);
    expect(screen.queryByRole('heading', { name: 'Who is running' })).toBeNull();
    const { candidates } = dataOf(fixtures.officeCandidatesSignedOut);
    draw(loggedOutWith({ ...placeholder, candidates }));
    const declared = screen.getByTestId('office.declared-runners');
    expect(declared.getAttribute('data-nosnippet')).toBe('');
    // Their head, then loading rows read as one busy indicator.
    expect(within(declared).getByText("Says they're running")).toBeTruthy();
    expect(within(declared).getAllByRole('progressbar')).toHaveLength(1);
    expect(nameOf(within(declared).getByRole('progressbar'))).toBe('Loading');
    // No count that would take in people not known yet, and no row of theirs.
    expect(runningHead()).not.toMatch(/^Who is running\d/u);
    expect(screen.queryAllByTestId(/^office\.declared-runner-\d+$/u)).toHaveLength(0);
    expect(screen.queryByTestId('office.declared-show-all')).toBeNull();
    // The people who filed came with the page: what the record says of them is drawn as ever.
    expect(screen.queryAllByTestId('office.candidate-row')).toHaveLength(candidates.entries.length);

    // Once the request has answered, the count and the rows take their place.
    draw(fixtures.officeLoggedOut);
    expect(runningHead()).toMatch(/^Who is running2/u);
    expect(
      within(screen.getByTestId('office.declared-runners')).queryByRole('progressbar'),
    ).toBeNull();
  });

  it('onReady runs once on the first ready render', () => {
    setViewport(...COMPACT);
    cleanup();
    const onReady = vi.fn();
    const vm = loggedOutWith({ publicPage: { ...chromeOf(fixtures.officeLoggedOut), onReady } });
    const view = renderWithProviders(<OfficeScreenView vm={vm} />);
    expect(onReady).toHaveBeenCalledTimes(1);
    view.rerender(<OfficeScreenView vm={vm} />);
    view.rerender(<OfficeScreenView vm={{ ...vm, refreshing: true }} />);
    view.rerender(<OfficeScreenView vm={{ ...vm, data: { ...vm.data } }} />);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('onReady waits for ready', () => {
    setViewport(...COMPACT);
    cleanup();
    const onReady = vi.fn();
    const vm = loggedOutWith({ publicPage: { ...chromeOf(fixtures.officeLoggedOut), onReady } });
    const view = renderWithProviders(<OfficeScreenView vm={fixtures.officeLoading} />);
    expect(screen.getByTestId('office.loading')).toBeTruthy();
    expect(onReady).not.toHaveBeenCalled();
    view.rerender(<OfficeScreenView vm={vm} />);
    expect(screen.getByTestId('office.screen')).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('the document title is the office page title', () => {
    cleanup();
    const { office } = dataOf(fixtures.officeLoggedOut);
    renderWithProviders(<OfficeDocumentTitle office={office} />);
    const { title } = officePageMeta(office, [], {
      t: appT(),
      origin: '',
      appStoreId: null,
      image: null,
    });
    expect(title).toContain(office.title);
    expect(title).toContain(`${office.jurisdiction.name}, ${office.jurisdiction.state}`);
    expect(headFake.title()).toBe(title);
  });

  it('the screen sets one title per status', () => {
    setViewport(...COMPACT);
    cleanup();
    const { office } = dataOf(fixtures.officeLoggedOut);
    hook.vm = fixtures.officeLoggedOut;
    renderWithProviders(
      <NowOverrideContext.Provider value={NOW}>
        <OfficeScreen slug={office.slug} />
      </NowOverrideContext.Provider>,
    );
    expect(headFake.title()).toBe(
      officePageMeta(office, [], { t: appT(), origin: '', appStoreId: null, image: null }).title,
    );
    expect(headFake.calls.filter((call) => call.op === 'title')).toHaveLength(1);

    cleanup();
    hook.vm = fixtures.officeLoading;
    renderWithProviders(<OfficeScreen slug={office.slug} />);
    expect(headFake.title()).toBe(appT()('common:documentTitle', { title: 'Office' }));
    hook.vm = null;
  });
});

describe('the nudge after a follow', () => {
  const NUDGE = 'nudge.after_follow_office';
  const PHONE = [360, 740] as const;
  const PATH = `/office/${dataOf(fixtures.officeReady).office.slug}`;

  /** Every nudge on the page and every part of one, by the ids they carry. */
  function nudges(): Element[] {
    return [...document.querySelectorAll('[data-testid^="nudge."]')];
  }

  /** The stack that holds two parts and nothing else: the first of its two children holds `first`. */
  function stackOf(first: HTMLElement, second: HTMLElement): HTMLElement {
    let stack: HTMLElement | null = first.parentElement;
    while (stack !== null && !stack.contains(second)) {
      stack = stack.parentElement;
    }
    if (stack === null) {
      throw new Error('the two parts share no stack');
    }
    expect(stack.children).toHaveLength(2);
    expect(stack.children[0]?.contains(first)).toBe(true);
    expect(stack.children[1]?.contains(second)).toBe(true);
    return stack;
  }

  /** The nudge in the footer: over the bar of actions, in one stack with it, under the scroll area. */
  function expectOverBar(): void {
    const nudge = screen.getByTestId(NUDGE);
    const bar = screen.getByTestId('office.actions');
    expect(screen.getAllByTestId(NUDGE)).toHaveLength(1);
    expect(follows(nudge, bar)).toBe(true);
    const footer = stackOf(nudge, bar);
    expect(sectionOfOrNull(footer)).toBeNull();
    expect(screen.queryByTestId('office.action-card')).toBeNull();
    // One sentence and two buttons, each named.
    expect(within(nudge).getByText('Hear the moment someone files.')).toBeTruthy();
    expect(within(nudge).getByRole('button', { name: 'Get the app' })).toBeTruthy();
    expect(nameOf(within(nudge).getByTestId('nudge.dismiss'))).toBe('Close');
  }

  beforeEach(() => {
    resetNudgeVisitForTests();
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedIn');
    // The announcement bar was closed: nothing holds an inline nudge back.
    storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
    setRoute(PATH);
  });

  afterEach(() => {
    cleanup();
    resetNudgeVisitForTests();
    resetRouterMock();
    setViewerPresence('unknown');
    setViewport(...COMPACT);
  });

  it('compact: the follow nudge sits in the footer above the action row', () => {
    setViewport(...PHONE);
    requestNudge('after_follow_office', PATH);
    draw(fixtures.officeReady);
    expectOverBar();
  });

  it('medium: same place', () => {
    setViewport(...MEDIUM);
    requestNudge('after_follow_office', PATH);
    draw(fixtures.officeReady);
    expectOverBar();
  });

  it('expanded: the follow nudge sits under the action card', () => {
    setViewport(...EXPANDED);
    requestNudge('after_follow_office', PATH);
    draw(fixtures.officeReady);
    const nudge = screen.getByTestId(NUDGE);
    const card = screen.getByTestId('office.action-card');
    expect(screen.getAllByTestId(NUDGE)).toHaveLength(1);
    // Under the card and after its last part, in the one stack of the right column.
    expect(card.contains(nudge)).toBe(false);
    expect(follows(within(card).getByTestId('office.follow-button'), nudge)).toBe(true);
    // It comes last, under the map, so that nothing in the column moves for it.
    const aside = card.parentElement;
    expect(aside?.children).toHaveLength(3);
    expect(aside?.children[1]?.contains(screen.getByTestId('office.mini-map'))).toBe(true);
    expect(aside?.children[2]?.contains(nudge)).toBe(true);
    expect(aside === null ? null : sectionOfOrNull(aside)).toBeNull();
    // No bar stands under the page: the card's row is the only one.
    expect(screen.getAllByTestId('office.actions')).toHaveLength(1);
    expect(within(card).getByTestId('office.actions')).toBeTruthy();
  });

  it('no request, no slot', () => {
    setViewport(...PHONE);
    draw(fixtures.officeReady);
    expect(nudges()).toEqual([]);
    // The footer holds the bar of actions and nothing else that is drawn.
    const bar = screen.getByTestId('office.actions');
    const footer = bar.parentElement?.parentElement;
    expect(footer?.children).toHaveLength(1);
    expect(footer?.textContent).toBe(bar.textContent);
    expect(sectionOfOrNull(bar)).toBeNull();

    setViewport(...EXPANDED);
    draw(fixtures.officeReady);
    expect(nudges()).toEqual([]);
    const card = screen.getByTestId('office.action-card');
    // The card and the map under it.
    expect(card.parentElement?.children).toHaveLength(2);
  });

  it('the bar holds it', () => {
    storageFake.reset();
    for (const viewport of [PHONE, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      requestNudge('after_follow_office', PATH);
      draw(fixtures.officeReady);
      expect(nudges(), String(viewport[0])).toEqual([]);
      expect(screen.getByTestId('office.actions')).toBeTruthy();
    }
  });

  it('a visitor gets no slot', () => {
    for (const viewport of [PHONE, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      requestNudge('after_follow_office', PATH);
      draw(fixtures.officeLoggedOut);
      expect(screen.getByTestId('office.actions'), String(viewport[0])).toBeTruthy();
      expect(nudges(), String(viewport[0])).toEqual([]);
    }
  });

  it('loading draws no slot', () => {
    setViewport(...PHONE);
    requestNudge('after_follow_office', PATH);
    for (const vm of [
      fixtures.officeLoading,
      fixtures.officeError,
      fixtures.officeOffline,
      fixtures.officeNotFound,
    ]) {
      draw(vm);
      expect(nudges(), vm.status).toEqual([]);
    }
    // An office shown from what the device kept still has its slot: the nudge needs no connection.
    draw(fixtures.officeStale);
    expect(screen.getByTestId(NUDGE)).toBeTruthy();
  });
});

// MO-card-to-page: the office page as the page a card grows into.
describe('the office page as the page of a card transition', () => {
  const SLUG = dataOf(fixtures.officeReady).office.slug;
  const KEY = `/office/${SLUG}`;
  /** Where the feed drew the card's canvas, and where the page draws its hero block. */
  const CARD = { x: 16, y: 120, width: 358, height: 447.5 };
  const LOADING_HERO = { x: 0, y: 0, width: 390, height: 240 };
  const HERO = { x: 0, y: 0, width: 390, height: 560 };

  const heroPush = vi.fn<(href: string) => void>();
  const heroRelease = vi.fn<(href: string) => void>();
  const handles: { runtime: HeroRuntime | null; open: (() => boolean) | null } = {
    runtime: null,
    open: null,
  };

  function Probe(): null {
    const runtime = useContext(HeroContext);
    useEffect(() => {
      handles.runtime = runtime;
    });
    return null;
  }

  /** A card of the feed that opens the office: a fixture, as plain as a source can be. */
  function FeedCard(): JSX.Element {
    const binding = useHeroSource({
      kind: 'cardToPage',
      href: KEY,
      content: <View testID="fixture.canvas" />,
    });
    useEffect(() => {
      handles.open = () => binding.open();
    });
    return (
      <HeroSourceView binding={binding}>
        <View testID="fixture.card" />
      </HeroSourceView>
    );
  }

  /** The app round the page: the transition's provider over the feed's card and, once pushed, the page. */
  function App({ vm, pathname }: { vm: OfficeViewModel | null; pathname: string }): JSX.Element {
    return (
      <NowOverrideContext.Provider value={NOW}>
        <HeroTransitionProvider
          push={heroPush}
          release={heroRelease}
          pathname={pathname}
          viewTransitionsSupported={false}
          runViewTransition={() => Promise.resolve('skipped')}
        >
          <Probe />
          <HeroSourceScope testID="fixture.card-hero">
            <FeedCard />
          </HeroSourceScope>
          {vm === null ? null : <OfficeScreenView vm={vm} slug={SLUG} />}
        </HeroTransitionProvider>
      </NowOverrideContext.Provider>
    );
  }

  function runtime(): HeroRuntime {
    if (handles.runtime === null) throw new Error('no provider is mounted');
    return handles.runtime;
  }

  /** Says where the page drew an element, for the measurement the transition asks for. */
  function placeAt(
    testID: string,
    frame: { x: number; y: number; width: number; height: number },
  ): void {
    screen.getByTestId(testID).getBoundingClientRect = () =>
      new DOMRect(frame.x, frame.y, frame.width, frame.height);
  }

  /** Lets a measurement come back: the page answers it on the next turn. */
  function settle(): void {
    act(() => {
      vi.advanceTimersByTime(1);
    });
  }

  /** The opacity the whole page is drawn at: its wrapper holds the screen in every state. */
  function pageOpacity(testID: string): string {
    return screen.getByTestId(testID).parentElement?.style.opacity ?? 'no page';
  }

  beforeEach(() => {
    cleanup();
    setViewport(...COMPACT);
    vi.useFakeTimers();
    heroPush.mockReset();
    heroRelease.mockReset();
    handles.runtime = null;
    handles.open = null;
    resetRouterMock();
    markNavigationReady();
    setCanGoBack(true);
    // The web's BackHandler only reports that it does nothing there.
    vi.spyOn(BackHandler, 'addEventListener').mockImplementation(() => ({
      remove: () => undefined,
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetNavigationState();
    resetRouterMock();
  });

  it('the hero is a transition target in every ready fixture', () => {
    // Every fixture is drawn, and its hero block looked for, by the cases that render them all.
    // Here the block of a ready office reports itself to the transition, ready, under the key of
    // its own route, whatever the office: in the bar's layout and beside the action card.
    for (const [viewport, vm] of [
      [COMPACT, fixtures.officeReady],
      [EXPANDED, fixtures.officeStale],
      [COMPACT, fixtures.officeLoggedOut],
    ] as const) {
      cleanup();
      setViewport(viewport[0], viewport[1]);
      renderWithProviders(<App vm={vm} pathname={KEY} />);
      placeAt('office.hero', HERO);
      settle();
      expect(runtime().getState().targets).toEqual({
        [KEY]: { kind: 'cardToPage', frame: HERO, ready: true },
      });
      // The target holds block 1 whole: the hero with its bar, its tiles and the holder's row.
      const target = screen.getByTestId('office.hero');
      expect(within(target).getByTestId('office.hero-surface')).toBeTruthy();
      expect(within(target).getByTestId('shell.app-bar-back')).toBeTruthy();
      expect(target.style.opacity).toBe('');
    }
    // With no route of an office, as a fixture is drawn, the key is the office shown.
    cleanup();
    setViewport(...COMPACT);
    renderWithProviders(
      <HeroTransitionProvider
        push={heroPush}
        release={heroRelease}
        pathname="/dev/screens"
        viewTransitionsSupported={false}
        runViewTransition={() => Promise.resolve('skipped')}
      >
        <Probe />
        <OfficeScreenView vm={fixtures.officeReady} />
      </HeroTransitionProvider>,
    );
    placeAt('office.hero', HERO);
    settle();
    expect(Object.keys(runtime().getState().targets)).toEqual([KEY]);
  });

  it('the loading hero is a target that is not ready, in the shape of the hero', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      cleanup();
      setViewport(viewport[0], viewport[1]);
      renderWithProviders(<App vm={fixtures.officeLoading} pathname={KEY} />);
      const target = screen.getByTestId('office.hero');
      // The target is the loading hero alone: the bar with its way back, and bars for the words.
      expect(target.childElementCount).toBe(1);
      expect(target.contains(screen.getByTestId('office.hero-loading'))).toBe(true);
      expect(within(target).getByTestId('shell.app-bar-back')).toBeTruthy();
      expect(within(target).getAllByRole('progressbar')).toHaveLength(1);
      placeAt('office.hero', LOADING_HERO);
      settle();
      expect(runtime().getState().targets).toEqual({
        [KEY]: { kind: 'cardToPage', frame: LOADING_HERO, ready: false },
      });
    }
    // On a phone the block leaves the gutters, as the hero does: the frame is as wide as the page.
    setViewport(...COMPACT);
    cleanup();
    renderWithProviders(<App vm={fixtures.officeLoading} pathname={KEY} />);
    const bleed = screen.getByTestId('office.hero').parentElement;
    const { gutter } = layoutFor({
      width: COMPACT[0],
      height: COMPACT[1],
      fontScale: 1,
      topBarHeight: 0,
    });
    expect(bleed?.style.marginLeft).toBe(`-${String(gutter)}px`);
    expect(bleed?.style.marginRight).toBe(`-${String(gutter)}px`);
  });

  it('no target when the office is not found, failed or offline', () => {
    for (const vm of [fixtures.officeNotFound, fixtures.officeError, fixtures.officeOffline]) {
      cleanup();
      renderWithProviders(<App vm={vm} pathname={KEY} />);
      settle();
      expect(screen.getByTestId('office.screen')).toBeTruthy();
      expect(screen.queryByTestId('office.hero'), vm.status).toBeNull();
      expect(runtime().getState().targets, vm.status).toEqual({});
    }
  });

  it('back with no transition calls the original back once', () => {
    // Opened by a link, a row or a reload: no card flew here. In every state the bar's back is
    // the page's own, once.
    for (const [vm, root] of [
      [fixtures.officeReady, 'office.screen'],
      [fixtures.officeLoading, 'office.loading'],
      [fixtures.officeNotFound, 'office.screen'],
    ] as const) {
      cleanup();
      routerCalls.length = 0;
      renderWithProviders(<App vm={vm} pathname={KEY} />);
      settle();
      expect(runtime().getState().records).toEqual([]);
      // The page is whole from its first frame.
      expect(['', '1']).toContain(pageOpacity(root));
      fireEvent.click(screen.getByTestId('shell.app-bar-back'));
      settle();
      expect(routerCalls, vm.status).toEqual([{ op: 'back', path: null }]);
    }
    // And with no provider at all, as the page is drawn in a test or a fixture.
    cleanup();
    routerCalls.length = 0;
    draw(fixtures.officeReady);
    fireEvent.click(screen.getByTestId('shell.app-bar-back'));
    expect(routerCalls).toEqual([{ op: 'back', path: null }]);
  });

  it('a card lands on the loading hero, the office takes its place and back flies home', () => {
    const view = renderWithProviders(<App vm={null} pathname="/" />);
    placeAt('fixture.card-hero', CARD);
    act(() => {
      handles.open?.();
    });
    settle();
    expect(heroPush.mock.calls).toEqual([[KEY]]);

    // The route arrives while the office is on its way: the page starts unseen under the overlay,
    // and the overlay flies to the hero's loading block.
    view.rerender(<App vm={fixtures.officeLoading} pathname={KEY} />);
    expect(pageOpacity('office.loading')).toBe('0');
    placeAt('office.hero', LOADING_HERO);
    settle();
    expect(runtime().getState().records).toMatchObject([{ phase: 'flying', mode: 'overlay' }]);
    expect(runtime().getState().overlay).toMatchObject({ to: LOADING_HERO, phase: 'flying' });
    expect(screen.getByTestId('office.hero').style.opacity).toBe('0');
    act(() => {
      runtime().dispatch({ type: 'landed', recordId: 1, finished: true });
    });
    // It holds there until the office is drawn.
    expect(runtime().getState().records).toMatchObject([{ phase: 'holding' }]);

    // The office answers: the page draws its hero in the block's place, and the transition lands
    // on it. Nothing is given up, and the route keeps its arrival.
    view.rerender(<App vm={fixtures.officeReady} pathname={KEY} />);
    placeAt('office.hero', HERO);
    settle();
    expect(runtime().getState().records).toMatchObject([
      { id: 1, phase: 'landed', reversible: true },
    ]);
    expect(screen.getByTestId('office.hero').style.opacity).toBe('');
    expect(heroRelease).not.toHaveBeenCalled();
    expect(routerCalls).toEqual([]);

    // Back: the overlay sits on the hero, the page leaves once, and the card is flown back to.
    fireEvent.click(screen.getByTestId('shell.app-bar-back'));
    settle();
    expect(routerCalls).toEqual([{ op: 'back', path: null }]);
    expect(runtime().getState().records).toMatchObject([{ id: 1, phase: 'returning' }]);
    expect(runtime().getState().overlay).toMatchObject({ direction: 'reverse', to: HERO });
    // A second press while the page is on its way back does nothing more.
    fireEvent.click(screen.getByTestId('shell.app-bar-back'));
    settle();
    expect(routerCalls).toHaveLength(1);
  });
});

describe('the office page at medium and expanded widths', () => {
  afterEach(() => {
    cleanup();
    setViewport(...COMPACT);
  });

  it('draws the action card before the content at expanded, as it stands beside its top', () => {
    setViewport(...EXPANDED);
    draw(fixtures.officeReady);
    const actions = screen.getAllByTestId('office.actions');
    expect(actions).toHaveLength(1);
    const [row] = actions;
    if (row === undefined) {
      throw new Error('the page draws no actions');
    }
    expect(follows(screen.getByTestId('office.hero'), row)).toBe(true);
    expect(follows(row, screen.getByTestId('office.now'))).toBe(true);
    // The card is the one place the actions stand: no bar is drawn under the page.
    expect(screen.getByTestId('office.action-card').contains(row)).toBe(true);
  });
});

describe("a person's money and record on the office page", () => {
  it.each([
    'officeRaceMoney',
    'officeRaceOutside',
    'officeTrackRecords',
    'officeFundingPointers',
    'officeRecordPointer',
    'officeDepthReady',
  ] as const)('%s says nothing of them, for a holder or a candidate', (name) => {
    setViewport(...COMPACT);
    draw(fixtures[name]);
    const root = screen.getByTestId('office.screen');
    expect(root.textContent).not.toMatch(
      /raised|on hand|outside spending|votes cast|sponsored|voted yes|on your issues|donate|volunteer|campaign site|not known yet/iu,
    );
    for (const link of root.querySelectorAll('a[href]')) {
      expect(link.getAttribute('href')).not.toMatch(/\/(funding|record|issues)(\/|$)/u);
    }
  });
});

describe('sharing from the office page', () => {
  const ICON = 'office.result-share';
  const office = dataOf(fixtures.officeReady).office;
  const past = office.results;
  if (!Array.isArray(past)) throw new Error('the fixture has no past results');
  const [newest] = past;
  if (newest === undefined) throw new Error('the fixture has no past results');
  const withKind = (kind: 'general' | 'primary' | 'primary_runoff' | 'special') =>
    readyWith({ office: { ...office, results: [{ ...newest, kind }] } });

  it('a result is shared from the sheet its row opens', () => {
    openSharing();
    draw(fixtures.officeReady);
    openPart('results');
    expect(screen.queryByTestId(ICON)).toBeNull();
    fireEvent.click(screen.getByTestId(`office.results-${newest.id}`));
    const icon = within(screen.getByTestId('office.result-sheet')).getByTestId(ICON);
    expect(nameOf(icon)).toContain('General election');
    fireEvent.click(icon);
    expect(takeShared()).toMatchObject({ type: 'result', key: newest.id });
  });

  it('offers no share of a primary or its runoff', () => {
    openSharing();
    for (const kind of ['primary', 'primary_runoff'] as const) {
      draw(withKind(kind));
      openPart('results');
      fireEvent.click(screen.getByTestId(`office.results-${newest.id}`));
      expect(screen.queryByTestId(ICON), kind).toBeNull();
    }
    for (const kind of ['general', 'special'] as const) {
      draw(withKind(kind));
      openPart('results');
      fireEvent.click(screen.getByTestId(`office.results-${newest.id}`));
      expect(screen.queryByTestId(ICON), kind).not.toBeNull();
    }
  });

  it('has no icon while sharing is closed, and the hero keeps its own', () => {
    draw(fixtures.officeReady);
    openPart('results');
    fireEvent.click(screen.getByTestId(`office.results-${newest.id}`));
    expect(screen.queryByTestId(ICON)).toBeNull();
    expect(screen.getByTestId('office.share')).toBeDefined();
  });

  it('a seat whose filing has closed is not offered', () => {
    openSharing();
    draw(readyWith({ office: { ...office, filingStatus: 'closed' } }));
    act(() => {
      offerSeat(office.id);
    });
    expect(screen.queryByTestId('share.seat-line')).toBeNull();
  });

  it('after a follow the seat is offered in place of the app, on a phone and on a wide page', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      resetSharing();
      openSharing();
      draw(fixtures.officeReady);
      expect(screen.queryByTestId('share.seat-line')).toBeNull();
      act(() => {
        offerSeat(office.id);
      });
      expect(screen.getAllByTestId('share.seat-line')).toHaveLength(1);
      fireEvent.click(screen.getByTestId('share.seat-line-button'));
      expect(takeShared()).toMatchObject({ type: 'office', key: office.id });
      // The app asks no second thing in the same place.
      act(() => {
        requestNudge('after_follow_office', `/office/${office.slug}`);
      });
      expect(screen.queryByTestId('nudge.after_follow_office')).toBeNull();
    }
  });
});

describe('an office with little on file', () => {
  /** The page as a visitor reads it, built from the office alone. */
  function read(office: OfficeDetail): void {
    const { posts, share, shareMenu, menu, report, block, repostFlow, publicPage } = dataOf(
      fixtures.officeSignedOut,
    );
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: {
        ...{ posts, share, shareMenu, menu, report, block, repostFlow, office, publicPage },
        input: {
          office,
          now: NOW,
          signedIn: false,
          allCandidates: null,
          publicPage,
          userContentPending: false,
          declaredRunners: { entries: [], total: 0, onShowAll: null },
          callbacks: {
            onRun: vi.fn(),
            onToggleFollow: vi.fn(),
            onToggleBookmark: vi.fn(),
            onToggleFollowPerson: vi.fn(),
            onShowAll: vi.fn(),
            onOpenContact: () => Promise.resolve('opened'),
            onRefresh: vi.fn(),
            onOpenMap: vi.fn(),
          },
        },
      },
    });
  }
  const BARE: OfficeDetail = {
    ...dataOf(fixtures.officeAllUnknown).office,
    placeholder: true,
    completeness: 'minimal',
    filingStatus: 'no_election',
    impactMode: 'single_issue',
    impactIssueId: null,
    issueRelevance: [],
    officeholders: [],
    candidates: [],
    declaredRunners: [],
    declaredRunnersCount: 0,
  };

  beforeEach(() => {
    setViewport(...COMPACT);
  });

  it('an office of which nothing is on file is its hero and its actions', () => {
    for (const [width, height] of [COMPACT, EXPANDED]) {
      setViewport(width, height);
      read(BARE);
      expect(emptySections()).toEqual([]);
      expect(screen.queryByTestId(/^office\.notice-/u)).toBeNull();
      expect(screen.queryByTestId('office.now')).toBeNull();
      expect(document.body.textContent).not.toMatch(TALK);
      expect(screen.getByTestId('office.run-button')).toBeTruthy();
    }
  });

  it('draws a whole section, or none, for each one thing on file', { timeout: 120_000 }, () => {
    const seen = new Set<string>();
    let sections = 0;
    for (const vm of Object.values(FIXTURES)) {
      if (vm.status !== 'ready') continue;
      for (const [key, value] of Object.entries(vm.data.office)) {
        const known = JSON.stringify([key, value]);
        if (seen.has(known) || value === null) continue;
        seen.add(known);
        read({ ...BARE, [key]: value });
        openAll();
        expect(emptySections(), known.slice(0, 200)).toEqual([]);
        sections = Math.max(sections, screen.queryAllByRole('heading', { level: 2 }).length);
      }
    }
    expect(sections).toBeGreaterThan(1);
  });
});
