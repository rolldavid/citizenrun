import { createI18n, officePageMeta, typeRoles } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useContext, useEffect, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { BackHandler, View } from 'react-native';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadTrackRecordParts } from '@/features/track-record';
import { loadOfficeFundingPointer } from '@/features/office/components/funding-pointer-loader';
import { OfficeDocumentTitle } from '@/features/office/components/office-document-title';
import { loadOfficePage } from '@/features/office/components/office-page-loader';
import { hasDeal } from '@/features/office/components/present-office-scores';
import { TracksSheet } from '@/features/office/components/tracks-sheet';
import { loadOfficeRecordPointer } from '@/features/office/components/record-pointer-loader';
import { requestNudge } from '@/features/nudges';
import { postGridHeight } from '@/features/office/components/office-posts';
import { useSectionLanding } from '@/features/office/components/use-section-landing';
import * as fixtures from '@/features/office/view-models/office.fixtures';
import { completeOffice } from '@/features/office/view-models/office.build';
import type {
  OfficeFieldReport,
  OfficeReadyData,
  OfficeAnswer,
  OfficeAnsweredData,
  OfficeViewModel,
} from '@/features/office/view-models/office.types';
import { getI18n } from '@/lib/i18n';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { setViewerPresence } from '@/lib/viewer';
import { fixtureShareMenu } from '@/lib/view-models/__fixtures__/social';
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
import { motion } from '@/ui/motion';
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
const CAUTION = 'Confirm with your election office.';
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

/** A ready fixture with its field report's callbacks replaced. */
function withReport(vm: OfficeViewModel, over: Partial<OfficeFieldReport>): OfficeViewModel {
  const data = dataOf(vm);
  if (vm.status !== 'ready' || data.fieldReport === null) {
    throw new Error('the fixture has no field report');
  }
  return { ...vm, data: { ...data, fieldReport: { ...data.fieldReport, ...over } } };
}

