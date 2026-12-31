import { PASSKEY_CHALLENGE_TTL_MS } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';

import { createChallengeKeeper } from './passkey-challenge';

let stub: ApiStub;

function answer(reply: (index: number) => StubReply): void {
  stub.use([
    {
      method: 'POST',
      path: '/v1/auth/passkey/challenge',
      reply: (_request, index) => reply(index),
    },
  ]);
}

const challenge = (index: number): StubReply =>
  json(200, {
    challenge: String(index).padEnd(43, 'c'),
    rpId: 'app.example.test',
    userHandle: null,
    passkeys: [],
    expiresAt: '2027-01-15T12:05:00.000Z',
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  stub = installApiStub([]);
  configureTestApiClient();
  answer(challenge);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createChallengeKeeper', () => {
  it('has the challenge ready for the press, and gives each out once', async () => {
    const keeper = createChallengeKeeper('sign_in');
    keeper.prepare();
    keeper.prepare();
    expect(stub.requests.map(({ body }) => body)).toEqual([{ purpose: 'sign_in' }]);
    expect(await keeper.take()).toMatchObject({
      ok: true,
      value: { challenge: '0'.padEnd(43, 'c') },
    });
    expect(stub.requests).toHaveLength(1);
    expect(await keeper.take()).toMatchObject({
      ok: true,
      value: { challenge: '1'.padEnd(43, 'c') },
    });
  });

  it('gives none out that has less than half its time left', async () => {
    const keeper = createChallengeKeeper('sign_up');
    keeper.prepare();
    vi.setSystemTime(Date.now() + PASSKEY_CHALLENGE_TTL_MS / 2);
    expect(await keeper.take()).toMatchObject({ value: { challenge: '1'.padEnd(43, 'c') } });
  });

  it('asks again after one that failed', async () => {
    answer((index) => (index === 0 ? apiError(503, 'unavailable') : challenge(index)));
    const keeper = createChallengeKeeper('sign_in');
    keeper.prepare();
    await vi.waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await keeper.take()).toMatchObject({ ok: true });
    expect(stub.requests).toHaveLength(2);
  });
});
