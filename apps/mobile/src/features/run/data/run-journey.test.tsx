import type { OfficeSummary } from '@citizenrun/shared';
import { motion } from '@citizenrun/shared';
import { getGetOfficeQueryKey } from '@citizenrun/shared/api';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRunOffice } from '@/features/office';
import { RunHost } from '@/features/run/root';
import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import { resetPendingAction, takePendingAction } from '@/lib/pending-action';
import { resetRunMoment, runMoment } from '@/lib/run-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { hapticsFake } from '@/test/platform/haptics';
import { linksFake } from '@/test/platform/links';
import { queryClientFake } from '@/test/platform/query-client';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock, routerCalls, setRoute } from '@/test/router-mock';
import { finishSignIn } from '@/test/run';
import { Button } from '@/ui/components/button';
import { DEAF_MS } from '@/ui/components/run-press';
import { ToastHost } from '@/ui/components/toast';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

const OFFICE: OfficeSummary = fixtureOfficeSummary();
const PAGE = `/office/${OFFICE.slug}`;
const PLAN = `${PAGE}/run`;
const RUN_PATH = `/v1/offices/${OFFICE.id}/run`;
const DETAIL = fixtureDeclarationDetail(OFFICE);

let stub: ApiStub;

/** A page with one Run button, as every page with one is made, over the host. */
function Page({ office, openPlan }: { office: OfficeSummary; openPlan: boolean }): JSX.Element {
  const { run } = useRunOffice();
  return (
    <Button
      variant="run"
      label="Run for this office"
      testID="page.run"
      onPress={() => {
        run(office, { openPlan });
      }}
    />
  );
}

function mount(
  options: RenderWithProvidersOptions & { office?: OfficeSummary; openPlan?: boolean } = {},
): void {
  const { office = OFFICE, openPlan = true, ...rest } = options;
  renderWithProviders(
    <QueryClientProvider client={queryClient.get()}>
      <ToastHost>
        <Page office={office} openPlan={openPlan} />
        <RunHost />
      </ToastHost>
    </QueryClientProvider>,
    rest,
  );
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
  });
  setViewport(1440, 900);
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  setRoute(PAGE);
  trackCurrentPath(PAGE);
  setSessionPresence('present');
});

afterEach(() => {
  act(() => {
    resetRunMoment();
  });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  takePendingAction();
  resetPendingAction();
  resetSessionPresence();
  resetNavigationState();
  resetRouterMock();
});

/** Moves the clock, and lets the code and the answers that wait on it arrive. */
async function pass(ms = 0): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(round === 0 ? ms : 0);
    });
  }
}

function answer(reply: StubReply): void {
  stub.use([{ method: 'POST', path: RUN_PATH, reply }]);
}

function sent(): number {
  return stub.requests.filter((request) => request.path === RUN_PATH).length;
}

/**
 * Lets the question open and hear presses. Its code comes first: the file's first question loads it,
 * and the time in which a press does not count starts only once the question stands.
 */
async function letQuestionOpen(): Promise<void> {
  await pass();
  // Two frames: the question is laid out, then it is there and the focus is on its yes.
  await pass(DEAF_MS);
}

async function pressRun(): Promise<void> {
  screen.getByTestId('page.run').focus();
  fireEvent.click(screen.getByTestId('page.run'));
  await letQuestionOpen();
}

/** The same test from the start, on a new page. */
function startAgain(): void {
  cleanup();
  resetRunMoment();
}

const question = (): HTMLElement | null => screen.queryByTestId('run.question');
const celebration = (): HTMLElement | null => screen.queryByTestId('run.celebration');
const yes = (): HTMLElement => screen.getByTestId('run.question-yes');

async function sayYes(): Promise<void> {
  fireEvent.click(yes());
  await pass(motion.duration.sheet);
}

