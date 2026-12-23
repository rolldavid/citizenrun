import { configureApiClient } from '@citizenrun/shared';
import type * as shared from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getSessionPresence, resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe, fixtureSessionInfo } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { restoreKey } from '@/platform/restore-key';
import { session } from '@/platform/session';
import { PlatformError } from '@/platform/shared';
import {
  apiError,
  configureTestApiClient,
  installApiStub,
  json,
  TEST_API_ORIGIN,
} from '@/test/api-stub';
import type { ApiStub, StubReply, StubRoute } from '@/test/api-stub';
import { restoreKeyFake } from '@/test/platform/restore-key';
import { sessionFake } from '@/test/platform/session';

import { readMeFromCache } from './me';
import { RESTORE_TIMEOUT_MS } from './restore-key-flow';
import {
  ensureRestoreKey,
  renewRestoreKey,
  resetRestoreKeyAttempt,
  restoreSession,
} from './session-restore';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
const brand = vi.hoisted(() => {
  const state: { rpId: string | null } = { rpId: 'fixture.example' };
  return state;
});
vi.mock('@citizenrun/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof shared>()),
  get RESTORE_KEY_RP_ID() {
    return brand.rpId;
  },
}));

const NONCE = 'n'.repeat(43);
const NONCE_PATH = '/v1/auth/nonce';
const RESTORE_PATH = '/v1/auth/restore';
const KEY_PATH = '/v1/auth/restore-key';
const LOGOUT_PATH = '/v1/auth/logout';

/** What the server reads of each response, and beside it what it never needs. */
const ASSERTION = {
  id: 'fixture-key',
  type: 'public-key',
  response: { clientDataJSON: 'Y2xpZW50', authenticatorData: 'YXV0aA', signature: 'c2ln' },
};
const REGISTRATION = {
  id: 'fixture-key',
  type: 'public-key',
  response: { clientDataJSON: 'Y2xpZW50', attestationObject: 'YXR0' },
};
const FOUND = {
  kind: 'found',
  responseJson: JSON.stringify({
    ...ASSERTION,
    rawId: 'fixture-key',
    response: { ...ASSERTION.response, userHandle: 'dXNlcg' },
  }),
} as const;
const CREATED = {
  kind: 'created',
  responseJson: JSON.stringify({ ...REGISTRATION, rawId: 'fixture-key' }),
  cloudBackup: true,
} as const;

const NONCE_ANSWER = json(200, {
  nonce: NONCE,
  nonceHash: 'h'.repeat(43),
  state: 's'.repeat(43),
  expiresAt: '2027-01-15T12:10:00.000Z',
});
const RESTORED = fixtureSessionInfo({
  token: 'r'.repeat(43),
  me: fixtureMe({ handle: 'restored_fixture' }),
});
const NO_CONTENT: StubReply = { kind: 'empty', status: 204 };

/** Every answer after which the key stays and the next cold start tries again. */
const RETRYABLE: readonly [string, StubReply][] = [
  ['offline', { kind: 'network_error' }],
  ['a server error', apiError(500, 'internal')],
  ['a proxy error', { kind: 'empty', status: 502 }],
  ['a rate limit', apiError(429, 'rate_limited', { retryAfterSeconds: 60 })],
  ['no certificate, or another one, on the server', apiError(503, 'provider_not_configured')],
  ['an expired nonce', apiError(422, 'nonce_invalid')],
  ['no answer', { kind: 'hang' }],
];

let stub: ApiStub;

function route(path: string, reply: StubRoute['reply']): StubRoute {
  return { method: 'POST', path, reply };
}

function requests(): string[] {
  return stub.requests.map((request) => request.path);
}

/** The Authorization value of the last request to `path`. */
function authorizationOf(path: string): string | null {
  const sent = vi
    .mocked(fetch)
    .mock.calls.filter(([input]) => input === `${TEST_API_ORIGIN}${path}`);
  return new Headers(sent.at(-1)?.[1]?.headers).get('Authorization');
}

function ops(): string[] {
  return restoreKeyFake.calls.map((call) => call.op);
}

/** A promise that settles when the test says so. */
function held<T>(): { promise: Promise<T>; release: (value: T) => void } {
  let release: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/** Lets every answer that is already there arrive. */
async function settle(): Promise<void> {
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(0);
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  brand.rpId = 'fixture.example';
  stub = installApiStub([
    route(NONCE_PATH, NONCE_ANSWER),
    route(RESTORE_PATH, json(200, RESTORED)),
    route(KEY_PATH, NO_CONTENT),
  ]);
  configureTestApiClient();
  restoreKeyFake.scriptCreate(CREATED);
});

