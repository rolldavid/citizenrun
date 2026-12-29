import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { peekRememberedNext, rememberNext, resetNavigationState } from '@/lib/navigation';
import { getSessionPresence, resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { sessionFake } from '@/test/platform/session';

import { LOGOUT_TIMEOUT_MS } from './confirm-logouts';
import { logoutEverywhere } from './logout';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const PATH = '/v1/auth/logout-all';

let stub: ApiStub;

function answer(reply: StubReply | (() => StubReply)): void {
  stub.use([
    { method: 'POST', path: PATH, reply: () => (typeof reply === 'function' ? reply() : reply) },
  ]);
}

function endLocalCalls() {
  return sessionFake.calls.filter((call) => call.op === 'endLocal');
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  setSessionPresence('present');
  rememberNext('/settings/account');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetNavigationState();
  resetSessionPresence();
});

describe('logoutEverywhere', () => {
  it("ends this device's session after the server ends every session", async () => {
    const endedBeforeAnswer: number[] = [];
    answer(() => {
      endedBeforeAnswer.push(endLocalCalls().length);
      return { kind: 'empty', status: 204 };
    });

    const result = await logoutEverywhere();

    expect(stub.requests.map((request) => [request.method, request.path, request.body])).toEqual([
      ['POST', PATH, {}],
    ]);
    expect(endedBeforeAnswer).toEqual([0]);
    expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'logout_all' }]);
    expect(getSessionPresence()).toBe('absent');
    expect(peekRememberedNext()).toBeNull();
    expect(result).toEqual({ ok: true });
  });

  it('keeps the session when the server refuses', async () => {
    answer(apiError(500, 'internal'));

    const result = await logoutEverywhere();

    expect(endLocalCalls()).toEqual([]);
    expect(getSessionPresence()).toBe('present');
    expect(peekRememberedNext()).toBe('/settings/account');
    expect(result).toEqual({ ok: false, code: 'internal' });
  });

  it('keeps the session when the network fails', async () => {
    answer({ kind: 'network_error' });

    const result = await logoutEverywhere();

    expect(endLocalCalls()).toEqual([]);
    expect(getSessionPresence()).toBe('present');
    expect(result).toEqual({ ok: false, code: 'unavailable' });
  });

  it('gives up after five seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    answer({ kind: 'hang' });

    const done = logoutEverywhere();
    await vi.advanceTimersByTimeAsync(LOGOUT_TIMEOUT_MS - 1);
    expect(stub.requests).toHaveLength(1);
    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    expect(init?.signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const result = await done;

    expect(LOGOUT_TIMEOUT_MS).toBe(5_000);
    expect(init?.signal?.aborted).toBe(true);
    expect(endLocalCalls()).toEqual([]);
    expect(getSessionPresence()).toBe('present');
    expect(result).toEqual({ ok: false, code: 'unavailable' });
  });
});
