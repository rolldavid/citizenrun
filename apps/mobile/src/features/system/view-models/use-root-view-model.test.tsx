import { ApiError } from '@citizenrun/shared';
import type { OfficeDetailPublic } from '@citizenrun/shared';
import { useQuery } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetNudgeVisitForTests } from '@/features/nudges';
import { GetAppBarSlot } from '@/features/nudges/root';
import { dailyLimit, resetDailyLimit } from '@/lib/daily-limit';
import {
  peekRememberedNext,
  rememberNext,
  resetNavigationState,
  takeSearchFocusRequest,
} from '@/lib/navigation';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { resetPendingAction } from '@/lib/pending-action';
import { resetPublicPageDataForTests } from '@/lib/public-page-data';
import { resetPushRegistration } from '@/lib/push-registration';
import { resetPushWiring } from '@/lib/push-wiring';
import { clearRetiredPage, useRetiredPage } from '@/lib/retired-page';
import { getSessionPresence, resetSessionPresence } from '@/lib/session-state';
import { getViewerPresence, resetViewerPresenceForTests } from '@/lib/viewer';
import { advanceSession } from '@/lib/session-generation';
import { fixtureMe, fixtureSessionInfo } from '@/lib/view-models/__fixtures__/common';
import { links } from '@/platform/links';
import { queryClient } from '@/platform/query-client';
import { restoreKey } from '@/platform/restore-key';
import { session } from '@/platform/session';
import { PlatformError } from '@/platform/shared';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubRoute } from '@/test/api-stub';
import { ageAssuranceFake } from '@/test/platform/age-assurance';
import { authFake } from '@/test/platform/auth';
import { linksFake } from '@/test/platform/links';
import { pushFake } from '@/test/platform/push';
import { queryClientFake } from '@/test/platform/query-client';
import { restoreKeyFake } from '@/test/platform/restore-key';
import { sessionFake } from '@/test/platform/session';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders, setViewport } from '@/test/render';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls, setRoute } from '@/test/router-mock';
import { FONT_FACES } from '@/ui/fonts';

import { resetColdStartAgeCheck } from '../data/age-signal';
import { adoptMe, readMeFromCache, writeMeToCache } from '../data/me';
import { writeUnreadNotificationsToCache } from '../data/me-unread';
import { resetRestoreKeyAttempt } from '../data/session-restore';
import { resetSystemState, setThemeChoice } from '../data/system-state';

import { resetSuspensionVisit } from './suspension-visit';
import { useNavigationGuard } from './use-navigation-guard';
import { useRootViewModel } from './use-root-view-model';

// The window size jsdom starts with, restored after the tests that change it.
const DEFAULT_VIEWPORT = { width: window.innerWidth, height: window.innerHeight };

const constants = vi.hoisted(() => ({ extra: { variant: 'development' } }));
const splash = vi.hoisted(() => ({ hidden: 0 }));

const near = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock('@/lib/visitor-press', () => ({ askWithPress: near.ask }));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
// The root view-model reads the nudges feature, whose pieces import the module builds of the
// safe-area and svg libraries; the test resolver would pick their CommonJS builds, which load the
// phone files. Nothing here loads an asset.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: constants.extra } } }));
vi.mock('expo-splash-screen', () => ({
  hideAsync: () => {
    splash.hidden += 1;
    return Promise.resolve();
  },
}));

const DELETION = {
  deletionRequestedAt: '2027-01-20T12:00:00.000Z',
  completesBy: '2027-02-19T12:00:00.000Z',
};

let stub: ApiStub;

// What carries a kept press out and what logs out load with the press. Loaded here once: the first load
// can take longer than a case waits.
beforeAll(async () => {
  await import('@/features/auth');
  await import('../data/pending-action-perform');
  await import('../data/end-session');
  await import('@/features/auth');
}, 60_000);