/** The words of a text, each with a space before and after it; a text with none is one space. */
function wordsOf(text: string): string {
  return ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `.replace(/ +/g, ' ');
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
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
        // The deal is a section like any other: it is drawn where one of its lines is known.
        expect(screen.queryAllByTestId('office.deal-line'), name).toHaveLength(
          hasDeal(vm.data, english) ? 1 : 0,
        );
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

  it('Run is in the bar', () => {
    setViewport(...COMPACT);
    const onRun = vi.fn();
    const data = dataOf(fixtures.officeReady);
    draw(readyWith({ actions: { ...data.actions, onRun } }));
    // Run, Follow and Bookmark, in that order, in the bar under the page.
    const bar = screen.getByTestId('office.actions');
    const run = screen.getByTestId('office.run-button');
    expect(within(bar).getAllByRole('button')).toEqual([
      run,
      screen.getByTestId('office.follow-button'),
      screen.getByTestId('office.bookmark-button'),
    ]);
    expect(nameOf(run)).toBe('Run for this office');
    expect(run.getAttribute('aria-disabled')).not.toBe('true');
    expect(nameOf(screen.getByTestId('office.follow-button'))).toBe('Follow');
    expect(nameOf(screen.getByTestId('office.bookmark-button'))).toBe('Bookmark');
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
      within(card).getByTestId('office.bookmark-button'),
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
          name === 'officeEnded'
            ? [run]
            : [
                run,
                screen.getByTestId('office.follow-button'),
                screen.getByTestId('office.bookmark-button'),
              ],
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
    const none = within(section).getByText('Who has filed is not known yet.');
    expect(declared.contains(none)).toBe(false);
    expect(follows(none, declared)).toBe(true);
    // The head, then the two rows: everything a person only says of themselves is inside the one view.
    expect(within(declared).getByText("Says they're running")).toBeTruthy();
    expect(declared.firstElementChild?.textContent).toBe("Says they're running");
    const rows = [0, 1].map((index) =>
      within(declared).getByTestId(`office.declared-runner-${String(index)}`),
    );
    expect(within(section).queryByTestId('office.declared-runner-2')).toBeNull();
    for (const row of rows) {
      expect(within(row).getByText('Not verified')).toBeTruthy();
      expect(within(row).getByText("Says they're running, not verified")).toBeTruthy();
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
    draw(fixtures.officeReportSheet);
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
      data: { ...data, signedIn: false, fieldReport: null },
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
      officeCandidateReport: fixtures.officeCandidateReport,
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
        expect(section.textContent, name).not.toContain('Who has filed is not known yet.');
        expect(section.textContent, name).not.toContain('{{');
      }
    }
    setViewport(...COMPACT);
    // The line of facts under each name: a dated filing, a committee, a filing with no date.
    draw(fixtures.officeCandidatesCommittee);
    const committee = screen.getByTestId('office.candidate-row');
    expect(nameOf(committee)).toBe(
      'Fixture Candidate Park. Committee registered. Party not known yet. Registered a campaign committee',
    );
    expect(runningHead()).toBe('Who is running1');
    draw(fixtures.officeCandidateNoDate);
    expect(nameOf(screen.getByTestId('office.candidate-row'))).toBe(
      'Fixture Candidate Shaw. Filed. Party not known yet. Created from public filings',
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
      // In the order they were sent, each with its status as a word, then the party as the
      // race's ballot reads it (no source gives these four a party), and one line of facts.
      expect(rows.map(nameOf)).toEqual([
        'Fixture Candidate Lee. Filed. Party not known yet. Filed Mar 2 · created from public filings',
        'Fixture Candidate Ortiz. Qualified. Party not known yet. Filed Feb 20 · created from public filings',
        'Fixture Candidate Park. Committee registered. Party not known yet. Registered a campaign committee',
        'Fixture Candidate Reyes. No longer running. Party not known yet. Filed Feb 25 · created from public filings',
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

  it('draws the report control for a signed-in viewer', () => {
    const onOpen = vi.fn();
    const data = dataOf(fixtures.officeCandidates);
    expect(data.signedIn).toBe(true);
    // The page's own menu says nothing of the rows: it holds Share alone.
    expect(data.menu.onReport).toBeNull();
    const vm: OfficeViewModel = {
      status: 'ready',
      data: { ...data, report: { ...data.report, onOpen } },
      refreshing: false,
      stale: false,
    };
    const ids = data.candidates.entries.map(({ candidacy }) => candidacy.id);
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      onOpen.mockClear();
      draw(vm);
      const section = sectionOf(screen.getByRole('heading', { name: 'Who is running' }));
      const rows = within(section).getAllByTestId('office.candidate-row');
      const menus = within(section).getAllByTestId('office.candidate-menu');
      // One for each person who filed, named by the person, beside the row's link and not in it.
      expect(menus.map(nameOf)).toEqual([
        'More actions for Fixture Candidate Lee',
        'More actions for Fixture Candidate Ortiz',
        'More actions for Fixture Candidate Park',
        'More actions for Fixture Candidate Reyes',
      ]);
      for (const [index, menu] of menus.entries()) {
        const row = rows[index];
        if (row === undefined) throw new Error('a menu with no row');
        expect(menu.getAttribute('role')).toBe('button');
        expect(row.contains(menu)).toBe(false);
        expect(follows(row, menu)).toBe(true);
        // With the control at its end, the row keeps its status: the tag stands before the line.
        const tag = within(row).getByText(
          ['Filed', 'Qualified', 'Committee registered', 'No longer running'][index] ?? '',
        );
        const line = within(row).getByText(/created from public filings|Registered a campaign/u);
        expect(follows(tag, line)).toBe(true);
      }
      // The declared runner keeps its own control, and has none of a filing's.
      const declared = within(section).getByTestId('office.declared-runners');
      expect(within(declared).getAllByTestId('office.runner-menu').map(nameOf)).toEqual([
        'Options for @test_ames',
      ]);
      expect(within(declared).queryByTestId('office.candidate-menu')).toBeNull();
      expect(within(section).getAllByTestId('office.runner-menu')).toHaveLength(1);
      // Closed, the menu draws no action; open, Report alone, on that person's filing match.
      expect(screen.queryByTestId('office.candidate-menu-items-report')).toBeNull();
      fireEvent.click(menus[1] ?? section);
      const report = screen.getByTestId('office.candidate-menu-items-report');
      expect(report.getAttribute('role')).toBe('menuitem');
      expect(nameOf(report)).toBe('Report');
      expect(screen.getAllByRole('menuitem')).toHaveLength(1);
      expect(onOpen).not.toHaveBeenCalled();
      fireEvent.click(report);
      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(onOpen).toHaveBeenLastCalledWith({ type: 'candidacy', id: ids[1] });
      expect(new Set(ids).size).toBe(4);
    }
    setViewport(...COMPACT);

    // A report is a write: shown from the cache with no connection, the buttons wait.
    draw({ ...vm, stale: true });
    const waiting = screen.getAllByTestId('office.candidate-menu');
    expect(waiting).toHaveLength(4);
    for (const menu of waiting) {
      expect(nameOf(menu)).toBe('Needs a connection');
      fireEvent.click(menu);
    }
    expect(screen.queryByTestId('office.candidate-menu-items-report')).toBeNull();
  });

  it('draws no report control for a visitor', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeCandidatesSignedOut);
      expect(dataOf(fixtures.officeCandidatesSignedOut).signedIn).toBe(false);
      const section = sectionOf(screen.getByRole('heading', { name: 'Who is running' }));
      expect(screen.queryByTestId('office.candidate-menu')).toBeNull();
      expect(screen.queryByTestId('office.runner-menu')).toBeNull();
      expect(within(section).queryAllByRole('button')).toEqual([]);
      // The rows are still links, and the status stands at the row's end, after the line.
      const rows = within(section).getAllByTestId('office.candidate-row');
      expect(rows).toHaveLength(4);
      expect(rows.map(nameOf)).toEqual([
        'Fixture Candidate Lee. Filed Mar 2 · created from public filings. Filed. Party not known yet',
        'Fixture Candidate Ortiz. Filed Feb 20 · created from public filings. Qualified. Party not known yet',
        'Fixture Candidate Park. Registered a campaign committee. Committee registered. Party not known yet',
        'Fixture Candidate Reyes. Filed Feb 25 · created from public filings. No longer running. Party not known yet',
      ]);
      const [first] = rows;
      if (first === undefined) throw new Error('four rows');
      expect(first.getAttribute('role')).toBe('link');
      expect(
        follows(
          within(first).getByText('Filed Mar 2 · created from public filings'),
          within(first).getByText('Filed'),
        ),
      ).toBe(true);
    }
    setViewport(...COMPACT);
  });

  it('opens the report sheet for a candidacy', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeCandidateReport);
      // The sheet is the safety feature's own, drawn once by the page and titled for the target.
      expect(screen.getAllByRole('dialog').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Report this filing match')).toHaveLength(1);
      // The rows it was opened from stand behind it.
      expect(screen.getAllByTestId('office.candidate-row')).toHaveLength(4);
      draw(fixtures.officeCandidates);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByText('Report this filing match')).toBeNull();
    }
    setViewport(...COMPACT);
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
    // The block stands after the people who are running: only what is still collected follows it.
    const section = sectionOf(block);
    expect(
      follows(sectionOf(screen.getByRole('heading', { name: 'Who is running' })), section),
    ).toBe(true);
    expect(section.nextElementSibling).toBe(
      sectionOf(screen.getByTestId('office.still-collecting')),
    );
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
    fireEvent.click(screen.getByTestId('office.incoming-source'));
    expect(document.body.textContent).toContain('Election result');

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
      'The vote was on November 3, 2026. The results are not known yet.',
    );
    expect(screen.getAllByTestId('office.last-ballot-row')).toHaveLength(5);
    fireEvent.click(screen.getByTestId('office.last-ballot-show-all'));
    const rows = screen.getAllByTestId('office.last-ballot-row');
    expect(rows).toHaveLength(6);
    expect(rows[5]?.getAttribute('href')).toBe('/c/fixture-candidate-frye');
    // The next vote is a runoff that is held only where one is needed.
    expect(screen.getByTestId('office.hero').textContent).toContain(
      'Runoff if one is needed, Dec 1, 2026',
    );
    fireEvent.click(screen.getByTestId('office.last-ballot-source'));
    expect(document.body.textContent).toContain('The general election is November 3, 2026.');

    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.last-ballot')).toBeNull();
  });

  it('the last ballot, the newest fact, stands above the results of older votes', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeLastBallot);
    const results = sectionOf(screen.getByRole('heading', { name: 'Results' }));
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

  it('the section an address names takes the focus and draws no ring round itself', () => {
    setViewport(...COMPACT);
    for (const [vm, name] of [
      [fixtures.officeLastBallot, 'On the ballot'],
      [fixtures.officeWinAllKnown, 'What it takes to win'],
      [fixtures.officePresident, 'How it is won'],
    ] as const) {
      draw(vm);
      const target = screen.getByRole('heading', { name }).closest('[tabindex="-1"]');
      expect(target, name).not.toBeNull();
      expect(target === null ? '' : getComputedStyle(target).outlineWidth, name).toBe('0px');
    }
  });

  it('a council of thirty names its source once, and three seats with no name in one line', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeCouncil);
    expect(screen.queryAllByTestId('office.holder-term')).toHaveLength(0);
    const lines = screen.getAllByTestId(/^office\.holder-sources-/u);
    expect(lines).toHaveLength(1);
    expect(screen.getByTestId('office.holders-not-known').textContent).toBe(
      '3 holders not known yet',
    );
    fireEvent.click(lines[0] as HTMLElement);
    const sheet = screen.getByTestId('office.proof-sheet');
    expect(within(sheet).getByRole('heading', { name: '30 people' })).toBeTruthy();
    expect(within(sheet).getAllByTestId(/^office\.proof-sheet-source-\d+$/u)).toHaveLength(1);

    // A winner who does not sit yet stands apart from the seat nobody is known to hold.
    draw(fixtures.officeCouncilMixed);
    expect(screen.getAllByTestId('office.holder-term')).toHaveLength(1);
    expect(screen.getByTestId('office.incoming-1').textContent).toContain(
      'Elected, term begins on Jan 5, 2027',
    );
    expect(screen.getByTestId('office.holders-not-known').textContent).toBe(
      '1 holder not known yet',
    );
  });

  it('one seat of a divided board says that its holder is not known, and a vacant one that it is', () => {
    const base = fixtures.officeNobodyKnown;
    if (base.status !== 'ready') throw new Error('the fixture is ready');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const seat = { ...base.data.office, title: 'Director, Division 3', seats: 1, bodySize: 5 };
      draw({ ...base, data: { ...base.data, office: seat } });
      const line = screen.getByTestId('office.holders-not-known');
      expect(line.textContent).toBe('Holder not known yet');
      // A screen reader hears the same words, after the heading they belong to.
      expect(line.closest('[aria-hidden="true"]')).toBeNull();
      const heading = screen.getByRole('heading', { name: 'Who holds it' });
      expect(heading.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(document.body.textContent).not.toContain('seat is vacant');

      const office = { ...seat, holdersNotKnown: 0, openSeat: 'vacant' as const };
      draw({ ...base, data: { ...base.data, office } });
      expect(screen.queryByTestId('office.holders-not-known')).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Who holds it' })).toBeNull();
      const hero = screen.getByTestId('office.hero-holder');
      expect(hero.textContent).toContain('Open seat');
      expect(hero.textContent).toContain('seat is vacant');
    }
  });

  it('a seat without a name says why in one line, and its proof is one tap away', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeVacant);
      const line = screen.getByTestId('office.unnamed-seats-1');
      expect(line.textContent).toContain('Vacant since Sep 30, 2026, as of Nov 10, 2026');
      // A known answer is no gap.
      expect(document.body.textContent).not.toContain('who holds it');
      expect(screen.queryByTestId('office.holders-not-known')).toBeNull();
      expect(screen.getByRole('heading', { name: 'Who holds it' })).toBeTruthy();
      fireEvent.click(line);
      const sheet = screen.getByTestId('office.proof-sheet');
      expect(sheet.textContent).toContain('wrencounty.example');
      expect(sheet.textContent).toContain('the seat remains vacant since September 30, 2026');
      expect(sheet.textContent).toContain('As of Nov 10, 2026');
      expect(sheet.textContent).toContain('Checked today');
      cleanup();
    }
  });

  it('an answer whose quote and address are withheld shows whose site it is and the days', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeVacantNoQuote);
    fireEvent.click(screen.getByTestId('office.unnamed-seats-1'));
    const sheet = screen.getByTestId('office.proof-sheet');
    expect(sheet.textContent).toContain('Vacant since Sep 30, 2026, as of Nov 10, 2026');
    expect(sheet.textContent).toContain('wrencounty.example');
    expect(sheet.textContent).toContain('As of Nov 10, 2026');
    expect(sheet.textContent).toContain('Checked today');
    expect(sheet.textContent).not.toMatch(/["“”]|null/u);
    expect(sheet.querySelectorAll('a[href]')).toHaveLength(0);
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
    expect(screen.queryByRole('heading', { name: 'Who holds it' })).toBeNull();
  });

  it('a council says which seats have no name and why, and counts the ones nobody has an answer for', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeCouncilListed);
    expect(screen.getByTestId('office.holder-sources-1').textContent).toBe(
      'List of October 2025, checked today.',
    );
    expect(
      screen.getAllByTestId(/^office\.unnamed-seats-/u).map((line) => line.textContent),
    ).toEqual([
      'District 6 Vacant since Sep 30, 2026, as of Nov 10, 2026',
      'District 7 No name was printed on the ballot, as of Nov 3, 2026',
    ]);
    expect(screen.getByTestId('office.holders-not-known').textContent).toBe(
      '1 holder not known yet',
    );
  });

  it('draws the answer of the hook, whose data the page builds, as it draws data that is whole', () => {
    setViewport(...COMPACT);
    const { posts, share, shareMenu, menu, report, block, repostFlow, ...data } = dataOf(
      fixtures.officeCouncilListed,
    );
    const { office, issues, signedIn, publicPage, actions } = data;
    const answered: OfficeAnsweredData = {
      ...{ posts, share, shareMenu, menu, report, block, repostFlow, office, publicPage },
      input: {
        office,
        now: NOW,
        issues,
        signedIn,
        allCandidates: null,
        fieldReport: { status: 'idle', errorCode: null, submit: vi.fn(), reset: vi.fn() },
        publicPage,
        userContentPending: false,
        declaredRunners: { entries: [], total: 0, onShowAll: null },
        callbacks: {
          onRun: actions.onRun,
          onToggleFollow: actions.onToggleFollow,
          onToggleBookmark: actions.onToggleBookmark,
          onToggleFollowPerson: vi.fn(),
          onShowAll: vi.fn(),
          onSelectIssue: vi.fn(),
          onOpenSource: data.onOpenSource,
          onOpenContact: data.onOpenContact,
          onSignInToReport: vi.fn(),
          onRefresh: data.onRefresh,
          onOpenMap: vi.fn(),
        },
      },
    };
    const state = { status: 'ready', refreshing: false, stale: false } as const;
    draw({ ...state, data: completeOffice(answered) });
    const whole = document.body.textContent;
    expect(whole).toContain('Vacant since Sep 30, 2026, as of Nov 10, 2026');
    expect(whole).toContain('County elections office');
    draw({ ...state, data: answered });
    expect(document.body.textContent).toBe(whole);
  });

  it('a term that ended has its mark, and the official pages open outside', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeTermEnded);
    expect(screen.getAllByText(/Term ended, successor not confirmed/).length).toBeGreaterThan(0);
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
      '2 holders not known yet',
    );
    expect(screen.queryByTestId('office.official-link-contact')).toBeNull();

    // With nobody listed the block still stands, and says so; nobody is there to be entrenched.
    draw(fixtures.officeNobodyKnown);
    expect(screen.getByTestId('office.holders-not-known').textContent).toBe('Holder not known yet');
    expect(screen.queryByTestId('office.holder-entrenched')).toBeNull();

    // An office with neither link has no block for them.
    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.official-link-bodyPage')).toBeNull();
    expect(screen.queryByText('Official pages')).toBeNull();
  });

  it('the contact points stand after the holders and after where the office is', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeContactPoints);
    const block = sectionOf(screen.getByTestId('office.contact'));
    const holders = sectionOf(screen.getByRole('heading', { name: 'Who holds it' }));
    const where = sectionOf(screen.getByRole('heading', { name: 'Where it is' }));
    const order = [...(block.parentElement?.children ?? [])];
    expect(order.indexOf(block)).toBeGreaterThan(order.indexOf(holders));
    expect(order.indexOf(block)).toBeGreaterThan(order.indexOf(where));
    expect(screen.getByRole('heading', { name: 'Contact this office' })).toBeTruthy();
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
    const source = screen.getByTestId('office.contact-source-phone-1');
    expect(source.textContent).toBe('wrentown.example. Checked Nov 10.');
    expect(source.getAttribute('href')).toBe('https://www.wrentown.example/contact');

    await act(async () => Promise.resolve());
    expect(screen.queryByText(/No app on this device/u)).toBeNull();
    outcome = 'failed';
    fireEvent.click(call);
    expect(await screen.findByText(/No app on this device can open this/u)).toBeTruthy();
  });

  it('a few contacts stand open, and one button shows the rest', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeContactPoints);
    const rows = (): number =>
      within(screen.getByTestId('office.contact')).getAllByRole('listitem').length;
    expect(rows()).toBe(4);
    const more = screen.getByTestId('office.contact-show-all');
    expect(nameOf(more)).toBe('Show all 8 contacts');
    fireEvent.click(more);
    expect(rows()).toBe(8);
    expect(screen.getByTestId('office.contact-phone-2').textContent).toContain(
      'Part of the town governmentMay be out of date.',
    );
    expect(nameOf(more)).toBe('Show fewer contacts');
    fireEvent.click(more);
    expect(rows()).toBe(4);
    draw(fixtures.officeContactPhoneOnly);
    expect(rows()).toBe(1);
    expect(screen.queryByTestId('office.contact-show-all')).toBeNull();
  });

  it('a source that is the same for every contact is named once, under them all', () => {
    setViewport(...COMPACT);
    const vm = fixtures.officeContactPoints;
    if (vm.status !== 'ready') throw new Error('the fixture is ready');
    const groups = (vm.data.contact?.groups ?? []).map((group) => ({
      ...group,
      entries: group.entries.map((entry) => ({ ...entry, checkedOn: '2026-11-10' })),
    }));
    draw({ ...vm, data: { ...vm.data, contact: { groups } } });
    const sources = screen.getAllByTestId(/^office\.contact-source/u);
    expect(sources.map((source) => source.textContent)).toEqual([
      'All from wrentown.example. Checked Nov 10.',
    ]);
  });

  it('nothing on file is said once, and an office with no contacts has no block', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeContactNotKnown);
    // It is named with everything else that is not known, and no section stands for it.
    expect(screen.queryByTestId('office.contact')).toBeNull();
    const said = screen.getByTestId('office.contact-not-known');
    expect(said.textContent).toBe('How to reach this office is not known yet.');
    expect(screen.getByTestId('office.still-collecting').contains(said)).toBe(true);
    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.contact')).toBeNull();
    expect(screen.queryByText('Contact this office')).toBeNull();
  });

  it("the government's contact page stands in the contact block and nowhere else", () => {
    setViewport(...COMPACT);
    const vm = fixtures.officeTermEnded;
    if (vm.status !== 'ready') throw new Error('the fixture is ready');
    draw({ ...vm, data: { ...vm.data, contact: { groups: [] } } });
    expect(screen.queryByTestId('office.official-link-contact')).toBeNull();
    expect(screen.getByTestId('office.official-link-bodyPage')).toBeTruthy();
    expect(screen.queryByTestId('office.contact-not-known')).toBeNull();
    expect(nameOf(screen.getByTestId('office.contact-open-contact-page-1'))).toContain(
      'Contact the town',
    );
    // With that page alone no block of official pages is left.
    const { office } = vm.data;
    draw({
      ...vm,
      data: { ...vm.data, contact: { groups: [] }, office: { ...office, bodyPageUrl: null } },
    });
    expect(screen.queryByText('Official pages')).toBeNull();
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
    // Nothing stands between the page's sources and its last block.
    const sources = sectionOf(screen.getByRole('heading', { name: 'Sources' }));
    expect(sources.nextElementSibling).toBe(
      sectionOf(screen.getByTestId('office.still-collecting')),
    );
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

  it('the tracks sheet points to Run', () => {
    setViewport(...COMPACT);
    const hint = 'Tap Run for a step-by-step plan with these dates.';
    for (const [name, fixture] of [
      ['officeReady', fixtures.officeReady],
      ['officeClosed', fixtures.officeClosed],
    ] as const) {
      draw(fixture);
      fireEvent.click(screen.getByTestId('office.steps-open'));
      const sheet = screen.getByTestId('office.steps-sheet');
      // One quiet line, once, after the caution: the last words of the sheet.
      expect(sheet.textContent.split(hint), name).toHaveLength(2);
      expect(sheet.textContent.endsWith(hint), name).toBe(true);
      expect(follows(within(sheet).getByText(CAUTION), within(sheet).getByText(hint)), name).toBe(
        true,
      );
    }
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

  it('the sections stand in their order, and the ones of a later build are absent', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    // No post tags the office, so the page has no head for them.
    expect(screen.queryByRole('heading', { name: 'Posts' })).toBeNull();
    // The sections of this page, in their order: what a person decides with, then the rest.
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Who holds it',
      'What you could change',
      'Who is running',
      'Pay and time',
      'Filing',
      'Where it is',
      'How the district votes',
      'Results',
      'How hard, how much',
      'What it controls',
      'Budget',
      'Sources',
      // The fixture's record holds nothing of what winning takes: its section is named here.
      'Still collecting',
    ]);
    // The board's section is drawn for a board alone.
    draw(fixtures.officeBoard);
    expect(screen.getByRole('heading', { name: 'Board control' })).toBeTruthy();
    expect(screen.getByTestId('office.field-seatsUpNext').textContent).toContain(
      '3 of 7 seats are up',
    );
  });

  it('the results, the lean and the scores stand in their blocks', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    const budget = sectionOf(screen.getByRole('heading', { name: 'Budget' }));
    const results = sectionOf(screen.getByTestId('office.results'));
    const lean = sectionOf(screen.getByTestId('office.lean'));
    const holders = sectionOf(screen.getByRole('heading', { name: 'Who holds it' }));
    const filing = sectionOf(screen.getByRole('heading', { name: 'Filing' }));
    const effort = sectionOf(screen.getByTestId('office.meter-ease'));
    const sources = sectionOf(screen.getByRole('heading', { name: 'Sources' }));
    const order = [holders, filing, lean, results, effort, budget, sources];
    order.slice(1).forEach((block, index) => {
      const before = order[index];
      expect(
        before !== undefined && before !== block && follows(before, block),
        String(index),
      ).toBe(true);
    });
    expect(within(effort).getByTestId('office.meter-impact')).toBeTruthy();

    // The table: a caption, four columns, and a row a result, newest first.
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
    expect(screen.queryByTestId('office.holder-entrenched')).toBeNull();

    // Both meters carry their score and their words; neither panel is open before a press.
    expect(nameOf(screen.getByTestId('office.meter-ease'))).toContain('Average to win');
    expect(nameOf(screen.getByTestId('office.meter-impact'))).toContain('High on Property taxes');
    expect(screen.queryByTestId('office.ease-inputs')).toBeNull();
    expect(screen.queryByTestId('office.impact-inputs')).toBeNull();

    // The campaign's time and cost are estimates, and the cost is said here and nowhere else.
    expect(screen.getByTestId('office.field-effortHours').textContent).toMatch(
      /about 1,150 hours/iu,
    );
    expect(screen.getByTestId('office.field-effortCostCents').textContent).toMatch(
      /about \$6,950/iu,
    );
    expect(document.body.textContent.split('$6,950')).toHaveLength(2);
    // What the estimate assumes, one sentence each.
    const estimate = screen.getByTestId('office.estimate-details');
    expect(estimate.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('office.effort-assumption-filing_fee')).toBeNull();
    fireEvent.click(estimate);
    expect(estimate.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('office.effort-assumption-conversations_per_vote').textContent).toBe(
      '3 conversations for each vote needed',
    );
    expect(screen.getByTestId('office.effort-assumption-filing_fee').textContent).toBe(
      'Filing fee: $1,500',
    );
  });

  it('the map card opens the place on the map', () => {
    setViewport(...COMPACT);
    const onOpen = vi.fn<() => void>();
    const data = dataOf(fixtures.officeReady);
    draw(readyWith({ where: { ...data.where, onOpen } }));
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
    const still = screen.getByTestId('office.mini-map');
    expect(still.getAttribute('role')).not.toBe('button');
    expect(still.closest('a')).toBeNull();
  });

  it('the map stands under the action card on a wide window, and once on every window', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      const where = String(viewport[0]);
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeReady);
      const map = screen.getByTestId('office.mini-map');
      const wide = viewport === EXPANDED;
      // Beside the page the card says the place itself, with no head over it.
      expect(screen.queryAllByRole('heading', { name: 'Where it is' }), where).toHaveLength(
        wide ? 0 : 1,
      );
      if (!wide) continue;
      // It is read and reached after the actions and before the first facts.
      expect(follows(screen.getByTestId('office.run-button'), map)).toBe(true);
      expect(follows(map, screen.getByTestId('office.first-facts'))).toBe(true);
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
    const credit = screen.getByTestId('office.mini-map-credit');
    expect(within(credit).getAllByRole('link')).toHaveLength(3);
    // With no shape there is no map to come, and nothing to credit.
    draw(readyWith({ where: { ...where, outline: null } }));
    expect(screen.queryByText('Map data')).toBeNull();
  });

  it('the room over the section after the map takes no press from the credits that reach into it', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    let section = screen.getByTestId('office.mini-map').parentElement;
    while (section !== null && section.style.paddingTop !== '24px') section = section.parentElement;
    const next = section?.nextElementSibling as HTMLElement | null;
    expect(next?.style.paddingTop).toBe('24px');
    for (const each of [section, next]) {
      expect(each?.className).toContain('r-pointerEvents');
      expect(getComputedStyle(each as Element).pointerEvents).toBe('none');
      // What the section holds is pressed as ever.
      expect(getComputedStyle(each?.firstElementChild as Element).pointerEvents).toBe('auto');
    }
  });

  it("the members line leaves the last line of the credits its target's room", () => {
    setViewport(...COMPACT);
    const { where } = dataOf(fixtures.officeMembersOnly);
    draw(fixtures.officeMembersOnly);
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
    expect(roomOver()).toBe('8px');
  });

  it('a figure opens the panel its score is worked out in', () => {
    setViewport(...COMPACT);
    // A page with no "What it takes to win" block: every part of it is switched off.
    const data = dataOf(fixtures.officeReady);
    draw(readyWith({ win: { ...data.win, headline: [], parts: [] } }));
    expect(screen.queryByTestId('office.win-path')).toBeNull();
    // The votes to win are an input of Ease.
    const votes = screen.getByTestId('office.hero-votes');
    expect(votes.getAttribute('role')).toBe('button');
    fireEvent.click(votes);
    const ease = screen.getByTestId('office.ease-inputs');
    expect(ease.textContent).toContain('Votes to win: about 4,523.');
    expect(ease.textContent).toContain('example.test');
    expect(screen.queryByTestId('office.impact-inputs')).toBeNull();
    expect(screen.getByTestId('office.meter-ease').getAttribute('aria-expanded')).toBe('true');
    // The impact opens the other panel, and the first stays open.
    const deal = screen.getByTestId('office.deal-line');
    fireEvent.click(within(deal).getByRole('button', { name: /High/u }));
    expect(screen.getByTestId('office.impact-inputs').textContent).toContain(
      'This office decides on Property taxes.',
    );
    expect(screen.getByTestId('office.ease-inputs')).toBeTruthy();
    // Pressing a figure again leaves its panel open: a figure opens, it does not close.
    fireEvent.click(votes);
    expect(screen.getByTestId('office.ease-inputs')).toBeTruthy();
  });

  it('a meter opens and closes its own panel', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    const impact = screen.getByTestId('office.meter-impact');
    expect(impact.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(impact);
    const panel = screen.getByTestId('office.impact-inputs');
    expect(panel.textContent).toContain('People in this district: 100,000.');
    expect(panel.textContent).toContain('One person holds this office.');
    expect(panel.textContent).toContain('A term lasts 4 years.');
    expect(screen.getByTestId('office.meter-impact').getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByTestId('office.ease-inputs')).toBeNull();
    fireEvent.click(screen.getByTestId('office.meter-impact'));
    expect(screen.queryByTestId('office.impact-inputs')).toBeNull();

    // A panel's last row opens the page's sources.
    fireEvent.click(screen.getByTestId('office.meter-ease'));
    expect(screen.queryByTestId('office.sources-sheet')).toBeNull();
    fireEvent.click(screen.getByTestId('office.ease-inputs-sources'));
    expect(screen.getByTestId('office.sources-sheet')).toBeTruthy();
  });

  it('the primary decides, and a holder nobody runs against', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePrimaryDecides);
    const notice = screen.getByTestId('office.lean-primary-decides');
    expect(notice.textContent).toBe('The primary decides this one.');
    expect(sectionOf(notice)).toBe(sectionOf(screen.getByTestId('office.lean')));
    expect(nameOf(screen.getByTestId('office.lean'))).toBe(
      'How the district votes: D+17, approximate.',
    );

    draw(fixtures.officeEntrenched);
    const entrenched = screen.getByTestId('office.holder-entrenched');
    expect(entrenched.textContent).toBe(
      'May be entrenched: nobody has run against the holder in years.',
    );
    expect(sectionOf(entrenched)).toBe(
      sectionOf(screen.getByRole('heading', { name: 'Who holds it' })),
    );
    // Nobody else ran in either of the elections on record.
    expect(
      within(screen.getByTestId('office.results')).getAllByText('Nobody else ran'),
    ).toHaveLength(2);

    // Votes for somebody who is not listed: no more than that nobody else is.
    const alone = dataOf(fixtures.officeEntrenched);
    const results = alone.office.results.map((each) => ({ ...each, totalVotes: 40_000 }));
    draw(readyWith({ ...alone, office: { ...alone.office, results } }));
    expect(screen.getByTestId('office.holder-entrenched').textContent).toBe(
      'May be entrenched: nobody else has been listed against the holder in years.',
    );
  });

  it('a holder’s campaign cash opens the report it is from', () => {
    setViewport(...COMPACT);
    const onOpenSource = vi.fn<(url: string) => void>();
    draw(readyWith({ onOpenSource }));
    const cash = screen.getByTestId('office.field-cashOnHandCents');
    expect(cash.textContent).toContain('Campaign cash');
    expect(cash.textContent).toMatch(/\$12,500 on \S/u);
    expect(cash.textContent).not.toMatch(/about/iu);
    fireEvent.click(cash);
    expect(onOpenSource).toHaveBeenCalledWith('https://example.test/fixture-campaign-finance');
  });

  it('an office nobody has scored says so', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeAllUnknown);
    // No meter, no table and no figure stands empty: the page names those sections once, at its end.
    for (const id of [
      'office.meter-ease',
      'office.meter-impact',
      'office.results',
      'office.lean',
      'office.lean-primary-decides',
      'office.holder-entrenched',
      'office.field-effortHours',
      'office.field-effortCostCents',
      'office.deal-line',
    ]) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    const still = screen.getByTestId('office.still-collecting');
    expect(still.textContent).toContain('results');
    expect(still.textContent).toContain('how hard it is');
    expect(sectionOf(still).nextElementSibling).toBeNull();
    // The row of the place has no target.
    const map = screen.queryByTestId('office.mini-map');
    expect(map?.getAttribute('role') ?? null).not.toBe('button');
    expect(map?.closest('a') ?? null).toBeNull();
  });

  it('every act-on field shows its footing', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    // The pay stands once, first of all: what it is over it, its period under it, its source below.
    const pay = screen.getByTestId('office.field-payAmountCents');
    expect(pay.textContent.replace(/\s+/gu, ' ')).toBe('Pay $52,900 a year, plus benefits');
    const first = screen.getByTestId('office.first-facts');
    expect(first.contains(pay)).toBe(true);
    expect(within(first).getByTestId('office.source-link-hero-1')).toBeTruthy();
    expect(document.body.textContent.split('$52,900')).toHaveLength(2);
    // The fee and the place: each row is a button that opens its footing.
    for (const field of ['filingFeeCents', 'whereToFile']) {
      const row = screen.getByTestId(`office.field-${field}`);
      expect(row.getAttribute('role'), field).toBe('button');
    }
    // The deadline: its own source row inside the block.
    const deadline = screen.getByTestId('office.field-filingDeadline');
    expect(within(deadline).getByTestId('office.source-link-deadline')).toBeTruthy();

    fireEvent.click(screen.getByTestId('office.field-filingFeeCents'));
    // The value's own footing: the field's name, the value as shown, and its one source.
    const sheet = screen.getByTestId('office.proof-sheet');
    expect(within(sheet).getByRole('heading', { name: '$50' })).toBeTruthy();
    expect(sheet.textContent).toContain('Filing fee');
    expect(within(sheet).getAllByRole('link')).toHaveLength(1);
    expect(screen.queryByTestId('office.sources-sheet')).toBeNull();

    draw(fixtures.officeAllUnknown);
    for (const field of ['payAmountCents', 'filingFeeCents', 'whereToFile', 'filingDeadline']) {
      expect(screen.queryByTestId(`office.field-${field}`), field).toBeNull();
    }
    // An unknown is said once: no section of an office with no proof draws a source row.
    expect(screen.queryByTestId('office.source-link-pay-1')).toBeNull();
    expect(screen.queryByTestId('office.source-link-deadline')).toBeNull();
    expect(screen.queryByTestId('office.sources-open-1')).toBeNull();
  });

  it('the deadline has its four parts', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    const block = screen.getByTestId('office.field-filingDeadline');
    expect(block.textContent).toContain('Closes Fri, Nov 27 at 5:00 pm Eastern.');
    const source = within(block).getByTestId('office.source-link-deadline');
    expect(nameOf(source)).toMatch(/(High|Medium|Low) confidence/u);
    const filing = sectionOf(block);
    expect(filing.textContent.split(CAUTION)).toHaveLength(2);
    // The block's wrapper is what a journey's screenshot masks.
    expect(screen.getByTestId('office.deadline-live').contains(block)).toBe(true);
  });

  it('deadline conflict', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeDeadlineConflict);
    const filing = sectionOf(screen.getByTestId('office.field-filingDeadline'));
    // A warning that names both dates, above the block, which shows the earlier one.
    const warning = within(filing).getByText(/^Two sources give different dates/u);
    expect(warning.textContent).toContain('Fri, Nov 27');
    expect(warning.textContent).toContain('Mon, Nov 30');
    expect(screen.getByTestId('office.field-filingDeadline').textContent).toContain(
      'Closes Fri, Nov 27',
    );
  });

  it('seven days', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeDeadlineSoon);
    const block = screen.getByTestId('office.field-filingDeadline');
    expect(block.textContent).toContain('5 days to file');
    // Never a day count without its date.
    expect(block.textContent).toMatch(/Closes \w{3}, Nov 20/u);
  });

  it('names each unknown fact once, and draws nothing in its place', { timeout: 30_000 }, () => {
    const unknown = new RegExp(english('common:notKnownYet'), 'giu');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of [
        ['officeAllUnknown', fixtures.officeAllUnknown],
        ['officeGaps', fixtures.officeGaps],
        ['officeMinimal', fixtures.officeMinimal],
      ] as const) {
        draw(vm);
        const where = `${name} at ${String(viewport[0])}`;
        const { sections } = dataOf(vm);
        // A fact is on the page or it is not: none is a tile or a row that says it is unknown.
        for (const field of document.querySelectorAll('[data-testid^="office.field-"]')) {
          const id = field.getAttribute('data-testid') ?? '';
          expect(field.textContent, `${where}: ${id}`).not.toMatch(unknown);
          expect(field.textContent, `${where}: ${id}`).not.toMatch(/[\u2012-\u2015]|N\/A|TBD/u);
        }
        // One card at the end names them all, a line for each section that lacks something, and one
        // way to tell a source; a section that holds nothing is in its first sentence.
        const still = screen.getByTestId('office.still-collecting');
        const lines = screen.queryAllByTestId(/^office\.missing-/u);
        for (const line of lines) {
          expect(still.contains(line), where).toBe(true);
          expect(line.textContent, where).not.toMatch(unknown);
        }
        expect(sectionOf(still).nextElementSibling, where).toBeNull();
        const drawn = lines.map((line) => line.getAttribute('data-testid'));
        expect(new Set(drawn).size, where).toBe(drawn.length);
        for (const id of sections.empty) {
          expect(drawn, `${where}: ${id}`).not.toContain(`office.missing-${id}`);
        }
        expect(screen.getAllByTestId('office.still-collecting'), where).toHaveLength(1);
      }
      // A page that lacks nothing it could name has no such list.
      draw(fixtures.officeReady);
      const { empty } = dataOf(fixtures.officeReady).sections;
      expect(screen.queryAllByTestId('office.still-collecting')).toHaveLength(
        empty.length === 0 ? 0 : 1,
      );
    }
    setViewport(...COMPACT);
  });

  it('"Tell us a source" opens the report, and leads a visitor to an account', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeGaps);
    const pressTell = (): void => {
      const [tell] = screen.getAllByRole('button', { name: 'Tell us a source' });
      if (tell === undefined) throw new Error('the page asks for a source');
      fireEvent.click(tell);
    };
    pressTell();
    expect(screen.getByTestId('office.report-sheet')).toBeTruthy();

    const onSignInToReport = vi.fn();
    const data = dataOf(fixtures.officeGaps);
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, signedIn: false, fieldReport: null, onSignInToReport },
    });
    pressTell();
    expect(onSignInToReport).toHaveBeenCalledTimes(1);

    // With nowhere to lead, no control is drawn, and the list still stands.
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, fieldReport: null, onSignInToReport: null },
    });
    expect(screen.queryByRole('button', { name: 'Tell us a source' })).toBeNull();
    expect(screen.getByTestId('office.still-collecting')).toBeTruthy();
  });

  it('"Tell us a source" pressed before it is known who is here waits, then opens the report or sign-in', () => {
    setViewport(...COMPACT);
    const data = dataOf(fixtures.officeGaps);
    const onSignInToReport = vi.fn();
    const unknown = {
      ...data,
      signedIn: false,
      fieldReport: null,
      reportWaits: true,
      onSignInToReport,
    };
    const visitor = { ...unknown, reportWaits: false };
    const member = { ...data, reportWaits: false, onSignInToReport: null };
    const Page = ({ answer }: { answer: OfficeReadyData }): JSX.Element => {
      const [shown, setShown] = useState<OfficeReadyData>(unknown);
      return (
        <>
          <OfficeScreenView
            vm={{ status: 'ready', refreshing: false, stale: false, data: shown }}
          />
          <button
            type="button"
            data-testid="answer"
            onClick={() => {
              setShown(answer);
            }}
          />
        </>
      );
    };
    for (const answer of [member, visitor]) {
      cleanup();
      onSignInToReport.mockClear();
      renderWithProviders(<Page answer={answer} />);
      const [tell] = screen.getAllByRole('button', { name: 'Tell us a source' });
      if (tell === undefined) throw new Error('the page asks for a source');
      fireEvent.click(tell);
      expect(onSignInToReport).not.toHaveBeenCalled();
      expect(screen.queryByTestId('office.report-sheet')).toBeNull();
      fireEvent.click(screen.getByTestId('answer'));
      expect(onSignInToReport).toHaveBeenCalledTimes(answer === visitor ? 1 : 0);
      expect(screen.queryByTestId('office.report-sheet') === null).toBe(answer === visitor);
    }
  });

  it('prefixes low-confidence figures with about', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeLowConfidence);
    const about = english('common:about');
    // The pay and the votes on the first tiles: the word stands before the figure, on its line.
    const pay = screen.getByTestId('office.field-payAmountCents');
    expect(pay.textContent).toContain(`${about} $52,900`);
    const facts = screen.getByTestId('office.first-facts');
    expect(facts.textContent).toMatch(new RegExp(`${about}\\s?\\$52,900`, 'u'));
    expect(facts.textContent).toMatch(new RegExp(`${about}\\s?2,100`, 'u'));
    // The word comes with the confidence: the same pay with a high one is stated plain.
    draw(fixtures.officeReady);
    const plain = screen.getByTestId('office.field-payAmountCents').textContent;
    expect(plain).toContain('$52,900');
    expect(plain).not.toContain(about);
  });

  it('names both dates on a deadline conflict', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeDeadlineConflict);
    const block = screen.getByTestId('office.field-filingDeadline');
    // The warning stands in the block, above the ring, and names each date with where it is from.
    const warning = within(block).getByText(/^Two sources give different dates/u);
    expect(warning.textContent).toContain('Fri, Nov 27 under Fixture Code 10-2');
    expect(warning.textContent).toContain('Mon, Nov 30 from elections.wrencounty.example');
    // The earlier date is the one shown and counted.
    expect(block.textContent).toContain('Filing closes in 12 days');
    expect(block.textContent).toContain('Closes Fri, Nov 27');
    expect(block.textContent).not.toContain('Closes Mon, Nov 30');
    // The date shown keeps its own source row under it, which opens that source's link.
    const source = within(block).getByTestId('office.source-link-deadline');
    expect(nameOf(source)).toContain('wrencounty.example');
    fireEvent.click(source);
    const sheet = screen.getByTestId('office.sources-sheet');
    expect(sheet.textContent).toContain('Filing deadline');
    expect(within(sheet).getAllByRole('link')).toHaveLength(1);
  });

  it('keeps the caution sentence with every deadline', () => {
    setViewport(...COMPACT);
    const caution = english('common:confirmBeforeFiling');
    const dated = [
      ['officeReady', fixtures.officeReady],
      ['officeDeadlineSoon', fixtures.officeDeadlineSoon],
      ['officeDeadlineConflict', fixtures.officeDeadlineConflict],
    ] as const;
    for (const [name, vm] of dated) {
      draw(vm);
      const block = screen.getByTestId('office.field-filingDeadline');
      // Once, in the block that states the date.
      expect(block.textContent.split(caution), name).toHaveLength(2);
      expect(block.textContent, name).toMatch(/Closes \w{3}, Nov \d{2}/u);
    }
  });

  it('opening the sources sheet', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.sources-sheet')).toBeNull();
    const rows = screen.getAllByTestId(/^office\.sources-open-\d+$/u);
    expect(rows).toHaveLength(1);
    expect(nameOf(screen.getByTestId('office.sources-open-1'))).toBe('View all 3 sources');
    fireEvent.click(screen.getByTestId('office.sources-open-1'));
    const sheet = screen.getByTestId('office.sources-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Sources' })).toBeTruthy();
    expect(sheet.textContent.split(CAUTION)).toHaveLength(2);
    // One external link per source, and the app fetches none of them.
    const links = within(sheet).getAllByRole('link');
    expect(links).toHaveLength(3);
    for (const link of links) {
      expect(link.getAttribute('href')).toMatch(/^https:\/\/wrencounty\.example\//u);
    }
    // A signed-in person can report a mistake from the sheet.
    fireEvent.click(within(sheet).getByTestId('office.sources-sheet-report'));
    expect(screen.getByTestId('office.report-sheet')).toBeTruthy();
  });

  it('a power opens its own source', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    const [power] = dataOf(fixtures.officeReady).office.powers;
    if (power === undefined) {
      throw new Error('the ready office has a power');
    }
    const row = screen.getByTestId(`office.power-${power.powerId}`);
    expect(nameOf(row)).toContain(power.name);
    expect(nameOf(row)).toContain(power.description);
    fireEvent.click(row);
    // The power's footing: its name, the text it was read from and its link.
    const sheet = screen.getByTestId('office.proof-sheet');
    expect(within(sheet).getByRole('heading', { name: power.name })).toBeTruthy();
    expect(power.quote).not.toBeNull();
    expect(sheet.textContent).toContain(power.quote ?? '');
    expect(
      within(sheet)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([power.sourceUrl]);
    expect(screen.queryByTestId('office.sources-sheet')).toBeNull();
  });

  it('tracks sheet', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    fireEvent.click(screen.getByTestId('office.steps-open'));
    const sheet = screen.getByTestId('office.steps-sheet');
    expect(within(sheet).getByRole('heading', { name: 'How to file' })).toBeTruthy();
    expect(within(sheet).getByRole('heading', { name: 'Nonpartisan' })).toBeTruthy();
    expect(within(sheet).getByText('Opens')).toBeTruthy();
    expect(within(sheet).getByText('Closes')).toBeTruthy();
    expect(sheet.textContent.split(CAUTION)).toHaveLength(2);
    // The track's source opens the sources sheet in this one's place.
    fireEvent.click(within(sheet).getByTestId('office.source-link-track-1'));
    expect(screen.getByTestId('office.sources-sheet')).toBeTruthy();

    // No election: no way to the steps.
    draw(fixtures.officeNoElection);
    expect(screen.queryByTestId('office.steps-open')).toBeNull();
  });

  it('field report', () => {
    setViewport(...COMPACT);
    const onSubmit = vi.fn();
    const onReset = vi.fn();
    draw(withReport(fixtures.officeReady, { onSubmit, onReset }));
    fireEvent.click(screen.getByTestId('office.report-open'));
    const sheet = screen.getByTestId('office.report-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Report a mistake' })).toBeTruthy();
    // Something else about the office, the two about its holder, then the 24 fields.
    const choices = within(sheet).getAllByRole('radio');
    expect(choices).toHaveLength(27);
    expect(choices.slice(0, 3).map((choice) => choice.textContent)).toEqual([
      'Something else about this office',
      'The wrong person is named as the holder',
      'The holder is no longer in office',
    ]);

    const send = screen.getByTestId('office.report-send');
    expect(nameOf(send)).toBe('Add a note or a link');
    expect(send.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(send);
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('office.report-message'), {
      target: { value: '  The fee went up this year.  ' },
    });
    expect(nameOf(screen.getByTestId('office.report-send'))).toBe('Send');
    expect(screen.getByTestId('office.report-send').getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(screen.getByTestId('office.report-send'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenLastCalledWith({
      field: null,
      message: 'The fee went up this year.',
      sourceUrl: null,
    });

    // A field and a link: the field goes by its stored name, and a link alone is enough.
    fireEvent.click(screen.getByTestId('office.report-field-filing_fee_cents'));
    fireEvent.change(screen.getByTestId('office.report-message'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('office.report-link'), {
      target: { value: 'https://wrencounty.example/fees' },
    });
    fireEvent.click(screen.getByTestId('office.report-send'));
    expect(onSubmit).toHaveBeenLastCalledWith({
      field: 'filing_fee_cents',
      message: null,
      sourceUrl: 'https://wrencounty.example/fees',
    });
    // What can be wrong about the holder is a choice of its own.
    fireEvent.click(screen.getByText('The holder is no longer in office'));
    fireEvent.click(screen.getByTestId('office.report-send'));
    expect(onSubmit).toHaveBeenLastCalledWith({
      field: 'no_longer_in_office',
      message: null,
      sourceUrl: 'https://wrencounty.example/fees',
    });
    // The whole office is no field.
    fireEvent.click(screen.getByTestId('office.report-field-whole'));
    fireEvent.click(screen.getByTestId('office.report-send'));
    expect(onSubmit).toHaveBeenLastCalledWith({
      field: null,
      message: null,
      sourceUrl: 'https://wrencounty.example/fees',
    });

    // Closing puts the report back and drops what was typed.
    expect(onReset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('office.report-sheet-grabber'));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('the report sheet starts its focus on the first option, not on its scroll area', () => {
    setViewport(...EXPANDED);
    draw(fixtures.officeReady);
    fireEvent.click(screen.getByTestId('office.report-open'));
    const first = screen.getByTestId('office.report-field-whole');
    expect(first.getAttribute('role')).toBe('radio');
    // The form's scroll area: the box round the options that scrolls.
    let area: HTMLElement | null = screen.getByTestId('office.report-field');
    while (area !== null && window.getComputedStyle(area).overflowY !== 'auto') {
      area = area.parentElement;
    }
    if (area === null) {
      throw new Error('the form stands in no scroll area');
    }
    expect(screen.getByTestId('office.report-sheet').contains(area)).toBe(true);
    // A browser lets a script focus an area that scrolls; this document does not, so the test
    // says it for the browser.
    area.setAttribute('tabindex', '-1');
    area.focus();
    expect(document.activeElement).not.toBe(area);

    // Focus that leaves the sheet is brought back to the first thing in it that takes one: the
    // first option, which is the group's one stop, and never the scroll area before it.
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(document.activeElement).toBe(first);
    outside.remove();
    setViewport(...COMPACT);
  });

  it('field report states', () => {
    setViewport(...COMPACT);
    const onReset = vi.fn();
    draw(withReport(fixtures.officeReportSent, { onReset }));
    fireEvent.click(screen.getByTestId('office.report-open'));
    let sheet = screen.getByTestId('office.report-sheet');
    expect(sheet.textContent).toContain('Thanks. We check reports against official sources.');
    expect(screen.queryByTestId('office.report-send')).toBeNull();
    expect(nameOf(screen.getByTestId('office.report-close'))).toBe('Close');
    fireEvent.click(screen.getByTestId('office.report-close'));
    expect(onReset).toHaveBeenCalledTimes(1);

    draw(fixtures.officeReportLinkInvalid);
    fireEvent.click(screen.getByTestId('office.report-open'));
    sheet = screen.getByTestId('office.report-sheet');
    // The refusal of the link is said at the link's field, and nowhere else.
    const alerts = within(sheet).getAllByRole('alert');
    expect(alerts.map((alert) => alert.textContent)).toEqual([english('errors:link_invalid')]);

    draw(fixtures.officeReportError);
    fireEvent.click(screen.getByTestId('office.report-open'));
    sheet = screen.getByTestId('office.report-sheet');
    expect(sheet.textContent).toContain(english('errors:account_too_new'));
    expect(sheet.textContent).not.toContain(english('errors:link_invalid'));

    draw(fixtures.officeReportSending);
    fireEvent.click(screen.getByTestId('office.report-open'));
    expect(screen.getByTestId('office.report-send').getAttribute('aria-busy')).toBe('true');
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

  it('signed out has no report button', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeSignedOut);
    expect(screen.queryByTestId('office.report-open')).toBeNull();
    fireEvent.click(screen.getByTestId('office.sources-open-1'));
    expect(screen.queryByTestId('office.sources-sheet-report')).toBeNull();
  });

  it('a report waits for a connection', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeStale);
    const report = screen.getByTestId('office.report-open');
    expect(nameOf(report)).toBe('Needs a connection');
    expect(report.getAttribute('aria-disabled')).toBe('true');
    // The two actions are drawn as usual.
    expect(nameOf(screen.getByTestId('office.follow-button'))).toBe('Follow');
  });

  it.each([
    ['beside the action card', ...EXPANDED],
    ['in a window with no room to spare beside the content', 700, 900],
  ])('%s the page leaves a focus ring its room', (_where, width, height) => {
    setViewport(width, height);
    draw(fixtures.officeRecordComplete);
    // The page's scroll area cuts off what leaves it, and the button of the sources stands at
    // the content's own edge.
    let area: HTMLElement | null = screen.getByTestId('office.sources-open-1');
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
    const days = within(card).getByTestId('office.action-card-days-live');
    expect(days.textContent).toContain('12');
    expect(days.textContent).toContain('days left');
    expect(days.textContent).toContain('Nov 27');
    // The deadline is one target that leads to Filing, and the card says nothing else.
    const filing = within(card).getByTestId('office.action-card-filing');
    expect(filing.getAttribute('role')).toBe('button');
    expect(filing.textContent).toContain(CAUTION);
    expect(within(card).getAllByRole('button')).toHaveLength(4);

    // What nobody knows is not on the card: it keeps the actions alone.
    draw(fixtures.officeAllUnknown);
    const bare = screen.getByTestId('office.action-card');
    expect(within(bare).queryByTestId('office.action-card-filing')).toBeNull();
    expect(within(bare).queryByTestId('office.action-card-days-live')).toBeNull();
    expect(within(bare).getAllByRole('button')).toHaveLength(3);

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
    expect(hero.textContent).toContain('General election, Apr 6, 2027');
    // The drawing beside the title is skipped by a screen reader: the words say the office.
    const drawing = heading.parentElement?.parentElement?.querySelector('svg');
    expect(drawing?.closest('[aria-hidden="true"]')).not.toBeNull();

    // The facts a person asks first, then their sources, over its edge.
    const facts = screen.getByTestId('office.first-facts');
    expect(follows(hero, facts)).toBe(true);
    const deadline = within(facts).getByTestId('office.hero-deadline-live');
    expect(deadline.textContent).toContain('Filing deadline');
    expect(deadline.textContent).toContain('Fri, Nov 27');
    expect(deadline.textContent).toContain('12');
    expect(deadline.textContent).toContain('days left');
    // A deadline's date never stands without the caution.
    expect(deadline.textContent).toContain(CAUTION);
    const text = facts.textContent;
    const order = ['Pay', '$52,900', 'Votes to win', 'Filing deadline'];
    expect(order.map((word) => text.indexOf(word))).toEqual(
      [...order.map((word) => text.indexOf(word))].sort((one, other) => one - other),
    );
    expect(order.every((word) => text.includes(word))).toBe(true);
    // Who holds the office is said in its own section, which stands on every such page.
    expect(within(facts).queryByTestId('office.hero-holder')).toBeNull();
    expect(facts.textContent).not.toContain('Carol Wynn');
    const source = within(facts).getByTestId('office.source-link-hero-1');
    expect(nameOf(source)).toMatch(/(High|Medium|Low) confidence/u);
    expect(follows(deadline, source)).toBe(true);
    fireEvent.click(source);
    expect(
      within(screen.getByTestId('office.sources-sheet')).getByRole('heading', { name: 'Sources' }),
    ).toBeTruthy();

    // Nothing known: the hero stands alone, with no tile, no count and no source row on its edge.
    draw(fixtures.officeAllUnknown);
    expect(screen.getByTestId('office.hero').textContent).toContain('County Treasurer');
    expect(screen.queryByTestId('office.first-facts')).toBeNull();
    expect(screen.queryByTestId('office.source-link-hero-1')).toBeNull();
    expect(screen.queryByTestId('office.hero-holder')).toBeNull();
  });

  it('the hero grows with its text at 130%, and its tiles move down with it', () => {
    setViewport(360, 740);
    draw(fixtures.officeTextScale, { textScale: 1.3 });
    // The hero itself, inside the block a card's transition lands on.
    const hero = screen.getByTestId('office.hero-surface');
    expect(screen.getByTestId('office.hero').contains(hero)).toBe(true);
    const [surface, overlap] = [hero.children[0], screen.getByTestId('office.first-facts')];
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
    // The tiles follow the gradient in the page's flow and ride up over its edge by the overlap:
    // as the hero grows, they move down with it.
    expect(overlap.style.position).not.toBe('absolute');
    expect(overlap.style.marginTop).toBe(`-${String(size.heroOverlap)}px`);
    expect(within(overlap).getByTestId('office.hero-deadline-live')).toBeTruthy();
    expect(surface.contains(screen.getByTestId('office.hero-deadline-live'))).toBe(false);
    // The deadline takes a whole row, and the two facts that lead keep half a row each.
    expect(screen.getByTestId('office.hero-deadline-live').parentElement?.style.flexBasis).toBe(
      '100%',
    );
  });

  it('the holder is one link that says the whole name, and a holder with no row is named under the first facts', () => {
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
      expect(nameOf(holder), where).toBe(`${name}. Holder since 2019. Democratic`);
      expect(screen.queryByTestId('office.hero-holder'), where).toBeNull();
    }

    // A holder the page has no person row for is named under the first facts, with no avatar and no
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
    const plain = within(screen.getByTestId('office.first-facts')).getByTestId(
      'office.hero-holder',
    );
    expect(plain.getAttribute('role')).toBeNull();
    expect(plain.getAttribute('href')).toBeNull();
    for (const words of [name, 'Holder since 2019'].map((each) => within(plain).getByText(each))) {
      const drawn = window.getComputedStyle(words);
      expect(drawn.webkitLineClamp).toBeFalsy();
      expect(drawn.textOverflow).not.toBe('ellipsis');
      expect(drawn.whiteSpace).not.toBe('nowrap');
    }
  });

  it('a power names its issues once: in its row, and never again on their tiles', () => {
    draw(fixtures.officeReady);
    const block = sectionOf(screen.getByRole('heading', { name: 'What it controls' }));
    const rows = within(block).getAllByRole('button');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((row) => nameOf(row).endsWith('Property taxes'))).toBe(true);
    expect(within(block).queryAllByRole('img')).toEqual([]);
    expect(within(block).queryAllByLabelText('Property taxes')).toEqual([]);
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

  it('the pay stands large, and grows with large text on a narrow phone', () => {
    setViewport(360, 740);
    const figure = (): HTMLElement =>
      within(screen.getByTestId('office.field-payAmountCents')).getByText('$52,900');
    draw(fixtures.officeTextScale);
    expect(Number.parseFloat(figure().style.fontSize)).toBe(typeRoles.numeralTitle.size);
    draw(fixtures.officeTextScale, { textScale: 1.3 });
    // Half a row holds the larger figure one size down, whole.
    expect(Number.parseFloat(figure().style.fontSize)).toBeCloseTo(
      typeRoles.numeralHeading.size * 1.3,
      5,
    );
  });

  it('the notices stand under the hero', () => {
    setViewport(...COMPACT);
    const onOpenSource = vi.fn();
    const data = dataOf(fixtures.officePlaceholder);
    draw({ status: 'ready', refreshing: false, stale: false, data: { ...data, onOpenSource } });
    expect(screen.getByTestId('office.notice-placeholder').textContent).toContain(
      'We know this office exists, but not its details yet.',
    );
    fireEvent.click(screen.getByTestId('office.notice-clerk'));
    expect(onOpenSource).toHaveBeenCalledWith(data.office.jurisdiction.website);

    draw(fixtures.officeRetired);
    expect(screen.getByTestId('office.notice-retired')).toBeTruthy();
    // A minimal record has no notice: its sections name what they lack.
    draw(fixtures.officeMinimal);
    expect(screen.queryByTestId(/^office\.notice-/u)).toBeNull();
    draw(fixtures.officeReady);
    expect(screen.queryByTestId(/^office\.notice-/u)).toBeNull();
  });

  it('a government that ended: the day, the successor and the source, and no run', () => {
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
      expect(screen.getByTestId('office.source-link-ended').textContent).toContain(
        'wrentown.example',
      );
      // One notice says it all: not that the office is unlisted, nor that a date is looked for.
      expect(screen.getAllByTestId(/^office\.notice-(ended|retired|no-election)$/u)).toHaveLength(
        1,
      );
      // The last holder and the results stay; what speaks of running does not.
      expect(screen.getByText('Who held it last')).toBeTruthy();
      expect(screen.queryByText('Who holds it')).toBeNull();
      expect(screen.getByText('Held the seat from 2019 until Jun 30, 2026')).toBeTruthy();
      expect(screen.getByText('Results')).toBeTruthy();
      for (const gone of ['The deal', 'Filing', 'What it takes to win', 'How hard, how much']) {
        expect(screen.queryByText(gone), gone).toBeNull();
      }
      // Neither follow nor bookmark is offered, and no report of a mistake.
      expect(screen.queryByTestId('office.follow-button')).toBeNull();
      expect(screen.queryByTestId('office.bookmark-button')).toBeNull();
      expect(screen.queryByTestId('office.report-open')).toBeNull();
    }
  });

  it('a government that ended: whoever follows, saved or runs can still undo it', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeEndedFollowed);
    expect(screen.getByTestId('office.run-button').textContent).toBe('Running');
    expect(screen.getByTestId('office.follow-button').textContent).toBe('Following');
    expect(screen.getByTestId('office.bookmark-button')).toBeTruthy();
  });

  it('an ended office with seats not known says so in the past, beside when the seat closed', () => {
    setViewport(...COMPACT);
    const base = fixtures.officeEnded;
    if (base.status !== 'ready') throw new Error('the fixture is ready');
    const office = { ...base.data.office, seatsKnown: false, holdersNotKnown: 2 };
    draw({ ...base, data: { ...base.data, office } });
    const block = screen.getByTestId('office.seats-not-known');
    expect(block.textContent).toBe('How many people held this office is not known.');
    expect(document.body.textContent).toContain('Held the seat from 2019 until Jun 30, 2026');
    expect(document.body.textContent).not.toContain('hold this office');
    expect(screen.queryByTestId('office.holders-not-known')).toBeNull();
    // With nobody on record there is no one to name last, so the block is not there.
    draw({
      ...base,
      data: { ...base.data, office: { ...office, officeholders: [] }, officeholders: [] },
    });
    expect(document.body.textContent).not.toContain('Who held it last');
    expect(screen.queryByTestId('office.seats-not-known')).toBeNull();
  });

  it('a government that ended with no successor on record names none', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeEndedNoSuccessor);
    const notice = screen.getByTestId('office.notice-ended');
    expect(notice.textContent).toContain('This government ended on June 30, 2026.');
    expect(notice.textContent).not.toContain('successor');
    expect(screen.queryByTestId('office.notice-successor')).toBeNull();
  });

  it('an office whose law leaves the day open says when in the year, and opens the law', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeNoDateWindow);
      const hero = screen.getByTestId('office.hero').textContent;
      expect(hero).toContain('Yearly election, usually in January or\u00a0February');
      expect(hero).not.toContain('Election not known');
      const notice = screen.getByTestId('office.notice-no-election');
      expect(notice.textContent).toContain('This election is held once a year');
      fireEvent.click(within(notice).getByTestId('office.source-link-no-date'));
      const sheet = screen.getByTestId('office.sources-sheet');
      expect(sheet.textContent).toContain('shall be held in the month of January or February');
    }
  });

  it('a party seat filled at a caucus has no deadline', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePartySelection);
    expect(screen.getByText('Filled at a party caucus, not by filing.')).toBeTruthy();
    expect(screen.queryByTestId('office.field-filingDeadline')).toBeNull();
    expect(screen.queryByTestId('office.deadline-live')).toBeNull();
    expect(screen.getByTestId('office.source-link-filing-1')).toBeTruthy();
    // It has no election day, so none is looked for.
    expect(screen.queryByTestId('office.notice-no-election')).toBeNull();
    expect(screen.getByTestId('office.hero').textContent).not.toContain('not known');
  });

  it('single-issue mode makes the chips a choice', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    expect(screen.getByTestId('office.issue-property-taxes').getAttribute('role')).not.toBe(
      'button',
    );
    const onSelect = vi.fn();
    const data = dataOf(fixtures.officeSingleIssue);
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, singleIssue: { issueId: 'property-taxes', onSelect } },
    });
    fireEvent.click(screen.getByTestId('office.issue-public-money'));
    expect(onSelect).toHaveBeenCalledWith('public-money');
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
  /** Closes the sheet that is open, and lets it leave. Under fake timers. */
  function closeSheet(): void {
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
  }

  it('a tile opens the proof sheet and focus returns', { timeout: 15_000 }, () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    try {
      draw(fixtures.officeDepthReady);
      expect(screen.queryByTestId('office.proof-sheet')).toBeNull();
      const tile = screen.getByTestId('office.field-termYears');
      // The whole tile is one target that says it shows the source; it draws nothing to say so.
      expect(tile.getAttribute('role')).toBe('button');
      expect(nameOf(tile)).toBe('Term: 4 years');
      tile.focus();
      expect(document.activeElement).toBe(tile);
      fireEvent.click(tile);
      const sheet = screen.getByTestId('office.proof-sheet');
      expect(sheet.contains(document.activeElement)).toBe(true);
      // The value as the tile shows it, its source, the text it was read from and the day checked.
      expect(within(sheet).getByRole('heading', { name: '4 years' })).toBeTruthy();
      expect(sheet.textContent).toContain('Term');
      expect(sheet.textContent).toContain('Checked Nov 9, 2026');
      expect(sheet.textContent).toContain('High confidence');
      const links = within(sheet).getAllByRole('link');
      expect(links).toHaveLength(1);
      expect(links[0]?.getAttribute('href')).toMatch(/^https:\/\/wrencounty\.example\//u);
      closeSheet();
      expect(screen.queryByTestId('office.proof-sheet')).toBeNull();
      // Closed, focus is back on the tile that opened it.
      expect(document.activeElement).toBe(tile);

      // The page holds one sheet: another tile opens the same one, on its own value.
      fireEvent.click(screen.getByTestId('office.field-payMaxCents'));
      const again = screen.getByTestId('office.proof-sheet');
      expect(within(again).getByRole('heading', { name: '$60,000 a year' })).toBeTruthy();
      expect(again.textContent).toContain('The treasurer may be paid up to $60,000 a year.');
    } finally {
      vi.useRealTimers();
    }
  });

  it(
    'the pay opens its footing, and a report from it starts on the pay',
    { timeout: 15_000 },
    () => {
      setViewport(...COMPACT);
      const onSubmit = vi.fn();
      draw(withReport(fixtures.officeDepthReady, { onSubmit }));
      // The tile is the target, named by the words it shows.
      const panel = screen.getByTestId('office.field-payAmountCents');
      expect(panel.getAttribute('role')).toBe('button');
      expect(nameOf(panel)).toBe('Pay: $52,900. a year, plus benefits');
      fireEvent.click(panel);
      const sheet = screen.getByTestId('office.proof-sheet');
      expect(within(sheet).getByRole('heading', { name: 'Pays $52,900 a year.' })).toBeTruthy();
      fireEvent.click(within(sheet).getByTestId('office.proof-sheet-report'));
      // The report takes the footing's place, with the pay already chosen.
      const report = screen.getByTestId('office.report-sheet');
      const chosen = within(report)
        .getAllByRole('radio')
        .filter((option) => option.getAttribute('aria-checked') === 'true');
      expect(chosen.map((option) => option.getAttribute('data-testid'))).toEqual([
        'office.report-field-pay_amount_cents',
      ]);
      fireEvent.change(screen.getByTestId('office.report-message'), {
        target: { value: 'The pay went up this year.' },
      });
      fireEvent.click(screen.getByTestId('office.report-send'));
      expect(onSubmit).toHaveBeenLastCalledWith({
        field: 'pay_amount_cents',
        message: 'The pay went up this year.',
        sourceUrl: null,
      });
    },
  );

  it('a visitor reads a footing with no way to report from it', () => {
    setViewport(...COMPACT);
    const data = dataOf(fixtures.officeDepthReady);
    draw({
      status: 'ready',
      data: { ...data, signedIn: false, fieldReport: null },
      refreshing: false,
      stale: false,
    });
    fireEvent.click(screen.getByTestId('office.field-termYears'));
    const sheet = screen.getByTestId('office.proof-sheet');
    expect(within(sheet).getByRole('heading', { name: '4 years' })).toBeTruthy();
    expect(within(sheet).queryByTestId('office.proof-sheet-report')).toBeNull();
  });

  it('a holder at the term limit says so beside the row, and opens how it is known', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeTermLimited);
    const [holder] = dataOf(fixtures.officeTermLimited).office.officeholders;
    const line = screen.getByTestId(`office.holder-leaving-${holder?.person.id ?? ''}`);
    expect(line.textContent).toContain('By our count');
    expect(line.textContent).toContain('Low confidence');
    fireEvent.click(line);
    const sheet = screen.getByTestId('office.sources-sheet');
    expect(sheet.textContent).toContain('about 2 terms of 4 years each');
    expect(sheet.textContent).toContain('Fixture Code § 12-4');
    expect(sheet.textContent).toContain('Low confidence');
  });

  it('a result row opens the proof sheet', { timeout: 15_000 }, () => {
    setViewport(...COMPACT);
    draw(fixtures.officeDepthReady);
    const [newest] = dataOf(fixtures.officeDepthReady).office.results;
    if (newest === undefined) {
      throw new Error('the fixture has a result');
    }
    // The turnout is a rate with its basis in words, in the result's own cell.
    expect(screen.getByTestId('office.result-turnout').textContent).toBe(
      '31.0% of registered voters',
    );
    const section = sectionOf(screen.getByRole('heading', { name: 'Results' }));
    expect(section.textContent).toContain('Fixture Holder, Democratic');
    fireEvent.click(screen.getByTestId(`office.results-${newest.id}`));
    const sheet = screen.getByTestId('office.proof-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Fixture Holder, Democratic' })).toBeTruthy();
    expect(sheet.textContent).toContain('General election, November 5, 2024');
    const ran = within(sheet).getAllByTestId('office.result-people-row');
    expect(ran.map((row) => row.textContent.replaceAll(/\s+/gu, ' '))).toEqual([
      expect.stringContaining('Fixture Holder'),
      expect.stringContaining('Fixture Challenger'),
    ]);
    expect(ran[1]?.textContent).toContain('16,301 votes');
    expect(ran[1]?.textContent).toContain('47.2%');
    expect(sheet.textContent).toContain('Checked Nov 9, 2026');
    expect(
      within(sheet)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([newest.sourceUrl]);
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
          const table = screen.getByTestId('office.results');
          expect(
            within(table)
              .getAllByTestId('office.result-seat')
              .map((seat) => seat.textContent),
          ).toEqual(['Ward 1', 'Ward 2', 'Position 3, short term']);
          expect(table.textContent).not.toMatch(/ward-|chancellor/iu);
          fireEvent.click(screen.getByTestId(`office.results-${first?.id ?? ''}`));
          const sheet = screen.getByTestId('office.proof-sheet');
          expect(within(sheet).getByTestId('office.result-sheet-seat').textContent).toBe('Ward 1');
          expect(within(sheet).getAllByTestId('office.result-people-row')).toHaveLength(2);
        }
      }
      // An office whose results name no seat has no such line.
      cleanup();
      draw(fixtures.officeReady);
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
        expect(screen.getByTestId('office.results').textContent).toContain('No vote held');
        fireEvent.click(screen.getByTestId(`office.results-${declared?.id ?? ''}`));
        const sheet = screen.getByTestId('office.proof-sheet');
        expect(sheet.textContent).toContain(sentence);
        expect(sheet.textContent).toContain('Fixture Holder');
        expect(sheet.textContent).not.toMatch(/\b0 votes/u);
        // The law comes first, then the paper.
        expect(
          within(sheet)
            .getAllByRole('link')
            .map((link) => link.getAttribute('href')),
        ).toEqual([declared?.noVote?.lawUrl, declared?.sourceUrl]);
      }
    }
    // Without the law on file the page does not say that no vote was held.
    cleanup();
    draw(fixtures.officeNoVoteHeld);
    fireEvent.click(screen.getByTestId(`office.results-${uncounted?.id ?? ''}`));
    const sheet = screen.getByTestId('office.proof-sheet');
    expect(sheet.textContent).toContain('The votes of everyone who ran are not known yet.');
    expect(sheet.textContent).not.toMatch(/Nobody else ran|without a vote|\b0 votes/u);
  });

  it("the President's page draws How it is won", { timeout: 15_000 }, () => {
    setViewport(...COMPACT);
    draw(fixtures.officePresident);
    const head = screen.getByRole('heading', { name: 'How it is won' });
    const figure = screen.getByTestId('office.electoral');
    expect(nameOf(figure)).toBe('270 of 538 electoral votes win it.');
    expect(sectionOf(figure)).toBe(sectionOf(head));
    // The block stands after the deal and after where the office is.
    expect(follows(screen.getByTestId('office.deal-line'), head)).toBe(true);
    expect(follows(screen.getByRole('heading', { name: 'Where it is' }), head)).toBe(true);
    // The hero states electoral votes, never a count of votes to win.
    const facts = screen.getByTestId('office.first-facts');
    expect(facts.textContent).toContain('Electoral votes to win');
    expect(facts.textContent).toContain('of 538');
    expect(facts.textContent).not.toContain('Votes to win');

    // What the block says is not named as still being collected.
    const still = screen.getByTestId('office.still-collecting').textContent;
    expect(still).not.toContain('results');
    expect(still).not.toContain('what it takes to win');

    // The Vice President's page says the two are elected on one ticket.
    draw(fixtures.officeVicePresident);
    expect(sectionOf(screen.getByText('Elected on one ticket with the President.'))).toBe(
      sectionOf(screen.getByRole('heading', { name: 'How it is won' })),
    );
    // Any other office has no such block.
    draw(fixtures.officeDepthReady);
    expect(screen.queryByRole('heading', { name: 'How it is won' })).toBeNull();
    expect(screen.queryByTestId('office.electoral')).toBeNull();
  });

  it('a sentence on a tile stands in the type of running text, a short value in the large one', () => {
    draw(fixtures.officeFilingInWords);
    const sizeOf = (id: string, text: string) =>
      within(screen.getByTestId(id)).getByText(text).style.fontSize;
    const large = sizeOf('office.field-filingFeeCents', '$50');
    const calm = sizeOf('office.field-eligibility', 'Age 18 or over, residence, and other rules');
    expect(parseFloat(calm)).toBeLessThan(parseFloat(large));
    expect(sizeOf('office.field-whereToFile', 'The county board of elections.')).toBe(large);
    // A text whose rest sets a condition on its beginning stands whole.
    const note = screen.getByTestId('office.field-payChangeNote');
    expect(note.textContent).toContain('a treasurer in a first term');
    expect(note.textContent).not.toContain('Read the rest');
    expect(within(note).getByText(/^Effective Jan\. 1, 2099/u).style.fontSize).toBe(calm);
    // Its results say once whose turnout is not known, and none of them has a line for it.
    expect(screen.getByTestId('office.turnout-not-known').textContent).toMatch(
      /^Turnout is not known yet for /u,
    );
  });

  it('the election office stands once, under the sentence that sends a person to it', () => {
    const onOpenContact = vi.fn<OfficeReadyData['onOpenContact']>(() => Promise.resolve('opened'));
    const vm = readyWith({ ...dataOf(fixtures.officeElectionOffice), onOpenContact });
    for (const [width, height] of [[360, 740], [430, 932], MEDIUM, EXPANDED] as const) {
      setViewport(width, height);
      draw(vm);
      const row = screen.getByTestId('office.election-office');
      expect(row.textContent).toContain(
        'County elections office Fixture Wren County (336) 555-2368',
      );
      expect(follows(screen.getByTestId('office.deadline-live'), row)).toBe(true);
      expect(follows(row, screen.getByTestId('office.field-filingFeeCents'))).toBe(true);
      expect(screen.getByTestId('office.deadline-live').textContent).toContain(CAUTION);
    }
    const call = screen.getByTestId('office.election-office-call');
    expect(nameOf(call)).toBe('Call County elections office, 336 555 2368');
    fireEvent.click(call);
    expect(onOpenContact).toHaveBeenCalledOnce();
  });

  it('with no election office, or an answer that has no such key, Filing is as it was', () => {
    const data = dataOf(fixtures.officeElectionOffice);
    const { electionOffice, ...older } = data.office;
    expect(electionOffice).not.toBeNull();
    for (const office of [{ ...older, electionOffice: null }, older as typeof data.office]) {
      draw(readyWith({ ...data, office }));
      expect(screen.queryByTestId('office.election-office')).toBeNull();
      expect(screen.getByTestId('office.deadline-live').textContent).toContain(CAUTION);
    }
  });

  it('one link leads to the page of the state on where to vote, once the vote is near', () => {
    draw(fixtures.officeFilingInWords);
    const link = screen.getByTestId('office.where-to-vote');
    expect(link.textContent).toBe('Where to vote');
    expect(link.getAttribute('href')).toBe('https://example.test/fixture-where-to-vote');
    expect(sectionOf(link)).toBe(sectionOf(screen.getByTestId('office.field-electionDate')));
    for (const none of [fixtures.officeReady, fixtures.officePresident]) {
      draw(none);
      expect(screen.queryByTestId('office.where-to-vote')).toBeNull();
    }
  });

  it('how each state voted is closed until it is asked for', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePresident);
    expect(screen.queryByTestId('office.state-results')).toBeNull();
    const open = screen.getByTestId('office.state-results-open');
    expect(nameOf(open)).toBe('How each state voted, 2024');
    fireEvent.click(open);
    const list = screen.getByTestId('office.state-results');
    expect(within(list).getByText('Nebraska, district 2')).toBeTruthy();
    expect(within(list).getAllByRole('listitem')).toHaveLength(56);
    expect(within(list).queryAllByRole('button')).toEqual([]);
    expect(screen.getByTestId('office.state-results-source-0').getAttribute('href')).toBe(
      'https://example.test/fixture-electoral-results',
    );
    // With room the same rows are a table, and at large text they stand in lines again.
    for (const [textScale, role, count] of [
      [1, 'row', 57],
      [1.3, 'listitem', 56],
    ] as const) {
      setViewport(...EXPANDED);
      draw(fixtures.officePresident, { textScale });
      fireEvent.click(screen.getByTestId('office.state-results-open'));
      expect(
        within(screen.getByTestId('office.state-results')).getAllByRole(role),
        String(textScale),
      ).toHaveLength(count);
    }

    // Before the vote: how many electoral votes each state has, closed too, and with its own source.
    setViewport(...COMPACT);
    draw(fixtures.officePresidentNextVote);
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
    expect(screen.getByTestId('office.next-states-source-0').getAttribute('href')).toBe(
      'https://example.test/fixture-electoral-college',
    );
    // The two open apart.
    expect(screen.queryByTestId('office.state-results')).toBeNull();

    draw(fixtures.officePresidentStatesNotKnown);
    expect(screen.queryByTestId('office.next-states-open')).toBeNull();
    expect(screen.getByTestId('office.state-results-not-known').textContent).toBe(
      'State results are not known yet.',
    );
    draw(fixtures.officeDepthReady);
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
    const link = screen.getByTestId('office.electoral-ticket');
    expect(link.getAttribute('href')).toBe('/office/fixture-president');
    const reach = link.firstElementChild as HTMLElement;
    expect([reach.style.top, reach.style.bottom]).toEqual(['-10px', '-10px']);
  });

  it('the holder carries the party and the term, and one row opens their footing', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeDepthReady);
    const [holder] = dataOf(fixtures.officeDepthReady).office.officeholders;
    if (holder === undefined) {
      throw new Error('the fixture has a holder');
    }
    const said = 'Carol Wynn. Holder since 2019 · term ends Jan 4, 2027. Democratic';
    // The party is a word in a tag, and the holder is named in one place.
    expect(screen.queryByTestId('office.hero-holder')).toBeNull();
    const row = screen.getByTestId(`office.holder-${holder.person.id}`);
    expect(nameOf(row)).toBe(said);
    const section = sectionOf(row);
    const source = within(section).getByTestId('office.holder-term');
    expect(nameOf(source)).toContain('wrencounty.example. Checked Nov 9.');
    fireEvent.click(source);
    const sheet = screen.getByTestId('office.proof-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Carol Wynn' })).toBeTruthy();
    // The party, the day the seat was taken and the term's end, each with its own source.
    expect(within(sheet).getAllByTestId(/^office\.proof-sheet-source-\d+$/u)).toHaveLength(3);
    expect(sheet.textContent).toContain('Party: Democratic');
    expect(sheet.textContent).toContain('In office since Jan 1, 2019');
    expect(sheet.textContent).toContain('Term ends Jan 4, 2027');
    expect(sheet.textContent).toContain('The present term ends January 4, 2027.');
  });

  it('the pay of earlier years is behind a control, in one table that says what each is paid for', async () => {
    setViewport(...COMPACT);
    draw(fixtures.officePayYears);
    expect(screen.queryByText('Set by law')).toBeNull();
    // The table is loaded when it is asked for: here it is ready before that.
    await import('@/features/office/components/office-pay-years');
    fireEvent.click(screen.getByTestId('office.pay-years'));
    const table = await screen.findByTestId('office.pay-years-table');
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.textContent);
    expect(rows).toEqual([
      expect.stringMatching(/^2026.*\$60,000 a year$/u),
      expect.stringMatching(/^2026.*\$150 per meeting$/u),
      expect.stringMatching(/^2025.*\$58,000 a year$/u),
      expect.stringMatching(/^2024.*From a pay register.*\$56,123\.45 a year$/u),
    ]);
    // One link for each page the years were read on.
    expect(
      screen
        .getAllByTestId(/^office\.pay-years-source-\d$/u)
        .map((link) => link.getAttribute('href')),
    ).toEqual(['https://code.example.test/pay', 'https://pay.example.test/2024']);
    // An answer with no year, or of an older API, has no control.
    draw(fixtures.officePayUpTo);
    expect(screen.queryByTestId('office.pay-years')).toBeNull();
  });

  it('a pay known only as a maximum says up to', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePayUpTo);
    const figure = screen.getByTestId('office.field-payAmountCents');
    expect(figure.getAttribute('role')).toBe('button');
    expect(figure.textContent).toContain('up to');
    expect(figure.textContent).toContain('$12,000');
    expect(figure.textContent).toContain('a year, the most the law allows');
    // The maximum is never drawn as the pay, and no second tile repeats it.
    expect(screen.queryByTestId('office.field-payMaxCents')).toBeNull();
    expect(screen.getByTestId('office.first-facts').contains(figure)).toBe(true);
    // The footing says whose limit it is.
    fireEvent.click(figure);
    expect(screen.getByTestId('office.proof-sheet').textContent).toContain('$12,000');
  });

  it('a pay known only as its minimum shows the law’s words, and the deal still does not know it', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePayAtLeast);
    const figure = screen.getByTestId('office.field-payMinCents');
    expect(figure.getAttribute('role')).toBe('button');
    expect(figure.textContent).toContain('at least');
    expect(figure.textContent).toContain('$30,000');
    expect(figure.textContent).toContain('a year, the least the law allows');
    expect(screen.getByTestId('office.pay-law').textContent).toBe(
      'What the law says“The salary of the treasurer shall be not less than $30,000 a year.”',
    );
    expect(screen.queryByTestId('office.field-payAmountCents')).toBeNull();
    expect(screen.getByTestId('office.deal-line').textContent).not.toContain('30,000');
    expect(screen.getByTestId('office.first-facts').textContent).not.toContain('30,000');
  });

  it('an office whose number of seats is not known says so with its holders', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeSeatsNotKnown);
    expect(screen.getByTestId('office.seats-not-known').textContent).toBe(
      'How many people hold this office is not known yet.',
    );
    // What is known of the body is still said, and the office can be run for.
    expect(screen.getByTestId('office.field-seatsUpNext').textContent).toContain(
      '3 of 7 seats are up',
    );
    expect(screen.getAllByTestId(/^office\.run/u).length).toBeGreaterThan(0);
    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.seats-not-known')).toBeNull();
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
    expect(screen.queryByTestId('office.seats-not-known')).toBeNull();
    const page = document.body.textContent;
    expect(page).not.toMatch(/undefined|NaN/u);
    expect(screen.getByTestId('office.missing-pay').textContent).toContain('Pay, ');
  });

  it('a judge kept by retention votes reads as one', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRetention);
    const [holder] = dataOf(fixtures.officeRetention).office.officeholders;
    if (holder === undefined) {
      throw new Error('the fixture has a holder');
    }
    // A vote to keep the holder: its yes and no votes, and never a winner or a loser.
    expect(screen.getByTestId('office.result-retention').textContent).toBe(
      'Kept: 71,000 yes, 29,000 no',
    );
    const results = sectionOf(screen.getByRole('heading', { name: 'Results' }));
    expect(results.textContent).toContain('2020 retention');
    expect(results.textContent).not.toMatch(/\bwon\b|\blost\b/iu);
    // The seat is on a nonpartisan ballot, and the holder next faces a vote to be kept.
    const row = screen.getByTestId(`office.holder-${holder.person.id}`);
    expect(nameOf(row)).toContain('Nonpartisan');
    expect(sectionOf(row).textContent).toContain('Faces a retention vote on Nov 7, 2028.');
    expect(screen.getByTestId('office.field-electionDate').textContent).toContain(
      'Tuesday, November 7, 2028 Retention vote',
    );
  });

  it(
    "a party's precinct seat says who elects it, and stale facts say their age",
    { timeout: 15_000 },
    () => {
      setViewport(...COMPACT);
      draw(fixtures.officePrecinctSeat);
      expect(screen.getByTestId('office.notice-party-seat').textContent).toContain(
        'Only Democratic voters in Precinct 4-12 elect this seat.',
      );
      // The sentence that says how the seat is chosen stays where it was.
      expect(screen.getByText('Chosen on the primary ballot.')).toBeTruthy();

      draw(fixtures.officeStaleFacts);
      expect(screen.queryByTestId('office.notice-party-seat')).toBeNull();
      // A stale value keeps its value; one caption says when it was last confirmed.
      const pay = screen.getByTestId('office.field-payAmountCents');
      expect(nameOf(pay)).toBe('Pay a year, plus benefits: $52,900. Last confirmed Mar 2.');
      expect(pay.textContent).toContain('$52,900');
      // The month and the day of a drawn date stay on one line.
      expect(pay.textContent).toContain('Last confirmed Mar\u00a02.');
      // So does each of the other facts that is past its date.
      expect(screen.getByTestId('office.field-hoursPerWeek').textContent).toContain(
        'Last confirmed Mar\u00a02.',
      );
      // Disputed and stale: the caption says the sources differ, and the value stays.
      const budget = screen.getByTestId('office.proof-open-budget');
      expect(budget.textContent).toContain('$84M');
      expect(budget.textContent).toContain('Sources differ.');
      fireEvent.click(budget);
      const sheet = screen.getByTestId('office.proof-sheet');
      expect(within(sheet).getAllByTestId(/^office\.proof-sheet-source-\d+$/u)).toHaveLength(2);
      expect(sheet.textContent).toContain('These sources disagree.');
      expect(sheet.textContent).toContain('$79M');
    },
  );
});

describe('the record mark', () => {
  /** The head of the sources section: the line that holds its label and whatever trails it. */
  function sourcesHead(): HTMLElement {
    const heading = screen.getByRole('heading', { level: 2, name: 'Sources' });
    const block = sectionOf(heading);
    let head: HTMLElement = heading;
    // The head is the widest part around the label that the rest of the section stands outside of.
    while (
      head.parentElement !== null &&
      head.parentElement !== block &&
      block.contains(head.parentElement) &&
      !head.parentElement.contains(block.querySelector('[data-testid^="office.sources-open"]'))
    ) {
      head = head.parentElement;
    }
    return head;
  }

  /** What a screen reader reads in a part: its words, less whatever is hidden from it. */
  function spokenText(part: HTMLElement): string {
    const copy = part.cloneNode(true) as HTMLElement; // a copy of an element is an element
    for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) {
      hidden.remove();
    }
    return copy.textContent.trim();
  }

  /** A ready state from one fixture's data with its office changed, and the Run slot left as it is. */
  function officeOf(
    vm: OfficeViewModel,
    over: Partial<OfficeReadyData['office']>,
  ): OfficeViewModel {
    const data = dataOf(vm);
    return {
      status: 'ready',
      data: { ...data, office: { ...data.office, ...over } },
      refreshing: false,
      stale: false,
    };
  }

  it('record mark, complete', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRecordComplete);
    const mark = screen.getByTestId('office.record-mark');
    expect(mark.textContent).toBe('Key facts known');
    // It stands on the line of the section's head, and nowhere else on the page.
    expect(sourcesHead().contains(mark)).toBe(true);
    expect(sourcesHead().textContent).toBe('SourcesKey facts known');
    expect(screen.getAllByTestId('office.record-mark')).toHaveLength(1);
    expect(screen.queryByTestId(/^office\.notice-/u)).toBeNull();
  });

  it('record mark, partial', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRecordPartial);
    expect(screen.getByTestId('office.record-mark').textContent).toBe('Some key facts known');
    // A section of it is empty, so the mark stands with the list that says so.
    expect(sourcesHead().textContent).toBe('Sources');
    expect(
      screen
        .getByTestId('office.still-collecting')
        .contains(screen.getByTestId('office.record-mark')),
    ).toBe(true);
  });

  it('record mark, minimal, beside the list of what is still collected', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeMinimal);
      // The mark is drawn once: with the list where a section is empty, not in the sources' head.
      const mark = screen.getByTestId('office.record-mark');
      expect(mark.textContent).toBe('Most key facts missing');
      expect(screen.getAllByTestId('office.record-mark')).toHaveLength(1);
      expect(screen.getByTestId('office.still-collecting').contains(mark)).toBe(true);
      expect(sourcesHead().textContent).toBe('Sources');
      const card = screen.queryByTestId('office.action-card');
      expect(card?.contains(mark) ?? false).toBe(false);
    }
    setViewport(...COMPACT);
  });

  it('no mark before the label exists', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.record-mark')).toBeNull();
    expect(sourcesHead().textContent).toBe('Sources');
    expect(sectionOf(sourcesHead()).textContent).not.toMatch(/key facts/iu);
    expect(screen.queryByText(/key facts/iu)).toBeNull();
  });

  it('a placeholder keeps its own notice', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePlaceholder);
    expect(screen.getByTestId('office.notice-placeholder').textContent).toContain(
      'We know this office exists, but not its details yet.',
    );
    expect(screen.getByTestId('office.record-mark').textContent).toBe('Most key facts missing');
  });

  it('notice order', () => {
    setViewport(...COMPACT);
    draw(
      officeOf(fixtures.officeMinimal, {
        retiredAt: '2026-10-01T00:00:00.000Z',
        filingStatus: 'closed',
      }),
    );
    const retired = screen.getByTestId('office.notice-retired');
    const closed = screen.getByTestId('office.notice-closed');
    expect(follows(retired, closed)).toBe(true);
    expect(screen.getAllByTestId(/^office\.notice-/u)).toEqual([retired, closed]);
  });

  it('the pips are hidden from screen readers', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRecordPartial);
    const mark = screen.getByTestId('office.record-mark');
    const hidden = mark.querySelectorAll('[aria-hidden="true"]');
    expect(hidden.length).toBeGreaterThan(0);
    for (const part of hidden) {
      expect(part.textContent).toBe('');
    }
    expect(spokenText(mark)).toBe('Some key facts known');
    // The heading is read first, then the record's words.
    const heading = screen.getByRole('heading', { level: 2, name: 'Sources' });
    expect(follows(heading, mark)).toBe(true);
    expect(heading.contains(mark)).toBe(false);
  });

  it('the mark is no target and adds no stop', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRecordComplete);
    const mark = screen.getByTestId('office.record-mark');
    expect(mark.closest('[role="button"], [role="link"], a, button')).toBeNull();
    expect(mark.querySelector('[role="button"], [role="link"], a, button, [tabindex]')).toBeNull();
    expect(mark.getAttribute('tabindex')).toBeNull();
  });
});

describe('funding pointer lines on the office page', () => {
  // The lines' code and words load on demand; loaded first, the page draws them on its first render.
  beforeAll(async () => {
    await loadOfficeFundingPointer();
  });

  const POINTER = 'Funding on record for 2025-26. See funding.';

  it('one identical line under each person who has one', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeFundingPointers);
      const data = dataOf(fixtures.officeFundingPointers);
      const lines = screen.getAllByTestId('office.funding-pointer');
      expect(lines).toHaveLength(3);
      // The same words for the holder and for each person who filed, whatever their figures say.
      expect(lines.map((line) => line.textContent)).toEqual([
        'See funding',
        'See funding',
        'See funding',
      ]);
      // Each leads to its own person's Funding.
      const slugs = [
        ...data.officeholders.map(({ holder }) => holder.person.slug),
        ...data.candidates.entries.map(({ candidacy }) => candidacy.person.slug),
      ];
      expect(lines.map((line) => line.getAttribute('href'))).toEqual(
        slugs.map((slug) => `/c/${slug}/funding`),
      );
      expect(screen.getAllByRole('link')).toEqual(expect.arrayContaining(lines));
      // The holder's line stands in the holders' block, the two others in the running block.
      const holders = sectionOf(screen.getByRole('heading', { name: 'Who holds it' }));
      const running = sectionOf(screen.getByRole('heading', { name: 'Who is running' }));
      expect(within(holders).getAllByTestId('office.funding-pointer')).toHaveLength(1);
      expect(within(running).getAllByTestId('office.funding-pointer')).toHaveLength(2);
      // Each line stands under its person's row, and is no part of the row.
      const rows = [
        ...within(holders).getAllByRole('link'),
        ...within(running).getAllByRole('link'),
      ].filter((link) => /^\/c\/[a-z0-9-]+$/u.test(link.getAttribute('href') ?? ''));
      expect(rows).toHaveLength(3);
      rows.forEach((row, index) => {
        const line = lines[index];
        if (line === undefined) {
          throw new Error('a person row has no line');
        }
        expect(row.contains(line)).toBe(false);
        expect(follows(row, line)).toBe(true);
        expect(row.getAttribute('href')).toBe(`/c/${slugs[index] ?? ''}`);
      });
      // No amount, no committee and no count stands in a line, and nothing keeps it from a snippet.
      for (const line of lines) {
        expect(line.textContent).not.toMatch(/\$|PAC|Committee/u);
        expect(line.closest('[data-nosnippet]')).toBeNull();
      }
    }
    setViewport(...COMPACT);
  });

  it('with no figures over it, the line says the period, or none for a person without one', () => {
    setViewport(...COMPACT);
    const data = dataOf(fixtures.officeFundingPointers);
    // An answer from before the figures.
    const bare = <T extends { trackRecord: unknown }>(row: T): T => {
      const { trackRecord: _track, ...rest } = row;
      return rest as T;
    };
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: {
        ...data,
        officeholders: data.officeholders.map((item) => ({
          ...item,
          holder: bare({ ...item.holder, fundingPointer: { cycle: null } }),
        })),
        candidates: {
          ...data.candidates,
          entries: data.candidates.entries.map((each) => ({
            ...each,
            candidacy: bare(each.candidacy),
          })),
        },
      },
    });
    const lines = screen.getAllByTestId('office.funding-pointer');
    expect(lines.map((line) => line.textContent)).toEqual([
      'Funding on record. See funding.',
      POINTER,
      POINTER,
    ]);
  });

  it('pointers off', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePointersOff);
    const data = dataOf(fixtures.officePointersOff);
    expect(data.candidates.entries.length).toBeGreaterThan(0);
    for (const { candidacy } of data.candidates.entries) {
      expect(candidacy.fundingPointer).toBeNull();
    }
    expect(screen.queryAllByTestId('office.funding-pointer')).toEqual([]);
    expect(screen.queryByText(/See funding/u)).toBeNull();
  });

  it('no other fixture of the page draws one', { timeout: 90_000 }, () => {
    setViewport(...COMPACT);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      if (vm.status !== 'ready') {
        continue;
      }
      draw(vm);
      const sent =
        vm.data.officeholders.filter(({ holder }) => holder.fundingPointer !== null).length +
        // Beside the block of everyone's money, the rows of those who run have no line of their own.
        (vm.data.office.raceCampaigns.campaigns.length === 0
          ? vm.data.candidates.entries.filter(({ candidacy }) => candidacy.fundingPointer !== null)
              .length
          : 0);
      // The page draws a line exactly where one was sent and the money is not said below.
      expect(screen.queryAllByTestId('office.funding-pointer'), name).toHaveLength(sent);
    }
  });

  it('declared runners never carry one', () => {
    setViewport(...COMPACT);
    // The filed candidates of the pointer fixture, beside people who only say they are running.
    const pointed = dataOf(fixtures.officeFundingPointers);
    const declared = dataOf(fixtures.officeDeclaredRunners);
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...pointed, declaredRunners: declared.declaredRunners },
    });
    const view = screen.getByTestId('office.declared-runners');
    expect(within(view).getAllByTestId(/^office\.declared-runner-\d+$/u).length).toBeGreaterThan(0);
    expect(within(view).queryAllByTestId('office.funding-pointer')).toEqual([]);
    // The three lines are the holder's and the filed candidates', as before.
    expect(screen.getAllByTestId('office.funding-pointer')).toHaveLength(3);
    draw(fixtures.officeDeclaredRunners);
    expect(screen.queryAllByTestId('office.funding-pointer')).toEqual([]);
  });
});

describe('record pointer lines on the office page', () => {
  beforeAll(async () => {
    await Promise.all([loadOfficeFundingPointer(), loadOfficeRecordPointer()]);
  });

  const WITH_ISSUES = 'Voting record: 48 votes counted on 3 of your issues. See record.';
  const NO_ISSUES = 'Voting record: 48 votes counted. See record.';

  it('one record line under the incumbent above the funding line', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeRecordPointer);
      const data = dataOf(fixtures.officeRecordPointer);
      const holderSlug = data.officeholders[0]?.holder.person.slug ?? '';
      const recordLines = screen.getAllByTestId('office.record-pointer');
      expect(recordLines).toHaveLength(1);
      const recordLine = recordLines[0];
      if (recordLine === undefined) {
        throw new Error('incumbent record pointer missing');
      }
      expect(recordLine.textContent).toBe(WITH_ISSUES);
      expect(recordLine.getAttribute('href')).toBe(`/c/${holderSlug}/record`);
      expect(screen.getAllByRole('link')).toEqual(expect.arrayContaining(recordLines));

      const holders = sectionOf(screen.getByRole('heading', { name: 'Who holds it' }));
      const running = sectionOf(screen.getByRole('heading', { name: 'Who is running' }));
      expect(within(holders).getAllByTestId('office.record-pointer')).toHaveLength(1);
      expect(within(running).queryAllByTestId('office.record-pointer')).toEqual([]);

      const holderFunding = within(holders).getByTestId('office.funding-pointer');
      // The record line stands above the funding line under the holder's row.
      expect(follows(recordLine, holderFunding)).toBe(true);
      // Nothing keeps the line from a snippet (D-949).
      expect(recordLine.closest('[data-nosnippet]')).toBeNull();
    }
    setViewport(...COMPACT);
  });

  it('uses the no-issues sentence when issuesCounted is null', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRecordPointerNoIssues);
    const line = screen.getByTestId('office.record-pointer');
    expect(line.textContent).toBe(NO_ISSUES);
  });

  it('pointers off renders none', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePointersOff);
    expect(screen.queryAllByTestId('office.record-pointer')).toEqual([]);
    expect(screen.queryByText(/See record\./u)).toBeNull();
  });

  it('draws a record line only where one was sent', { timeout: 90_000 }, () => {
    setViewport(...COMPACT);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      if (vm.status !== 'ready') {
        continue;
      }
      draw(vm);
      const sent =
        vm.data.officeholders.filter(({ holder }) => holder.recordPointer !== null).length +
        vm.data.candidates.entries.filter(({ candidacy }) => candidacy.recordPointer !== null)
          .length;
      expect(screen.queryAllByTestId('office.record-pointer'), name).toHaveLength(sent);
    }
  });

  it('declared runners never carry a record pointer', () => {
    setViewport(...COMPACT);
    const pointed = dataOf(fixtures.officeRecordPointer);
    const declared = dataOf(fixtures.officeDeclaredRunners);
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...pointed, declaredRunners: declared.declaredRunners },
    });
    const view = screen.getByTestId('office.declared-runners');
    expect(within(view).getAllByTestId(/^office\.declared-runner-\d+$/u).length).toBeGreaterThan(0);
    expect(within(view).queryAllByTestId('office.record-pointer')).toEqual([]);
    expect(screen.getAllByTestId('office.record-pointer')).toHaveLength(1);
  });
});

describe('what it takes to win, how to run and how to support', () => {
  const CAROL = '01890000-0000-7000-8000-000000000111';

  /**
   * The screen over a ready fixture, holding which win part and which person's row is open as the
   * view-model's hook does: one of each at a time, and a press on the open one closes it.
   */
  function Opening({ vm }: { vm: OfficeViewModel }): ReactElement {
    const data = dataOf(vm);
    const [part, setPart] = useState(data.win.openPart);
    const [person, setPerson] = useState(data.openPerson.id);
    return (
      <OfficeScreenView
        vm={{
          status: 'ready',
          refreshing: false,
          stale: false,
          data: {
            ...data,
            win: {
              ...data.win,
              openPart: part,
              onTogglePart: (key) => {
                setPart((open) => (open === key ? null : key));
              },
            },
            openPerson: {
              id: person,
              onToggle: (id) => {
                setPerson((open) => (open === id ? null : id));
              },
            },
          },
        }}
      />
    );
  }

  function drawOpening(vm: OfficeViewModel): void {
    cleanup();
    renderWithProviders(
      <NowOverrideContext.Provider value={NOW}>
        <Opening vm={vm} />
      </NowOverrideContext.Provider>,
    );
  }

  it('a part opens and focus moves to its detail', { timeout: 15_000 }, () => {
    setViewport(...COMPACT);
    drawOpening(fixtures.officeWinAllKnown);
    const block = screen.getByTestId('office.win-path');
    // The block stands after Filing, one card under its head: the way onto the ballot is said there.
    expect(within(block).getByRole('heading', { name: 'What it takes to win' })).toBeTruthy();
    expect(follows(screen.getByTestId('office.deal-line'), block)).toBe(true);
    expect(follows(block, screen.getByTestId('office.mini-map'))).toBe(true);
    expect(
      within(block)
        .getAllByTestId(/^office\.win-part-[a-z_]+$/u)
        .map((part) => part.getAttribute('data-testid')),
    ).toEqual([
      'office.win-part-last_result',
      'office.win-part-votes_to_win',
      'office.win-part-money',
      'office.win-part-record',
    ]);
    // The headline leads the card, before the first part, and says nothing a part says at a glance.
    const headline = within(block).getByTestId('office.win-path-headline-1');
    expect(headline.textContent).toContain('raised $152,000');
    expect(block.textContent.split('Won by 1,903 votes')).toHaveLength(2);
    expect(follows(headline, screen.getByTestId('office.win-part-last_result'))).toBe(true);

    const money = screen.getByTestId('office.win-part-money');
    expect(money.getAttribute('aria-expanded')).toBe('false');
    expect(block.textContent).not.toContain('Winners of this office usually raise');
    fireEvent.click(money);
    expect(screen.getByTestId('office.win-part-money').getAttribute('aria-expanded')).toBe('true');
    // What appeared is read next: focus is on the first sentence of the detail.
    const focused = document.activeElement;
    expect(focused).not.toBe(screen.getByTestId('office.win-part-money'));
    expect(block.contains(focused)).toBe(true);
    expect(focused?.textContent).toMatch(/^\$[\d,]+ came from/u);
    expect(block.textContent).toContain('Winners of this office usually raise about $98,000');
    // One part at a time: opening another closes this one.
    fireEvent.click(screen.getByTestId('office.win-part-last_result'));
    expect(screen.getByTestId('office.win-part-money').getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('office.win-part-last_result').getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(block.textContent).not.toContain('Winners of this office usually raise');
  });

  it('a part the office is sent switched off is not drawn, and an unknown one is named under the card', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeWinSwitchedOff);
    const off = screen.getByTestId('office.win-path');
    expect(within(off).queryByTestId('office.win-part-money')).toBeNull();
    expect(within(off).queryByTestId('office.win-part-record')).toBeNull();
    expect(within(off).getAllByTestId(/^office\.win-part-[a-z_]+$/u)).toHaveLength(2);
    expect(off.textContent).not.toMatch(/not known yet/iu);
    expect(off.textContent).not.toContain('raised');

    draw(fixtures.officeWinSomeUnknown);
    expect(screen.queryByTestId('office.win-part-money')).toBeNull();
    expect(screen.getByTestId('office.missing-win').textContent).toContain('Campaign money');
  });

  it('the votes to win land on the win block', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeWinAllKnown);
    fireEvent.click(screen.getByTestId('office.hero-votes'));
    // Focus is on the block that says what winning takes, and the Ease panel stays shut.
    const focused = document.activeElement;
    expect(focused).not.toBe(document.body);
    expect(focused?.contains(screen.getByTestId('office.win-path'))).toBe(true);
    expect(sectionOf(screen.getByTestId('office.win-path')).contains(focused)).toBe(true);
    expect(screen.queryByTestId('office.ease-inputs')).toBeNull();
    expect(screen.getByTestId('office.meter-ease').getAttribute('aria-expanded')).toBe('false');
  });

  it('the way to every position is 44 to press, between the last position and the next row', () => {
    setViewport(...COMPACT);
    const vm = fixtures.officePositionsModel;
    const data = dataOf(vm);
    const shown = data.positions[CAROL] ?? [];
    const [first] = shown;
    if (first === undefined) {
      throw new Error('the fixture has positions');
    }
    const more = { ...data.positions, [CAROL]: [...shown, { ...first, issueId: 'public-safety' }] };
    drawOpening({ ...vm, data: { ...data, positions: more } } as OfficeViewModel);
    const all = screen.getByTestId('office.position-0-all');
    expect(all.textContent).toBe('See all positions');
    expect(all.getAttribute('href')).toBe('/c/carol-wynn');
    const reach = all.firstElementChild as HTMLElement;
    // 18 high: 12 of the 16 over it, where the last position's button takes 4, and 14 of the 16 under it.
    expect([reach.style.top, reach.style.bottom]).toEqual(['-12px', '-14px']);
    expect(all.closest<HTMLElement>('[style*="padding-top: 4px"]')?.style.paddingBottom).toBe(
      '4px',
    );
  });

  it("a step's form is 44 to press, over the name of its site", () => {
    setViewport(...COMPACT);
    const ctx = { now: NOW, tz: 'America/New_York', locale: 'en' };
    renderWithProviders(
      <TracksSheet
        open={true}
        onClose={() => undefined}
        election={null}
        steps={[
          {
            key: 'fee',
            title: 'Pay the fee',
            due: null,
            rows: [],
            form: {
              label: 'Open the form',
              url: 'https://example.test/fixture-forms/fee',
              host: 'example.test',
              testID: 'office.step-1-form',
            },
            source: null,
            testID: 'office.step-1',
          },
        ]}
        t={english}
        ctx={ctx}
        onOpenSources={() => undefined}
      />,
    );
    const form = screen.getByTestId('office.step-1-form');
    expect(form.getAttribute('href')).toBe('https://example.test/fixture-forms/fee');
    const reach = form.firstElementChild as HTMLElement;
    expect([reach.style.top, reach.style.bottom]).toEqual(['0px', '-26px']);
    const host = form.parentElement?.nextElementSibling as HTMLElement;
    expect(host.textContent).toBe('example.test');
    expect(window.getComputedStyle(host).pointerEvents).toBe('none');
  });

  it('one person open at a time', { timeout: 15_000 }, () => {
    setViewport(...COMPACT);
    drawOpening(fixtures.officePositionsModel);
    // The holder's row is open on her positions, starred issues first, under her row.
    const carol = screen.getByTestId('office.person-open-0');
    expect(nameOf(carol)).toBe('On your issues');
    expect(carol.getAttribute('aria-expanded')).toBe('true');
    expect(follows(screen.getByTestId(`office.holder-${CAROL}`), carol)).toBe(true);
    const first = screen.getByTestId('office.position-0-property-taxes');
    expect(first.textContent).toContain(
      'Voted for each of the 7 fixture resolutions on this issue.',
    );
    expect(first.textContent).toContain('Based on 7 votes.');
    expect(first.textContent).toContain(
      'Summarized by an AI model from the record. Medium confidence.',
    );
    expect(
      ['property-taxes', 'rent-housing', 'corporate-subsidies'].map((issue) =>
        follows(carol, screen.getByTestId(`office.position-0-${issue}`)),
      ),
    ).toEqual([true, true, true]);
    // A candidate's control is closed, and opening it closes hers and moves focus to what opened.
    const luis = screen.getByTestId('office.person-open-1');
    expect(luis.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('office.position-1-property-taxes')).toBeNull();
    fireEvent.click(luis);
    expect(screen.getByTestId('office.person-open-1').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('office.person-open-0').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('office.position-0-property-taxes')).toBeNull();
    const opened = screen.getByTestId('office.position-1-property-taxes');
    expect(document.activeElement?.contains(opened)).toBe(true);
    // The words a summary rests on are one press further, each with its page.
    expect(opened.textContent).not.toContain('Fixture words on publishing every assessment');
    fireEvent.click(within(opened).getByRole('button', { name: 'What it is based on' }));
    const quoted = screen.getByTestId('office.position-1-property-taxes');
    expect(quoted.textContent).toContain('Fixture words on publishing every assessment online.');
    expect(within(quoted).getByRole('link').getAttribute('href')).toBe(
      'https://example.test/fixture-words/luis-marrero',
    );
    // Pressing the open control closes it: nobody is open.
    fireEvent.click(screen.getByTestId('office.person-open-1'));
    expect(screen.queryByTestId('office.position-1-property-taxes')).toBeNull();
    expect(screen.getByTestId('office.person-open-1').getAttribute('aria-expanded')).toBe('false');
  });

  it('a summary written by a fixed rule is drawn as one a model wrote, but for who wrote it', () => {
    setViewport(...COMPACT);
    /** The lines of the holder's first summary, without its sentence and its provenance. */
    const frame = (vm: OfficeViewModel): { roles: string[]; provenance: string } => {
      draw(vm);
      const summary = screen.getByTestId('office.position-0-property-taxes');
      const buttons = within(summary).queryAllByRole('button');
      return {
        roles: [...summary.children].map((child) => child.tagName + String(child.children.length)),
        provenance:
          summary.textContent.match(
            /(Summarized by an AI model[^.]*\.[^.]*\.|Written from[^.]*\.)/u,
          )?.[0] ?? String(buttons.length),
      };
    };
    const model = frame(fixtures.officePositionsModel);
    const rule = frame(fixtures.officePositionsTemplate);
    expect(rule.roles).toEqual(model.roles);
    expect(model.provenance).toBe('Summarized by an AI model from the record. Medium confidence.');
    expect(rule.provenance).toBe('Written from the record by a fixed rule.');
  });

  it("a candidate's row opens to the campaign's own links, on the page that shows the money", () => {
    setViewport(...COMPACT);
    draw(fixtures.officeSupportLinks);
    expect(screen.getByTestId('office.win-part-money')).toBeTruthy();
    // The holder publishes no campaign links and has no positions here: her row has no control.
    expect(screen.queryByTestId('office.person-open-0')).toBeNull();
    // Both candidates get the same control, in the order they are listed.
    expect(nameOf(screen.getByTestId('office.person-open-1'))).toBe('Ways to help');
    const dana = screen.getByTestId('office.person-open-2');
    expect(nameOf(dana)).toBe('Ways to help');
    expect(dana.getAttribute('aria-expanded')).toBe('true');
    const support = screen.getByTestId('office.support-2');
    for (const link of within(support).getAllByRole('link')) {
      // 18 high, and 44 to press: 4 over it, and the rest over its site's name, which lets a press through.
      const reach = link.firstElementChild as HTMLElement;
      expect([reach.style.top, reach.style.bottom]).toEqual(['-4px', '-22px']);
      const host = link.parentElement?.nextElementSibling as HTMLElement;
      expect(host.textContent).toBe('example.test');
      expect(window.getComputedStyle(host).pointerEvents).toBe('none');
    }
    expect(
      within(support)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href'), link.getAttribute('target')]),
    ).toEqual([
      ['Campaign site', 'https://example.test/fixture-campaign/dana-okafor', '_blank'],
      [
        "Donate on the campaign's site",
        'https://example.test/fixture-campaign/dana-okafor/donate',
        '_blank',
      ],
      [
        'Volunteer with the campaign',
        'https://example.test/fixture-campaign/dana-okafor/volunteer',
        '_blank',
      ],
    ]);
    expect(support.textContent).toContain('example.test');
    expect(support.textContent).toContain(
      'Links from an official filing, checked Nov\u00a09, 2026.',
    );
    expect(screen.queryByTestId('office.support-1')).toBeNull();
  });

  it('Filing lists the reports due after filing, and none where none is known', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRunSteps);
    const filing = sectionOf(screen.getByRole('heading', { name: 'Filing' }));
    const after = within(filing).getByTestId('office.after-filing');
    expect(within(after).getByRole('heading', { name: 'Reports due after filing' })).toBeTruthy();
    expect(follows(within(filing).getByTestId('office.steps-open'), after)).toBe(true);
    expect(screen.getByTestId('office.obligation-1').textContent).toContain(
      'Campaign finance report',
    );
    expect(screen.getByTestId('office.obligation-1').textContent).toContain('Jan 31, 2027');
    expect(screen.getByTestId('office.obligation-2').textContent).toContain('Mar 29, 2027');
    // The steps are not sent for this office: no next step, and the button is the way to the tracks.
    expect(screen.queryByTestId('office.run-next-step')).toBeNull();
    expect(nameOf(screen.getByTestId('office.steps-open'))).toBe('See the filing steps');
    // A report opens where it was read.
    fireEvent.click(screen.getByTestId('office.obligation-1'));
    const sheet = screen.getByTestId('office.sources-sheet');
    expect(sheet.textContent).toContain('A semiannual report is due January 31.');
    expect(sheet.textContent).toContain(CAUTION);

    draw(fixtures.officeRunNoObligations);
    expect(screen.queryByTestId('office.after-filing')).toBeNull();
    expect(screen.queryByText('No reports are due after filing for this office.')).toBeNull();
  });

  it(
    'the steps onto the ballot lead the steps sheet where they are sent',
    { timeout: 15_000 },
    () => {
      setViewport(...COMPACT);
      const data = dataOf(fixtures.officeRunSteps);
      const step = (key: string, dueOn: string | null, feeCents: number | null) => ({
        key,
        dueOn,
        feeCents,
        signatures: null,
        place: null,
        formUrl: feeCents === null ? null : 'https://example.test/fixture-forms/fee-receipt',
        proof: null,
      });
      draw({
        status: 'ready',
        refreshing: false,
        stale: false,
        data: {
          ...data,
          run: {
            ...data.run,
            steps: [
              step('collect_signatures', '2026-11-01', null),
              step('pay_filing_fee', '2026-11-27', 5000),
              step('file_paperwork', '2026-11-27', null),
            ],
          },
        },
      });
      // The first step that is not past, read-only: it is no control.
      const next = screen.getByTestId('office.run-next-step');
      expect(next.textContent).toContain('Next step');
      expect(next.textContent).toContain('Pay the filing fee');
      expect(next.textContent).toContain('Due Nov 27, 2026');
      expect(within(next).queryAllByRole('button')).toEqual([]);
      expect(within(next).queryAllByRole('checkbox')).toEqual([]);
      const open = screen.getByTestId('office.steps-open');
      expect(nameOf(open)).toBe('See all 3 steps');
      expect(follows(next, open)).toBe(true);
      fireEvent.click(open);
      const sheet = screen.getByTestId('office.steps-sheet');
      // Every step in order, then the ways onto the ballot, then the caution.
      expect(
        within(sheet)
          .getAllByRole('heading', { level: 3 })
          .map((heading) => heading.textContent),
      ).toEqual([
        'Collect petition signatures',
        'Pay the filing fee',
        'File your paperwork',
        'Nonpartisan',
      ]);
      const fee = within(sheet).getByTestId('office.run-step-2');
      expect(fee.textContent).toContain('Due Nov 27, 2026');
      expect(fee.textContent).toContain('$50');
      const form = within(fee).getByRole('link');
      expect(form.textContent).toBe('Official form');
      expect(form.getAttribute('href')).toBe('https://example.test/fixture-forms/fee-receipt');
      expect(sheet.textContent).not.toContain('The filing steps are not known yet.');
      expect(sheet.textContent.split(CAUTION)).toHaveLength(2);
    },
  );

  it("the Impact panel says the holder's record after what the office does, when it is sent", () => {
    setViewport(...COMPACT);
    draw(fixtures.officeWinAllKnown);
    fireEvent.click(screen.getByTestId('office.meter-impact'));
    const panel = screen.getByTestId('office.impact-inputs');
    const record = within(panel).getByTestId('office.impact-record');
    expect(record.textContent).toContain("The holder's record:");
    expect(
      within(record)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Carol Wynn has 7 recorded votes on Property taxes.', '/c/carol-wynn/record/property-taxes'],
      ['Carol Wynn has 3 recorded votes on Housing costs.', '/c/carol-wynn/record/rent-housing'],
      [
        'Carol Wynn has 2 recorded votes on Tax breaks.',
        '/c/carol-wynn/record/corporate-subsidies',
      ],
    ]);
    // After what the office does about each issue, before the district, the board and the term.
    const ofIssues = within(panel).getAllByText(/^This office (decides|shares|touches|does not)/u);
    expect(ofIssues.every((sentence) => follows(sentence, record))).toBe(true);
    expect(follows(record, within(panel).getByText(/^People in this district/u))).toBe(true);
    expect(within(panel).getByTestId('office.impact-inputs-sources')).toBeTruthy();

    // Switched off: the panel is as it was, with no lead standing alone.
    draw(fixtures.officeWinSwitchedOff);
    fireEvent.click(screen.getByTestId('office.meter-impact'));
    const plain = screen.getByTestId('office.impact-inputs');
    expect(within(plain).queryByTestId('office.impact-record')).toBeNull();
    expect(plain.textContent).not.toContain("The holder's record:");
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
        within(bar).getByTestId('office.bookmark-button'),
      ]);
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
    expect(screen.getByTestId('office.deal-line').closest('[data-nosnippet]')).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Who is running' }).closest('[data-nosnippet]'),
    ).toBeNull();
  });

  it('the declared runners wait while the placeholder shows', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeLoggedOutPlaceholder);
    expect(dataOf(fixtures.officeLoggedOutPlaceholder).userContentPending).toBe(true);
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
    expect(screen.queryAllByTestId('office.candidate-row')).toHaveLength(
      dataOf(fixtures.officeLoggedOutPlaceholder).candidates.entries.length,
    );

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
    expect(follows(within(card).getByTestId('office.action-card-filing'), nudge)).toBe(true);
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

  it('neither the app nor the seat asks on the page of the office just followed', () => {
    const { office } = dataOf(fixtures.officeReady);
    for (const viewport of [PHONE, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      openSharing();
      draw(fixtures.officeReady);
      act(() => {
        requestNudge('after_follow_office', PATH);
        offerSeat(office.id);
      });
      expect(nudges()).toEqual([]);
      expect(screen.queryByTestId('share.seat-line')).toBeNull();
      cleanup();
      resetSharing();
    }
  });

  it('comes on the page of another office where nobody can file, and then the seat never does', () => {
    const { office } = dataOf(fixtures.officeReady);
    const other = { ...office, id: '018f3a52-0000-7000-8000-00000000ffff', slug: 'another-office' };
    openSharing();
    act(() => {
      requestNudge('after_follow_office', PATH);
      offerSeat(office.id);
    });
    setRoute('/office/another-office');
    draw(readyWith({ office: { ...other, filingStatus: 'closed' } }));
    expect(screen.queryByTestId('share.seat-line')).toBeNull();
    expectOverBar();
    cleanup();
    draw(readyWith({ office: { ...other, id: '018f3a52-0000-7000-8000-00000000fffe' } }));
    expect(screen.queryByTestId('share.seat-line')).toBeNull();
    expect(nudges()).toEqual([]);
    resetSharing();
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
    expect(follows(row, screen.getByTestId('office.deal-line'))).toBe(true);
    // The card is the one place the actions stand: no bar is drawn under the page.
    expect(screen.getByTestId('office.action-card').contains(row)).toBe(true);
  });

  it('opens the filing steps as a dialog at medium', () => {
    setViewport(...MEDIUM);
    draw(fixtures.officeReady);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('office.steps-open'));
    expect(screen.getByRole('dialog', { name: english('office:filing.stepsTitle') })).toBeTruthy();
  });

  it("keeps the room of a row's fill and its focus ring round the rows that scroll inside a sheet", () => {
    const room = `${String(space.x2 + rule.focus + rule.focusGap)}px`;
    /** The area that scrolls round a control, and the box of what it scrolls. */
    const scrollAreaOf = (control: HTMLElement): { area: HTMLElement; content: Element } => {
      let area: HTMLElement | null = control;
      while (area !== null && window.getComputedStyle(area).overflowY !== 'auto') {
        area = area.parentElement;
      }
      const content = area?.firstElementChild ?? null;
      if (area === null || content === null) {
        throw new Error('the control stands in no scroll area');
      }
      return { area, content };
    };
    const sheets = [
      {
        open: 'office.report-open',
        sheet: 'office.report-sheet',
        row: 'office.report-field-whole',
      },
      { open: 'office.steps-open', sheet: 'office.steps-sheet', row: 'office.source-link-track-1' },
    ];
    for (const viewport of [MEDIUM, EXPANDED]) {
      for (const { open, sheet, row } of sheets) {
        const where = `${sheet} at ${String(viewport[0])}`;
        setViewport(viewport[0], viewport[1]);
        draw(fixtures.officeReady);
        fireEvent.click(screen.getByTestId(open));
        const { area, content } = scrollAreaOf(screen.getByTestId(row));
        expect(screen.getByTestId(sheet).contains(area), where).toBe(true);
        // The area reaches that room past its rows at each side, and the rows keep their place.
        const reach = window.getComputedStyle(area);
        const inside = window.getComputedStyle(content);
        expect([reach.marginLeft, reach.marginRight], where).toEqual([`-${room}`, `-${room}`]);
        expect([inside.paddingLeft, inside.paddingRight], where).toEqual([room, room]);
      }
    }
  });
});

describe('track records and outside spending on the office page', () => {
  // Their code and words load on demand; loaded first, the page draws them on its first render.
  beforeAll(async () => {
    await loadTrackRecordParts();
    await loadOfficeFundingPointer();
  });

  const TRACK = 'office.track-record';
  const RACE = 'office.race-outside';

  it('stand under every person who holds the office or filed, in one shape', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeTrackRecords);
      const strips = screen.getAllByTestId(TRACK);
      expect(strips).toHaveLength(3);
      for (const strip of strips) {
        expect(strip.getAttribute('aria-label')).toMatch(/^Track record of /u);
        expect(strip.textContent).toContain('Recorded votes');
      }
      const unknown = strips.filter((strip) => strip.textContent.includes('Campaign money'));
      expect(unknown).toHaveLength(1);
      expect(unknown[0]?.textContent.match(/not known yet/gu)).toHaveLength(2);
      // One line for everyone, that says nothing of what is on record beside the figures.
      const pointers = screen.getAllByTestId('office.funding-pointer');
      expect(pointers.map((each) => each.textContent)).toEqual([
        'See funding',
        'See funding',
        'See funding',
      ]);
      expect(pointers[0]?.getAttribute('aria-label')).toMatch(/^See funding of .+/u);
      expect(screen.queryByText(/Funding on record/u)).toBeNull();
    }
    setViewport(...COMPACT);
  });

  it('a board shows the figures it has, and says once of how many it has none', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeCouncilFigures);
      const strips = screen.getAllByTestId(TRACK);
      expect(strips).toHaveLength(2);
      for (const strip of strips) {
        expect(strip.textContent).toMatch(/Recorded votes.*Raised/u);
        expect(strip.textContent).not.toMatch(/not known yet/iu);
      }
      const gaps = screen.getAllByTestId('office.holder-gaps');
      expect(gaps.map((line) => line.textContent)).toEqual([
        'Recorded votes and campaign money of 28 holders not known yet',
      ]);
    }
    setViewport(...COMPACT);
  });

  it('a single holder nothing is known of has one line and no empty figures', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeNameResult);
    expect(screen.queryAllByTestId(TRACK)).toEqual([]);
    // Her campaign cash is on record, so nothing under it says that her money is not known.
    expect(screen.getByTestId('office.field-cashOnHandCents')).toBeTruthy();
    expect(screen.getByTestId('office.holder-gaps').textContent).toBe(
      'Recorded votes not known yet',
    );
  });

  it('an answer from before the fields, or with them off, draws none', () => {
    setViewport(...COMPACT);
    const data = dataOf(fixtures.officeRaceOutside);
    const { raceOutside: _race, ...office } = data.office;
    const bare = <T extends { trackRecord: unknown }>(row: T): T => {
      const { trackRecord: _track, ...rest } = row;
      return rest as T;
    };
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: {
        ...data,
        office: office as typeof data.office,
        officeholders: data.officeholders.map((each) => ({ ...each, holder: bare(each.holder) })),
        candidates: {
          ...data.candidates,
          entries: data.candidates.entries.map((each) => ({
            ...each,
            candidacy: bare(each.candidacy),
          })),
        },
      },
    });
    expect(screen.queryAllByTestId(TRACK)).toEqual([]);
    expect(screen.queryByTestId('office.holder-gaps')).toBeNull();
    expect(screen.queryByTestId(RACE)).toBeNull();
    // With no figures over it the line says what is on record.
    const pointers = screen.getAllByTestId('office.funding-pointer');
    expect(pointers).toHaveLength(3);
    expect(pointers[0]?.textContent).toMatch(/^Funding on record/u);
  });

  it('the race lists its own people, whoever the page lists', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRaceOutside);
    const race = screen.getByTestId(RACE);
    const names = within(race)
      .getAllByRole('listitem')
      .map((row) => within(row).getByRole('heading', { level: 3 }).textContent);
    expect(names).toEqual(['Carol Wynn', 'Luis Marrero', 'Dana Okafor']);
    expect(within(race).getByTestId(`${RACE}-source`).getAttribute('href')).toMatch(
      /^https:\/\/www\.fec\.gov\/data\/elections\//u,
    );
    draw(fixtures.officeRaceOutsideMany);
    const many = screen.getByTestId(RACE);
    // A card for each person with spending; the rest are in the lines under them.
    expect(within(many).getAllByRole('listitem')).toHaveLength(3);
    expect(many.textContent).toContain('Not known yet: Fixture Candidate 5');
    expect(many.textContent).toContain('This covers 24 people.');
    fireEvent.click(screen.getByTestId(`${RACE}-all`));
    expect(within(many).getAllByRole('listitem')).toHaveLength(24);
    draw(fixtures.officeRaceOutsideNotKnown);
    expect(screen.getByTestId(RACE).textContent).toContain(
      'Outside spending in this race is not known yet.',
    );
  });
});

describe('campaign money on the office page', () => {
  beforeAll(async () => {
    await loadTrackRecordParts();
    await loadOfficeFundingPointer();
  });
  const MONEY = 'office.race-money';
  const SEAT = 'office.seat-money';

  it('puts everyone in the race side by side, over what others spent', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeRaceMoney);
      const race = screen.getByTestId(MONEY);
      const rows = within(race).getAllByRole('listitem');
      expect(rows).toHaveLength(5);
      expect(rows[0]?.textContent).toMatch(/Carol Wynn.*Holds the seat.*\$4\.3M/u);
      expect(rows.map((row) => row.textContent.includes('Holds the seat'))).toEqual([
        true,
        false,
        false,
        false,
        false,
      ]);
      expect(rows[4]?.textContent).toContain(
        'None on file; the law asks for one only above $5,000.',
      );
      expect(race.compareDocumentPosition(screen.getByTestId('office.race-outside'))).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
    setViewport(...COMPACT);
  });

  it('says in one line what the last race cost, and opens the last races', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRaceMoney);
    const seat = screen.getByTestId(SEAT);
    expect(seat.textContent).toContain('The last winner spent $1.9M, the runner-up $850K');
    expect(seat.textContent).not.toContain('for each vote');
    fireEvent.click(screen.getByTestId(`${SEAT}-more`));
    expect(screen.getByTestId(`${SEAT}-detail`).textContent).toContain(
      '$10.42 spent for each vote',
    );
  });

  it('is not said again in the row of each person who runs', () => {
    setViewport(...COMPACT);
    const data = dataOf(fixtures.officeTrackRecords);
    const show = (office: typeof data.office): void => {
      draw({
        status: 'ready',
        refreshing: false,
        stale: false,
        data: { ...data, office },
      });
    };
    const { raceCampaigns: _race, ...bare } = data.office;
    show(bare as typeof data.office);
    const [holders, all] = [
      data.officeholders.length,
      screen.getAllByTestId('office.funding-pointer').length,
    ];
    const strips = screen.getAllByTestId('office.track-record').length;
    show({ ...data.office, raceCampaigns: dataOf(fixtures.officeRaceMoney).office.raceCampaigns });
    expect(screen.getByTestId(MONEY)).toBeTruthy();
    // Those who hold the office keep theirs; those who run have their votes alone.
    expect(all).toBeGreaterThan(holders);
    expect(screen.queryAllByTestId('office.funding-pointer')).toHaveLength(holders);
    const now = screen.getAllByTestId('office.track-record');
    expect(now).toHaveLength(strips);
    expect(now.filter((strip) => /Raised|Campaign money/u.test(strip.textContent))).toHaveLength(
      holders,
    );
  });

  it('says what is not of this race alone, and names no last winner without a result', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRaceMoneyMixed);
    const race = screen.getByTestId(MONEY);
    fireEvent.click(screen.getByTestId(`${MONEY}-all`));
    const rows = within(race)
      .getAllByRole('listitem')
      .map((row) => row.textContent);
    expect(rows[0]).toMatch(/Carol Wynn.*\$4\.3M/u);
    expect(rows[1]).toMatch(/Dana Okafor.*The day of the report is not known/u);
    expect(rows[2]).toMatch(/Luis Marrero.*Not known yet for this race alone/u);
    expect(rows[3]).toContain('The law asks for no report from this office.');
    for (const row of rows.slice(4)) expect(row).toContain('No longer running');
    expect(race.textContent).toContain('Raised in 2025-26, in reports through Sep 30, 2026');
    expect(screen.getByTestId(SEAT).textContent).not.toMatch(/winner|cost/iu);
  });

  it('says once that neither kind of money is known', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeRaceMoneyNotKnown);
    expect(screen.getByTestId(MONEY).textContent).toContain(
      'What the campaigns in this race raised, and what others spent on it, is not known yet.',
    );
    expect(screen.queryByTestId('office.race-outside')).toBeNull();
    expect(screen.queryByTestId(SEAT)).toBeNull();
  });

  it('an answer from before the fields has neither block', () => {
    setViewport(...COMPACT);
    const data = dataOf(fixtures.officeRaceMoney);
    const { raceCampaigns: _race, seatCampaigns: _seat, ...office } = data.office;
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, office: office as typeof data.office },
    });
    expect(screen.queryByTestId(MONEY)).toBeNull();
    expect(screen.queryByTestId(SEAT)).toBeNull();
    expect(screen.getByTestId('office.race-outside')).toBeTruthy();
  });
});

describe('sharing from the office page', () => {
  const ICON = 'office.results-share';
  const OPENED = 'office.result-share';
  const office = dataOf(fixtures.officeReady).office;
  const past = office.results;
  if (!Array.isArray(past)) throw new Error('the fixture has no past results');
  const [newest] = past;
  if (newest === undefined) throw new Error('the fixture has no past results');
  const withKind = (kind: 'general' | 'primary' | 'primary_runoff' | 'special') =>
    readyWith({ office: { ...office, results: [{ ...newest, kind }] } });

  it('one icon stands in the head of the results, and shares the newest', () => {
    openSharing();
    draw(fixtures.officeReady);
    expect(screen.getAllByTestId(ICON)).toHaveLength(1);
    const icon = screen.getByTestId(ICON);
    expect(nameOf(icon)).toContain('General election');
    fireEvent.click(icon);
    expect(takeShared()).toMatchObject({ type: 'result', key: newest.id });
  });

  it('offers no share of a primary or its runoff', () => {
    openSharing();
    for (const kind of ['primary', 'primary_runoff'] as const) {
      draw(withKind(kind));
      expect(screen.queryByTestId(ICON), kind).toBeNull();
    }
    for (const kind of ['general', 'special'] as const) {
      draw(withKind(kind));
      expect(screen.queryByTestId(ICON), kind).not.toBeNull();
    }
  });

  it('has no icon while sharing is closed, and the hero keeps its own', () => {
    draw(fixtures.officeReady);
    expect(screen.queryByTestId(ICON)).toBeNull();
    expect(screen.queryByTestId(OPENED)).toBeNull();
    expect(screen.getByTestId('office.share')).toBeDefined();
  });

  it('a seat whose filing has closed is not offered', () => {
    openSharing();
    act(() => {
      offerSeat('018f3a52-0000-7000-8000-00000000ffff');
    });
    draw(readyWith({ office: { ...office, filingStatus: 'closed' } }));
    expect(screen.queryByTestId('share.seat-line')).toBeNull();
  });

  it('after a follow the seat of the next office is offered, on a phone and on a wide page', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      resetSharing();
      openSharing();
      act(() => {
        offerSeat('018f3a52-0000-7000-8000-00000000ffff');
      });
      draw(fixtures.officeReady);
      expect(screen.getAllByTestId('share.seat-line')).toHaveLength(1);
      fireEvent.click(screen.getByTestId('share.seat-line-button'));
      expect(takeShared()).toMatchObject({ type: 'office', key: office.id });
      cleanup();
    }
  });

  it('the icon of the results never makes their head higher', () => {
    openSharing();
    draw(fixtures.officeReady);
    const place = screen.getByTestId(ICON).closest('[style*="margin"]');
    const { marginTop, marginBottom } = getComputedStyle(place ?? document.body);
    expect(size.buttonSmall + parseFloat(marginTop) + parseFloat(marginBottom)).toBeLessThanOrEqual(
      typeRoles.eyebrow.lineHeight,
    );
  });
});

describe('an office with little on file', () => {
  /** The page as a visitor reads it, who may choose one issue, built from the office alone. */
  function read(office: OfficeDetail): void {
    const { posts, share, shareMenu, menu, report, block, repostFlow, publicPage, issues } = dataOf(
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
          issues,
          signedIn: false,
          allCandidates: null,
          fieldReport: { status: 'idle', errorCode: null, submit: vi.fn(), reset: vi.fn() },
          publicPage,
          userContentPending: false,
          declaredRunners: { entries: [], total: 0, onShowAll: null },
          callbacks: {
            onRun: vi.fn(),
            onToggleFollow: vi.fn(),
            onToggleBookmark: vi.fn(),
            onToggleFollowPerson: vi.fn(),
            onShowAll: vi.fn(),
            onSelectIssue: vi.fn(),
            onOpenSource: vi.fn(),
            onOpenContact: () => Promise.resolve('opened'),
            onSignInToReport: vi.fn(),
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

  it('draws no head and no card around nothing, and one notice', () => {
    for (const [width, height] of [COMPACT, EXPANDED]) {
      setViewport(width, height);
      read(BARE);
      expect(emptySections()).toEqual([]);
      expect(screen.queryByTestId('office.deal-line')).toBeNull();
      expect(screen.queryByText(english('office:section.deal'))).toBeNull();
      expect(screen.getAllByTestId(/^office\.notice-/u).map((it) => it.dataset['testid'])).toEqual([
        'office.notice-placeholder',
      ]);
      // The line of the hero still says that the election is not known.
      expect(screen.getByTestId('office.hero').textContent).toContain(
        'Election not known\u00a0yet',
      );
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
        expect(emptySections(), known.slice(0, 200)).toEqual([]);
        sections = Math.max(sections, screen.queryAllByRole('heading', { level: 2 }).length);
      }
    }
    expect(sections).toBeGreaterThan(1);
  });

  it('says that how many hold it is not known only beside a holder', () => {
    const holders = dataOf(fixtures.officeReady).office.officeholders;
    const [holder] = holders;
    if (holder === undefined) throw new Error('expected a holder');
    const many = [0, 1, 2].map((index) => ({
      ...holder,
      person: { ...holder.person, id: `${holder.person.id}-${String(index)}` },
    }));
    for (const [officeholders, seats, said] of [
      [[], 1, false],
      [[holder], 1, true],
      [[holder], 3, true],
      [many, 1, true],
      [many, 3, true],
    ] as const) {
      const office = { ...BARE, seats, seatsKnown: false, officeholders: [...officeholders] };
      read(office);
      expect(screen.queryByTestId('office.seats-not-known') !== null).toBe(said);
      expect(emptySections()).toEqual([]);
      expect(screen.queryByText(english('office:section.holders')) === null).toBe(
        officeholders.length === 0,
      );
      // Where the details of the office are known, the number is a gap of its own.
      read({ ...office, placeholder: false });
      expect(screen.getByTestId('office.seats-not-known').textContent).toBe(
        english('office:holder.seatsNotKnown'),
      );
    }
  });

  it('lets a visitor choose its issue where one is on file', () => {
    const { issueRelevance } = dataOf(fixtures.officeReady).office;
    read({ ...BARE, issueRelevance: issueRelevance.slice(0, 1) });
    expect(screen.getByTestId('office.deal-line').textContent).not.toBe('');
  });
});
