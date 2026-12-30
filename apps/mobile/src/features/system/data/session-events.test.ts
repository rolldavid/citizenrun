import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  leaveForStart,
  markNavigationReady,
  peekRememberedNext,
  rememberNext,
  resetNavigationState,
  trackCurrentPath,
} from '@/lib/navigation';
import { getSessionPresence, resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { session } from '@/platform/session';
import { linksFake } from '@/test/platform/links';
import { sessionFake } from '@/test/platform/session';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { handleUnauthorized, handleUpgradeRequired } from './session-events';
import { isUpgradeBlocked, resetSystemState } from './system-state';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

beforeEach(() => {
  markNavigationReady();
  // A session this page load had seen, unless a case says otherwise.
  setSessionPresence('present');
});

afterEach(() => {
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetSystemState();
});

function endLocalCalls() {
  return sessionFake.calls.filter((call) => call.op === 'endLocal');
}

describe('handleUnauthorized', () => {
  it('a 401 ends the local session and opens sign-in from a session route', async () => {
    trackCurrentPath('/settings/export');
    rememberNext('/settings');
    expect(peekRememberedNext()).toBe('/settings');

    await handleUnauthorized();

    expect(getSessionPresence()).toBe('absent');
    expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'unauthorized' }]);
    expect(peekRememberedNext()).toBeNull();
    expect(routerCalls).toEqual([{ op: 'replace', path: '/sign-in?next=%2Fsettings%2Fexport' }]);
  });

  it('a 401 on a public or sign-in route ends the session and stays', async () => {
    for (const path of ['/', '/sign-in']) {
      setSessionPresence('present');
      trackCurrentPath(path);
      await handleUnauthorized();
    }
    expect(endLocalCalls()).toEqual([
      { op: 'endLocal', reason: 'unauthorized' },
      { op: 'endLocal', reason: 'unauthorized' },
    ]);
    expect(routerCalls).toEqual([]);
  });

  it('a 401 after a log-out ends nothing more, and opens no sign-in for the page it leaves', async () => {
    trackCurrentPath('/settings');
    setSessionPresence('absent');
    leaveForStart();
    await handleUnauthorized();
    expect(endLocalCalls()).toEqual([]);
    expect(routerCalls).toEqual([{ op: 'dismissTo', path: '/explore' }]);
  });

  it('a 401 on an unknown address or on explore opens no sign-in', async () => {
    for (const path of ['/nowhere', '/explore']) {
      resetSessionPresence();
      trackCurrentPath(path);
      await handleUnauthorized();
      expect(getSessionPresence(), path).toBe('absent');
      expect(routerCalls, path).toEqual([]);
    }
  });

  it('a 401 on a development route ends the session and stays', async () => {
    trackCurrentPath('/dev/spikes/card');
    await handleUnauthorized();
    expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'unauthorized' }]);
    expect(routerCalls).toEqual([]);
  });

  it('a 401 before any session was seen ends nothing on the device', async () => {
    resetSessionPresence();
    trackCurrentPath('/settings/export');
    rememberNext('/settings');
    await handleUnauthorized();
    expect(getSessionPresence()).toBe('absent');
    expect(endLocalCalls()).toEqual([]);
    expect(peekRememberedNext()).toBeNull();
    expect(routerCalls).toEqual([{ op: 'replace', path: '/sign-in?next=%2Fsettings%2Fexport' }]);

    resetRouterMock();
    resetSessionPresence();
    trackCurrentPath('/');
    await handleUnauthorized();
    expect(getSessionPresence()).toBe('absent');
    expect(endLocalCalls()).toEqual([]);
    expect(routerCalls).toEqual([]);
  });

  it('a 401 on a record page ends the session and stays', async () => {
    for (const path of [
      '/c/fixture-person/funding',
      '/committees/C00000001',
      '/how-we-count',
      '/corrections',
    ]) {
      setSessionPresence('present');
      trackCurrentPath(path);
      rememberNext('/settings');
      await handleUnauthorized();
      expect(getSessionPresence(), path).toBe('absent');
      expect(endLocalCalls(), path).toEqual([{ op: 'endLocal', reason: 'unauthorized' }]);
      expect(peekRememberedNext(), path).toBeNull();
      expect(routerCalls, path).toEqual([]);
      resetRouterMock();
      resetNavigationState();
      markNavigationReady();
      resetSessionPresence();
      sessionFake.reset();
    }
  });

  it('two 401s at once end the session once', async () => {
    trackCurrentPath('/settings');
    const first = handleUnauthorized();
    const second = handleUnauthorized();
    expect(second).toBe(first);
    await Promise.all([first, second]);
    expect(endLocalCalls()).toHaveLength(1);
    expect(routerCalls).toEqual([{ op: 'replace', path: '/sign-in?next=%2Fsettings' }]);
  });

  it('ends the session before it navigates', async () => {
    trackCurrentPath('/settings');
    let presenceAtEnd: string | null = null;
    let routerCallsAtEnd = -1;
    const { session } = await import('@/platform/session');
    vi.spyOn(session, 'endLocal').mockImplementation(() => {
      presenceAtEnd = getSessionPresence();
      routerCallsAtEnd = routerCalls.length;
      return Promise.resolve();
    });
    await handleUnauthorized();
    expect(presenceAtEnd).toBe('absent');
    expect(routerCallsAtEnd).toBe(0);
    expect(routerCalls).toHaveLength(1);
  });
});

