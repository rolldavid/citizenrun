import { LEGAL_VERSIONS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { PERF_CLIENT } from './api.ts';
import {
  PERF_ACCOUNT_PATTERN,
  PerfAccountError,
  ensureOnboarded,
  handleFor,
  main,
  parsePerfAccountArgs,
  signIn,
} from './perf-account.ts';
import type { ApiCall, ApiResponse } from './perf-account.ts';
import { PERF_POINTS } from './points.ts';

const CODE = '123456';
const TOKEN = 'tokenFixture0000000000000000000000000000000';
const PENDING = 'pendingFixture00000000000000000000000000000';

type Call = { method: string; path: string; body: unknown };

/** A fake ApiCall answering each request from `answer`, recording every call. */
function fakeCall(answer: (call: Call, index: number) => ApiResponse): {
  call: ApiCall;
  calls: Call[];
} {
  const calls: Call[] = [];
  return {
    calls,
    call: (method, path, body) => {
      const entry = { method, path, body };
      calls.push(entry);
      return Promise.resolve(answer(entry, calls.length - 1));
    },
  };
}

const ok = (body: unknown): ApiResponse => ({ status: 200, body });
const fail = (status: number, code: string, fields: Record<string, string> = {}): ApiResponse => ({
  status,
  body: { error: { code, message: 'fixture', fields } },
});

function errorOf(run: () => unknown): PerfAccountError {
  try {
    run();
  } catch (error) {
    if (error instanceof PerfAccountError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected a PerfAccountError');
}

async function rejectionOf(promise: Promise<unknown>): Promise<PerfAccountError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PerfAccountError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected a PerfAccountError');
}

describe('PERF_ACCOUNT_PATTERN', () => {
  it('the account pattern', () => {
    for (const good of ['perf_01@example.test', 'load_01@example.test', 'load_50@example.test']) {
      expect(PERF_ACCOUNT_PATTERN.test(good), good).toBe(true);
    }
    for (const bad of [
      'load_51@example.test',
      'load_00@example.test',
      'perf_02@example.test',
      'perf_01@example.com',
      'someone@example.test',
      'xperf_01@example.test',
    ]) {
      expect(PERF_ACCOUNT_PATTERN.test(bad), bad).toBe(false);
    }
  });

  it('handles are the local part', () => {
    expect(handleFor('load_07@example.test')).toBe('load_07');
    expect(handleFor('perf_01@example.test')).toBe('perf_01');
    const error = errorOf(() => handleFor('someone@example.test'));
    expect(error.message).not.toContain('someone');
  });
});

/** The answers of E-AUTH-01 and E-AUTH-02 with scripted verify answers in order. */
function authAnswers(verifies: ApiResponse[]): (call: Call) => ApiResponse {
  let verify = 0;
  return (call) => {
    if (call.path === '/v1/auth/email/start') {
      return ok({ pendingToken: PENDING, expiresAt: 'x', resendAvailableAt: 'x' });
    }
    if (call.path === '/v1/auth/email/verify') {
      const answer = verifies[verify] ?? fail(500, 'internal');
      verify += 1;
      return answer;
    }
    return fail(404, 'not_found');
  };
}

describe('signIn', () => {
  it('sign-in signs up a new account once', async () => {
    const fake = fakeCall(
      authAnswers([fail(422, 'signup_details_required'), ok({ token: TOKEN, created: true })]),
    );
    expect(await signIn(fake.call, 'load_03@example.test', CODE, 'ios')).toBe(TOKEN);
    expect(fake.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /v1/auth/email/start',
      'POST /v1/auth/email/verify',
      'POST /v1/auth/email/verify',
    ]);
    expect(fake.calls[0]?.body).toEqual({ email: 'load_03@example.test' });
    expect(fake.calls[1]?.body).toEqual({ pendingToken: PENDING, code: CODE });
    expect(fake.calls[2]?.body).toEqual({
      pendingToken: PENDING,
      code: CODE,
      signup: {
        age: { method: 'none', sourceTier: null },
        agreements: {
          termsVersion: LEGAL_VERSIONS.terms,
          contentPolicyVersion: LEGAL_VERSIONS.content_policy,
          privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
        },
      },
    });
  });

  it('an existing account signs in with one verify', async () => {
    const fake = fakeCall(authAnswers([ok({ token: TOKEN, created: false })]));
    expect(await signIn(fake.call, 'perf_01@example.test', CODE, 'ios')).toBe(TOKEN);
    expect(fake.calls).toHaveLength(2);
  });

  it('sign-in adds the state when asked', async () => {
    const fake = fakeCall(
      authAnswers([
        fail(422, 'signup_details_required'),
        fail(400, 'invalid_request', { 'signup.state': 'required' }),
        ok({ token: TOKEN, created: true }),
      ]),
    );
    expect(await signIn(fake.call, 'perf_01@example.test', CODE, 'ios')).toBe(TOKEN);
    expect(fake.calls).toHaveLength(4);
    const third = fake.calls[3]?.body as { signup: Record<string, unknown> };
    expect(third.signup.state).toBe('NC');
    expect(third.signup.agreements).toBeDefined();
  });

  it('the web client keeps its cookie and gets null', async () => {
    const fake = fakeCall(authAnswers([ok({ token: null, created: false })]));
    expect(await signIn(fake.call, 'perf_01@example.test', CODE, 'web')).toBeNull();
  });

  it('sign-in failure names the status and code only', async () => {
    const fake = fakeCall(authAnswers([fail(403, 'account_deleting')]));
    const error = await rejectionOf(signIn(fake.call, 'perf_01@example.test', CODE, 'ios'));
    expect(error.message).toBe('sign-in failed: 403 account_deleting');
    expect(error.message).not.toContain('perf_01');
    expect(error.message).not.toContain(CODE);

    const start = fakeCall(() => fail(429, 'rate_limited'));
    expect(
      (await rejectionOf(signIn(start.call, 'perf_01@example.test', CODE, 'ios'))).message,
    ).toBe('sign-in failed: 429 rate_limited');
  });
});

const ISSUES = ['housing', 'energy', 'schools', 'transit', 'water', 'jobs', 'health'].map(
  (id, i) => ({ id, name: id, icon: id, sort: (i * 3) % 7 }),
);

/** A scripted API whose Me moves through `steps`, one step per accepted write. */
function onboardingApi(
  steps: string[],
  options: { stuckAt?: string; email?: string; outcome?: string } = {},
): { call: ApiCall; calls: Call[]; writes: () => Call[] } {
  let at = 0;
  const fake = fakeCall((call) => {
    if (call.method === 'GET' && call.path === '/v1/me') {
      return ok({
        id: 'fixture',
        email: options.email ?? 'perf_01@example.test',
        onboardingStep: steps[at],
      });
    }
    if (call.method === 'GET' && call.path === '/v1/issues') {
      return ok({ items: ISSUES, nextCursor: null });
    }
    const advance = (): ApiResponse => {
      if (steps[at] !== options.stuckAt && at < steps.length - 1) {
        at += 1;
      }
      return ok({ onboardingStep: steps[at] });
    };
    if (call.path === '/v1/me/location') {
      return ok({ outcome: options.outcome ?? 'matched', districts: [] });
    }
    if (
      call.path === '/v1/me/onboarding/skip' ||
      call.path === '/v1/me/handle' ||
      call.path === '/v1/me/issues'
    ) {
      return advance();
    }
    return fail(404, 'not_found');
  });
  // The location write advances like the others.
  const call: ApiCall = async (method, path, body) => {
    const answer = await fake.call(method, path, body);
    if (path === '/v1/me/location' && steps[at] === 'location' && options.stuckAt !== 'location') {
      at += 1;
    }
    return answer;
  };
  return {
    call,
    calls: fake.calls,
    writes: () => fake.calls.filter((c) => c.method !== 'GET'),
  };
}

const FULL = ['photo', 'handle', 'issues', 'location', 'done'];

describe('ensureOnboarded', () => {
  it('onboarding from photo to done', async () => {
    const api = onboardingApi(FULL);
    const result = await ensureOnboarded(api.call, { point: null });
    expect(result).toEqual({
      stepsTaken: ['skip-photo', 'set-handle', 'set-issues', 'skip-location'],
      locationOutcome: null,
    });
    expect(api.writes().map((c) => [c.method, c.path, c.body])).toEqual([
      ['POST', '/v1/me/onboarding/skip', { step: 'photo' }],
      ['PUT', '/v1/me/handle', { handle: 'perf_01' }],
      [
        'PUT',
        '/v1/me/issues',
        {
          issues: [
            { issueId: 'housing', starred: true },
            { issueId: 'jobs', starred: true },
            { issueId: 'transit', starred: false },
            { issueId: 'energy', starred: false },
            { issueId: 'health', starred: false },
          ],
        },
      ],
      ['POST', '/v1/me/onboarding/skip', { step: 'location' }],
    ]);
    // Me is read before the first action and after each.
    expect(api.calls.filter((c) => c.path === '/v1/me')).toHaveLength(5);
  });

  it('onboarding with a point sets the location', async () => {
    const point = PERF_POINTS[3];
    expect(point?.state).toBe('LA');
    const api = onboardingApi(FULL);
    const result = await ensureOnboarded(api.call, { point: point ?? null });
    expect(result.stepsTaken).toEqual(['skip-photo', 'set-handle', 'set-issues', 'set-location']);
    expect(result.locationOutcome).toBe('matched');
    const location = api.writes().filter((c) => c.path === '/v1/me/location');
    expect(location).toEqual([
      {
        method: 'PUT',
        path: '/v1/me/location',
        body: { lat: 30.457, lng: -91.1874, precision: 'exact' },
      },
    ]);
  });

  it('an onboarded account with a point only moves its location', async () => {
    const api = onboardingApi(['done']);
    const result = await ensureOnboarded(api.call, { point: PERF_POINTS[0] ?? null });
    expect(api.writes().map((c) => `${c.method} ${c.path}`)).toEqual(['PUT /v1/me/location']);
    expect(result).toEqual({ stepsTaken: ['set-location'], locationOutcome: 'matched' });

    const none = onboardingApi(['done']);
    expect(await ensureOnboarded(none.call, { point: null })).toEqual({
      stepsTaken: [],
      locationOutcome: null,
    });
    expect(none.writes()).toEqual([]);
  });

  it('a step that does not move stops', async () => {
    const api = onboardingApi(FULL.slice(1), { stuckAt: 'handle' });
    const error = await rejectionOf(ensureOnboarded(api.call, { point: null }));
    expect(error.message).toBe('onboarding stuck at handle');
    expect(api.writes()).toHaveLength(1);
  });

  it('a held or taken handle gives way to the next numbered one', async () => {
    const refusals = ['handle_reserved', 'handle_taken'];
    const tried: unknown[] = [];
    let done = false;
    const fake = fakeCall((call) => {
      if (call.path === '/v1/me') {
        return ok({ email: 'load_41@example.test', onboardingStep: done ? 'done' : 'handle' });
      }
      tried.push(call.body);
      const code = refusals.shift();
      if (code !== undefined) return fail(409, code);
      done = true;
      return ok({ onboardingStep: 'done' });
    });
    expect(await ensureOnboarded(fake.call, { point: null })).toEqual({
      stepsTaken: ['set-handle'],
      locationOutcome: null,
    });
    expect(tried).toEqual([
      { handle: 'load_41' },
      { handle: 'load_41_2' },
      { handle: 'load_41_3' },
    ]);
  });

  it('another refusal of the handle stops at the first try', async () => {
    const fake = fakeCall((call) =>
      call.path === '/v1/me'
        ? ok({ email: 'load_41@example.test', onboardingStep: 'handle' })
        : fail(422, 'handle_change_too_soon'),
    );
    const error = await rejectionOf(ensureOnboarded(fake.call, { point: null }));
    expect(error.message).toBe('PUT /v1/me/handle answered 422 handle_change_too_soon');
    expect(fake.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });

  it('a location that does not match stops without the coordinates', async () => {
    const api = onboardingApi(['location', 'done'], { outcome: 'outside_us' });
    const error = await rejectionOf(ensureOnboarded(api.call, { point: PERF_POINTS[0] ?? null }));
    expect(error.message).toContain('PUT /v1/me/location');
    expect(error.message).not.toContain(String(PERF_POINTS[0]?.lat));
  });

  it('a refused write names the route, status and code', async () => {
    const fake = fakeCall((call) =>
      call.path === '/v1/me'
        ? ok({ email: 'perf_01@example.test', onboardingStep: 'handle' })
        : fail(409, 'handle_taken'),
    );
    const error = await rejectionOf(ensureOnboarded(fake.call, { point: null }));
    expect(error.message).toBe('PUT /v1/me/handle answered 409 handle_taken');
    expect(fake.calls.filter((c) => c.method === 'PUT')).toHaveLength(6);
  });
});

describe('parsePerfAccountArgs', () => {
  const BASE = 'http://localhost:8080';

  it('arguments', () => {
    expect(
      parsePerfAccountArgs(['--base-url', `${BASE}/`, '--email', 'load_09@example.test']),
    ).toEqual({
      baseUrl: BASE,
      email: 'load_09@example.test',
      point: null,
    });
    expect(
      parsePerfAccountArgs(['--base-url', BASE, '--email', 'perf_01@example.test', '--point', '19'])
        .point,
    ).toBe(19);
    const cases: [string[], string][] = [
      [['--email', 'perf_01@example.test'], '--base-url'],
      [['--base-url', BASE, '--email', 'someone@example.test'], '--email'],
      [['--base-url', BASE], '--email'],
      [['--base-url', BASE, '--email', 'perf_01@example.test', '--point', '20'], '--point'],
      [['--base-url', BASE, '--email', 'perf_01@example.test', '--point', 'x'], '--point'],
      [['--base-url', 'ftp://localhost', '--email', 'perf_01@example.test'], '--base-url'],
      [['--base-url', BASE, '--email', 'perf_01@example.test', '--fast'], '--fast'],
    ];
    for (const [argv, flag] of cases) {
      const error = errorOf(() => parsePerfAccountArgs(argv));
      expect(error.message, argv.join(' ')).toContain(flag);
      expect(error.message).not.toContain('someone');
    }
  });
});

describe('main', () => {
  /** A fetch answering the auth routes and Me from `onboardingApi`. */
  function fetchFor(steps: string[]): {
    fetch: typeof fetch;
    headers: Headers[];
  } {
    const api = onboardingApi(steps);
    const auth = authAnswers([
      fail(422, 'signup_details_required'),
      ok({ token: TOKEN, created: true }),
    ]);
    const headers: Headers[] = [];
    const fetchFake = async (
      input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      const method = (init?.method ?? 'GET') as 'GET' | 'POST' | 'PUT';
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      const sent = new Headers(init?.headers);
      headers.push(sent);
      let answer: ApiResponse;
      if (url.pathname.startsWith('/v1/auth/')) {
        answer = auth({ method, path: url.pathname, body });
      } else if (sent.get('Authorization') !== `Bearer ${TOKEN}`) {
        answer = fail(401, 'unauthenticated');
      } else {
        answer = await api.call(method, url.pathname, body);
      }
      return new Response(JSON.stringify(answer.body), {
        status: answer.status,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    return { fetch: fetchFake, headers };
  }

  it('the CLI prints no secret', async () => {
    const printed: string[] = [];
    const { fetch: fetchFake, headers } = fetchFor(FULL);
    const code = await main(
      ['--base-url', 'http://localhost:8080', '--email', 'perf_01@example.test', '--point', '4'],
      { fetch: fetchFake, env: { PERF_REVIEW_CODE: CODE }, print: (line) => printed.push(line) },
    );
    expect(code).toBe(0);
    expect(printed).toEqual([
      'account perf_01 done skip-photo,set-handle,set-issues,set-location location matched at VA',
    ]);
    const text = printed.join('\n');
    expect(text).not.toContain(CODE);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('@');
    for (const point of PERF_POINTS) {
      expect(text).not.toContain(String(point.lat));
      expect(text).not.toContain(String(point.lng));
    }
    for (const sent of headers) {
      expect(sent.get('X-OS-Client')).toBe(PERF_CLIENT);
    }

    const done: string[] = [];
    expect(
      await main(['--base-url', 'http://localhost:8080', '--email', 'perf_01@example.test'], {
        fetch: fetchFor(['done']).fetch,
        env: { PERF_REVIEW_CODE: CODE },
        print: (line) => done.push(line),
      }),
    ).toBe(0);
    expect(done).toEqual(['account perf_01 done nothing to do']);

    for (const env of [{}, { PERF_REVIEW_CODE: '12345' }]) {
      const lines: string[] = [];
      expect(
        await main(['--base-url', 'http://localhost:8080', '--email', 'perf_01@example.test'], {
          fetch: fetchFake,
          env,
          print: (line) => lines.push(line),
        }),
      ).toBe(3);
      expect(lines).toEqual(['perf-account: PERF_REVIEW_CODE is not set']);
    }
  });

  it('exit codes for arguments, sign-in and onboarding', async () => {
    const lines: string[] = [];
    const print = (line: string): void => {
      lines.push(line);
    };
    const base = ['--base-url', 'http://localhost:8080'];
    expect(
      await main([...base, '--email', 'someone@example.test'], {
        fetch: fetchFor(FULL).fetch,
        env: { PERF_REVIEW_CODE: CODE },
        print,
      }),
    ).toBe(2);
    expect(lines.at(-1)).toContain('--email');
    expect(lines.at(-1)).not.toContain('someone');

    const refused: typeof fetch = () =>
      Promise.resolve(
        new Response(JSON.stringify({ error: { code: 'rate_limited' } }), { status: 429 }),
      );
    expect(
      await main([...base, '--email', 'perf_01@example.test'], {
        fetch: refused,
        env: { PERF_REVIEW_CODE: CODE },
        print,
      }),
    ).toBe(3);
    expect(lines.at(-1)).toBe('perf-account: sign-in failed: 429 rate_limited');

    expect(
      await main([...base, '--email', 'perf_01@example.test'], {
        fetch: fetchFor(['handle', 'handle']).fetch,
        env: { PERF_REVIEW_CODE: CODE },
        print,
      }),
    ).toBe(4);
    expect(lines.at(-1)).toBe('perf-account: onboarding stuck at handle');
  });
});
