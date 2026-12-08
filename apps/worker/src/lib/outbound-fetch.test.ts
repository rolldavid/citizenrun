import { createScreeningClient } from '@citizenrun/ai';
import { BRAND } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { testWorkerEnv } from '../testing/env.ts';
import { RESEND_BASE_URL } from './mailer.ts';
import {
  OUTBOUND_HOSTS,
  OUTBOUND_TIMEOUT_MS,
  OutboundHostNotAllowedError,
  allowedHosts,
  createOutboundFetch,
  workerUserAgent,
} from './outbound-fetch.ts';
import { bucketHost } from './storage.ts';

type FetchImpl = NonNullable<Parameters<typeof createOutboundFetch>[1]>;

function spyFetch(): ReturnType<typeof vi.fn<FetchImpl>> {
  return vi.fn<FetchImpl>(() => Promise.resolve(new Response('ok')));
}

const STORE_ENV = {
  BACKUPS_BUCKET: 'backups-fixture',
  BACKUPS_ENDPOINT: 'https://store.example.test',
  MEDIA_BUCKET: 'media-fixture',
  MEDIA_ENDPOINT: 'https://media-store.example.test',
  LEGAL_BUCKET: 'legal-fixture',
  LEGAL_ENDPOINT: 'https://legal-store.example.test',
};

