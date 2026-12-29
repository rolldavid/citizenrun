import type { DeclarationView, OfficeSummary } from '@citizenrun/shared';
import {
  getGetOfficeQueryKey,
  getListMyDeclarationsInfiniteQueryKey,
  getListMyDeclarationsQueryKey,
} from '@citizenrun/shared/api';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRunOffice } from '@/features/office';
import { RunHost } from '@/features/run/root';
import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import { resetPendingAction, takePendingAction } from '@/lib/pending-action';
import { askToRun, resetRunMoment, runMoment } from '@/lib/run-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { queryClient } from '@/platform/query-client';
import { session } from '@/platform/session';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { calendarFake } from '@/test/platform/calendar';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, routerCalls, setRoute } from '@/test/router-mock';
import { finishSignIn } from '@/test/run';
import { Button } from '@/ui/components/button';
import { DEAF_MS } from '@/ui/components/run-press';
import { ToastHost } from '@/ui/components/toast';
import { motion } from '@/ui/motion';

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
const MINE_PATH = '/v1/me/declarations';
const DETAIL = fixtureDeclarationDetail(OFFICE);
/** Longer than a press waits for the person's runs. */
const PAST_THE_WAIT_MS = 1000;

function idOf(index: number): string {
  return `01890000-0000-7000-8000-0000000007${String(index).padStart(2, '0')}`;
}

/** An open run for an office of its own. */
function runOf(
  index: number,
  title: string,
  extra: Partial<DeclarationView> = {},
): DeclarationView {
  const office = fixtureOfficeSummary({
    id: `01890000-0000-7000-8000-0000000008${String(index).padStart(2, '0')}`,
    slug: `zz-fixture-run-${String(index)}`,
    title,
    nextElection: null,
    filingDeadline: null,
    filingStatus: 'dates_not_known',
  });
  return { ...fixtureDeclarationDetail(office, idOf(index)).declaration, ...extra };
}

const LATER = runOf(1, 'City Clerk', { electionDate: '2099-11-03', stepsDone: 2 });
const UNKNOWN = runOf(2, 'County Coroner', { isPublic: true, publicListed: true });
const OVER = runOf(3, 'School Board Member', { electionDate: '2020-11-03', filed: true });
const THREE = [UNKNOWN, LATER, OVER];

let stub: ApiStub;
let mine: readonly DeclarationView[] = [];
let mineReply: () => StubReply;
let runReply: (request: RecordedRequest) => StubReply;
let more: StubRoute[] = [];
const onRan = vi.fn();

function Page(): JSX.Element {
  const { run } = useRunOffice();
  return (
    <Button
      variant="run"
      label="Run for this office"
      testID="page.run"
      onPress={() => {
        run(OFFICE, { openPlan: true, onRan });
      }}
    />
  );
}

function mount(): void {
  renderWithProviders(
    <QueryClientProvider client={queryClient.get()}>
      <ToastHost>
        <Page />
        <RunHost />
      </ToastHost>
    </QueryClientProvider>,
  );
}

function useRoutes(): void {
  stub.use([
    { method: 'GET', path: MINE_PATH, reply: () => mineReply() },
    { method: 'POST', path: RUN_PATH, reply: (request) => runReply(request) },
    ...more,
  ]);
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
  });
  setViewport(1440, 900);
  stub = installApiStub([]);
  mine = THREE;
  more = [];
  onRan.mockClear();
  mineReply = () => json(200, { items: mine, nextCursor: null });
  runReply = () => json(201, DETAIL);
  useRoutes();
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
  for (let round = 0; round < 8; round += 1) {
    await act(async () => {
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(round === 0 ? ms : 0);
    });
  }
}

async function pressRun(): Promise<void> {
  screen.getByTestId('page.run').focus();
  fireEvent.click(screen.getByTestId('page.run'));
  await pass();
  await pass(DEAF_MS);
}

async function press(testID: string): Promise<void> {
  fireEvent.click(screen.getByTestId(testID));
  await pass(motion.duration.sheet);
}

const sheet = (): HTMLElement | null => screen.queryByTestId('run.question');
const words = (): string => sheet()?.textContent ?? '';
const yes = (): HTMLElement => screen.getByTestId('run.question-yes');
const rows = (): HTMLElement[] => screen.getAllByRole('radio');
const rowOf = (run: DeclarationView): string => `run.question-row-${run.id}`;
const sent = (method: string, path: string): RecordedRequest[] =>
  stub.requests.filter((request) => request.method === method && request.path === path);

