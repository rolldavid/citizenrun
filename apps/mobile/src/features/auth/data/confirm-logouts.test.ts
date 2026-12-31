import { focusManager, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { pushFake } from '@/test/platform/push';
import { session, sessionFake } from '@/test/platform/session';

import {
  confirmLogouts,
  confirmNewLogout,
  LOGOUT_AGAIN_MS,
  LOGOUT_TIMEOUT_MS,
  resetLogoutTries,
} from './confirm-logouts';
import { giveWayToSignIn } from './running-logout';

const SIGNED_IN = '2027-03-10T12:00:00.000Z';
const DONE: StubReply = { kind: 'empty', status: 204 };

let stub: ApiStub;
let told: OptimisticFailure['action'][] = [];
let stopListening: () => void = () => undefined;

function answers(...replies: StubReply[]): void {
  stub.use([
    {
      method: 'POST',
      path: '/v1/auth/logout',
      reply: (_request, index) => replies[Math.min(index, replies.length - 1)] ?? DONE,
    },
  ]);
}

function bodies(): unknown[] {
  return stub.requests.map((request) => request.body);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stub = installApiStub([]);
  configureTestApiClient();
  sessionFake.setCredential('cookie');
  sessionFake.scriptUnconfirmedEnd(SIGNED_IN);
  told = [];
  stopListening = subscribeOptimisticFailures((failure) => {
    told.push(failure.action);
  });
});

