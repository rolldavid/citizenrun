import type { OfficeSummary } from '@citizenrun/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRunOffice } from '@/features/office';
import { RunHost } from '@/features/run/root';
import type * as Loader from '@/features/run/screens/run-moment-loader';
import type * as OnDemand from '@/lib/on-demand';
import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import { resetPendingAction, takePendingAction } from '@/lib/pending-action';
import { resetRunMoment } from '@/lib/run-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { StubReply } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';
import { ActionRow } from '@/ui/components/action-row';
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

// The question's code, which arrives when the test says so.
const code = vi.hoisted(() => ({
  asked: 0,
  settle: (_arrives: boolean): void => undefined,
}));
vi.mock('@/features/run/screens/run-moment-loader', async (importOriginal) => {
  const { loadRunMomentHost } = await importOriginal<typeof Loader>();
  return {
    loadRunMomentHost: async () => {
      code.asked += 1;
      const arrives = await new Promise<boolean>((resolve) => {
        code.settle = resolve;
      });
      if (!arrives) throw new Error('the code did not arrive');
      return loadRunMomentHost();
    },
  };
});

// What is loaded once is held in the module that loads it. Here each test starts it again, as the
// load of a page does, so the code is not there yet whichever test ran before.
const loaders = vi.hoisted(() => ({ startAgain: [] as (() => void)[] }));
vi.mock('@/lib/on-demand', async (importOriginal) => {
  const real = await importOriginal<typeof OnDemand>();
  return {
    ...real,
    onDemand: <P,>(fetchParts: () => Promise<P>): OnDemand.OnDemand<P> => {
      let current = real.onDemand(fetchParts);
      loaders.startAgain.push(() => {
        current = real.onDemand(fetchParts);
      });
      return {
        load: () => current.load(),
        useParts: (wanted) => current.useParts(wanted),
        useAhead: (likely) => {
          current.useAhead(likely);
        },
      };
    },
  };
});

const OFFICE: OfficeSummary = fixtureOfficeSummary();
const OTHER = fixtureOfficeSummary({ id: '01890000-0000-7000-8000-000000000999', slug: 'other' });
const PAGE = '/explore';

let runsReply: StubReply;

function Row({ office, testID }: { office: OfficeSummary; testID: string }): JSX.Element {
  const { run } = useRunOffice();
  return (
    <ActionRow
      kind="office"
      layout="stacked"
      run={{ state: office.viewer.running ? 'running' : 'idle' }}
      following={false}
      bookmarked={false}
      onRun={() => {
        run(office, { openPlan: true });
      }}
      onToggleFollow={null}
      onToggleBookmark={null}
      itemKey={office.id}
      testID={testID}
    />
  );
}

function mount(office = OFFICE): void {
  renderWithProviders(
    <QueryClientProvider client={queryClient.get()}>
      <ToastHost>
        <Row office={office} testID="one" />
        <Row office={{ ...OTHER, viewer: office.viewer }} testID="two" />
        <RunHost />
      </ToastHost>
    </QueryClientProvider>,
  );
}

/** Lets what is on its way arrive, or fail to. */
async function settle(arrives = true): Promise<void> {
  await act(async () => {
    code.settle(arrives);
    await vi.dynamicImportSettled();
  });
}

/** The page is quiet: what waits for that runs. */
function beQuiet(): void {
  act(() => {
    linksFake.beQuiet();
  });
}

const button = (row: 'one' | 'two'): HTMLElement => screen.getByTestId(`${row}-run`);
const isBusy = (row: 'one' | 'two'): boolean => button(row).getAttribute('aria-busy') === 'true';

/** The code was asked for so many times in all. */
async function codeAsked(times: number): Promise<void> {
  await waitFor(() => {
    expect(code.asked).toBe(times);
  });
}

async function questionStands(): Promise<void> {
  await waitFor(() => {
    expect(screen.queryByTestId('run.question')).not.toBeNull();
  });
}

beforeEach(() => {
  for (const startAgain of loaders.startAgain) {
    startAgain();
  }
  code.asked = 0;
  code.settle = () => undefined;
  setViewport(1440, 900);
  runsReply = json(200, { items: [], nextCursor: null });
  installApiStub([{ method: 'GET', path: '/v1/me/declarations', reply: () => runsReply }]);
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
  vi.unstubAllGlobals();
  takePendingAction();
  resetPendingAction();
  resetSessionPresence();
  resetNavigationState();
  resetRouterMock();
});

describe('the wait between a press on Run and its question', () => {
  it('fetches nothing ahead for a visitor, or where no office can be run for', async () => {
    setSessionPresence('absent');
    mount();
    beQuiet();
    await settle();
    expect(code.asked).toBe(0);
    act(() => {
      setSessionPresence('present');
    });
    cleanup();
    mount(fixtureOfficeSummary({ viewer: { ...OFFICE.viewer, running: true } }));
    beQuiet();
    await settle();
    expect(code.asked).toBe(0);
  });

  it('fetches the code once the page is quiet, says nothing where it fails, and the press asks again', async () => {
    mount();
    expect(code.asked).toBe(0);
    beQuiet();
    await codeAsked(1);
    expect(isBusy('one')).toBe(false);
    await settle(false);
    expect(screen.queryByTestId('run.question-missing')).toBeNull();

    fireEvent.click(button('one'));
    expect(isBusy('one')).toBe(true);
    await codeAsked(2);
    await settle();
    await questionStands();
  });

  it('the pressed button waits at once, and only that one, until the question stands', async () => {
    mount();
    button('one').focus();
    fireEvent.click(button('one'));
    expect(isBusy('one')).toBe(true);
    expect(isBusy('two')).toBe(false);
    // Still a button under its own name, with the focus on it.
    expect(button('one').getAttribute('role') ?? button('one').tagName.toLowerCase()).toBe(
      'button',
    );
    expect(button('one').getAttribute('aria-label')).toBe('Run for this office');
    expect(document.activeElement).toBe(button('one'));
    expect(button('one').getAttribute('tabindex')).toBe('0');
    await codeAsked(1);
    await settle();
    await questionStands();
    expect(isBusy('one')).toBe(false);
  });

  it('waits while the runs are read, with the code there', async () => {
    let open: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      open = resolve;
    });
    runsReply = { kind: 'held', ready, reply: runsReply };
    mount();
    beQuiet();
    await codeAsked(1);
    await settle();
    beQuiet();
    fireEvent.click(button('two'));
    expect(isBusy('two')).toBe(true);
    expect(screen.queryByTestId('run.question')).toBeNull();
    open();
    await questionStands();
    expect(isBusy('two')).toBe(false);
    // Nothing was fetched again.
    expect(code.asked).toBe(1);
  });
});