afterEach(() => {
  resetRestoreKeyAttempt();
  resetSessionPresence();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('restoreSession', () => {
  beforeEach(() => {
    restoreKeyFake.scriptProbe({ kind: 'found' });
    restoreKeyFake.scriptGet(FOUND);
  });

  /** Runs a restore to its end, the longest wait included. */
  async function run(): Promise<boolean> {
    const result = restoreSession();
    await settle();
    await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS);
    return result;
  }

  it('signs in with the key of the backup', async () => {
    const get = vi.spyOn(restoreKey, 'get');

    await expect(restoreSession()).resolves.toBe(true);

    expect(ops()).toEqual(['probe', 'get']);
    expect(get).toHaveBeenCalledWith({ challenge: NONCE, rpId: 'fixture.example' });
    expect(requests()).toEqual([NONCE_PATH, RESTORE_PATH]);
    // Exactly what the server reads: no user handle, no nonce hash.
    expect(stub.requests[1]?.body).toEqual({ nonce: NONCE, credential: ASSERTION });
    expect(sessionFake.calls).toEqual([{ op: 'adopt', hasToken: true }]);
    expect(readMeFromCache(queryClient.get())).toEqual(RESTORED.me);
  });

  it.each([
    ['no key', { kind: 'none' }],
    ['no Play services', { kind: 'unsupported' }],
    ['a failing probe', { kind: 'failed', code: 'restore_key.provider_error' }],
  ] as const)('%s asks the network nothing', async (_name, probe) => {
    restoreKeyFake.scriptProbe(probe);
    await expect(restoreSession()).resolves.toBe(false);
    expect(ops()).toEqual(['probe']);
    expect(requests()).toEqual([]);
  });

  it('does nothing on an old Android, an iPhone or the web, or without a domain', async () => {
    restoreKeyFake.setSupported(false);
    await expect(restoreSession()).resolves.toBe(false);
    restoreKeyFake.setSupported(true);
    brand.rpId = null;
    await expect(restoreSession()).resolves.toBe(false);
    expect(ops()).toEqual([]);
    expect(requests()).toEqual([]);
  });

  describe.each([
    ['the nonce', NONCE_PATH],
    ['the sign-in', RESTORE_PATH],
  ])('%s', (_name, path) => {
    it.each(RETRYABLE)('answered by %s keeps the key', async (_answer, reply) => {
      stub.use([
        route(path, reply),
        route(NONCE_PATH, NONCE_ANSWER),
        route(RESTORE_PATH, json(200, RESTORED)),
      ]);

      await expect(run()).resolves.toBe(false);

      expect(requests().at(-1)).toBe(path);
      expect(ops()).not.toContain('clear');
      expect(sessionFake.calls).toEqual([]);
      expect(readMeFromCache(queryClient.get())).toBeNull();
    });
  });

  it('signs in at the next cold start once the server lists the certificate of this app', async () => {
    stub.use([
      route(NONCE_PATH, NONCE_ANSWER),
      route(RESTORE_PATH, apiError(503, 'provider_not_configured')),
    ]);
    await expect(restoreSession()).resolves.toBe(false);
    expect(ops()).not.toContain('clear');
    expect(restoreKey.isClearPending()).toBe(false);

    stub.use([route(NONCE_PATH, NONCE_ANSWER), route(RESTORE_PATH, json(200, RESTORED))]);
    await expect(restoreSession()).resolves.toBe(true);
    expect(sessionFake.calls).toEqual([{ op: 'adopt', hasToken: true }]);
  });

  it.each([
    ['a refused key', apiError(422, 'identity_token_invalid')],
    ['an account being deleted', apiError(403, 'account_deleting')],
  ])('%s is cleared and nobody waits for it', async (_name, reply) => {
    stub.use([route(NONCE_PATH, NONCE_ANSWER), route(RESTORE_PATH, reply)]);
    const clear = vi.spyOn(restoreKey, 'clear').mockReturnValue(new Promise(() => undefined));

    await expect(restoreSession()).resolves.toBe(false);

    expect(clear).toHaveBeenCalledTimes(1);
    expect(sessionFake.calls).toEqual([]);
  });

  it.each([
    ['no longer there', { kind: 'none' }],
    ['failing', { kind: 'failed', code: 'restore_key.timeout' }],
    ['answering no JSON', { kind: 'found', responseJson: 'not json' }],
    ['answering another shape', { kind: 'found', responseJson: '{"id":"fixture-key"}' }],
  ] as const)('a key %s sends nothing', async (_name, get) => {
    restoreKeyFake.scriptGet(get);
    await expect(restoreSession()).resolves.toBe(false);
    expect(requests()).toEqual([NONCE_PATH]);
    expect(ops()).toEqual(['probe', 'get']);
  });

  it('never restores while a clear is pending, and does not wait for its retry', async () => {
    restoreKeyFake.setClearPending(true);
    const probe = vi.spyOn(restoreKey, 'probe').mockReturnValue(new Promise(() => undefined));

    await expect(restoreSession()).resolves.toBe(false);

    // The probe is what retries the clear.
    expect(probe).toHaveBeenCalledTimes(1);
    expect(requests()).toEqual([]);
    expect(sessionFake.calls).toEqual([]);
  });

  it('gives the probe, the nonce, the signature and the sign-in 8 seconds together', async () => {
    const probe = held<{ kind: 'found' }>();
    vi.spyOn(restoreKey, 'probe').mockReturnValue(probe.promise);
    stub.use([route(NONCE_PATH, NONCE_ANSWER), route(RESTORE_PATH, { kind: 'hang' })]);
    let answer: boolean | null = null;
    void restoreSession().then((restored) => {
      answer = restored;
    });

    await settle();
    await vi.advanceTimersByTimeAsync(5_000);
    probe.release({ kind: 'found' });
    await settle();
    expect(requests()).toEqual([NONCE_PATH, RESTORE_PATH]);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(answer).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toBe(false);
  });

  it('drops what arrives after the 8 seconds', async () => {
    const key = held<typeof FOUND>();
    vi.spyOn(restoreKey, 'get').mockReturnValue(key.promise);
    const result = restoreSession();
    await settle();
    await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS);
    await expect(result).resolves.toBe(false);

    key.release(FOUND);
    await settle();

    expect(requests()).toEqual([NONCE_PATH]);
    expect(sessionFake.calls).toEqual([]);
  });

  it('ends a session that is answered after the 8 seconds, and no other', async () => {
    const onUnauthorized = vi.fn();
    let current: string | null = null;
    configureApiClient({
      origin: TEST_API_ORIGIN,
      clientHeader: 'android/1.0.0',
      getAuthorization: () => current,
      credentials: 'omit',
      onUnauthorized,
      onUpgradeRequired: vi.fn(),
    });
    stub.use([
      route(NONCE_PATH, NONCE_ANSWER),
      route(LOGOUT_PATH, apiError(401, 'unauthenticated')),
    ]);
    const late = held<Response>();
    const stubbed = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation((input, init) =>
      input === `${TEST_API_ORIGIN}${RESTORE_PATH}`
        ? late.promise
        : (stubbed?.(input, init) ?? Promise.reject(new Error('no stub'))),
    );

    await expect(run()).resolves.toBe(false);
    expect(requests()).toEqual([NONCE_PATH]);

    // The person has signed in by hand meanwhile.
    current = 'Bearer current';
    late.release(Response.json(RESTORED));
    await settle();

    expect(requests()).toEqual([NONCE_PATH, LOGOUT_PATH]);
    expect(authorizationOf(LOGOUT_PATH)).toBe(`Bearer ${'r'.repeat(43)}`);
    // Even refused, it says nothing about the session in use.
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(sessionFake.calls).toEqual([]);
    expect(readMeFromCache(queryClient.get())).toBeNull();
    expect(ops()).not.toContain('clear');
  });

  it('ends the session whose token cannot be stored and does not wait for it', async () => {
    vi.spyOn(session, 'adopt').mockRejectedValueOnce(
      new PlatformError('session', 'session.store_failed'),
    );
    stub.use([
      route(NONCE_PATH, NONCE_ANSWER),
      route(RESTORE_PATH, json(200, RESTORED)),
      route(LOGOUT_PATH, { kind: 'hang' }),
    ]);
    await expect(restoreSession()).resolves.toBe(false);
    expect(requests()).toEqual([NONCE_PATH, RESTORE_PATH, LOGOUT_PATH]);
    expect(authorizationOf(LOGOUT_PATH)).toBe(`Bearer ${'r'.repeat(43)}`);
  });

  it('ends no session it signs in to', async () => {
    await expect(restoreSession()).resolves.toBe(true);
    await settle();
    expect(requests()).not.toContain(LOGOUT_PATH);
  });

  it('stays signed out when the token cannot be stored', async () => {
    vi.spyOn(session, 'adopt').mockRejectedValueOnce(
      new PlatformError('session', 'session.store_failed'),
    );
    await expect(restoreSession()).resolves.toBe(false);
    expect(readMeFromCache(queryClient.get())).toBeNull();
    expect(ops()).not.toContain('clear');
  });
});