describe('handleUpgradeRequired', () => {
  it('a refused upgrade shows the update screen after the one reload', () => {
    linksFake.scriptReloadOnce('upgrade_required', [true, false]);
    handleUpgradeRequired();
    expect(isUpgradeBlocked()).toBe(false);
    handleUpgradeRequired();
    expect(isUpgradeBlocked()).toBe(true);
  });

  it('the first 426 on the web reloads and shows nothing', () => {
    linksFake.scriptReloadOnce('upgrade_required', [true]);
    handleUpgradeRequired();
    expect(isUpgradeBlocked()).toBe(false);
  });

  it('a 426 that cannot reload shows the update screen', () => {
    linksFake.scriptReloadOnce('upgrade_required', [false]);
    handleUpgradeRequired();
    expect(isUpgradeBlocked()).toBe(true);
  });

  it('asks for the upgrade reason', () => {
    handleUpgradeRequired();
    expect(linksFake.calls).toContainEqual({ op: 'reloadOnce', reason: 'upgrade_required' });
  });
});

describe('a 401 beside a new sign-in', () => {
  it('takes nobody to sign-in who has signed in while the old session was being cleared', async () => {
    trackCurrentPath('/settings/export');
    const endLocal = session.endLocal.bind(session);
    let cleared = (): void => undefined;
    vi.spyOn(session, 'endLocal').mockImplementation(async (reason) => {
      await endLocal(reason);
      await new Promise<void>((resolve) => {
        cleared = resolve;
      });
    });
    const ending = handleUnauthorized();
    await vi.waitFor(() => {
      expect(endLocalCalls()).toHaveLength(1);
    });
    await session.adopt({ token: 'fixture', expiresAt: '2027-12-25T00:00:00.000Z' });
    setSessionPresence('present');
    cleared();
    await ending;
    expect(routerCalls).toEqual([]);
    expect(getSessionPresence()).toBe('present');
    vi.restoreAllMocks();

    // The new session has an end of its own.
    await handleUnauthorized();
    expect(endLocalCalls()).toHaveLength(2);
    expect(routerCalls).toHaveLength(1);
  });

  it('many refusals of one session end it once', async () => {
    trackCurrentPath('/settings/export');
    await Promise.all([handleUnauthorized(), handleUnauthorized(), handleUnauthorized()]);
    expect(endLocalCalls()).toHaveLength(1);
    expect(routerCalls).toHaveLength(1);
  });
});
