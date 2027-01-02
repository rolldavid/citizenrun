import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { queryClientFake } from '@/test/platform/query-client';
import { sessionFake } from '@/test/platform/session';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { useLogoutEverywhere } from './logout';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const PATH = '/v1/auth/logout-all';

let stub: ApiStub;

function answer(reply: StubReply): void {
  stub.use([{ method: 'POST', path: PATH, reply }]);
}

function endLocalCalls() {
  return sessionFake.calls.filter((call) => call.op === 'endLocal');
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  setSessionPresence('present');
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  queryClientFake.setOnline(true);
});

describe('useLogoutEverywhere', () => {
  it('reports sending, then goes to /', async () => {
    answer({ kind: 'empty', status: 204 });
    const hook = renderHook(() => useLogoutEverywhere());
    expect(hook.result.current).toMatchObject({ status: 'idle', errorCode: null });

    act(() => {
      hook.result.current.run();
    });
    expect(hook.result.current.status).toBe('sending');
    expect(routerCalls).toEqual([]);

    await waitFor(() => {
      expect(hook.result.current.status).toBe('idle');
    });
    expect(routerCalls).toEqual([{ op: 'dismissTo', path: '/' }]);
    expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'logout_all' }]);
    expect(hook.result.current.errorCode).toBeNull();
  });

  it('shows the failure and stays', async () => {
    answer(apiError(500, 'internal'));
    const hook = renderHook(() => useLogoutEverywhere());

    act(() => {
      hook.result.current.run();
    });

    await waitFor(() => {
      expect(hook.result.current.errorCode).toBe('internal');
    });
    expect(hook.result.current.status).toBe('idle');
    expect(routerCalls).toEqual([]);
    expect(endLocalCalls()).toEqual([]);
  });

  it('clears the last failure when run again', async () => {
    let calls = 0;
    stub.use([
      {
        method: 'POST',
        path: PATH,
        reply: () => {
          calls += 1;
          return calls === 1 ? apiError(500, 'internal') : { kind: 'hang' };
        },
      },
    ]);
    const hook = renderHook(() => useLogoutEverywhere());
    act(() => {
      hook.result.current.run();
    });
    await waitFor(() => {
      expect(hook.result.current.errorCode).toBe('internal');
    });

    act(() => {
      hook.result.current.run();
    });

    expect(hook.result.current).toMatchObject({ status: 'sending', errorCode: null });
  });

  it('asks for the passkey first where the server wants it, and goes on after it', async () => {
    answer(apiError(403, 'recent_sign_in_required'));
    const onSignInFirst = vi.fn<(again: () => void) => void>();
    const hook = renderHook(() => useLogoutEverywhere(onSignInFirst));
    act(() => {
      hook.result.current.run();
    });
    await waitFor(() => {
      expect(onSignInFirst).toHaveBeenCalledTimes(1);
    });
    expect(hook.result.current).toMatchObject({ status: 'idle', errorCode: null });
    expect(endLocalCalls()).toEqual([]);
    answer({ kind: 'empty', status: 204 });
    act(() => {
      onSignInFirst.mock.lastCall?.[0]();
    });
    await waitFor(() => {
      expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'logout_all' }]);
    });
  });

  it('logs the other devices out, and this one goes on', async () => {
    answer({ kind: 'empty', status: 204 });
    const hook = renderHook(() => useLogoutEverywhere());
    act(() => {
      hook.result.current.runOthers();
    });
    await waitFor(() => {
      expect(hook.result.current).toMatchObject({ status: 'idle', othersOut: true });
    });
    expect(stub.requests.map(({ body }) => body)).toEqual([{ keepThis: true, store: null }]);
    expect(endLocalCalls()).toEqual([]);
    expect(routerCalls).toEqual([]);
  });

  it('says of the others that one is left, and does nothing where what comes before it fails', async () => {
    const keptUntil = '2027-01-15T19:04:20.000Z';
    answer(json(200, { keptUntil }));
    const hook = renderHook(() => useLogoutEverywhere());
    act(() => {
      hook.result.current.runOthers();
    });
    await waitFor(() => {
      expect(hook.result.current).toMatchObject({ othersOut: false, keptUntil });
    });
    act(() => {
      hook.result.current.runOthers(() => Promise.resolve('passkey_unknown'));
    });
    await waitFor(() => {
      expect(hook.result.current).toMatchObject({ errorCode: 'passkey_unknown', keptUntil });
    });
    expect(stub.requests).toHaveLength(1);
    answer({ kind: 'empty', status: 204 });
    act(() => {
      hook.result.current.runOthers(() => Promise.resolve(null));
    });
    await waitFor(() => {
      expect(hook.result.current).toMatchObject({ othersOut: true, keptUntil: null });
    });
    expect(endLocalCalls()).toEqual([]);
  });

  it('loads the page anew once where the browser does not say, and goes on in the new page', async () => {
    const reloads = () => linksFake.calls.filter(({ op }) => op === 'reloadOnce');
    answer({ kind: 'empty', status: 204 });
    sessionFake.setOwnStore(new Error('the code is gone'));
    const old = renderHook(() => useLogoutEverywhere());
    act(() => {
      old.result.current.runOthers();
    });
    await waitFor(() => {
      expect(reloads()).toHaveLength(1);
    });
    // Nothing was ended, and no error shows while the new page comes.
    expect(old.result.current).toMatchObject({ status: 'sending', errorCode: null });
    expect(stub.requests).toEqual([]);
    old.unmount();

    sessionFake.setOwnStore(null);
    const page = renderHook(() => useLogoutEverywhere());
    await waitFor(() => {
      expect(page.result.current).toMatchObject({ status: 'idle', othersOut: true });
    });
    expect(stub.requests.map(({ body }) => body)).toEqual([{ keepThis: true, store: null }]);
    page.unmount();
    // It goes on once.
    renderHook(() => useLogoutEverywhere());
    expect(stub.requests).toHaveLength(1);
  });

  it('says so where the new page does not say either', async () => {
    sessionFake.setOwnStore(new Error('unreadable'));
    linksFake.scriptReloadOnce('chunk_error', [true, false]);
    const old = renderHook(() => useLogoutEverywhere());
    act(() => {
      old.result.current.run();
    });
    await waitFor(() => {
      expect(linksFake.calls).toContainEqual({ op: 'reloadOnce', reason: 'chunk_error' });
    });
    old.unmount();
    const page = renderHook(() => useLogoutEverywhere());
    await waitFor(() => {
      expect(page.result.current).toMatchObject({ status: 'idle', errorCode: 'internal' });
    });
    expect(stub.requests).toEqual([]);
    expect(storage.get('logoutAll.again')).toBeNull();
    expect(endLocalCalls()).toEqual([]);
  });

  it('ignores a second press while sending', async () => {
    answer({ kind: 'empty', status: 204 });
    const hook = renderHook(() => useLogoutEverywhere());

    act(() => {
      hook.result.current.run();
      hook.result.current.run();
    });
    act(() => {
      hook.result.current.run();
    });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('idle');
    });

    expect(stub.requests).toHaveLength(1);
    expect(routerCalls).toEqual([{ op: 'dismissTo', path: '/' }]);
  });

  it('does nothing while offline', () => {
    answer({ kind: 'empty', status: 204 });
    queryClientFake.setOnline(false);
    const hook = renderHook(() => useLogoutEverywhere());

    act(() => {
      hook.result.current.run();
    });

    expect(hook.result.current.status).toBe('idle');
    expect(stub.requests).toEqual([]);
  });

  it.each(['unauthenticated', 'session_closed', 'session_closed_way_removed'] as const)(
    "a 401 is left to the app's 401 path (%s)",
    async (code) => {
      const onUnauthorized = vi.fn();
      configureTestApiClient({ onUnauthorized });
      answer(apiError(401, code));
      const hook = renderHook(() => useLogoutEverywhere());

      act(() => {
        hook.result.current.run();
      });

      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
        expect(hook.result.current.status).toBe('idle');
      });
      expect(hook.result.current.errorCode).toBeNull();
      expect(onUnauthorized).toHaveBeenCalledTimes(1);
      expect(endLocalCalls()).toEqual([]);
      expect(routerCalls).toEqual([]);
    },
  );
});
