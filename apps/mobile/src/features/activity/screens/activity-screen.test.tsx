import { createI18n, relativeAge } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { cloneElement, createElement, useImperativeHandle } from 'react';
import type { ComponentType, ReactElement, ReactNode, Ref } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { setViewerPresence } from '@/lib/viewer';
import { resetNudgeVisitForTests } from '@/test/nudges';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock, routerCalls, setRoute } from '@/test/router-mock';
import { Icon } from '@/ui/components/icon';
import { size, space } from '@/ui/tokens';

import * as fixtures from '../view-models/activity.fixtures';
import type { ActivityRow, ActivityViewModel } from '../view-models/activity.types';

import { ActivityScreenView } from './activity-screen';
import { loadActivityList } from '../components/activity-list-loader';

/** The two methods of the library's list that the screen's list calls. */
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

// The router's link hands its one child the address, the link role and a press that runs the
// child's own press and then follows the address. This stand-in does the same and records where it
// went, so a case sees a row's press and the navigation after it.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { useTestIsFocused, useTestNavigation } = await import('@/test/router');
  type Press = (event: { preventDefault?: () => void }) => void;
  return {
    ...routerModule,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
    Link: (props: { href: string; children: ReactElement<{ onPress?: Press }> }): ReactElement => {
      const own = props.children.props.onPress;
      const onPress: Press = (event) => {
        own?.(event);
        // The router follows an in-app path itself and keeps the browser from loading it.
        event.preventDefault?.();
        routerModule.router.push(props.href);
      };
      return cloneElement(props.children, {
        href: props.href,
        role: 'link',
        onPress,
      } as Record<string, unknown>); // the child's props are not known to the stand-in
    },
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

// The image library does not load in this environment. This stands in for its view: a photo is
// decoration here, and the row's sentence names whose it is.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div'),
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

type ReadyActivity = Extract<ActivityViewModel, { status: 'ready' }>;

const FIXTURES: Readonly<Record<string, ActivityViewModel>> = fixtures;
const t = createI18n().getFixedT('en') as unknown as TFunction;
/** The moment the fixtures' days were worked out from: their "today". */
const NOW = new Date();
const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
const MONTH_DAY = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}\b/;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;

/** Renders the screen from one view-model in a window, in place of whatever was drawn before. */
function draw(
  vm: ActivityViewModel,
  viewport: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  texts.props = [];
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <ActivityScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  );
  return screen.getByTestId('activity.screen');
}

function readyOf(vm: ActivityViewModel): ReadyActivity {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

/** A ready fixture with its data changed as given. */
function withData(vm: ActivityViewModel, data: Partial<ReadyActivity['data']>): ReadyActivity {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...data } };
}

/** The first row under the first day, and the fixture with that row's press counted. */
function withFirstRowPress(
  vm: ActivityViewModel,
  onOpen: () => void,
): { vm: ReadyActivity; row: ActivityRow } {
  const ready = readyOf(vm);
  const [day, ...laterDays] = ready.data.days;
  const [row, ...laterRows] = day?.rows ?? [];
  if (day === undefined || row === undefined) {
    throw new Error('the fixture has no row');
  }
  const pressed = { ...row, onOpen };
  return {
    vm: withData(ready, { days: [{ ...day, rows: [pressed, ...laterRows] }, ...laterDays] }),
    row: pressed,
  };
}

function rows(): HTMLElement[] {
  return screen.queryAllByTestId('activity.row');
}

/** Every row a ready fixture was given, in the order the screen draws them. */
function given(vm: ActivityViewModel): ActivityRow[] {
  const { data } = readyOf(vm);
  return [...data.pinned, ...data.days.flatMap((day) => day.rows)];
}

/** How long ago a row was written, as the screen says it. */
function ageOf(row: ActivityRow | undefined): string {
  if (row === undefined) {
    throw new Error('the fixture has no such row');
  }
  return relativeAge(row.notification.createdAt, NOW, 'en', t);
}

/** The first row of a fixture, with what it calls replaced as given. */
function withFirstRow(vm: ActivityViewModel, change: Partial<ActivityRow>): ReadyActivity {
  const ready = readyOf(vm);
  const [day, ...laterDays] = ready.data.days;
  const [row, ...laterRows] = day?.rows ?? [];
  if (day === undefined || row === undefined) {
    throw new Error('the fixture has no row');
  }
  return withData(ready, {
    days: [{ ...day, rows: [{ ...row, ...change }, ...laterRows] }, ...laterDays],
  });
}

function dayHeads(): HTMLElement[] {
  return screen.queryAllByRole('heading', { level: 2 });
}

function nameOf(element: Element): string {
  return element.getAttribute('aria-label') ?? '';
}