describe('renewRestoreKey', () => {
  beforeEach(() => {
    setSessionPresence('present');
  });

  it('makes a key over the nonce and gives it to the server', async () => {
    const create = vi.spyOn(restoreKey, 'create');
    await renewRestoreKey();
    expect(create).toHaveBeenCalledWith({ challenge: NONCE, rpId: 'fixture.example' });
    expect(requests()).toEqual([NONCE_PATH, KEY_PATH]);
    expect(stub.requests[1]?.body).toEqual({ nonce: NONCE, credential: REGISTRATION });
    expect(restoreKey.isRegistered()).toBe(true);
  });

  it('marks no key while the server has not answered', async () => {
    stub.use([route(NONCE_PATH, NONCE_ANSWER), route(KEY_PATH, { kind: 'hang' })]);
    void renewRestoreKey();
    await settle();
    expect(requests()).toEqual([NONCE_PATH, KEY_PATH]);
    expect(restoreKey.isRegistered()).toBe(false);
  });

  it('does nothing on an old Android, an iPhone or the web, or without a domain', async () => {
    restoreKeyFake.setSupported(false);
    await renewRestoreKey();
    await ensureRestoreKey();
    restoreKeyFake.setSupported(true);
    brand.rpId = null;
    await renewRestoreKey();
    await ensureRestoreKey();
    expect(ops()).toEqual([]);
    expect(requests()).toEqual([]);
  });

  it.each([
    ['no Play services', { kind: 'unsupported' }],
    ['a clear that cannot finish', { kind: 'failed', code: 'restore_key.clear_pending' }],
    ['another shape', { kind: 'created', responseJson: '{"id":"x"}', cloudBackup: true }],
  ] as const)('%s leaves the session alone', async (_name, create) => {
    restoreKeyFake.scriptCreate(create);
    await renewRestoreKey();
    expect(requests()).toEqual([NONCE_PATH]);
    expect(restoreKey.isRegistered()).toBe(false);
    expect(getSessionPresence()).toBe('present');
  });

  describe.each([
    ['the nonce', NONCE_PATH],
    ['the key', KEY_PATH],
  ])('%s', (_name, path) => {
    it.each([
      ...RETRYABLE.filter(([, reply]) => reply.kind !== 'hang'),
      ['a refusal', apiError(422, 'identity_token_invalid')] as const,
    ])('answered by %s waits for the next start', async (_answer, reply) => {
      stub.use([route(path, reply), route(NONCE_PATH, NONCE_ANSWER), route(KEY_PATH, NO_CONTENT)]);
      await renewRestoreKey();
      expect(restoreKey.isRegistered()).toBe(false);
      expect(getSessionPresence()).toBe('present');
      expect(ops()).not.toContain('clear');

      const sent = requests().length;
      await ensureRestoreKey();
      expect(requests()).toHaveLength(sent);
    });
  });

  it('makes no key once the session ended before it', async () => {
    const issued = renewRestoreKey();
    setSessionPresence('absent');
    await issued;
    expect(ops()).toEqual(['setRegistered', 'setGivenUp']);
    expect(requests()).toEqual([NONCE_PATH]);
  });

  it('sends no key made for a session that has ended', async () => {
    const created = held<typeof CREATED>();
    vi.spyOn(restoreKey, 'create').mockReturnValue(created.promise);
    const made = renewRestoreKey();
    await settle();
    setSessionPresence('absent');
    // Someone signs in at once: the old key must not go out with the new session's token.
    setSessionPresence('present');
    created.release(CREATED);
    await made;
    expect(requests()).toEqual([NONCE_PATH]);
    expect(restoreKey.isRegistered()).toBe(false);
  });

  it('a session that ends while its key is stored leaves no mark', async () => {
    stub.use([route(NONCE_PATH, NONCE_ANSWER), route(KEY_PATH, { kind: 'hang' })]);
    const made = renewRestoreKey();
    await settle();
    expect(requests()).toEqual([NONCE_PATH, KEY_PATH]);
    setSessionPresence('absent');
    await made;
    expect(restoreKey.isRegistered()).toBe(false);
  });

  it('a new sign-in stops the attempt before it and makes its own key', async () => {
    const first = held<typeof CREATED>();
    const create = vi.spyOn(restoreKey, 'create').mockReturnValueOnce(first.promise);
    const older = renewRestoreKey();
    await settle();

    const newer = renewRestoreKey();
    await newer;
    first.release(CREATED);
    await older;

    expect(create).toHaveBeenCalledTimes(2);
    // One key was stored: the second one.
    expect(requests()).toEqual([NONCE_PATH, NONCE_PATH, KEY_PATH]);
    expect(restoreKey.isRegistered()).toBe(true);
  });

  it('drops the mark an older attempt left', async () => {
    restoreKey.setRegistered(true);
    stub.use([route(NONCE_PATH, { kind: 'network_error' })]);
    await renewRestoreKey();
    expect(restoreKey.isRegistered()).toBe(false);
  });
});

