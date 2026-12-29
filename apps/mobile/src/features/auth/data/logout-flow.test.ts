import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { peekRememberedNext, rememberNext, resetNavigationState } from '@/lib/navigation';
import { getSessionPresence, resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { push } from '@/platform/push';
import { apiError, configureTestApiClient, installApiStub } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { pushFake } from '@/test/platform/push';
import { sessionFake } from '@/test/platform/session';

import { LOGOUT_TIMEOUT_MS, PUSH_TOKEN_READ_MS, resetLogoutTries } from './confirm-logouts';
import { logout } from './logout';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

let stub: ApiStub;

function answer(reply: StubReply | ((callIndex: number) => StubReply)): void {
  stub.use([
    {
      method: 'POST',
      path: '/v1/auth/logout',
      reply: (_request, index) => (typeof reply === 'function' ? reply(index) : reply),
    },
  ]);
}

function endLocalCalls() {
  return sessionFake.calls.filter((call) => call.op === 'endLocal');
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  setSessionPresence('present');
});

/** The device is done before the server is asked: waits until it was. */
async function asked(times: number): Promise<void> {
  await vi.waitFor(() => {
    expect(stub.requests).toHaveLength(times);
  });
}

afterEach(() => {
  resetLogoutTries();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetNavigationState();
  resetSessionPresence();
});

describe('logout', () => {
  it('is over on this device before the server is asked', async () => {
    const endedBeforeAnswer: number[] = [];
    answer(() => {
      endedBeforeAnswer.push(endLocalCalls().length);
      return { kind: 'empty', status: 204 };
    });
    rememberNext('/settings');

    await logout();

    expect(endedBeforeAnswer).toEqual([]);
    await asked(1);
    expect(endedBeforeAnswer).toEqual([1]);
    expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'logout' }]);
    expect(getSessionPresence()).toBe('absent');
    expect(peekRememberedNext()).toBeNull();
  });

  it('does not wait more than five seconds for the network', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    answer({ kind: 'hang' });

    await logout();
    expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'logout' }]);
    await vi.advanceTimersByTimeAsync(LOGOUT_TIMEOUT_MS - 1);
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]?.hasSignal).toBe(true);
    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    expect(init?.signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);

    expect(LOGOUT_TIMEOUT_MS).toBe(5_000);
    expect(init?.signal?.aborted).toBe(true);
  });

  it('ends the session when the request fails', async () => {
    answer((index) => (index === 0 ? apiError(500, 'internal') : { kind: 'network_error' }));

    await logout();
    await asked(1);
    await logout();
    // The one before is still not confirmed, so it goes along.
    await asked(3);
    expect(endLocalCalls()).toEqual([
      { op: 'endLocal', reason: 'logout' },
      { op: 'endLocal', reason: 'logout' },
    ]);
    expect(getSessionPresence()).toBe('absent');
  });

  it('sends no token without one', async () => {
    pushFake.scriptToken(null);
    answer({ kind: 'empty', status: 204 });
    await logout();
    await asked(1);
    expect(stub.requests.map((request) => [request.method, request.path, request.body])).toEqual([
      ['POST', '/v1/auth/logout', {}],
    ]);
  });

  it("sends this device's push token", async () => {
    pushFake.scriptToken('ExponentPushToken[fake]');
    answer({ kind: 'empty', status: 204 });

    await logout();
    await asked(1);

    expect(stub.requests.map((request) => [request.method, request.path, request.body])).toEqual([
      ['POST', '/v1/auth/logout', { pushToken: 'ExponentPushToken[fake]' }],
    ]);
    expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'logout' }]);
  });

  it('sends no token when the token read fails', async () => {
    vi.spyOn(push, 'getToken').mockRejectedValue(new Error('no token'));
    answer({ kind: 'empty', status: 204 });

    await logout();
    await asked(1);

    expect(stub.requests.map((request) => request.body)).toEqual([{}]);
    expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'logout' }]);
  });

  it('a token read that never answers does not hold the logout', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(push, 'getToken').mockReturnValue(new Promise<string | null>(() => undefined));
    answer({ kind: 'hang' });

    await logout();
    expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'logout' }]);
    await vi.advanceTimersByTimeAsync(PUSH_TOKEN_READ_MS - 1);
    expect(stub.requests).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(stub.requests.map((request) => [request.method, request.path, request.body])).toEqual([
      ['POST', '/v1/auth/logout', {}],
    ]);

    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    await vi.advanceTimersByTimeAsync(LOGOUT_TIMEOUT_MS - PUSH_TOKEN_READ_MS - 1);
    expect(init?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(init?.signal?.aborted).toBe(true);
    expect(PUSH_TOKEN_READ_MS).toBe(1_000);
  });
});