beforeEach(() => {
  splash.hidden = 0;
  stub = installApiStub([]);
  configureTestApiClient({
    onUnauthorized: () => sessionFake.lastCallbacks()?.onUnauthorized(),
    onUpgradeRequired: () => sessionFake.lastCallbacks()?.onUpgradeRequired(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetPendingAction();
  resetSessionPresence();
  resetSystemState();
  resetColdStartAgeCheck();
  resetRestoreKeyAttempt();
  resetPushWiring();
  resetPushRegistration();
  resetSuspensionVisit();
  constants.extra.variant = 'development';
});

function meRoute(me = fixtureMe()): StubRoute {
  return { method: 'GET', path: '/v1/me', reply: json(200, me) };
}

function endLocalCalls() {
  return sessionFake.calls.filter((call) => call.op === 'endLocal');
}

function requestsTo(method: string, path: string) {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

function render() {
  return renderHookWithClient(() => useRootViewModel());
}

async function readyHook() {
  const hook = render();
  await waitFor(() => {
    expect(hook.result.current.boot).toBe('ready');
  });
  return hook;
}

/** Lets pending promise callbacks (the fonts answer, a request) run inside act. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('useRootViewModel', () => {
  it('starts the modules in order before the app is ready', async () => {
    const order = [
      vi.spyOn(storage, 'hydrate'),
      vi.spyOn(session, 'configure'),
      vi.spyOn(session, 'hydrate'),
      vi.spyOn(queryClient, 'start'),
    ];
    const { result } = render();
    expect(result.current.boot).toBe('starting');
    await waitFor(() => {
      expect(result.current.boot).toBe('ready');
    });
    const calls = order.map((spy) => {
      expect(spy).toHaveBeenCalledTimes(1);
      return spy.mock.invocationCallOrder[0] ?? 0;
    });
    expect(calls).toEqual([...calls].sort((a, b) => a - b));
    expect(sessionFake.lastCallbacks()).not.toBeNull();
  });

  it('boot follows the platform start', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(storage, 'hydrate').mockImplementation(() => gate);

    setRoute('/explore');
    const { result } = render();
    await settle();
    expect(result.current.boot).toBe('starting');
    expect(result.current.themeChoice).toBe('system');
    expect(splash.hidden).toBe(0);

    await act(async () => {
      release();
      await gate;
    });
    await waitFor(() => {
      expect(result.current.boot).toBe('ready');
    });
    expect(splash.hidden).toBe(1);
  });

  describe('the splash (D-195)', () => {
    /** Me stays on its way until the returned function brings it. */
    function holdMe(me = fixtureMe()): () => void {
      stub.use([{ method: 'GET', path: '/v1/me', reply: { kind: 'hang' } }]);
      return () => {
        act(() => {
          writeMeToCache(queryClient.get(), me);
        });
      };
    }

    it('stays while the start leads on, and goes once the person stands on Explore', async () => {
      sessionFake.scriptPresence('present');
      const answerMe = holdMe();
      setRoute('/');
      await readyHook();
      await settle();
      expect(splash.hidden).toBe(0);
      act(() => {
        setRoute('/explore');
      });
      // Who is here is not known yet, and Explore is public: nobody waits for that.
      await waitFor(() => {
        expect(splash.hidden).toBe(1);
      });
      answerMe();
    });

    it('goes at once where the app starts on a page of its own', async () => {
      sessionFake.scriptPresence('present');
      setRoute('/activity');
      holdMe();
      await readyHook();
      expect(splash.hidden).toBe(1);
    });

    it('goes when a system screen stands in the way of the start', async () => {
      sessionFake.scriptPresence('present');
      const suspension = { reason: 'legal', since: '2027-02-01T00:00:00.000Z' } as const;
      stub.use([meRoute(fixtureMe({ status: 'suspended', suspension }))]);
      setRoute('/');
      const { result } = await readyHook();
      await waitFor(() => {
        expect(result.current.system).toBe('suspended');
      });
      expect(splash.hidden).toBe(1);
    });

    it('goes on Explore when Me does not come', async () => {
      sessionFake.scriptPresence('present');
      stub.use([{ method: 'GET', path: '/v1/me', reply: apiError(403, 'forbidden') }]);
      setRoute('/explore');
      await readyHook();
      await waitFor(() => {
        expect(splash.hidden).toBe(1);
      });
      expect(getSessionPresence()).toBe('present');
    });

    it('goes when the server ends the stored session', async () => {
      sessionFake.scriptPresence('present');
      stub.use([{ method: 'GET', path: '/v1/me', reply: apiError(401, 'unauthenticated') }]);
      setRoute('/explore');
      await readyHook();
      await waitFor(() => {
        expect(splash.hidden).toBe(1);
      });
      await waitFor(() => {
        expect(getSessionPresence()).toBe('absent');
      });
    });
  });

  it('what a visitor pressed is sent once after they land, and not before', async () => {
    const path = '/v1/offices/01890000-0000-7000-8000-000000009901/bookmark';
    // As the app starts again after a provider's sign-in page.
    storageFake.seed({
      'action.pending': {
        action: {
          kind: 'bookmark_office',
          officeId: '01890000-0000-7000-8000-000000009901',
          slug: 'wren-county-clerk',
        },
        from: 'page',
        savedAt: new Date().toISOString(),
      },
    });
    setRoute('/');
    sessionFake.scriptPresence('present');
    stub.use([meRoute(), { method: 'POST', path, reply: json(200, {}) }]);
    const { rerender } = await readyHook();
    await waitFor(() => {
      expect(requestsTo('POST', path)).toHaveLength(1);
    });
    rerender();
    await settle();
    expect(requestsTo('POST', path)).toHaveLength(1);
  });

  it('loads the page anew after a sign-in where private chats may follow, before anything else is done', async () => {
    const path = '/v1/offices/01890000-0000-7000-8000-000000009901/bookmark';
    const me = fixtureMe();
    const flags = { ...me.flags, protectedChats: { enabled: true, message: null } };
    storageFake.seed({
      'action.pending': {
        action: {
          kind: 'bookmark_office',
          officeId: '01890000-0000-7000-8000-000000009901',
          slug: 'wren-county-clerk',
        },
        from: 'page',
        savedAt: new Date().toISOString(),
      },
    });
    authFake.putScripts();
    setRoute('/');
    sessionFake.scriptPresence('present');
    stub.use([meRoute({ ...me, flags }), { method: 'POST', path, reply: json(200, {}) }]);
    await readyHook();
    await waitFor(() => {
      expect(authFake.calls).toContainEqual({ op: 'leaveScripts' });
    });
    await settle();
    // The press waits in the tab for the page that comes.
    expect(requestsTo('POST', path)).toEqual([]);
    expect(storage.get('action.pending')).not.toBeNull();
    authFake.reset();
  });

  it('a read past the daily limit is known to every screen', async () => {
    await readyHook();
    const used = new ApiError('daily_limit_reached', { retryAfterSeconds: 60 });
    await act(async () => {
      await queryClient
        .get()
        .query({ queryKey: ['fixture'], queryFn: () => Promise.reject(used), retry: false })
        .catch(() => undefined);
    });
    expect(dailyLimit()).not.toBeNull();
    resetDailyLimit();
  });

  it('reads the theme from storage', async () => {
    storageFake.seed({ theme: 'light' });
    const { result } = await readyHook();
    expect(result.current.themeChoice).toBe('light');
  });

  it('follows the system theme when none is stored', async () => {
    const { result } = await readyHook();
    expect(result.current.themeChoice).toBe('system');
  });

  it('follows the appearance choice', async () => {
    const { result } = await readyHook();
    act(() => {
      setThemeChoice('dark');
    });
    expect(result.current.themeChoice).toBe('dark');
  });

  it('takes the fonts-ready answer', async () => {
    const fontsReady = vi.spyOn(links, 'fontsReady');
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.fontsReady).toBe(true);
    });
    expect(fontsReady).toHaveBeenCalledTimes(1);
    expect(fontsReady.mock.calls[0]?.[0]).toBe(FONT_FACES);
  });

  it('keeps fonts not ready on a false answer', async () => {
    linksFake.scriptFontsReady(false);
    const fontsReady = vi.spyOn(links, 'fontsReady');
    const { result } = await readyHook();
    await settle();
    expect(fontsReady).toHaveBeenCalledTimes(1);
    expect(result.current.fontsReady).toBe(false);
  });

  it('asks again for the fonts when the network comes back', async () => {
    linksFake.scriptFontsReady(false);
    const fontsReady = vi.spyOn(links, 'fontsReady');
    const { result } = await readyHook();
    await settle();
    expect(fontsReady).toHaveBeenCalledTimes(1);

    act(() => {
      queryClientFake.setOnline(false);
    });
    await settle();
    expect(fontsReady).toHaveBeenCalledTimes(1);

    act(() => {
      queryClientFake.setOnline(true);
    });
    await settle();
    expect(fontsReady).toHaveBeenCalledTimes(2);
    expect(result.current.fontsReady).toBe(false);

    linksFake.scriptFontsReady(true);
    act(() => {
      queryClientFake.setOnline(false);
    });
    act(() => {
      queryClientFake.setOnline(true);
    });
    await waitFor(() => {
      expect(result.current.fontsReady).toBe(true);
    });
    expect(fontsReady).toHaveBeenCalledTimes(3);

    // A true answer ends the subscription.
    act(() => {
      queryClientFake.setOnline(false);
    });
    act(() => {
      queryClientFake.setOnline(true);
    });
    await settle();
    expect(fontsReady).toHaveBeenCalledTimes(3);
  });

  it('shows the update screen when an upgrade is blocked', async () => {
    const { result } = await readyHook();
    act(() => {
      setRoute('/explore');
    });
    expect(result.current.system).toBeNull();
    expect(result.current.shell.mode).toBe('app');

    linksFake.scriptReloadOnce('upgrade_required', [false]);
    const callbacks = sessionFake.lastCallbacks();
    expect(callbacks).not.toBeNull();
    act(() => {
      callbacks?.onUpgradeRequired();
    });
    expect(result.current.system).toBe('update');
    expect(result.current.shell.mode).toBe('bare');
    expect(result.current.shell.active).toBeNull();
  });

  it('gives the shell the route and the signed-out values', async () => {
    setRoute('/explore');
    const { result } = await readyHook();
    expect(result.current.shell).toEqual({
      mode: 'app',
      active: 'explore',
      unread: { chats: 0, activity: 0 },
      viewer: 'visitor',
      account: null,
      page: null,
      searchKey: true,
      signedIn: false,
      showGetAppBar: false,
      suspended: null,
    });
    act(() => {
      setRoute('/no-such-page');
    });
    expect(result.current.shell.mode).toBe('app');
    expect(result.current.shell.active).toBeNull();
  });

  it('stays signed out without asking for Me when the phone has no session', async () => {
    sessionFake.scriptPresence('absent');
    const { result } = await readyHook();
    await settle();
    expect(requestsTo('GET', '/v1/me')).toEqual([]);
    expect(result.current.shell.signedIn).toBe(false);
    expect(getSessionPresence()).toBe('absent');
  });

  describe('the restore key', () => {
    const B64 = 'Zml4dHVyZQ';
    const NONCE_ROUTE: StubRoute = {
      method: 'POST',
      path: '/v1/auth/nonce',
      reply: json(200, {
        nonce: 'n'.repeat(43),
        nonceHash: 'h'.repeat(43),
        state: 's'.repeat(43),
        expiresAt: '2027-01-15T12:10:00.000Z',
      }),
    };
    const KEY_ROUTE: StubRoute = {
      method: 'POST',
      path: '/v1/auth/restore-key',
      reply: { kind: 'empty', status: 204 },
    };

    beforeEach(() => {
      restoreKeyFake.scriptGet({
        kind: 'found',
        responseJson: JSON.stringify({
          id: B64,
          type: 'public-key',
          response: { clientDataJSON: B64, authenticatorData: B64, signature: B64 },
        }),
      });
      restoreKeyFake.scriptCreate({
        kind: 'created',
        cloudBackup: false,
        responseJson: JSON.stringify({
          id: B64,
          type: 'public-key',
          response: { clientDataJSON: B64, attestationObject: B64 },
        }),
      });
    });

    it('signs a new phone in behind the splash, then makes its own key', async () => {
      const info = fixtureSessionInfo();
      sessionFake.scriptPresence('absent');
      stub.use([
        NONCE_ROUTE,
        KEY_ROUTE,
        meRoute(info.me),
        { method: 'POST', path: '/v1/auth/restore', reply: json(200, info) },
      ]);
      let release: (value: { kind: 'found' }) => void = () => undefined;
      vi.spyOn(restoreKey, 'probe').mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        }),
      );

      const { result } = render();
      await settle();
      expect(result.current.boot).toBe('starting');
      expect(splash.hidden).toBe(0);

      act(() => {
        release({ kind: 'found' });
      });
      await waitFor(() => {
        expect(result.current.boot).toBe('ready');
      });
      // The first screen is the signed-in one.
      expect(result.current.shell.signedIn).toBe(true);
      expect(getSessionPresence()).toBe('present');
      expect(readMeFromCache(queryClient.get())).toEqual(info.me);
      expect(sessionFake.calls).toContainEqual({ op: 'adopt', hasToken: true });
      await waitFor(() => {
        expect(restoreKey.isRegistered()).toBe(true);
      });
      expect(requestsTo('POST', '/v1/auth/restore-key')).toHaveLength(1);
    });

    it('a failed restore is the normal signed-out app', async () => {
      sessionFake.scriptPresence('absent');
      restoreKeyFake.scriptProbe({ kind: 'found' });
      stub.use([{ ...NONCE_ROUTE, reply: { kind: 'network_error' } }]);
      const { result } = await readyHook();
      expect(result.current.shell.signedIn).toBe(false);
      expect(result.current.system).toBeNull();
      expect(getSessionPresence()).toBe('absent');
      expect(restoreKeyFake.calls).toEqual([{ op: 'probe' }]);
    });

    it('a stored session is never restored, and gets a key when it has none', async () => {
      sessionFake.scriptPresence('present');
      stub.use([NONCE_ROUTE, KEY_ROUTE, meRoute()]);
      await readyHook();
      await waitFor(() => {
        expect(restoreKey.isRegistered()).toBe(true);
      });
      expect(restoreKeyFake.calls.map((call) => call.op)).not.toContain('probe');
      expect(requestsTo('POST', '/v1/auth/restore-key')).toHaveLength(1);
    });

    it('leaves the start of an iPhone and the web as it is', async () => {
      restoreKeyFake.setSupported(false);
      for (const presence of ['absent', 'present', 'unknown'] as const) {
        sessionFake.scriptPresence(presence);
        stub.use([NONCE_ROUTE, KEY_ROUTE, meRoute()]);
        const hook = await readyHook();
        await settle();
        hook.unmount();
        resetSessionPresence();
        resetSystemState();
      }
      expect(restoreKeyFake.calls).toEqual([]);
      expect(requestsTo('POST', '/v1/auth/nonce')).toEqual([]);
    });
  });

  it('loads Me for a stored session', async () => {
    sessionFake.scriptPresence('present');
    stub.use([meRoute()]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });
    expect(getSessionPresence()).toBe('present');
    expect(requestsTo('GET', '/v1/me')).toHaveLength(1);
  });

  it('marks the session present once Me loads on the web', async () => {
    sessionFake.scriptPresence('unknown');
    stub.use([meRoute()]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });
    expect(getSessionPresence()).toBe('present');
  });

  it('draws the shell for a visitor while Me fails on the web, and redirects nobody', async () => {
    sessionFake.scriptPresence('unknown');
    setRoute('/explore');
    stub.use([{ method: 'GET', path: '/v1/me', reply: apiError(503, 'unavailable') }]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.viewer).toBe('visitor');
    });
    expect(result.current.shell).toMatchObject({ mode: 'app', active: 'explore', signedIn: false });
    expect(getViewerPresence()).toBe('signedOut');
    // Nothing is known, so nothing is ended and nobody is sent away.
    expect(getSessionPresence()).toBe('unknown');
    expect(endLocalCalls()).toEqual([]);
    expect(routerCalls).toEqual([]);

    // The answer takes over when it comes.
    stub.use([meRoute()]);
    await act(async () => {
      await queryClient.get().refetchQueries();
    });
    await waitFor(() => {
      expect(result.current.shell).toMatchObject({ viewer: 'account', signedIn: true });
    });
    expect(getSessionPresence()).toBe('present');
    expect(getViewerPresence()).toBe('signedIn');
  });

  it('treats a 401 from Me as a logout and opens sign-in from a session route', async () => {
    sessionFake.scriptPresence('unknown');
    setRoute('/settings/export');
    stub.use([{ method: 'GET', path: '/v1/me', reply: apiError(401, 'unauthenticated') }]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/sign-in?next=%2Fsettings%2Fexport' }]);
    });
    // On the web no session was seen in this page load, so nothing on the device is ended.
    expect(endLocalCalls()).toEqual([]);
    expect(getSessionPresence()).toBe('absent');
    expect(result.current.shell.signedIn).toBe(false);
    // Absent stops the query: the 401 is not asked again.
    await settle();
    expect(requestsTo('GET', '/v1/me')).toHaveLength(1);
  });

  it('ends a stored session the server refuses and opens sign-in from a session route', async () => {
    sessionFake.scriptPresence('present');
    setRoute('/settings/export');
    stub.use([{ method: 'GET', path: '/v1/me', reply: apiError(401, 'unauthenticated') }]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/sign-in?next=%2Fsettings%2Fexport' }]);
    });
    expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'unauthorized' }]);
    expect(getSessionPresence()).toBe('absent');
    expect(result.current.shell.signedIn).toBe(false);
  });

  it("leaves a web visitor's public queries running when Me answers 401", async () => {
    sessionFake.scriptPresence('unknown');
    // The web file empties the cache, which drops the queries in flight.
    const endLocal = vi.spyOn(session, 'endLocal').mockImplementation(() => {
      queryClient.clear();
      return Promise.resolve();
    });
    let answer: (value: string) => void = () => undefined;
    const answered = new Promise<string>((resolve) => {
      answer = resolve;
    });
    // A public screen's query, in a tree of its own, so the root's renders do not touch it.
    const publicQuery = renderHookWithClient(() =>
      useQuery({ queryKey: ['public-probe'], queryFn: () => answered }, queryClient.get()),
    );
    expect(publicQuery.result.current.status).toBe('pending');
    stub.use([{ method: 'GET', path: '/v1/me', reply: apiError(401, 'unauthenticated') }]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(getSessionPresence()).toBe('absent');
    });
    await settle();
    expect(endLocal).not.toHaveBeenCalled();
    expect(routerCalls).toEqual([]);
    expect(result.current.shell.signedIn).toBe(false);

    await act(async () => {
      answer('ready');
      await answered;
    });
    await waitFor(() => {
      expect(publicQuery.result.current.data).toBe('ready');
    });
  });

  it('signs the shell out at once when a session ends on a public route', async () => {
    sessionFake.scriptPresence('present');
    stub.use([meRoute()]);
    // The phone file deletes the token before it empties the cache.
    let release: () => void = () => undefined;
    const tokenDeleted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const endLocal = vi.spyOn(session, 'endLocal').mockImplementation(async () => {
      await tokenDeleted;
      queryClient.clear();
    });
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });

    await act(async () => {
      sessionFake.lastCallbacks()?.onUnauthorized();
      await Promise.resolve();
    });
    expect(endLocal).toHaveBeenCalledWith('unauthorized');
    expect(result.current.shell.signedIn).toBe(false);

    await act(async () => {
      release();
      await tokenDeleted;
    });
    await settle();
    expect(getSessionPresence()).toBe('absent');
    expect(result.current.shell.signedIn).toBe(false);
    expect(routerCalls).toEqual([]);
  });

  it('shows the agreements sheet when a document changed', async () => {
    const me = fixtureMe();
    sessionFake.scriptPresence('present');
    stub.use([meRoute(fixtureMe({ consents: { ...me.consents, needed: ['terms'] } }))]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.system).toBe('agreements');
    });
    expect(result.current.shell.mode).toBe('app');

    act(() => {
      setRoute('/settings/export');
    });
    expect(result.current.system).toBeNull();
  });

  it('lets a person in who agreed to an older version that is still enough', async () => {
    const me = fixtureMe();
    const older = { agreedVersion: '2026-11-25', currentVersion: '2026-12-31' };
    sessionFake.scriptPresence('present');
    stub.use([
      meRoute(
        fixtureMe({
          consents: { terms: older, contentPolicy: older, privacyPolicy: older, needed: [] },
        }),
      ),
    ]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });
    await settle();
    expect(me.onboardingStep).toBe('done');
    expect(result.current.system).toBeNull();
    expect(result.current.shell.mode).toBe('app');
  });

  it('reports a minor signal at a cold start', async () => {
    sessionFake.scriptPresence('present');
    ageAssuranceFake.scriptSignal({ kind: 'minor', tier: 'declared', under13: false });
    stub.use([meRoute(), { method: 'POST', path: '/v1/me/age', reply: json(202, DELETION) }]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.system).toBe('adultsOnly');
    });
    expect(requestsTo('POST', '/v1/me/age')).toHaveLength(1);
    expect(requestsTo('POST', '/v1/me/age')[0]?.body).toStrictEqual({
      result: 'under_18',
      sourceTier: 'declared',
    });
    expect(sessionFake.calls).toContainEqual({ op: 'endLocal', reason: 'account_minor' });
    expect(result.current.shell.mode).toBe('bare');
  });

  it('does not ask the store where it cannot answer', async () => {
    ageAssuranceFake.setStoreSignalSupported(false);
    sessionFake.scriptPresence('present');
    stub.use([meRoute()]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });
    await settle();
    expect(ageAssuranceFake.calls.filter((call) => call.op === 'requestStoreSignal')).toEqual([]);
    expect(requestsTo('POST', '/v1/me/age')).toEqual([]);
  });

  it("leads the shell's items to their targets", async () => {
    sessionFake.scriptPresence('present');
    stub.use([meRoute()]);
    setRoute('/activity');
    const signedIn = await readyHook();
    await waitFor(() => {
      expect(signedIn.result.current.shell.signedIn).toBe(true);
    });
    act(() => {
      signedIn.result.current.onNavigate('profile');
    });
    act(() => {
      signedIn.result.current.onNavigate('explore');
    });
    expect(routerCalls).toEqual([
      { op: 'push', path: '/profile' },
      { op: 'push', path: '/explore' },
    ]);
    signedIn.unmount();

    resetRouterMock();
    resetSystemState();
    resetSessionPresence();
    queryClientFake.reset();
    sessionFake.scriptPresence('absent');
    const signedOut = await readyHook();
    act(() => {
      signedOut.result.current.onNavigate('profile');
    });
    expect(routerCalls).toEqual([{ op: 'push', path: '/sign-in?next=%2Fprofile' }]);
  });

  it("leads a visitor's rows and prompts, and comes back to the page they were on", async () => {
    sessionFake.scriptPresence('absent');
    setViewport(1440, 900);
    setRoute('/explore');
    const { result } = await readyHook();
    for (const press of ['onSignUp', 'onLogIn'] as const) {
      act(() => {
        setRoute('/explore');
      });
      act(() => {
        result.current[press]();
      });
    }
    expect(routerCalls).toEqual([
      { op: 'push', path: '/sign-in?next=%2Fexplore' },
      { op: 'push', path: '/sign-in?next=%2Fexplore' },
    ]);
  });

  it('stands in the frame of whom the page was written for before it knows who is here', async () => {
    const me: StubRoute = { method: 'GET', path: '/v1/me', reply: { kind: 'hang' } };
    sessionFake.scriptPresence('unknown');
    setViewport(1440, 900);
    setRoute('/explore');
    stub.use([me]);
    linksFake.scriptPageViewer('account');
    const account = await readyHook();
    expect(getSessionPresence()).toBe('unknown');
    expect(account.result.current.shell).toMatchObject({
      mode: 'app',
      viewer: 'account',
      active: 'explore',
      signedIn: false,
    });
    // Its rows lead where an account's do, and not to sign-in.
    act(() => {
      account.result.current.onNavigate('chats');
    });
    expect(routerCalls.at(-1)?.path).toBe('/chats');
    account.unmount();

    setRoute('/explore');
    linksFake.scriptPageViewer('visitor');
    const visitor = await readyHook();
    expect(visitor.result.current.shell).toMatchObject({ mode: 'app', viewer: 'visitor' });
    visitor.unmount();
  });

  it('asks where a visitor is with their press on Explore, and at no other', async () => {
    near.ask.mockClear();
    sessionFake.scriptPresence('absent');
    setRoute('/');
    const visitor = await readyHook();
    act(() => {
      visitor.result.current.onNavigate('chats');
      visitor.result.current.onSearch();
    });
    expect(near.ask).not.toHaveBeenCalled();
    act(() => {
      visitor.result.current.onNavigate('explore');
    });
    expect(near.ask).toHaveBeenCalledOnce();
    expect(routerCalls.at(-1)?.path).toBe('/explore');
    // From an office, whose row in the menu is Explore already.
    act(() => {
      visitor.result.current.onReselect('explore');
    });
    expect(near.ask).toHaveBeenCalledTimes(2);
    visitor.unmount();

    near.ask.mockClear();
    resetSystemState();
    resetSessionPresence();
    sessionFake.scriptPresence('present');
    stub.use([meRoute()]);
    setRoute('/activity');
    const account = await readyHook();
    await waitFor(() => {
      expect(account.result.current.shell.signedIn).toBe(true);
    });
    act(() => {
      account.result.current.onNavigate('explore');
      account.result.current.onReselect('explore');
    });
    expect(near.ask).not.toHaveBeenCalled();
  });

  it("asks nothing of the server for a visitor's rail", async () => {
    sessionFake.scriptPresence('absent');
    setViewport(1440, 900);
    setRoute('/explore');
    await readyHook();
    await settle();
    expect(requestsTo('GET', '/v1/corrections')).toHaveLength(0);
  });

  it("leads the account menu's rows, and logs out once", async () => {
    sessionFake.scriptPresence('present');
    stub.use([
      meRoute(),
      { method: 'POST', path: '/v1/auth/logout', reply: { kind: 'empty', status: 204 } },
    ]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.account).not.toBeNull();
    });
    act(() => {
      result.current.onSettings();
    });
    act(() => {
      result.current.onAppearance();
    });
    expect(routerCalls).toEqual([
      { op: 'push', path: '/settings' },
      { op: 'push', path: '/settings/appearance' },
    ]);
    act(() => {
      result.current.onLogOut();
      result.current.onLogOut();
    });
    await waitFor(() => {
      expect(result.current.shell.viewer).toBe('visitor');
    });
    await waitFor(() => {
      expect(routerCalls).toContainEqual({ op: 'dismissTo', path: '/' });
    });
    expect(requestsTo('POST', '/v1/auth/logout')).toHaveLength(1);
  });

  it('goes on telling the server of a logout it has not confirmed, and restores nobody', async () => {
    sessionFake.scriptPresence('absent');
    sessionFake.scriptUnconfirmedEnd(null);
    stub.use([{ method: 'POST', path: '/v1/auth/logout', reply: { kind: 'empty', status: 204 } }]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(sessionFake.unconfirmedCount()).toBe(0);
    });
    expect(requestsTo('POST', '/v1/auth/logout').map((request) => request.body)).toEqual([
      { again: true },
    ]);
    expect(result.current.shell.viewer).toBe('visitor');
    expect(requestsTo('GET', '/v1/me')).toEqual([]);
  });

  it('takes what others wrote off the device once it is known who is here', async () => {
    const drop = vi.spyOn(storage, 'dropOthersData');
    sessionFake.scriptPresence('present');
    stub.use([meRoute()]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.account).not.toBeNull();
    });
    expect(drop).toHaveBeenCalled();
    drop.mockRestore();
  });

  it('takes nothing of anybody off the device where the server names somebody who did not sign in', async () => {
    const drop = vi.spyOn(storage, 'dropOthersData');
    advanceSession('01890000-0000-7000-8000-0000000071b1');
    sessionFake.scriptPresence('present');
    stub.use([meRoute()]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.account).not.toBeNull();
    });
    expect(drop).not.toHaveBeenCalled();
    drop.mockRestore();
    advanceSession();
  });

  it('notes that private chats have begun for who signed in as soon as the server says it once', async () => {
    advanceSession(fixtureMe().id);
    sessionFake.scriptPresence('present');
    stub.use([meRoute()]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.account).not.toBeNull();
    });
    expect(storage.privateChatsNotes()).toEqual([]);
    const client = queryClient.get();
    const me = fixtureMe();
    const flags = { ...me.flags, protectedChats: { enabled: true, message: null } };
    act(() => {
      writeMeToCache(client, { ...me, flags });
    });
    const noted = [{ person: me.id, until: null }];
    await waitFor(() => {
      expect(storage.privateChatsNotes()).toEqual(noted);
    });
    // Taking it back changes nothing.
    act(() => {
      writeMeToCache(client, me);
    });
    expect(storage.privateChatsNotes()).toEqual(noted);
  });

  it('says it where the code of Log out does not arrive, and the next press logs out', async () => {
    sessionFake.scriptPresence('present');
    stub.use([
      meRoute(),
      { method: 'POST', path: '/v1/auth/logout', reply: { kind: 'empty', status: 204 } },
    ]);
    const failures: OptimisticFailure[] = [];
    const stop = subscribeOptimisticFailures((failure) => {
      failures.push(failure);
    });
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.account).not.toBeNull();
    });
    vi.doMock('../data/end-session', () => {
      throw new Error('the code did not arrive');
    });
    act(() => {
      result.current.onLogOut();
    });
    await waitFor(() => {
      expect(failures).toMatchObject([{ action: 'logOut', code: 'internal' }]);
    });
    expect(result.current.shell.viewer).not.toBe('visitor');
    expect(requestsTo('POST', '/v1/auth/logout')).toHaveLength(0);

    vi.doUnmock('../data/end-session');
    act(() => {
      result.current.onLogOut();
    });
    await waitFor(() => {
      expect(requestsTo('POST', '/v1/auth/logout')).toHaveLength(1);
    });
    expect(failures).toHaveLength(1);
    stop();
  });

  it('changes the tab between tabs, and goes back to the tabs from what stands over them', async () => {
    sessionFake.scriptPresence('present');
    stub.use([meRoute()]);
    setRoute('/explore');
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });
    act(() => {
      result.current.onNavigate('campaigns');
    });
    for (const over of ['/office/x', '/chats', '/chats/dm/c1', '/settings']) {
      act(() => {
        setRoute(over);
      });
      act(() => {
        result.current.onNavigate('explore');
      });
    }
    expect(routerCalls).toEqual([
      { op: 'push', path: '/campaigns' },
      ...Array.from({ length: 4 }, () => ({ op: 'dismissTo', path: '/explore' })),
    ]);
  });

  it('asks a visitor to sign in for a private destination, and names it', async () => {
    sessionFake.scriptPresence('absent');
    setRoute('/explore');
    const { result } = await readyHook();
    act(() => {
      result.current.onNavigate('campaigns');
    });
    expect(routerCalls).toEqual([{ op: 'push', path: '/sign-in?next=%2Fcampaigns' }]);
  });

  it('the key of search leads to the field of Explore', async () => {
    sessionFake.scriptPresence('present');
    stub.use([meRoute()]);
    setRoute('/chats');
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });
    act(() => {
      result.current.onSearch();
    });
    expect(routerCalls.at(-1)).toEqual({ op: 'dismissTo', path: '/explore' });
    expect(takeSearchFocusRequest()).toBe(true);
  });

  describe('Log out pressed by a person who is gone before its code is here', () => {
    const SECOND = fixtureMe({ id: '0190a1b2-0000-7000-8000-0000000000b2', handle: 'second' });

    /** The first person presses, their session runs out, and the second signs in before the code comes. */
    async function pressedByTheFirst(code: 'comes' | 'fails') {
      sessionFake.scriptPresence('present');
      let me = fixtureMe();
      stub.use([
        { method: 'GET', path: '/v1/me', reply: () => json(200, me) },
        { method: 'POST', path: '/v1/auth/logout', reply: { kind: 'empty', status: 204 } },
      ]);
      const failures: OptimisticFailure[] = [];
      const stop = subscribeOptimisticFailures((failure) => {
        failures.push(failure);
      });
      const { result } = await readyHook();
      await waitFor(() => {
        expect(result.current.shell.account).not.toBeNull();
      });
      let arrive: () => void = () => undefined;
      const ready = new Promise<void>((resolve) => {
        arrive = resolve;
      });
      vi.doMock('../data/end-session', async () => {
        await ready;
        if (code === 'fails') throw new Error('the code did not arrive');
        return vi.importActual('../data/end-session');
      });
      act(() => {
        result.current.onLogOut();
      });
      me = SECOND;
      await act(async () => {
        await session.endLocal('unauthorized');
        await session.adopt({ token: 'fixture', expiresAt: '2028-01-01T00:00:00.000Z' });
        queryClient.get().clear();
        adoptMe(queryClient.get(), SECOND);
      });
      const letCodeCome = () =>
        act(async () => {
          arrive();
          await vi.dynamicImportSettled();
        });
      return { result, failures, letCodeCome, stop };
    }

    function logoutsHere() {
      return endLocalCalls().filter((call) => call.reason === 'logout');
    }

    afterEach(() => {
      vi.doUnmock('../data/end-session');
    });

    it('logs out nobody else, who can still log out themselves', async () => {
      const { result, letCodeCome, stop } = await pressedByTheFirst('comes');
      await letCodeCome();
      expect(logoutsHere()).toEqual([]);
      expect(requestsTo('POST', '/v1/auth/logout')).toEqual([]);
      expect(readMeFromCache(queryClient.get())?.id).toBe(SECOND.id);
      expect(routerCalls).toEqual([]);

      act(() => {
        result.current.onLogOut();
      });
      await waitFor(() => {
        expect(requestsTo('POST', '/v1/auth/logout')).toHaveLength(1);
      });
      stop();
    });

    it("does not hold up the next person's own press", async () => {
      const { result, letCodeCome, stop } = await pressedByTheFirst('comes');
      act(() => {
        result.current.onLogOut();
      });
      await letCodeCome();
      await waitFor(() => {
        expect(logoutsHere()).toHaveLength(1);
      });
      expect(getSessionPresence()).toBe('absent');
      stop();
    });

    it('tells the next person nothing where the code does not come', async () => {
      const { failures, letCodeCome, stop } = await pressedByTheFirst('fails');
      await letCodeCome();
      expect(failures).toEqual([]);
      expect(logoutsHere()).toEqual([]);
      stop();
    });
  });

  it("dismisses to the item's root when it is chosen again", async () => {
    const { result } = await readyHook();
    act(() => {
      result.current.onReselect('campaigns');
    });
    expect(routerCalls).toEqual([{ op: 'dismissTo', path: '/campaigns' }]);
  });

  it('forgets the remembered next once the person lands', async () => {
    rememberNext('/settings');
    sessionFake.scriptPresence('present');
    stub.use([meRoute()]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });
    await waitFor(() => {
      expect(peekRememberedNext()).toBeNull();
    });
  });

  it('keeps the remembered next on a sign-in route', async () => {
    rememberNext('/settings');
    sessionFake.scriptPresence('present');
    setRoute('/sign-in');
    stub.use([meRoute()]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });
    await settle();
    expect(peekRememberedNext()).toBe('/settings');
  });

  it('a visitor starts on the landing, on a phone as on the web', async () => {
    for (const web of [false, true]) {
      sessionFake.scriptPresence('absent');
      linksFake.appPromotionSupported = web;
      setRoute('/');
      const { result, unmount } = renderHookWithClient(() => {
        useNavigationGuard();
        return useRootViewModel();
      });
      await waitFor(() => {
        expect(result.current.shell.viewer, String(web)).toBe('visitor');
      });
      await settle();
      expect(result.current.shell.mode).toBe('bare');
      expect(routerCalls, String(web)).toEqual([]);
      unmount();
      resetRouterMock();
      resetNavigationState();
      resetSessionPresence();
    }
  });

  it('redirects nothing by itself', async () => {
    sessionFake.scriptPresence('absent');
    await readyHook();
    await settle();
    expect(routerCalls).toEqual([]);
  });

  it('the Chats badge counts every chat with something new once onboarding is done', async () => {
    sessionFake.scriptPresence('present');
    stub.use([
      meRoute(),
      {
        method: 'GET',
        path: '/v1/chats/unread',
        reply: json(200, {
          dms: 1,
          groups: 1,
          discussions: 2,
          requests: 2,
          invitations: 1,
          threads: 4,
          refreshSeconds: 60,
        }),
      },
    ]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.unread).toEqual({ chats: 4, activity: 0 });
    });
    expect(requestsTo('GET', '/v1/chats/unread')).toHaveLength(1);
    expect(requestsTo('GET', '/v1/messages/unread-count')).toEqual([]);
  });

  it('asks for no counts of chats during sign-up', async () => {
    sessionFake.scriptPresence('present');
    stub.use([meRoute(fixtureMe({ onboardingStep: 'issues' }))]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });
    await settle();
    expect(requestsTo('GET', '/v1/chats/unread')).toEqual([]);
    expect(result.current.shell.unread.chats).toBe(0);
  });

  it('unread follows Me', async () => {
    sessionFake.scriptPresence('present');
    stub.use([meRoute(fixtureMe({ unreadNotifications: 3 }))]);
    const { result, client } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.unread).toEqual({ chats: 0, activity: 3 });
    });
    act(() => {
      writeUnreadNotificationsToCache(client, 0);
    });
    await waitFor(() => {
      expect(result.current.shell.unread.activity).toBe(0);
    });
  });

  it('push is wired after boot', async () => {
    sessionFake.scriptPresence('present');
    stub.use([
      meRoute(fixtureMe({ role: 'admin' })),
      { method: 'POST', path: '/v1/me/push-tokens', reply: { kind: 'empty', status: 204 } },
    ]);
    const { result } = render();
    expect(result.current.boot).toBe('starting');
    // The live updates' foreground filter is set at mount; it asks the system for nothing.
    expect(pushFake.calls.filter((call) => call.op !== 'setForegroundFilter')).toEqual([]);
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });
    await waitFor(() => {
      expect(requestsTo('POST', '/v1/me/push-tokens')).toHaveLength(1);
    });
    // An admin gets the five channels every account has and no other (D-801).
    expect(pushFake.calls.filter((call) => call.op === 'initialize')).toEqual([
      { op: 'initialize', channelIds: ['social', 'messages', 'civic', 'deadlines', 'account'] },
    ]);
    expect(pushFake.calls.filter((call) => call.op === 'requestPermission')).toEqual([]);
  });

  describe('the create dialog', () => {
    afterEach(() => {
      setViewport(DEFAULT_VIEWPORT.width, DEFAULT_VIEWPORT.height);
    });

    it('a direct load of the old page leads to Explore at every size, with a word and no dialog', async () => {
      for (const [width, height] of [
        [400, 800],
        [1440, 900],
      ] as const) {
        routerCalls.length = 0;
        setViewport(width, height);
        setRoute('/create');
        sessionFake.scriptPresence('present');
        stub.use([meRoute()]);
        const { result, unmount } = renderHookWithClient(() => {
          useNavigationGuard();
          return { root: useRootViewModel(), retired: useRetiredPage() };
        });
        await waitFor(() => {
          expect(routerCalls[0]).toEqual({ op: 'replace', path: '/explore' });
        });
        await waitFor(() => {
          expect(result.current.retired).toBe(true);
        });
        act(clearRetiredPage);
        unmount();
      }
    });
  });

  describe('the suspended screen', () => {
    const SUSPENSION = { reason: 'legal', since: '2027-02-01T00:00:00.000Z' } as const;

    it('shows once per visit, then the banner', async () => {
      setRoute('/explore');
      sessionFake.scriptPresence('present');
      stub.use([meRoute(fixtureMe({ status: 'suspended', suspension: SUSPENSION }))]);
      const { result } = await readyHook();
      await waitFor(() => {
        expect(result.current.system).toBe('suspended');
      });
      expect(result.current.shell).toMatchObject({
        mode: 'bare',
        active: null,
        suspended: SUSPENSION,
      });
      expect(result.current.suspendedScreen).toMatchObject({ reason: 'legal' });
      // No support address yet: neither the screen nor the banner offers Appeal.
      expect(result.current.suspendedScreen?.onAppeal).toBeNull();

      act(() => {
        result.current.suspendedScreen?.onContinue();
      });
      expect(result.current.system).toBeNull();
      expect(result.current.shell).toMatchObject({
        mode: 'app',
        active: 'explore',
        suspended: SUSPENSION,
      });
      expect(result.current.suspendedScreen).not.toBeNull();
      expect(linksFake.calls.filter((call) => call.op === 'openMail')).toEqual([]);
    });

    it('an active account has no screen and no banner', async () => {
      sessionFake.scriptPresence('present');
      stub.use([meRoute()]);
      const { result } = await readyHook();
      await waitFor(() => {
        expect(result.current.shell.signedIn).toBe(true);
      });
      expect(result.current.system).toBeNull();
      expect(result.current.shell.suspended).toBeNull();
      expect(result.current.suspendedScreen).toBeNull();
    });
  });

  it('a tapped push patches the Activity count', async () => {
    sessionFake.scriptPresence('present');
    stub.use([
      meRoute(fixtureMe({ unreadNotifications: 5 })),
      { method: 'POST', path: '/v1/me/push-tokens', reply: { kind: 'empty', status: 204 } },
      { method: 'POST', path: '/v1/notifications/read', reply: json(200, { unread: 2 }) },
    ]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(requestsTo('POST', '/v1/me/push-tokens')).toHaveLength(1);
    });
    expect(result.current.shell.unread.activity).toBe(5);
    act(() => {
      pushFake.emitOpen({
        url: '/settings',
        nid: '5d2c9b1e-7a4f-4e3b-8c6d-1f0a2b3c4d5e',
        t: 'deadline_changed',
      });
    });
    await waitFor(() => {
      expect(result.current.shell.unread.activity).toBe(2);
    });
    expect(routerCalls).toEqual([{ op: 'push', path: '/settings' }]);
  });
});