/** The host the screening client sends its first request to, read from a fetch that refuses it. */
async function screeningHost(): Promise<string> {
  const urls: string[] = [];
  const refuse: typeof fetch = (input) => {
    urls.push(input instanceof Request ? input.url : String(input));
    return Promise.reject(new TypeError('fixture: no network'));
  };
  const client = createScreeningClient({
    apiKey: 'sk-ant-fixture-000000000000000000',
    userAgent: workerUserAgent(),
    fetch: refuse,
    sleep: () => Promise.resolve(),
  });
  const result = await client.screenText(
    { kind: 'comment', text: 'fixture', parentCaption: null },
    { signal: new AbortController().signal },
  );
  expect(result.status).toBe('error');
  const [first] = urls;
  if (first === undefined) {
    throw new Error('The screening client sent nothing.');
  }
  return new URL(first).host;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('outboundFetch', () => {
  it('a host outside the list throws before any socket opens', async () => {
    const spy = spyFetch();
    const outbound = createOutboundFetch(testWorkerEnv(STORE_ENV), spy);
    for (const host of [
      'evil.example.test',
      'api.resend.com.evil.example.test',
      'exp.host.evil.example.test',
      '',
    ]) {
      await expect(outbound(host, '/emails')).rejects.toBeInstanceOf(OutboundHostNotAllowedError);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('every SDK wrapper base URL host is in the list', async () => {
    expect(new URL(RESEND_BASE_URL).host).toBe(OUTBOUND_HOSTS.resend);
    expect(await screeningHost()).toBe(OUTBOUND_HOSTS.anthropic);
    expect(allowedHosts(testWorkerEnv(STORE_ENV)).has('api.anthropic.com')).toBe(true);
    for (const forcePathStyle of [true, false]) {
      const env = testWorkerEnv({ ...STORE_ENV, S3_FORCE_PATH_STYLE: String(forcePathStyle) });
      const hosts = allowedHosts(env);
      expect(hosts.has(new URL(RESEND_BASE_URL).host)).toBe(true);
      const host = bucketHost({
        bucket: env.BACKUPS_BUCKET,
        endpoint: env.BACKUPS_ENDPOINT,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
      });
      expect(host).toBe(
        forcePathStyle ? 'store.example.test' : 'backups-fixture.store.example.test',
      );
      expect(hosts.has(host)).toBe(true);
      const mediaHost = bucketHost({
        bucket: env.MEDIA_BUCKET,
        endpoint: env.MEDIA_ENDPOINT,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
      });
      const legalHost = bucketHost({
        bucket: env.LEGAL_BUCKET,
        endpoint: env.LEGAL_ENDPOINT,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
      });
      expect([...hosts].sort()).toEqual(
        [
          'api.resend.com',
          'appleid.apple.com',
          'exp.host',
          'api.anthropic.com',
          host,
          mediaHost,
          legalHost,
        ].sort(),
      );
    }
  });

  it('appleid.apple.com is allowed', async () => {
    const timeouts: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      timeouts.push(ms);
      return real(ms);
    });
    const spy = spyFetch();
    vi.stubGlobal('fetch', spy);
    const outbound = createOutboundFetch(testWorkerEnv(STORE_ENV));
    expect(OUTBOUND_HOSTS.apple).toBe('appleid.apple.com');
    const response = await outbound('appleid.apple.com', '/auth/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token_type_hint: 'refresh_token' }),
    });
    expect(await response.text()).toBe('ok');
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0] ?? [];
    expect(url).toBe('https://appleid.apple.com/auth/revoke');
    expect(new Headers(init?.headers).get('user-agent')).toBe('citizenrun-worker/0.0.0');
    expect(timeouts).toEqual([5_000]);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('the push service host is allowed', async () => {
    expect(OUTBOUND_HOSTS.expo).toBe('exp.host');
    expect(allowedHosts(testWorkerEnv()).has('exp.host')).toBe(true);
    const timeouts: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      timeouts.push(ms);
      return real(ms);
    });
    const spy = spyFetch();
    await createOutboundFetch(testWorkerEnv(STORE_ENV), spy)('exp.host', '/--/api/v2/push/send');
    expect(spy.mock.calls[0]?.[0]).toBe('https://exp.host/--/api/v2/push/send');
    expect(timeouts).toEqual([10_000]);
  });

  it('the media bucket host is allowed', async () => {
    for (const forcePathStyle of [true, false]) {
      const env = testWorkerEnv({ ...STORE_ENV, S3_FORCE_PATH_STYLE: String(forcePathStyle) });
      const host = bucketHost({
        bucket: env.MEDIA_BUCKET,
        endpoint: env.MEDIA_ENDPOINT,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
      });
      expect(host).toBe(
        forcePathStyle ? 'media-store.example.test' : 'media-fixture.media-store.example.test',
      );
      expect(allowedHosts(env).has(host)).toBe(true);
      const spy = spyFetch();
      await createOutboundFetch(env, spy)(host, '/media-fixture/avatars/x.webp');
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });

  it('the legal bucket host is allowed', () => {
    for (const forcePathStyle of [true, false]) {
      const env = testWorkerEnv({ ...STORE_ENV, S3_FORCE_PATH_STYLE: String(forcePathStyle) });
      expect(allowedHosts(env).has(new URL(env.LEGAL_ENDPOINT).host)).toBe(forcePathStyle);
      expect(allowedHosts(env).has('legal-fixture.legal-store.example.test')).toBe(!forcePathStyle);
    }
    // The default test environment's endpoint, in path style.
    const env = testWorkerEnv();
    expect(allowedHosts(env).has(new URL(env.LEGAL_ENDPOINT).host)).toBe(true);
  });

  it('the screening timeout is ten seconds', async () => {
    expect(OUTBOUND_TIMEOUT_MS.anthropic).toBe(10_000);
    const timeouts: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      timeouts.push(ms);
      return real(ms);
    });
    const spy = spyFetch();
    await createOutboundFetch(testWorkerEnv(STORE_ENV), spy)('api.anthropic.com', '/v1/messages');
    expect(spy.mock.calls[0]?.[0]).toBe('https://api.anthropic.com/v1/messages');
    expect(timeouts).toEqual([10_000]);
  });

  it('the user agent of the SDK wrappers is the one outbound requests send', async () => {
    expect(workerUserAgent()).toBe('citizenrun-worker/0.0.0');
    const spy = spyFetch();
    await createOutboundFetch(testWorkerEnv(STORE_ENV), spy)('exp.host', '/--/api/v2/push/send');
    expect(new Headers(spy.mock.calls[0]?.[1]?.headers).get('user-agent')).toBe(workerUserAgent());
  });

  it("a caller's aborted signal aborts the request", async () => {
    const spy = spyFetch();
    const outbound = createOutboundFetch(testWorkerEnv(STORE_ENV), spy);
    const controller = new AbortController();
    await outbound('appleid.apple.com', '/auth/revoke', { signal: controller.signal });
    const signal = spy.mock.calls[0]?.[1]?.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal).not.toBe(controller.signal);
    expect(signal?.aborted).toBe(false);
    const reason = new Error('fixture abort');
    controller.abort(reason);
    // Aborted at once by the caller, long before the 5-second host timeout.
    expect(signal?.aborted).toBe(true);
    expect(signal?.reason).toBe(reason);
  });

  it('a redirect is never followed', async () => {
    const spy = spyFetch();
    const outbound = createOutboundFetch(testWorkerEnv(STORE_ENV), spy);
    await outbound('appleid.apple.com', '/auth/revoke', { method: 'POST', redirect: 'follow' });
    await outbound('api.resend.com', '/emails', { redirect: 'manual' });
    await outbound('api.resend.com', '/emails');
    expect(spy).toHaveBeenCalledTimes(3);
    for (const call of spy.mock.calls) {
      expect(call[1]?.redirect).toBe('error');
    }
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST');
  });

  it('requests carry the service user agent and a timeout', async () => {
    const spy = spyFetch();
    const outbound = createOutboundFetch(testWorkerEnv(STORE_ENV), spy);
    const response = await outbound('api.resend.com', '/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(await response.text()).toBe('ok');
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0] ?? [];
    expect(url).toBe('https://api.resend.com/emails');
    const headers = new Headers(init?.headers);
    expect(headers.get('user-agent')).toBe(`${BRAND.slug}-worker/0.0.0`);
    expect(headers.get('user-agent')).toBe('citizenrun-worker/0.0.0');
    // Only the header it was given, beside the user agent.
    expect([...headers.keys()].sort()).toEqual(['content-type', 'user-agent']);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.method).toBe('POST');
  });

  it('each host gets its own timeout', async () => {
    const timeouts: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      timeouts.push(ms);
      return real(ms);
    });
    const outbound = createOutboundFetch(testWorkerEnv(STORE_ENV), spyFetch());
    await outbound('api.resend.com', '/emails');
    await outbound('store.example.test', '/backups-fixture?list-type=2');
    await outbound('appleid.apple.com', '/auth/revoke');
    await outbound('media-store.example.test', '/media-fixture?list-type=2');
    expect(timeouts).toEqual([10_000, 30_000, 5_000, 30_000]);
  });

  it('a caller signal still aborts the request', async () => {
    const spy = spyFetch();
    const outbound = createOutboundFetch(testWorkerEnv(STORE_ENV), spy);
    const controller = new AbortController();
    await outbound('api.resend.com', '/emails', { signal: controller.signal });
    const signal = spy.mock.calls[0]?.[1]?.signal;
    expect(signal?.aborted).toBe(false);
    controller.abort();
    expect(signal?.aborted).toBe(true);
  });

  it('a path must start with a slash', async () => {
    const spy = spyFetch();
    const outbound = createOutboundFetch(testWorkerEnv(STORE_ENV), spy);
    await expect(outbound('api.resend.com', 'emails')).rejects.toBeInstanceOf(TypeError);
    await expect(outbound('api.resend.com', '@evil.example.test/emails')).rejects.toBeInstanceOf(
      TypeError,
    );
    expect(spy).not.toHaveBeenCalled();
  });
});