describe('a session that never gets a key', () => {
  const FINAL: readonly [string, () => void, string[]][] = [
    [
      'too old for one',
      () => {
        stub.use([
          route(NONCE_PATH, NONCE_ANSWER),
          route(KEY_PATH, apiError(403, 'recent_sign_in_required')),
        ]);
      },
      [NONCE_PATH, KEY_PATH],
    ],
    [
      'on a phone that makes none',
      () => {
        restoreKeyFake.scriptCreate({ kind: 'unsupported' });
      },
      [NONCE_PATH],
    ],
  ];

  beforeEach(() => {
    setSessionPresence('present');
  });

  it.each(FINAL)('%s: later cold starts ask nothing', async (_name, script, sent) => {
    script();
    await ensureRestoreKey();
    expect(requests()).toEqual(sent);
    expect(restoreKey.isGivenUp()).toBe(true);
    expect(restoreKey.isRegistered()).toBe(false);
    // Nothing else happens: the session goes on.
    expect(getSessionPresence()).toBe('present');
    expect(sessionFake.calls).toEqual([]);

    const calls = ops().length;
    resetRestoreKeyAttempt(); // a new process
    await ensureRestoreKey();
    expect(requests()).toEqual(sent);
    expect(ops()).toHaveLength(calls);
  });

  it.each(FINAL)('%s: the next sign-in tries again', async (_name, script) => {
    script();
    await renewRestoreKey();
    expect(restoreKey.isGivenUp()).toBe(true);

    restoreKeyFake.scriptCreate(CREATED);
    stub.use([route(NONCE_PATH, NONCE_ANSWER), route(KEY_PATH, NO_CONTENT)]);
    await renewRestoreKey();
    expect(restoreKey.isGivenUp()).toBe(false);
    expect(restoreKey.isRegistered()).toBe(true);
  });

  it.each(RETRYABLE.filter(([, reply]) => reply.kind !== 'hang'))(
    'after %s the next cold start asks again, until the 24 hours are over',
    async (_name, reply) => {
      stub.use([route(NONCE_PATH, NONCE_ANSWER), route(KEY_PATH, reply)]);
      await ensureRestoreKey();
      expect(restoreKey.isGivenUp()).toBe(false);

      stub.use([
        route(NONCE_PATH, NONCE_ANSWER),
        route(KEY_PATH, apiError(403, 'recent_sign_in_required')),
      ]);
      resetRestoreKeyAttempt();
      await ensureRestoreKey();
      expect(requests()).toEqual([NONCE_PATH, KEY_PATH, NONCE_PATH, KEY_PATH]);

      resetRestoreKeyAttempt();
      await ensureRestoreKey();
      expect(requests()).toHaveLength(4);
    },
  );

  describe('with the clear of the account before it pending', () => {
    /** Play services is back: the next probe finishes the clear. */
    function finishClearOnProbe() {
      return vi.spyOn(restoreKey, 'probe').mockImplementation(() => {
        restoreKeyFake.setClearPending(false);
        return Promise.resolve({ kind: 'none' });
      });
    }

    beforeEach(() => {
      restoreKeyFake.setClearPending(true);
      restoreKeyFake.scriptProbe({ kind: 'unsupported' });
      restoreKeyFake.scriptCreate({ kind: 'unsupported' });
    });

    it('is not given up, and makes its key once Play services has finished the clear', async () => {
      await renewRestoreKey(); // the sign-in
      expect(restoreKey.isGivenUp()).toBe(false);
      expect(requests()).toEqual([NONCE_PATH]);

      // A cold start without Play services retries the clear and nothing else.
      resetRestoreKeyAttempt();
      await ensureRestoreKey();
      expect(ops().filter((op) => op === 'probe')).toHaveLength(1);
      expect(ops().filter((op) => op === 'create')).toHaveLength(1);
      expect(requests()).toEqual([NONCE_PATH]);
      expect(restoreKey.isClearPending()).toBe(true);

      const probe = finishClearOnProbe();
      restoreKeyFake.scriptCreate(CREATED);
      resetRestoreKeyAttempt();
      await ensureRestoreKey();
      expect(probe).toHaveBeenCalledTimes(1);
      expect(ops()).not.toContain('get');
      expect(requests()).toEqual([NONCE_PATH, NONCE_PATH, KEY_PATH]);
      expect(restoreKey.isRegistered()).toBe(true);
    });

    it('retries the clear at each cold start even when it is given up', async () => {
      restoreKey.setGivenUp(true);
      for (let start = 1; start <= 2; start += 1) {
        resetRestoreKeyAttempt();
        await ensureRestoreKey();
        expect(ops().filter((op) => op === 'probe')).toHaveLength(start);
      }
      expect(requests()).toEqual([]);

      finishClearOnProbe();
      restoreKeyFake.scriptCreate(CREATED);
      await ensureRestoreKey();
      expect(restoreKey.isClearPending()).toBe(false);
      expect(restoreKey.isGivenUp()).toBe(false);
      expect(restoreKey.isRegistered()).toBe(true);
    });

    it.each([
      [
        'a sign-in',
        async () => {
          await renewRestoreKey();
        },
        [NONCE_PATH, KEY_PATH],
      ],
      [
        'a logout',
        () => {
          setSessionPresence('absent');
          return Promise.resolve();
        },
        [],
      ],
    ])('%s while the clear runs is left alone', async (_name, change, sent) => {
      const probe = held<{ kind: 'none' }>();
      vi.spyOn(restoreKey, 'probe').mockReturnValue(probe.promise);
      restoreKeyFake.scriptCreate(CREATED);
      const started = ensureRestoreKey();
      await settle();
      await change();
      restoreKeyFake.setClearPending(false);
      probe.release({ kind: 'none' });
      await started;
      expect(requests()).toEqual(sent);
    });
  });

  it('another refusal of the request is not final', async () => {
    stub.use([route(NONCE_PATH, NONCE_ANSWER), route(KEY_PATH, apiError(403, 'origin_rejected'))]);
    await ensureRestoreKey();
    expect(restoreKey.isGivenUp()).toBe(false);
  });

  it('an answer for the session before this one marks nothing', async () => {
    const created = held<{ kind: 'unsupported' }>();
    vi.spyOn(restoreKey, 'create').mockReturnValueOnce(created.promise);
    const older = renewRestoreKey();
    await settle();
    await renewRestoreKey();
    created.release({ kind: 'unsupported' });
    await older;
    expect(restoreKey.isGivenUp()).toBe(false);
    expect(restoreKey.isRegistered()).toBe(true);
  });
});

describe('ensureRestoreKey', () => {
  it('makes the key of a session that has none, once in a process', async () => {
    setSessionPresence('present');
    await ensureRestoreKey();
    expect(requests()).toEqual([NONCE_PATH, KEY_PATH]);
    expect(restoreKey.isRegistered()).toBe(true);

    restoreKey.setRegistered(false);
    await ensureRestoreKey();
    expect(requests()).toHaveLength(2);
  });

  it('asks nothing when the server holds the key, or nobody is signed in', async () => {
    setSessionPresence('present');
    restoreKey.setRegistered(true);
    await ensureRestoreKey();
    restoreKey.setRegistered(false);
    setSessionPresence('absent');
    await ensureRestoreKey();
    expect(requests()).toEqual([]);
  });
});
