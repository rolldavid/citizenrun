import { createI18n } from '@citizenrun/shared';
import type { FilingTrack, TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { requestNudge } from '@/features/nudges';
import * as fixtures from '@/features/run/view-models/run-plan.fixtures';
import type {
  RunCalendarTexts,
  RunPlanFill,
  RunPlanReady,
  RunPlanViewModel,
} from '@/features/run/view-models/run-plan.types';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { setViewerPresence } from '@/lib/viewer';
import { resetNudgeVisitForTests } from '@/test/nudges';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import {
  resetRouterMock,
  routerCalls,
  setCanGoBack,
  setRoute,
  setScreenFocused,
} from '@/test/router-mock';
import { setScreenFocused as setTestScreenFocused } from '@/test/router';
import { ToastHost } from '@/ui/components/toast';
import type * as ToastModule from '@/ui/components/toast';
import { motion } from '@/ui/motion';
import { deadlineDate } from '@/ui/present/present-deadline-block';
import { size, space } from '@/ui/tokens';

import { RunPlanScreenView } from './run-plan-screen';
import { loadRunPlanReady } from '../components/run-plan-ready-loader';

// The close control and the back button navigate through the router.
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

// What the screen asks the toast to say.
const toasts = vi.hoisted(() => ({
  shown: [] as { kind: string; text: string; testID?: string }[],
}));

vi.mock('@/ui/components/toast', async (importOriginal) => {
  const actual = await importOriginal<typeof ToastModule>();
  return {
    ...actual,
    showToast: (input: Parameters<typeof actual.showToast>[0]): void => {
      toasts.shown.push(input);
      actual.showToast(input);
    },
  };
});

type PlanData = Extract<RunPlanReady, { kind: 'plan' }>;

const FIXTURES: Readonly<Record<string, RunPlanViewModel>> = fixtures;
// The fixtures' dates are counted from the day this file loads.
const NOW = new Date();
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
const OFFICE = '/office/fixture-county-treasurer';
const CAUTION = 'Confirm with your election office.';
const DECLARATION_FORM = '01890000-0000-7000-8000-000000000611';
const LINK_ONLY_FORM = '01890000-0000-7000-8000-000000000613';
/** A value no fixture holds, to follow where typed text goes. */
const MARKER = 'Typed Marker 7421';
// The typed t accepts catalog keys of one namespace; the sentences read here are in several.
const english = createI18n().getFixedT('en') as unknown as TFunction;

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: RunPlanViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  return renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <RunPlanScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  ).baseElement;
}

function planOf(vm: RunPlanViewModel): PlanData {
  if (vm.status !== 'ready' || vm.data.kind !== 'plan') {
    throw new Error('the fixture is not a plan');
  }
  return vm.data;
}

/** A plan fixture with parts of its data replaced. */
function planWith(vm: RunPlanViewModel, over: Partial<PlanData>): RunPlanViewModel {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return { ...vm, data: { ...planOf(vm), ...over } };
}

/** A fixture with a form sheet, its fill replaced in part. */
function fillWith(vm: RunPlanViewModel, over: Partial<RunPlanFill>): RunPlanViewModel {
  const { fill } = planOf(vm);
  if (fill === null) {
    throw new Error('the fixture has no form sheet');
  }
  return planWith(vm, { fill: { ...fill, ...over } });
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

function isDisabled(element: Element): boolean {
  return element.getAttribute('aria-disabled') === 'true' || element.hasAttribute('disabled');
}

/** True when `first` stands before `second` in the document. */
function precedes(first: Element, second: Element): boolean {
  return (
    (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) ===
    Node.DOCUMENT_POSITION_FOLLOWING
  );
}

const CONTROLS = [
  'button',
  'link',
  'textbox',
  'checkbox',
  'radio',
  'switch',
  'spinbutton',
] as const;

/** Every control on the page, by its role. */
function controls(): HTMLElement[] {
  return CONTROLS.flatMap((role) => screen.queryAllByRole(role, { hidden: true }));
}

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadRunPlanReady();
}, 60_000);

beforeEach(() => {
  markNavigationReady();
  toasts.shown = [];
  setViewport(...COMPACT);
});