afterEach(() => {
  resetLogoutTries();
  stopListening();
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('telling the server of a logout', () => {
  it('a confirmed one says nothing and is over', async () => {
    answers(DONE);
    await confirmNewLogout();
    expect(bodies()).toEqual([{ signedInAt: SIGNED_IN }]);
    expect(sessionFake.unconfirmedCount()).toBe(0);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(LOGOUT_AGAIN_MS[0] * 2);
    expect(stub.requests).toHaveLength(1);
  });

  it.each(['unauthenticated', 'session_closed'] as const)(
    'a session the server no longer knows is over too (%s)',
    async (code) => {
      answers(apiError(401, code));
      await confirmNewLogout();
      expect(sessionFake.unconfirmedCount()).toBe(0);
      expect(told).toEqual([]);
    },
  );

  it('every other answer leaves it open, says so once, and is tried again until it is done', async () => {
    for (const refusal of [
      { kind: 'network_error' },
      apiError(500, 'internal'),
      apiError(429, 'rate_limited', { retryAfterSeconds: 9 }),
      apiError(403, 'origin_rejected'),
    ] satisfies StubReply[]) {
      told = [];
      const before = stub.requests.length;
      stub.use([
        {
          method: 'POST',
          path: '/v1/auth/logout',
          reply: () => (stub.requests.length <= before + 2 ? refusal : DONE),
        },
      ]);
      await confirmNewLogout();
      expect(told).toEqual(['logOutUnconfirmed']);
      expect(sessionFake.unconfirmedCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(LOGOUT_AGAIN_MS[0]);
      expect(stub.requests).toHaveLength(before + 2);
      await vi.advanceTimersByTimeAsync(LOGOUT_AGAIN_MS[1]);
      expect(stub.requests).toHaveLength(before + 3);
      expect(bodies().slice(before)).toEqual([
        { signedInAt: SIGNED_IN },
        { signedInAt: SIGNED_IN, again: true },
        { signedInAt: SIGNED_IN, again: true },
      ]);
      expect(told).toEqual(['logOutUnconfirmed']);
      expect(sessionFake.unconfirmedCount()).toBe(0);
      sessionFake.scriptUnconfirmedEnd(SIGNED_IN);
    }
  });

  it('no answer in time counts as none', async () => {
    answers({ kind: 'hang' });
    const done = confirmNewLogout();
    await vi.advanceTimersByTimeAsync(LOGOUT_TIMEOUT_MS);
    await done;
    expect(told).toEqual(['logOutUnconfirmed']);
    expect(sessionFake.unconfirmedCount()).toBe(1);
  });

  it('tries again as soon as there is a connection or the app is looked at', async () => {
    onlineManager.setOnline(false);
    answers({ kind: 'network_error' }, { kind: 'network_error' }, DONE);
    await confirmNewLogout();
    onlineManager.setOnline(true);
    await vi.waitFor(() => {
      expect(stub.requests).toHaveLength(2);
    });
    await vi.advanceTimersByTimeAsync(0);
    focusManager.setFocused(true);
    await vi.waitFor(() => {
      expect(sessionFake.unconfirmedCount()).toBe(0);
    });
    expect(stub.requests).toHaveLength(3);
  });

  it('a sign-in in this browser stops the try that runs, and nothing is said', async () => {
    answers({ kind: 'hang' });
    const done = confirmNewLogout();
    await vi.waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    giveWayToSignIn();
    await done;
    expect(told).toEqual([]);
    expect(vi.mocked(fetch).mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it('a cookie request that cannot name its session is not repeated', async () => {
    resetLogoutTries();
    sessionFake.reset();
    sessionFake.setCredential('cookie');
    sessionFake.scriptUnconfirmedEnd(null);
    answers({ kind: 'network_error' });
    await confirmLogouts();
    expect(stub.requests).toEqual([]);
  });

  describe('the answer that nothing ended', () => {
    const PERSON = '0190a1b2-0000-7000-8000-0000000000a1';
    const LATER = '2027-03-10T12:30:00.000Z';
    const another = (personId: string): StubReply =>
      json(200, { ended: false, personId, signedInAt: LATER });

    beforeEach(() => {
      sessionFake.reset();
      sessionFake.setCredential('cookie');
      sessionFake.scriptUnconfirmedEnd(SIGNED_IN, {}, PERSON);
    });

    it('names the session again at the press, where it is the same person', async () => {
      answers(another(PERSON), DONE);
      await confirmNewLogout();
      expect(bodies()).toEqual([{ signedInAt: SIGNED_IN }, { signedInAt: LATER }]);
      expect(sessionFake.unconfirmedCount()).toBe(0);
      expect(told).toEqual([]);
    });

    it('says so where the session named again did not end either', async () => {
      answers(another(PERSON), { kind: 'network_error' });
      await confirmNewLogout();
      expect(sessionFake.unconfirmedCount()).toBe(1);
      expect(told).toEqual(['logOutUnconfirmed']);
    });

    it('leaves the session of somebody else alone, whose sign-in ended the one before', async () => {
      answers(another('0190a1b2-0000-7000-8000-0000000000b2'));
      await confirmNewLogout();
      expect(stub.requests).toHaveLength(1);
      expect(sessionFake.unconfirmedCount()).toBe(0);
      expect(told).toEqual([]);
    });

    it('ends no session on a later try, when the person may have signed in again, and stays logged out', async () => {
      answers(another(PERSON));
      await confirmLogouts();
      expect(bodies()).toEqual([{ signedInAt: SIGNED_IN, again: true }]);
      expect(sessionFake.unconfirmedCount()).toBe(1);
      expect(told).toEqual([]);
    });

    it('stays logged out where nobody knows any more who logged out', async () => {
      sessionFake.reset();
      sessionFake.setCredential('cookie');
      sessionFake.scriptUnconfirmedEnd(SIGNED_IN);
      answers(another(PERSON));
      await confirmLogouts();
      expect(stub.requests).toHaveLength(1);
      expect(sessionFake.unconfirmedCount()).toBe(1);
    });

    it('names no session again after a sign-in that came in between', async () => {
      stub.use([
        {
          method: 'POST',
          path: '/v1/auth/logout',
          reply: () => {
            void session.adopt({ token: null, expiresAt: LATER });
            return another(PERSON);
          },
        },
      ]);
      await confirmNewLogout();
      expect(stub.requests).toHaveLength(1);
    });
  });

  // The push token went with the first try. The same person may be signed in again by now, and their new
  // session has the same one.
  it('a phone ends each old session with its own token, and sends no push token on a later try', async () => {
    sessionFake.reset();
    sessionFake.scriptUnconfirmedEnd(null, { headers: { Authorization: 'Bearer first' } });
    sessionFake.scriptUnconfirmedEnd(null, { headers: { Authorization: 'Bearer second' } });
    pushFake.scriptToken('ExponentPushToken[fake]');
    answers(DONE);
    await confirmLogouts();
    const sent = vi.mocked(fetch).mock.calls.map(([, init]) => new Headers(init?.headers));
    expect(sent.map((headers) => headers.get('Authorization')).sort()).toEqual([
      'Bearer first',
      'Bearer second',
    ]);
    expect(bodies()).toEqual([{ again: true }, { again: true }]);
    expect(sessionFake.unconfirmedCount()).toBe(0);
  });
});
