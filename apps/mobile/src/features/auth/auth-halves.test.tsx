import { size, space, typeRoles } from '@citizenrun/shared';
import type { LandingHighlights, OfficeSummary } from '@citizenrun/shared';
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
import { authFake } from '@/test/platform/auth';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import { AuthScreen, WholeWindow } from './components/auth-screen';

import { AuthHalves } from './screens/auth-halves';
import { SignInScreen } from './screens/sign-in-screen';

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
const HIGHLIGHTS: LandingHighlights = {
  offices: [OFFICE],
  strip: [],
  open: { dms: true, rooms: true, activity: true },
};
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
      {
        method: 'GET',
        path: '/v1/landing',
        reply: json(200, {
          offices: [],
          strip: [],
          open: { dms: true, rooms: true, activity: true },
        }),
      },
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
    // The drawings that stood there meanwhile are gone once it has faded in.
    await waitFor(() => {
      expect(half.textContent).not.toContain('Sheriff');
    });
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
      {
        method: 'GET',
        path: '/v1/landing',
        reply: json(200, {
          offices: [board],
          strip: [],
          open: { dms: true, rooms: true, activity: true },
        }),
      },
    ]);
    draw();
    const half = screen.getByTestId('auth.hero-half');
    await waitFor(() => {
      expect(
        within(half).queryAllByRole('img', { name: (name) => name.includes(board.title) }),
      ).toHaveLength(1);
    });
    await waitFor(() => {
      expect(half.textContent).not.toContain('School board');
    });
    expect(half.textContent).toContain('City council');
    expect(half.textContent).toContain('Sheriff');
  });

  it('drawings stand in the panel while the offices are on their way', async () => {
    setViewport(1440, 900);
    stub.use([{ method: 'GET', path: '/v1/landing', reply: { kind: 'hang' } }]);
    draw();
    const half = screen.getByTestId('auth.hero-half');
    await waitFor(() => {
      expect(half.textContent).toContain('School board');
    });
    expect(half.textContent).toContain('City council');
    expect(half.textContent).toContain('Sheriff');
  });

  it('a narrow window has no half and asks for no offices', () => {
    draw();
    expect(screen.queryByTestId('auth.hero-half')).toBeNull();
    expect(stub.requests).toEqual([]);
  });

  describe('the band over the form of the first screen', () => {
    const SPARE = 'auth.hero-spare';
    const landingReads = (): number =>
      stub.requests.filter((request) => request.path === '/v1/landing').length;
    /** What the form leaves the band, as the phone lays it out. */
    const leave = (height: number): void => {
      const handler: unknown = Reflect.get(screen.getByTestId(SPARE), '__reactLayoutHandler');
      if (typeof handler !== 'function') throw new Error('the band reports no layout');
      act(() => {
        Reflect.apply(handler, screen.getByTestId(SPARE), [
          { nativeEvent: { layout: { x: 0, y: 0, width: 318, height } } },
        ]);
      });
    };
    const first = (onBack: (() => void) | null = null): JSX.Element => (
      <AuthScreen
        first={true}
        step={null}
        onBack={onBack}
        title="first"
        offline={false}
        action={null}
        testID="step-first"
      >
        <input data-testid="typed" />
      </AuthScreen>
    );
    const office = (): HTMLElement | null =>
      within(screen.getByTestId(SPARE)).queryByRole('img', {
        name: (name) => name.includes(OFFICE.title),
      });

    beforeEach(() => {
      queryClient.get().clear();
      stub.use([{ method: 'GET', path: '/v1/landing', reply: json(200, HIGHLIGHTS) }]);
    });

    it('asks for no office and draws none where the form needs the height', () => {
      draw(first());
      leave(24);
      expect(landingReads()).toBe(0);
      expect(screen.getByTestId(SPARE).childElementCount).toBe(0);
    });

    /** What the row says, with the line breaks of its titles read as the spaces they stand for. */
    const said = (row: HTMLElement): string => row.textContent.replaceAll('\n', ' ');

    it('shows the real ones first and a drawing in each place left, once there is room', async () => {
      draw(first());
      leave(260);
      await waitFor(() => {
        expect(office()).toBeTruthy();
      });
      const row = screen.getByTestId(SPARE);
      expect(said(row)).toContain(OFFICE.title);
      expect(row.textContent).toContain('School board');
      expect(row.textContent).toContain('City council');
      await waitFor(() => {
        expect(row.textContent).not.toContain('Sheriff');
      });
      expect(within(row).queryAllByRole('link')).toEqual([]);
    });

    const highlights = (...offices: OfficeSummary[]): void => {
      stub.use([
        {
          method: 'GET',
          path: '/v1/landing',
          reply: json(200, {
            offices,
            strip: [],
            open: { dms: true, rooms: true, activity: true },
          }),
        },
      ]);
    };

    it('an office on a phone says its place, and its pay where there is room for that too', async () => {
      highlights(fixtureOfficeSummary({ jurisdiction: { ...OFFICE.jurisdiction, name: 'Alder' } }));
      draw(first());
      leave(170);
      await waitFor(() => {
        expect(office()).toBeTruthy();
      });
      const row = screen.getByTestId(SPARE);
      expect(row.textContent).toContain('Alder, ZZ');
      expect(row.textContent).not.toContain('$52,900');
      leave(260);
      expect(row.textContent).toContain('Alder, ZZ');
      expect(row.textContent).toContain('$52,900');
    });

    it('a place too long for its line gives way to its state, and is never cut', async () => {
      const at = (id: string, name: string): OfficeSummary =>
        fixtureOfficeSummary({ id, jurisdiction: { ...OFFICE.jurisdiction, name } });
      highlights(
        at('01890000-0000-7000-8000-0000000003a1', 'Saint Bartholomew of the Northern Hills'),
        at('01890000-0000-7000-8000-0000000003a2', 'Chargoggagoggmanchauggagoggchaubunagungamaugg'),
      );
      draw(first());
      leave(260);
      await waitFor(() => {
        expect(said(screen.getByTestId(SPARE))).toContain(OFFICE.title);
      });
      const row = screen.getByTestId(SPARE);
      expect(within(row).getAllByText('ZZ')).toHaveLength(2);
      expect(row.textContent).not.toContain('…');
    });

    it('a room too low for offices has drawings without words, and reads nothing', async () => {
      draw(first());
      leave(150);
      const row = screen.getByTestId(SPARE);
      await waitFor(() => {
        expect(row.querySelectorAll('svg').length).toBeGreaterThanOrEqual(3);
      });
      expect(row.textContent).toBe('');
      expect(within(row).queryAllByRole('img')).toEqual([]);
      expect(landingReads()).toBe(0);
    });

    it('they fade where they stand when a keyboard takes the room, and the field stays', async () => {
      draw(first());
      const typed = screen.getByTestId<HTMLInputElement>('typed');
      leave(260);
      await waitFor(() => {
        expect(office()).toBeTruthy();
      });
      const row = screen.getByTestId(SPARE).firstElementChild;
      typed.focus();
      leave(24);
      // Still drawn, on its way out, and no longer read out.
      expect(screen.getByTestId(SPARE).firstElementChild).toBe(row);
      expect(row?.getAttribute('aria-hidden')).toBe('true');
      expect(document.activeElement).toBe(typed);
      leave(260);
      expect(row?.getAttribute('aria-hidden')).not.toBe('true');
      expect(screen.getByTestId('typed')).toBe(typed);
      expect(landingReads()).toBe(1);
    });

    it('a person who came from a page has the form alone', () => {
      draw(first(() => undefined));
      expect(screen.queryByTestId('auth.hero-band')).toBeNull();
      expect(landingReads()).toBe(0);
    });

    describe('provider buttons that come late', () => {
      const LATE = 4_500;
      const high = (testID: string): number =>
        Number.parseFloat(getComputedStyle(screen.getByTestId(testID)).minHeight);
      const pass = (ms: number): Promise<void> =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });

      beforeEach(() => {
        vi.useFakeTimers({
          now: NOW,
          toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
        });
        authFake.reset();
        const expiresAt = new Date(NOW.getTime() + HOUR).toISOString();
        const nonce = {
          nonce: 'n'.repeat(43),
          nonceHash: 'hash',
          state: 's'.repeat(43),
          expiresAt,
        };
        stub.use([
          { method: 'GET', path: '/v1/landing', reply: json(200, HIGHLIGHTS) },
          { method: 'POST', path: '/v1/auth/nonce', reply: json(200, nonce) },
        ]);
      });

      afterEach(() => {
        authFake.reset();
      });

      const late = (): void => {
        authFake.scriptAnswer(
          new Promise((resolve) => {
            setTimeout(resolve, LATE);
          }),
        );
      };

      it.each([
        [360, 740],
        [390, 844],
        [430, 932],
        [820, 1180],
      ])('take the room that was kept for them at %i by %i', async (width, height) => {
        setViewport(width, height);
        late();
        draw(<SignInScreen next={null} />);
        await pass(LATE - 100);
        expect(screen.queryByTestId('auth.apple-button')).toBeNull();
        expect(screen.queryByText('or')).toBeNull();
        const field = screen.getByTestId('auth.email-field');
        const kept = [high('auth.or'), high('auth.providers')];
        expect(kept).toEqual([typeRoles.caption.lineHeight, 2 * size.target + space.x3]);
        await pass(200);
        expect(screen.getByTestId('auth.apple-button')).toBeTruthy();
        expect(screen.getByTestId('auth.google-button')).toBeTruthy();
        expect(screen.getByText('or')).toBeTruthy();
        expect([high('auth.or'), high('auth.providers')]).toEqual(kept);
        expect(screen.getByTestId('auth.email-field')).toBe(field);
      });

      it('leave their room where they never come', async () => {
        late();
        const view = draw(<SignInScreen next={null} />);
        const kept = high('auth.providers');
        // The scripts fail: the build offers both, and the device neither.
        authFake.scriptAvailability({ apple: false, google: false });
        await pass(LATE + 100);
        expect(screen.queryByText('or')).toBeNull();
        expect(high('auth.providers')).toBe(kept);
        view.unmount();
        // The next visit knows, and keeps none.
        draw(<SignInScreen next={null} />);
        expect(screen.queryByTestId('auth.providers')).toBeNull();
        expect(screen.queryByTestId('auth.or')).toBeNull();
      });

      it('have no room in a build that offers none', () => {
        authFake.scriptAvailability({ apple: false, google: false });
        draw(<SignInScreen next={null} />);
        expect(screen.getByTestId('auth.email-field')).toBeTruthy();
        expect(screen.queryByTestId('auth.providers')).toBeNull();
        expect(screen.queryByTestId('auth.or')).toBeNull();
      });
    });

    it('a window that turns keeps the form', () => {
      const view = draw(first());
      const typed = screen.getByTestId('typed');
      act(() => {
        setViewport(1180, 820);
      });
      view.rerender(inGroup(first()));
      expect(screen.queryByTestId('auth.hero-band')).toBeNull();
      expect(screen.getByTestId('typed')).toBe(typed);
    });
  });
});
