import type { LandingHighlights } from '@citizenrun/shared';
import { getGetOfficeQueryKey } from '@citizenrun/shared/api';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PendingAction } from '@/lib/pending-action';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import { AuthScreen, WholeWindow } from './components/auth-screen';

import { AuthHalves } from './screens/auth-halves';

vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
// The packages name their CommonJS builds as `main`, which load the phone files; the module builds are
// the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const NOW = new Date('2027-01-15T12:00:00.000Z');
const HOUR = 3_600_000;
const OFFICE = fixtureOfficeSummary();
const RUN: PendingAction = { kind: 'run', officeId: OFFICE.id, slug: OFFICE.slug };
const HIGHLIGHTS: LandingHighlights = { offices: [OFFICE], strip: [] };
const WAITING = 'auth.waiting';
const TOO_OLD = 'auth.waiting-too-old';

let stub: ApiStub;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['setInterval', 'clearInterval', 'Date'] });
  stub = installApiStub([]);
  configureTestApiClient();
  setViewport(390, 844);
});

afterEach(() => {
  resetRouterMock();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function keep(action: PendingAction, ageMs = 0): void {
  storageFake.seed({
    'action.pending': {
      action,
      from: 'page',
      savedAt: new Date(NOW.getTime() - ageMs).toISOString(),
    },
  });
}

function Step({ name }: { name: string }): JSX.Element {
  return (
    <AuthScreen
      step={null}
      onBack={null}
      title={name}
      offline={false}
      action={null}
      testID={`step-${name}`}
    >
      {null}
    </AuthScreen>
  );
}

const inGroup = (child: JSX.Element): JSX.Element => (
  <QueryClientProvider client={queryClient.get()}>
    <AuthHalves>{child}</AuthHalves>
  </QueryClientProvider>
);

function draw(child: JSX.Element = <Step name="one" />): RenderResult {
  return renderWithProviders(inGroup(child));
}

describe('AuthHalves', () => {
  it('shows what waits at every step, by the name the page behind it holds', () => {
    keep(RUN);
    queryClient.get().setQueryData(getGetOfficeQueryKey(OFFICE.slug), OFFICE);
    const view = draw();
    const words = `Next, after you sign up. Run for ${OFFICE.title}`;
    expect(screen.getByTestId(WAITING).getAttribute('aria-label')).toBe(words);
    expect(screen.getByTestId('step-one').contains(screen.getByTestId(WAITING))).toBe(true);
    // The next step shows it too.
    view.rerender(inGroup(<Step key="two" name="two" />));
    expect(screen.getByTestId('step-two').contains(screen.getByTestId(WAITING))).toBe(true);
    // The office the person just left is not read again.
    expect(stub.requests.map((request) => request.path)).not.toContain(
      `/v1/offices/${OFFICE.slug}`,
    );
  });

  it('names a person after one read, and by handle until then', async () => {
    const user = fixtureUserProfile();
    keep({ kind: 'follow_user', userId: user.id, handle: user.handle });
    stub.use([{ method: 'GET', path: `/v1/users/${user.handle}`, reply: json(200, user) }]);
    draw();
    expect(screen.getByTestId(WAITING).textContent).toContain(`Follow @${user.handle}`);
    await waitFor(() => {
      expect(screen.getByTestId(WAITING).textContent).toContain(`Follow ${String(user.name)}`);
    });
  });

  it('keeps the row, with no name, where the office cannot be read', async () => {
    keep(RUN);
    stub.use([
      {
        method: 'GET',
        path: `/v1/offices/${OFFICE.slug}`,
        reply: apiError(503, 'unavailable'),
      },
    ]);
    draw();
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    expect(screen.getByTestId(WAITING).textContent).toContain('Run for this office');
  });

  it('says so when the hour passes on the way', () => {
    keep(RUN, HOUR - 60_000);
    queryClient.get().setQueryData(getGetOfficeQueryKey(OFFICE.slug), OFFICE);
    draw();
    expect(screen.getByTestId(WAITING)).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(90_000);
    });
    expect(screen.queryByTestId(WAITING)).toBeNull();
    expect(screen.getByTestId(TOO_OLD).textContent).toContain(`Run for ${OFFICE.title}`);
  });

  it('shows nothing where nothing was pressed, or it was dropped', () => {
    const view = draw();
    expect(screen.queryByTestId(WAITING)).toBeNull();
    expect(screen.queryByTestId(TOO_OLD)).toBeNull();
    expect(stub.requests).toEqual([]);
    view.unmount();

    keep(RUN);
    queryClient.get().setQueryData(getGetOfficeQueryKey(OFFICE.slug), OFFICE);
    draw();
    storageFake.seed({ 'action.pending': undefined as never });
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.queryByTestId(WAITING)).toBeNull();
    expect(screen.queryByTestId(TOO_OLD)).toBeNull();
  });

  it('one panel stays at the left of a wide window while the steps change', () => {
    setViewport(1440, 900);
    stub.use([{ method: 'GET', path: '/v1/landing', reply: json(200, HIGHLIGHTS) }]);
    const view = draw();
    const half = screen.getByTestId('auth.hero-half');
    view.rerender(inGroup(<Step key="two" name="two" />));
    expect(screen.getByTestId('auth.hero-half')).toBe(half);
    // A screen that is not a step has the whole window.
    view.rerender(
      inGroup(
        <WholeWindow>
          <p>whole</p>
        </WholeWindow>,
      ),
    );
    expect(screen.queryByTestId('auth.hero-half')).toBeNull();
    view.rerender(inGroup(<Step key="three" name="three" />));
    expect(screen.getByTestId('auth.hero-half')).toBeTruthy();
  });

  it('the panel holds real offices that close soon, and none where there are none', async () => {
    setViewport(1440, 900);
    stub.use([{ method: 'GET', path: '/v1/landing', reply: json(200, HIGHLIGHTS) }]);
    // A tile is one picture, named by its office; it leads nowhere.
    const pictures = (): HTMLElement[] =>
      within(screen.getByTestId('auth.hero-half')).queryAllByRole('img', {
        name: (name) => name.includes(OFFICE.title),
      });
    const view = draw();
    await waitFor(() => {
      expect(pictures()).toHaveLength(1);
    });
    view.unmount();
    queryClient.get().clear();
    stub.use([
      { method: 'GET', path: '/v1/landing', reply: json(200, { offices: [], strip: [] }) },
    ]);
    draw();
    await waitFor(() => {
      expect(stub.requests.filter((request) => request.path === '/v1/landing')).toHaveLength(2);
    });
    expect(pictures()).toEqual([]);
  });

  it('the panel says what the step is for, and fills its row where few offices close soon', async () => {
    setViewport(1440, 900);
    stub.use([{ method: 'GET', path: '/v1/landing', reply: json(200, HIGHLIGHTS) }]);
    draw();
    const half = screen.getByTestId('auth.hero-half');
    expect(half.textContent).toContain('See the offices you could run for.');
    await waitFor(() => {
      expect(
        within(half).queryAllByRole('img', { name: (name) => name.includes(OFFICE.title) }),
      ).toHaveLength(1);
    });
    // One real office, and a drawing in each of the two places left.
    expect(half.textContent).toContain('School board');
    expect(half.textContent).toContain('City council');
    expect(half.textContent).not.toContain('Sheriff');
    act(() => {
      setRoute('/onboarding/location');
    });
    expect(screen.getByTestId('auth.hero-half')).toBe(half);
    expect(half.textContent).toContain('Your address sits in many districts.');
  });

  it('no drawing shows a kind of office that a real tile shows', async () => {
    setViewport(1440, 900);
    const board = fixtureOfficeSummary({ officeTypeId: 'school-board', title: 'Fixture Trustee' });
    stub.use([
      { method: 'GET', path: '/v1/landing', reply: json(200, { offices: [board], strip: [] }) },
    ]);
    draw();
    const half = screen.getByTestId('auth.hero-half');
    await waitFor(() => {
      expect(
        within(half).queryAllByRole('img', { name: (name) => name.includes(board.title) }),
      ).toHaveLength(1);
    });
    expect(half.textContent).not.toContain('School board');
    expect(half.textContent).toContain('City council');
    expect(half.textContent).toContain('Sheriff');
  });

  it('a narrow window has no half and asks for no offices', () => {
    draw();
    expect(screen.queryByTestId('auth.hero-half')).toBeNull();
    expect(stub.requests).toEqual([]);
  });
});