afterEach(() => {
  cleanup();
  resetRouterMock();
  resetNavigationState();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('RunPlanScreenView', () => {
  it('keeps no room for the status bar inside the sheet, which starts below it', () => {
    setViewport(...COMPACT);
    renderWithProviders(
      <SafeAreaInsetsContext.Provider value={{ top: 59, right: 0, bottom: 34, left: 0 }}>
        <RunPlanScreenView vm={fixtures.runPlanLoading} />
      </SafeAreaInsetsContext.Provider>,
    );
    const above: string[] = [];
    for (
      let at = screen.getByTestId('run.close').parentElement;
      at !== null;
      at = at.parentElement
    ) {
      above.push(getComputedStyle(at).paddingTop);
    }
    expect(above).not.toContain('59px');
  });

  it('draws its toast itself while it is the sheet in front, and leaves it to the app otherwise', () => {
    const toastIsInTheRoute = (): boolean => {
      const drawn = screen.getAllByTestId('run.calendar-added');
      expect(drawn).toHaveLength(1);
      return screen.getByTestId('route').contains(drawn[0] ?? null);
    };
    const app = (vm: RunPlanViewModel): JSX.Element => (
      <ToastHost>
        <NowOverrideContext.Provider value={NOW}>
          <div data-testid="route">
            <RunPlanScreenView vm={vm} />
          </div>
        </NowOverrideContext.Provider>
      </ToastHost>
    );
    const open = (): void => {
      cleanup();
      const view = renderWithProviders(app(fixtures.runPlanOpen));
      view.rerender(app(fixtures.runPlanCalendarAdded));
    };
    open();
    expect(toastIsInTheRoute()).toBe(true);
    act(() => {
      setScreenFocused(false);
    });
    expect(toastIsInTheRoute()).toBe(false);
    act(() => {
      setScreenFocused(true);
    });
    expect(toastIsInTheRoute()).toBe(true);

    setViewport(820, 1180);
    open();
    expect(toastIsInTheRoute()).toBe(false);
  });

  it('in the sheet the web draws, the toast stands clear of the edge of the window', () => {
    linksFake.setRouteSheet('transparentModal');
    const app = (vm: RunPlanViewModel): JSX.Element => (
      <ToastHost>
        <NowOverrideContext.Provider value={NOW}>
          <RunPlanScreenView vm={vm} />
        </NowOverrideContext.Provider>
      </ToastHost>
    );
    const view = renderWithProviders(app(fixtures.runPlanOpen));
    view.rerender(app(fixtures.runPlanCalendarAdded));
    const toast = screen.getByTestId('run.calendar-added');
    expect(screen.getByRole('dialog', { name: 'Your run plan' }).contains(toast)).toBe(true);
    expect(toast.parentElement?.style.bottom).toBe(`${String(space.x4)}px`);
  });

  it('renders every fixture with named controls', { timeout: 60_000 }, () => {
    expect(Object.keys(FIXTURES).length).toBeGreaterThan(25);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      draw(vm);
      expect(screen.getByTestId('run.sheet'), name).toBeTruthy();
      expectNamedControls(name);
      // The bar names the plan: the page's one level 1 heading.
      expect(screen.getByRole('heading', { level: 1, name: 'Your run plan' }), name).toBeTruthy();
      for (const control of controls()) {
        expect(nameOf(control), name).not.toBe('');
        expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).not.toBe(
          '',
        );
      }
    }
  });

  it('renders every state on a wide screen and in the dark', { timeout: 30_000 }, () => {
    setViewport(...EXPANDED);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      draw(vm, { theme: 'dark', textScale: 1.3 });
      expect(screen.getByTestId('run.sheet'), name).toBeTruthy();
      for (const control of controls()) {
        expect(nameOf(control), name).not.toBe('');
      }
    }
  });

  it('compact is a sheet with a close control', () => {
    draw(fixtures.runPlanOpen);
    const close = screen.getByTestId('run.close');
    expect(nameOf(close)).toBe('Close');
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    fireEvent.click(close);
    expect(routerCalls.at(-1)).toEqual({ op: 'dismissTo', path: OFFICE });
  });

  describe('the web, where the plan draws its own sheet', () => {
    const SHEET = 'run.route-sheet';
    const settle = (ms: number = motion.duration.sheet): void => {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    };
    const pressEscape = (): void => {
      fireEvent.keyDown(document, { key: 'Escape' });
      fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    };
    beforeEach(() => {
      vi.useFakeTimers();
      linksFake.setRouteSheet('transparentModal');
      setViewport(...COMPACT);
      setCanGoBack(true);
    });

    afterEach(() => {
      linksFake.reset();
      setTestScreenFocused(true);
    });

    it('holds every state in one named sheet, the loading one from the start', () => {
      for (const [name, vm] of Object.entries(FIXTURES)) {
        draw(vm);
        const sheet = screen.getByTestId(SHEET);
        expect(sheet.getAttribute('role'), name).toBe('dialog');
        expect(sheet.getAttribute('aria-label'), name).toBe('Your run plan');
        expect(sheet.contains(screen.getByTestId('run.sheet')), name).toBe(true);
      }
    });

    it('goes down first and then back to the page it was opened from, once', () => {
      const ways = {
        close: () => fireEvent.click(screen.getByTestId('run.close')),
        grabber: () => fireEvent.click(screen.getByTestId(`${SHEET}-grabber`)),
        scrim: () => fireEvent.click(screen.getByTestId(`${SHEET}-scrim`)),
        escape: pressEscape,
      };
      for (const [name, way] of Object.entries(ways)) {
        routerCalls.length = 0;
        draw(fixtures.runPlanOpen);
        settle();
        way();
        way();
        settle(motion.duration.sheet - 1);
        expect(routerCalls, name).toEqual([]);
        settle(1);
        expect(routerCalls, name).toEqual([{ op: 'back', path: null }]);
        settle(5000);
        expect(routerCalls, name).toHaveLength(1);
      }
    });

    it('closes onto the office where nothing stands under it', () => {
      setCanGoBack(false);
      draw(fixtures.runPlanOpen);
      fireEvent.click(screen.getByTestId('run.close'));
      settle();
      expect(routerCalls).toEqual([{ op: 'replace', path: OFFICE }]);
    });

    it('a plan that leaves while it goes down asks for nothing more', () => {
      draw(fixtures.runPlanOpen);
      fireEvent.click(screen.getByTestId('run.close'));
      cleanup();
      settle(5000);
      expect(routerCalls).toEqual([]);
    });

    it('Escape closes the sheet inside first, and leaves the plan', () => {
      draw(fixtures.runPlanOpen);
      settle();
      fireEvent.click(screen.getByTestId('run.step-file-paperwork'));
      expect(screen.getByTestId('run.step-sheet')).toBeTruthy();
      pressEscape();
      settle(motion.duration.sheet + motion.duration.fade);
      expect(screen.queryByTestId('run.step-sheet')).toBeNull();
      expect(screen.getByTestId('run.sheet')).toBeTruthy();
      expect(routerCalls).toEqual([]);
    });

    it('is out of sight under another page and keeps its place', () => {
      draw(fixtures.runPlanOpen);
      settle();
      const plan = screen.getByTestId('run.sheet');
      const seen = (): boolean => {
        for (let at: HTMLElement | null = plan; at !== null; at = at.parentElement) {
          if (getComputedStyle(at).display === 'none') return false;
        }
        return true;
      };
      expect(seen()).toBe(true);
      act(() => {
        setScreenFocused(false);
        setTestScreenFocused(false);
      });
      expect(seen()).toBe(false);
      pressEscape();
      settle(5000);
      expect(routerCalls).toEqual([]);
      act(() => {
        setScreenFocused(true);
        setTestScreenFocused(true);
      });
      expect(seen()).toBe(true);
      expect(screen.getByTestId('run.sheet')).toBe(plan);
    });

    it('a filing question that is open from the start stands over the sheet', () => {
      const onAnswer = vi.fn();
      draw(planWith(fixtures.runPlanClaimApproved, { filedSurvey: { open: true, onAnswer } }));
      settle();
      pressEscape();
      expect(onAnswer.mock.calls).toEqual([[null]]);
      settle(5000);
      expect(routerCalls).toEqual([]);
    });

    it('wider windows and phones draw no sheet of their own', () => {
      setViewport(...MEDIUM);
      draw(fixtures.runPlanOpen);
      expect(screen.queryByTestId(SHEET)).toBeNull();
      linksFake.setRouteSheet('formSheet');
      setViewport(...COMPACT);
      draw(fixtures.runPlanOpen);
      expect(screen.queryByTestId(SHEET)).toBeNull();
    });
  });

  it('wider screens have back', () => {
    setViewport(...MEDIUM);
    draw(fixtures.runPlanOpen);
    expect(screen.queryByTestId('run.close')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(routerCalls.at(-1)).toEqual({ op: 'dismissTo', path: OFFICE });
  });

  it('the calendar beside the checklist', () => {
    setViewport(...EXPANDED);
    draw(fixtures.runPlanOpen);
    const column = screen.getByTestId('run.sheet-scroll');
    expect(screen.getAllByTestId('run.calendar')).toHaveLength(1);
    // The right column stands beside the scroll area, so the calendar stays while the plan scrolls.
    expect(column.contains(screen.getByTestId('run.calendar'))).toBe(false);
    expect(screen.getAllByRole('heading', { level: 2, name: 'Calendar' })).toHaveLength(1);
    // The steps are in the column it stands beside.
    expect(column.contains(screen.getByTestId('run.step-file-paperwork'))).toBe(true);

    setViewport(...COMPACT);
    draw(fixtures.runPlanOpen);
    const calendar = screen.getByTestId('run.calendar');
    expect(screen.getByTestId('run.sheet-scroll').contains(calendar)).toBe(true);
    expect(precedes(screen.getByTestId(`run.form-${DECLARATION_FORM}`), calendar)).toBe(true);
    expect(precedes(calendar, screen.getByTestId('run.petition'))).toBe(true);
  });

  it('puts the calendar beside the checklist at expanded', () => {
    const { calendar } = planOf(fixtures.runPlanOpen);
    const control = calendar.oneTap ? 'run.calendar-add' : 'run.calendar-download';
    // Beside the plan the calendar is the right column, which follows the whole plan.
    setViewport(...EXPANDED);
    draw(fixtures.runPlanOpen);
    expect(screen.getAllByTestId(control)).toHaveLength(1);
    expect(precedes(screen.getByTestId('run.withdraw'), screen.getByTestId(control))).toBe(true);
    // In one column it stands in its own place, before the plan's end.
    setViewport(...MEDIUM);
    draw(fixtures.runPlanOpen);
    expect(screen.getAllByTestId(control)).toHaveLength(1);
    expect(precedes(screen.getByTestId(control), screen.getByTestId('run.withdraw'))).toBe(true);
  });

  it('is a page with back and no grabber at medium', () => {
    setViewport(...MEDIUM);
    draw(fixtures.runPlanOpen);
    expect(screen.queryByLabelText(english('common:ui.sheet.close'))).toBeNull();
    expect(screen.getByLabelText(english('common:ui.nav.back'))).toBeTruthy();
  });

  it('opens the form sheet as a dialog at medium', () => {
    setViewport(...MEDIUM);
    draw(fixtures.runPlanFill);
    const holders = screen
      .getAllByRole('dialog')
      .filter((dialog) => dialog.contains(screen.getByTestId('run.fill-submit')));
    expect(holders.length).toBeGreaterThan(0);
  });

  it("the plan's blocks in order", () => {
    draw(fixtures.runPlanOpen);
    const column = screen.getByTestId('run.sheet-scroll');
    const heads = within(column)
      .getAllByRole('heading', { level: 2 })
      .map((head) => head.textContent);
    expect(heads).toEqual([
      'Check you can run',
      'Steps',
      'Paperwork',
      'Calendar',
      'Petition',
      'Votes to win',
      'Cost to run',
      'Training',
      'Going public',
    ]);
    // The caution closes the page.
    const cautions = within(column).getAllByText(CAUTION);
    const last = cautions.at(-1);
    expect(last).toBeDefined();
    for (const control of within(column).queryAllByRole('button')) {
      expect(last !== undefined && precedes(control, last), nameOf(control)).toBe(true);
    }
    expect(column.textContent.trim().endsWith(CAUTION)).toBe(true);
    // The office names the plan and leads back to its page.
    const office = screen.getByTestId('run.office-link');
    expect(nameOf(office)).toBe('Fixture County Treasurer. Wren County');
    expect(office.getAttribute('href')).toBe(OFFICE);
    expect(within(office).getByText('Wren County')).toBeTruthy();
  });

  it('the next step is the first thing on the plan, with its date, and opens it', () => {
    draw(fixtures.runPlanOpen);
    const next = screen.getByTestId('run.next-step');
    const { petitionDue } = planOf(fixtures.runPlanOpen).plan.track ?? {};
    if (petitionDue == null) throw new Error('the fixture has no petition day');
    const day = deadlineDate(petitionDue, 'America/New_York', { locale: 'en', now: NOW });
    expect(nameOf(next)).toBe(`Next step. Collect petition signatures. due ${day}`);
    const [first] = within(screen.getByTestId('run.sheet-scroll')).getAllByRole('button');
    expect(first).toBe(next);
    expect(precedes(next, screen.getByTestId('run.deadline-live'))).toBe(true);
    fireEvent.click(next);
    expect(screen.getByTestId('run.step-sheet')).toBeTruthy();
    // In the last days the deadline's own card counts them, and the step under it says its date.
    draw(fixtures.runPlanSoon);
    expect(screen.getByTestId('run.deadline-live').textContent).toContain('5 days to file');
    expect(screen.getByTestId('run.next-step').textContent).not.toContain('days to file');
  });

  it('the ballot line', () => {
    const onChooseBallotLine = vi.fn();
    draw(planWith(fixtures.runPlanPartisan, { onChooseBallotLine }));
    for (const value of ['party-democratic', 'party-republican', 'independent', 'write-in']) {
      expect(screen.getByTestId(`run.ballot-line-${value}`).getAttribute('role')).toBe('radio');
    }
    expect(nameOf(screen.getByTestId('run.ballot-line-party-democratic'))).toContain(
      'Democratic primary',
    );
    fireEvent.click(screen.getByTestId('run.ballot-line-independent'));
    expect(onChooseBallotLine).toHaveBeenCalledTimes(1);
    expect(onChooseBallotLine).toHaveBeenCalledWith('independent');
    const group = screen.getByTestId('run.ballot-line');
    const note = screen.getByText('Only you can see this choice.');
    expect(precedes(group, note)).toBe(true);
    expect(screen.getByRole('heading', { level: 2, name: 'Ballot line' })).toBeTruthy();

    // An office with one line asks nothing.
    draw(fixtures.runPlanOpen);
    expect(screen.queryByTestId('run.ballot-line')).toBeNull();
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('keeps write-in confirmation consistent across the next action, checklist and sheet', () => {
    const { plan } = planOf(fixtures.runPlanOpen);
    if (!plan.election || !plan.track) throw Error('Missing filing route fixture');
    draw(
      planWith(fixtures.runPlanOpen, {
        plan: {
          ...plan,
          ballotLine: 'write_in',
          ballotLineOptions: [{ line: 'write_in', electionId: plan.election.id, available: true }],
          track: { ...plan.track, track: 'write_in' },
          steps: plan.steps.map((item) => ({ ...item, done: item.id !== 'confirm_on_ballot' })),
        },
      }),
    );
    const confirmation = screen.getByTestId('run.step-confirm-on-ballot');
    const title = english('run:steps.writeInStatus.title');
    expect(nameOf(confirmation)).toContain(title);
    expect(screen.getByTestId('run.next-step').textContent).toContain(title);
    expect(screen.queryByText(english('run:steps.confirmOnBallot.title'))).toBeNull();
    fireEvent.click(confirmation);
    expect(screen.getByTestId('run.step-sheet').textContent).toContain(title);
    expect(screen.getByTestId('run.step-sheet').textContent).toContain(
      english('run:steps.writeInStatus.body'),
    );
  });

  it('a line with no election says so', () => {
    draw(fixtures.runPlanLineUnavailable);
    expect(
      within(screen.getByTestId('run.ballot-line')).getAllByText(english('run:line.unavailable'))
        .length,
    ).toBeGreaterThan(0);
  });

  it('filters the checklist locally without changing progress or the active step', () => {
    const onToggleStep = vi.fn();
    draw(planWith(fixtures.runPlanSoon, { onToggleStep }));
    const toggle = screen.getByTestId('run.filter-steps');
    const active = screen.getByTestId('run.step-collect-signatures');
    const label = nameOf(active);
    fireEvent.click(toggle);
    expect(screen.queryByTestId('run.step-check-eligibility')).toBeNull();
    expect(nameOf(screen.getByTestId('run.step-collect-signatures'))).toBe(label);
    expect(screen.getByTestId('run.steps-progress').textContent).toBe('1 of 6 done');
    fireEvent.click(toggle);
    expect(screen.getByTestId('run.step-check-eligibility')).toBeTruthy();
    fireEvent.click(screen.getByTestId('run.next-step'));
    expect(screen.getByTestId('run.step-amount').textContent).toContain('61 of 85');
    expect(onToggleStep).not.toHaveBeenCalled();
    const { plan } = planOf(fixtures.runPlanOpen);
    for (const done of [true, false]) {
      draw(
        planWith(fixtures.runPlanOpen, {
          plan: { ...plan, steps: plan.steps.map((item) => ({ ...item, done })) },
        }),
      );
      expect(screen.queryByTestId('run.filter-steps')).toBeNull();
      expect(screen.getByTestId('run.step-check-eligibility')).toBeTruthy();
    }
  });

  it('names the election office once, under the deadline whose caution means it', () => {
    const onOpenContact = vi.fn<PlanData['onOpenContact']>(() => Promise.resolve('opened'));
    for (const [width, height] of [[360, 740], [430, 932], MEDIUM, EXPANDED] as const) {
      setViewport(width, height);
      draw(planWith(fixtures.runPlanElectionOffice, { onOpenContact }));
      const row = screen.getByTestId('run.election-office');
      expect(row.textContent).toContain('Town clerk Fixture Wren town (336) 555-2368');
      expect(precedes(screen.getAllByText(CAUTION)[0] as HTMLElement, row)).toBe(true);
      // It stands on the deadline's own card.
      expect(screen.getByTestId('run.deadline-live').contains(row)).toBe(true);
    }
    fireEvent.click(screen.getByTestId('run.election-office-call'));
    expect(onOpenContact).toHaveBeenCalledOnce();
    expect(nameOf(screen.getByTestId('run.election-office-open'))).toBe(
      'Open Town clerk, contact page, wrentown.example, opens in your browser',
    );
  });

  it('a plan stored before the election office was sent is drawn as it was', () => {
    const { electionOffice, ...stored } = planOf(fixtures.runPlanElectionOffice).plan;
    expect(electionOffice).not.toBeNull();
    draw(planWith(fixtures.runPlanElectionOffice, { plan: stored as PlanData['plan'] }));
    expect(screen.queryByTestId('run.election-office')).toBeNull();
    expect(screen.getAllByText(CAUTION).length).toBeGreaterThan(0);
  });

  it('shows competing dates in the affected step without presenting a single due date', () => {
    draw(fixtures.runPlanConflict);
    expect(nameOf(screen.getByTestId('run.step-file-paperwork'))).toContain(
      'Sources disagree on the date',
    );
    expect(nameOf(screen.getByTestId('run.step-collect-signatures'))).not.toContain(
      'Sources disagree',
    );
    fireEvent.click(screen.getByTestId('run.step-file-paperwork'));
    expect(screen.getByTestId('run.step-conflict').textContent).toContain(
      'Two sources give different dates',
    );
    expect(screen.getByTestId('run.step-conflict').textContent).not.toContain(
      'earlier date is shown',
    );
    expect(screen.queryByTestId('run.step-due')).toBeNull();
    expect(screen.getByTestId('run.step-source')).toBeTruthy();
    expect(screen.getByTestId('run.step-sheet').textContent).toContain(CAUTION);
  });

  it('steps and their sheets', () => {
    const onToggleStep = vi.fn();
    const onOpenSource = vi.fn();
    draw(planWith(fixtures.runPlanSoon, { onToggleStep, onOpenSource }));
    const dated = planOf(fixtures.runPlanSoon).plan.steps.filter((step) => step.deadline !== null);
    const deadlines = screen.getAllByTestId('run.step-deadline');
    expect(deadlines).toHaveLength(dated.length);
    for (const deadline of deadlines) {
      // The count never stands without its date.
      expect(deadline.textContent).toContain('5 days to file');
      expect(deadline.textContent).toContain('due ');
    }
    expect(screen.getByTestId('run.steps-progress').textContent).toBe('1 of 6 done');

    expect(screen.queryByTestId('run.step-sheet')).toBeNull();
    fireEvent.click(screen.getByTestId('run.step-file-paperwork'));
    const sheet = screen.getByTestId('run.step-sheet');
    expect(within(sheet).getByRole('heading', { name: 'File your paperwork' })).toBeTruthy();
    expect(within(sheet).getByText(english('run:steps.filePaperwork.body'))).toBeTruthy();
    const due = within(sheet).getByTestId('run.step-due');
    expect(due.textContent).toContain('5 days to file');
    expect(due.textContent).toContain('due ');
    const source = within(sheet).getByTestId('run.step-source');
    expect(nameOf(source)).toContain('example.test');
    expect(nameOf(source)).toMatch(/High confidence|Medium confidence|Low confidence/u);
    expect(sheet.textContent.trim().endsWith(CAUTION)).toBe(true);
    // The link opens outside the app; no sources sheet is laid over this sheet.
    fireEvent.click(source);
    expect(onOpenSource).toHaveBeenCalledWith('https://example.test/elections');
    expect(screen.queryByTestId('run.sources-sheet')).toBeNull();

    fireEvent.click(screen.getByTestId('run.step-file-paperwork-toggle'));
    expect(onToggleStep).toHaveBeenCalledWith('file_paperwork', true);
    fireEvent.click(screen.getByTestId('run.step-check-eligibility-toggle'));
    expect(onToggleStep).toHaveBeenLastCalledWith('check_eligibility', false);
  });

  it("a note's source is 44 to press and never reaches under the words next to it", () => {
    const { plan } = planOf(fixtures.runPlanSoon);
    const quote = 'File in person at the fixture office.';
    for (const [ruleCitation, reached] of [
      ['Fixture Code 1.2', ['-16px', '-4px']],
      [null, ['-4px', '-16px']],
    ] as const) {
      const steps = plan.steps.map((step) =>
        step.id === 'file_paperwork'
          ? { ...step, note: { quote, sourceUrl: 'https://example.test/note', ruleCitation } }
          : step,
      );
      draw(planWith(fixtures.runPlanSoon, { plan: { ...plan, steps } }));
      fireEvent.click(screen.getByTestId('run.step-file-paperwork'));
      const link = screen.getByTestId('run.step-note-link');
      expect(link.getAttribute('href')).toBe('https://example.test/note');
      const reach = link.firstElementChild as HTMLElement;
      expect([reach.style.top, reach.style.bottom], String(ruleCitation)).toEqual(reached);
    }
  });

  it("a step's forms open the form sheet after the step sheet closes", () => {
    const onOpenForm = vi.fn();
    draw(planWith(fixtures.runPlanOpen, { onOpenForm }));
    fireEvent.click(screen.getByTestId('run.step-prepare-declaration'));
    const sheet = screen.getByTestId('run.step-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Forms for this step' })).toBeTruthy();
    fireEvent.click(within(sheet).getByTestId(`run.step-form-${DECLARATION_FORM}-fill`));
    expect(onOpenForm).toHaveBeenCalledWith(DECLARATION_FORM);
    // A step with no date ends with no caution of its own.
    draw(fixtures.runPlanOpen);
    fireEvent.click(screen.getByTestId('run.step-confirm-on-ballot'));
    expect(screen.getByTestId('run.step-sheet').textContent).not.toContain(CAUTION);
  });

  it.each(['party:democratic', 'write_in'] as const)(
    'keeps the right New York petition in Prepare without a signature count for %s',
    (line) => {
      const data = planOf(fixtures.runPlanOpen);
      const { election, track } = data.plan;
      const { office } = data.declaration;
      if (!election || !track?.closesOn || typeof data.forms === 'string')
        throw Error('Missing filing fixture');
      const sample = data.forms.find((entry) => entry.form.id === LINK_ONLY_FORM);
      const ordinary = data.forms.find((entry) => entry.form.id === DECLARATION_FORM);
      if (!sample || !ordinary) throw Error('Missing form fixture');
      const otb = line === 'write_in';
      const designating =
        'https://elections.ny.gov/system/files/documents/2023/07/designatingpetition.pdf';
      const opportunity =
        'https://elections.ny.gov/system/files/documents/2023/10/sample-opportunity-to-ballot-petition.pdf';
      const proposal: FilingTrack = {
        ...track,
        track: otb ? 'write_in' : 'party_primary',
        signatures: null,
        petitionDue: track.closesOn,
        sourceUrl: 'https://www.nysenate.gov/legislation/laws/ELN/6-158',
        ruleCitation: otb
          ? 'N.Y. Election Law § 6-158(4) (ordinary deadline, check the exception after declination and replacement)'
          : 'N.Y. Election Law § 6-158(1)',
      };
      const declaration = {
        ...data.declaration,
        ballotLine: line,
        office: {
          ...office,
          state: 'NY',
          partisan: true,
          officeTypeId: 'state-house',
          jurisdiction: { ...office.jurisdiction, state: 'NY', kind: 'state' as const },
        },
      };
      const plan: PlanData['plan'] = {
        ...data.plan,
        state: 'NY',
        ballotLine: line,
        ballotLineOptions: [{ line, electionId: election.id, available: true }],
        election: { ...election, kind: 'primary', party: 'democratic', tracks: [proposal] },
        track: proposal,
        steps: data.plan.steps.filter((s) => s.id !== 'collect_signatures'),
        signatures: {
          required: { value: null, meta: null },
          rowsPerSheet: null,
          sheetsToPrint: null,
        },
        petition: {
          ...data.plan.petition,
          required: null,
          due: { date: track.closesOn, time: null, timezone: 'America/New_York' },
        },
      };
      const onOpenOfficial = vi.fn();
      const petition = {
        form: {
          ...sample.form,
          kind: 'petition' as const,
          ballotLine: line,
          sourceUrl: otb ? opportunity : designating,
          officeTypeId: 'state-house',
          jurisdictionId: null,
        },
        onOpenOfficial,
      };
      const wrong = [
        { ballotLine: 'party:republican' },
        { ballotLine: null },
        { officeTypeId: 'state-senate' },
        { jurisdictionId: office.jurisdiction.id },
        { sourceUrl: otb ? designating : opportunity },
        { status: 'fillable' as const },
      ].map((over, i) => ({
        form: { ...petition.form, ...over, id: 'wrong-' + String(i) },
        onOpenOfficial: vi.fn(),
      }));
      const forms = [
        ordinary,
        ...wrong,
        petition,
        { ...petition, form: { ...petition.form, id: 'repeat' } },
      ];
      const prepare = (changes: Partial<PlanData['plan']>) => {
        draw(planWith(fixtures.runPlanOpen, { declaration, plan: { ...plan, ...changes }, forms }));
        fireEvent.click(screen.getByTestId('run.step-prepare-declaration'));
        return within(screen.getByTestId('run.step-sheet'));
      };
      const sheet = prepare({});
      expect(sheet.getByTestId(`run.step-form-${DECLARATION_FORM}-fill`)).toBeTruthy();
      expect(sheet.queryAllByTestId(/^run\.step-form-(?:wrong-|repeat)/u)).toHaveLength(0);
      expect(onOpenOfficial).not.toHaveBeenCalled();
      fireEvent.click(sheet.getByTestId(`run.step-form-${LINK_ONLY_FORM}-open`));
      expect(onOpenOfficial).toHaveBeenCalledTimes(1);
      const primary = plan.election;
      if (!primary) throw Error('Missing primary');
      for (const change of [
        { steps: data.plan.steps },
        { election: { ...primary, kind: 'general' as const } },
        { election: { ...primary, tracks: [proposal, proposal] } },
        { track: { ...proposal, petitionDue: null } },
        { ballotLine: 'independent' },
        { track: { ...proposal, sourceUrl: null } },
        { election: { ...primary, party: null } },
        { ballotLineOptions: [] },
        { petition: { ...plan.petition, due: null } },
        ...(otb ? [] : [{ election: { ...primary, party: 'republican' } }]),
      ]) {
        const held = prepare(change);
        expect(held.queryByTestId(`run.step-form-${LINK_ONLY_FORM}-open`)).toBeNull();
        expect(held.getByTestId(`run.step-form-${DECLARATION_FORM}-fill`)).toBeTruthy();
      }
    },
  );

  it('a dated step with no proof says its source is not known', () => {
    const data = planOf(fixtures.runPlanOpen);
    const steps = data.plan.steps.map((step) =>
      step.id === 'file_paperwork' && step.deadlineSource !== null
        ? { ...step, deadlineSource: { ...step.deadlineSource, meta: null } }
        : step,
    );
    draw(planWith(fixtures.runPlanOpen, { plan: { ...data.plan, steps } }));
    fireEvent.click(screen.getByTestId('run.step-file-paperwork'));
    const sheet = screen.getByTestId('run.step-sheet');
    expect(within(sheet).getByText('Source not known yet.')).toBeTruthy();
    expect(within(sheet).queryByTestId('run.step-source')).toBeNull();
    expect(sheet.textContent.trim().endsWith(CAUTION)).toBe(true);
  });

  it('eligibility stays on the device', () => {
    const spies = {
      onToggleStep: vi.fn(),
      onOpenForm: vi.fn(),
      onRetryForms: vi.fn(),
      onChooseBallotLine: vi.fn(),
      onSetPublic: vi.fn(),
      onSetNameInAlerts: vi.fn(),
      onSetPetition: vi.fn(),
      onSetFiled: vi.fn(),
      onWithdraw: vi.fn(),
      onOpenSource: vi.fn(),
    };
    draw(planWith(fixtures.runPlanOpen, spies));
    const row = screen.getByTestId('run.eligibility-0');
    expect(nameOf(row)).toContain('Minimum age: 18');
    expect(nameOf(row)).toContain('Not answered yet');
    // A rule with no quote and no link says so.
    expect(nameOf(screen.getByTestId('run.eligibility-2'))).toContain(
      english('run:eligibility.noSource'),
    );
    fireEvent.click(row);
    const sheet = screen.getByTestId('run.eligibility-sheet');
    expect(within(sheet).getByText('Minimum age: 18')).toBeTruthy();
    expect(within(sheet).getByTestId('run.eligibility-source')).toBeTruthy();
    fireEvent.click(within(sheet).getByTestId('run.eligibility-answer-meets'));
    expect(nameOf(screen.getByTestId('run.eligibility-0'))).toContain('You said you meet this');
    expect(nameOf(screen.getByTestId('run.eligibility-1'))).toContain('Not answered yet');
    for (const spy of Object.values(spies)) {
      expect(spy).not.toHaveBeenCalled();
    }
    // No row gives a verdict.
    expect(screen.getByTestId('run.sheet').textContent.toLowerCase()).not.toContain('eligible');
  });

  it('rules nobody knows, and the notice for public employees', () => {
    draw(fixtures.runPlanAllUnknown);
    expect(screen.getByText(english('run:eligibility.unknown'))).toBeTruthy();
    expect(screen.queryByTestId('run.eligibility-0')).toBeNull();
    draw(fixtures.runPlanPartisan);
    expect(
      within(screen.getByTestId('run.eligibility-hatch')).getByText(
        english('run:eligibility.hatch'),
      ),
    ).toBeTruthy();
  });

  it('forms states', () => {
    draw(fixtures.runPlanNoForms);
    expect(screen.getByText(english('run:forms.none'))).toBeTruthy();

    draw(fixtures.runPlanFormsLoading);
    const waiting = screen.getByTestId('run.forms-loading');
    expect(waiting.children).toHaveLength(3);
    // A form's row has no mark at its start, and neither has the row that stands for it.
    expect(waiting.querySelectorAll('[style*="border-radius: 9999px"]')).toHaveLength(0);

    const onRetryForms = vi.fn();
    draw(planWith(fixtures.runPlanFormsError, { onRetryForms }));
    expect(screen.getByText(english('run:forms.loadFailed'))).toBeTruthy();
    fireEvent.click(screen.getByTestId('run.forms-retry'));
    expect(onRetryForms).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['AK', 'www.elections.alaska.gov'],
    ['CT', 'portal.ct.gov'],
    ['NM', 'www.sos.nm.gov'],
    ['UT', 'vote.utah.gov'],
    ['VT', 'sos.vermont.gov'],
    ['WV', 'sos.wv.gov'],
  ] as const)(
    'opens %s election instructions on request without offering an old blank',
    (state, host) => {
      const data = planOf(fixtures.runPlanOpen);
      const { office } = data.declaration;
      if (!data.plan.election) throw Error('Missing election');
      const election = { ...data.plan.election, electionDate: '2028-11-07' };
      const declaration = {
        ...data.declaration,
        office: {
          ...office,
          state,
          officeTypeId: 'state-house',
          jurisdiction: { ...office.jurisdiction, state, kind: 'state' as const },
        },
      };
      const plan = { ...data.plan, state, election };
      const onOpenSource = vi.fn();
      const onOpenForm = vi.fn();
      const show = (over: Partial<PlanData>) =>
        draw(
          planWith(fixtures.runPlanOpen, {
            declaration,
            plan,
            onOpenSource,
            onOpenForm,
            forms: [],
            ...over,
          }),
        );
      show({});
      expect(screen.getByText(english('run:forms.confirmEdition'))).toBeTruthy();
      expect(screen.queryByText(english('run:forms.none'))).toBeNull();
      expect(onOpenSource).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('run.filing-instructions'));
      expect(onOpenSource).toHaveBeenCalledWith(
        expect.stringMatching('^https://' + host.replaceAll('.', '[.]') + '/'),
      );
      expect(onOpenForm).not.toHaveBeenCalled();
      show({ forms: data.forms });
      expect(screen.getByTestId('run.filing-instructions')).toBeTruthy();
      expect(screen.getByTestId(`run.form-${DECLARATION_FORM}-fill`)).toBeTruthy();
      show({ plan: { ...plan, state: 'NC' } });
      expect(screen.queryByTestId('run.filing-instructions')).toBeNull();
      show({ plan: { ...plan, election: { ...election, electionDate: '2026-11-03' } } });
      expect(screen.queryByTestId('run.filing-instructions')).toBeNull();
      if (state !== 'NM') {
        show({
          declaration: { ...declaration, office: { ...declaration.office, officeTypeId: 'mayor' } },
        });
        expect(screen.queryByTestId('run.filing-instructions')).toBeNull();
      }
    },
  );

  it('opens the Minnesota affidavit only on request, independently of any hosted forms', () => {
    const data = planOf(fixtures.runPlanOpen);
    const { office } = data.declaration;
    const declaration = {
      ...data.declaration,
      office: {
        ...office,
        state: 'MN',
        officeTypeId: 'township-board',
        jurisdiction: { ...office.jurisdiction, state: 'MN', kind: 'township' as const },
      },
    };
    const plan = { ...data.plan, state: 'MN' };
    const onOpenSource = vi.fn();
    const onOpenForm = vi.fn();
    const local = { declaration, plan, onOpenSource, onOpenForm };
    draw(planWith(fixtures.runPlanOpen, { ...local, forms: [] }));
    expect(screen.queryByText(english('run:forms.none'))).toBeNull();
    expect(screen.getByText(english('run:forms.mnTownDates'))).toBeTruthy();
    expect(onOpenSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('run.mn-affidavit'));
    const url =
      'https://www.sos.mn.gov/media/13tfz2xq/affidavit-of-candidacy-for-city-town-school-district-and-special-district.pdf';
    expect(onOpenSource).toHaveBeenCalledWith(url);
    expect(onOpenForm).not.toHaveBeenCalled();
    const entry =
      typeof data.forms === 'string'
        ? undefined
        : data.forms.find((item) => item.form.id === LINK_ONLY_FORM);
    if (!entry) throw Error('Missing link-only fixture');
    const duplicate = {
      ...entry,
      form: { ...entry.form, sourceUrl: url + '#office-type=township-board' },
    };
    draw(planWith(fixtures.runPlanOpen, { ...local, forms: [duplicate] }));
    expect(screen.queryByTestId('run.mn-affidavit')).toBeNull();
    expect(screen.getByTestId(`run.form-${LINK_ONLY_FORM}-open`)).toBeTruthy();
    expect(screen.getByText(english('run:forms.mnTownDates'))).toBeTruthy();
    draw(planWith(fixtures.runPlanOpen, { ...local, forms: 'error' }));
    expect(screen.getByTestId('run.mn-affidavit')).toBeTruthy();
    expect(screen.getByTestId('run.forms-retry')).toBeTruthy();
    draw(
      planWith(fixtures.runPlanOpen, {
        ...local,
        forms: [],
        plan: { ...plan, ballotLine: 'write_in' },
      }),
    );
    expect(screen.queryByTestId('run.mn-affidavit')).toBeNull();
    expect(screen.queryByText(english('run:forms.mnTownDates'))).toBeNull();
  });

  it('labels the Missouri statutory example separately and opens the source only on request', () => {
    const data = planOf(fixtures.runPlanOpen);
    const { office } = data.declaration;
    const { election, track } = data.plan;
    if (!election || !track) throw Error('Missing filing route fixture');
    const line = 'party:democratic' as const;
    const declaration = {
      ...data.declaration,
      ballotLine: line,
      office: {
        ...office,
        state: 'MO',
        partisan: true,
        officeTypeId: 'sheriff',
        jurisdiction: { ...office.jurisdiction, state: 'MO', kind: 'county' as const },
      },
    };
    const url = 'https://revisor.mo.gov/main/OneSection.aspx?section=115.349';
    const nomination = {
      ...track,
      track: 'party_primary' as const,
      sourceUrl: url,
      ruleCitation: 'RSMo 115.349.1',
      whereToFile: 'County election authority',
      opensOn: '2028-02-29',
      closesOn: '2028-03-28',
      closesTime: '17:00',
    };
    const plan = {
      ...data.plan,
      state: 'MO',
      ballotLine: line,
      ballotLineOptions: [{ line, electionId: election.id, available: true }],
      track: nomination,
      election: {
        ...election,
        kind: 'primary' as const,
        party: 'democratic',
        electionDate: '2028-08-08',
        tracks: [nomination],
      },
    };
    const onOpenSource = vi.fn();
    const onOpenForm = vi.fn();
    draw(
      planWith(fixtures.runPlanOpen, { declaration, plan, onOpenSource, onOpenForm, forms: [] }),
    );
    expect(screen.getByText(english('run:forms.moExample'))).toBeTruthy();
    expect(screen.getByText(english('run:forms.moSource'))).toBeTruthy();
    expect(onOpenSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('run.mo-primary-example'));
    expect(onOpenSource).toHaveBeenCalledWith(url);
    expect(onOpenForm).not.toHaveBeenCalled();
    draw(
      planWith(fixtures.runPlanOpen, {
        declaration,
        plan: { ...plan, phase: 'closed' },
        forms: [],
      }),
    );
    expect(screen.queryByTestId('run.mo-primary-example')).toBeNull();
  });

  it('opens the Michigan write-in original on request without offering the ordinary affidavit', () => {
    const data = planOf(fixtures.runPlanOpen);
    const { office } = data.declaration;
    const { election, track } = data.plan;
    if (!election || !track) throw Error('Missing filing route fixture');
    const declaration = {
      ...data.declaration,
      ballotLine: 'write_in' as const,
      office: {
        ...office,
        state: 'MI',
        partisan: true,
        officeTypeId: 'township-officer',
        jurisdiction: { ...office.jurisdiction, state: 'MI', kind: 'township' as const },
      },
    };
    const onOpenSource = vi.fn();
    const onOpenForm = vi.fn();
    const writeIn = {
      ...track,
      track: 'write_in' as const,
      ruleCitation: 'MCL 168.737a(1)',
      sourceUrl: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-168-737a',
    };
    const plan = {
      ...data.plan,
      state: 'MI',
      ballotLine: 'write_in' as const,
      ballotLineOptions: [{ line: 'write_in' as const, electionId: election.id, available: true }],
      track: writeIn,
      election: { ...election, kind: 'general' as const, party: null, tracks: [writeIn] },
    };
    draw(
      planWith(fixtures.runPlanOpen, { declaration, plan, onOpenSource, onOpenForm, forms: [] }),
    );
    expect(screen.getByText(english('run:forms.miWriteIn'))).toBeTruthy();
    expect(screen.queryByTestId('run.mi-affidavit')).toBeNull();
    expect(onOpenSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('run.mi-write-in'));
    expect(onOpenSource).toHaveBeenCalledWith(
      'https://www.michigan.gov/sos/-/media/Project/Websites/sos/25delrio/Dec-Int-Write-In_94360_7.pdf',
    );
    expect(onOpenForm).not.toHaveBeenCalled();
  });

  it('opens the New York independent sample on request and holds village petitions', () => {
    const data = planOf(fixtures.runPlanOpen);
    const { office } = data.declaration;
    const { election, track } = data.plan;
    if (!election || !track) throw Error('Missing filing route fixture');
    const declaration = {
      ...data.declaration,
      ballotLine: 'independent' as const,
      office: {
        ...office,
        state: 'NY',
        partisan: true,
        officeTypeId: 'mayor',
        jurisdiction: { ...office.jurisdiction, state: 'NY', kind: 'city' as const },
      },
    };
    const onOpenSource = vi.fn();
    const onOpenForm = vi.fn();
    const renderRoute = (ruleCitation: string) => {
      const candidateTrack = {
        ...track,
        track: 'independent' as const,
        ruleCitation,
        sourceUrl: 'https://www.nysenate.gov/legislation/laws/ELN/6-158',
      };
      const plan = {
        ...data.plan,
        state: 'NY',
        ballotLine: 'independent' as const,
        ballotLineOptions: [
          { line: 'independent' as const, electionId: election.id, available: true },
        ],
        track: candidateTrack,
        election: { ...election, kind: 'general' as const, tracks: [candidateTrack] },
      };
      draw(
        planWith(fixtures.runPlanOpen, { declaration, plan, onOpenSource, onOpenForm, forms: [] }),
      );
    };
    renderRoute('N.Y. Election Law § 6-158(9)');
    expect(screen.getByText(english('run:forms.nyIndependent'))).toBeTruthy();
    expect(screen.queryByTestId('run.mn-affidavit')).toBeNull();
    expect(onOpenSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('run.ny-independent'));
    expect(onOpenSource).toHaveBeenCalledWith(
      'https://elections.ny.gov/system/files/documents/2023/10/sample-independentnominatingpetition.pdf',
    );
    expect(onOpenForm).not.toHaveBeenCalled();
    renderRoute('N.Y. Election Law § 15-108(8)');
    expect(screen.queryByTestId('run.ny-independent')).toBeNull();
  });

  it('fill and open', () => {
    const onOpenForm = vi.fn();
    const onOpenOfficial = vi.fn();
    const data = planOf(fixtures.runPlanOpen);
    const forms =
      typeof data.forms === 'string'
        ? data.forms
        : data.forms.map((entry) =>
            entry.form.id === LINK_ONLY_FORM ? { ...entry, onOpenOfficial } : entry,
          );
    draw(planWith(fixtures.runPlanOpen, { onOpenForm, forms }));
    const row = screen.getByTestId(`run.form-${DECLARATION_FORM}`);
    expect(within(row).getByText('Fixture Declaration of Candidacy')).toBeTruthy();
    expect(row.textContent).toContain('Official form, checked');
    const fill = screen.getByTestId(`run.form-${DECLARATION_FORM}-fill`);
    expect(nameOf(fill)).toBe('Fill in this form');
    fireEvent.click(fill);
    expect(onOpenForm).toHaveBeenCalledTimes(1);
    expect(onOpenForm).toHaveBeenCalledWith(DECLARATION_FORM);
    expect(screen.queryByTestId(`run.form-${LINK_ONLY_FORM}-fill`)).toBeNull();
    fireEvent.click(screen.getByTestId(`run.form-${LINK_ONLY_FORM}-open`));
    expect(onOpenOfficial).toHaveBeenCalledTimes(1);
    // The petition says how many sheets to print, on a line of its own.
    expect(
      within(screen.getByTestId('run.form-01890000-0000-7000-8000-000000000612')).getByText(
        'Print 11 sheets',
      ),
    ).toBeTruthy();
  });

  it('the form sheet keeps typing to itself', () => {
    const onFill = vi.fn();
    const others = {
      onToggleStep: vi.fn(),
      onOpenForm: vi.fn(),
      onRetryForms: vi.fn(),
      onChooseBallotLine: vi.fn(),
      onSetPublic: vi.fn(),
      onSetNameInAlerts: vi.fn(),
      onSetPetition: vi.fn(),
      onSetFiled: vi.fn(),
      onWithdraw: vi.fn(),
      onOpenSource: vi.fn(),
    };
    const fillOthers = { onOutput: vi.fn(), onForget: vi.fn(), onClose: vi.fn() };
    const log = vi.spyOn(console, 'log');
    draw(fillWith(planWith(fixtures.runPlanFill, others), { onFill, ...fillOthers }));
    const sheet = screen.getByTestId('run.fill-sheet');
    expect(
      within(sheet).getByRole('heading', { name: 'Fixture Declaration of Candidacy' }),
    ).toBeTruthy();
    expect(sheet.textContent).toContain('What you type here stays on this device.');
    // The plan fills what it knows; the name is the person's to type.
    const office = within(sheet).getByTestId<HTMLInputElement>('run.fill-field-office');
    expect(office.value).toBe('Fixture County Treasurer');
    expect(
      within(sheet).getByTestId<HTMLInputElement>('run.fill-field-election-date').value,
    ).not.toBe('');
    const name = within(sheet).getByTestId<HTMLInputElement>('run.fill-field-name');
    expect(name.value).toBe('');
    expect(name.maxLength).toBe(40);
    fireEvent.change(name, { target: { value: `  ${MARKER} ` } });
    fireEvent.click(within(sheet).getByTestId('run.fill-submit'));

    expect(onFill).toHaveBeenCalledTimes(1);
    const [values, remember, packet] = onFill.mock.calls[0] as [
      Record<string, string | null>,
      boolean,
      string,
    ];
    expect(values).toMatchObject({
      name: MARKER,
      address: null,
      office: 'Fixture County Treasurer',
      party: null,
    });
    expect(Object.keys(values).sort()).toEqual(
      ['address', 'district', 'election_date', 'name', 'office', 'party'].sort(),
    );
    expect(remember).toBe(false);
    expect(packet).toMatch(
      /^Prepared from official forms on .+\. Confirm with your election office/u,
    );
    // Nothing else was handed the typed text.
    for (const spy of [...Object.values(others), ...Object.values(fillOthers), log]) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain(MARKER);
    }
    expect(JSON.stringify(toasts.shown)).not.toContain(MARKER);
    expect(JSON.stringify(routerCalls)).not.toContain(MARKER);
  });

  it('the form sheet drops what was typed when it closes', () => {
    const onClose = vi.fn();
    draw(fillWith(fixtures.runPlanFill, { onClose }));
    fireEvent.change(screen.getByTestId('run.fill-field-name'), { target: { value: MARKER } });
    fireEvent.click(screen.getByTestId('run.fill-sheet-grabber'));
    expect(onClose).toHaveBeenCalledTimes(1);
    // The view-model closes the sheet, and opens it again for the same form.
    const root = draw(fixtures.runPlanOpen);
    expect(root.innerHTML).not.toContain(MARKER);
    draw(fixtures.runPlanFill);
    expect(screen.getByTestId<HTMLInputElement>('run.fill-field-name').value).toBe('');
  });

  it('a wide window starts in the first field, and a phone leaves the keyboard down', () => {
    // The sheet opens over a plan that is already drawn, as a press on a form's row opens it.
    const opened = (): void => {
      const plan = (vm: RunPlanViewModel): JSX.Element => (
        <NowOverrideContext.Provider value={NOW}>
          <RunPlanScreenView vm={vm} />
        </NowOverrideContext.Provider>
      );
      const view = renderWithProviders(plan(fixtures.runPlanOpen));
      view.rerender(plan(fixtures.runPlanFill));
    };
    setViewport(...EXPANDED);
    opened();
    expect(document.activeElement).toBe(screen.getByTestId('run.fill-field-name'));
    cleanup();
    setViewport(...COMPACT);
    opened();
    expect(document.activeElement).not.toBe(screen.getByTestId('run.fill-field-name'));
  });

  it('the form sheet gives the focus back to what opened it on a wide window', () => {
    vi.useFakeTimers();
    setViewport(...EXPANDED);
    const plan = (vm: RunPlanViewModel): JSX.Element => (
      <NowOverrideContext.Provider value={NOW}>
        <button type="button" data-testid="probe.opener" />
        <RunPlanScreenView vm={vm} />
      </NowOverrideContext.Provider>
    );
    const view = renderWithProviders(plan(fixtures.runPlanOpen));
    const opener = screen.getByTestId('probe.opener');
    opener.focus();
    const show = (vm: RunPlanViewModel): void => {
      view.rerender(plan(vm));
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    };
    show(fixtures.runPlanFill);
    // The first field has the focus while the sheet stands.
    expect(document.activeElement).toBe(screen.getByTestId('run.fill-field-name'));
    show(fixtures.runPlanOpen);
    expect(screen.queryByTestId('run.fill-field-name')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('remembered details fill the name and the address, and can be forgotten', () => {
    const onFill = vi.fn();
    const onForget = vi.fn();
    const remembered = {
      name: 'Dana Fixture',
      address: '1 Fixture Lane',
      office: null,
      district: null,
      election_date: null,
      party: null,
    };
    draw(fillWith(fixtures.runPlanFill, { remembered, onFill, onForget }));
    expect(screen.getByTestId<HTMLInputElement>('run.fill-field-name').value).toBe('Dana Fixture');
    expect(screen.getByTestId<HTMLInputElement>('run.fill-field-address').value).toBe(
      '1 Fixture Lane',
    );
    expect(screen.getByTestId('run.fill-remember').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('run.fill-submit'));
    expect(onFill.mock.calls[0]?.[1]).toBe(true);
    fireEvent.click(screen.getByTestId('run.fill-forget'));
    expect(onForget).toHaveBeenCalledTimes(1);

    // With nothing remembered the box starts clear and there is nothing to forget.
    draw(fixtures.runPlanFill);
    expect(screen.getByTestId('run.fill-remember').getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByTestId('run.fill-forget')).toBeNull();
    expect(screen.getByText(english('common:device.pdf.rememberNote'))).toBeTruthy();
    // The box's row runs the width of the form: a row held to its own width leaves a phone's
    // label no room, and the box would stand alone.
    const row = screen.getByTestId('run.fill-remember').parentElement?.parentElement;
    expect(window.getComputedStyle(row ?? document.body).alignItems).toBe('stretch');

    // Where the device cannot remember, nothing offers to.
    draw(fillWith(fixtures.runPlanFill, { rememberSupported: false }));
    expect(screen.queryByTestId('run.fill-remember')).toBeNull();
  });

  it('outputs are called inside the press', () => {
    const onOutput = vi.fn();
    draw(fillWith(fixtures.runPlanFillFilled, { onOutput }));
    expect(nameOf(screen.getByTestId('run.fill-preview'))).toBe('Open');
    expect(nameOf(screen.getByTestId('run.fill-share'))).toBe('Share or save');
    expect(nameOf(screen.getByTestId('run.fill-print'))).toBe('Print');
    expect(screen.queryByTestId('run.fill-download')).toBeNull();
    expect(screen.getByTestId('run.fill-packet').textContent).toMatch(
      /^Prepared from official forms on /u,
    );
    fireEvent.click(screen.getByTestId('run.fill-preview'));
    // Called before the press returns: nothing is awaited or set first.
    expect(onOutput).toHaveBeenCalledTimes(1);
    expect(onOutput).toHaveBeenCalledWith('preview');

    // The web's one output.
    draw(
      fillWith(fixtures.runPlanFillFilled, {
        onOutput,
        outputs: { preview: false, share: false, print: false, download: true },
      }),
    );
    fireEvent.click(screen.getByTestId('run.fill-download'));
    expect(onOutput).toHaveBeenLastCalledWith('download');
    expect(screen.queryByTestId('run.fill-preview')).toBeNull();
  });

  it('fill failures', { timeout: 15_000 }, () => {
    draw(fixtures.runPlanFillTooLong);
    const sheet = screen.getByTestId('run.fill-sheet');
    expect(
      within(sheet).getByText('Full name is too long for this form. Use at most 40 characters.'),
    ).toBeTruthy();
    expect(within(sheet).queryByTestId('run.fill-failure')).toBeNull();
    expect(isDisabled(screen.getByTestId('run.fill-submit'))).toBe(false);

    const onOpenSource = vi.fn();
    draw(planWith(fixtures.runPlanFillChanged, { onOpenSource }));
    const failure = screen.getByTestId('run.fill-failure');
    expect(failure.textContent).toContain(english('common:device.pdf.formChanged'));
    // A changed form is not filled: the official page is the way on.
    expect(isDisabled(screen.getByTestId('run.fill-submit'))).toBe(true);
    fireEvent.click(screen.getByTestId('run.fill-official'));
    expect(onOpenSource).toHaveBeenCalledWith(
      planOf(fixtures.runPlanFillChanged).fill?.form.sourceUrl,
    );

    const cases = [
      ['download_failed', 'common:device.pdf.downloadFailed', true],
      ['fill_failed', 'common:device.pdf.fillFailed', true],
      ['output_failed', 'common:device.pdf.outputFailed', false],
      ['remember_failed', 'common:device.pdf.rememberFailed', false],
    ] as const;
    for (const [failureCode, key, official] of cases) {
      draw(fillWith(fixtures.runPlanFill, { status: 'failed', failure: failureCode }));
      expect(screen.getByTestId('run.fill-failure').textContent, failureCode).toContain(
        english(key),
      );
      expect(screen.queryByTestId('run.fill-official') !== null, failureCode).toBe(official);
      expect(isDisabled(screen.getByTestId('run.fill-submit')), failureCode).toBe(false);
    }

    // While the form is made the button waits.
    draw(fillWith(fixtures.runPlanFill, { status: 'filling' }));
    expect(isDisabled(screen.getByTestId('run.fill-submit'))).toBe(true);
  });

  it('going public asks first', () => {
    const onSetPublic = vi.fn();
    draw(planWith(fixtures.runPlanOpen, { onSetPublic }));
    const toggle = screen.getByTestId('run.public-toggle');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    expect(onSetPublic).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Make this run public?' })).toBeTruthy();
    expect(screen.getByText(english('run:public.confirmBody'))).toBeTruthy();
    fireEvent.click(screen.getByTestId('run.public-cancel'));
    expect(onSetPublic).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('run.public-toggle'));
    fireEvent.click(screen.getByTestId('run.public-confirm'));
    expect(onSetPublic).toHaveBeenCalledTimes(1);
    expect(onSetPublic).toHaveBeenCalledWith(true);

    // Turning it off asks nothing.
    onSetPublic.mockClear();
    draw(planWith(fixtures.runPlanPublic, { onSetPublic }));
    expect(screen.getByTestId('run.public-toggle').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('run.public-toggle'));
    expect(onSetPublic).toHaveBeenCalledWith(false);
    expect(screen.queryByTestId('run.public-confirm')).toBeNull();
  });

  it('a refused public run', () => {
    draw(fixtures.runPlanPublicRefused);
    expect(screen.getByTestId('run.public-error').textContent).toContain(
      english('errors:public_limit'),
    );
    draw(fixtures.runPlanOpen);
    expect(screen.queryByTestId('run.public-error')).toBeNull();
  });

  it('a change that failed for another reason is said once', () => {
    draw(planWith(fixtures.runPlanOpen, { errorCode: 'rate_limited' }));
    expect(toasts.shown).toEqual([
      { kind: 'error', text: english('errors:rate_limited'), testID: 'run.error-toast' },
    ]);
    // A refusal with a place of its own is said there, and the ended run by its notice.
    toasts.shown = [];
    draw(fixtures.runPlanPublicRefused);
    draw(fixtures.runPlanEnded);
    draw(fixtures.runPlanOpen);
    expect(toasts.shown).toEqual([]);
  });

  it('stop running asks first', () => {
    const onWithdraw = vi.fn();
    draw(planWith(fixtures.runPlanOpen, { onWithdraw }));
    fireEvent.click(screen.getByTestId('run.withdraw'));
    expect(onWithdraw).not.toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog', { name: 'Stop running for this office?' });
    // The way out comes first; the destructive action is last.
    const actions = within(dialog).getAllByRole('button');
    expect(actions.at(-1)).toBe(screen.getByTestId('run.withdraw-confirm'));
    expect(precedes(screen.getByTestId('run.withdraw-cancel'), actions.at(-1) as Element)).toBe(
      true,
    );
    fireEvent.click(screen.getByTestId('run.withdraw-confirm'));
    expect(onWithdraw).toHaveBeenCalledTimes(1);
  });

  it('I have filed, and naming the office in alerts', () => {
    const onSetFiled = vi.fn();
    const onSetNameInAlerts = vi.fn();
    draw(planWith(fixtures.runPlanOpen, { onSetFiled, onSetNameInAlerts }));
    const filed = screen.getByTestId('run.filed');
    expect(nameOf(filed)).toBe('I filed for this office');
    fireEvent.click(filed);
    expect(onSetFiled).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByTestId('run.alerts-name-office'));
    expect(onSetNameInAlerts).toHaveBeenCalledTimes(1);
  });

  it('alerts', () => {
    const onEnable = vi.fn();
    const onOpenSettings = vi.fn();
    const offer = planOf(fixtures.runPlanPushOffer);
    draw(planWith(fixtures.runPlanPushOffer, { push: { ...offer.push, onEnable } }));
    expect(screen.getByText('Get deadline alerts on your phone.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('run.push-enable'));
    expect(onEnable).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('run.push-settings')).toBeNull();

    const blocked = planOf(fixtures.runPlanPushBlocked);
    draw(planWith(fixtures.runPlanPushBlocked, { push: { ...blocked.push, onOpenSettings } }));
    fireEvent.click(screen.getByTestId('run.push-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('run.push-enable')).toBeNull();

    draw(fixtures.runPlanWeb);
    expect(screen.getByTestId('run.alerts-email').getAttribute('href')).toBe(
      '/settings/notifications',
    );
    expect(screen.queryByTestId('run.push-enable')).toBeNull();
    expect(screen.queryByTestId('run.push-settings')).toBeNull();

    draw(fixtures.runPlanOpen);
    expect(screen.queryByTestId('run.push-enable')).toBeNull();
    expect(screen.queryByTestId('run.push-settings')).toBeNull();
    expect(screen.queryByTestId('run.alerts-email')).toBeNull();
  });

  it('the calendar on phones and the web', { timeout: 15_000 }, () => {
    const onAdd = vi.fn<(texts: RunCalendarTexts) => void>();
    const open = planOf(fixtures.runPlanOpen);
    draw(planWith(fixtures.runPlanOpen, { calendar: { ...open.calendar, onAdd } }));
    fireEvent.click(screen.getByTestId('run.calendar-add'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    const texts = onAdd.mock.calls[0]?.[0];
    expect(Object.keys(texts?.byKey ?? {}).sort()).toEqual(
      ['deadline', 'election', 'opens', 'petition'].sort(),
    );
    expect(texts?.byKey.deadline?.title).toBe(
      'Filing deadline: Fixture County Treasurer, Wren County',
    );
    expect(toasts.shown).toEqual([]);

    const onDownload = vi.fn();
    const web = planOf(fixtures.runPlanWeb);
    draw(planWith(fixtures.runPlanWeb, { calendar: { ...web.calendar, onDownload } }));
    expect(screen.queryByTestId('run.calendar-add')).toBeNull();
    fireEvent.click(screen.getByTestId('run.calendar-download'));
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('run.calendar-subscribe').getAttribute('href')).toBe(
      '/settings/calendar',
    );
    expect(screen.getByText(english('common:device.calendar.subscribeNote'))).toBeTruthy();

    draw(fixtures.runPlanCalendarAdded);
    expect(screen.getByText(english('common:device.calendar.noUpdatesIos'))).toBeTruthy();
    expect(toasts.shown).toEqual([
      { kind: 'success', text: 'Added 4 dates to your calendar.', testID: 'run.calendar-added' },
    ]);

    const onOpenSettings = vi.fn();
    const blocked = planOf(fixtures.runPlanCalendarBlocked);
    draw(planWith(fixtures.runPlanCalendarBlocked, { push: { ...blocked.push, onOpenSettings } }));
    expect(screen.getByText(english('common:device.calendar.blocked'))).toBeTruthy();
    fireEvent.click(screen.getByTestId('run.calendar-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    draw(
      planWith(fixtures.runPlanOpen, {
        calendar: { ...open.calendar, status: 'denied', said: 'denied' },
      }),
    );
    expect(screen.getByText(english('run:calendar.denied'))).toBeTruthy();

    onAdd.mockClear();
    draw(
      planWith(fixtures.runPlanOpen, {
        calendar: { ...open.calendar, status: 'failed', said: 'failed', onAdd },
      }),
    );
    expect(screen.getByText(english('common:device.calendar.failed'))).toBeTruthy();
    fireEvent.click(screen.getByTestId('run.calendar-retry'));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('what the calendar already has', { timeout: 15_000 }, () => {
    const onAdd = vi.fn<(texts: RunCalendarTexts, repeat?: 'changed' | 'all') => void>();
    const show = (
      vm: RunPlanViewModel,
      over: Partial<ReturnType<typeof planOf>['calendar']> = {},
    ) => {
      onAdd.mockClear();
      toasts.shown.length = 0;
      draw(planWith(vm, { calendar: { ...planOf(vm).calendar, onAdd, ...over } }));
    };
    const press = (testID: string): unknown => {
      fireEvent.click(screen.getByTestId(testID));
      return onAdd.mock.calls[0]?.[1];
    };

    // iOS cannot look: it says so before the first press, and Android has no need to.
    show(fixtures.runPlanOpen);
    expect(screen.getByTestId('run.calendar-maybe-there').textContent).toBe(
      'Added these before? Adding them again can make copies.',
    );
    show(fixtures.runPlanOpen, { updates: true });
    expect(screen.queryByTestId('run.calendar-maybe-there')).toBeNull();
    show(fixtures.runPlanWeb);
    expect(screen.queryByTestId('run.calendar-maybe-there')).toBeNull();

    show(fixtures.runPlanCalendarPartial, { tally: { added: 2, done: 2, changed: 0, total: 3 } });
    expect(screen.getByText('2 of 3 added. Try again adds the rest.')).toBeTruthy();
    expect(press('run.calendar-retry')).toBeUndefined();

    show(fixtures.runPlanCalendarUnchecked);
    expect(screen.getByText(english('common:device.calendar.unchecked'))).toBeTruthy();
    expect(press('run.calendar-retry')).toBeUndefined();

    show(fixtures.runPlanCalendarChanged);
    expect(screen.getByText(/^1 date changed since you added it\./)).toBeTruthy();
    expect(press('run.calendar-add-changed')).toBe('changed');

    show(fixtures.runPlanCalendarAlready);
    expect(toasts.shown.map(({ text }) => text)).toEqual(['Already in your calendar.']);
    expect(press('run.calendar-add-again')).toBe('all');
    show(fixtures.runPlanCalendarAlready, { updates: true });
    expect(screen.queryByTestId('run.calendar-add-again')).toBeNull();

    show(fixtures.runPlanOpen, { status: 'updated', said: 'updated', updates: true });
    expect(toasts.shown.map(({ text }) => text)).toEqual(['Updated in your calendar.']);
  });

  it('the last answer about the calendar stands while the next is waited for', () => {
    const vm = fixtures.runPlanCalendarPartial;
    let wait: () => void = () => undefined;
    const Waiting = () => {
      const [status, setStatus] = useState<'partial' | 'adding'>('partial');
      wait = () => {
        setStatus('adding');
      };
      return (
        <RunPlanScreenView vm={planWith(vm, { calendar: { ...planOf(vm).calendar, status } })} />
      );
    };
    renderWithProviders(
      <NowOverrideContext.Provider value={NOW}>
        <Waiting />
      </NowOverrideContext.Provider>,
    );
    const retry = screen.getByTestId('run.calendar-retry');
    retry.focus();
    act(() => {
      wait();
    });
    expect(screen.getByTestId('run.calendar-retry')).toBe(retry);
    expect(document.activeElement).toBe(retry);
  });

  it('petition editing', () => {
    vi.useFakeTimers();
    const onSetPetition = vi.fn();
    draw(planWith(fixtures.runPlanOpen, { onSetPetition }));
    expect(screen.getByTestId('run.petition').textContent).toContain('61');
    fireEvent.click(screen.getByTestId('run.petition-edit'));
    const dialog = screen.getByTestId('run.petition-dialog');
    expect(within(dialog).getByText('Signatures collected')).toBeTruthy();
    const field = screen.getByTestId<HTMLInputElement>('run.petition-field');
    expect(field.value).toBe('61');

    fireEvent.change(field, { target: { value: 'abc' } });
    expect(screen.getByText(english('run:petition.invalid'))).toBeTruthy();
    fireEvent.click(screen.getByTestId('run.petition-save'));
    expect(onSetPetition).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('run.petition-field'), { target: { value: '1000001' } });
    fireEvent.click(screen.getByTestId('run.petition-save'));
    expect(onSetPetition).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('run.petition-field'), { target: { value: '70' } });
    expect(screen.queryByText(english('run:petition.invalid'))).toBeNull();
    fireEvent.click(screen.getByTestId('run.petition-save'));
    expect(onSetPetition).toHaveBeenCalledTimes(1);
    expect(onSetPetition).toHaveBeenCalledWith(70);
    // The dialog leaves once its fade is over.
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade);
    });
    expect(screen.queryByTestId('run.petition-dialog')).toBeNull();
    // The figure waits for the server's answer.
    expect(screen.getByTestId('run.petition').textContent).toContain('61');

    fireEvent.click(screen.getByTestId('run.petition-edit'));
    fireEvent.change(screen.getByTestId('run.petition-field'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('run.petition-save'));
    expect(onSetPetition).toHaveBeenLastCalledWith(null);

    fireEvent.click(screen.getByTestId('run.petition-edit'));
    fireEvent.click(screen.getByTestId('run.petition-cancel'));
    expect(onSetPetition).toHaveBeenCalledTimes(2);
  });

  it('an office that asks for no signatures has no petition', () => {
    const data = planOf(fixtures.runPlanOpen);
    draw(
      planWith(fixtures.runPlanOpen, {
        plan: {
          ...data.plan,
          signatures: { ...data.plan.signatures, required: { value: 0, meta: null } },
        },
      }),
    );
    expect(screen.queryByTestId('run.petition')).toBeNull();
    expect(screen.queryByRole('heading', { level: 2, name: 'Petition' })).toBeNull();
  });

  it('ended and offline lock writes', () => {
    const spies = {
      onToggleStep: vi.fn(),
      onSetPublic: vi.fn(),
      onSetNameInAlerts: vi.fn(),
      onSetPetition: vi.fn(),
      onSetFiled: vi.fn(),
      onWithdraw: vi.fn(),
      onChooseBallotLine: vi.fn(),
    };
    const pressEverything = (): void => {
      fireEvent.click(screen.getByTestId('run.step-file-paperwork-toggle'));
      fireEvent.click(screen.getByTestId('run.public-toggle'));
      fireEvent.click(screen.getByTestId('run.alerts-name-office'));
      fireEvent.click(screen.getByTestId('run.filed'));
      fireEvent.click(screen.getByTestId('run.withdraw'));
      fireEvent.click(screen.getByTestId('run.petition-edit'));
    };

    draw(planWith(fixtures.runPlanEnded, spies));
    expect(screen.getByText('This run has ended.')).toBeTruthy();
    expect(isDisabled(screen.getByTestId('run.public-toggle'))).toBe(true);
    expect(isDisabled(screen.getByTestId('run.alerts-name-office'))).toBe(true);
    expect(isDisabled(screen.getByTestId('run.filed'))).toBe(true);
    expect(isDisabled(screen.getByTestId('run.withdraw'))).toBe(true);
    expect(nameOf(screen.getByTestId('run.withdraw'))).toBe('Stop running');
    pressEverything();
    expect(screen.queryByTestId('run.petition-dialog')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();

    draw(planWith(fixtures.runPlanStale, spies));
    expect(screen.getByText(english('common:ui.offline'))).toBeTruthy();
    expect(isDisabled(screen.getByTestId('run.public-toggle'))).toBe(true);
    expect(isDisabled(screen.getByTestId('run.withdraw'))).toBe(true);
    expect(nameOf(screen.getByTestId('run.withdraw'))).toBe('Needs a connection');
    expect(nameOf(screen.getByTestId('run.petition-edit'))).toBe('Needs a connection');
    pressEverything();
    expect(screen.queryByTestId('run.petition-dialog')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    for (const spy of Object.values(spies)) {
      expect(spy).not.toHaveBeenCalled();
    }
    // What is only read still opens: a step's sheet.
    fireEvent.click(screen.getByTestId('run.step-file-paperwork'));
    expect(screen.getByTestId('run.step-sheet')).toBeTruthy();
  });

  it('not running', () => {
    const onRun = vi.fn();
    const vm = fixtures.runPlanNotRunning;
    if (vm.status !== 'ready' || vm.data.kind !== 'notRunning') {
      throw new Error('the fixture is running');
    }
    draw({ ...vm, data: { ...vm.data, actions: { ...vm.data.actions, onRun } } });
    expect(screen.getByText('You have not tapped Run for this office.')).toBeTruthy();
    const run = screen.getByTestId('run.not-running-run');
    expect(nameOf(run)).toBe('Run for this office');
    fireEvent.click(run);
    expect(onRun).toHaveBeenCalledTimes(1);
    const office = screen.getByTestId('run.not-running-office');
    expect(office.getAttribute('href')).toBe(OFFICE);
    // A line of words, and 44 to press, within the gap to the button over it.
    const reach = office.firstElementChild as HTMLElement;
    expect([reach.style.top, reach.style.bottom]).toEqual(['-11px', '-11px']);
    // Nothing else is on the page.
    expect(screen.queryByRole('heading', { level: 2, name: 'Steps' })).toBeNull();
    fireEvent.click(screen.getByTestId('run.close'));
    expect(routerCalls.at(-1)).toEqual({ op: 'dismissTo', path: OFFICE });
  });

  it('not found and errors', () => {
    draw(fixtures.runPlanNotFound);
    expect(
      within(screen.getByTestId('run.not-found')).getByText(english('office:notFound.title')),
    ).toBeTruthy();
    expect(screen.getByTestId('run.not-found-explore').getAttribute('href')).toBe('/explore');

    const onRetry = vi.fn();
    draw({ ...fixtures.runPlanError, onRetry });
    expect(screen.getByText(english('common:states.errorTitle'))).toBeTruthy();
    fireEvent.click(screen.getByTestId('run.retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    const onRetryOffline = vi.fn();
    draw({ ...fixtures.runPlanOffline, onRetry: onRetryOffline });
    expect(screen.getByText(english('common:states.offlineTitle'))).toBeTruthy();
    fireEvent.click(screen.getByTestId('run.retry'));
    expect(onRetryOffline).toHaveBeenCalledTimes(1);

    draw(fixtures.runPlanLoading);
    expect(screen.getByTestId('run.loading').children).toHaveLength(9);
  });

  it('notices', () => {
    draw(fixtures.runPlanDeadlinePassed);
    expect(screen.getByText('The filing deadline has passed.')).toBeTruthy();

    draw(fixtures.runPlanNoElection);
    expect(
      screen.getByText(
        "We don't know the next election date for this line yet. We are still looking for it.",
      ),
    ).toBeTruthy();
    expect(screen.queryByTestId('run.deadline-live')).toBeNull();

    // Of an office that is no longer listed none is looked for.
    const { declaration } = planOf(fixtures.runPlanNoElection);
    draw(
      planWith(fixtures.runPlanNoElection, {
        declaration: {
          ...declaration,
          office: { ...declaration.office, retiredAt: '2026-10-01T00:00:00.000Z' },
        },
      }),
    );
    expect(screen.getByTestId('run.notice-retired').textContent).toBe(
      'This office is no longer listed.',
    );
    expect(screen.queryByTestId('run.notice-no-election')).toBeNull();

    draw(fixtures.runPlanHidden);
    expect(screen.getByText('This listing was hidden by a moderator.')).toBeTruthy();

    // Once the government has ended nothing is left to plan: the notice, the office, the way to stop.
    draw(fixtures.runPlanGovernmentEnded);
    expect(screen.getByTestId('run.notice-government-ended').textContent).toMatch(
      /^This government ended on .+\. No one can run for this office\.$/u,
    );
    expect(screen.queryByTestId('run.notice-no-election')).toBeNull();
    expect(screen.getByTestId('run.office-link')).toBeTruthy();
    expect(screen.getByTestId('run.withdraw')).toBeTruthy();
    expect(screen.queryByTestId('run.filed')).toBeNull();
    expect(screen.queryByTestId('run.public')).toBeNull();
    expect(screen.queryByText('Confirm with the election office before you file.')).toBeNull();

    // While its last day is still to come the plan says that day, with its source.
    draw(fixtures.runPlanGovernmentEnds);
    expect(screen.getByTestId('run.notice-government-ends').textContent).toMatch(
      /^This government ends on [A-Z][a-z]+ \d+, \d{4}\./u,
    );
    expect(screen.getByTestId('run.notice-government-ends-source')).toBeTruthy();
    expect(screen.getByTestId('run.deadline-live')).toBeTruthy();
    expect(screen.queryByTestId('run.notice-no-election')).toBeNull();

    draw(fixtures.runPlanGovernmentEndsNoElection);
    expect(screen.getByTestId('run.notice-government-ends').textContent).toContain(
      'We know of no election for this line before then.',
    );
    expect(screen.queryByTestId('run.notice-no-election')).toBeNull();

    // An answer kept from before the day was sent says nothing of one.
    const older = planOf(fixtures.runPlanOpen);
    const { governmentEndsOn: _unsent, ...plan } = older.plan;
    draw(planWith(fixtures.runPlanOpen, { plan: plan as PlanData['plan'] }));
    expect(screen.queryByTestId('run.notice-government-ends')).toBeNull();

    draw(fixtures.runPlanConflict);
    const deadline = screen.getByTestId('run.deadline-live');
    expect(within(deadline).getByText(/^Two sources give different dates/u)).toBeTruthy();

    // A plan with nothing in its way says none of them.
    draw(fixtures.runPlanOpen);
    for (const key of ['ended', 'closed', 'no-election', 'hidden']) {
      expect(screen.queryByTestId(`run.notice-${key}`)).toBeNull();
    }
  });

  it('the deadline shows its date, its source and the caution', () => {
    draw(fixtures.runPlanOpen);
    const deadline = screen.getByTestId('run.deadline-live');
    expect(deadline.textContent).toContain(CAUTION);
    expect(screen.queryByTestId('run.sources-sheet')).toBeNull();
    fireEvent.click(screen.getByTestId('run.deadline-source'));
    const sheet = screen.getByTestId('run.sources-sheet');
    expect(sheet.textContent).toContain('Closes');
    expect(sheet.textContent).toContain(CAUTION);
    // The fee has the same sheet, with the fee's own source.
    draw(fixtures.runPlanOpen);
    fireEvent.click(screen.getByTestId('run.fee-source'));
    expect(screen.getByTestId('run.sources-sheet').textContent).toContain('Filing fee');
  });

  it("a holder's own dates", () => {
    const data = planOf(fixtures.runPlanOpen);
    const track: FilingTrack | null = data.plan.track;
    if (track === null) {
      throw new Error('the fixture has no track');
    }
    draw(
      planWith(fixtures.runPlanOpen, {
        plan: { ...data.plan, incumbentTrack: { ...track, feeCents: null } },
      }),
    );
    expect(
      screen.getByRole('heading', { level: 3, name: 'For the current officeholder' }),
    ).toBeTruthy();
    expect(screen.getByTestId('run.incumbent-closesOn').textContent).toContain('Closes');
    expect(screen.getByTestId('run.incumbent-feeCents').textContent).toContain('not known yet');
    draw(fixtures.runPlanOpen);
    expect(screen.queryByTestId('run.incumbent-closesOn')).toBeNull();
  });

  it('unknowns are words', () => {
    draw(fixtures.runPlanAllUnknown);
    expect(screen.getByTestId('run.deadline-live').textContent.toLowerCase()).toContain(
      'not known yet',
    );
    expect(screen.getByTestId('run.cost-fee').textContent).toContain('not known yet');
    expect(screen.getByTestId('run.petition').textContent.toLowerCase()).toContain('not known yet');
    const win = screen.getByTestId('run.win');
    expect(nameOf(win)).toBe('Votes to win not known yet.');
    expect(win.textContent).toContain('not known yet');
    // No zero stands in for a value nobody knows.
    expect(win.textContent).not.toMatch(/\d/u);
    expect(screen.getByTestId('run.cost-fee').textContent).not.toMatch(/\d/u);
    expect(screen.getByTestId('run.cost-time').textContent).not.toMatch(/\b0\b/u);
    expect(screen.queryByTestId('run.fee-source')).toBeNull();
  });

  it('an unknown deadline says not known yet once', () => {
    draw(fixtures.runPlanAllUnknown);
    const block = screen.getByTestId('run.deadline-live');
    // The field's name heads the block, the tag under it says what is true of it, and the caution
    // stays with it.
    expect(block.textContent.startsWith('Filing deadline')).toBe(true);
    expect(block.textContent.toLowerCase().split('not known yet')).toHaveLength(2);
    expect(block.textContent).toContain(english('common:confirmBeforeFiling'));
    expect(block.textContent).not.toMatch(/\d/u);
    // A date that is known keeps the headline that counts to it.
    draw(fixtures.runPlanOpen);
    expect(screen.getByTestId('run.deadline-live').textContent).toMatch(
      /Filing closes in \d+ days/u,
    );
  });

  it("the office's name is a target of 44 points", () => {
    draw(fixtures.runPlanOpen);
    const link = screen.getByTestId('run.office-link');
    expect(link.getAttribute('role') ?? link.tagName.toLowerCase()).toMatch(/^(link|a)$/u);
    const box = link.querySelector<HTMLElement>('[style*="min-height"]');
    expect(Number.parseFloat(box?.style.minHeight ?? '0')).toBeGreaterThanOrEqual(size.target);
  });

  it('votes to win and its source', () => {
    const onOpenSource = vi.fn();
    draw(planWith(fixtures.runPlanOpen, { onOpenSource }));
    const source = screen.getByTestId('run.win-source');
    expect(source.getAttribute('role')).toBe('button');
    expect(nameOf(source)).toMatch(/^example\.test\. Checked .+\.$/u);
    expect(nameOf(source)).not.toMatch(/confidence/iu);
    fireEvent.click(source);
    expect(onOpenSource).toHaveBeenCalledTimes(1);
    expect(onOpenSource).toHaveBeenCalledWith('https://example.test/elections');
    expect(screen.queryByTestId('run.sources-sheet')).toBeNull();
    expect(nameOf(screen.getByTestId('run.win'))).toBe('2,100 votes to win.');
    expect(screen.getByTestId('run.win-range').textContent).toBe('Likely between 1,800 and 2,500');

    draw(fixtures.runPlanNotOpen);
    expect(nameOf(screen.getByTestId('run.win'))).toBe('About 2,100 votes to win.');
    expect(screen.getByTestId('run.win').textContent).toContain('about');
    expect(screen.getByTestId('run.win-range')).toBeTruthy();
    expect(screen.queryByTestId('run.win-source')).toBeNull();

    draw(fixtures.runPlanAllUnknown);
    expect(screen.getByTestId('run.win').textContent).toContain('not known yet');
    expect(screen.queryByTestId('run.win-source')).toBeNull();
  });

  it('the cost to run', () => {
    draw(fixtures.runPlanOpen);
    expect(screen.getByTestId('run.cost-fee').textContent).toContain('$25');
    expect(screen.getByTestId('run.cost-time').textContent).toContain('about 120 hours');
    expect(screen.getByTestId('run.cost-estimate').textContent).toContain('about $1,500');
    expect(screen.getByTestId('run.cost-notarization').textContent).toContain('$10');
    expect(screen.queryByTestId('run.cost-notices')).toBeNull();
    expect(screen.getByText('Campaign funds can pay for childcare.')).toBeTruthy();
    expect(screen.getByText('ZZ Fixture Code 1-1')).toBeTruthy();
  });

  it('keeps fees and citations visible while estimates and longer training lists open on demand', () => {
    const { plan } = planOf(fixtures.runPlanOpen);
    const onOpenSource = vi.fn();
    const first = plan.trainingLinks[0];
    if (first === undefined) throw new Error('missing training fixture');
    draw(
      planWith(fixtures.runPlanOpen, {
        onOpenSource,
        plan: {
          ...plan,
          costToRun: {
            ...plan.costToRun,
            effort: {
              hours: 120,
              costCents: 150000,
              assumptions: [{ key: 'paperwork_hours', value: 12, unit: 'hours' }],
            },
          },
          trainingLinks: [first, { ...first, name: 'Second' }, { ...first, name: 'Third' }],
        },
      }),
    );
    const details = screen.getByTestId('run.estimate-details');
    expect(screen.queryByText('12 hours of filing and paperwork')).toBeNull();
    expect(screen.getByTestId('run.cost-fee').textContent).toContain('$25');
    expect(screen.getByText('ZZ Fixture Code 1-1')).toBeTruthy();
    fireEvent.click(details);
    expect(screen.getByText('12 hours of filing and paperwork')).toBeTruthy();
    fireEvent.click(details);
    expect(screen.queryByText('12 hours of filing and paperwork')).toBeNull();
    expect(screen.getByTestId('run.training-1')).toBeTruthy();
    expect(screen.queryByTestId('run.training-2')).toBeNull();
    fireEvent.click(screen.getByTestId('run.training-more'));
    expect(onOpenSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('run.training-2'));
    expect(onOpenSource).toHaveBeenCalledWith(first.url);
  });

  it('training only with links', () => {
    const onOpenSource = vi.fn();
    draw(planWith(fixtures.runPlanOpen, { onOpenSource }));
    const row = screen.getByTestId('run.training-0');
    expect(nameOf(row)).toContain('Fixture Candidate School');
    expect(row.textContent).toContain('ZZ · Free');
    fireEvent.click(row);
    expect(onOpenSource).toHaveBeenCalledWith('https://example.test/training');

    draw(fixtures.runPlanSoon);
    expect(screen.queryByTestId('run.training-0')).toBeNull();
    expect(screen.queryByRole('heading', { level: 2, name: 'Training' })).toBeNull();
  });

  it('renders the survey fixtures', () => {
    for (const [width, height] of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(width, height);
      for (const vm of [fixtures.runPlanFiledSurvey, fixtures.runPlanClaimApproved]) {
        draw(vm);
        // The question stands over the plan, once, with its way out and its two answers.
        const dialog = screen.getByTestId('run.survey-dialog');
        expect(screen.getAllByTestId('run.survey-dialog')).toEqual([dialog]);
        expect(dialog.getAttribute('role')).toBe('dialog');
        expect(within(dialog).getByRole('heading').textContent).toMatch(
          /^Did you file using .+\?$/u,
        );
        expect(
          within(dialog)
            .getAllByRole('button')
            .map((button) => button.getAttribute('data-testid')),
        ).toEqual(['run.survey-skip', 'run.survey-no', 'run.survey-yes']);
        expect(screen.getByTestId('run.sheet')).toBeTruthy();
      }
      draw(fixtures.runPlanOpen);
      expect(screen.queryByTestId('run.survey-dialog')).toBeNull();
      // A plan whose question is closed draws none either.
      draw(planWith(fixtures.runPlanOpen, { filedSurvey: { open: false, onAnswer: vi.fn() } }));
      expect(screen.queryByTestId('run.survey-dialog')).toBeNull();
      // Nobody who is not running is asked.
      draw(fixtures.runPlanNotRunning);
      expect(screen.queryByTestId('run.survey-dialog')).toBeNull();
    }
  });

  it('the filing question hands each answer to the plan', () => {
    const pressEscape = (): void => {
      fireEvent.keyDown(document, { key: 'Escape' });
      fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    };
    const answers = [
      ['run.survey-yes', 'yes'],
      ['run.survey-no', 'no'],
      ['run.survey-skip', null],
      [null, null],
    ] as const;
    for (const [button, answer] of answers) {
      const onAnswer = vi.fn();
      const onSetFiled = vi.fn();
      draw(
        planWith(fixtures.runPlanClaimApproved, {
          filedSurvey: { open: true, onAnswer },
          onSetFiled,
        }),
      );
      if (button === null) {
        pressEscape();
      } else {
        fireEvent.click(screen.getByTestId(button));
      }
      expect(onAnswer.mock.calls, String(button)).toEqual([[answer]]);
      // Marking the plan filed is the view-model's to do: the dialog writes nothing itself.
      expect(onSetFiled, String(button)).not.toHaveBeenCalled();
      expect(toasts.shown, String(button)).toEqual([]);
    }
    // After "I filed" the box reads ticked behind the question; after a claim it is not yet.
    draw(fixtures.runPlanFiledSurvey);
    expect(screen.getByTestId('run.filed').getAttribute('aria-checked')).toBe('true');
    draw(fixtures.runPlanClaimApproved);
    expect(screen.getByTestId('run.filed').getAttribute('aria-checked')).toBe('false');
  });

  it('Escape closes each sheet and dialog', { timeout: 15_000 }, () => {
    vi.useFakeTimers();
    const settle = (): void => {
      act(() => {
        vi.advanceTimersByTime(motion.duration.sheet + motion.duration.fade);
      });
    };
    const pressEscape = (): void => {
      fireEvent.keyDown(document, { key: 'Escape' });
      fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    };
    const onWithdraw = vi.fn();
    const onSetPublic = vi.fn();
    for (const [width, height] of [COMPACT, MEDIUM]) {
      setViewport(width, height);
      draw(planWith(fixtures.runPlanOpen, { onWithdraw, onSetPublic }));
      const layers = [
        ['run.step-file-paperwork', 'run.step-sheet'],
        ['run.eligibility-0', 'run.eligibility-sheet'],
        ['run.deadline-source', 'run.sources-sheet'],
        ['run.public-toggle', 'run.public-dialog'],
        ['run.withdraw', 'run.withdraw-dialog'],
        ['run.petition-edit', 'run.petition-dialog'],
      ] as const;
      for (const [opener, layer] of layers) {
        fireEvent.click(screen.getByTestId(opener));
        expect(screen.getByTestId(layer), layer).toBeTruthy();
        pressEscape();
        settle();
        expect(screen.queryByTestId(layer), layer).toBeNull();
      }
    }
    expect(onWithdraw).not.toHaveBeenCalled();
    expect(onSetPublic).not.toHaveBeenCalled();

    // The form sheet is the view-model's to close.
    const onClose = vi.fn();
    draw(fillWith(fixtures.runPlanFill, { onClose }));
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('reduced motion', { timeout: 30_000 }, () => {
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm, { reducedMotion: true });
      expect(screen.getByTestId('run.sheet'), name).toBeTruthy();
      for (const part of root.querySelectorAll<HTMLElement>('*')) {
        expect(part.style.animationName, name).toBe('');
      }
    }
  });
});

describe('a window that changes its width', () => {
  const PLAN = `${OFFICE}/run`;
  const LANDSCAPE = [844, 390] as const;
  /** A phone turned and turned back, and a wide window narrowed and widened again. */
  const TURNS = {
    'a phone turned': [COMPACT, LANDSCAPE, COMPACT],
    'a window narrowed': [EXPANDED, COMPACT, EXPANDED],
    'a phone opened out': [COMPACT, EXPANDED, MEDIUM],
  } as const;
  const WAYS = Object.entries(TURNS).flatMap(([turn, sizes]) =>
    (['transparentModal', 'formSheet'] as const).map((route) => ({ turn, sizes, route })),
  );

  const settle = (ms = 2000): void => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };
  /** Draws the plan at the first size, and gives back what turns it through the others. */
  const opened = (
    vm: RunPlanViewModel,
    [first, ...rest]: readonly (readonly [number, number])[],
  ): (() => Generator<string>) => {
    setViewport(...(first ?? COMPACT));
    draw(vm);
    settle();
    return function* turned() {
      for (const viewport of rest) {
        setViewport(viewport[0], viewport[1]);
        settle();
        yield `at ${String(viewport[0])}`;
      }
    };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    resetNudgeVisitForTests();
  });

  afterEach(() => {
    cleanup();
    linksFake.reset();
    resetNudgeVisitForTests();
    setViewerPresence('unknown');
  });

  describe.each(WAYS)('$turn, the route a $route', ({ sizes, route }) => {
    beforeEach(() => {
      linksFake.setRouteSheet(route);
    });

    it('keeps the form with what was typed, and the focus in the field', () => {
      const turned = opened(fixtures.runPlanFill, sizes);
      const field = screen.getByTestId<HTMLInputElement>('run.fill-field-address');
      fireEvent.change(field, { target: { value: MARKER } });
      act(() => {
        field.focus();
      });
      for (const where of turned()) {
        expect(screen.getByTestId('run.fill-field-address'), where).toBe(field);
        expect(field.value, where).toBe(MARKER);
        expect(document.activeElement, where).toBe(field);
      }
    });

    it('keeps the answers to the rules, and the sheet of one that is open', () => {
      const turned = opened(fixtures.runPlanOpen, sizes);
      fireEvent.click(screen.getByTestId('run.eligibility-0'));
      fireEvent.click(screen.getByTestId('run.eligibility-answer-meets'));
      settle();
      fireEvent.click(screen.getByTestId('run.eligibility-1'));
      const sheet = screen.getByTestId('run.eligibility-sheet');
      for (const where of turned()) {
        expect(nameOf(screen.getByTestId('run.eligibility-0')), where).toContain(
          'You said you meet this',
        );
        expect(screen.getByTestId('run.eligibility-sheet'), where).toBe(sheet);
      }
    });

    it('keeps a signature count that is being typed', () => {
      const turned = opened(fixtures.runPlanOpen, sizes);
      fireEvent.click(screen.getByTestId('run.petition-edit'));
      settle();
      const field = screen.getByTestId<HTMLInputElement>('run.petition-field');
      fireEvent.change(field, { target: { value: '70' } });
      act(() => {
        field.focus();
      });
      for (const where of turned()) {
        expect(screen.getByTestId('run.petition-field'), where).toBe(field);
        expect(field.value, where).toBe('70');
        expect(document.activeElement, where).toBe(field);
      }
    });

    it('keeps an open question, and what it asks is still answered once', () => {
      const onWithdraw = vi.fn();
      const turned = opened(planWith(fixtures.runPlanOpen, { onWithdraw }), sizes);
      fireEvent.click(screen.getByTestId('run.withdraw'));
      settle();
      const confirm = screen.getByTestId('run.withdraw-confirm');
      for (const where of turned()) {
        expect(screen.getByTestId('run.withdraw-confirm'), where).toBe(confirm);
      }
      fireEvent.click(confirm);
      expect(onWithdraw).toHaveBeenCalledTimes(1);

      const again = opened(fixtures.runPlanOpen, sizes);
      fireEvent.click(screen.getByTestId('run.public-toggle'));
      settle();
      for (const where of again()) {
        expect(screen.queryByTestId('run.public-confirm'), where).not.toBeNull();
      }
    });

    it('keeps the filing question', () => {
      const onAnswer = vi.fn();
      const turned = opened(
        planWith(fixtures.runPlanClaimApproved, { filedSurvey: { open: true, onAnswer } }),
        sizes,
      );
      const question = screen.getAllByRole('dialog').at(-1);
      for (const where of turned()) {
        expect(screen.getAllByRole('dialog').at(-1), where).toBe(question);
      }
      expect(onAnswer).not.toHaveBeenCalled();
    });

    it("keeps the checklist's filter and a step's open sheet", () => {
      const turned = opened(fixtures.runPlanSoon, sizes);
      fireEvent.click(screen.getByTestId('run.filter-steps'));
      expect(screen.queryByTestId('run.step-check-eligibility')).toBeNull();
      fireEvent.click(screen.getByTestId('run.step-collect-signatures'));
      const sheet = screen.getByTestId('run.step-sheet');
      for (const where of turned()) {
        expect(screen.queryByTestId('run.step-check-eligibility'), where).toBeNull();
        expect(screen.getByTestId('run.step-sheet'), where).toBe(sheet);
      }
    });

    it('keeps its place in the page', () => {
      const turned = opened(fixtures.runPlanOpen, sizes);
      const area = screen.getByTestId('run.sheet-scroll');
      area.scrollTop = 640;
      const link = screen.getByTestId('run.withdraw');
      act(() => {
        link.focus();
      });
      for (const where of turned()) {
        expect(screen.getByTestId('run.sheet-scroll'), where).toBe(area);
        expect(area.scrollTop, where).toBe(640);
        expect(document.activeElement, where).toBe(link);
      }
    });

    it('keeps the nudge it shows, which counts once', () => {
      linksFake.appPromotionSupported = true;
      setViewerPresence('signedIn');
      storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
      setRoute(PLAN);
      requestNudge('after_run', PLAN);
      const turned = opened(fixtures.runPlanWeb, sizes);
      const nudge = screen.getByTestId('nudge.after_run');
      for (const where of turned()) {
        expect(screen.getByTestId('nudge.after_run'), where).toBe(nudge);
      }
    });

    it('says once that the dates are in the calendar', () => {
      const turned = opened(fixtures.runPlanCalendarAdded, sizes);
      const said = (): number =>
        toasts.shown.filter(({ testID }) => testID === 'run.calendar-added').length;
      expect(said()).toBe(1);
      for (const where of turned()) {
        expect(said(), where).toBe(1);
      }
    });
  });

  it('the web draws the sheet on a phone and the page wider, round the same plan', () => {
    linksFake.setRouteSheet('transparentModal');
    setCanGoBack(true);
    const turned = opened(fixtures.runPlanOpen, [COMPACT, LANDSCAPE, COMPACT]);
    const plan = screen.getByTestId('run.sheet');
    const sheets = (): number => screen.queryAllByRole('dialog', { name: 'Your run plan' }).length;
    expect(sheets()).toBe(1);
    const seen: number[] = [];
    for (const where of turned()) {
      expect(screen.getByTestId('run.sheet'), where).toBe(plan);
      seen.push(sheets());
      expect(screen.queryAllByTestId('run.route-sheet-scrim'), where).toHaveLength(sheets());
      expect(screen.queryAllByTestId('run.route-sheet-grabber'), where).toHaveLength(sheets());
      expect(screen.queryAllByTestId('run.close'), where).toHaveLength(sheets());
    }
    expect(seen).toEqual([0, 1]);
    // Turned back, it closes as a sheet does.
    fireEvent.click(screen.getByTestId('run.close'));
    expect(routerCalls).toEqual([]);
    settle(motion.duration.sheet);
    expect(routerCalls).toEqual([{ op: 'back', path: null }]);
  });
});

describe('the nudge after Run', () => {
  const NUDGE = 'nudge.after_run';
  const PLAN = `${OFFICE}/run`;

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
    setRoute(PLAN);
  });

  afterEach(() => {
    cleanup();
    resetNudgeVisitForTests();
    setViewerPresence('unknown');
  });

  it('web: the run nudge leads block 4', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      resetNudgeVisitForTests();
      setViewport(viewport[0], viewport[1]);
      requestNudge('after_run', PLAN);
      draw(fixtures.runPlanWeb);
      const where = String(viewport[0]);
      const nudge = screen.getByTestId(NUDGE);
      const row = screen.getByTestId('run.alerts-email');
      expect(screen.getAllByTestId(NUDGE), where).toHaveLength(1);
      expect(precedes(nudge, row), where).toBe(true);
      // Both stand in the block of the alerts: one stack of two, the nudge first, and no more.
      let block: HTMLElement | null = nudge.parentElement;
      while (block !== null && !block.contains(row)) {
        block = block.parentElement;
      }
      expect(block?.children, where).toHaveLength(2);
      expect(block?.children[0]?.contains(nudge), where).toBe(true);
      expect(block?.children[1]?.contains(row), where).toBe(true);
      // The block stays in the plan's column: at the widest only the calendar stands beside it.
      expect(precedes(screen.getByTestId('run.office-link'), nudge), where).toBe(true);
      // One sentence and two buttons, each named; the row under it still leads to the settings.
      expect(within(nudge).getByText('Get deadline alerts on your phone.'), where).toBeTruthy();
      expect(within(nudge).getByRole('button', { name: 'Get the app' }), where).toBeTruthy();
      expect(nameOf(within(nudge).getByTestId('nudge.dismiss')), where).toBe('Close');
      expect(row.getAttribute('href'), where).toBe('/settings/notifications');
      for (const control of controls()) {
        expect(nameOf(control), where).not.toBe('');
        expect(control.getAttribute('data-testid') ?? '', where).not.toBe('');
      }
    }
  });

  it('web: no request, no nudge', () => {
    draw(fixtures.runPlanWeb);
    expect(nudges()).toEqual([]);
    // The block holds the row and nothing else that is drawn.
    const row = screen.getByTestId('run.alerts-email');
    expect(row.parentElement?.children).toHaveLength(1);
  });

  it('phones: no slot', () => {
    linksFake.appPromotionSupported = false;
    requestNudge('after_run', PLAN);
    draw(fixtures.runPlanPushOffer);
    expect(nudges()).toEqual([]);
    expect(screen.getByText(english('run:alerts.offer'))).toBeTruthy();
    expect(screen.getByTestId('run.push-enable')).toBeTruthy();
    // A phone's block holds no slot at all, whatever the registry would answer.
    linksFake.appPromotionSupported = true;
    requestNudge('after_run', PLAN);
    draw(fixtures.runPlanPushOffer);
    expect(nudges()).toEqual([]);
    expect(screen.getByTestId('run.push-enable')).toBeTruthy();
    draw(fixtures.runPlanPushBlocked);
    expect(nudges()).toEqual([]);
    expect(screen.getByTestId('run.push-settings')).toBeTruthy();
  });

  it('not running: no slot', () => {
    requestNudge('after_run', PLAN);
    draw(fixtures.runPlanNotRunning);
    expect(nudges()).toEqual([]);
    expect(screen.queryByTestId('run.alerts-email')).toBeNull();
  });
});