describe('three offices already', () => {
  it('shows the three to choose from, not the question, and sends no run', async () => {
    mount();
    await pressRun();
    expect(words()).toContain("You're running for 3 offices");
    expect(words()).toContain(`Choose one to drop to run for ${OFFICE.title}.`);
    expect(words()).not.toContain('Run for this office?');
    expect(words()).not.toContain('!');
    // The election that is over first, with its day; the one with no date last.
    expect(rows().map((row) => row.getAttribute('data-testid'))).toEqual(
      [OVER, LATER, UNKNOWN].map(rowOf),
    );
    const [over, later, unknown] = rows().map((row) => row.textContent);
    expect(over).toContain('The election was Nov 3, 2020');
    expect(over).toContain('Filed · Only you see it');
    expect(later).toContain('The election is Nov 3, 2099');
    expect(later).toContain('2 steps done · Only you see it');
    expect(unknown).toContain('Election date not known yet');
    expect(unknown).toContain('No steps done yet · Public');
    // Nothing is chosen for the person.
    expect(rows().every((row) => row.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(yes().textContent).toBe('Choose one to drop');
    fireEvent.click(yes());
    await pass();
    expect(sent('POST', RUN_PATH)).toEqual([]);
  });

  it('one press chooses, the next drops it and runs, and the same celebration comes', async () => {
    const client = queryClient.get();
    client.setQueryData(getGetOfficeQueryKey(UNKNOWN.office.slug), UNKNOWN.office);
    mount();
    await pressRun();
    await press(rowOf(UNKNOWN));
    expect(yes().textContent).toBe('Drop County Coroner and run');
    expect(screen.getByTestId('run.question-ends').textContent).toBe(
      'Your plan for County Coroner is closed, its reminders stop and your public listing is removed.',
    );
    mine = [LATER, OVER, DETAIL.declaration];
    fireEvent.click(yes());
    fireEvent.click(yes());
    await pass(motion.duration.sheet);
    expect(sent('POST', RUN_PATH).map((request) => request.body)).toEqual([
      { insteadOf: UNKNOWN.id },
    ]);
    expect(sheet()).toBeNull();
    expect(screen.getByTestId('run.celebration').textContent).toContain(OFFICE.title);
    // The dropped office reads Run again, and the phone's dates of it go.
    expect(calendarFake.calls).toContainEqual({
      op: 'removeDeclarationEvents',
      declarationId: UNKNOWN.id,
    });
    const dropped = client.getQueryData<OfficeSummary>(getGetOfficeQueryKey(UNKNOWN.office.slug));
    expect(dropped?.viewer).toMatchObject({ running: false, declarationId: null });

    await pass(motion.duration.celebrationHold);
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
  });

  it('says what stays with the election office where the dropped run was filed', async () => {
    mount();
    await pressRun();
    await press(rowOf(OVER));
    expect(screen.getByTestId('run.question-ends').textContent).toBe(
      'Your plan for School Board Member is closed and its reminders stop. What you filed with the election office stays filed until you withdraw it there.',
    );
  });

  it('Not now, Esc and a press outside drop nothing', async () => {
    mount();
    for (const close of ['run.question-no', 'run.question-scrim']) {
      await pressRun();
      await press(rowOf(LATER));
      await press(close);
      expect(sheet()).toBeNull();
    }
    await pressRun();
    // The last choice is not kept.
    expect(rows().every((row) => row.getAttribute('aria-checked') === 'false')).toBe(true);
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    await pass(motion.duration.sheet);
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('page.run'));
    expect(sent('POST', RUN_PATH)).toEqual([]);
  });

  it.each([
    ['a dialog', 1440],
    ['a sheet', 390],
  ])('works by the keyboard in %s', async (_form, width) => {
    setViewport(width, 844);
    mount();
    await pressRun();
    expect(document.activeElement).toBe(screen.getByTestId(rowOf(OVER)));
    // One stop in the Tab order, and the arrows move the choice and the focus.
    expect(rows().map((row) => row.tabIndex)).toEqual([0, -1, -1]);
    const group = screen.getByRole('radiogroup');
    expect(group.getAttribute('aria-label')).toContain("You're running for 3 offices");
    fireEvent.keyDown(screen.getByTestId(rowOf(OVER)), { key: 'ArrowDown' });
    await pass();
    expect(document.activeElement).toBe(screen.getByTestId(rowOf(LATER)));
    expect(rows().map((row) => row.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    expect(yes().textContent).toBe('Drop City Clerk and run');
  });

  it('a failure stays in place, the old runs stand, and the same press tries again', async () => {
    // No answer came, and the runs say that nothing was done.
    runReply = () => ({ kind: 'network_error' });
    mount();
    await pressRun();
    await press(rowOf(LATER));
    await press('run.question-yes');
    expect(screen.getByTestId('run.question-failure').textContent).toContain("isn't available");
    expect(yes().textContent).toBe('Drop City Clerk and run');
    expect(calendarFake.calls).toEqual([]);
    runReply = () => json(201, DETAIL);
    await press('run.question-yes');
    expect(sent('POST', RUN_PATH).map((request) => request.body)).toEqual([
      { insteadOf: LATER.id },
      { insteadOf: LATER.id },
    ]);
    expect(screen.queryByTestId('run.celebration')).not.toBeNull();
  });

  it('keeps a run the server did not end, where the new one was open already', async () => {
    runReply = () => json(200, DETAIL);
    mount();
    await pressRun();
    await press(rowOf(LATER));
    await press('run.question-yes');
    expect(screen.queryByTestId('run.celebration')).toBeNull();
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    expect(calendarFake.calls).toEqual([]);
  });

  it('a run dropped on another device makes room: the question comes back', async () => {
    runReply = () => {
      mine = [UNKNOWN, OVER];
      return apiError(404, 'not_found');
    };
    mount();
    await pressRun();
    await press(rowOf(LATER));
    await press('run.question-yes');
    expect(words()).toContain('Run for this office?');
    expect(screen.queryByTestId('run.question-failure')).toBeNull();
    runReply = () => json(201, DETAIL);
    await press('run.question-yes');
    expect(sent('POST', RUN_PATH).at(-1)?.body).toEqual({});
    expect(screen.queryByTestId('run.celebration')).not.toBeNull();
  });
});

describe('answered in the next session', () => {
  const fourth = runOf(4, 'County Assessor');

  function held(reply: StubReply): { reply: StubReply; answer: () => void } {
    let answer = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      answer = resolve;
    });
    return {
      reply: { kind: 'held', ready, reply },
      answer: () => {
        answer();
      },
    };
  }

  /** The person logs out, and signs in again at once: who is here looks the same as before. */
  async function signInAgain(): Promise<void> {
    await session.endLocal('logout');
    await session.adopt({ token: 'fixture', expiresAt: '2027-12-25T00:00:00.000Z' });
  }

  it.each([
    ['a swap', THREE, OVER, () => json(201, DETAIL)],
    ['a drop', [...THREE, fourth], fourth, (): StubReply => ({ kind: 'empty', status: 204 })],
  ])(
    '%s: the dates of the ended run leave the phone, and nothing else is done',
    async (_name, open, chosen, done) => {
      const client = queryClient.get();
      const officeKey = getGetOfficeQueryKey(chosen.office.slug);
      mine = open;
      const late = held(done());
      runReply = () => late.reply;
      more = [{ method: 'DELETE', path: `/v1/declarations/${chosen.id}`, reply: () => late.reply }];
      useRoutes();
      mount();
      await pressRun();
      await press(rowOf(chosen));
      await press('run.question-yes');
      await signInAgain();
      client.setQueryData(officeKey, chosen.office);
      late.answer();
      await pass(motion.duration.sheet);
      expect(calendarFake.calls).toEqual([
        { op: 'removeDeclarationEvents', declarationId: chosen.id },
      ]);
      expect(client.getQueryData(officeKey)).toEqual(chosen.office);
      expect(client.getQueryState(officeKey)?.isInvalidated).toBe(false);
      expect(screen.queryByTestId('run.celebration')).toBeNull();
      expect(sheet()).toBeNull();
      expect(onRan).not.toHaveBeenCalled();
      expect(routerCalls).toEqual([]);
    },
  );
});

describe('where the runs are not known at the press', () => {
  it("the question opens, and the server's refusal turns it into the choice", async () => {
    mineReply = () => ({ kind: 'hang' });
    runReply = (request) =>
      JSON.stringify(request.body) === '{}'
        ? apiError(422, 'run_limit_reached')
        : json(201, DETAIL);
    mount();
    await pressRun();
    // Nothing yet: the runs are still being read.
    expect(sheet()).toBeNull();
    await pass(PAST_THE_WAIT_MS);
    expect(words()).toContain('Run for this office?');

    mineReply = () => json(200, { items: mine, nextCursor: null });
    await press('run.question-yes');
    expect(words()).toContain("You're running for 3 offices");
    expect(screen.queryByTestId('run.question-failure')).toBeNull();
    await press(rowOf(OVER));
    await press('run.question-yes');
    expect(sent('POST', RUN_PATH).at(-1)?.body).toEqual({ insteadOf: OVER.id });
    expect(screen.queryByTestId('run.celebration')).not.toBeNull();
  });

  it('says the limit in words, and the press can be repeated, while they cannot be read', async () => {
    mineReply = () => ({ kind: 'network_error' });
    runReply = () => apiError(422, 'run_limit_reached');
    mount();
    await pressRun();
    await press('run.question-yes');
    expect(screen.getByTestId('run.question-failure').textContent).toContain('3 offices at a time');
    mineReply = () => json(200, { items: mine, nextCursor: null });
    await press('run.question-yes');
    expect(words()).toContain("You're running for 3 offices");
  });
});

describe('around the limit', () => {
  it.each([
    [0, false],
    [1, false],
    [2, true],
  ])('with %i open the question says it will be the third: %s', async (open, said) => {
    mine = THREE.slice(0, open);
    mount();
    await pressRun();
    expect(words()).toContain('Run for this office?');
    expect(words().includes('This will be your third.')).toBe(said);
  });

  it('more than three from before are dropped one at a time, down to the swap', async () => {
    const fourth = runOf(4, 'County Assessor');
    mine = [...THREE, fourth];
    more = [
      {
        method: 'DELETE',
        path: `/v1/declarations/${fourth.id}`,
        reply: () => {
          mine = THREE;
          return { kind: 'empty', status: 204 };
        },
      },
    ];
    useRoutes();
    mount();
    await pressRun();
    expect(words()).toContain("You're running for 4 offices");
    expect(words()).toContain('drop 2 of them, one at a time');
    await press(rowOf(fourth));
    expect(yes().textContent).toBe('Drop County Assessor');
    await press('run.question-yes');
    expect(sent('POST', RUN_PATH)).toEqual([]);
    expect(words()).toContain("You're running for 3 offices");
    expect(rows()).toHaveLength(3);
    await press(rowOf(OVER));
    await press('run.question-yes');
    expect(sent('POST', RUN_PATH).map((request) => request.body)).toEqual([{ insteadOf: OVER.id }]);
  });

  it.each([
    ['a swap', THREE],
    ['a drop alone', [...THREE, runOf(4, 'County Assessor')]],
  ])('the dates of %s go although the session ended meanwhile', async (_name, open) => {
    mine = open;
    const leave = (reply: StubReply): StubReply => {
      setSessionPresence('absent');
      return reply;
    };
    runReply = () => leave(json(201, DETAIL));
    more = [
      {
        method: 'DELETE',
        path: `/v1/declarations/${LATER.id}`,
        reply: () => leave({ kind: 'empty', status: 204 }),
      },
    ];
    useRoutes();
    mount();
    await pressRun();
    await press(rowOf(LATER));
    await press('run.question-yes');
    expect(calendarFake.calls).toEqual([
      { op: 'removeDeclarationEvents', declarationId: LATER.id },
    ]);
  });

  it('reads the runs once for presses close together, and again after they changed', async () => {
    mount();
    await pressRun();
    await press('run.question-no');
    await pressRun();
    expect(sent('GET', MINE_PATH)).toHaveLength(1);
    expect(sent('GET', MINE_PATH)[0]?.query).toEqual({ status: 'open', limit: '50' });
    await press('run.question-no');
    const client = queryClient.get();
    await client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
    await client.invalidateQueries({ queryKey: getListMyDeclarationsInfiniteQueryKey() });
    await pressRun();
    expect(sent('GET', MINE_PATH)).toHaveLength(2);
  });

  it('a visitor who runs for three meets the choice after the sign-in', async () => {
    setSessionPresence('absent');
    mount();
    await pressRun();
    expect(sheet()).toBeNull();
    more = [{ method: 'GET', path: `/v1/offices/${OFFICE.slug}`, reply: json(200, OFFICE) }];
    useRoutes();
    act(() => {
      setRoute(PAGE);
      trackCurrentPath(PAGE);
      setSessionPresence('present');
    });
    await finishSignIn();
    await pass();
    await pass(motion.duration.sheet);
    expect(words()).toContain("You're running for 3 offices");
    expect(runMoment()?.step.at).toBe('asking');
  });
});

/** The person's own run for the office of the page. */
const HERE: DeclarationView = { ...DETAIL.declaration, office: OFFICE };
const failureText = (): string => screen.queryByTestId('run.question-failure')?.textContent ?? '';
const deleted = (): number => stub.requests.filter((request) => request.method === 'DELETE').length;

describe('an answer that never came', () => {
  it.each([
    ['a swap', THREE],
    ['a plain start', []],
  ])('goes on as a success after %s the server did', async (_name, open) => {
    mine = open;
    runReply = () => {
      mine = [HERE, ...open.filter((run) => run !== LATER)];
      return { kind: 'network_error' };
    };
    mount();
    await pressRun();
    if (open.length > 0) await press(rowOf(LATER));
    await press('run.question-yes');
    expect(sent('POST', RUN_PATH)).toHaveLength(1);
    expect(screen.queryByTestId('run.celebration')).not.toBeNull();
    expect(calendarFake.calls).toHaveLength(open.length > 0 ? 1 : 0);
    await pass(motion.duration.celebrationHold);
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
  });

  it('reads the runs too where the server broke', async () => {
    mine = [];
    runReply = () => {
      mine = [HERE];
      return apiError(500, 'internal');
    };
    mount();
    await pressRun();
    await press('run.question-yes');
    expect(screen.queryByTestId('run.celebration')).not.toBeNull();
  });

  it('says that nobody knows yet where the runs cannot be read, and tries again', async () => {
    mine = [];
    runReply = () => {
      mineReply = () => ({ kind: 'network_error' });
      return { kind: 'network_error' };
    };
    mount();
    await pressRun();
    await press('run.question-yes');
    expect(failureText()).toBe("No connection. We don't know yet if your run started. Try again.");
    runReply = () => json(200, DETAIL);
    await press('run.question-yes');
    expect(screen.queryByTestId('run.celebration')).not.toBeNull();
  });

  it('counts a drop whose answer was lost by what the runs say', async () => {
    const fourth = runOf(4, 'County Assessor');
    mine = [...THREE, fourth];
    more = [
      {
        method: 'DELETE',
        path: `/v1/declarations/${fourth.id}`,
        reply: () => {
          mine = THREE;
          return { kind: 'network_error' };
        },
      },
    ];
    useRoutes();
    mount();
    await pressRun();
    await press(rowOf(fourth));
    await press('run.question-yes');
    expect(failureText()).toBe('');
    expect(words()).toContain("You're running for 3 offices");
  });
});

describe('an office run for already, from another device', () => {
  it.each([
    ['one', [HERE]],
    ['three', [HERE, LATER, UNKNOWN]],
    ['four', [HERE, LATER, UNKNOWN, OVER]],
  ])('opens its plan with %s open, and asks and drops nothing', async (_name, open) => {
    const client = queryClient.get();
    client.setQueryData(getGetOfficeQueryKey(OFFICE.slug), OFFICE);
    mine = open;
    mount();
    await pressRun();
    expect(sheet()).toBeNull();
    expect(runMoment()).toBeNull();
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    expect(client.getQueryData<OfficeSummary>(getGetOfficeQueryKey(OFFICE.slug))?.viewer).toEqual(
      expect.objectContaining({ running: true, declarationId: HERE.id }),
    );
    expect(sent('POST', RUN_PATH)).toEqual([]);
    expect(deleted()).toBe(0);
  });

  it('drops nothing where the run began after the choice opened', async () => {
    const fourth = runOf(4, 'County Assessor');
    mine = [...THREE, fourth];
    mount();
    await pressRun();
    await press(rowOf(fourth));
    mine = [HERE, ...THREE, fourth];
    await press('run.question-yes');
    expect(deleted()).toBe(0);
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    expect(sheet()).toBeNull();
  });
});

describe('the presses round the question', () => {
  it('a server that does not send the election day yet breaks nothing', async () => {
    mine = THREE.map((run) => {
      const older: Partial<DeclarationView> = { ...run };
      delete older.electionDate;
      return older as DeclarationView;
    });
    mount();
    await pressRun();
    expect(rows()).toHaveLength(3);
    expect(words()).toContain('Election date not known yet');
  });

  it('the second click of a double click neither closes the question nor says yes', async () => {
    mine = [];
    mount();
    fireEvent.click(screen.getByTestId('page.run'));
    await pass();
    await pass(DEAF_MS - 100);
    fireEvent.click(screen.getByTestId('run.question-scrim'));
    fireEvent.click(yes());
    fireEvent.click(screen.getByTestId('run.question-no'));
    await pass();
    expect(sheet()).not.toBeNull();
    expect(sent('POST', RUN_PATH)).toEqual([]);
    await pass(100);
    await press('run.question-yes');
    expect(sent('POST', RUN_PATH)).toHaveLength(1);
  });

  it.each([
    ['the question', []],
    ['the choice', THREE],
  ])('a key held down since Run presses no button of %s', async (_name, open) => {
    mine = open;
    mount();
    await pressRun();
    if (open.length > 0) await press(rowOf(LATER));
    // False: the browser is told not to press the button.
    expect(fireEvent.keyDown(yes(), { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(yes(), { key: 'Tab', repeat: true })).toBe(true);
    expect(fireEvent.keyDown(yes(), { key: 'Enter' })).toBe(true);
    fireEvent.keyUp(yes(), { key: 'Enter' });
  });

  it('a refusal for good leaves only the way out, until another row is chosen', async () => {
    runReply = () => apiError(429, 'daily_limit_reached');
    mount();
    await pressRun();
    await press(rowOf(LATER));
    await press('run.question-yes');
    expect(failureText()).toContain("today's limit");
    expect(screen.queryByTestId('run.question-yes')).toBeNull();
    // Nothing ends either.
    expect(screen.getByTestId('run.question-ends').textContent).toBe('');
    expect(screen.getByTestId('run.question-no').textContent).toBe('Close');

    await press(rowOf(UNKNOWN));
    expect(failureText()).toBe('');
    expect(yes().textContent).toContain('Drop ');
    expect(screen.getByTestId('run.question-no').textContent).toBe('Not now');
    await press('run.question-no');
    expect(sheet()).toBeNull();
  });

  it('can be closed after a long wait, and the next press reads what became of it', async () => {
    mine = [];
    runReply = () => ({ kind: 'hang' });
    mount();
    await pressRun();
    await press('run.question-yes');
    const no = (): HTMLElement => screen.getByTestId('run.question-no');
    await pass(9_000);
    expect(no().getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByTestId('run.question-scrim')).toBeNull();
    await pass(1_000);
    expect(no().textContent).toBe('Close');
    await press('run.question-no');
    expect(sheet()).toBeNull();

    mine = [HERE];
    await pressRun();
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    expect(sent('POST', RUN_PATH)).toHaveLength(1);
  });

  it('an ask made on the way to its page goes when the person ends up elsewhere', async () => {
    mine = [];
    act(() => {
      setRoute('/sign-in');
      trackCurrentPath('/sign-in');
    });
    mount();
    act(() => {
      askToRun({ office: OFFICE, path: PAGE, openPlan: true, onRan: null });
    });
    await pass();
    expect(runMoment()).not.toBeNull();
    act(() => {
      setRoute('/explore');
    });
    await pass();
    expect(runMoment()).toBeNull();
    act(() => {
      setRoute(PAGE);
    });
    await pass(DEAF_MS);
    expect(sheet()).toBeNull();
  });

  it('keeps a number on the line of the word before it', async () => {
    mine = [runOf(5, 'School Board Member, District 2'), LATER, UNKNOWN];
    mount();
    await pressRun();
    expect(words()).toContain('School Board Member, District\u00a02');
  });
});

/** A promise, and what settles it. */
function gate(): { ready: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { ready, open };
}
const readMine = (): StubReply => json(200, { items: mine, nextCursor: null });
const celebration = (): HTMLElement | null => screen.queryByTestId('run.celebration');

describe('answers that come late or not at all', () => {
  const fourth = runOf(4, 'County Assessor');
  // A run of its own for each test: one run is reported once.
  let made = 20;
  let detail = DETAIL;
  let here = HERE;
  beforeEach(() => {
    made += 1;
    detail = fixtureDeclarationDetail(OFFICE, idOf(made));
    here = { ...detail.declaration, office: OFFICE };
  });

  it('drops nothing where the page was left while the runs were read', async () => {
    mine = [...THREE, fourth];
    mount();
    await pressRun();
    await press(rowOf(fourth));
    const read = gate();
    mineReply = () => ({ kind: 'held', ready: read.ready, reply: readMine() });
    await press('run.question-yes');
    act(() => {
      setRoute('/explore');
    });
    await pass();
    expect(runMoment()).toBeNull();
    read.open();
    await pass();
    expect(sent('GET', MINE_PATH)).toHaveLength(2);
    expect(deleted()).toBe(0);
  });

  it('opens the plan where the runs come after the question and hold the office', async () => {
    mine = [here];
    const read = gate();
    mineReply = () => ({ kind: 'held', ready: read.ready, reply: readMine() });
    mount();
    await pressRun();
    await pass(PAST_THE_WAIT_MS);
    expect(words()).toContain('Run for this office?');
    read.open();
    await pass(motion.duration.sheet);
    expect(sheet()).toBeNull();
    expect(celebration()).toBeNull();
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    expect(sent('POST', RUN_PATH)).toEqual([]);
    expect(onRan).not.toHaveBeenCalled();
  });

  it('leaves the question alone where the late runs do not hold the office', async () => {
    const read = gate();
    mineReply = () => ({ kind: 'held', ready: read.ready, reply: readMine() });
    mount();
    await pressRun();
    await pass(PAST_THE_WAIT_MS);
    read.open();
    await pass();
    expect(words()).toContain('Run for this office?');
    // They still tell that a run found after a lost answer is a new one.
    mineReply = readMine;
    runReply = () => {
      mine = [here];
      return { kind: 'network_error' };
    };
    await press('run.question-yes');
    expect(celebration()).not.toBeNull();
    expect(onRan).toHaveBeenCalledOnce();
  });

  /** The detail as the server gives it `minutes` after the run began, by its own clock. */
  function readAfter(minutes: number): StubReply {
    const generatedAt = new Date(Date.parse(here.createdAt) + minutes * 60_000).toISOString();
    return json(200, { ...detail, plan: { ...detail.plan, generatedAt } });
  }

  it.each([
    ['just begun', (): StubReply => readAfter(1), true],
    ['an old one', (): StubReply => readAfter(60), false],
    ['of an age nobody can tell', (): StubReply => ({ kind: 'network_error' }), false],
  ])(
    'a run found after a lost answer, the runs not known before, is %s',
    async (_name, reply, isNew) => {
      mineReply = () => ({ kind: 'network_error' });
      more = [{ method: 'GET', path: `/v1/declarations/${here.id}`, reply }];
      useRoutes();
      mount();
      await pressRun();
      runReply = () => {
        mine = [here];
        mineReply = readMine;
        return { kind: 'network_error' };
      };
      await press('run.question-yes');
      expect(celebration() !== null).toBe(isNew);
      expect(onRan).toHaveBeenCalledTimes(isNew ? 1 : 0);
      await pass(motion.duration.celebrationHold);
      expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    },
  );

  it.each([
    [1, true],
    [60, false],
  ])(
    'the same press again finds a run that began %s minutes ago, new: %s',
    async (minutes, isNew) => {
      mineReply = () => ({ kind: 'network_error' });
      mount();
      await pressRun();
      runReply = () => ({ kind: 'network_error' });
      await press('run.question-yes');
      expect(failureText()).toContain("We don't know yet if your run started");
      runReply = () => readAfter(minutes);
      await press('run.question-yes');
      expect(celebration() !== null).toBe(isNew);
      expect(onRan).toHaveBeenCalledTimes(isNew ? 1 : 0);
    },
  );

  it.each([
    ['the server says it was open', (): StubReply => json(200, detail)],
    ['no answer comes', (): StubReply => ({ kind: 'network_error' })],
  ])('celebrates no run that may be an old one, where %s', async (_name, reply) => {
    mineReply = () => ({ kind: 'network_error' });
    mount();
    await pressRun();
    runReply = () => {
      mine = [here];
      mineReply = readMine;
      return reply();
    };
    await press('run.question-yes');
    expect(celebration()).toBeNull();
    expect(sheet()).toBeNull();
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    expect(onRan).not.toHaveBeenCalled();
  });

  it('reads the runs again for the next press after nobody could tell', async () => {
    mine = [];
    mount();
    await pressRun();
    runReply = () => {
      mineReply = () => ({ kind: 'network_error' });
      return { kind: 'network_error' };
    };
    await press('run.question-yes');
    expect(failureText()).toContain("We don't know yet if your run started");
    await press('run.question-no');

    mine = [here];
    mineReply = readMine;
    await pressRun();
    expect(sheet()).toBeNull();
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    expect(sent('POST', RUN_PATH)).toHaveLength(1);
  });

  it('reads them again too where the slow first read lands after the lost answer', async () => {
    mine = [];
    const read = gate();
    mineReply = () => ({ kind: 'held', ready: read.ready, reply: readMine() });
    mount();
    await pressRun();
    await pass(PAST_THE_WAIT_MS);
    mineReply = () => ({ kind: 'network_error' });
    runReply = () => ({ kind: 'network_error' });
    await press('run.question-yes');
    read.open();
    await pass();
    expect(failureText()).toContain("We don't know yet if your run started");
    await press('run.question-no');

    mine = [here];
    mineReply = readMine;
    await pressRun();
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
  });

  it.each([
    ['a swap', THREE, LATER],
    ['a drop alone', [...THREE, fourth], fourth],
  ])('clears a run from the phone once a read shows that %s dropped it', async (_n, open, gone) => {
    mine = open;
    const lose = (): StubReply => {
      mineReply = () => ({ kind: 'network_error' });
      return { kind: 'network_error' };
    };
    runReply = lose;
    more = [{ method: 'DELETE', path: `/v1/declarations/${gone.id}`, reply: lose }];
    useRoutes();
    mount();
    await pressRun();
    await press(rowOf(gone));
    await press('run.question-yes');
    expect(failureText()).toContain("We don't know yet");
    expect(calendarFake.calls).toEqual([]);
    await press('run.question-no');

    // Still there: nothing is cleared.
    mineReply = readMine;
    await pressRun();
    expect(calendarFake.calls).toEqual([]);
    await press('run.question-no');

    mine = open.filter((run) => run !== gone);
    await queryClient.get().invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
    await pressRun();
    expect(calendarFake.calls).toEqual([{ op: 'removeDeclarationEvents', declarationId: gone.id }]);
  });

  it('leaves an office alone that the person runs for again, and clears the old run only', async () => {
    mine = THREE;
    const lose = (): StubReply => {
      mineReply = () => ({ kind: 'network_error' });
      return { kind: 'network_error' };
    };
    runReply = lose;
    mount();
    await pressRun();
    await press(rowOf(LATER));
    await press('run.question-yes');
    await press('run.question-no');

    // Dropped as asked, and run for again on another device.
    const again: DeclarationView = { ...LATER, id: idOf(90) };
    const client = queryClient.get();
    const officeKey = getGetOfficeQueryKey(LATER.office.slug);
    const running = { ...LATER.office.viewer, running: true, declarationId: again.id };
    client.setQueryData(officeKey, { office: { ...LATER.office, viewer: running } });
    mine = [UNKNOWN, OVER, again];
    mineReply = readMine;
    await client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
    await pressRun();
    expect(calendarFake.calls).toEqual([
      { op: 'removeDeclarationEvents', declarationId: LATER.id },
    ]);
    expect(client.getQueryData(officeKey)).toMatchObject({ office: { viewer: running } });
    expect(client.getQueryState(officeKey)?.isInvalidated).toBe(false);

    // Told once: a later read clears nothing more.
    await press('run.question-no');
    await client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
    await pressRun();
    expect(calendarFake.calls).toHaveLength(1);
  });

  it('reports one run once, though it was closed and asked for again', async () => {
    mine = [];
    const first = gate();
    runReply = () => ({ kind: 'held', ready: first.ready, reply: { kind: 'network_error' } });
    mount();
    await pressRun();
    await press('run.question-yes');
    await pass(10_000);
    await press('run.question-no');

    // The next press starts the run; then the first one finds it among the runs.
    runReply = () => {
      mine = [here];
      return json(201, detail);
    };
    await pressRun();
    await press('run.question-yes');
    expect(sent('POST', RUN_PATH)).toHaveLength(2);
    expect(onRan).toHaveBeenCalledOnce();
    first.open();
    await pass();
    expect(sent('GET', MINE_PATH).length).toBeGreaterThan(2);
    expect(onRan).toHaveBeenCalledOnce();
  });
});
