import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, ERROR_STATUSES, FIELD_CODES } from '../errors.ts';
import { ErrorEnvelopeSchema } from '../schemas/common.ts';
import {
  acrossSessionsInit,
  readingBodyWith,
  ApiResponseBodyError,
  MARKS_HEADER,
  apiFetch,
  apiResponseStatus,
  asSession,
  configureApiClient,
  envelopeParts,
  SessionOverError,
} from './mutator.ts';
import type { ApiClientConfig } from './mutator.ts';

type Answer = { status: number; body?: string; headers?: Record<string, string> };
type Recorded = { url: string; init: RequestInit };

const ORIGIN = 'https://api.example.test';

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((done, failed) => {
    resolve = done;
    reject = failed;
  });
  return { promise, resolve, reject };
}

function envelope(code: string, fields: Record<string, string> = {}): string {
  return JSON.stringify({ error: { code, message: 'x', fields } });
}

/** Installs a fake `fetch` that answers each call from `answers` in order and records the request. */
function fakeFetch(...answers: Answer[]): Recorded[] {
  const calls: Recorded[] = [];
  const queue = [...answers];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const answer = queue.shift();
    if (answer === undefined) {
      throw new Error('the fake fetch has no answer left');
    }
    return Promise.resolve(
      new Response(answer.body ?? null, {
        status: answer.status,
        ...(answer.headers === undefined ? {} : { headers: answer.headers }),
      }),
    );
  });
  return calls;
}

function headersOf(call: Recorded | undefined): Headers {
  if (call === undefined) {
    throw new Error('no request was made');
  }
  return new Headers(call.init.headers);
}

function config(overrides: Partial<ApiClientConfig> = {}): ApiClientConfig {
  return {
    origin: ORIGIN,
    clientHeader: 'ios/1.4.0',
    getAuthorization: () => null,
    credentials: 'omit',
    onUnauthorized: vi.fn(),
    onUpgradeRequired: vi.fn(),
    ...overrides,
  };
}

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error('the call did not reject');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiFetch before configuration', () => {
  it('refuses to run before it is configured', async () => {
    vi.resetModules();
    const fresh = await import('./mutator.ts');
    const calls = fakeFetch({ status: 200, body: '{}' });
    await expect(fresh.apiFetch('/v1/openapi.json', { method: 'GET' })).rejects.toThrow(
      'API client is not configured',
    );
    expect(calls).toHaveLength(0);
  });
});

