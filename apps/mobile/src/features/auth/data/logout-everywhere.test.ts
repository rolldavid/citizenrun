import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { peekRememberedNext, rememberNext, resetNavigationState } from '@/lib/navigation';
import { isEndAsked, noteSignedIn } from '@/lib/private-chats-note';
import { showPrivateChats } from '@/lib/protected-chats';
import { endSession, isEndedHere, nameSession } from '@/lib/session-generation';
import { getSessionPresence, resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { storage } from '@/platform/storage';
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
  it('notes before it asks that the private chats of this browser stay, and takes it back at a no', async () => {
    const person = '01890000-0000-7000-8000-000000004001';
    const until = (): string | null | undefined =>
      storage.privateChatsNotes().find((note) => note.person === person)?.until;
    nameSession(person);
    storage.set(`privateChats:of:${person}`, { until: null });
    const isAsked = (): [unknown, boolean, boolean] => [
      until(),
      isEndAsked(person),
      isEndedHere(person),
    ];
    const asked: unknown[] = [];
    answer(() => {
      asked.push(isAsked());
      return apiError(429, 'rate_limited');
    });
    await logoutEverywhere();
    expect(asked).toEqual([[expect.any(String), true, true]]);
    expect(isAsked()).toEqual([null, false, false]);

    // Without an answer the server may have done it: the next one that says so takes nothing away.
    answer({ kind: 'network_error' });
    await logoutEverywhere();
    expect(isAsked()).toEqual([null, true, true]);
    // The next session is another one.
    endSession();
    noteSignedIn(person);
    expect(isAsked()).toEqual([null, false, false]);
  });

  it("ends this device's session after the server ends every session", async () => {
    const endedBeforeAnswer: number[] = [];
    answer(() => {
      endedBeforeAnswer.push(endLocalCalls().length);
      return { kind: 'empty', status: 204 };
    });

    const result = await logoutEverywhere();

    expect(stub.requests.map((request) => [request.method, request.path, request.body])).toEqual([
      ['POST', PATH, { store: null }],
    ]);
    expect(endedBeforeAnswer).toEqual([0]);
    expect(endLocalCalls()).toEqual([{ op: 'endLocal', reason: 'logout_all' }]);
    expect(getSessionPresence()).toBe('absent');
    expect(peekRememberedNext()).toBeNull();
    expect(result).toEqual({ ok: true });
  });

  it('names the private chats of this browser, which stay open', async () => {
    const store = '01890000-0000-7000-8000-0000000000c1';
    sessionFake.setOwnStore(store);
    answer({ kind: 'empty', status: 204 });
    await expect(logoutEverywhere()).resolves.toEqual({ ok: true });
    expect(stub.requests.map(({ body }) => body)).toEqual([{ store }]);
  });

  it('waits for chats that are just opening, and ends nothing where they do not', async () => {
    const store = '01890000-0000-7000-8000-0000000000c1';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    answer({ kind: 'empty', status: 204 });
    showPrivateChats({ status: 'opening' });
    const never = logoutEverywhere();
    await vi.advanceTimersByTimeAsync(LOGOUT_TIMEOUT_MS);
    await expect(never).resolves.toEqual({ ok: false, code: 'internal' });
    const done = logoutEverywhere();
    await vi.advanceTimersByTimeAsync(1);
    expect(stub.requests).toEqual([]);
    // The number comes with the opening.
    sessionFake.setOwnStore(store);
    showPrivateChats({ status: 'closed' });
    await expect(done).resolves.toEqual({ ok: true });
    expect(stub.requests.map(({ body }) => body)).toEqual([{ store }]);
  });

  it('ends nothing where the browser does not say which ones are its own', async () => {
    const person = '01890000-0000-7000-8000-000000004001';
    nameSession(person);
    sessionFake.setOwnStore(new Error('unreadable'));
    await expect(logoutEverywhere()).resolves.toEqual({ ok: false, code: 'internal' });
    expect(stub.requests).toEqual([]);
    expect([isEndAsked(person), isEndedHere(person)]).toEqual([false, false]);
    expect(endLocalCalls()).toEqual([]);
    expect(getSessionPresence()).toBe('present');
    // The next press reads it again.
    sessionFake.setOwnStore(null);
    answer({ kind: 'empty', status: 204 });
    await expect(logoutEverywhere()).resolves.toEqual({ ok: true });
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