/** True when `first` stands before `second` in the page. */
function before(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

function listPart(part: 'header' | 'footer'): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-part="${part}"]`);
  if (found === null) {
    throw new Error(`the list draws no ${part}`);
  }
  return found;
}

/** The path the pin icon draws, read from the icon itself. */
function pinPath(): string {
  cleanup();
  const view = renderWithProviders(<Icon name="pin" />);
  const d = view.container.querySelector('svg path')?.getAttribute('d');
  if (typeof d !== 'string') {
    throw new Error('the pin icon draws no path');
  }
  return d;
}

afterEach(() => {
  resetRouterMock();
});

/** The roles of everything a person can press, tick, choose or type in. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on the page has a name a screen reader says. */
function expectNamedControls(said: string): void {
  for (const role of CONTROL_ROLES) {
    expect(
      screen.queryAllByRole(role, { name: /\S/u }),
      `${said}: a ${role} with no name`,
    ).toHaveLength(screen.queryAllByRole(role).length);
  }
}

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadActivityList();
}, 60_000);

describe('the focus of the page', () => {
  const page = (vm: ActivityViewModel): ReactElement => (
    <NowOverrideContext.Provider value={NOW}>
      <ActivityScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
  const title = (): HTMLElement => screen.getByRole('heading', { level: 1 });

  it('goes to the title that is drawn first, and is not taken back as the rows arrive', () => {
    cleanup();
    setViewport(EXPANDED[0], EXPANDED[1]);
    const drawn = renderWithProviders(page(fixtures.activityLoading));
    expect(document.activeElement).toBe(title());
    const elsewhere = document.body.appendChild(document.createElement('button'));
    act(() => {
      elsewhere.focus();
    });
    drawn.rerender(page(fixtures.activityMixed));
    expect(rows().length).toBeGreaterThan(0);
    expect(title()).toBeTruthy();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it('goes to the title over the rows where they are there at once', () => {
    draw(fixtures.activityMixed, EXPANDED);
    expect(document.activeElement).toBe(title());
  });
});

describe('ActivityScreenView', () => {
  it.each(Object.keys(FIXTURES))('renders every fixture with named controls: %s', (name) => {
    const vm = FIXTURES[name];
    if (vm === undefined) throw new Error(`no fixture ${name}`);
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(vm, viewport);
      expectNamedControls(`${name} at ${String(viewport[0])}`);
    }
  });

  it('renders every fixture', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    const names = Object.keys(FIXTURES);
    expect(names).toEqual(
      expect.arrayContaining([
        'activityLoading',
        'activityError',
        'activityOffline',
        'activityMixed',
        'activityStale',
        'activityPinned',
        'activityReminders',
        'activityEmpty',
        'activityPushOff',
        'activityPushBlocked',
        'activityLoadingMore',
        'activityMoreFailed',
        'activityLongText',
        'activitySocial',
        'activityFollowBack',
        'activityAccountNotices',
        'activityGovernmentEnds',
        'activityAlerts',
        'activityOfficeNews',
      ]),
    );
    for (const theme of ['light', 'dark'] as const) {
      for (const viewport of [COMPACT, EXPANDED]) {
        for (const name of names) {
          const vm = FIXTURES[name];
          if (vm === undefined) continue;
          const root = draw(vm, viewport, { theme });
          const said = `${name} ${theme} ${String(viewport[0])}`;
          expect(root.textContent, said).toContain('Activity');
          // Everything a person can press carries an id.
          for (const control of root.querySelectorAll('[role="button"], [role="link"], a')) {
            expect(control.getAttribute('data-testid') ?? '', said).toMatch(TEST_ID);
          }
          // A ready screen draws one row for each notification it was given.
          if (vm.status === 'ready') {
            const count =
              vm.data.pinned.length + vm.data.days.reduce((sum, day) => sum + day.rows.length, 0);
            expect(rows(), said).toHaveLength(count);
            // With nothing to list, the one level 2 heading is the empty state's sentence.
            expect(dayHeads(), said).toHaveLength(count === 0 ? 1 : vm.data.days.length);
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the app bar title is the level 1 heading', () => {
    for (const name of ['activityLoading', 'activityMixed', 'activityEmpty', 'activityError']) {
      const vm = FIXTURES[name];
      if (vm === undefined) throw new Error(`no fixture ${name}`);
      draw(vm);
      const headings = screen.getAllByRole('heading', { level: 1 });
      expect(
        headings.map((heading) => heading.textContent),
        name,
      ).toEqual(['Activity']);
    }
  });

  it('days under their heads, newest first', () => {
    draw(fixtures.activityMixed);
    const heads = dayHeads();
    expect(heads.map((head) => head.textContent)).toEqual(['Today', 'Yesterday']);
    const [today, yesterday] = heads;
    if (today === undefined || yesterday === undefined) throw new Error('two days are drawn');
    const all = rows();
    expect(all).toHaveLength(6);
    // Four rows of today stand between the two heads, and yesterday's two after the second.
    const underToday = all.filter((row) => before(today, row) && before(row, yesterday));
    const underYesterday = all.filter((row) => before(yesterday, row));
    expect(underToday).toHaveLength(4);
    expect(underYesterday).toHaveLength(2);
    // Each is a link named by its whole sentence and its age.
    expect(nameOf(all[0] ?? document.body)).toBe(
      `Unread. @test_ames says they're running for Fixture County Treasurer. Not verified. ${ageOf(
        given(fixtures.activityMixed)[0],
      )}`,
    );
    expect(all.filter((row) => nameOf(row).startsWith('Unread. '))).toHaveLength(1);
    for (const row of all) {
      expect(row.getAttribute('role')).toBe('link');
      expect(nameOf(row)).not.toContain('Pinned.');
    }
    // The names are in the strong face inside the sentence, and nothing else is.
    const handle = within(all[0] ?? document.body).getByText('@test_ames');
    expect(handle.parentElement?.textContent).toBe(
      "@test_ames says they're running for Fixture County Treasurer. Not verified.",
    );
    // A person leads with an avatar, a reminder and an export with theirs, hidden from a reader.
    expect(all[4]?.getAttribute('href')).toBe('/office/fixture-county-treasurer/run');
    expect(all[2]?.getAttribute('href')).toBe('/settings');
    // The answers of three people are one row, to the chat.
    expect(nameOf(all[3] ?? document.body)).toContain(
      '@test_bell and 2 other people replied to you in Fixture Neighbors.',
    );
  });

  it('pinned notices come first', () => {
    const pin = pinPath();
    draw(fixtures.activityPinned);
    const [firstHead] = dayHeads();
    if (firstHead === undefined) throw new Error('a day is drawn');
    // Two changed deadlines, then the claim prompt: each the same notice with the pin.
    const notices = screen.getAllByTestId('activity.row-notice');
    expect(notices).toHaveLength(3);
    const all = rows();
    expect(all).toHaveLength(9);
    for (const [index, notice] of notices.entries()) {
      expect(notice.getAttribute('role')).toBe('status');
      expect(notice.querySelector('svg path')?.getAttribute('d')).toBe(pin);
      expect(before(notice, firstHead)).toBe(true);
      // The notice is the row's link.
      const row = all[index];
      expect(row?.contains(notice)).toBe(true);
      expect(row?.getAttribute('role')).toBe('link');
    }
    // A changed deadline leads to the run plan of its office.
    for (const row of all.slice(0, 2)) {
      expect(row.getAttribute('href')).toMatch(/^\/office\/[a-z0-9-]+\/run$/);
      expect(nameOf(row)).toMatch(/^Unread\. Pinned\. The filing details for /);
    }
    expect(notices[0]?.textContent).toBe(
      'The filing details for Fixture County Treasurer changed. Check your run plan.',
    );
    // Every other row stands under a day, in the ordinary form.
    for (const row of all.slice(3)) {
      expect(before(firstHead, row)).toBe(true);
      expect(nameOf(row)).not.toContain('Pinned.');
    }
  });

  it('renders the candidate fixtures', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    const drawn = [
      { name: 'activityPinned', vm: fixtures.activityPinned, notices: 3, claim: 'This is me' },
      {
        name: 'activityCandidates',
        vm: fixtures.activityCandidates,
        notices: 0,
        claim: 'This is me',
      },
      {
        name: 'activityClaimSent',
        vm: fixtures.activityClaimSent,
        notices: 3,
        claim: 'Sent for review',
      },
    ] as const;
    for (const theme of ['light', 'dark'] as const) {
      for (const viewport of [COMPACT, EXPANDED]) {
        for (const { name, vm, notices, claim } of drawn) {
          const said = `${name} ${theme} ${String(viewport[0])}`;
          draw(vm, viewport, { theme });
          expect(rows(), said).toHaveLength(9);
          expect(screen.queryAllByTestId('activity.row-notice'), said).toHaveLength(notices);
          expect(
            screen.getAllByTestId('activity.claim-action').map((button) => button.textContent),
            said,
          ).toEqual([claim]);
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();

    // Every candidate row is one whole sentence, with its age.
    draw(fixtures.activityCandidates);
    const rowsGiven = given(fixtures.activityCandidates);
    const sentences = [
      'Unread. Fixture Candidate Lee filed for Fixture County Treasurer.',
      'Unread. @test_ames and 2 other people offered to help your campaign.',
      'Your claim to the profile of Fixture Candidate Lee was approved.',
      'The new links on your candidate profile are live.',
      '@test_bell offered to help your campaign.',
      'Your claim to the profile of Fixture Candidate Ortiz was not approved.',
      'Someone filed for Fixture County Treasurer. Is this you?',
      'Your claim to the profile of Fixture Candidate Ortiz was withdrawn by an admin.',
      'The links you sent for your candidate profile were not approved. The earlier links stay.',
    ];
    expect(rows().map(nameOf)).toEqual(
      sentences.map((sentence, index) => `${sentence} ${ageOf(rowsGiven[index])}`),
    );
    // Each leads where its kind leads: the person's page, or the viewer's own profile.
    expect(rows().map((row) => row.getAttribute('href'))).toEqual(rowsGiven.map((row) => row.href));
    expect(rows()[0]?.getAttribute('href')).toBe('/c/fixture-candidate-lee');
    expect(rows()[1]?.getAttribute('href')).toBe('/u/test_ames');
    // No row says more of a filing than that it happened.
    expect(screen.getByTestId('activity.screen').textContent).not.toMatch(/\bjust\b/i);

    // A claim that was sent says so on a button that cannot be pressed.
    const onPress = vi.fn();
    const sent = readyOf(fixtures.activityClaimSent);
    draw(
      withData(sent, {
        pinned: sent.data.pinned.map((row) =>
          row.action?.kind === 'claim' ? { ...row, action: { ...row.action, onPress } } : row,
        ),
      }),
    );
    const button = screen.getByTestId('activity.claim-action');
    expect(button.getAttribute('role')).toBe('button');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('keeps the claim press off the row', () => {
    const onPress = vi.fn();
    const onOpen = vi.fn();
    const ready = readyOf(fixtures.activityPinned);
    draw(
      withData(ready, {
        pinned: ready.data.pinned.map((row) =>
          row.action?.kind === 'claim'
            ? { ...row, onOpen, action: { ...row.action, onPress } }
            : row,
        ),
      }),
    );
    const claim = screen.getByTestId('activity.claim-action');
    expect(claim.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(claim);
    // The press is the button's own: the prompt is not opened, so it stays unread and pinned.
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(routerCalls).toEqual([]);
    // The notice itself still opens the person's page.
    const prompt = rows().find((row) => nameOf(row).includes('Is this you?'));
    fireEvent.click(prompt ?? document.body);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(routerCalls).toEqual([{ op: 'push', path: '/c/fixture-candidate-ortiz' }]);
  });

  it('draws This is me under a pinned claim prompt', () => {
    const pin = pinPath();
    draw(fixtures.activityPinned);
    const [firstHead] = dayHeads();
    if (firstHead === undefined) throw new Error('a day is drawn');
    // Before the first day: the changed deadlines, then the claim prompt.
    const first = rows().filter((row) => before(row, firstHead));
    expect(first.map(nameOf)).toEqual([
      'Unread. Pinned. The filing details for Fixture County Treasurer changed. Check your run plan.',
      'Unread. Pinned. The filing details for Fixture School Board Member changed. Check your run plan.',
      'Unread. Pinned. Someone filed for Fixture County Treasurer. Is this you?',
    ]);
    const prompt = first[2];
    if (prompt === undefined) throw new Error('the claim prompt is drawn');
    expect(prompt.getAttribute('role')).toBe('link');
    expect(prompt.getAttribute('href')).toBe('/c/fixture-candidate-ortiz');
    // The same notice as a changed deadline: the pin, the sentence as plain words, no age, no dot.
    const notice = within(prompt).getByTestId('activity.row-notice');
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.querySelector('svg path')?.getAttribute('d')).toBe(pin);
    expect(notice.textContent).toBe('Someone filed for Fixture County Treasurer. Is this you?');
    // One "This is me", after the notice's words and before the first day, outside the link.
    const claims = screen.getAllByTestId('activity.claim-action');
    expect(claims).toHaveLength(1);
    const [claim] = claims;
    if (claim === undefined) throw new Error('the claim action is drawn');
    expect(claim.textContent).toBe('This is me');
    expect(claim.getAttribute('role')).toBe('button');
    expect(before(notice, claim)).toBe(true);
    expect(before(claim, firstHead)).toBe(true);
    expect(prompt.contains(claim)).toBe(false);
    expect(claim.closest('a, [role="link"]')).toBeNull();
    // The changed deadlines carry no action.
    for (const row of first.slice(0, 2)) {
      expect(before(row, claim)).toBe(true);
    }
  });

  it('draws an opened claim prompt in its day', () => {
    draw(fixtures.activityCandidates);
    const heads = dayHeads();
    expect(heads.map((head) => head.textContent)).toEqual(['Today', 'Yesterday']);
    const [today, yesterday] = heads;
    if (today === undefined || yesterday === undefined) throw new Error('two days are drawn');
    // Nothing is pinned: no row stands before the first day, and no notice is drawn.
    expect(rows().filter((row) => before(row, today))).toHaveLength(0);
    expect(screen.queryAllByTestId('activity.row-notice')).toHaveLength(0);
    // The opened prompt keeps its stored flag and is an ordinary row of yesterday.
    const opened = given(fixtures.activityCandidates).find(
      (row) => row.notification.type === 'claim_prompt',
    );
    expect(opened?.notification.pinned).toBe(true);
    expect(opened?.notification.read).toBe(true);
    const prompt = rows().find((row) => nameOf(row).includes('Is this you?'));
    if (prompt === undefined) throw new Error('the claim prompt is drawn');
    expect(before(yesterday, prompt)).toBe(true);
    expect(nameOf(prompt)).toBe(
      `Someone filed for Fixture County Treasurer. Is this you? ${ageOf(opened)}`,
    );
    expect(nameOf(prompt)).not.toContain('Pinned.');
    expect(prompt.getAttribute('href')).toBe('/c/fixture-candidate-ortiz');
    // "This is me" ends the row, a target of its own beside the row's link.
    const claims = screen.getAllByTestId('activity.claim-action');
    expect(claims).toHaveLength(1);
    const [claim] = claims;
    if (claim === undefined) throw new Error('the claim action is drawn');
    expect(claim.textContent).toBe('This is me');
    expect(before(yesterday, claim)).toBe(true);
    expect(before(prompt, claim)).toBe(true);
    expect(prompt.contains(claim)).toBe(false);
    expect(claim.closest('a, [role="link"]')).toBeNull();
  });

  it('a read row with a stored pin is drawn under its day in the ordinary form', () => {
    const ready = readyOf(fixtures.activityPinned);
    const [opened, kept] = ready.data.pinned;
    const [today, ...earlier] = ready.data.days;
    if (opened === undefined || kept === undefined || today === undefined) {
      throw new Error('the fixture has two pinned rows and a day');
    }
    // The row was opened: it keeps its stored flag and arrives among today's rows.
    const read: ActivityRow = { ...opened, notification: { ...opened.notification, read: true } };
    expect(read.notification.pinned).toBe(true);
    draw(
      withData(ready, {
        pinned: [kept],
        days: [{ ...today, rows: [read, ...today.rows] }, ...earlier],
      }),
    );
    expect(screen.getAllByTestId('activity.row-notice')).toHaveLength(1);
    const [firstHead] = dayHeads();
    if (firstHead === undefined) throw new Error('a day is drawn');
    const moved = rows().find(
      (row) =>
        before(firstHead, row) && nameOf(row).startsWith('The filing details for Fixture County'),
    );
    expect(moved).toBeDefined();
    expect(nameOf(moved ?? document.body)).not.toContain('Pinned.');
    expect(nameOf(moved ?? document.body).endsWith(` Check your run plan. ${ageOf(read)}`)).toBe(
      true,
    );
  });

  it('every row about a chat is one whole sentence, to its chat', () => {
    draw(fixtures.activityChats);
    const all = rows();
    const rowsGiven = given(fixtures.activityChats);
    const sentences = [
      ['Unread. @test_cruz invited you to Fixture Neighbors.', '/chats/requests'],
      ['Unread. New chat with @test_bell.', '/messages/'],
      ['Unread. @test_diaz replied to you in Fixture County Treasurer.', '/chats/discussion/'],
      ['Fixture County Treasurer was added to your chats.', '/chats/discussion/'],
      ['@test_ames and 5 other people replied to you in Fixture Neighbors.', '/chats/group/'],
      ['4 discussions were added to your chats.', '/chats'],
    ] as const;
    for (const [index, [said, href]] of sentences.entries()) {
      const row = all[index] ?? document.body;
      expect(nameOf(row)).toBe(`${said} ${ageOf(rowsGiven[index])}`);
      expect(row.getAttribute('href'), said).toContain(href);
      expect(row.getAttribute('role')).toBe('link');
    }
    // The handle is in the strong face, inside the sentence it belongs to.
    const inviter = within(all[0] ?? document.body).getByText('@test_cruz');
    expect(inviter.style.fontFamily).not.toBe(inviter.parentElement?.style.fontFamily);
  });

  it('news of a race says what changed and for which election, and no source', () => {
    draw(fixtures.activityRaces);
    const names = rows().map(nameOf);
    expect(names[0]).toMatch(
      /^Unread\. Fixture Candidate Lee filed for Fixture County Treasurer\. Election of /,
    );
    expect(names[1]).toContain(
      'Fixture Candidate Ortiz is no longer running for Fixture County Treasurer.',
    );
    expect(names[3]).toContain('Fixture Candidate Lee was in this race.');
    for (const vm of [
      fixtures.activityRaces,
      fixtures.activityAlerts,
      fixtures.activityOfficeNews,
    ]) {
      draw(vm);
      expect(screen.getByTestId('activity.screen').textContent).not.toMatch(/source|confirm/i);
    }
  });

  it('mark all as read stands beside the newest day, and nothing moves as it goes', () => {
    const onMarkAllRead = vi.fn();
    const firstHeadBox = (): HTMLElement | null =>
      dayHeads()[0]?.closest<HTMLElement>('[data-cell] > div > div') ?? null;
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      for (const vm of [fixtures.activityMixed, fixtures.activityPinned]) {
        onMarkAllRead.mockClear();
        draw(withData(vm, { onMarkAllRead }), viewport);
        const buttons = screen.getAllByTestId('activity.mark-all-read');
        expect(buttons).toHaveLength(1);
        const [button] = buttons;
        const [today, yesterday] = dayHeads();
        if (button === undefined || today === undefined || yesterday === undefined) {
          throw new Error('a button and two days are drawn');
        }
        expect(button.getAttribute('role')).toBe('button');
        expect(nameOf(button) || button.textContent).toBe('Mark all as read');
        expect(before(today, button)).toBe(true);
        expect(before(button, yesterday)).toBe(true);
        fireEvent.click(button);
        expect(onMarkAllRead).toHaveBeenCalledTimes(1);
        const room = firstHeadBox()?.style.minHeight;
        expect(room).toBe(`${String(size.buttonSmall + space.x2)}px`);
        draw(withData(vm, { onMarkAllRead: null }), viewport);
        expect(screen.queryByTestId('activity.mark-all-read')).toBeNull();
        expect(firstHeadBox()?.style.minHeight).toBe(room);
      }
    }
  });

  it('a focus on mark all as read goes to the title when the button goes', async () => {
    cleanup();
    setViewport(EXPANDED[0], EXPANDED[1]);
    const page = (vm: ActivityViewModel): ReactElement => (
      <NowOverrideContext.Provider value={NOW}>
        <ActivityScreenView vm={vm} />
      </NowOverrideContext.Provider>
    );
    const drawn = renderWithProviders(page(fixtures.activityMixed));
    const button = screen.getByTestId('activity.mark-all-read');
    act(() => {
      button.focus();
    });
    expect(document.activeElement).toBe(button);
    drawn.rerender(page(withData(fixtures.activityMixed, { onMarkAllRead: null })));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    });
  });

  it('a single new follower can be followed back', () => {
    const onToggle = vi.fn();
    const onOpen = vi.fn();
    const [first] = given(fixtures.activityFollowBack);
    if (first === undefined) throw new Error('the fixture has a row');
    // The fixture's follower is followed already.
    draw(fixtures.activityFollowBack);
    expect(screen.getByTestId('activity.follow-back').textContent).toBe('Following');

    draw(
      withFirstRow(fixtures.activityFollowBack, {
        onOpen,
        action: { kind: 'follow', following: false, onToggle },
      }),
    );
    const [row] = rows();
    const follow = screen.getByTestId('activity.follow-back');
    expect(follow.getAttribute('role')).toBe('button');
    expect(follow.textContent).toBe('Follow');
    // The button is a target of its own, beside the row's link and not in it.
    expect(row?.contains(follow)).toBe(false);
    expect(nameOf(row ?? document.body)).toBe(`Unread. @test_ames followed you. ${ageOf(first)}`);
    fireEvent.click(follow);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(routerCalls).toEqual([]);
    // The row still opens the follower's page.
    fireEvent.click(row ?? document.body);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(routerCalls).toEqual([{ op: 'push', path: '/u/test_ames' }]);
  });

  it('a suspended notice without a support address reads the banner sentence', () => {
    draw(fixtures.activityAccountNotices);
    const all = rows();
    const rowsGiven = given(fixtures.activityAccountNotices);
    const sentences = [
      'Your account is suspended. You can read, but you cannot write.',
      'Your account has been restored.',
      'We removed your post because it broke the content policy.',
      'We removed part of your profile because it broke the content policy. Check your profile.',
    ];
    expect(all).toHaveLength(sentences.length);
    for (const [index, sentence] of sentences.entries()) {
      const unread = index === 0 ? 'Unread. ' : '';
      expect(nameOf(all[index] ?? document.body)).toBe(
        `${unread}${sentence} ${ageOf(rowsGiven[index])}`,
      );
    }
    // No row names an address, and none leaves a slot open.
    for (const row of all) {
      expect(row.textContent).not.toMatch(/email|\{\{/i);
    }
    expect(screen.queryByTestId('activity.follow-back')).toBeNull();
  });

  it('ages come from relativeAge', () => {
    const drawn = {
      mixed: fixtures.activityMixed,
      social: fixtures.activitySocial,
      notices: fixtures.activityAccountNotices,
    };
    for (const [name, vm] of Object.entries(drawn)) {
      draw(vm);
      const all = rows();
      for (const [index, row] of given(vm).entries()) {
        const age = ageOf(row);
        expect(nameOf(all[index] ?? document.body).endsWith(` ${age}`), name).toBe(true);
        expect(within(all[index] ?? document.body).getAllByText(age).length).toBeGreaterThan(0);
        // An age is never a time of day.
        expect(age).not.toMatch(/\d:\d\d/);
      }
    }
    // The days keep their heads.
    draw(fixtures.activitySocial);
    expect(dayHeads().map((head) => head.textContent)).toEqual(['Today', 'Yesterday']);
  });

  it('reminders say the date', () => {
    draw(fixtures.activityReminders);
    const names = rows().map(nameOf);
    expect(names).toHaveLength(3);
    expect(names[0]).toContain('Filing for Fixture County Treasurer closes ');
    expect(names[0]).toContain(' at 5:00 pm Central.');
    expect(names[1]).toContain('Filing for Fixture School Board Member closes ');
    expect(names[1]).not.toContain(' at ');
    expect(names[2]).toContain('Filing for Fixture School Board Member closed ');
    for (const name of names) {
      expect(name).toMatch(MONTH_DAY);
      expect(name).not.toMatch(/\b\d+ days?\b/);
    }
  });

  it('a row press marks it and follows its link', () => {
    const onOpen = vi.fn();
    const { vm, row } = withFirstRowPress(fixtures.activityMixed, onOpen);
    draw(vm);
    const [first] = rows();
    if (first === undefined) throw new Error('a row is drawn');
    fireEvent.click(first);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(row.href).toBe('/office/fixture-county-treasurer');
    expect(routerCalls).toEqual([{ op: 'push', path: row.href }]);
  });

  it('a pinned notice press marks it and follows its link', () => {
    const onOpen = vi.fn();
    const ready = readyOf(fixtures.activityPinned);
    const [pinned, ...others] = ready.data.pinned;
    if (pinned === undefined) throw new Error('the fixture has a pinned row');
    draw(withData(ready, { pinned: [{ ...pinned, onOpen }, ...others] }));
    const [notice] = screen.getAllByTestId('activity.row-notice');
    fireEvent.click(notice ?? document.body);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(routerCalls).toEqual([{ op: 'push', path: '/office/fixture-county-treasurer/run' }]);
  });

  it('push off offers to turn on', () => {
    const onEnable = vi.fn();
    const onOpenSettings = vi.fn();
    const ready = readyOf(fixtures.activityPushOff);
    draw(withData(ready, { push: { ...ready.data.push, onEnable, onOpenSettings } }));
    const header = listPart('header');
    const notice = within(header).getByRole('status');
    expect(notice.textContent).toContain('Notifications are off on this device.');
    const enable = screen.getByTestId('activity.push-enable');
    expect(notice.contains(enable)).toBe(true);
    expect(enable.textContent).toBe('Turn on notifications');
    expect(screen.queryByTestId('activity.push-settings')).toBeNull();
    fireEvent.click(enable);
    expect(onEnable).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).not.toHaveBeenCalled();
    // The rows stand under it.
    expect(rows()).toHaveLength(6);

    // A permission never asked for reads the same.
    draw(withData(ready, { push: { ...ready.data.push, permission: 'undetermined' } }));
    expect(screen.getByTestId('activity.push-enable')).toBeDefined();
  });

  it('blocked offers the system settings', () => {
    const onEnable = vi.fn();
    const onOpenSettings = vi.fn();
    const ready = readyOf(fixtures.activityPushBlocked);
    draw(withData(ready, { push: { ...ready.data.push, onEnable, onOpenSettings } }));
    const notice = within(listPart('header')).getByRole('status');
    expect(notice.textContent).toContain(
      'Notifications are off for this app. Turn them on in Settings.',
    );
    const open = screen.getByTestId('activity.push-settings');
    expect(open.textContent).toBe('Open settings');
    expect(screen.queryByTestId('activity.push-enable')).toBeNull();
    fireEvent.click(open);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onEnable).not.toHaveBeenCalled();
  });

  it('no notice when granted', () => {
    draw(fixtures.activityMixed);
    expect(screen.queryByTestId('activity.push-enable')).toBeNull();
    expect(screen.queryByTestId('activity.push-settings')).toBeNull();
    expect(within(listPart('header')).queryByRole('status')).toBeNull();

    // Nor where the device has no notifications, or allows them in part.
    const ready = readyOf(fixtures.activityPushOff);
    for (const push of [
      { ...ready.data.push, supported: false },
      { ...ready.data.push, supported: false, permission: 'unsupported' as const },
      { ...ready.data.push, permission: 'limited' as const },
    ]) {
      draw(withData(ready, { push }));
      expect(screen.queryByTestId('activity.push-enable')).toBeNull();
      expect(screen.queryByTestId('activity.push-settings')).toBeNull();
    }
  });

  it('empty', () => {
    draw(fixtures.activityEmpty);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Nothing yet.');
    expect(
      screen.getByText(
        'Follow an office or a candidate to see here who files, who is no longer running and when results are in. New chats, invitations and replies to you come here too.',
      ),
    ).toBeDefined();
    const explore = screen.getByTestId('activity.empty-explore');
    expect(explore.getAttribute('role')).toBe('link');
    expect(explore.getAttribute('href')).toBe('/explore');
    expect(explore.textContent).toBe('Explore offices');
    expect(rows()).toHaveLength(0);
    expect(screen.queryByRole('status')).toBeNull();

    // The notice still stands above it when this device gets no notifications.
    const ready = readyOf(fixtures.activityEmpty);
    draw(withData(ready, { push: { ...ready.data.push, permission: 'denied' } }));
    const enable = screen.getByTestId('activity.push-enable');
    expect(before(enable, screen.getByText('Nothing yet.'))).toBe(true);
  });

  it('loading', () => {
    draw(fixtures.activityLoading);
    const bars = screen.getAllByRole('progressbar');
    // The head's bar and five rows.
    expect(bars).toHaveLength(6);
    for (const bar of bars) {
      expect(bar.getAttribute('aria-label')).toBe(t('common:ui.loading'));
      expect(bar.getAttribute('aria-busy')).toBe('true');
    }
    expect(screen.queryByTestId('activity.list')).toBeNull();
    expect(rows()).toHaveLength(0);
  });

  it('paging', () => {
    draw(fixtures.activityLoadingMore);
    const all = rows();
    const waiting = within(listPart('footer')).getAllByRole('progressbar');
    expect(waiting).toHaveLength(2);
    expect(before(all.at(-1) ?? document.body, waiting[0] ?? document.body)).toBe(true);

    const onRetryMore = vi.fn();
    const failed = readyOf(fixtures.activityMoreFailed);
    draw(withData(failed, { list: { ...failed.data.list, onRetryMore } }));
    const footer = listPart('footer');
    expect(within(footer).getByRole('alert').textContent).toContain(t('errors:generic'));
    const retry = screen.getByTestId('activity.list-retry-more');
    expect(retry.textContent).toBe('Try again');
    fireEvent.click(retry);
    expect(onRetryMore).toHaveBeenCalledTimes(1);
    expect(rows()).toHaveLength(6);

    // A list that has ended draws neither.
    draw(fixtures.activityMixed);
    expect(within(listPart('footer')).queryByRole('progressbar')).toBeNull();
    expect(screen.queryByTestId('activity.list-retry-more')).toBeNull();
  });

  it('generic states', () => {
    const onRetry = vi.fn();
    draw({ ...fixtures.activityError, onRetry });
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe("This didn't load.");
    expect(screen.getByText(t('errors:unavailable'))).toBeDefined();
    const retry = screen.getByTestId('activity.retry');
    expect(retry.textContent).toBe('Try again');
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('activity.list')).toBeNull();

    const onRetryOffline = vi.fn();
    draw({ ...fixtures.activityOffline, onRetry: onRetryOffline });
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('No connection.');
    expect(screen.getByText('This screen needs a connection the first time.')).toBeDefined();
    fireEvent.click(screen.getByTestId('activity.retry'));
    expect(onRetryOffline).toHaveBeenCalledTimes(1);

    // Shown from the cache with no connection: the line under the app bar, above the rows.
    draw(fixtures.activityStale);
    const line = screen.getByText(t('common:ui.offline'));
    expect(line.closest('[role="status"]')).not.toBeNull();
    expect(before(screen.getByRole('heading', { level: 1 }), line)).toBe(true);
    expect(before(line, rows()[0] ?? document.body)).toBe(true);
    expect(rows()).toHaveLength(6);
    // And none while the list is current.
    draw(fixtures.activityMixed);
    expect(screen.queryByText(t('common:ui.offline'))).toBeNull();
  });

  it('long text wraps', () => {
    for (const textScale of [1, 1.3]) {
      draw(fixtures.activityLongText, COMPACT, { textScale });
      const all = rows();
      const { pinned, days } = fixtures.activityLongText.data;
      const listed = days.flatMap((day) => day.rows);
      const given = [...pinned, ...listed].map((row) => row.notification);
      expect(all).toHaveLength(given.length);
      // At the default size each row's sentence under a day is cut at three lines; with larger text
      // it is drawn whole (06a section 9 rule 6). The three other limits are the app bar's title and
      // the labels of the claim prompt's button and of "Mark all as read".
      const limits = texts.props
        .map((props) => props['numberOfLines'])
        .filter((lines) => lines !== undefined);
      expect(limits).toEqual(textScale === 1 ? [1, 2, 2, ...listed.map(() => 3)] : [1, 2, 2]);
      for (const sentence of texts.props.filter((props) => props['numberOfLines'] === 3)) {
        expect(sentence['style']).not.toHaveProperty('height');
        expect(sentence['style']).not.toHaveProperty('maxHeight');
      }
      for (const [index, row] of all.entries()) {
        // The whole sentence is in the name, whatever the lines show.
        const n = given[index];
        if (n === undefined) throw new Error('a row with no notification');
        const said = [
          ...('office' in n ? [n.office.title] : []),
          ...(n.type === 'claim_decision' ? [n.person.name] : []),
          ...(n.type === 'room_reply' ? [n.room.name ?? ''] : []),
          ...(n.actors[0] === undefined ? [] : [`@${n.actors[0].handle}`]),
        ];
        for (const words of said) expect(nameOf(row)).toContain(words);
        // Nothing that holds text has a height of its own to clip it.
        for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
          if (part.textContent === '' || part.closest('[aria-hidden="true"]') !== null) continue;
          expect(part.style.height).toBe('');
          expect(part.style.maxHeight).toBe('');
        }
      }
    }
  });

  it('has its title once at every width, over its rows', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      draw(fixtures.activityMixed, viewport);
      const headings = screen.getAllByRole('heading', { level: 1 });
      expect(
        headings.map((heading) => heading.textContent),
        String(viewport[0]),
      ).toEqual([t('activity:title')]);
      // A tab's root has no way back, at any width.
      expect(screen.queryByTestId('shell.app-bar-back'), String(viewport[0])).toBeNull();
      // From medium up it stands at the head of the list and scrolls away with it.
      expect(
        screen.getByTestId('activity.list').contains(headings[0] ?? null),
        String(viewport[0]),
      ).toBe(viewport !== COMPACT);
    }
    for (const vm of [fixtures.activityLoading, fixtures.activityEmpty, fixtures.activityError]) {
      draw(vm, EXPANDED);
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(t('activity:title'));
    }
  });

  it('one column at every width', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(fixtures.activityPinned, viewport);
      // The same page: the title, the list, the notices and the days.
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Activity');
      expect(screen.getByTestId('activity.list')).toBeDefined();
      expect(rows()).toHaveLength(9);
      expect(dayHeads().map((head) => head.textContent)).toEqual(['Today', 'Yesterday']);
    }
  });
});

describe('the nudge under the empty state', () => {
  const NUDGE = 'nudge.activity_empty';

  /** Every nudge on the page and every part of one, by the ids they carry. */
  function nudges(): Element[] {
    return [...document.querySelectorAll('[data-testid^="nudge."]')];
  }

  beforeEach(() => {
    resetNudgeVisitForTests();
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedIn');
    // The announcement bar was closed: nothing holds an inline nudge back.
    storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
    setRoute('/activity');
  });

  afterEach(() => {
    cleanup();
    resetNudgeVisitForTests();
    setViewerPresence('unknown');
  });

  it('empty: the nudge sits under the empty state', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      resetNudgeVisitForTests();
      draw(fixtures.activityEmpty, viewport);
      const where = String(viewport[0]);
      const nudge = screen.getByTestId(NUDGE);
      expect(screen.getAllByTestId(NUDGE), where).toHaveLength(1);
      // Under the whole empty state: its title, its sentence and its one action.
      expect(before(screen.getByText('Nothing yet.'), nudge), where).toBe(true);
      expect(before(screen.getByTestId('activity.empty-explore'), nudge), where).toBe(true);
      expect(screen.getByTestId('activity.list').contains(nudge), where).toBe(true);
      // One sentence and two buttons, each named.
      expect(within(nudge).getByText('Turn on alerts in the app.'), where).toBeTruthy();
      expect(within(nudge).getByRole('button', { name: 'Get the app' }), where).toBeTruthy();
      expect(
        within(nudge).getByRole('button', { name: 'Close' }).getAttribute('data-testid'),
        where,
      ).toBe('nudge.dismiss');
    }
  });

  it('the empty state keeps its place with or without the nudge', () => {
    draw(fixtures.activityEmpty);
    const title = screen.getByText('Nothing yet.');
    // The empty state is the first of the stack's two parts, and the nudge the second.
    const stack = screen.getByTestId(NUDGE).parentElement?.parentElement;
    expect(stack?.children).toHaveLength(2);
    expect(stack?.children[0]?.contains(title)).toBe(true);
    // The stack spaces what it draws and is laid out from its top, so its first part never moves.
    expect(stack?.style.rowGap).toBe(`${String(space.x6)}px`);
    expect(stack?.style.justifyContent).toBe('');
    // Closed, the nudge leaves nothing in the stack: the empty state alone, the same element.
    fireEvent.click(screen.getByTestId('nudge.dismiss'));
    expect(nudges()).toEqual([]);
    expect(stack?.children).toHaveLength(1);
    expect(stack?.children[0]?.contains(title)).toBe(true);
    expect(stack?.isConnected).toBe(true);
  });

  it('not empty: no slot', () => {
    draw(fixtures.activityMixed);
    expect(nudges()).toEqual([]);
    expect(rows().length).toBeGreaterThan(0);
  });

  it('pinned only is not empty', () => {
    const pinned = readyOf(fixtures.activityPinned);
    expect(pinned.data.pinned.length).toBeGreaterThan(0);
    draw(withData(pinned, { days: [] }));
    expect(nudges()).toEqual([]);
    expect(rows()).toHaveLength(pinned.data.pinned.length);
    expect(screen.queryByText('Nothing yet.')).toBeNull();
  });

  it('loading, error and offline draw no slot', () => {
    for (const vm of [fixtures.activityLoading, fixtures.activityError, fixtures.activityOffline]) {
      draw(vm);
      expect(nudges(), vm.status).toEqual([]);
    }
  });

  it('the bar holds it', () => {
    storageFake.reset();
    draw(fixtures.activityEmpty);
    expect(nudges()).toEqual([]);
    expect(screen.getByText('Nothing yet.')).toBeTruthy();
  });
});