describe('the question', () => {
  it('shows the office, what a yes means and the closing day, and sends nothing', async () => {
    mount();
    expect(question()).toBeNull();
    await pressRun();
    const text = question()?.textContent ?? '';
    expect(text).toContain(OFFICE.title);
    expect(text).toContain('Run for this office?');
    expect(text).toContain('run plan');
    expect(text).toContain('Only you see it');
    expect(text).toContain('You file with the election office yourself');
    expect(text).not.toContain('!');
    expect(sent()).toBe(0);
  });

  it('names the closing day only where it is known and still to come', async () => {
    const deadline = OFFICE.filingDeadline;
    if (deadline === null) throw new Error('the fixture has a deadline');
    const open: OfficeSummary = {
      ...OFFICE,
      filingStatus: 'open',
      filingDeadline: { ...deadline, date: '2099-11-27' },
    };
    mount({ office: open });
    await pressRun();
    expect(screen.getByTestId('run.question-closes').textContent).toBe(
      'Filing closes Nov 27, 2099',
    );
    startAgain();
    mount({ office: { ...open, filingDeadline: null, filingStatus: 'dates_not_known' } });
    await pressRun();
    expect(question()).not.toBeNull();
    expect(screen.queryByTestId('run.question-closes')).toBeNull();
  });

  it('closes by Not now, Esc and a press outside, gives the focus back, and opens again', async () => {
    mount();
    const ways = [
      () => fireEvent.click(screen.getByTestId('run.question-no')),
      () => fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' }),
      () => fireEvent.click(screen.getByTestId('run.question-scrim')),
    ];
    for (const way of ways) {
      await pressRun();
      expect(question()).not.toBeNull();
      way();
      await pass(motion.duration.sheet);
      expect(question()).toBeNull();
      expect(document.activeElement).toBe(screen.getByTestId('page.run'));
    }
    expect(sent()).toBe(0);
    expect(routerCalls).toEqual([]);
  });

  it.each([
    ['a dialog', 1440],
    ['a sheet', 390],
  ])('starts the focus on the yes in %s, so Enter confirms', async (_form, width) => {
    setViewport(width, 844);
    mount();
    await pressRun();
    expect(document.activeElement).toBe(yes());
  });

  it('two quick presses send one request, and the yes shows the wait', async () => {
    answer({ kind: 'hang' });
    mount();
    await pressRun();
    fireEvent.click(yes());
    fireEvent.click(yes());
    await pass();
    expect(sent()).toBe(1);
    expect(yes().getAttribute('aria-busy')).toBe('true');
    // It stays while the server is asked.
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    await pass(motion.duration.sheet);
    expect(question()).not.toBeNull();
    expect(screen.queryByTestId('run.question-scrim')).toBeNull();
    expect(celebration()).toBeNull();
  });

  it('says a failure in place, and the same press tries again', async () => {
    answer({ kind: 'network_error' });
    mount();
    await pressRun();
    await sayYes();
    expect(screen.getByTestId('run.question-failure').textContent).toContain(
      "We don't know yet if your run started. Try again.",
    );
    expect(yes().textContent).toBe('Try again');
    expect(document.activeElement).toBe(yes());
    expect(celebration()).toBeNull();
    expect(hapticsFake.calls).toEqual([]);

    answer(json(201, DETAIL));
    await sayYes();
    expect(sent()).toBe(2);
    expect(question()).toBeNull();
    expect(celebration()).not.toBeNull();
  });

  it('offline says so and sends nothing', async () => {
    answer(json(201, DETAIL));
    mount();
    act(() => {
      queryClientFake.setOnline(false);
    });
    await pressRun();
    await sayYes();
    expect(screen.getByTestId('run.question-failure').textContent).toContain('No connection');
    expect(sent()).toBe(0);
    act(() => {
      queryClientFake.setOnline(true);
    });
    await sayYes();
    expect(sent()).toBe(1);
  });

  it('a refusal that pressing again cannot change offers only the way out', async () => {
    answer(apiError(422, 'office_retired'));
    mount();
    await pressRun();
    await sayYes();
    expect(screen.getByTestId('run.question-failure').textContent).toContain('no longer listed');
    expect(screen.queryByTestId('run.question-yes')).toBeNull();
    fireEvent.click(screen.getByTestId('run.question-no'));
    await pass(motion.duration.sheet);
    expect(question()).toBeNull();
  });

  it('never asks about an office the person runs for', async () => {
    mount({ office: { ...OFFICE, viewer: { ...OFFICE.viewer, running: true } } });
    await pressRun();
    expect(question()).toBeNull();
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
  });

  it('goes with its page and with the session', async () => {
    mount();
    await pressRun();
    act(() => {
      setRoute('/explore');
    });
    await pass(motion.duration.sheet);
    expect(question()).toBeNull();
    expect(runMoment()).toBeNull();

    act(() => {
      setRoute(PAGE);
    });
    await pressRun();
    act(() => {
      setSessionPresence('absent');
    });
    await pass(motion.duration.sheet);
    expect(question()).toBeNull();
    expect(runMoment()).toBeNull();
  });
});