// The registry reads only the page data's route, so the office body is a stand-in.
const OFFICE_BODY = { slug: 'x' } as unknown as OfficeDetailPublic;

describe('the announcement bar and the viewer presence', () => {
  beforeEach(() => {
    resetNudgeVisitForTests();
    resetPublicPageDataForTests();
    resetViewerPresenceForTests();
  });

  afterEach(() => {
    resetNudgeVisitForTests();
    resetPublicPageDataForTests();
    resetViewerPresenceForTests();
  });

  it('the bar host shows on the web, and not over the landing', async () => {
    linksFake.appPromotionSupported = true;
    setRoute('/explore');
    const { result } = await readyHook();
    expect(result.current.shell.showGetAppBar).toBe(true);
    act(() => {
      setRoute('/');
    });
    expect(result.current.shell.showGetAppBar).toBe(false);
  });

  it('a closed bar leaves no top bar', async () => {
    linksFake.appPromotionSupported = true;
    storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
    const { result } = await readyHook();
    expect(result.current.shell.showGetAppBar).toBe(false);
  });

  it('the reserved slot keeps the top bar', async () => {
    linksFake.appPromotionSupported = true;
    linksFake.scriptPublicPageData({
      v: 1,
      route: 'office',
      params: { slug: 'x' },
      mode: 'placeholder',
      data: OFFICE_BODY,
    });
    storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
    setRoute('/office/x');
    const { result } = await readyHook();
    expect(result.current.shell.showGetAppBar).toBe(true);
    act(() => {
      setRoute('/explore');
    });
    expect(result.current.shell.showGetAppBar).toBe(false);
  });

  it('no bar on dev routes or the update screen', async () => {
    linksFake.appPromotionSupported = true;
    setRoute('/dev/gallery');
    const { result } = await readyHook();
    expect(result.current.shell.showGetAppBar).toBe(false);
    act(() => {
      setRoute('/explore');
    });
    expect(result.current.shell.showGetAppBar).toBe(true);

    linksFake.scriptReloadOnce('upgrade_required', [false]);
    act(() => {
      sessionFake.lastCallbacks()?.onUpgradeRequired();
    });
    expect(result.current.system).toBe('update');
    expect(result.current.shell.showGetAppBar).toBe(false);
  });

  it('no bar in the phone apps', async () => {
    linksFake.appPromotionSupported = false;
    const { result } = await readyHook();
    expect(result.current.shell.showGetAppBar).toBe(false);
  });

  it('no bar and no throw while booting', async () => {
    linksFake.appPromotionSupported = true;
    setRoute('/explore');
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let hydrated = false;
    vi.spyOn(storage, 'hydrate').mockImplementation(async () => {
      await gate;
      hydrated = true;
    });
    const read = storage.get.bind(storage);
    vi.spyOn(storage, 'get').mockImplementation((key) => {
      if (!hydrated) throw new PlatformError('storage', 'storage.not_hydrated');
      return read(key);
    });

    const { result } = render();
    await settle();
    expect(result.current.boot).toBe('starting');
    expect(result.current.shell.showGetAppBar).toBe(false);

    await act(async () => {
      release();
      await gate;
    });
    await waitFor(() => {
      expect(result.current.boot).toBe('ready');
    });
    expect(result.current.shell.showGetAppBar).toBe(true);
  });

  it('the bar appears when storage hydrates after its slot first rendered', async () => {
    linksFake.appPromotionSupported = true;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let hydrated = false;
    vi.spyOn(storage, 'hydrate').mockImplementation(async () => {
      await gate;
      hydrated = true;
    });
    const read = storage.get.bind(storage);
    vi.spyOn(storage, 'get').mockImplementation((key) => {
      if (!hydrated) throw new PlatformError('storage', 'storage.not_hydrated');
      return read(key);
    });

    const { result } = render();
    // The slot in a tree of its own: nothing above it renders it again, as in the compiled layout.
    renderWithProviders(<GetAppBarSlot />);
    await settle();
    expect(screen.queryByTestId('appbar.bar')).toBeNull();

    await act(async () => {
      release();
      await gate;
    });
    await waitFor(() => {
      expect(result.current.boot).toBe('ready');
    });
    expect(await screen.findByTestId('appbar.bar')).toBeDefined();
  });

  it('presence follows the guard', async () => {
    sessionFake.scriptPresence('absent');
    const signedOut = await readyHook();
    await settle();
    expect(getViewerPresence()).toBe('signedOut');
    signedOut.unmount();
    resetSessionPresence();

    // A stored session whose Me has not answered yet: row 7.
    sessionFake.scriptPresence('present');
    stub.use([{ method: 'GET', path: '/v1/me', reply: { kind: 'hang' } }]);
    const signingIn = await readyHook();
    await settle();
    expect(signingIn.result.current.shell.signedIn).toBe(false);
    expect(getViewerPresence()).toBe('unknown');
    signingIn.unmount();
    signingIn.client.clear();
    resetSessionPresence();

    stub.use([meRoute()]);
    const { result } = await readyHook();
    await waitFor(() => {
      expect(result.current.shell.signedIn).toBe(true);
    });
    expect(getViewerPresence()).toBe('signedIn');
  });
});