describe('apiFetch', () => {
  beforeEach(() => {
    configureApiClient(config());
  });

  it('sends the client header, credentials and origin', async () => {
    const calls = fakeFetch({ status: 200, body: '{"openapi":"3.1.0"}' });
    await expect(apiFetch('/v1/openapi.json', { method: 'GET' })).resolves.toEqual({
      openapi: '3.1.0',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.example.test/v1/openapi.json');
    expect(calls[0]?.init.credentials).toBe('omit');
    expect(calls[0]?.init.method).toBe('GET');
    expect(headersOf(calls[0]).get('X-OS-Client')).toBe('ios/1.4.0');
    expect(headersOf(calls[0]).get('X-OS-Pay-Period')).toBe('day');
    expect(headersOf(calls[0]).get('Accept')).toBe('application/json');
  });

  it('calls the same origin when the origin is empty', async () => {
    configureApiClient(
      config({ origin: '', clientHeader: 'web/1.4.0', credentials: 'same-origin' }),
    );
    const calls = fakeFetch({ status: 200, body: '{}' });
    await apiFetch('/v1/openapi.json', { method: 'GET' });
    expect(calls[0]?.url).toBe('/v1/openapi.json');
    expect(calls[0]?.init.credentials).toBe('same-origin');
    expect(headersOf(calls[0]).get('X-OS-Client')).toBe('web/1.4.0');
    expect(headersOf(calls[0]).get('X-OS-Pay-Period')).toBe('day');
  });

  it('refuses a path that does not start with exactly one /', async () => {
    for (const origin of [ORIGIN, '']) {
      configureApiClient(config({ origin }));
      const calls = fakeFetch();
      for (const path of [
        '//evil.example.test/v1/me',
        '/\\evil.example.test/v1/me',
        'v1/me',
        'https://evil.example.test/v1/me',
        '',
      ]) {
        await expect(apiFetch(path, { method: 'GET' }), `${origin} ${path}`).rejects.toThrow(
          'apiFetch takes a path that starts with exactly one /',
        );
      }
      expect(calls).toHaveLength(0);
    }
  });

  it('forwards keepalive', async () => {
    const calls = fakeFetch({ status: 204 });
    await apiFetch('/v1/client-errors', { method: 'POST', keepalive: true, body: '{}' });
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.keepalive).toBe(true);
    expect(calls[0]?.init.body).toBe('{}');
  });

  it('forwards the abort signal and keeps the request headers', async () => {
    const controller = new AbortController();
    const calls = fakeFetch({ status: 200, body: '{}' });
    await apiFetch('/v1/openapi.json', {
      method: 'GET',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
    });
    expect(calls[0]?.init.signal).toBe(controller.signal);
    expect(headersOf(calls[0]).get('Content-Type')).toBe('application/json');
    expect(headersOf(calls[0]).get('X-OS-Client')).toBe('ios/1.4.0');
  });

  it('adds the bearer value when there is one', async () => {
    configureApiClient(config({ getAuthorization: () => 'Bearer abc' }));
    const withToken = fakeFetch({ status: 200, body: '{}' });
    await apiFetch('/v1/openapi.json', { method: 'GET' });
    expect(headersOf(withToken[0]).get('Authorization')).toBe('Bearer abc');

    configureApiClient(config({ getAuthorization: () => null }));
    const withoutToken = fakeFetch({ status: 200, body: '{}' });
    await apiFetch('/v1/openapi.json', { method: 'GET' });
    expect(headersOf(withoutToken[0]).has('Authorization')).toBe(false);
  });

  it('shows the marks of a phone where somebody signs in, and nowhere else', async () => {
    const answer = { status: 200, body: '{}' };
    const calls = fakeFetch(answer, answer, answer);
    configureApiClient(config({ getMarks: () => 'one,two' }));
    await apiFetch('/v1/auth/email/start', { method: 'POST' });
    await apiFetch('/v1/me', { method: 'GET' });
    configureApiClient(config({ getMarks: () => null }));
    await apiFetch('/v1/auth/email/start', { method: 'POST' });
    expect(calls.map((call) => headersOf(call).get(MARKS_HEADER))).toEqual(['one,two', null, null]);
  });

  it('turns an envelope into ApiError', async () => {
    fakeFetch({ status: 400, body: envelope('invalid_request', { handle: 'too_short' }) });
    const error = await rejection(apiFetch('/v1/me', { method: 'PATCH', body: '{}' }));
    expect(error.code).toBe('invalid_request');
    expect(error.fields['handle']).toBe('too_short');
    expect(error.retryAfterSeconds).toBeNull();
  });

  it('calls the 401 and 426 callbacks', async () => {
    const onUnauthorized = vi.fn();
    const onUpgradeRequired = vi.fn();
    configureApiClient(config({ onUnauthorized, onUpgradeRequired }));

    fakeFetch({ status: 401, body: envelope('unauthenticated') });
    expect(await rejection(apiFetch('/v1/me', { method: 'GET' }))).toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUpgradeRequired).not.toHaveBeenCalled();

    fakeFetch({ status: 426, body: envelope('upgrade_required') });
    expect((await rejection(apiFetch('/v1/me', { method: 'GET' }))).code).toBe('upgrade_required');
    expect(onUpgradeRequired).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("keeps a request's own bearer value and never reports its 401", async () => {
    const onUnauthorized = vi.fn();
    configureApiClient(config({ getAuthorization: () => 'Bearer current', onUnauthorized }));

    const calls = fakeFetch({ status: 401, body: envelope('unauthenticated') });
    await rejection(apiFetch('/v1/auth/logout', { ...asSession('other'), method: 'POST' }));
    expect(headersOf(calls[0]).get('Authorization')).toBe('Bearer other');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('maps an unreadable error body to internal', async () => {
    fakeFetch({
      status: 502,
      body: '<html><body>Bad gateway</body></html>',
      headers: { 'Content-Type': 'text/html' },
    });
    const error = await rejection(apiFetch('/v1/openapi.json', { method: 'GET' }));
    expect(error.code).toBe('internal');
    expect(error.fields).toEqual({});
  });

  it('distinguishes accepted writes with unreadable responses from transport errors', async () => {
    fakeFetch({ status: 200, body: '{' });
    await expect(apiFetch('/v1/feed/events', { method: 'POST' })).rejects.toBeInstanceOf(
      ApiResponseBodyError,
    );
  });

  it('recognizes a rate limit when the proxy response has no envelope', async () => {
    fakeFetch({ status: 429, body: 'Busy', headers: { 'Retry-After': '4' } });
    const error = await rejection(apiFetch('/v1/feed/events', { method: 'POST' }));
    expect(error.code).toBe('rate_limited');
    expect(error.retryAfterSeconds).toBe(4);
  });

  it('maps a non-envelope 503 to unavailable', async () => {
    fakeFetch({ status: 503, body: '{ "db": "down", "worker": "unknown" }' });
    const error = await rejection(apiFetch('/v1/openapi.json', { method: 'GET' }));
    expect(error.code).toBe('unavailable');
  });

  it('keeps the code of an envelope on a 503', async () => {
    fakeFetch({ status: 503, body: envelope('rate_limited') });
    const error = await rejection(apiFetch('/v1/openapi.json', { method: 'GET' }));
    expect(error.code).toBe('rate_limited');
    expect(error.status).toBe(429);
    expect(apiResponseStatus(error)).toBe(503);
  });

  it.each([200, 201])('keeps the status of a %i with its body', async (status) => {
    fakeFetch({ status, body: '{ "id": "1" }' });
    const answer = await apiFetch<object>('/v1/x', { method: 'POST' });
    expect(answer).toEqual({ id: '1' });
    expect(apiResponseStatus(answer)).toBe(status);
  });

  it('reads Retry-After', async () => {
    fakeFetch({ status: 429, body: envelope('rate_limited'), headers: { 'Retry-After': '12' } });
    const error = await rejection(apiFetch('/v1/openapi.json', { method: 'GET' }));
    expect(error.code).toBe('rate_limited');
    expect(error.retryAfterSeconds).toBe(12);
  });

  it('ignores a Retry-After that is not whole seconds', async () => {
    fakeFetch({
      status: 429,
      body: envelope('rate_limited'),
      headers: { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' },
    });
    expect((await rejection(apiFetch('/v1/x', { method: 'GET' }))).retryAfterSeconds).toBeNull();
    fakeFetch({ status: 429, body: envelope('rate_limited'), headers: { 'Retry-After': '1.5' } });
    expect((await rejection(apiFetch('/v1/x', { method: 'GET' }))).retryAfterSeconds).toBeNull();
  });

  it('returns undefined for 204', async () => {
    fakeFetch({ status: 204 });
    await expect(apiFetch('/v1/me/blocks/1', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('rethrows a network failure unchanged', async () => {
    const failure = new TypeError('Network request failed');
    vi.stubGlobal('fetch', () => Promise.reject(failure));
    await expect(apiFetch('/v1/openapi.json', { method: 'GET' })).rejects.toBe(failure);
  });
});

describe('envelopeParts', () => {
  it('reads every body as the schema of the envelope does', () => {
    const codes = [...Object.keys(ERROR_STATUSES), 'none', 'toString', '', 7, null, undefined];
    const messages = ['', 'x', 'm'.repeat(200), 'm'.repeat(201), 7, null, undefined];
    const allFields = [
      {},
      Object.fromEntries(FIELD_CODES.map((code) => [`body.${code}`, code])),
      { handle: 'none' },
      { handle: null },
      { ['f'.repeat(200)]: FIELD_CODES[0] },
      { ['f'.repeat(201)]: FIELD_CODES[0] },
      [],
      'x',
      null,
      undefined,
    ];
    const bodies: unknown[] = [undefined, null, 'x', 7, [], {}, { error: null }, { error: [] }];
    for (const code of codes) {
      for (const message of messages) {
        for (const fields of allFields) {
          bodies.push({ error: { code, message, fields } });
          bodies.push({ error: { code, message, fields, added: 1 }, added: 1 });
        }
      }
    }
    let read = 0;
    for (const body of bodies) {
      const parsed = ErrorEnvelopeSchema.safeParse(body);
      if (parsed.success) read += 1;
      expect(envelopeParts(body), JSON.stringify(body)).toEqual(
        parsed.success ? { code: parsed.data.error.code, fields: parsed.data.error.fields } : null,
      );
    }
    expect(read).toBeGreaterThan(50);
  });
});

describe('lastRequestId', () => {
  it('keeps the last request id', async () => {
    vi.resetModules();
    const fresh = await import('./mutator.ts');
    fresh.configureApiClient(config());
    expect(fresh.lastRequestId()).toBeNull();

    fakeFetch(
      { status: 200, body: '{}', headers: { 'X-Request-Id': 'a' } },
      { status: 404, body: envelope('not_found'), headers: { 'X-Request-Id': 'b' } },
      { status: 200, body: '{}' },
    );
    await fresh.apiFetch('/v1/openapi.json', { method: 'GET' });
    expect(fresh.lastRequestId()).toBe('a');

    await expect(fresh.apiFetch('/v1/nothing', { method: 'GET' })).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(fresh.lastRequestId()).toBe('b');

    await fresh.apiFetch('/v1/openapi.json', { method: 'GET' });
    expect(fresh.lastRequestId()).toBeNull();
  });

  it('keeps the stored id when the network fails', async () => {
    vi.resetModules();
    const fresh = await import('./mutator.ts');
    fresh.configureApiClient(config());
    fakeFetch({ status: 200, body: '{}', headers: { 'X-Request-Id': 'a' } });
    await fresh.apiFetch('/v1/openapi.json', { method: 'GET' });
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Network request failed')));
    await expect(fresh.apiFetch('/v1/openapi.json', { method: 'GET' })).rejects.toThrow(
      'Network request failed',
    );
    expect(fresh.lastRequestId()).toBe('a');
  });
});

describe('an answer of a session that is over', () => {
  let generation = 0;
  let onUnauthorized: () => void;
  let onUpgradeRequired: () => void;

  beforeEach(() => {
    generation = 0;
    onUnauthorized = vi.fn();
    onUpgradeRequired = vi.fn();
    configureApiClient(
      config({ onUnauthorized, onUpgradeRequired, sessionGeneration: () => generation }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Sends a request, moves the session on, and only then lets the answer come. */
  async function answeredLate(answer: Response | Error, init: RequestInit = {}): Promise<unknown> {
    const held = deferred<Response>();
    vi.stubGlobal('fetch', () => held.promise);
    const asked = apiFetch('/v1/me', { method: 'GET', ...init }).then(
      (value) => ({ value }),
      (error: unknown) => error,
    );
    generation += 1;
    if (answer instanceof Error) held.reject(answer);
    else held.resolve(answer);
    return asked;
  }

  it('is not told, whatever it is, and a late 401 ends nothing', async () => {
    const answers = [
      new Response('{"id":"a"}', { status: 200 }),
      new Response('{', { status: 200 }),
      new Response(null, { status: 204 }),
      new Response(envelope('unauthenticated'), { status: 401 }),
      new Response(envelope('internal'), { status: 500 }),
      new TypeError('fixture network failure'),
    ];
    for (const answer of answers) {
      const outcome = await answeredLate(answer);
      expect(outcome).toBeInstanceOf(SessionOverError);
      expect(outcome).toMatchObject({ name: 'AbortError' });
    }
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('is not told when the session ends while the body is read', async () => {
    const response = new Response('{"id":"a"}', { status: 200 });
    vi.spyOn(response, 'json').mockImplementation(() => {
      generation += 1;
      return Promise.resolve({ id: 'a' });
    });
    vi.stubGlobal('fetch', () => Promise.resolve(response));
    await expect(apiFetch('/v1/me', { method: 'GET' })).rejects.toBeInstanceOf(SessionOverError);
  });

  it('a 401 of the session that is here ends it once', async () => {
    generation = 7;
    fakeFetch({ status: 401, body: envelope('unauthenticated') });
    expect((await rejection(apiFetch('/v1/me', { method: 'GET' }))).code).toBe('unauthenticated');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('a late 426 still counts: it is about the version', async () => {
    await answeredLate(new Response(envelope('upgrade_required'), { status: 426 }));
    expect(onUpgradeRequired).toHaveBeenCalledTimes(1);
  });

  it('a request that speaks for a session of its own, or for any, is answered', async () => {
    for (const init of [asSession('other'), acrossSessionsInit({})]) {
      const ok = await answeredLate(new Response('{"id":"a"}', { status: 200 }), init);
      expect(ok).toEqual({ value: { id: 'a' } });
      const refused = await answeredLate(
        new Response(envelope('unauthenticated'), { status: 401 }),
        init,
      );
      expect(refused).toMatchObject({ code: 'unauthenticated' });
    }
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('a 401 in the same session ends it for a request of any session too, but not for another one', async () => {
    fakeFetch({ status: 401, body: envelope('unauthenticated') });
    await rejection(apiFetch('/v1/declarations/a', acrossSessionsInit({ method: 'DELETE' })));
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('reads an answer the way the caller asks, and tells it what that threw', async () => {
    const tooMuch = new Error('fixture: too much');
    const read = vi.fn((response: Response): Promise<unknown> => response.json());
    const init = readingBodyWith({ method: 'GET' }, read);
    fakeFetch({ status: 200, body: '{"id":"a"}' }, { status: 200, body: '{"id":"a"}' });
    expect(await apiFetch('/v1/me', init)).toEqual({ id: 'a' });
    read.mockRejectedValueOnce(tooMuch);
    await expect(apiFetch('/v1/me', init)).rejects.toBe(tooMuch);
    // An answer that is a refusal stays one, whatever can be read of it.
    fakeFetch({ status: 404, body: envelope('not_found') }, { status: 500, body: '' });
    expect((await rejection(apiFetch('/v1/me', init))).code).toBe('not_found');
    read.mockRejectedValueOnce(tooMuch);
    expect((await rejection(apiFetch('/v1/me', init))).code).toBe('internal');
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('a path that must go without the cookie does', async () => {
    configureApiClient(
      config({ credentials: 'same-origin', isCookieless: (path) => path !== '/v1/auth/logout' }),
    );
    const calls = fakeFetch({ status: 204 }, { status: 204 });
    await apiFetch('/v1/feed', { method: 'GET' });
    await apiFetch('/v1/auth/logout', { method: 'POST' });
    expect(calls.map((call) => call.init.credentials)).toEqual(['omit', 'same-origin']);
  });
});