describe('a visitor', () => {
  it('is asked for the account first and the question once, and nothing runs without it', async () => {
    setSessionPresence('absent');
    mount();
    await pressRun();
    expect(question()).toBeNull();
    expect(routerCalls).toEqual([{ op: 'push', path: `/sign-in?next=%2Foffice%2F${OFFICE.slug}` }]);

    // The sign-in lands on the office again.
    answer(json(201, DETAIL));
    stub.use([
      { method: 'GET', path: `/v1/offices/${OFFICE.slug}`, reply: json(200, OFFICE) },
      { method: 'POST', path: RUN_PATH, reply: json(201, DETAIL) },
    ]);
    act(() => {
      setRoute(PAGE);
      trackCurrentPath(PAGE);
      setSessionPresence('present');
    });
    routerCalls.length = 0;
    await finishSignIn();
    await letQuestionOpen();
    expect(question()).not.toBeNull();
    expect(sent()).toBe(0);
    expect(routerCalls).toEqual([]);

    await sayYes();
    expect(sent()).toBe(1);
    await pass(motion.duration.celebrationHold);
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    expect(question()).toBeNull();
    expect(runMoment()).toBeNull();
  });
});

describe('the celebration', () => {
  async function celebrate(options: Parameters<typeof mount>[0] = {}): Promise<void> {
    answer(json(201, DETAIL));
    queryClient.get().setQueryData(getGetOfficeQueryKey(OFFICE.slug), OFFICE);
    mount(options);
    await pressRun();
    await sayYes();
  }

  it('comes after the yes of the server, says it, and leaves by itself to the plan', async () => {
    await celebrate();
    expect(question()).toBeNull();
    expect(celebration()?.textContent).toContain("You're running.");
    expect(celebration()?.textContent).toContain(OFFICE.title);
    expect(hapticsFake.calls).toEqual([{ method: 'notify', kind: 'success' }]);
    expect(routerCalls).toEqual([]);
    // The focus is back where it was: nothing here holds it.
    expect(document.activeElement).toBe(screen.getByTestId('page.run'));

    await pass(motion.duration.sheet);
    expect(screen.getByTestId('run.celebration-said').textContent).toContain(
      `You're running for ${OFFICE.title}.`,
    );
    await pass(motion.duration.celebrationHold);
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    await pass(motion.duration.fade);
    expect(celebration()).toBeNull();
  });

  it('leaves at a press, and opens the plan once', async () => {
    await celebrate();
    // The yes pressed twice is not a press on what came after it.
    fireEvent.click(screen.getByTestId('run.celebration-close'));
    expect(routerCalls).toEqual([]);
    await pass(motion.duration.sheet);
    fireEvent.click(screen.getByTestId('run.celebration-close'));
    fireEvent.click(screen.getByTestId('run.celebration-close'));
    await pass(motion.duration.celebrationHold);
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
  });

  it.each(['Escape', 'Enter', 'a'])('leaves at the key %s', async (key) => {
    await celebrate();
    await pass(motion.duration.sheet);
    const usedUp = vi.fn();
    const down = (name: string): void => {
      act(() => {
        linksFake.emitKey({
          key: name,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          inTextField: false,
          preventDefault: usedUp,
        });
      });
    };
    down('Shift');
    expect(routerCalls).toEqual([]);
    down(key);
    // The button the focus is back on does not hear it too.
    expect(usedUp).toHaveBeenCalledOnce();
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
  });

  it("leaves at a phone's Back, and keeps the page", async () => {
    linksFake.setKeysSupported(false);
    await celebrate();
    await pass(motion.duration.sheet);
    act(() => {
      expect(linksFake.pressBack()).toBe(true);
    });
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
  });

  it('on the plan itself it leaves the page as it is', async () => {
    await celebrate({ openPlan: false });
    // What comes next is told only to a screen reader.
    expect(celebration()?.textContent).not.toContain('Your run plan is ready.');
    await pass(motion.duration.sheet);
    expect(screen.getByTestId('run.celebration-said').textContent).toContain(
      'Your run plan is ready.',
    );
    await pass(motion.duration.celebrationHold);
    await pass(motion.duration.fade);
    expect(celebration()).toBeNull();
    expect(routerCalls).toEqual([]);
  });

  it('under reduced motion it stands without its shapes, and leaves in the same time', async () => {
    await celebrate();
    const moving = celebration()?.childElementCount ?? 0;
    startAgain();
    await celebrate({ reducedMotion: true });
    const still = celebration()?.childElementCount ?? 0;
    expect(moving - still).toBe(40);
    expect(still).toBe(3);
    await pass(motion.duration.celebrationHold);
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
  });
});
